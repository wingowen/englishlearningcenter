# 07 · 项目开发约束

三条硬约束，任何改动都必须满足；违反其中一条等同方案不成立。

## 1. 线上只部署静态网页

- 线上的唯一产物是 Vite 构建出的 `dist/`，即纯 HTML / JS / CSS / 静态图片音频。
- 不引入任何服务端运行时：不加 Cloudflare Functions、Netlify Functions、Workers 脚本、SSR、API 路由、数据库连接。
- 线上不得出现需要服务端密钥的调用；所有第三方请求都从浏览器直接发出。
- 部署目标：GitHub Pages（`wingowen.github.io/englishlearningcenter`）。Cloudflare Workers 那份仅作备份，`*.workers.dev` 在国内不可达。

## 2. 所有资源仅在本地处理

- 语料构建（`scripts/build-corpus.py`）、音频对齐（`scripts/align-audio.py`）、单文件打包（`scripts/pack-single.py`）只在本地跑，产物作为静态文件提交。
- Whisper / ffmpeg / Python 虚拟环境不进线上，也不进构建产物。
- AI 的重生成、批量分析、划词生成一律本地执行后把结果写回语料；线上只读取已落盘的 JSON。
- 判定口径：能在 `dist/` 里被静态引用的东西才算线上资源，其余都算本地处理。

## 3. `env=local` 控制本地能力

- 环境标识来自 `.env.local` 的 `env=local`；`npm run dev` 默认 local，线上构建默认 `production`。
- 构建期由 `vite.config.ts` 注入 `__APP_ENV__`，代码里统一用 `src/lib/env.ts` 的 `isLocal` / `APP_ENV` / `LOCAL_ONLY_HINT` 判断，禁止各处自行读环境变量。
- 只允许本地跑的能力（批量重生成、写语料、音频对齐）必须在 `isLocal` 为真时才可用；线上命中时返回 `LOCAL_ONLY_HINT` 提示，而不是静默失败或偷偷发请求。
- `.env.local` 不入库（`.gitignore` 已覆盖 `.env.*`），`.env.example` 入库作为模板。
