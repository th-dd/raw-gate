import DOMPurify from "dompurify";
import { marked } from "marked";
import { createIcons, ChevronRight, Download, GitBranch, Layers, LogOut, Plus, RefreshCw, Save, Trash2, FileCode2, Folder, Copy, ExternalLink, ShieldCheck, KeyRound, Link2, Info } from "lucide";

const TOKEN_KEY = "er_token";
const app = document.getElementById("app");
const statusEl = document.getElementById("status");
const logoutBtn = document.getElementById("logout");

const params = new URLSearchParams(location.search);
if (params.get("t")) sessionStorage.setItem(TOKEN_KEY, params.get("t"));
let adminToken = sessionStorage.getItem(TOKEN_KEY) ?? "";
let config = null;
let browseState = { owner: "", repo: "", branch: "", tree: [], filter: "" };
let highlighter = null;

const ICONS = { ChevronRight, Download, GitBranch, Layers, LogOut, Plus, RefreshCw, Save, Trash2, FileCode2, Folder, Copy, ExternalLink, ShieldCheck, KeyRound, Link2, Info };

function icons() {
	createIcons({ icons: ICONS, attrs: { class: "octicon", width: 14, height: 14, "stroke-width": 1.8 } });
}

function render() {
	const hash = location.hash || "#/dashboard";
	statusEl.textContent = adminToken ? "已登录" : "未登录";
	statusEl.className = adminToken ? "Label is-success ml-2" : "Label is-muted ml-2";
	logoutBtn.hidden = !adminToken;
	for (const link of document.querySelectorAll("[data-nav]")) {
		if (link.getAttribute("href") === hash) link.setAttribute("aria-current", "page");
		else link.removeAttribute("aria-current");
	}
	if (hash.startsWith("#/browse")) return viewBrowse();
	if (!adminToken) return viewLogin();
	return viewDashboard();
}

async function api(path, options = {}) {
	const headers = new Headers(options.headers);
	if (adminToken) headers.set("authorization", "Bearer " + adminToken);
	if (options.body) headers.set("content-type", "application/json");
	const response = await fetch(path, { ...options, headers });
	if (response.status === 401) {
		adminToken = "";
		config = null;
		sessionStorage.removeItem(TOKEN_KEY);
		render();
		throw new Error("登录已失效");
	}
	const text = await response.text();
	const data = text ? JSON.parse(text) : null;
	if (!response.ok) throw new Error(data?.error ?? response.statusText);
	return data;
}

async function copy(text, holder) {
	try {
		await navigator.clipboard.writeText(text);
		holder.textContent = "已复制";
	} catch {
		holder.textContent = "复制失败";
	}
	setTimeout(() => (holder.textContent = ""), 1500);
}

function notice(text, kind = "ok") {
	const p = document.createElement("p");
	p.className = kind === "ok" ? "text-small color-fg-success mt-2" : "text-small color-fg-danger mt-2";
	p.textContent = text;
	return p;
}

function fmtTime(ms) {
	if (!ms) return "—";
	return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

function viewLogin() {
	app.innerHTML = `
		<div class="login-wrap">
			<div class="card">
				<div class="card-header"><h2 class="h4">登录</h2><span class="Label is-muted">ADMIN_TOKEN</span></div>
				<div class="card-body">
					<p class="color-fg-muted text-small mb-3">本机自用；token 存在 sessionStorage，关标签页即失效。</p>
					<form id="login-form">
						<input id="token" class="form-control input-block mono mb-2" type="password" placeholder="ADMIN_TOKEN" autocomplete="current-password" />
						<button class="btn btn-primary btn-block" type="submit">进入</button>
						<div id="err"></div>
					</form>
				</div>
			</div>
		</div>`;
	document.getElementById("login-form").addEventListener("submit", async (event) => {
		event.preventDefault();
		const token = document.getElementById("token").value.trim();
		const holder = document.getElementById("err");
		try {
			const response = await fetch("/api/admin/login", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ token }),
			});
			if (!response.ok) throw new Error("token 不对");
			adminToken = token;
			sessionStorage.setItem(TOKEN_KEY, token);
			location.hash = "#/dashboard";
		} catch (error) {
			holder.replaceChildren(notice(error.message, "bad"));
		}
	});
	icons();
}

