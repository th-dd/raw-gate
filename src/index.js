// 入口分流（AGENTS.md §3.1）
import { handleAdmin, handleLogin, requireAdmin } from "./admin.js";
import { getConfig } from "./config.js";
import { handleApi, handleArtifact } from "./gh.js";
import { jsonResponse } from "./headers.js";
import { handleProxy } from "./proxy.js";

export { ConfigStore } from "./configstore.js";

const CORS = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET,HEAD,POST,PUT,OPTIONS",
	"access-control-allow-headers": "authorization,content-type,range,if-none-match,if-modified-since",
	"access-control-max-age": "86400",
};

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		const { pathname } = url;

		if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

		if (pathname === "/api/admin/login") return handleLogin(request, env);

		if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) {
			if (!requireAdmin(request, env)) return jsonResponse({ error: "需要 Bearer ADMIN_TOKEN" }, 401, CORS);
			return handleAdmin(request, env, url);
		}

		if (pathname.startsWith("/api/gh/")) {
			const config = await getConfig(env);
			if (!config.browseEnabled) return jsonResponse({ error: "代码浏览已关闭" }, 403, CORS);
			return handleApi(request, env, url);
		}

		if (pathname === "/actions" || pathname.startsWith("/actions/")) {
			const config = await getConfig(env);
			if (!config.artifactProxy) return jsonResponse({ error: "Actions 代理已关闭" }, 403, CORS);
			return handleArtifact(request, env, url);
		}

		if (/^\/https?:\/{1,2}/i.test(pathname)) return handleProxy(request, env, url);

		return env.ASSETS.fetch(request);
	},
};
