# 平台与部署方案（免费额度内跑起来）

> 取代 `03-CONFIRM.md` 的 A 组。结论先行：**这个 App 不需要"后端"，只需要三样外部资源——静态托管、一个能流式调模型的入口、系统级 TTS。三样都能落在免费额度里。**

> **要银行卡吗？不用。** Pages 和 Workers 免费版都明示「no credit card required」；Cloudflare 里强制绑卡的是 **R2 对象存储**（哪怕只用 10GB 免费额度也要先挂一张卡）。本方案不碰 R2——文章、笔记、音频全部在本机 IndexedDB。

## 1. 先排除三个会踩的坑

| 坑 | 事实 | 对本项目的影响 |
|---|---|---|
| 云函数超时 | Netlify 免费版同步函数 **10 秒**执行上限 | 精读主生成设计超时 180s，直接对不上。后台函数虽有 15 分钟，但只能异步触发，没法边生成边回显 |
| 免费额度改版 | Netlify 免费版改成 **300 credits/月**，带宽 20 credits/GB（≈15GB），函数算力按 GB-hour 计 | 静态站勉强够，一旦把 AI 代理放上去，额度会被生成任务吃穿，且用尽后**直接停止服务** |
| 免费库会休眠 | Supabase 免费项目 **7 天不活动自动暂停**，且免费版无备份 | 个人工具本来就是间歇使用，放假两周回来项目已离线；数据还没备份 |

所以：**长任务（几十秒到几分钟的流式生成）不能放在"按请求计费 + 短超时"的函数里。** 这是整个方案的分界线。

## 2. 四种形态对比

| 方案 | 手机可用 | 免费额度风险 | 开发量 | AI 质量 | 离线 | 结论 |
|---|---|---|---|---|---|---|
| **H5 + Cloudflare Pages + Worker 代理** | ✅ 浏览器/PWA | 极低（静态不限请求，Worker 100k/天） | 中 | 云端免费模型，好 | ✅ PWA | **推荐** |
| H5 + Netlify 纯静态 + 前端直连模型 | ✅ | 低（只吃带宽） | 中 | 取决于模型是否允许浏览器跨域 | ✅ | 备选 |
| Tauri 桌面壳 + 同一份 H5 | ❌ 只在 Mac | 低 | 小（+1~2 天） | 同 H5 | ✅ | 想要"App 感"时加 |
| SwiftUI 原生 Mac App | ❌ 丢手机场景 | 无（端侧模型免费） | 大（3~4 周重写） | 端侧小模型，中文讲解偏弱 | ✅ | 不推荐 |

关键判断：原产品是**移动端 H5**，学英语的实际场景是通勤/床上/碎片时间用手机。改成 Mac 原生等于把主场景砍掉。所以要桌面就在 H5 外面套 Tauri，**不要重写**。

## 3. 推荐架构

```
┌─────────────────────────────┐
│ 手机浏览器 / PWA             │
│  React 18 + Vite + TS        │
│  Tailwind + 自有设计系统      │
├─────────────────────────────┤
│ 数据层  IndexedDB(Dexie)     │  ← 文章/词条/笔记/练习记录/音频 Blob
│        + localStorage        │  ← 键名沿用 whale_*，旧数据直接可读
├─────────────────────────────┤
│ 端口层 platform/             │
│  AiPort   → Worker 代理 / 直连 / mock
│  TtsPort  → speechSynthesis / 云 TTS
│  FilePort → <input file> + FileReader
│  StorePort→ Dexie / 可选 Supabase
└──────────────┬──────────────┘
               │ HTTPS 流式
┌──────────────▼──────────────┐
│ Cloudflare Worker `/api/ai`  │  ← 只做转发，key 在 Secret
│  SSE 直通，CPU 几乎为 0      │
└──────────────┬──────────────┘
               │
        智谱 GLM-4.7-Flash（免费）
        备选：火山方舟 / Gemini / OpenRouter
```

三层职责：

| 层 | 选型 | 免费额度 | 超了怎么办 |
|---|---|---|---|
| 静态托管 | Cloudflare Pages | 静态请求不计费，单文件 25MB、每版本 2 万个文件 | 换 Netlify 静态 / GitHub Pages |
| AI 代理 | Cloudflare Workers | **10 万请求/天**，10ms CPU/次（等 IO 的时间不计） | 直连模型（BYOK）兜底 |
| 模型 | 智谱 GLM-4.7-Flash | 免费、200K 上下文、OpenAI 兼容接口、国内直连 | 切方舟/Gemini，客户端代码不变 |

