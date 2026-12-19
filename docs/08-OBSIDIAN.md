# 08 · Obsidian 插件可行性分析

> 目标：把现在的「英语学习中心」整体搬进 Obsidian，数据源改为 vault 里指定目录的 Markdown，插件解析后还原成现在的精读 / 听力 / 词条 / 练习体验。
> 结论先行：**技术上可行，桌面端可做到接近 1:1；移动端要砍掉语音对齐与部分本地能力。真正的工作量不在“能不能”，而在 Markdown 的双向读写边界和渲染层重写。**

## 1. 结论分层

| 层 | 判断 | 依据 |
| --- | --- | --- |
| Markdown 作为数据源 | 可行，且比 localStorage 更适合长期存档 | 现有数据本就是结构化 JSON（`Article` / `ListeningMaterial`），字段一一对应 frontmatter、正文块、表格 |
| 还原现有渲染 | 可行，需重写宿主层 | 用 `ItemView` 自定义视图 + 复用现有 React 组件；改掉 `localStorage`、`fetch('/api/*')`、`audio src` 三处适配 |
| AI 能力 | 更简单 | Obsidian 的 `requestUrl` 在主进程发请求，绕开 CORS，不再需要本地 Node 代理和 key 注入构建 |
| 发音 | 可行 | 有道 `dictvoice` 音频可直接播；系统 TTS 在 Electron 下需实测，作为回落 |
| 音频自动对齐 | 仅桌面端 | 需 `child_process` 调 `.venv-asr` + whisper；移动端（Capacitor）无 Node，只能读已写好的时间戳 |
| 词条 / 练习 / 生词本 / 进度 | 可行 | 词条写回 Markdown 表格；进度、最近、隐藏名单放插件 `data.json` |

## 2. 能力对照

| 现在的能力 | Obsidian 里的落法 | 可行度 |
| --- | --- | --- |
| 文章列表 / 阅读进度 | 扫描目录 + frontmatter；进度写 `data.json`，也可写回 frontmatter `progress: 5/8` | 高 |
| 精读页（段落、主题、译文、逐句） | `ItemView` 渲染 Markdown 解析结果；点段落跳转、滚动定位、右侧词条栏都在视图内实现 | 高 |
| 划词查词 / 添加词条 | 监听 `selectionchange` + 自绘浮动栏，功能同现在；避开 Obsidian 原生选区菜单冲突 | 中高（需处理与核心插件竞争） |
| 词卡：音标、UK/US、删除、AI 重生成 + 约束 | 全部可在视图内实现；`dictvoice` 直链播放，音标走 `dictionaryapi.dev` | 高 |
| 导入阅读（AI 分段挑词） | 选文件或粘贴 → `requestUrl` 调模型 → 预览 → 生成一篇 .md 写入目录 | 高 |
| 导入听力（原文 + 音频 + 对齐） | 音频拖进目录（或复用 vault 内已有音频）；桌面端调 whisper 写时间戳；移动端跳过对齐 | 桌面高 / 移动低 |
| 听力逐句播放、循环、倍速 | `<audio>` + `app://` 资源路径（`vault.adapter.getResourcePath`） | 高 |
| 词条练习（全库按来源筛选） | 扫描所有 md 的词条表聚合；错题/掌握度写 `data.json` | 高 |
| 生词本 | 单独一个 `生词本.md` 表格，用户可手改、可同步 | 高 |
| 形近词 / 语料库 / 笔记 | 保留为 md 或视图内静态数据 | 高 |
| 设置（模型、端点、代理、超时） | 插件设置页 + `data.json`；`requestUrl` 不需要代理 | 高 |

## 3. Markdown 数据模型

目录约定（可由用户指定 vault 内任意根目录）：

```
English/
  reading/
    Alternative Medicine in Australia.md
  listening/
    The Urban Landscape.md
    audio/
      s4-urban-landscape.mp3
  生词本.md
  _elc/                      # 可选：备份与缓存，不放业务数据
```

单篇阅读（也适用于听力原文，`type` 区分）：