function mappingRowsFor(from, to) {
	return (
		'<div class="mapping-grid mapping-row mb-2">' +
		'<input class="form-control input-sm mono" data-from placeholder="raw.githubusercontent.com" value="' + from + '" />' +
		'<span class="color-fg-muted mx-1">→</span>' +
		'<input class="form-control input-sm mono" data-to placeholder="raw.example.com" value="' + to + '" />' +
		'<button class="btn btn-sm btn-octicon" data-remove type="button" aria-label="删除"><i data-lucide="trash-2"></i></button>' +
		"</div>"
	);
}

function mappingRows() {
	const entries = Object.entries(config?.domainMappings ?? {});
	const rows = entries.length ? entries : [["", ""]];
	return rows
		.map(
			([from, to]) => `
		<div class="mapping-grid mapping-row mb-2">
			<input class="form-control input-sm mono" data-from placeholder="raw.githubusercontent.com" value="${from}" />
			<span class="color-fg-muted mx-1">→</span>
			<input class="form-control input-sm mono" data-to placeholder="raw.example.com" value="${to}" />
			<button class="btn btn-sm btn-octicon" data-remove type="button" aria-label="删除"><i data-lucide="trash-2"></i></button>
		</div>`,
		)
		.join("");
}

const SNIPPETS = [
	["文件", "/https://raw.githubusercontent.com/&lt;owner&gt;/&lt;repo&gt;/&lt;branch&gt;/&lt;path&gt;"],
	["归档", "/https://codeload.github.com/&lt;owner&gt;/&lt;repo&gt;/zip/refs/heads/&lt;branch&gt;"],
	["API", "/https://api.github.com/repos/&lt;owner&gt;/&lt;repo&gt;"],
	["产物", "/actions/&lt;owner&gt;/&lt;repo&gt;/&lt;artifact_id&gt;"],
	["私有库", "git clone https://&lt;user&gt;:&lt;token&gt;@&lt;host&gt;/https://github.com/&lt;owner&gt;/&lt;repo&gt;.git"],
];

