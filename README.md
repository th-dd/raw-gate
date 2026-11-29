# raw-gate

个人自用的 GitHub 资源代理 Worker：raw / release / codeload / GitHub API / Actions artifacts，带一个管理后台和只读代码浏览。单 Worker 部署单元，前端是静态资源，配置存 D1（Token 加密存）。

## 用法

把完整上游 URL 拼在站点根后面：

```
https://<站点>/https://raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>
https://<站点>/https://codeload.github.com/<owner>/<repo>/zip/refs/heads/<branch>
https://<站点>/https://api.github.com/repos/<owner>/<repo>
https://<站点>/actions/<owner>/<repo>/<artifact_id>
```

私有仓库：

```bash
git clone https://<user>:<token>@<站点>/https://github.com/<owner>/<repo>.git
```

`github.com` 只放行 git 协议路径（`info/refs`、`git-upload-pack`、`git-receive-pack`），HTML 页面一律 403。

后台在 `/#/dashboard`，代码浏览在 `/#/browse`。

## 部署

主推：在 Cloudflare dash 里连这个仓库自动构建部署。

1. Fork 或直接用你自己的仓库，在 CF dash → Workers → 创建 → 连接 Git 仓库
2. 建一个 D1 数据库和一个 KV 命名空间，绑到 Worker 上，绑定名分别是 `DB`、`KV`
3. 把 `wrangler.toml` 里的 `database_id`、KV `id` 换成你自己的
4. 部署后执行一次迁移：`wrangler d1 migrations apply raw-gate --remote`
5. 设置密钥：`wrangler secret put ADMIN_TOKEN`（至少 16 位随机串）
6. 打开站点，用这个 token 登录后台

备选：GitHub Actions + Secrets，适合要 CI 校验或频繁改代码时。Secrets 需要 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`D1_DATABASE_ID`、`KV_NAMESPACE_ID`。

本地开发：

```bash
pnpm install
echo 'ADMIN_TOKEN=dev-token-please-change' > .dev.vars
pnpm db:migrate      # 本地 D1 迁移
pnpm dev             # http://127.0.0.1:8787
pnpm test            # 单测
pnpm build           # 前端产物到 dist/
```

## Token 与轮换

GitHub Token 用 `ADMIN_TOKEN` 经 HKDF-SHA256 派生密钥、AES-GCM 加密后存 D1，后台只显示掩码。

换 `ADMIN_TOKEN` 时：先在后台调 `POST /api/admin/rotate`（body: `{oldToken,newToken}`）重封密文并把 `key_version` 加一，再 `wrangler secret put ADMIN_TOKEN` 换成新值。不跑这一步，旧密文直接解不开。

## 使用范围

给自己顺手用：下 release、拉 raw 文件、clone 自己的私有库。顺便交代几句边界，省得以后踩坑：

- 只转发文件类请求，`github.com` 的页面本身不经过这里——那些页面本来也该由 GitHub 自己渲染，还不用管登录态，反而省事
- Worker 名字没带 `proxy`，纯属习惯，读着顺
- 入站只认几个 GitHub 域名，`/api/gh/*` 也只开了只读的几条路径，顺手把口子收窄，万一被拿去当公网代理也不至于太难看
- 一个人用，不挂公开列表、也不对着外提供服务

CF 的条款主要是照着「托管网站」的场景写的，纯文件转发算它没太细想过的用法，免费版上跑还是留点余量稳妥；哪天想接优选 IP，心里有数就行。真被限了也就是换个域名重来，这个量级不至于。

## 许可

MIT。行为参考 [hubporg/CF-GitHub-Proxy](https://github.com/hubporg/CF-GitHub-Proxy)（Copyright (c) 2025 Geekertao，源自 [hunshcn/gh-proxy](https://github.com/hunshcn/gh-proxy)），代码重写、未直接沿用。
