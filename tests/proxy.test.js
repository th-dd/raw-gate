import { afterEach, describe, expect, it, vi } from "vitest";
import { handleProxy, rewriteLocation } from "../src/proxy.js";

function env(mappings = {}) {
	const config = { domainMappings: mappings, artifactProxy: true, browseEnabled: true };
	return { ADMIN_TOKEN: "x", CONFIG: { idFromName: () => "primary", get: () => ({ get: async () => config }) } };
}

function req(path) {
	return new Request("https://proxy.test" + path);
}

function url(path) {
	return new URL("https://proxy.test" + path);
}

afterEach(() => vi.unstubAllGlobals());

describe("代理入口拦截", () => {
	it("非 URL 路径 400", async () => {
		const res = await handleProxy(req("/foo/bar"), env(), url("/foo/bar"));
		expect(res.status).toBe(400);
	});
	it("白名单外 host 403", async () => {
		const res = await handleProxy(req("/https://example.com/a"), env(), url("/https://example.com/a"));
		expect(res.status).toBe(403);
	});
	it("github.com 的 HTML 路径 403", async () => {
		const res = await handleProxy(req("/https://github.com/a/b/blob/main/x.js"), env(), url("/https://github.com/a/b/blob/main/x.js"));
		expect(res.status).toBe(403);
	});
	it("github.com 的 git 路径放行", async () => {
		const fetchMock = vi.fn(async () => new Response("refs", { status: 200, headers: { "content-type": "text/plain" } }));
		vi.stubGlobal("fetch", fetchMock);
		const path = "/https://github.com/a/b.git/info/refs?service=git-upload-pack";
		const res = await handleProxy(req(path), env(), url(path));
		expect(res.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("跳转处理", () => {
	it("白名单内的 302 内部跟随并剥离 Authorization", async () => {
		const seen = [];
		const fetchMock = vi.fn(async (target, init) => {
			seen.push({ target, auth: new Headers(init.headers).get("authorization") });
			if (seen.length === 1) return new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/blob?sig=1" } });
			return new Response("blob", { status: 200, headers: { "content-type": "application/octet-stream" } });
		});
		vi.stubGlobal("fetch", fetchMock);
		const path = "/https://raw.githubusercontent.com/a/b/c";
		const request = new Request("https://proxy.test" + path, { headers: { authorization: "Basic abc" } });
		const res = await handleProxy(request, env(), url(path));
		expect(res.status).toBe(200);
		expect(seen).toHaveLength(2);
		expect(seen[1].auth).toBeNull();
		expect(fetchMock.mock.calls[1][0]).toContain("release-assets.githubusercontent.com");
	});

	it("白名单外的 302 原样返回并改写域名", async () => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 302, headers: { location: "https://cdn.other.test/a.zip" } }));
		const path = "/https://codeload.github.com/a/b/zip/main";
		const res = await handleProxy(req(path), env({ "cdn.other.test": "mirror.test" }), url(path));
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("https://mirror.test/a.zip");
	});

	it("超过 3 次跳转 502", async () => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 302, headers: { location: "https://codeload.github.com/next" } }));
		const path = "/https://codeload.github.com/a/b/zip/main";
		const res = await handleProxy(req(path), env(), url(path));
		expect(res.status).toBe(502);
	});
});

describe("rewriteLocation", () => {
	it("无映射原样返回", () => {
		expect(rewriteLocation("https://a.test/x", {})).toBe("https://a.test/x");
	});
	it("有映射换 host", () => {
		expect(rewriteLocation("https://a.test/x?y=1", { "a.test": "b.test" })).toBe("https://b.test/x?y=1");
	});
});