function viewDashboard() {
	if (!config) return loadDashboard();
	app.innerHTML = `
		<div class="layout-2col">
			<div class="d-flex flex-column gap-3">
				<div class="card">
					<div class="card-header">
						<h2 class="h4"><i data-lucide="link-2" class="mr-1"></i>域名映射</h2>
						<div class="d-flex gap-2">
							<button id="fill-hosts" class="btn btn-sm" type="button"><i data-lucide="refresh-cw" class="mr-1"></i>预填全部</button>
							<button id="add-mapping" class="btn btn-sm" type="button"><i data-lucide="plus" class="mr-1"></i>新增</button>
						</div>
					</div>
					<div class="card-body">
						<p class="color-fg-muted text-small mb-3">只重写返回给客户端的链接域名（跟随跳转的 Location、/api/gh 返回的 JSON），不参与入站解析；两列一样则不生效，留空整段不启用。</p>
						<div id="mappings">${mappingRows()}</div>
					</div>
				</div>

				<div class="card">
					<div class="card-header">
						<h2 class="h4"><i data-lucide="key-round" class="mr-1"></i>GitHub Token</h2>
						<span class="Label ${config.tokenSet ? "is-success" : "is-danger"}">${config.tokenSet ? "已配置" : "未配置"}</span>
					</div>
					<div class="card-body">
						<div class="d-flex gap-2">
							<input id="gh-token" class="form-control input-sm mono" placeholder="${config.githubToken ?? "ghp_..."}" autocomplete="off" />
							<button id="save-token" class="btn btn-sm btn-primary" type="button"><i data-lucide="save" class="mr-1"></i>保存</button>
							<button id="test-token" class="btn btn-sm" type="button"><i data-lucide="shield-check" class="mr-1"></i>验证</button>
							<button id="clear-token" class="btn btn-sm" type="button"><i data-lucide="trash-2" class="mr-1"></i>清除</button>
						</div>
						<p class="color-fg-muted text-small mt-2 mb-0">留空不覆盖，只写不回显；AES-GCM 加密存 D1。最后更新：${fmtTime(config.tokenUpdatedAt)}</p>
						<div id="token-msg"></div>
					</div>
				</div>

				<div class="card">
					<div class="card-header"><h2 class="h4"><i data-lucide="layers" class="mr-1"></i>功能开关</h2></div>
					<div class="card-body">
						<div class="form-checkbox mb-2">
							<label><input id="artifact" type="checkbox" ${config.artifactProxy ? "checked" : ""} /> Actions 产物代理（<span class="mono">/actions/*</span>）</label>
						</div>
						<div class="form-checkbox">
							<label><input id="browse" type="checkbox" ${config.browseEnabled ? "checked" : ""} /> 只读代码浏览（<span class="mono">/api/gh/*</span> 与 <span class="mono">#/browse</span>）</label>
						</div>
					</div>
					<div class="card-body d-flex flex-items-center gap-2" style="border-top:1px solid var(--borderColor-default)">
						<button id="save" class="btn btn-primary btn-sm" type="button"><i data-lucide="save" class="mr-1"></i>保存配置</button>
						<span id="msg"></span>
					</div>
				</div>

				<div class="card">
					<div class="card-header"><h2 class="h4"><i data-lucide="shield-check" class="mr-1"></i>轮换 ADMIN_TOKEN</h2></div>
					<div class="card-body">
						<p class="color-fg-muted text-small mb-3">用旧 token 解、新 token 重封，<span class="mono">key_version</span> 加一；随后把 secret 换成新值，否则旧密文解不开。</p>
						<div class="d-flex gap-2 mb-2">
							<input id="old-token" class="form-control input-sm mono" type="password" placeholder="旧 token" autocomplete="off" />
							<input id="new-token" class="form-control input-sm mono" type="password" placeholder="新 token（≥16 位）" autocomplete="off" />
							<button id="rotate" class="btn btn-sm" type="button">轮换</button>
						</div>
						<div id="rotate-msg"></div>
					</div>
				</div>
			</div>

			<aside class="d-flex flex-column gap-3">
				<div class="card">
					<div class="card-header"><h2 class="h4"><i data-lucide="info" class="mr-1"></i>状态</h2></div>
					<div class="card-body">
						<dl class="stat-list">
							<dt>GitHub Token</dt><dd>${config.tokenSet ? '<span class="Label is-success">已配置</span>' : '<span class="Label is-danger">未配置</span>'}</dd>
							<dt>key_version</dt><dd class="mono">${config.keyVersion}</dd>
							<dt>产物代理</dt><dd>${config.artifactProxy ? "开" : "关"}</dd>
							<dt>代码浏览</dt><dd>${config.browseEnabled ? "开" : "关"}</dd>
							<dt>绑定</dt><dd class="mono">ASSETS · DB · KV</dd>
						</dl>
					</div>
				</div>
				<div class="card">
					<div class="card-header"><h2 class="h4"><i data-lucide="link-2" class="mr-1"></i>用法</h2><span class="Label is-muted">点复制</span></div>
					<div class="card-body">
						${SNIPPETS.map(
							([label, path], index) => `
							<div class="hint-row"><span class="text-small color-fg-muted">${label}</span><span class="text-small color-fg-success" id="cp-${index}"></span></div>
							<pre class="snippet" data-snippet="${index}">${location.origin}${path}</pre>`,
						).join("")}
					</div>
				</div>
			</aside>
		</div>`;
	wireDashboard();
	icons();
	if (new URLSearchParams(location.search).get("prefill")) document.getElementById("fill-hosts").click();
}

async function loadDashboard() {
	app.innerHTML = '<div class="blankslate"><span class="spinner"></span></div>';
	try {
		config = await api("/api/admin/config");
	} catch (error) {
		app.innerHTML = `<p class="color-fg-danger">${error.message}</p>`;
		return;
	}
	viewDashboard();
}

