// /api/gh/* 转发与 Actions artifacts（AGENTS.md §4 / §5 / §6）
import { isAllowedApiPath } from "./allowlist.js";
import { getConfig, getGithubToken } from "./config.js";
import { jsonResponse } from "./headers.js";
import { rewriteHosts } from "./rewrite.js";

const API_ORIGIN = "https://api.github.com";
const ARTIFACT_PATH = /^\/actions\/([^/]+)\/([^/]+)\/(\d+)\/?$/;
// 跳转目标允许的主机：artifacts 签名直链所在域
const SIGNED_HOST = /(\.blob\.core\.windows\.net|pipelines\.actions\.github\.com)$/i;
const MAX_HOPS = 3;

function cacheKey(url) {
	return new URL("/api/gh" + url.pathname.slice("/api/gh".length), url.origin).toString();
}

function ttlFor(pathname) {
	if (pathname.includes("/git/trees/")) return 300;
	if (pathname.includes("/contents/")) return 600;
	return 60;
}

/** GitHub API 直通：GET/HEAD + 路径白名单 + 注入 Token */
export async function handleApi(request, env, url, ctx) {
	if (request.method !== "GET" && request.method !== "HEAD") return jsonResponse({ error: "只支持 GET/HEAD" }, 405);
	const pathname = url.pathname.slice("/api/gh".length);
	if (!isAllowedApiPath(pathname)) return jsonResponse({ error: "路径不在白名单：" + pathname }, 403);

	const token = await getGithubToken(env);
	const headers = new Headers();
	headers.set("accept", request.headers.get("accept") ?? "application/vnd.github+json");
	headers.set("user-agent", "raw-gate");
	if (token) headers.set("authorization", "Bearer " + token);

	const targetUrl = API_ORIGIN + pathname + url.search;
	const cache = typeof caches !== "undefined" ? caches.default : null;
	const key = cacheKey(url);

	if (cache) {
		const hit = await cache.match(key).catch(() => undefined);
		if (hit) return hit;
	}

	const upstream = await fetch(targetUrl, { method: request.method, headers });
	const out = new Headers();
	out.set("content-type", upstream.headers.get("content-type") ?? "application/json; charset=utf-8");
	out.set("access-control-allow-origin", "*");
	const rateLimit = upstream.headers.get("x-ratelimit-remaining");
	if (rateLimit) out.set("x-ratelimit-remaining", rateLimit);

	const config = await getConfig(env, ctx);
	const mappings = config.domainMappings ?? {};
	const isJson = (upstream.headers.get("content-type") ?? "").includes("json");
	let body = upstream.body;

	// JSON 里的链接按映射改写（只影响回给客户端的域名）
	if (Object.keys(mappings).length && isJson && upstream.ok && request.method === "GET") {
		out.delete("content-encoding");
		out.delete("content-length");
		body = rewriteHosts(await upstream.text(), mappings);
	}

	const response = new Response(request.method === "HEAD" ? null : body, { status: upstream.status, headers: out });
	if (cache && upstream.ok && request.method === "GET") {
		const cached = response.clone();
		cached.headers.set("cache-control", "public, max-age=" + ttlFor(pathname));
		await cache.put(key, cached).catch(() => {});
	}
	return response;
}

/** /actions/{owner}/{repo}/{artifact_id}：302 到签名域时剥离 Authorization（§4 第 4 条） */
export async function handleArtifact(request, env, url) {
	const match = ARTIFACT_PATH.exec(url.pathname);
	if (!match) return jsonResponse({ error: "路径应为 /actions/{owner}/{repo}/{artifact_id}" }, 400);
	const [, owner, repo, artifactId] = match;
	const token = await getGithubToken(env);
	if (!token) return jsonResponse({ error: "未配置 GitHub Token" }, 409);

	let current = new URL(`${API_ORIGIN}/repos/${owner}/${repo}/actions/artifacts/${artifactId}/zip`);
	const baseHeaders = new Headers({ accept: "application/vnd.github+json", "user-agent": "raw-gate" });

	for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
		const headers = new Headers(baseHeaders);
		if (hop === 0) headers.set("authorization", "Bearer " + token);
		if (request.headers.has("range")) headers.set("range", request.headers.get("range"));

		const upstream = await fetch(current.toString(), { method: request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "manual" });
		const location = upstream.headers.get("location");
		if (location && upstream.status >= 300 && upstream.status < 400) {
			if (hop === MAX_HOPS) return jsonResponse({ error: "跟随跳转超过上限" }, 502);
			const next = new URL(location, current);
			if (!SIGNED_HOST.test(next.host)) return jsonResponse({ error: "跳转目标不在白名单：" + next.host }, 502);
			current = next;
			continue;
		}
		const out = new Headers();
		for (const name of ["content-type", "content-length", "content-disposition", "content-range", "accept-ranges", "etag"]) {
			const value = upstream.headers.get(name);
			if (value !== null) out.set(name, value);
		}
		out.set("content-disposition", upstream.headers.get("content-disposition") ?? `attachment; filename="${repo}-${artifactId}.zip"`);
		out.set("cache-control", "no-store");
		return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
	}
	return jsonResponse({ error: "跟随跳转超过上限" }, 502);
}
