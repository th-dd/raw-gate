// 管理 API：登录、配置读写、Token 轮换（AGENTS.md §6）
import { PRESET_HOSTS } from "./allowlist.js";
import { getConfigForAdmin, getGithubToken, patchConfig, rotateAdminToken, setGithubToken } from "./config.js";
import { timingSafeEqual } from "./crypto.js";
import { jsonResponse } from "./headers.js";

async function readJson(request) {
	try {
		return await request.json();
	} catch {
		return null;
	}
}

export function bearer(request) {
	const header = request.headers.get("authorization") ?? "";
	return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

export async function handleLogin(request, env) {
	if (request.method !== "POST") return jsonResponse({ error: "只支持 POST" }, 405);
	const body = await readJson(request);
	const candidate = body?.token ?? bearer(request);
	if (!env.ADMIN_TOKEN) return jsonResponse({ error: "未配置 ADMIN_TOKEN" }, 500);
	if (!timingSafeEqual(candidate, env.ADMIN_TOKEN)) return jsonResponse({ error: "token 不对" }, 401);
	return jsonResponse({ ok: true });
}

export function requireAdmin(request, env) {
	return timingSafeEqual(bearer(request), env.ADMIN_TOKEN ?? "");
}

export async function handleAdmin(request, env, url, ctx) {
	const pathname = url.pathname.slice("/api/admin".length);

	if (pathname === "/config") {
		if (request.method === "GET") return jsonResponse(await getConfigForAdmin(env, ctx));
		if (request.method === "PUT") {
			const body = await readJson(request);
			if (!body) return jsonResponse({ error: "body 必须是 JSON" }, 400);
			const result = await patchConfig(env, body);
			if (typeof body.githubToken === "string" && body.githubToken.trim() && !body.githubToken.includes("•")) {
				await setGithubToken(env, body.githubToken.trim());
			}
			return jsonResponse({ ...result, githubToken: (await getConfigForAdmin(env, ctx)).githubToken });
		}
		return jsonResponse({ error: "只支持 GET/PUT" }, 405);
	}

	if (pathname === "/token") {
		if (request.method !== "PUT") return jsonResponse({ error: "只支持 PUT" }, 405);
		const body = await readJson(request);
		const token = body?.githubToken ?? "";
		if (!token.trim()) {
			await env.DB.prepare("DELETE FROM secure_config WHERE name = ?").bind("githubToken").run();
			return jsonResponse({ ok: true, tokenSet: false });
		}
		await setGithubToken(env, token.trim());
		const stored = await getGithubToken(env);
		return jsonResponse({ ok: Boolean(stored), tokenSet: Boolean(stored) });
	}

	if (pathname === "/rotate") {
		if (request.method !== "POST") return jsonResponse({ error: "只支持 POST" }, 405);
		const body = await readJson(request);
		const oldToken = body?.oldToken ?? "";
		const newToken = body?.newToken ?? "";
		if (!timingSafeEqual(oldToken, env.ADMIN_TOKEN ?? "")) return jsonResponse({ error: "旧 token 不对" }, 401);
		if (newToken.length < 16) return jsonResponse({ error: "新 token 至少 16 字符" }, 400);
		const keyVersion = await rotateAdminToken(env, oldToken, newToken);
		return jsonResponse({ ok: true, keyVersion, note: "把 ADMIN_TOKEN secret 换成新值后重启，旧密文已用新 token 重封" });
	}

	if (pathname === "/hosts") return jsonResponse({ hosts: PRESET_HOSTS, wildcard: ["*.blob.core.windows.net"] });

	if (pathname === "/session") return jsonResponse({ ok: true });
	return jsonResponse({ error: "未知管理端点" }, 404);
}