function wireDashboard() {
	const msg = document.getElementById("msg");
	const say = (text, bad = false) => msg.replaceChildren(notice(text, bad ? "bad" : "ok"));

	document.getElementById("add-mapping").addEventListener("click", () => {
		document.getElementById("mappings").insertAdjacentHTML("beforeend", mappingRows().split("</div>")[0] + "</div>");
		icons();
	});
	document.getElementById("fill-hosts").addEventListener("click", async () => {
		const msgEl = document.getElementById("msg");
		try {
			const data = await api("/api/admin/hosts");
			const existing = new Set([...document.querySelectorAll(".mapping-row [data-from]")].map((input) => input.value.trim().toLowerCase()));
			const hosts = [...(data.hosts ?? []), ...(data.wildcard ?? [])].filter((host) => !existing.has(host.toLowerCase()));
			const firstRow = document.querySelector(".mapping-row");
			if (firstRow) {
				const from = firstRow.querySelector("[data-from]");
				const to = firstRow.querySelector("[data-to]");
				if (!from.value.trim() && hosts.length) {
					from.value = hosts.shift();
					to.value = from.value;
				}
			}
			const box = document.getElementById("mappings");
			for (const host of hosts) {
				box.insertAdjacentHTML("beforeend", mappingRowsFor(host, host));
			}
			icons();
			msgEl.replaceChildren(notice(hosts.length || firstRow ? "已预填，改第二列成你自己的域名" : "没有可预填的域名"));
		} catch (error) {
			msgEl.replaceChildren(notice(error.message, "bad"));
		}
	});
	document.getElementById("mappings").addEventListener("click", (event) => {
		if (!event.target.closest("[data-remove]")) return;
		const rows = document.querySelectorAll(".mapping-row");
		const row = event.target.closest(".mapping-row");
		if (rows.length > 1) row.remove();
		else row.querySelectorAll("input").forEach((input) => (input.value = ""));
	});
	document.getElementById("save").addEventListener("click", async () => {
		const domainMappings = {};
		for (const row of document.querySelectorAll(".mapping-row")) {
			const from = row.querySelector("[data-from]").value.trim();
			const to = row.querySelector("[data-to]").value.trim();
			if (from && to) domainMappings[from] = to;
		}
		try {
			config = await api("/api/admin/config", {
				method: "PUT",
				body: JSON.stringify({
					domainMappings,
					artifactProxy: document.getElementById("artifact").checked,
					browseEnabled: document.getElementById("browse").checked,
				}),
			});
			say("已保存");
			setTimeout(() => viewDashboard(), 700);
		} catch (error) {
			say(error.message, true);
		}
	});

	const tokenMsg = document.getElementById("token-msg");
	document.getElementById("save-token").addEventListener("click", async () => {
		const input = document.getElementById("gh-token");
		const token = input.value.trim();
		if (!token) return tokenMsg.replaceChildren(notice("先填 Token", "bad"));
		try {
			await api("/api/admin/token", { method: "PUT", body: JSON.stringify({ githubToken: token }) });
			tokenMsg.replaceChildren(notice("已加密保存"));
			await loadDashboard();
		} catch (error) {
			tokenMsg.replaceChildren(notice(error.message, "bad"));
		}
	});
	document.getElementById("test-token").addEventListener("click", async () => {
		tokenMsg.replaceChildren(notice("验证中…"));
		try {
			const response = await fetch("/api/gh/repos/octocat/Hello-World/contents/README");
			if (!response.ok) throw new Error("GitHub 回 " + response.status);
			tokenMsg.replaceChildren(notice("可用"));
		} catch (error) {
			tokenMsg.replaceChildren(notice(error.message, "bad"));
		}
	});
	document.getElementById("clear-token").addEventListener("click", async () => {
		try {
			await api("/api/admin/token", { method: "PUT", body: JSON.stringify({ githubToken: "" }) });
			await loadDashboard();
		} catch (error) {
			tokenMsg.replaceChildren(notice(error.message, "bad"));
		}
	});

	const rotateMsg = document.getElementById("rotate-msg");
	document.getElementById("rotate").addEventListener("click", async () => {
		const oldToken = document.getElementById("old-token").value.trim();
		const newToken = document.getElementById("new-token").value.trim();
		if (!oldToken || !newToken) return rotateMsg.replaceChildren(notice("两个都要填", "bad"));
		try {
			const data = await api("/api/admin/rotate", { method: "POST", body: JSON.stringify({ oldToken, newToken }) });
			rotateMsg.replaceChildren(notice("已重封，key_version=" + data.keyVersion + "；现在去换 secret"));
		} catch (error) {
			rotateMsg.replaceChildren(notice(error.message, "bad"));
		}
	});

	for (const pre of document.querySelectorAll("[data-snippet]")) {
		pre.style.cursor = "pointer";
		pre.addEventListener("click", () => copy(pre.textContent, document.getElementById("cp-" + pre.dataset.snippet)));
	}
}

async function plainFetch(path, headers = undefined) {
	const response = await fetch(path, { headers });
	if (!response.ok) {
		const text = await response.text();
		let message = response.statusText;
		try {
			message = JSON.parse(text).error ?? message;
		} catch {
			// 非 JSON 错误体
		}
		throw new Error(message);
	}
	return response;
}

