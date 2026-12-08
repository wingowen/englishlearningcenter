# English Learning Center（重建）

面向雅思的移动端 H5 精读工具。原为豆包闪应用，本仓库为独立重建版本。

## 文档

- [`docs/01-PRD.md`](docs/01-PRD.md) — 产品规格（18 个视图、交互与文案规范、验收要点）
- [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) — 技术架构与重构方案（平台适配层、状态、数据、AI 管线）
- [`docs/03-CONFIRM.md`](docs/03-CONFIRM.md) — 开工前的待确认清单
- [`docs/04-PLATFORM.md`](docs/04-PLATFORM.md) — 免费平台方案（托管 / AI 代理 / TTS / 存储选型，取代 03 的 A 组）
- [`docs/05-DATA-AUDIT.md`](docs/05-DATA-AUDIT.md) — 备份数据审计（覆盖矩阵、缺口、安全问题）

## 技术形态（暂定）

React 18 + Vite + TypeScript 的移动端 H5（PWA），静态托管在 Cloudflare Pages，AI 走一个 Cloudflare Worker 流式代理（模型用免费的 GLM-4.7-Flash），TTS 用浏览器 `speechSynthesis`，数据全部存在本机 IndexedDB。

## 状态

v0.1 可跑。已完成：语料迁移（5 篇 / 42 段 / 203 词条）、学习中心（雅思阅读 / 词条练习两张主卡置顶）、首页、单段精读（词条标注、划词条、系统 TTS、逐句精翻、词条抽屉、收藏）、词条练习（可按来源筛选）、雅思听力（含播放器与原文）。

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/
python3 scripts/build-corpus.py <backup.json>   # 重新生成 src/data/corpus.json
python3 scripts/pack-single.py dist/app-single.html   # 打成单文件，便于静态分发
```

调试入口：`/?view=reading&article=<id>&p=7`、`/?view=practice&phase=quiz` 可直接落到某一屏 / 某一题。

未完成：场景词库 / 笔记 / 形近词页面、AI 接入（划词生成与重生成目前只给提示）。听力音频在 `media/`，文件名与平台存储保持一致。

## 开发约束

1. 线上只部署静态网页，不引入任何服务端运行时。
2. 所有资源（语料构建、音频对齐、AI 重生成）只在本地处理，结果以静态文件提交。
3. 用 `.env.local` 的 `env=local` 控制本地能力，代码统一读 `src/lib/env.ts`。

细则见 `docs/07-CONSTRAINTS.md`。
