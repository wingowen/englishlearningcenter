# 06 · 部署到远程（免费静态托管）

## 先说产物

```
npm run build      # → dist/（852 KB，assets/ + index.html）
npm run pack       # → dist/app-single.html（421 KB，单文件，JS/CSS 全内联）
```

两个产物任选其一部署，效果一样：

- **`dist/`（推荐）**：常规静态站点，浏览器可按文件缓存，更新只换变动的 JS。
- **`dist/app-single.html`**：一个文件，适合直接拖进任何静态托管；缺点是没有分文件缓存、体积全量下载。

`vite.config.ts` 里 `base: './'`，所以放在域名根目录或子目录都能跑；页面切换用的是查询参数（`?view=`），不依赖路由重写，**不需要配 SPA fallback**。

音频不在产物里：两份听力音频托管在 `media.doubao.com`（CORS 为 `*`、支持 Range），换域名不影响播放。

## 方案 A：Cloudflare Pages（推荐，不填银行卡）

免费版明确 `no credit card required`，静态托管不限请求数、带宽不计量。

**方式一，直接上传（最快）**

1. 登录 Cloudflare → Workers & Pages → Create → Pages → Upload assets。
2. 把整个 `dist/` 文件夹拖进去（不是 `app-single.html`，除非你只想要单文件版）。
3. 得到 `https://<project>.pages.dev`，之后每次更新重新上传即可。

**方式二，接 GitHub（push 即部署）**

1. 仓库推到 GitHub。
2. Pages → Connect to Git → 选仓库，构建设置：
   - Framework preset：`None`
   - Build command：`npm run build`
   - Build output directory：`dist`
3. 首次构建约 1 分钟，之后每次 `git push` 自动发布。

## 方案 B：Netlify

仓库里已放好 `netlify.toml`（构建命令、发布目录、缓存头都配了），所以：

1. Netlify → Add new site → Import from Git → 选仓库，直接 Deploy，无需手填参数。
2. 或者本地一次性发布：`npm run build && npx netlify-cli deploy --prod --dir=dist`。

注意免费额度：现在是 300 credits/月（约 15 GB 带宽），用尽会暂停站点，不是无限。个人自用一般够，但别拿它当长期唯一入口。

## 方案 C：Vercel

Import 仓库 → Framework 自动识别 Vite → Output `dist`。免费版带宽 100 GB/月，个人自用足够；国内访问速度一般。

## 方案 D：GitHub Pages

`base: './'` 已经适配子路径，不需要改配置：

```bash
npm run build
npx gh-pages -d dist
```

仓库 Settings → Pages → 分支选 `gh-pages`。代价是公开仓库 + 国内访问偏慢。

## 部署后自检

1. 首页能出 5 篇文章、42 段、212 条词条统计。
2. 进「雅思听力」→ 任一材料 → 播放：能听到声音，拖进度条不报错（跨域已测通过）。
3. 点某句：从该句起播、播完停住。
4. 收藏、练习记录存在 `localStorage`：**换域名等于换存储**，本地开发时的收藏不会跟过去，这是预期行为。

## 之后怎么更新

```bash
# 改完代码
npm run build && npm run pack     # 两个产物都出
# Cloudflare：重新拖 dist/ 或 push 仓库
# Netlify：push 仓库或 netlify-cli deploy
```

语料更新走 `python3 scripts/build-corpus.py <backup.json>`，重新 build 即可；音频新增后先 `media/` 落文件、上传平台存储、写进 `src/data/media.ts`，再跑 `scripts/align-audio.py` 生成时间轴。

## 暂时不需要做的事

- 不需要 Cloudflare Worker / Functions：AI 是运行时由你自己填 Base URL + Key，不经过服务器。
- 不需要 R2 / 对象存储：音频已在平台存储，文章与词条在打包进 JS 的语料里。
- 不需要数据库：本地存储即可，账号与多端同步是后续版本的事。
