// 资源代理：host 白名单、302 剥离 Authorization、Range/条件请求透传（AGENTS.md §3.0 / §4）
import { isAllowedHost, isGitPassthroughPath, targetFromPath } from "./allowlist.js";
import { getConfig } from "./config.js";
import { downstreamHeaders, jsonResponse, upstreamHeaders } from "./headers.js";
import { rewriteHosts } from "./rewrite.js";

const MAX_REDIRECTS = 3;
const STRIP_ON_HOP = ["authorization", "cookie"];

function blocked(message, status = 403) {
	return jsonResponse({ error: message }, status);
}

/** 跟随跳转时按主机白名单判定；命中才继续，超限 502 */
export function rewriteLocation(location, mappings) {
	try {
		return rewriteHosts(new URL(location).toString(), mappings);
	} catch {
		return location;
	}
}

export async function handleProxy(request, env, url, ctx) {
	const target = targetFromPath(url.pathname, url.search);
	if (!target) return blocked("路径必须是 /https://... 形式的上游 URL", 400);
	if (!isAllowedHost(target.host)) return blocked("host 不在白名单：" + target.host);
	if (target.host.toLowerCase() === "github.com" && !isGitPassthroughPath(target.pathname)) {
		return blocked("github.com 只放行 git 协议路径；HTML 页面请走 /api/gh/");
	}

	const config = await getConfig(env, ctx);
	const mappings = config.domainMappings ?? {};
	const method = request.method;
	const hasBody = method !== "GET" && method !== "HEAD";
	let body = hasBody ? request.body : undefined;

	let current = target;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		const headers = upstreamHeaders(request, current);
		if (hop > 0) for (const name of STRIP_ON_HOP) headers.delete(name);
		// 上游私有仓库凭据可以走 URL 内嵌 basic auth
		if (current.username) {
			headers.set("authorization", "Basic " + btoa(decodeURIComponent(current.username) + ":" + decodeURIComponent(current.password)));
		}

		const upstream = await fetch(current.toString(), {
			method,
			headers,
			body,
			redirect: "manual",
		});

		const location = upstream.headers.get("location");
		if (location && upstream.status >= 300 && upstream.status < 400) {
			if (hop === MAX_REDIRECTS) return blocked("跟随跳转超过 " + MAX_REDIRECTS + " 次", 502);
			const next = new URL(location, current);
			if (!isAllowedHost(next.host)) {
				return new Response(null, {
					status: upstream.status,
					headers: { location: rewriteLocation(next.toString(), mappings) },
				});
			}
			current = next;
			continue;
		}

		if (hasBody && body !== undefined) body = undefined;
		const responseHeaders = downstreamHeaders(upstream, { dropEncoding: true });
		return new Response(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: responseHeaders });
	}
	return blocked("跟随跳转超过 " + MAX_REDIRECTS + " 次", 502);
}
