// 配置门面：所有读写打到单例 ConfigStore（AGENTS.md §3.2 / §6）
const INSTANCE = "primary";

export function store(env) {
	return env.CONFIG.get(env.CONFIG.idFromName(INSTANCE));
}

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

export async function getConfig(env) {
	return store(env).get();
}

export async function patchConfig(env, patch) {
	return store(env).patch(normalizePublicConfig(patch));
}

export async function getConfigForAdmin(env) {
	return store(env).adminView();
}

export async function getGithubToken(env) {
	return store(env).readToken();
}

export async function setGithubToken(env, token) {
	return store(env).setToken(token);
}

export async function clearGithubToken(env) {
	return store(env).clearToken();
}

export async function rotateAdminToken(env, oldToken, newToken) {
	return store(env).rotate(oldToken, newToken);
}
