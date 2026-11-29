import { describe, expect, it } from "vitest";
import { isAllowedApiPath, isAllowedHost, isGitPassthroughPath, targetFromPath } from "../src/allowlist.js";
import { downstreamHeaders, upstreamHeaders } from "../src/headers.js";
import { fromBase64, maskSecret, open_, seal, timingSafeEqual, toBase64 } from "../src/crypto.js";
import { normalizePublicConfig } from "../src/config.js";
import { rewriteHosts } from "../src/rewrite.js";

describe("host 白名单", () => {
	it("放行资源域与签名域", () => {
		expect(isAllowedHost("raw.githubusercontent.com")).toBe(true);
		expect(isAllowedHost("codeload.github.com")).toBe(true);
		expect(isAllowedHost("github.com")).toBe(true);
		expect(isAllowedHost("abc.blob.core.windows.net")).toBe(true);
	});
	it("其余一律拒绝", () => {
		expect(isAllowedHost("example.com")).toBe(false);
		expect(isAllowedHost("github.com.evil.tld")).toBe(false);
	});
});

describe("github.com 只放行 git 协议路径", () => {
	it("允许 info/refs 与 upload-pack", () => {
		expect(isGitPassthroughPath("/th-dd/repo.git/info/refs")).toBe(true);
		expect(isGitPassthroughPath("/th-dd/repo/git-upload-pack")).toBe(true);
		expect(isGitPassthroughPath("/th-dd/repo.git/git-receive-pack")).toBe(true);
	});
	it("主页与 HTML 路径拒绝", () => {
		expect(isGitPassthroughPath("/")).toBe(false);
		expect(isGitPassthroughPath("/th-dd/repo")).toBe(false);
		expect(isGitPassthroughPath("/th-dd/repo/blob/main/a.js")).toBe(false);
	});
});

describe("/api/gh 路径白名单", () => {
	it("只认列出的资源", () => {
		expect(isAllowedApiPath("/repos/a/b/contents/x")).toBe(true);
		expect(isAllowedApiPath("/repos/a/b/git/trees/main")).toBe(true);
		expect(isAllowedApiPath("/repos/a/b/actions/artifacts")).toBe(true);
		expect(isAllowedApiPath("/repos/a/b/branches")).toBe(true);
	});
	it("其余拒绝", () => {
		expect(isAllowedApiPath("/user")).toBe(false);
		expect(isAllowedApiPath("/repos/a/b/issues")).toBe(false);
	});
});

describe("目标 URL 解析", () => {
	it("接受带 https 前缀的路径", () => {
		expect(targetFromPath("/https://raw.githubusercontent.com/a/b/c", "")?.host).toBe("raw.githubusercontent.com");
		expect(targetFromPath("/https://raw.githubusercontent.com/a/b/c", "?x=1")?.search).toBe("?x=1");
	});
	it("容忍被合并成单斜杠", () => {
		expect(targetFromPath("/https:/raw.githubusercontent.com/a/b", "")?.host).toBe("raw.githubusercontent.com");
	});
	it("非 URL 路径返回 null", () => {
		expect(targetFromPath("/assets/app.js", "")).toBeNull();
		expect(targetFromPath("/https://", "")).toBeNull();
	});
});

function request(headers) {
	return new Request("https://proxy.test/https://raw.githubusercontent.com/a/b/c", { headers });
}

describe("请求头白名单", () => {
	it("只透传条件与范围头，并写入 referer", () => {
		const out = upstreamHeaders(request({ range: "bytes=0-9", cookie: "a=1", "cf-ray": "x", "if-none-match": "\"e\"" }), new URL("https://raw.githubusercontent.com/a/b/c"));
		expect(out.get("range")).toBe("bytes=0-9");
		expect(out.get("if-none-match")).toBe('"e"');
		expect(out.get("cookie")).toBeNull();
		expect(out.get("cf-ray")).toBeNull();
		expect(out.get("referer")).toBe("https://raw.githubusercontent.com/");
		expect(out.get("accept-encoding")).toBe("identity");
	});
});