```md
---
elc: article
type: reading
id: custom-1796649790393
title: Alternative Medicine in Australia
source: 剑桥雅思 4 · Test 2 · Passage 2
created: 2025-12-08
---

# Alternative Medicine in Australia

## ¶1 澳大利亚大学开设替代疗法课程及针灸理论

The first students to study alternative medicine at university level in Australia began ...

> 译：澳大利亚第一批在大学层面学习替代医学的学生……

<!-- elc:vocab -->
| word | phonetic | pos | meaning | note | category |
| --- | --- | --- | --- | --- | --- |
| acupuncture | /ˈækjʊpʌŋktʃər/ | noun | 针灸 | 文中替代疗法之一 | word |
<!-- /elc:vocab -->

<!-- elc:quiz -->
| id | type | question | options | answer |
| --- | --- | --- | --- | --- |
| q1 | tf | 针灸课程在 1994 年开设 | 对/错 | 对 |
<!-- /elc:quiz -->
```

听力追加：

```md
<!-- elc:audio -->
| file | duration |
| --- | --- |
| audio/s4-urban-landscape.mp3 | 355 |
<!-- /elc:audio -->

<!-- elc:align -->
| p | start | end | text |
| --- | --- | --- | --- |
| 1 | 0.00 | 2.46 | Good day, ladies and gentlemen. |
| 1 | 2.46 | 4.82 | I have been asked today to talk to you about the urban landscape. |
<!-- /elc:align -->
```

笔记（阅读/听力详情页右侧边栏写入，块在文件末尾）：

```md
<!-- elc:notes -->
这一段讲玩耍的代价，记得把「cost animals their lives」抄进作文素材。
<!-- /elc:notes -->
```

设计取舍：

- **段落用 `## ¶n 主题` 标题**：既是正文，又是解析锚点；用户手改标题不影响 `id`（取 `¶n`），只影响主题文案。
- **译文用紧跟在段落后的 `> 译：` 引用块**：人读自然，解析只看前缀。
- **词条 / 测验 / 音频 / 时间戳 / 生词本用显式注释块 + Markdown 表格**：预览里干净、人可手改、解析可整块替换，块外内容一律不动。不引入 YAML/JSON 代码块，避免多一层解析依赖。
- **状态类数据不进正文**：阅读进度、最近打开、隐藏名单、内置词条覆盖层放插件 `data.json`，避免每次滚动都改文件、触发同步。
- **音标不重复存**：能查到就写进表格，查不到留空，插件打开词卡时再补并回写。

## 4. 解析与写回的边界（最大的风险点）

Markdown 是给人编辑的，写回必须克制：

1. **读宽容**：缺 frontmatter、缺 `¶n`、词条表列顺序变化、`note` 里带 `|`，都要能降级解析而不是整篇失败。
2. **写规范**：插件只重写自己拥有的注释块；段落正文、用户加的批注、额外 frontmatter 字段一律保留。
3. **冲突处理**：写前比对 `mtime`，文件在外部被改过就提示「文件已变化，是否覆盖 / 另存」；不静默覆盖。
4. **先备份**：批量改写前把原文件复制到 `_elc/backup/<时间戳>/`，一次写完。
5. **不做全量双向**：正文只读；只有词条表、时间戳块、译文块是插件可写区。否则 Markdown 会退化成“带 md 后缀的数据库”。

## 5. 迁移路径（已有资产可直接搬）

- `src/data/corpus.json`（5 篇 / 42 段 / 203 词条 / 2 份听力 / 124 场景词）→ 一个 `scripts/export-to-vault.mjs`，按上面的 schema 生成 md，音频复制到 `listening/audio/`。
- `elc_imported_v1`（用户导入的阅读与听力，含 audioUrl、alignment）→ 同一脚本读 localStorage 导出 JSON 再转 md；`/api/audio/*` 的本地文件复制进 vault。
- 状态类 key（`elc_read_progress_v1`、`elc_recent_v1`、`elc_vocab_hidden_v1`、`elc_entry_override_v1`、`elc_phonetic_cache_v1`、`whale_reading_favorites_v1`）→ 一次性迁移进插件 `data.json` / `生词本.md`。
- 验收口径：导出后逐篇对照「段数 / 词条数 / 译文条数 / 时间戳对齐率」，与原 App 数字一致；再反向导入回来 diff 应为空。

## 6. 关键实现选型