async function highlight(code, lang) {
	if (!highlighter) {
		const shiki = await import("shiki");
		highlighter = await shiki.createHighlighter({
			themes: ["github-dark"],
			langs: ["javascript", "typescript", "json", "markdown", "python", "go", "rust", "yaml", "bash", "html", "css", "sql", "java", "c", "cpp", "php", "ruby", "toml", "dockerfile", "xml", "diff", "plaintext"],
		});
	}
	const loaded = highlighter.getLoadedLanguages();
	const safe = lang && loaded.includes(lang) ? lang : "plaintext";
	return highlighter.codeToHtml(code, { lang: safe, theme: "github-dark" });
}

function guessLang(path) {
	const ext = path.split(".").pop()?.toLowerCase() ?? "";
	const map = {
		js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript",
		json: "json", jsonc: "json", md: "markdown", py: "python", go: "go", rs: "rust", yml: "yaml", yaml: "yaml",
		sh: "bash", bash: "bash", zsh: "bash", html: "html", htm: "html", css: "css", scss: "css", sql: "sql",
		java: "java", c: "c", h: "c", cpp: "cpp", cc: "cpp", php: "php", rb: "ruby", toml: "toml", ini: "ini",
		dockerfile: "dockerfile", xml: "xml", svg: "xml", diff: "diff", patch: "diff",
	};
	return map[ext] ?? "";
}

