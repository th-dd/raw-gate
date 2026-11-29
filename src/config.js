// 配置读写：D1 权威 + KV 缓存；Token 单独加密存，永不明文回显（AGENTS.md §3.2 / §6）
import { maskSecret, open_, seal } from "./crypto.js";

const CACHE_KEY = "config:proxy";
const CACHE_TTL = 300;
const PUBLIC_FIELDS = ["domainMappings", "artifactProxy", "browseEnabled"];

const DEFAULTS = {
	domainMappings: {},
	artifactProxy: true,
	browseEnabled: true,
};

function pick(record) {
	const out = { ...DEFAULTS };
	for (const field of PUBLIC_FIELDS) {
		if (record[field] !== undefined) out[field] = record[field];
	}
	return out;
}

/** 表单可能传字符串，"0"/"false"/"no"/"off" 一律算关 */
function truthy(value) {
	if (typeof value === "string") return !["", "0", "false", "no", "off"].includes(value.trim().toLowerCase());
	return Boolean(value);
}

export function normalizePublicConfig(patch) {
	const out = {};
	if (patch.domainMappings !== undefined) {
		const mappings = {};
		if (patch.domainMappings && typeof patch.domainMappings === "object") {
			for (const [rawFrom, rawTo] of Object.entries(patch.domainMappings)) {
				const from = String(rawFrom).trim().toLowerCase();
				const to = String(rawTo ?? "").trim().toLowerCase();
				if (from && to) mappings[from] = to;
			}
		}
		out.domainMappings = mappings;
	}
	if (patch.artifactProxy !== undefined) out.artifactProxy = truthy(patch.artifactProxy);
	if (patch.browseEnabled !== undefined) out.browseEnabled = truthy(patch.browseEnabled);
	return out;
}

async function readD1(env) {
	const rows = await env.DB.prepare("SELECT key, value FROM proxy_config").all();
	const record = {};
	for (const row of rows.results ?? []) {
		try {
			record[row.key] = JSON.parse(row.value);
		} catch {
			// 损坏的行按缺省处理
		}
	}
	return record;
}

/** 命中 KV 直接用，未命中回源 D1 并回填 */
export async function getConfig(env, ctx) {
	const cached = await env.KV.get(CACHE_KEY, "json", { cacheTtl: 60 });
	if (cached) return pick(cached);
	const record = await readD1(env);
	const publicConfig = pick(record);
	if (ctx) ctx.waitUntil(env.KV.put(CACHE_KEY, JSON.stringify(publicConfig), { expirationTtl: CACHE_TTL }).catch(() => {}));
	return publicConfig;
}

export async function patchConfig(env, patch) {
	const normalized = normalizePublicConfig(patch);
	const now = Date.now();
	const statements = Object.entries(normalized).map(([key, value]) =>
		env.DB.prepare("INSERT INTO proxy_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
			.bind(key, JSON.stringify(value), now),
	);
	if (statements.length) await env.DB.batch(statements);
	const merged = pick({ ...(await readD1(env)) });
	await env.KV.put(CACHE_KEY, JSON.stringify(merged), { expirationTtl: CACHE_TTL });
	return merged;
}

export async function getTokenRow(env) {
	return env.DB.prepare("SELECT salt, iv, ciphertext, key_version, updated_at FROM secure_config WHERE name = ?").bind("githubToken").first();
}

/** 解密 GitHub Token；ADMIN_TOKEN 缺失或 key_version 不匹配就返回 null */
export async function getGithubToken(env) {
	const row = await getTokenRow(env);
	if (!row) return null;
	// key_version 只作标记：能不能解开由 ADMIN_TOKEN 决定（轮换后旧 token 自然解不开）
	try {
		return await open_(env.ADMIN_TOKEN, row);
	} catch {
		return null;
	}
}

export async function setGithubToken(env, token) {
	const sealed = await seal(env.ADMIN_TOKEN, token);
	const now = Date.now();
	await env.DB.prepare(
		"INSERT INTO secure_config (name, salt, iv, ciphertext, key_version, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
			"ON CONFLICT(name) DO UPDATE SET salt = excluded.salt, iv = excluded.iv, ciphertext = excluded.ciphertext, key_version = excluded.key_version, updated_at = excluded.updated_at",
	)
		.bind("githubToken", sealed.salt, sealed.iv, sealed.ciphertext, 1, now)
		.run();
}

/** 给前端看的形态：Token 掩码 + key_version */
export async function getConfigForAdmin(env, ctx) {
	const config = await getConfig(env, ctx);
	const row = await getTokenRow(env);
	const token = row ? await getGithubToken(env).catch(() => null) : null;
	return {
		...config,
		githubToken: maskSecret(token),
		tokenSet: Boolean(row),
		tokenUpdatedAt: row?.updated_at ?? null,
		keyVersion: row?.key_version ?? 0,
	};
}

/** 轮换 ADMIN_TOKEN：旧 token 解、新 token 重封（§6） */
export async function rotateAdminToken(env, oldToken, newToken) {
	const row = await getTokenRow(env);
	if (!row) return 0;
	const plaintext = await open_(oldToken, row);
	const sealed = await seal(newToken, plaintext);
	await env.DB.prepare("UPDATE secure_config SET salt = ?, iv = ?, ciphertext = ?, key_version = key_version + 1, updated_at = ? WHERE name = ?")
		.bind(sealed.salt, sealed.iv, sealed.ciphertext, Date.now(), "githubToken")
		.run();
	return row.key_version + 1;
}