| 位置 | 现在 | Obsidian 里 |
| --- | --- | --- |
| 外壳 | React + Vite 单页 | 插件 `ItemView`（`registerView`），React 根节点挂在视图容器内，组件基本复用 |
| 取数 | `corpus.json` + localStorage | Vault 适配层：`vault.cachedRead` + 自写 parser；事件 `vault.on('modify')` 增量失效缓存 |
| AI | `/api/ai/chat` 或浏览器直连 | `requestUrl`（无 CORS）+ `AbortController` 超时；key 存 `data.json`，不进 md |
| 发音 | 有道 `dictvoice` + 系统 TTS | 相同直链；系统 TTS 用 `window.speechSynthesis`，桌面端实测可用性后再定回落策略 |
| 音标 | `dictionaryapi.dev` | 相同，`requestUrl` 或 `<https>` 直连均可 |
| 音频 | `/api/audio/*` | `vault.adapter.getResourcePath()` → `app://…`；播放、倍速、Range 由 Electron 处理 |
| 音频对齐 | Node 服务 + whisper | 桌面端 `child_process.spawn('.venv-asr/bin/python', ...)`；移动端隐藏入口，读已有 YAML |
| 单文件发布 | GitHub Pages | 不需要；插件 + vault 即分发单元（个人用可 BRAT / 本地安装） |

## 7. 风险清单

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| Markdown 被手改破坏结构 | 解析失败或缺段 | 宽容解析 + schema 校验 + 视图内提示「第 n 段缺失」；写回前备份 |
| 移动端无 Node | 无法 whisper、无法 shell | 对齐只在桌面端；md 里带时间戳后移动端只读 |
| `child_process` 与插件审核 | 上架社区插件可能被拒 | 个人使用无碍；若要上架，把对齐做成可选外部脚本并明确声明 |
| 划词浮栏与 Obsidian 原生菜单冲突 | 双菜单、误触 | 只在自定义视图内接管选区；编辑器内保留原生菜单 |
| 大量 md 解析性能 | 打开列表卡顿 | 按 `mtime` 缓存解析结果；列表页只读 frontmatter 摘要，进详情才全量解析 |
| 音频体积 / 同步 | iCloud、Obsidian Sync 变慢 | 音频不进 Git；建议 vault 内音频目录单独同步或仅本机 |
| 系统 TTS 不可用 | 句子朗读降级 | 有道只覆盖单词；句子朗读可退化为「不朗读」或调用外部 TTS 插件 |
| 状态散落 | 进度 / 最近记录丢失 | 状态统一收进 `data.json`，并提供导出 |
| 与现有网页版并行 | 双份数据漂移 | 明确单向：网页版继续只读语料；Obsidian 为主入口后，md 为唯一事实源 |

## 8. 工作量与分期

| 阶段 | 内容 | 估时（单人） |
| --- | --- | --- |
| P0 骨架 | 插件脚手架、设置页、目录扫描、parser、`ItemView` 壳、md 导出脚本 | 3–5 人日 |
| P1 阅读闭环 | 精读视图、译文、词条侧栏、词卡（发音/音标/删除/重生成+约束）、进度 | 5–7 人日 |
| P2 听力闭环 | 音频播放、逐句时间戳、桌面端 whisper 对齐、导入听力 | 4–6 人日 |
| P3 练习与迁移 | 词条练习、生词本 md、形近词、状态迁移、回归对照 | 3–4 人日 |
| P4 打磨 | 移动端降级、冲突处理、备份、性能 | 3–5 人日 |

合计约 **18–27 人日**；若只做「阅读 + 词条 + 发音」MVP，约 **8–10 人日**。

## 9. 建议的落地顺序

1. 先写 parser + 导出脚本，拿现有 5 篇语料生成 md，用 Obsidian 原生预览确认「人读是否舒服」——这是整个方案的地基。
2. 再做只读的精读视图（不含 AI），验证 `ItemView` + React 复用成本。
3. 然后接 AI（`requestUrl`）与词卡写回，验证 Markdown 写回边界。
4. 最后做听力音频与 whisper 对齐，桌面端先行，移动端只读。

## 10. 已定决策（2026-12-10）