describe("响应头白名单", () => {
	it("留长度与范围，丢 set-cookie", () => {
		const upstream = new Response("ok", {
			headers: { "content-type": "text/plain", "content-length": "2", "content-range": "bytes 0-1/2", "set-cookie": "a=1", "content-security-policy": "x" },
		});
		const out = downstreamHeaders(upstream);
		expect(out.get("content-length")).toBe("2");
		expect(out.get("content-range")).toBe("bytes 0-1/2");
		expect(out.get("set-cookie")).toBeNull();
		expect(out.get("content-security-policy")).toBeNull();
		expect(out.get("access-control-allow-origin")).toBe("*");
	});
	it("读过 body 时两条长度/编码一起删", () => {
		const upstream = new Response("ok", { headers: { "content-encoding": "br", "content-length": "2" } });
		const out = downstreamHeaders(upstream, { dropEncoding: true });
		expect(out.get("content-encoding")).toBeNull();
		expect(out.get("content-length")).toBeNull();
	});
});

describe("加解密", () => {
	it("往返一致", async () => {
		const sealed = await seal("admin-token-123456", "ghp_secret");
		expect(sealed.salt.length).toBeGreaterThan(0);
		expect(fromBase64(sealed.salt).length).toBe(32);
		expect(await open_("admin-token-123456", sealed)).toBe("ghp_secret");
	});
	it("换 token 解不开", async () => {
		const sealed = await seal("a".repeat(20), "secret");
		await expect(open_("b".repeat(20), sealed)).rejects.toBeTruthy();
	});
	it("每次 salt 都不同", async () => {
		const first = await seal("t".repeat(20), "x");
		const second = await seal("t".repeat(20), "x");
		expect(first.salt).not.toBe(second.salt);
		expect(first.ciphertext).not.toBe(second.ciphertext);
	});
});

describe("常量时间比较与掩码", () => {
	it("比较正确", () => {
		expect(timingSafeEqual("abc", "abc")).toBe(true);
		expect(timingSafeEqual("abc", "abd")).toBe(false);
		expect(timingSafeEqual("abc", "abcd")).toBe(false);
	});
	it("掩码只露首尾", () => {
		expect(maskSecret("ghp_1234567890abcd")).toBe("ghp_••••••••abcd");
		expect(maskSecret("")).toBeNull();
	});
});

describe("链接域名改写", () => {
	it("只换主机，不动路径与查询", () => {
		const text = '{"download_url":"https://raw.githubusercontent.com/a/b/c?x=1"}';
		expect(rewriteHosts(text, { "raw.githubusercontent.com": "raw.example.com" })).toBe(
			'{"download_url":"https://raw.example.com/a/b/c?x=1"}',
		);
	});
	it("多次出现全换", () => {
		const text = "https://api.github.com/a https://api.github.com/b";
		expect(rewriteHosts(text, { "api.github.com": "api.example.com" })).toBe(
			"https://api.example.com/a https://api.example.com/b",
		);
	});
	it("无映射或同值原样返回", () => {
		const text = "https://api.github.com/a";
		expect(rewriteHosts(text, {})).toBe(text);
		expect(rewriteHosts(text, { "api.github.com": "api.github.com" })).toBe(text);
	});
	it("不做子串误伤", () => {
		const text = "https://api.github.com.evil.tld/a";
		expect(rewriteHosts(text, { "api.github.com": "x.test" })).toBe(text);
	});
});

describe("配置归一化", () => {
	it("host 转小写、丢空行", () => {
		const out = normalizePublicConfig({ domainMappings: { "RAW.GitHubUserContent.com": "Raw.Example.com", " ": "x" } });
		expect(out.domainMappings).toEqual({ "raw.githubusercontent.com": "raw.example.com" });
	});
	it("布尔字段按语义收口", () => {
		expect(normalizePublicConfig({ artifactProxy: "no" }).artifactProxy).toBe(false);
		expect(normalizePublicConfig({ artifactProxy: 0 }).artifactProxy).toBe(false);
		expect(normalizePublicConfig({ browseEnabled: "on" }).browseEnabled).toBe(true);
	});
	it("base64 工具往返", () => {
		expect(new TextDecoder().decode(fromBase64(toBase64(new TextEncoder().encode("中文"))))).toBe("中文");
	});
});
