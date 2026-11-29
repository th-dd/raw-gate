// 只改写“返回给客户端”的链接域名（AGENTS.md §3.0）
const escape = (text) => text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

/** 把文本里 https://from/ 前缀换成 https://to/（不碰路径与查询） */
export function rewriteHosts(text, mappings) {
	const entries = Object.entries(mappings ?? {});
	if (!entries.length || !text) return text;
	let out = text;
	for (const [from, to] of entries) {
		if (!from || !to || from === to) continue;
		out = out.replace(new RegExp("https:\\/\\/" + escape(from) + "(?=[\\/\"]|$)", "gi"), "https://" + to);
	}
	return out;
}