Worker 的 10ms CPU 限制看着吓人，但文档明确**等待 `fetch()` 的时间不计入**。做流式透传，CPU 只花在解析请求体上，微秒级，纯转发完全够。128MB 内存对转发也够。

## 4. 逐项选型

### 4.1 AI 提供商

| 提供商 | 免费额度 | 国内直连 | 结构化输出 | 流式 | 中文讲解质量 | 备注 |
|---|---|---|---|---|---|---|
| **智谱 GLM-4.7-Flash** | 免费（200K 上下文） | ✅ | ✅ json_object | ✅ | 好 | 建议主力 |
| 火山方舟（豆包） | 新用户赠额，之后按量 | ✅ | ✅ 强（原生 schema） | ✅ | 最好 | 建议兜底 |
| Gemini Flash | 免费层有 RPD 限制（单模型每日数百次量级） | ❌ 需网络条件 | ✅ responseSchema | ✅ | 好 | 有网络才用 |
| OpenRouter | 有免费模型池 | ❌ | 视模型 | ✅ | 中 | 聚合备用 |

工程上统一走 **OpenAI 兼容协议**：`baseURL` + `model` + `apiKey` 三个变量即可换家，业务代码零改动。这也正好对上 `02-ARCHITECTURE.md` 里的 `AiPort`。

### 4.2 TTS

| 档位 | 方案 | 成本 | 质量 | 取舍 |
|---|---|---|---|---|
| 默认 | 浏览器 `speechSynthesis` | 0 | 系统音色，iOS 的 en-GB/en-US 可用于跟读 | 需用户手势触发；长文按句切分串行 |
| 进阶 | Worker + 免费 TTS 模型生成 mp3，缓存进 IndexedDB | 0（额度内） | 中 | 多一层部署，换来"整段可循环" |
| 付费 | 智谱 GLM-TTS（2 元/万字符） | 低 | 高 | 想接近原版体验时才开 |

原版"段落朗读"是 `ai.musicGeneration` 生成的整段音频。独立版建议：**默认逐句 speechSynthesis + 句子高亮 + 循环**，把"整段音频"的接口留着，后续接免费 TTS 模型补上。体验略降，但零成本、离线可用、不用等 30 秒生成。

### 4.3 存储：本机优先，别急着上云

单用户工具，"云数据库"带来的是运维负担而不是能力。方案：

- **主存**：IndexedDB（Dexie）存结构化数据 + 音频 Blob（不用 base64，省 33% 体积）；localStorage 保留 `whale_*` 键，旧数据可直接读。
- **备份**：导出单个 JSON 文件 + 一键导入。再加一个可选的「私有 GitHub 仓库自动备份」（Contents API，你已有 GitHub 习惯），免费、可版本回滚。
- **同步**：只有在"手机 + Mac 都要看同一份进度"成立时才上 Supabase。代价：7 天不活动会暂停、免费版无备份、要多写一套冲突合并。**建议先不做**，用导出/导入过渡。

### 4.4 长任务与流式

- 浏览器直连模型没有 180s 硬超时，但移动端切后台会挂起 → 用 `fetch` 流式 + `AbortController`，失败落 `pending` 占位，回来可续（原设计已有这套状态）。
- 走 Worker 时，用 SSE 直通（`ReadableStream` pipe），不做整包缓冲，否则 10s 内不回字节会被判超时。
- 客户端保留「流式 1 次 → 非流式 2 次」的降级链，与 `02` 的 `runGenerate` 一致。

## 5. 端口实现矩阵

`AiPort` 三个实现，运行时按顺序探测：

| 实现 | 触发条件 | 用途 |
|---|---|---|
| `workerProxy` | `VITE_AI_MODE=proxy` 且 `/api/ai` 可达 | 生产默认，key 不进前端 |
| `directByok` | 用户在设置里填了自己的 key | 本地开发 / Worker 挂了时的兜底 |
| `mock` | 都没有 | 演示与离线，回放预置生成结果 |

**上表是第一版的取舍；按最新约定改为运行时配置更省事：**

- App 里加一个「模型接入」设置页，填 **Base URL / API Key / Model** 三项，存本机（localStorage，脱敏显示）。
- 构建产物里**不写入任何 key**，也不依赖 `.env`，换模型不用重新构建。
- 设置页带「测试连接」按钮，直接发一条最小请求验证流式与 JSON 输出。
- Worker 代理降级为**可选**：只有当目标接口不允许浏览器跨域（CORS）时才需要部署；它本身不需要银行卡，10 万请求/天免费额度足够个人使用。