| 决策 | 结论 |
| --- | --- |
| 数据根目录 | 设置里可指定 vault 内任意路径，默认 `English/` |
| 粒度 | 一篇一个 md；`reading/`、`listening/` 两个子目录 |
| 生词本 | 独立 `生词本.md`，表格可手改，删行即删除 |
| 移动端 | 只读降级：可读原文/词条/译文/时间戳，不做音频对齐与写语料 |
| 表格约定 | 所有结构化数据用注释块包裹的 Markdown 表格，不用 YAML/JSON 块 |

## 11. P0 进展（2026-12-10）

已完成：

- `scripts/elc-md.mjs`：序列化 + 解析（含 `|` 转义、frontmatter、段落锚点、表格块）。
- `scripts/export-to-vault.mjs`：`corpus.json` → `ob/`（5 篇阅读 + 2 份听力 + 音频 + `生词本.md`）。
- 往返校验：5 篇阅读的段数 / 词条 / 段落译文 / 句译 / 测验，2 份听力的段数 / 词条 / 译文 / 时间戳，全部与原语料一一相等（例：Alternative Medicine 7 段/40 词条/7 译文/30 句译/7 题；Urban Landscape 31 句时间戳，全部有 start）。

待办：插件脚手架（manifest / esbuild / `ItemView` / 设置页）、vault 适配层、AI 走 `requestUrl`。

## 12. 分段生成管线 + 本地词库（2026-12-10）

### 12.1 分段生成（GLM-4-Flash 质量对策）

整篇一次让免费模型输出，实测 18 段只有 10 段有译文、3 处译文链式错位。改为三段式管线：

1. **骨架**：只读全文，输出 `{type, paragraphs:[{id, role, gist}], terms:[{en, zh}]}`，校验 id 覆盖，缺段重试一次。
2. **逐段翻译**：每段独立调用，注入全文骨架摘要 + 上一段结尾 120 字 + 术语表，输出 `{theme, zh}`；校验 `zh` 非空、标题段不扩写、译长比落在 1.0–4.0（不在范围内把具体原因回灌重试，最多 3 次）。单段失败只记录，不中断整篇。
3. **逐段词条**（可选，默认关）：跳标题段与 <120 字符的段，每段 2–4 个，过滤碎片/超长/专名，去重后并集。

同一篇 `Micro-Enterprise Credit for Street Youth` 对比：旧方案 18 段 / 10 译 / 3 错位 / 9 词条；新方案 14 段 / 14 译 / 0 错位 / 13 词条（13/14 段非空才计），标题段 `Introduction → 简介` 正确。

插件导入弹窗已接入该管线，状态栏实时显示 `翻译 3/14`、`词条 5/14`，完成后列失败段（如 `失败 ¶8`）。脚本版 `scripts/ai-pipeline.mjs` 保留用于批量重跑，缓存目录 `ob/_elc/cache/<articleId>/`。

### 12.2 本地词库（`ob/_elc/vocab-db.json`）

> **已废弃（2026-12-17）**：本地词库模块已从插件移除（设置项、导入面板「按词库挑重点词」、词条弹窗词库卡、`ob/_elc/vocab-db.json` 与构建脚本全部删除）。以下为历史记录。

三源合并，构建脚本 `scripts/build-vocab-db.mjs`：

| 来源 | 内容 | 授权 |
| --- | --- | --- |
| Word Atlas（词光） | 7,298 词：CEFR、英美音标、中文义项、例句、搭配 | CC BY 4.0，需署名 wordatlas contributors |
| AWL（Coxhead） | 570 headwords / 3,109 词形，sublist 1–10 | 学术公开使用 |
| Pearson ACL | 2,469 条学术搭配（解析出 2,452） | Pearson 官方免费资源 |

产物：9,573 词、687 KB，单条压缩为 `[cefr, awlSublist, ipa, 中文短义, 搭配a|搭配b…]`；AWL 有而词光无的词形补最小条目（2,275 条）。

插件侧：

- `lookupWord()` 做词形还原（-s/-es/-ies/-ing/-ed/-ly、双写辅音），再查表。
- 划词胶囊显示等级徽标：`+ 词条 · B2 · AWL3`。
- 词条弹窗顶部出现词库卡：CEFR chip（A1–C2 分色）、`AWL n` chip、音标、主义项、搭配 chips（点一下追加到注释）；「用词库补全」一键填音标/释义/前两条搭配。
- 未收录词显示提示，走「查音标」（dictionaryapi）或手填，不会误报。
- 设置页新增「本地词库」状态（词数 / 构建日期 / 三源）与「重载词库」按钮，改 json 后无需重启。

