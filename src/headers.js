// 请求头/响应头白名单（AGENTS.md §4）
export const PASS_REQUEST_HEADERS = [
	"accept",
	"accept-encoding",
	"accept-language",
	"content-type",
	"content-length",
	"range",
	"if-match",
	"if-none-match",
	"if-modified-since",
	"if-unmodified-since",
	"if-range",
];

export const PASS_RESPONSE_HEADERS = [
	"content-type",
	"content-length",
	"content-disposition",
	"content-range",
	"accept-ranges",
	"content-encoding",
	"etag",
	"last-modified",
	"cache-control",
	"vary",
];

export const DROP_RESPONSE_HEADERS = [
	"set-cookie",
	"content-security-policy",
	"content-security-policy-report-only",
	"clear-site-data",
];

/** 客户端 -> 上游：只留白名单 + 指定 referer，其余（cf-*, cookie, host）全丢 */
export function upstreamHeaders(request, upstream) {
	const out = new Headers();
	for (const name of PASS_REQUEST_HEADERS) {
		const value = request.headers.get(name);
		if (value !== null) out.set(name, value);
	}
	out.set("referer", upstream.origin + "/");
	out.set("user-agent", request.headers.get("user-agent") ?? "raw-gate");
	// 上游固定要 identity：运行时可能已经解压却仍回 Content-Encoding，透传会与 body 不一致
	out.set("accept-encoding", "identity");
	return out;
}

/** 上游 -> 客户端：白名单透传，其余丢弃 */
export function downstreamHeaders(upstreamResponse, { dropEncoding = false } = {}) {
	const out = new Headers();
	for (const name of PASS_RESPONSE_HEADERS) {
		const value = upstreamResponse.headers.get(name);
		if (value !== null) out.set(name, value);
	}
	for (const name of DROP_RESPONSE_HEADERS) out.delete(name);
	if (dropEncoding) {
		// 读过 body 就必须两条一起删，否则客户端按错误长度截断（§4 第 8 条）
		out.delete("content-encoding");
		out.delete("content-length");
	}
	out.set("access-control-allow-origin", "*");
	return out;
}

export function jsonResponse(body, status = 200, extra = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
	});
}
