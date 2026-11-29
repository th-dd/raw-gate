// 入站白名单（AGENTS.md §1 / §4 第 1 条）
export const ALLOWED_HOSTS = new Set([
	"raw.githubusercontent.com",
	"release-assets.githubusercontent.com",
	"codeload.github.com",
	"api.github.com",
	"media.githubusercontent.com",
	"pipelines.actions.githubusercontent.com",
	"objects.githubusercontent.com",
]);

export const PRESET_HOSTS = [...ALLOWED_HOSTS];
const BLOB_HOST = /\.blob\.core\.windows\.net$/i;
const GIT_PATH = /^\/[^/]+\/[^/]+(\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/;
const GH_API_PATH = /^\/repos\/[^/]+\/[^/]+\/(contents|branches|git\/trees|git\/blobs|actions\/artifacts)(\/|$)/;

export function isGithubHost(host) {
	return host === "github.com";
}

/** host 是否在白名单内（github.com 只算“可能需要 git 路径校验”的候选） */
export function isAllowedHost(host) {
	const lower = host.toLowerCase();
	return ALLOWED_HOSTS.has(lower) || BLOB_HOST.test(lower) || lower === "github.com";
}

export function isGitPassthroughPath(pathname) {
	return GIT_PATH.test(pathname);
}

/** /api/gh/* 的路径白名单（去掉前缀后的 pathname） */
export function isAllowedApiPath(pathname) {
	return GH_API_PATH.test(pathname);
}

/** 从 /{完整上游 URL} 里取出目标 URL；非 URL 形式返回 null */
export function targetFromPath(pathname, search) {
	const raw = pathname.slice(1).replace(/^https?:\/{1,2}/i, (scheme) => scheme.slice(0, -1) + "//");
	if (!/^https?:\/\//i.test(raw)) return null;
	const candidate = raw + search;
	try {
		const url = new URL(candidate);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		return url;
	} catch {
		return null;
	}
}