词频/重点词的推荐排序（原文 ∩ 词表打分）尚未接入，当前只做查询与提示。

### 12.3 词库挑词打分（原文 ∩ 词表）

> **已废弃（2026-12-17）**：本地词库模块已从插件移除（设置项、导入面板「按词库挑重点词」、词条弹窗词库卡、`ob/_elc/vocab-db.json` 与构建脚本全部删除）。以下为历史记录。

导入流程新增第二步「按词库挑重点词」（默认开，不依赖模型挑词）：

- 分词 → 词形还原（`-s/-es/-ies/-ing/-ed/-ly`、双写辅音）→ 命中词库即计入词频。
- 准入：CEFR ≥ B2，或 AWL sublist ≥ 4，或「出现 ≥3 次且 CEFR ≥ B1 且 AWL ≥ 1」。纯虚词/高频 B1 学术词（`such`、`individual`、`economic`）被挡掉。
- 打分：`CEFR 权重(A1 0 / A2 .5 / B1 1.5 / B2 3.2 / C1 4.8 / C2 5.5)` + `AWL 权重(sublist 1–2 .8 / 3–4 1.4 / 5–6 1.9 / 7–10 2.4，越冷门越高)` + `ACL 搭配命中 2/条（最多 2 条）` + `出现次数 ×0.5（封顶 3 次）`。
- 另取全篇逐字命中的 ACL 多词搭配，最多 4 条，作为 `collocation` 词条；与已选单词重复的跳过。
- 词条字段：音标走词库，释义交给一次批量 AI 调用（只写「本篇语境短义 ≤12 字」+ 搭配/近义，温度 0.1），失败回退词库首义；`note` 拼上 `C1·AWL6｜搭配：…`。

`Micro-Enterprise Credit for Street Youth` 实测（无模型介入）：10 条 —— adequately(B2/AWL4)、relatively(B2)、combination(B2)、expand(B2/AWL5)、flexible(B2/AWL6)、domestic(B2/AWL4)、purchase(B2/AWL2)、relevant(B2/AWL2)、learned(C2)、paid employment(搭配)。

已知偏差：`learnt` 被还原成 `learned`（词光里是形容词「有学问的」），语境义靠 AI 覆盖；词光未收录的词（`enterprise`、`dearth`）不参与打分，只能靠划词或词典补。

### 12.4 OpenRouter 免费模型（2026-12-11）

设置页新增「服务商」：智谱 BigModel / OpenRouter / 自定义（OpenAI 兼容）。选择 OpenRouter 后接口地址自动填 `https://openrouter.ai/api/v1`，Key 填 OpenRouter 的 `sk-or-…`。

- 「拉取 / 刷新」调用 `GET /api/v1/models`（带 Bearer），过滤 `pricing.prompt === "0" && pricing.completion === "0"` 或 id 以 `:free` 结尾的模型，按名称排序，缓存到 `data.json` 的 `orModels` / `orFetched`。
- 拉取后出现「选择免费模型」下拉，选中即写入 `aiModel`；下面的「模型名」仍可手改。
- 填入 Key 后首次打开设置会自动拉一次；失败只提示原因，不阻塞其他功能。
- 请求 20 秒超时（`Promise.race`），避免卡住设置面板。

实测 2026-12-11 官方列表：474 个模型中 14 个免费（11 个 `:free` + 3 个 pricing 全 0）。列表随官方变动，插件每次以接口返回为准，不写死模型名。

### 12.5 词条编辑与音标自动补全（2026-12-11）

- 词条详情弹窗新增「编辑」「删除」：编辑复用添加面板并预填全部字段，保存走 `updateVocab` 原地替换该行（顺序不变、不改词也行）；删除需二次确认（3 秒内再点一次），走 `deleteVocab` 只移除目标行。
- 添加/编辑面板打开时自动补音标：先取本地词库 `ipa`（无网络、瞬时），词库没有该词再调 dictionaryapi 查一次；已有音标不覆盖。
- `fetchPhonetic` 增加内存缓存（按小写词缓存命中与未命中）；「查音标」按钮传 `force=true` 可跳过缓存重查。