function fmtSize(bytes) {
	if (bytes === undefined || bytes === null) return "—";
	if (bytes < 1024) return bytes + " B";
	if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
	return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function rawUrlOf(path) {
	return location.origin + "/https://raw.githubusercontent.com/" + browseState.owner + "/" + browseState.repo + "/" + browseState.branch + "/" + path;
}

function newTab(url) {
	window.open(url, "_blank", "noopener");
}

function treeRow(item) {
	const depth = item.path.split("/").length - 1;
	const name = item.path.split("/").pop();
	const isTree = item.type === "tree";
	return (
		'<div class="tree-row trunc ' + (isTree ? "is-tree" : "") + '" data-kind="' + item.type + '" data-path="' + item.path + '" data-sha="' + (item.sha ?? "") + '" title="' + item.path + '" style="padding-left:' + (8 + depth * 12) + 'px">' +
		'<span class="caret">' + (isTree ? '<i data-lucide="chevron-right"></i>' : "") + "</span>" +
		'<i data-lucide="' + (isTree ? "folder" : "file-code-2") + '"></i>' +
		'<span class="trunc">' + name + "</span></div>"
	);
}

function dirEntries(data) {
	return (data.tree ?? []).filter((item) => item.type === "blob" || item.type === "tree");
}

async function toggleDir(row) {
	const existing = row.nextElementSibling;
	if (row.dataset.loaded === "1" && existing) {
		existing.hidden = !existing.hidden;
		row.querySelector(".caret")?.classList.toggle("is-open", !existing.hidden);
		return;
	}
	const box = document.createElement("div");
	box.className = "tree-children";
	row.after(box);
	row.dataset.loaded = "1";
	row.querySelector(".caret")?.classList.add("is-open");
	box.innerHTML = '<div class="color-fg-muted text-small p-1">加载中…</div>';
	try {
		const response = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/git/trees/" + row.dataset.sha);
		const data = await response.json();
		const entries = dirEntries(data);
		box.innerHTML = entries.length ? entries.map(treeRow).join("") : '<div class="color-fg-muted text-small p-1">空目录</div>';
		icons();
	} catch (error) {
		box.innerHTML = '<div class="color-fg-danger text-small p-1">' + error.message + "</div>";
	}
}

async function viewBrowse() {
	if (!adminToken) return viewLogin();
	const query = new URLSearchParams(location.search);
	if (!browseState.owner && query.get("o")) {
		browseState.owner = query.get("o");
		browseState.repo = query.get("r") ?? "";
		browseState.branch = query.get("b") ?? "";
	}
	app.innerHTML = `
		<div class="card mb-3">
			<div class="card-body d-flex flex-wrap flex-items-center gap-2">
				<input id="owner" class="form-control input-sm" style="width:150px" placeholder="owner" value="${browseState.owner}" />
				<input id="repo" class="form-control input-sm" style="width:190px" placeholder="repo" value="${browseState.repo}" />
				<select id="branch" class="form-select input-sm" style="width:210px" title="分支"><option value="">分支…</option></select>
				<button id="load" class="btn btn-sm" type="button"><i data-lucide="refresh-cw" class="mr-1"></i>加载</button>
				<input id="filter" class="form-control input-sm ml-auto" style="width:200px" placeholder="筛选路径（跨目录）" value="${browseState.filter}" />
				<span id="browse-msg" class="color-fg-muted text-small"></span>
			</div>
		</div>
		<div class="d-flex gap-3 flex-items-start">
			<div id="tree" class="card pane" style="width:300px;flex:none;padding:8px;min-height:280px"></div>
			<div id="file" class="card pane flex-1" style="min-height:280px;padding:12px"></div>
		</div>`;
	icons();
	document.getElementById("load").addEventListener("click", loadRoot);
	document.getElementById("filter").addEventListener("input", (event) => {
		browseState.filter = event.target.value.trim().toLowerCase();
		applyFilter();
	});
	document.getElementById("branch").addEventListener("change", (event) => {
		browseState.branch = event.target.value;
		loadRoot();
	});
	const tree = document.getElementById("tree");
	tree.addEventListener("click", (event) => {
		const row = event.target.closest(".tree-row");
		if (!row) return;
		const openNew = event.ctrlKey || event.metaKey || event.shiftKey;
		if (row.dataset.kind === "tree") {
			if (openNew) newTab(rawUrlOf(row.dataset.path) + "/");
			else toggleDir(row);
			return;
		}
		if (openNew) newTab(rawUrlOf(row.dataset.path));
		else openFile(row.dataset.path);
	});
	tree.addEventListener("auxclick", (event) => {
		if (event.button !== 1) return;
		const row = event.target.closest(".tree-row");
		if (!row) return;
		newTab(rawUrlOf(row.dataset.path) + (row.dataset.kind === "tree" ? "/" : ""));
	});
	if (!browseState.owner) {
		document.getElementById("file").innerHTML = '<div class="blankslate"><i data-lucide="folder" class="octicon"></i><p class="color-fg-muted">填 owner / repo，再点加载</p></div>';
		icons();
		return;
	}
	await loadRoot();
	const openPath = query.get("p");
	if (openPath) await openFile(openPath);
}

async function loadRoot() {
	const msg = document.getElementById("browse-msg");
	browseState.owner = document.getElementById("owner").value.trim();
	browseState.repo = document.getElementById("repo").value.trim();
	if (!browseState.owner || !browseState.repo) {
		msg.textContent = "owner/repo 必填";
		return;
	}
	msg.textContent = "加载中…";
	browseState.flat = null;
	try {
		await loadBranches();
		const response = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/git/trees/" + browseState.branch);
		const data = await response.json();
		const entries = dirEntries(data);
		const tree = document.getElementById("tree");
		tree.innerHTML = entries.length ? entries.map(treeRow).join("") : '<p class="color-fg-muted text-small p-2">空仓库</p>';
		icons();
		msg.textContent = entries.length + " 项";
		document.getElementById("file").innerHTML = '<div class="blankslate"><i data-lucide="file-code-2" class="octicon"></i><p class="color-fg-muted">左侧点一个文件；Ctrl / 中键在新标签打开</p></div>';
		if (browseState.filter) applyFilter();
		const readme = entries.find((item) => item.type === "blob" && /^readme(\.[a-z]+)?$/i.test(item.path));
		if (readme) openFile(readme.path);
	} catch (error) {
		msg.textContent = error.message;
	}
}

async function loadBranches() {
	const select = document.getElementById("branch");
	try {
		const response = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/branches?per_page=100");
		const list = await response.json();
		if (!Array.isArray(list) || !list.length) throw new Error("no branch");
		const names = list.map((item) => item.name);
		if (browseState.branch && !names.includes(browseState.branch)) names.unshift(browseState.branch);
		if (!browseState.branch) browseState.branch = names[0];
		select.innerHTML = names.map((name) => '<option value="' + name + '">' + name + "</option>").join("");
		select.value = browseState.branch;
	} catch {
		if (!browseState.branch) browseState.branch = "main";
		select.innerHTML = '<option value="' + browseState.branch + '">' + browseState.branch + "</option>";
		select.value = browseState.branch;
	}
}

async function applyFilter() {
	const tree = document.getElementById("tree");
	if (!browseState.filter) {
		await loadRoot();
		return;
	}
	if (!browseState.flat) {
		tree.innerHTML = '<div class="color-fg-muted text-small p-2">加载中…</div>';
		try {
			const response = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/git/trees/" + browseState.branch + "?recursive=1");
			const data = await response.json();
			browseState.flat = dirEntries(data);
		} catch (error) {
			tree.innerHTML = '<div class="color-fg-danger text-small p-2">' + error.message + "</div>";
			return;
		}
	}
	const hits = browseState.flat.filter((item) => item.path.toLowerCase().includes(browseState.filter)).slice(0, 2000);
	tree.innerHTML = hits.length ? hits.map(treeRow).join("") : '<p class="color-fg-muted text-small p-2">没有匹配的路径</p>';
	icons();
}

function resolveRepoPath(href, path) {
	const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
	const clean = href.split("#")[0].trim();
	if (!clean || clean.startsWith("/")) return "";
	return dir + clean.replace(/^\.\//, "");
}

function renderMarkdown(text, path) {
	const html = marked.parse(text, { gfm: true, async: false, breaks: false });
	const box = document.createElement("div");
	box.className = "markdown-body";
	box.innerHTML = DOMPurify.sanitize(html, { ADD_ATTR: ["target", "rel"] });
	for (const img of box.querySelectorAll("img[src]")) {
		const src = img.getAttribute("src");
		if (/^[a-z]+:/i.test(src) || src.startsWith("#")) continue;
		img.setAttribute("src", rawUrlOf(resolveRepoPath(src, path) || src));
		img.setAttribute("loading", "lazy");
	}
	for (const link of box.querySelectorAll("a[href]")) {
		const href = link.getAttribute("href");
		link.setAttribute("target", "_blank");
		link.setAttribute("rel", "noreferrer noopener");
		if (/^[a-z]+:/i.test(href) || href.startsWith("#")) continue;
		const target = resolveRepoPath(href, path);
		if (target) link.setAttribute("href", "https://github.com/" + browseState.owner + "/" + browseState.repo + "/blob/" + browseState.branch + "/" + target);
	}
	return box;
}

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif", "svg"]);
const PDF_EXT = new Set(["pdf"]);
const BINARY_EXT = new Set([
	"gpg", "sig", "asc", "zip", "gz", "tgz", "tar", "bz2", "xz", "zst", "7z", "rar", "jar", "war",
	"class", "pyc", "wasm", "woff", "woff2", "ttf", "otf", "eot", "mp3", "mp4", "webm", "ogg", "wav",
	"mov", "so", "dylib", "dll", "exe", "bin", "dat", "db", "sqlite", "sqlite3", "psd", "ai", "sketch",
]);
const MAX_INLINE = 2 * 1024 * 1024;

function extOf(path) {
	const name = path.split("/").pop() ?? "";
	if (!name.includes(".")) return "";
	return name.split(".").pop().toLowerCase();
}

function kindOf(path) {
	const ext = extOf(path);
	if (IMAGE_EXT.has(ext)) return "image";
	if (PDF_EXT.has(ext)) return "pdf";
	if (BINARY_EXT.has(ext)) return "binary";
	if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
	return "text";
}

function looksBinary(text) {
	if (text.includes("\u0000")) return true;
	const sample = text.slice(0, 4000);
	let odd = 0;
	for (const char of sample) if (char === "\uFFFD") odd += 1;
	return sample.length > 0 && odd / sample.length > 0.05;
}

function breadcrumb(path) {
	const bc = document.getElementById("bc");
	if (!bc) return;
	const parts = path.split("/");
	const trail = parts.map((part, index) => {
		const target = parts.slice(0, index + 1).join("/");
		const last = index === parts.length - 1;
		return last ? "<span>" + part + "</span>" : '<button data-jump="' + target + '">' + part + "</button><span>/</span>";
	});
	bc.innerHTML = '<button data-jump="">' + browseState.repo + "</button><span>/</span>" + trail.join("");
	for (const button of bc.querySelectorAll("[data-jump]")) {
		button.addEventListener("click", () => {
			const target = button.dataset.jump;
			if (target) openFile(target);
		});
	}
}

function fileHead(size) {
	return (
		'<div class="file-head"><div class="bc grow" id="bc"></div>' +
		'<span class="Label is-muted" id="file-size">' + (size === null ? "—" : fmtSize(size)) + "</span>" +
		'<button id="copy-link" class="btn btn-sm" type="button"><i data-lucide="copy" class="mr-1"></i>复制链接</button>' +
		'<a class="btn btn-sm" href="RAWURL" target="_blank" rel="noreferrer"><i data-lucide="external-link" class="mr-1"></i>原始</a>' +
		'<span id="copy-msg" class="text-small color-fg-success"></span></div>'
	);
}

function binaryCard(path, size, rawUrl) {
	const name = path.split("/").pop();
	return (
		'<div class="blankslate"><i data-lucide="file-code-2" class="octicon"></i>' +
		'<h3 class="blankslate-heading">二进制文件</h3>' +
		'<p class="color-fg-muted">' + name + " · " + fmtSize(size) + " · 不渲染，直接下载。</p>" +
		'<a class="btn btn-primary btn-sm mt-2" href="' + rawUrl + '" download><i data-lucide="download" class="mr-1"></i>下载</a></div>'
	);
}

async function openFile(path) {
	const file = document.getElementById("file");
	file.innerHTML = '<div class="blankslate"><span class="spinner"></span></div>';
	const rawUrl = rawUrlOf(path);
	const kind = kindOf(path);
	let lastCode = "";
	let mode = "preview";

	const paint = (size, body) => {
		file.innerHTML = fileHead(size).split("RAWURL").join(rawUrl) + body;
		icons();
		breadcrumb(path);
		document.getElementById("copy-link").addEventListener("click", () => copy(rawUrl, document.getElementById("copy-msg")));
	};

	const showMarkdown = async (code, size) => {
		const previewing = mode === "preview";
		paint(size, '<div class="file-body"><button id="md-toggle" class="btn btn-sm md-toggle" type="button">' + (previewing ? "源码" : "预览") + '</button><div id="md-slot"></div></div>');
		const slot = document.getElementById("md-slot");
		if (previewing) slot.appendChild(renderMarkdown(code, path));
		else slot.innerHTML = await highlight(code, "markdown");
		document.getElementById("md-toggle").addEventListener("click", async () => {
			mode = previewing ? "source" : "preview";
			await showMarkdown(code, size);
		});
	};

	try {
		if (kind === "image" || kind === "pdf") {
			paint(null, kind === "image" ? '<div class="preview"><img src="' + rawUrl + '" alt="' + path + '" /></div>' : '<object class="preview preview-pdf" data="' + rawUrl + '" type="application/pdf"><p class="color-fg-muted">浏览器不支持内嵌 PDF，点右上角「原始」。</p></object>');
			fetch(rawUrl, { method: "HEAD" })
				.then((head) => head.headers.get("content-length"))
				.then((length) => {
					const label = document.getElementById("file-size");
					if (label && length) label.textContent = fmtSize(Number(length));
				})
				.catch(() => {});
			return;
		}

		const response = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/contents/" + path + "?ref=" + browseState.branch);
		const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
		const data = isJson ? await response.json() : null;
		const size = data?.size ?? null;

		if (kind === "binary") {
			paint(size, binaryCard(path, size, rawUrl));
			return;
		}

		if (size !== null && size > MAX_INLINE) {
			paint(size, '<div class="blankslate"><i data-lucide="file-code-2" class="octicon"></i><h3 class="blankslate-heading">文件较大</h3><p class="color-fg-muted">' + fmtSize(size) + '，超过 2 MB，不内联高亮。</p><a class="btn btn-primary btn-sm mt-2" href="' + rawUrl + '" target="_blank" rel="noreferrer">原始打开</a></div>');
			return;
		}

		let code;
		if (data?.content) {
			code = new TextDecoder().decode(Uint8Array.from(atob(data.content.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
		} else {
			const raw = await plainFetch("/api/gh/repos/" + browseState.owner + "/" + browseState.repo + "/contents/" + path + "?ref=" + browseState.branch, { accept: "application/vnd.github.raw" });
			code = await raw.text();
		}
		if (looksBinary(code)) {
			paint(size, binaryCard(path, size ?? code.length, rawUrl));
			return;
		}
		lastCode = code;
		if (kind === "markdown") await showMarkdown(code, size);
		else paint(size, await highlight(code, guessLang(path)));
	} catch (error) {
		file.innerHTML = '<p class="color-fg-danger">' + error.message + "</p>";
	}
}
logoutBtn.addEventListener("click", () => {
	adminToken = "";
	config = null;
	sessionStorage.removeItem(TOKEN_KEY);
	location.hash = "#/dashboard";
	render();
});

window.addEventListener("hashchange", render);
render();