`TtsPort`：`speech`（默认）→ `cloudTts`（可选）→ `silent`（测试用）。
`StorePort`：`dexie`（默认）→ `supabase`（可选）。

这层设计让"换平台"变成换一个实现文件，不用动 18 个页面。

## 6. 零成本能撑多久（估算）

| 资源 | 额度 | 本项目消耗 | 余量 |
|---|---|---|---|
| Pages 静态 | 不计请求 | 首屏约 1.5–2.5MB，缓存后几乎不重拉 | 个人使用无压力 |
| Worker | 10 万请求/天 | 单篇文章生成 8–12 次请求 | 每天可生成数千篇 |
| GLM-4.7-Flash | 免费，按并发限流 | 日均 30–50 次请求 | 够用，偶发限流可切备选 |
| 存储 | 本机 | 文章 JSON 几十 KB/篇，音频 MB 级 | 只在设备容量上限内 |

真正会限制你的不是额度，是**浏览器存储被清**和**模型并发限流**。这两个都有明确对策（导出备份、provider 切换）。

## 7. 风险与对策

| 风险 | 概率 | 对策 |
|---|---|---|
| 国内访问 `*.pages.dev` / `*.netlify.app` 慢或不稳 | 中 | 备选：自家 WSL 机器 + Cloudflare Tunnel（0 元、可控）；或 GitHub Pages |
| 免费模型限流 / 下架 | 中 | `AiPort` 多实现 + 失败自动切换，用户可自填 key |
| 浏览器清缓存导致数据全丢 | 中 | 首次使用提示 + 每周自动导出 + 可选私有仓库备份 |
| Worker Secret 泄露 | 低 | key 只存 Worker env，不落前端；泄漏即换 |
| 移动端语音需手势触发 | 高 | 播放按钮即手势入口；自动朗读前先静默初始化 |

## 8. 如果确实要 Mac 原生

| 方案 | 代码复用 | 离线 | AI | 工作量 | 建议 |
|---|---|---|---|---|---|
| **Tauri 2 + 同一份 React** | 100% | ✅ | 云端 / 可接本地模型 | 1–2 天（壳 + 签名） | 想桌面就选它 |
| SwiftUI + SwiftData + AVSpeechSynthesizer + Foundation Models | 0 | ✅ | 端侧小模型 | 3–4 周 | 只在确定放弃手机端时 |
| Electron | 100% | ✅ | 云 | 半天 | 包体 100MB+，不如 Tauri |

补充：macOS 26 的 Foundation Models 确实能白嫖端侧推理，但小模型做「长难句拆解 + 中文讲解 + 结构化 JSON」的稳定性明显弱于 GLM-4.7-Flash；而且它是 Apple 生态独占，换机即废。作为"离线兜底"可以，作为主力不建议。

## 9. 落地顺序（每期都可上线）

| 期 | 内容 | 验收 |
|---|---|---|
| P0 | Vite 工程 + 设计系统 + 18 个视图骨架（mock 数据） | 纯静态可跑，页面齐 |
| P1 | Worker 代理 + GLM 接入 + 精读闭环（launch/home/reading/paste/library/词条抽屉） | 粘一篇文章能出完整精读 |
| P2 | 练习 / 翻译 / 生词本 / 词条列表 / 场景词库 | 各子能力可独立重生成 |
| P3 | 听力 / 笔记 / 形近词 / 词条网络 + PWA + 备份导入导出 | PRD 第 6 节逐条过 |

## 10. 需要你拍板（三个）

1. **模型主力**：GLM-4.7-Flash（免费、国内直连）起步，方舟兜底 —— 同意？
2. **托管**：Cloudflare Pages + Worker —— 还是坚持 Netlify（那就只做纯静态，AI 走前端直连）？
3. **Mac 端**：先不做，代码里留 Tauri 壳的余地 —— 还是这轮就要桌面版？

## 数据来源

- Netlify 免费额度与 10s 函数超时：<https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/>
- Supabase 免费项目 7 天暂停：<https://supabase.com/pricing>
- Cloudflare Workers 免费 10 万请求/天、10ms CPU（IO 不计）：<https://developers.cloudflare.com/workers/platform/limits/>
- 智谱免费模型与定价：<https://docs.bigmodel.cn/cn/guide/start/pricing>
- Gemini 免费层速率限制：<https://ai.google.dev/gemini-api/docs/rate-limits>
