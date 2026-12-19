# 英语学习中心（elc-english）插件实现说明

> 版本 0.1.0 · 面向代码评审 / 架构评估 · 最后更新 2026-12-11
> 代码基线：`obsidian-plugin/src/main.js`（2,096 行）、`src/parser.js`（345 行）、`styles.css`（397 行）

## 1. 定位与范围

这是一个 Obsidian 桌面插件（`isDesktopOnly: false`，但实际有 Node 依赖，见 §15），把 vault 里指定目录下的 Markdown 精读材料渲染成一套学习视图：

- 阅读：段落原文、中文译文显隐、段落小标题、词条墙、原文划线
- 词条：详情弹窗（音标 / 释义 / 有道发音 / 收藏到生词本）、编辑、删除、划词新增
- 听力：自定义音频播放器（进度拖拽、±15s、0.75–1.5 倍速、逐句时间戳 seek、单句循环、当前句高亮）
- 导入：粘贴原文 → 分段 → AI 逐段翻译 → 词库挑重点词 → 写 Markdown
- 词库：本地合并词库（CEFR / AWL / 学术搭配），用于划词提示与重点词打分

设计原则：**Markdown 是唯一事实来源**。插件不建数据库、不做私有格式，所有结构化数据都放在带注释标记的 Markdown 表格里，手改 md 即生效。

---

## 2. 仓库结构与构建

```
EnglishLearninCenter/
├─ obsidian-plugin/
│  ├─ src/main.js          插件全部逻辑（bundle 后 ~96 KB）
│  ├─ src/parser.js        scripts/elc-md.mjs 的副本（打包用）
│  ├─ styles.css           397 行，全部 elc-* 样式
│  ├─ manifest.json        id=elc-english, version 0.1.0, minAppVersion 1.4.0
│  ├─ asr-align.py         whisper 句级对齐脚本（运行时由插件调用）
│  ├─ build.mjs            esbuild 打包脚本（同时复制 manifest/styles/asr-align.py）
│  └─ test/
│     ├─ stub-obsidian.js  最小 Obsidian API 桩
│     └─ load-test.mjs     无头加载 + 词库查询 + 打分 + 词条改删测试
├─ scripts/
│  ├─ elc-md.mjs           序列化 / 反序列化（插件与脚本共用）
│  （build-vocab-db.mjs 已删除）
│  ├─ ai-pipeline.mjs      命令行版分段生成管线
│  ├─ export-to-vault.mjs  corpus.json → vault 材料
│  └─ normalize-vocab.mjs  就地规范已有词条表
├─ data/vocab/             word-atlas.csv / awl.json / acl.json / acl.pdf
├─ docs/                  设计文档与本文件
└─ ob/                     Obsidian 测试 vault（.gitignore）
   ├─ reading/ listening/  材料
   ├─ 生词本.md
   └─ _elc/               词库、缓存、日志（非 Markdown 资产）
```

构建：

```bash
node obsidian-plugin/build.mjs            # 默认输出到 ob/.obsidian/plugins/elc-english/
node obsidian-plugin/build.mjs --vault X  # 装到其它 vault
```

`build.mjs` 会：打包 `main.js`（cjs / browser / es2020，`obsidian`、`fs`、`path`、`child_process` 列为 external）→ 复制 manifest 与 styles.css → 把 `elc-english` 写进 `community-plugins.json` → 重置 `app.json` 为 `{}`。

**注意**：改 `scripts/elc-md.mjs` 后必须 `cp scripts/elc-md.mjs obsidian-plugin/src/parser.js` 再打包，两份文件靠人工同步，是明确的维护风险点（§15）。

---

## 3. 数据契约

### 3.1 目录约定

| 路径 | 用途 |
| --- | --- |
| `${dataRoot}/reading/*.md` | 阅读材料 |
| `${dataRoot}/listening/*.md` | 听力材料（音频放 `listening/audio/`） |
| `${dataRoot}/生词本.md` | 收藏汇总，独立文件，表格可手改 |
| ~~`${dataRoot}/_elc/vocab-db.json`~~ | 已删除（2026-12-17 词库模块下线） |
| `${dataRoot}/_elc/cache/<articleId>/` | 命令行管线的分段缓存 |
| `${dataRoot}/_elc/{loaded,error,selection}.log` | 加载时间戳 / 异常栈 / 划词诊断 |

`dataRoot` 为空表示 vault 根目录；所有路径都经 `base(sub)` 拼接，`_elc` 同样受 `dataRoot` 影响。

### 3.2 一篇材料的 Markdown 结构

```markdown
---
elc: material
type: reading
id: custom-1796911479115
title: "Micro-Enterprise Credit for Street Youth"
source: "学习资料"
seq: "4-3-1"          # 可选，列表排序用
created: 1796911479115
---

# Micro-Enterprise Credit for Street Youth

## ¶1 街头儿童项目受益者证言

"I am from a large, poor family ..." - Doreen Soko

> 译：“我来自一个大家庭……”

<!-- elc:sn -->
| en | zh |
| --- | --- |
| ... | ... |
<!-- /elc:sn -->

<!-- elc:vocab -->
| word | phonetic | pos | meaning | note | category |
| --- | --- | --- | --- | --- | --- |
| buns | /bʌnz/ | n. | 小圆面包 | 早餐常吃 | word |
<!-- /elc:vocab -->

<!-- elc:align -->
| p | start | end | text |
| --- | --- | --- | --- |
| 1 | 0 | 3.2 | "I am from a large, poor family..." |
<!-- /elc:align -->
```

### 3.3 结构元素清单

| 元素 | 语法 | 解析结果 |
| --- | --- | --- |
| frontmatter | YAML 子集，逐行 `key: value` | `elc` / `type` / `id` / `title` / `source` / `seq` / `created` |
| 标题 | `# 标题` | `title`（frontmatter 缺失时兜底） |
| 段落 | `## ¶n 主题` | `paragraphs[{id, label, theme, text}]` |
| 段落译文 | `> 译：…` 紧跟在段落正文后 | `translations[{paragraphId, zh}]` |
| 句译 | `<!-- elc:sn -->` 双列表 `en|zh` | `sentenceTranslations[{paragraphId, en, zh}]` |
| 词条 | `<!-- elc:vocab -->` 六列表 | `vocab[{word, phonetic, pos, meaning, note, category}]` |
| 时间戳 | `<!-- elc:align -->` 四列表 `p|start|end|text` | `alignment{ "<pid>": [{start, end, text}] }` |
| 音频 | `<!-- elc:audio -->` 两列表 `file|duration` + `![[file]]` | `audioFile` / `duration` |
| 测验 | `<!-- elc:quiz -->` 七列表 | `quiz[]`（仅在复习会话里渲染；详情页无独立看题入口） |
| 生词本 | `<!-- elc:fav -->` 表格 | `favorites[]` |

所有块必须以 `<!-- /elc:xxx -->` 闭合；`stripBlocks()` 在渲染段落正文前剥离所有块，避免表格内容漏到正文（历史上出现过“正文底部滚出一堆 `| word |`”的 bug）。

### 3.4 序列化规则

- `toMarkdown()` 统一生成：frontmatter → 标题 → 每段（正文 / 译 / sn 块）→ audio 块 → align 块 → vocab 块 → quiz 块。
- 单元格转义：`|` → `\|`，换行压成空格。
- `splitMeaning()`：`meaning` 若超过 18 字或含 `，。；、（(`，在首个标点处截断，余下移入 `note` 并加“补充：”前缀；切不出来就保留原样（宁可脏一点也不丢信息）。
- `slugify(title, id)` 生成文件名；同名冲突时追加 id 末 6 位。

---

## 4. 解析层（parser.js）

导出：`parseMarkdown` / `toMarkdown` / `parseFavorites` / `favoritesToMarkdown` / `splitMeaning` / `slugify`。

- 自实现 YAML 子集解析（只支持 `key: value`），不依赖 `js-yaml`。
- 表格解析自实现，支持 `\|` 转义，不依赖 Obsidian Markdown 渲染。
- 块提取用正则 `<!-- elc:(\w+) -->([\s\S]*?)<!-- /elc:\1 -->`，缺失闭合标签不会误吞后续内容。
- 解析失败不会沉默：`loadLibrary` 里 `console.warn` 并跳过该文件，其余材料照常加载。

**风险**：`parseMarkdown` 对格式假设强（`## ¶n`、`> 译：` 必须严格），手改 md 破坏结构会导致该段译文/词条丢失，但不会抛异常中断整篇。

---

## 5. 插件生命周期

```
onload()
 ├─ 写 _elc/loaded.txt（版本 + 时间戳，用于确认是否真的加载了新构建）
 ├─ loadSettings()  ← data.json
 ├─ registerView(VIEW_TYPE='elc-center')
 ├─ ribbon「英语学习中心」+ 3 个命令
 │    open-center / import-material / refresh-library
 ├─ vault.on('modify') → 命中 reading/listening/生词本 时 library.loadedAt=0
 ├─ addSettingTab(...)
 └─ mountNativeSelection()（原生阅读视图划词）
onunload()
 └─ 移除 nativeTip
```

视图生命周期：`ElcView.onOpen()` → `root = containerEl.children[1]`、`addClass('elc-root')`、`userSelect='text'`、`mountSelectionTip()`、`render()`。

`loadLibrary(force)`：

- 5 秒内重复调用直接返回缓存（`loadedAt`）。
- 扫描 `getMarkdownFiles()`，只取 `reading/`、`listening/` 前缀。
- 用 `cachedRead` + `parseMarkdown` 解析，`id` 缺失时用文件名兜底。
- 排序 `bySeq`：双方都有 `seq` 用 `localeCompare(..., {numeric:true})`；只有一方有则前者优先；都没有按标题排序。

---

## 6. 视图与交互

单 `ItemView`，内部用 `mode` 状态机（`home` / `reading` / `listening` / `article` / `listen`），不做多 tab，侧栏由首页两个分区承担。

### 6.1 首页（renderHome）

- 「+ 导入材料」按钮 → `ImportModal`
- 统计卡：阅读数 / 听力数 / 词条总数 / 生词本条目数
- 两个分区卡片列表：`N 段 · N 词条 · N 段译文`（听力换成“有音频 / N 句时间戳”）
- 标题前渲染 `seq`（等宽小字 `.elc-seq`）

### 6.2 详情（renderDetail）

- 顶部：返回、文件路径（点击用 `openLinkText` 打开原生 md）
- 标题、`来源 · N 段`
- 工具栏：`显示/隐藏译文`、`＋ 词条`、`词条 N`（定位到词条墙）
- 每段：序号 + 中文小标题 + 原文（`paintVocab` 上色）+ 译文
- 听力段：逐句行，左侧时间戳按钮，右侧句子（同样 `paintVocab`）
- 底部词条墙：`grid auto-fill minmax(186px,1fr)`，卡片含词、音标、`shortGloss()` 截短释义

### 6.3 原文划线（paintVocab）

- `buildVocabRe()`：词条按长度倒序拼 alternation，前后加 `(?<![A-Za-z])` / `(?![A-Za-z])` 边界，`gi` 匹配。
- 逐段生成 DOM：命中片段包 `<span class="elc-vocab-hit">`（虚线下划线、`title` 显示释义、点击弹 `WordModal`），其余用 `createTextNode`。
- **全部用 textContent 写入，无 innerHTML**，不存在注入风险。

### 6.4 听力播放器（renderPlayer）

- `new Audio(adapter.getResourcePath(...))`，`preload='metadata'`。
- 进度条点击 seek；`timeupdate` 更新进度、时间、当前句高亮（遍历 `.elc-sn-row` 的 `dataset.start/end`）。
- 工具条：`« 15s`、`15s »`、倍速循环（1 → 0.75 → 1.25 → 1.5）、`循环当前句`。
- 详情页工具条另有「自动对齐 / 重新对齐」：仅当类型=听力且 `audioFile` 存在时出现，见 §9.5。
- 循环实现：`timeupdate` 里判断 `loopRange.on && currentTime >= end` → 跳回 start 并 `play()`。
- 未先点句子就开循环会 `Notice('先点一句话再开循环')` 并复位。

---

## 7. 划词加词条（三条入口）

| 入口 | 触发位置 | 实现 |
| --- | --- | --- |
| A. 插件视图内划词 | `.elc-para-text` / `.elc-sn-text` / `.elc-para-zh` | `mouseup` + `selectionchange`（document 与 root 双绑）→ 浮出胶囊 |
| B. 原生阅读视图划词 | `.markdown-preview-view` / `.markdown-reading-view`，且当前文件在 reading/listening 下 | 插件级 `mountNativeSelection()`，写入该文件 |
| C. 手动按钮 | 详情工具栏 `＋ 词条` | 直接打开空白面板，光标自动聚焦词输入框 |

判定细节（A）：

1. `document.getSelection()` 非折叠、`rangeCount>0`
2. 从 `range.startContainer` 与 `endContainer` **分别**向上找最近段落容器（旧实现只看共同祖先，跨行选择会失败）
3. `root.contains(para)` 必须为真
4. 文本 trim + 去首尾引号/标点，长度 ≤ 60
5. 位置：`range.getBoundingClientRect()`，为空时退回 `getClientRects()[0]`
6. 单词（无空格）会异步查词库，把胶囊文案升级为 `+ 词条 · B2 · AWL3`

诊断：每次有效选区写一行 `_elc/selection.log`（`root=… para=true inRoot=true len=… text=…`），同类文本去重，避免刷屏。

**已知坑（已修）**：Obsidian 给自定义视图父容器 `user-select: none`，导致文字“能点不能选”。修法是 `.elc-root` 与正文类显式 `user-select: text` + 运行时 `root.style.userSelect='text'`。**CSS 变更必须完全重启 Obsidian 才生效**，`Cmd+R` 不重读 styles.css。

---

## 8. 词条写回

| 方法 | 行为 |
| --- | --- |
| `appendVocab` | 读文件 → 定位 `<!-- elc:vocab -->` 块 → 在闭合行前插入一行；块不存在则新建表头 |
| `updateVocab` | 按 `oldWord`（不区分大小写）定位首列匹配行 → **原地替换**；找不到则追加；顺序不变，支持改词本体 |
| `deleteVocab` | 过滤掉首列匹配行，其余行原样保留 |
| `hasVocab` | `loadLibrary(true)` 后按 path 找到材料，逐条比对小写词形 |

- 行构造统一走 `vocabRow()`：`|` 转义、换行压空格，六列固定。
- 写回后统一 `library.loadedAt = 0`，视图重渲染。
- **无并发保护**：多个窗口同时改同一文件会互相覆盖（最后写入者胜出），未做 mtime 冲突检测。
- 无“乐观 UI”：保存成功后才刷新，失败会 `Notice` + 写 `error.log`。

生词本（`生词本.md`）：

- `toggleFavorite` 以 `word.toLowerCase()` 为键，存在则移除、不存在则 `unshift` 到最前。
- `writeFavorites` 只替换 `<!-- elc:fav -->…<!-- /elc:fav -->` 区间，文件里其它内容（用户笔记）不受影响。

---

## 9. AI 子系统

### 9.1 服务商与调用

| provider | base |
| --- | --- |
| `zhipu` | `https://open.bigmodel.cn/api/paas/v4` |
| `openrouter` | `https://openrouter.ai/api/v1` |
| `custom` | 用户填写 |

`detectProvider()`：显式 `aiProvider` 优先；否则按 base 里是否含 `openrouter` / `bigmodel` 猜测，兜底 `custom`（base 为空时算 `zhipu`）。

`aiChat(messages, temperature)`：POST `${base}/chat/completions`，Bearer Key，`res.status>=400` 抛 `error.message` 或原文。**无超时控制**（除 OpenRouter 拉模型那处用了 20s `Promise.race`）。

### 9.2 分段生成管线（导入时）

整篇一次生成在 GLM-4-Flash 上实测 18 段仅 10 段有译文、3 处链式错位，故拆成三段：

1. **骨架** `aiOutline`
   - 输入：每段 id + 前 400 字符
   - 输出：`{type, paragraphs[{id, role, gist}], terms[{en, zh}]}`
   - 校验：所有 id 必须覆盖，缺段把缺失 id 回灌重试一次（共 2 次）
   - 失败不阻断：`console.warn` 后用空骨架继续
2. **逐段翻译** `aiTranslateOne`
   - system 注入全文骨架摘要 + 术语表 + 上一段末尾 120 字（仅衔接，禁止翻译）
   - 标题段（`isHeadingText`：≤8 词，或 ≤60 字符且不以 `.!?` 结尾）只允许短译名，超长即判“扩写”失败
   - 普通段校验译长比 `zh.length / 英文词数` ∈ [1.0, 4.0]，否则把具体比例回灌重试，最多 3 次
   - 单段最终失败只记录，不中断整篇
3. **逐段词条**（`withVocab`，导入弹窗已关闭此路径，保留备用）
   - 跳过标题段与 <120 字符段；每段 2–4 个
   - 过滤：含 `,;:()`、>3 词、>24 字符、≥2 个大写词视为专名、未在原文逐字出现

进度通过 `onProgress(msg)` 回传弹窗状态行：`骨架 0/1 · 段落 14` → `翻译 3/14` → `完成 · 14/14 段译`。

**实测对比**（Micro-Enterprise）：

| | 段数 | 有译 | 错位 | 词条 |
| --- | --- | --- | --- | --- |
| 整篇一次 | 18 | 10 | 3 | 9 |
| 分段管线 | 14 | 14 | 0 | 13 |

命令行版 `scripts/ai-pipeline.mjs` 逻辑相同，额外带 `ob/_elc/cache/<articleId>/<outline|t-pid|v-pid>.json` 缓存；插件内**未实现缓存**（每次导入都全量调）。

### 9.3 词库挑词 + 语境释义（默认开启）

`pickCandidates(material)`（见 §10.3）挑最多 16 个词 + 最多 4 个搭配，然后 `aiGlossWords` 一次批量请求：

- 输入每词：词、命中的搭配、`findSentence()` 取出的所在句
- 要求输出 `{word, pos, meaning(≤12 字), note(≤40 字)}`，必须覆盖全部词
- 校验：`meaning` 超长会被 `shortGloss()` 再截一次；个别词缺失则回退词库首义
- 无 Key 时直接跳过，词条仍以词库释义写入（`待补释义` 兜底）

### 9.4 单词补释义 `aiFillWord`

用于词条面板的「AI 补释义」，单次调用，返回 `{pos, meaning, note}`。

### 9.5 听力自动对齐（本机 whisper）

`runAlignment(material)` 的流程：

1. 校验：`audioFile` 必须存在且能拼出 `listening/<audioFile>` 的绝对路径；`asr-align.py` 必须在插件目录（构建时复制）；vault 必须有本地 `basePath`
2. 准备：写 `_elc/asr/paragraphs-<id>.json`（只含 `{id, text}`），清掉上次 `alignment-<id>.json`
3. 启动：`spawn(asrCmd…)`，cwd=vault 根，`PATH` 前置 `/opt/homebrew/bin:/usr/local/bin`（GUI 进程常拿不到 shell PATH，ffmpeg 会找不到）
4. 脚本：`asr-align.py` 按音频大小+修改时间+模型做缓存键 → whisper 词级时间戳 → `difflib.SequenceMatcher` 把原文句子 token 映射到 ASR 词 → 输出 `{ "<pid>": [{start,end,text}] }`
5. 回写：`writeAlignment()` 重建 `<!-- elc:align -->` 块（逐段、逐句，`|` 转义），已有块原地替换，无块追加到文末
6. 统计：日志打印 `写入 align 块：N 句，其中 M 句有精确时间`，并刷新视图

精度与边界：ASR 与原文措辞不一致时靠序列匹配兜；完全没对上的句子保留 `start: null`（渲染为不可点的时间戳行）。缓存在 `_elc/asr/cache/asr-<hash>.json`，同一音频重复对齐秒级返回。

失败提示覆盖：缺音频、缺脚本、vault 非本地、命令 ENOENT、模型/ffmpeg 缺失（透传 stderr）、用户点「停止」（SIGTERM）。

---

## 10. 本地词库

> **已废弃（2026-12-17）**：本地词库模块已从插件移除（设置项、导入面板「按词库挑重点词」、词条弹窗词库卡、`ob/_elc/vocab-db.json` 与构建脚本全部删除）。以下为历史记录。

### 10.1 构建（`scripts/build-vocab-db.mjs`）

| 来源 | 抓取 | 内容 | 授权 |
| --- | --- | --- | --- |
| Word Atlas（词光） | `data/word-atlas.csv` 5.1 MB | 7,298 词：CEFR、英/美音标、中文义项、例句、搭配 | CC BY 4.0（需署名 wordatlas contributors） |
| AWL（Coxhead） | EAP Foundation 完整表（官方站点被 Cloudflare 拦） | 570 headwords / 3,109 词形，sublist 1–10 | 学术公开使用 |
| Pearson ACL | 官方 PDF，40 页，pypdf 解析 | 2,469 条中的 2,452 条 | Pearson 免费资源 |

产物 `ob/_elc/vocab-db.json`：

```json
{
  "v": 1, "built": "2026-12-11",
  "src": ["Word Atlas ...", "Academic Word List ...", "Pearson Academic Collocation List V1"],
  "count": 9573,
  "w": { "credit": ["B1", 2, "/ˈkredɪt/", "赊购", "buy on credit|give someone credit"] },
  "c": ["abstract concept", "academic achievement", "..."]
}
```

- 单词压缩为 `[cefr, awlSublist, ipa_uk, 短义, 搭配a|搭配b…]`，尾部空值裁剪。
- AWL 有、词光无的词形补最小条目（2,275 条，只有 sublist）。
- ACL 反查表：每个词最多挂 6 条搭配。
- 总计 **9,573 词 / 734 KB**。

### 10.2 查询

`getVocabDb()` 懒加载并缓存（`this.vocabDb`），失败写 `error.log` 后返回空表（功能降级不崩）。`lookupWord()` 先做词形还原再查表：

- `-ies → y`、`-es`、`-s`、`-ing`（另试去 `-e` 与原形）、`-ed`（三种回溯）、`-ly`、`'s`
- 命中后解码为 `{word, cefr, awl, ipa, gloss, colls}`

### 10.3 重点词打分

准入：`CEFR ≥ B2` 或 `AWL ≥ 4` 或「出现 ≥3 次且 CEFR ≥ B1 且 AWL ≥ 1」。

```
score = cefrW + awlW + 2×min(搭配命中,2) + 0.5×min(出现次数,3)
cefrW: A1 0 / A2 .5 / B1 1.5 / B2 3.2 / C1 4.8 / C2 5.5
awlW : 1–2 → .8 / 3–4 → 1.4 / 5–6 → 1.9 / 7–10 → 2.4
```

- 阈值 `minScore=4`，取 Top 16；长度 <4 的词直接跳过。
- 另扫 `c` 数组找整篇逐字出现的多词搭配，取前 4 条（score 固定 5，`category=collocation`），与已选单词做双向包含互斥（`business` 与 `business model` 只留一个）。

实测（Micro-Enterprise，无模型参与）：`adequately / learned / relatively / combination / expand / flexible / domestic / purchase / relevant / paid employment`。

### 10.4 已知偏差

- 词光未收录的词（`enterprise`、`dearth`、`buns`）完全不参与打分，需靠划词或词典补。
- 词光只给首义：`credit → 赊购`，语境里应是“信贷”，依赖 AI 那一步纠正。
- `learnt` 被还原成 `learned`（词光里是形容词“有学问的”）。
- ACL 少 17 条（多词主项被长度过滤）。

---

## 11. 外部请求清单

| 用途 | 端点 | 方式 | 超时 | 失败行为 |
| --- | --- | --- | --- | --- |
| AI 对话 | 用户配置 base + `/chat/completions` | POST | **无** | 抛错 → Notice / 状态行 |
| OpenRouter 模型列表 | `https://openrouter.ai/api/v1/models` | GET | 20s（`Promise.race`） | Notice，保留旧缓存 |
| 音标查询 | `https://api.dictionaryapi.dev/api/v2/entries/en/<word>` | GET | 无 | 返回空串，缓存空结果 |
| 发音 | `https://dict.youdao.com/dictvoice?audio=<word>&type=1\|2` | `<audio>` | — | 静默失败 |
| 音标批量补全（设置页） | dictionaryapi，**裸 `fetch`** | GET | 无 | 逐词 catch 跳过 |

隐私：Key 存在插件 `data.json`（vault 内明文）；请求只带 Key 与文本，无遥测。

---

## 12. 设置项与持久化

`data.json` 字段（`DEFAULT_SETTINGS`）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `dataRoot` | `''` | vault 内子目录，空 = 根目录 |
| `showZh` | `true` | 详情页默认显示译文 |
| `aiBase` | `''` | 接口地址 |
| `aiKey` | `''` | API Key（明文） |
| `aiModel` | `''` | 模型 id |
| `aiProvider` | `''` | `zhipu` / `openrouter` / `custom`，空则自动嗅探 |
| `orModels` | `[]` | OpenRouter 免费模型缓存 `[{id,name,ctx}]` |
| `orFetched` | `0` | 上次拉取时间戳 |
| `asrCmd` | `/opt/homebrew/bin/uv run --with openai-whisper python` | 对齐命令，后续自动追加脚本与参数 |
| `asrModel` | `base.en` | whisper 模型（tiny/base/small/medium .en） |

设置页分区：数据目录 / 默认译文 / 本地词库（状态 + 重载）/ AI（服务商、地址、Key、免费模型拉取与下拉、模型名、测试连接）/ 音标补全（批量扫描空音标并写回）。

---

## 13. 样式与主题

- 全部使用 Obsidian CSS 变量（`--background-primary`、`--text-muted`、`--interactive-accent`、`--background-modifier-border`），不写死颜色，暗色主题自动适配。
- 词条墙：`grid repeat(auto-fill, minmax(186px,1fr))`，卡片内 `nowrap + ellipsis`，防止长释义撑爆方块（历史 bug）。
- 分级配色：A1/A2 绿、B1/B2 蓝、C1/C2 橙；AWL chip 紫。
- 可选中性修复集中在 `.elc-root` 与正文类（§7）。
- 危险操作（删除）按钮 `is-danger` 用 `--text-error`。

---

## 14. 测试与验证

### 14.1 无头测试（`obsidian-plugin/test/load-test.mjs`）

esbuild 打包 → 用 `stub-obsidian.js` 把 `obsidian` 模块替换成桩 → `new Plugin()` 后 `onload()`。覆盖：

1. 插件加载、settings 合并
2. 词库加载与查询（`subsidies` / `enterprises` / `analysis` / `vocational`，其中 `enterprises` 预期查不到，用于验证缺词降级）
3. 词库打分（对真实 md 解析后跑 `pickCandidates`，打印分数与搭配命中）
4. `updateVocab` / `deleteVocab`：复制真实 md 到临时目录，断言「buns 只保留一行」「purchase 被删除」

运行：`node obsidian-plugin/test/load-test.mjs`。

### 14.2 运行时诊断

| 文件 | 用途 |
| --- | --- |
| `_elc/loaded.txt` | 最近一次加载的版本与时间，确认是否真的换了包 |
| `_elc/error.log` | 异常栈（导入、词条保存、词库读取） |
| `_elc/selection.log` | 划词判定结果（`para` / `inRoot` / 文本） |

### 14.3 人工验收清单

1. 首页统计与排序（seq `4-3-1` 是否排在 `4-3-2` 前）
2. 详情页译文显隐、原文划线点击弹词条
3. 划词（插件视图 / 原生阅读视图）、手动 `＋ 词条`
4. 词条编辑（改释义、改词本体）、删除二次确认
5. 音标自动补全（词库有 / 无两路）
6. 导入：无 Key 只导入原文；有 Key 分段生成并显示进度
7. 听力：seek、±15s、倍速、单句循环、当前句高亮
8. 生词本收藏与移除，`生词本.md` 其它内容不被覆盖

---

## 15. 已知限制与技术债

| 级别 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| 高 | `parser.js` 是 `elc-md.mjs` 的人工副本 | 改了脚本忘了同步，插件行为与脚本不一致 | 构建时自动 `cp`，或直接 import 同一文件 |
| 高 | Key 明文存 `data.json`（vault 内，可能被同步/分享） | 泄露风险 | 改用 Obsidian 本地存储或系统钥匙串；至少加“导出 vault 时提示” |
| 高 | 多处 `require('fs')`（loaded.txt / error.log / selection.log） | 移动端 `isDesktopOnly:false` 会直接报错 | 改 `adapter.write`，或把 manifest 标 desktop-only |
| 中 | AI 请求无超时 | 网络挂起时导入永久卡在“生成中” | `aiChat` 加 AbortController / Promise.race |
| 中 | 导入无缓存 | 重跑同一篇要全量调模型，慢且费额度 | 复用 `ai-pipeline` 的 `_elc/cache` |
| 中 | 词条写回无并发保护 | 双窗口同改会丢行 | 写入前比对 mtime，冲突时提示 |
| 中 | ASR 对齐依赖本机 uv / openai-whisper / ffmpeg，且仅桌面可用 | 换机器或未装依赖时该功能不可用 | 设置页已给命令与模型选项；错误透传 stderr，后续可加依赖自检 |
| 中 | 词库仅 9,573 词，缺口词不参与打分 | 生词可能被判“未收录” | 引入 NGSL/wordfreq 扩充，或按需在线查 |
| 中 | 设置页“音标补全”用裸 `fetch`，且用字符串替换 `\| word \|  \|` | 与 `requestUrl` 行为不一致；空格差异会漏补 | 统一走 `fetchPhonetic` + `updateVocab` |
| 中 | 无 i18n，全部中文硬编码 | 无法给英文用户 | 抽 `t()` |
| 低 | quiz 块解析但不渲染 | 数据结构存在、功能缺失 | 补答题 UI 或从文档删除 |
| 低 | `shortGloss` 固定 16 字截断 | 部分释义被截得不通顺 | 按标点优先截断 |
| 低 | 无自动化 UI 测试 | 回归靠人工截图 | 引入 jsdom + 组件级测试 |
| 低 | 单文件 2,096 行 | 维护成本高 | 拆 `view/`、`modals/`、`ai/`、`vocab/` 模块 |

### 安全评估要点

- **无 innerHTML**：原文、译文、释义全部 `textContent` / `createTextNode`，词条内容即使含 HTML 也不会执行。
- **AI 输出**：经 `JSON.parse` + 字段校验，不直接拼 HTML；渲染仍走 textContent。
- **文件写入**：仅限 reading/listening/生词本/`_elc`，路径由 title 经 `slugify` 清理，未见 `../` 穿越（`slugify` 会去掉非常规字符，但**未显式校验**，建议补一条 `normalize` 后禁止 `..`）。
- **外部输入**：导入正文来自用户粘贴，纯文本处理，无脚本执行面。

---

## 16. 性能画像

| 场景 | 现状 | 备注 |
| --- | --- | --- |
| 打开首页 | 全量解析所有材料（`cachedRead` + 正则） | 5 秒缓存；材料量大时首屏会慢，可改按需解析 |
| 词库加载 | 734 KB JSON 一次性 `JSON.parse` | 首次查词 ~几十 ms；已懒加载，不拖慢启动 |
| 划词 | 每次 `mouseup` 做一次 `closest` + 布局读取 | 单词会触发一次异步查库（内存命中即返回） |
| 播放器高亮 | 每次 `timeupdate` 遍历所有 `.elc-sn-row` | 句数上百时仍有明显开销，建议缓存行数组并按时间索引 |
| AI 导入 | 逐段串行（未并发） | 免费模型下稳定优先；脚本版支持 `--concurrency 3` |
| 写回词条 | 整文件读改写 | 材料通常 <50 KB，可接受 |

---

## 17. 扩展点

| 想加的东西 | 接入位置 |
| --- | --- |
| 新块类型（如语法注释） | `BLOCK_NAMES` + `toMarkdown`/`parseMarkdown` + `renderDetail` |
| 新数据源（如 PDF 导入） | `ImportModal` 前置换转换层，产出同一 `material` 结构 |
| 新 AI 服务商 | `providerBase()` + 设置下拉，其余复用 `aiChat` |
| 词频/难度分级 | `pickCandidates` 里替换 `cefrW` / `awlW`，或引入 wordfreq 分数 |
| 移动端只读 | 把所有 `require('fs')` 与 `require('child_process')` 换掉，manifest 保持 false |

---

## 18. 变更记录（本轮迭代）

| 日期 | 内容 |
| --- | --- |
| 2026-12-10 | 词条墙重做、剥离正文块、意义规范化、原文划线、去喇叭图标、导入入口、划词加词条、seq 编号 |
| 2026-12-10 | 分段生成管线（骨架 / 逐段翻译 / 逐段词条）+ 命令行对比验证 |
| 2026-12-11 | 本地词库三源合并（CEFR/AWL/ACL）+ 划词徽标 + 词条面板词库卡 |
| 2026-12-11 | 原文 ∩ 词表打分选词 + 批量语境释义 |
| 2026-12-11 | OpenRouter 服务商与免费模型拉取 |
| 2026-12-11 | 划词：原生阅读视图支持、选区判定加固、`user-select` 修复、诊断日志、手动 `＋ 词条` |
| 2026-12-11 | 词条编辑 / 删除、音标自动补全与缓存 |
| 2026-12-11 | 导入面板按类型显示字段 + 听力原文格式化；内置本机 whisper 自动对齐（`asr-align.py` + `runAlignment` + `writeAlignment`） |
| 2026-12-11 | 修复 `## ¶n` 后无主题时正则吞掉下一行正文（`\s*`→`[ \t]*`）；段落正文过滤 `![[...]]` 嵌入行 |
| 2026-12-11 | 句子朗读止于句末（`audioStopAt`）；详情页右下角浮动播放/暂停按钮 `.elc-fab`；整行点击可朗读 |
| 2026-12-11 | 播放键改用 lucide `setIcon`（避免 emoji 渲染）；句末 0.6s 尾音缓冲；朗读自动跟随当前句，滚轮后露出「回到当前位置」浮钮 |
| 2026-12-11 | 音频区新增「跳过无关内容」勾选（默认开）：开场介绍、>3s 的 section 过渡、结尾 outtro 自动跳过；设置项 `skipIntro` |
| 2026-12-11 | 播放器改为插件级单例 Audio（`plugin.audio`/`audioSrc`/`rate`），多视图共用进度与播放状态，render 时解绑旧监听避免双播 |
| 2026-12-11 | 详情页新增「生成译文 / 更新译文」按钮：跑 `aiRunPipeline` → `toMarkdown` 写回 `> 译：` 行，保留 align/audio 块 |
| 2026-12-11 | 首页新增词条播放器：来源下拉（全部 / 按材料）+ 逐词有道发音队列，支持暂停/继续 |
| 2026-12-11 | 词条播放器可选「读释义」「读雅思重点」：单词用有道音，释义与 CEFR/AWL/备注走系统 TTS（`speechSynthesis`），支持暂停/继续 |
| 2026-12-11 | 词条朗读接 Edge TTS：新增 `tts-edge.py`、`plugin.ttsUrl`（`_elc/tts` 哈希缓存）、朗读稿 `generateVocabScripts`（`_elc/vocab-scripts.json`），播放顺序 单词→中文讲解→英文例句→译文；失败回退 `speechSynthesis` |
| 2026-12-11 | 朗读稿按「听觉稿」重写（词性缩写展开、去符号），`speakable()` 兜底清洗；播放改为 run token 暂停（暂停即静音，继续重播当前词） |

---

## 19. 评审关注点（建议逐条打分）

1. **数据契约是否稳固**：Markdown 表格 + 注释块的设计，手改容错率、格式破坏后的降级表现。
2. **AI 管线可信度**：分段 + 校验 + 重试是否真的解决弱模型问题；失败段的可见性是否足够。
3. **词库方法学**：CEFR/AWL/ACL 权重是否合理，是否会把“该学的词”过滤掉（当前实测偏 B2 及以上）。
4. **写回安全**：无并发保护、无备份、无 undo 的风险是否可接受。
5. **移动端承诺**：`isDesktopOnly:false` 与实际 Node 依赖矛盾，是否改标记或改实现。
6. **可维护性**：2,096 行单文件与人工副本的 parser，是否在下一轮重构。
7. **隐私**：Key 明文与第三方域名清单是否满足你的使用场景。

---

## 20. 2026-12-17 助手侧导入（路径 A）

- 新建 `scripts/elc.mjs`：`import` / `align` / `check`，与插件共用 `scripts/elc-md.mjs` 契约。
- 翻译、抽词（每段 4–6 个）、音标、逐句译文（`--sn`）、朗读稿（写 `ob/_elc/vocab-scripts.json`，跳过 `edited`）全部内置，并发执行。
- `--align` 复用 `obsidian-plugin/asr-align.py`，参数与插件一致（`--audio/--paragraphs/--out/--cache`），结果重写 `elc:align` 块。
- 音频若已在 `ob/listening/audio/` 内，直接复用，不再生成 `-1` 副本。
- 修 `created` 为空：`elc-md.mjs` 与 `parser.js` 缺省取当前时间；插件导入侧补 `createdAt`。
- 插件 `aiChat` 增加降级：主模型失败时自动改用 `scriptAi*`（GLM），并提示一次。
- 助手侧流程文档：`~/.agents/skills/elc-material/SKILL.md`。
- 实测：阅读 3 段 11 词条 78s（含朗读稿）、听力 2 段 + 405s 音频含对齐 50s。

### 20.1 音频按标题命名

- 插件 `renameAudio()`：导入提交时按最终标题（AI 生成或手填）把音频改名，同步 `audio/` 表与 `![[...]]`；重名加 `-1`。
- CLI `copyAudio()` 同样以标题命名；源文件已在 `ob/*/audio/` 内时直接复用，不再复制副本。
- `scripts/rename-audio-by-title.mjs`：批量把历史音频改成 `slugify(标题)`，改 md 引用，写 `ob/_elc/audio-rename-log.json`（可据此回滚）；共用音频、已同名、文件缺失的自动跳过；默认预览，`--apply` 才执行。
- 2026-12-17 一次性执行：4 份听力音频已改名为标题名，whisper 缓存键同步迁移 2 条。

## 21. 2026-12-17 远程生成服务（Worker）

- 新增 `worker/`：Cloudflare Worker，`/health`、`/import`（异步任务）、`/job/:id`；鉴权 `Bearer TOKEN`，任务状态存 KV（24h）。
- `worker/src/pipeline.js` 是 `scripts/elc.mjs` 的移植：标题、骨架、逐段译文、词条 4–6/段、音标（dictionaryapi）、逐句译文、`toMarkdown` 全量同构。
- 音频走 Groq `whisper-large-v3-turbo`（verbose_json + word 时间戳），对齐算法改为 LCS（替代 difflib）。
- 插件新增：设置项「远程生成服务」（地址 + 口令 + 测试），导入面板「远程生成」开关；`remoteImport()` 提交并轮询，`saveRemoteResult()` 落音频+md（重名自动改引用）。
- 自测：`node worker/test/pipeline.test.mjs`（管线 + 契约反解）、`node worker/test/http.test.mjs`（路由/鉴权/生命周期），均离线通过。
- 未做：Worker 侧不生成朗读稿；只有音频没原文时不反写正文。

### 21.1 撤回：远程服务下线

- 2026-12-17 当天回滚：删除 Cloudflare Worker `elc-worker` 与 KV `JOBS`，登出 wrangler，移除 `worker/node_modules` 与本地缓存。
- 插件移除「远程生成服务」设置项、导入面板「远程生成」开关、`remoteImport/saveRemoteResult/readAudioBytes`，插件回到纯本地形态。
- 保留 `worker/` 源码与 `worker/README.md` 作为参考（不参与运行）；结论：Workers 免费档的 30s `waitUntil` 上限撑不住整条管线，国内两家函数计算也只剩试用期，本地 CLI 仍是唯一零成本方案。

---

## 22. 本地词库下线（2026-12-17）

判断依据：词库只服务三件事——词条弹窗的等级/搭配卡、导入时的「按词库挑重点词」、划词胶囊的 `B2·AWL3` 徽标；实际使用中这三项都被 AI 释义和人工手填覆盖，751 KB 的词表反而多一处要维护。

删除清单：

- `ob/_elc/vocab-db.json`（751 KB）、`scripts/build-vocab-db.mjs`
- 插件：`getVocabDb` / `decodeEntry` / `lookupWord` / `vocabStats` / `pickCandidates` / `aiGlossWords` / `findSentence` / `vocabKeyText` / `lemmaCandidates`
- UI：设置页「本地词库」区块、词条弹窗词库卡、导入面板「按词库挑重点词」开关、划词胶囊等级徽标、词条朗读的等级播报
- CSS：`.elc-dbcard` / `.elc-db-chip` / `.elc-db-coll` / `.elc-db-fill` 等

保留：音标自动查询（`fetchPhonetic`，走 dictionaryapi）改为在词条弹窗打开时与词条名变更时各试一次，不再依赖词库。重点词改为完全由 AI 逐段挑选（与 CLI `scripts/elc.mjs` 的路径一致）。

---

## 23. AI 挑词独立按钮（2026-12-17）

导入流程不再自动挑词（`withVocab: false`），改为详情页工具条上的 **「AI 挑词」** 按钮，手动触发、按段调用：

- 弹窗选「每段词条数」1–5（默认 3），按钮在「开始挑词 / 停止 / 再挑一次」之间切换，状态行显示 `挑词 3/14`。
- `aiPickVocabAll()` 逐段串行调用 `aiExtractOne()`：带上本段已有译文（若无则只给原文）、全篇已收录词（用于去重与"跳过已有"），每段最多重试 2 次，失败段落记为 `¶N` 在完成时列出。
- 挑完统一 `toMarkdown()` 写回当前 Markdown，再刷新视图，新增词条以 `· word` 形式列在弹窗日志里。
- 去重键为小写词形，跨段共享；停止时丢弃本次结果不写入。
- `aiExtractOne()` 增加 `perPara` 参数，管线内部默认仍是「2–4 个」。

### 23.1 修复：AI 补释义不回填输入框（2026-12-17）

现象：词条弹窗点「AI 补释义」后底部提示「已填入：…」，但词性/释义/注释三个输入框仍是空的（值只写进了内存 `state`），用户看不到也改不了，保存下去等于盲存。

修复：拿到 `aiFillWord` 结果后同步写回 `posInput/meanInput/noteInput.value`；空释义给出明确提示而不是一句空白的「已填入」；提示词补上「pos 必填、按词性写 n./v./adj./adv.、多词写 phrase」。

## 24. 爱听写批量导入（2026-12-17）

背景：剑雅4 在 vault 里只有零星几套，用户要求把漏掉的章节按爱听写序号补齐，且不再手工导入。

做法：

- 站点接口需登录 cookie，`localStorage.token` 用任何 header 方式都 401，所以**不能脱离浏览器取数**：在内置浏览器已登录的 tab 里 `fetch` 详情接口，把结果拼成 JSON 下载成文件（同一页面会话只允许下载一次，需先 `reload()`）。
- 新脚本 `scripts/idictation.mjs --payload <json> [--only seq,seq] [--titles map.json] [--scripts]`：
  - 幂等：按 `seq` 扫 `ob/reading|listening`，已存在就跳过；
  - 阅读 → 正文拼段后调 `scripts/elc.mjs import`；
  - 听力 → 每 10 句切段拼正文、下音频、`--no-format --keep-lines --sn` 导入，再把站点自带的句级时间戳写成 `<!-- elc:align -->` 块，**不需要 whisper**；
  - 单篇失败（EPIPE / 连接中断）自动重试 3 次，日志写 `ob/_elc/idictation-import-log.json`。
- `scripts/elc.mjs` 新增 `--keep-lines`：`splitParagraphs()` 保留段落内换行，使听力正文一句一行（否则会被压成一行，句子级播放和对齐失效）。`toMarkdown()` 原样输出多行文本，`makeSn()` 仍按句切分，sn 表的 en 与正文行、align 的 text 三者一致。
- 站点字段有两套：部分卷 `content.paragraph` 有值，另一部分为空、正文在 `content.A..Z`（按字母顺序取），脚本里两种都兼容。

本次结果：剑雅4 补齐 16 篇（阅读 4 + 听力 12），全部 28 篇（阅读 12 / 听力 16）译文、对齐、音频齐备；顺手补了 3 个旧文件缺失的段落译文（`Lost-for-Words` 8 段、`Childrens-Ideas…` 12 段、`Counselling-Services…` 3 段）。

注意：macOS 文件系统大小写不敏感，改名时 `writeFileSync(新名)` 会直接覆盖旧名文件、随后 `unlinkSync(旧名)` 就把文件删掉；这类改名要么先 `mv` 到临时名，要么直接一开始就用目标标题导入。

## 25. 学习状态与复习系统（2026-12-17）

设计见 `docs/10-REVIEW-DESIGN.md`。拍板：状态存 `_elc/progress.json`；题目用 AI 生成；归档按天一篇；间隔 1/3/7/15/30/60。

- **状态**：`_elc/progress.json`（`v:1`，`items` 按 `seq:path` 键）字段 `status(new/learned/reviewing/archived)·level(0..5)·dueAt·learnedAt·lastAt·lastScore·rounds·lapses·wrong·updatedAt`。不写 md frontmatter，避免触发 vault 修改与坚果云冲突。
- **入口**：详情页末尾「✓ 标记为已学习」；已学习后变成状态行 + 「提前复习 / 撤销已学习」。列表卡片右上加状态点（待复习/已学习/已归档）。
- **首页**：统计改为 阅读 / 听力 / 已学习 / 今日待复习；新增「复习」卡（待复习数、最早到期、开始按钮、也可挑一篇提前复习）；新增「学习日历」16 周 × 7 热力图，读 `_elc/review-log.jsonl`，按题量分五档，点击热格打开当天归档。
- **复习 tab**：待复习 / 已学未到期 / 已归档三段，每条显示级别与下次日期。
- **会话**：一轮 10 题（`ensureQuiz(item,10)`）；题源优先级 md 内 `elc:quiz` → AI 生成本篇题库并写回 md → 词条四选一兜底。判分即出「原文引用 + 解析」，整轮 ≥80% 通过：通过 `level+1`、失败 `level-1`（不低于 0），`level>=6` 归档；下次日期按 `REVIEW_INTERVALS=[1,3,7,15,30,60]`。
- **写回题库**：`saveQuiz()` 只替换 `<!-- elc:quiz -->` 块并守卫唯一性，不重写整篇，避免洗掉词条 `meaning｜note` 的细节。
- **归档**：每轮结果追加到 `复习/YYYY-MM/YYYY-MM-DD.md`，并在 `_elc/review-log.jsonl` 记一行 `{at,key,title,type,total,correct}`。
- **AI 出题**：走 `scriptAiCfg()`（GLM-4-Flash），要求一次 8 题、阅读/听力都出、tf 只答 T/F、mc 四选项；实测一篇听力 8 题约 58s，格式校验（判断题答案归一为 T/F、选择题答案归一为 A-D、选项去重）后写回。
- **判断题 UI**：不再显示 `T True`，直接两个按钮「正确 / 错误」，错题反馈也显示中文答案。

待办：真机验收；插件版本与发布未定；每日题量上限（设计稿的 10 篇/30 题）未做。

导入流程已固化进仓库：`skills/elc-import/SKILL.md`（三条路径 + 参数表 + 验收），爱听写取数细节在 `skills/elc-import/references/idictation.md`；`~/.agents/skills/elc-material` 只留指向壳，避免两份漂移。

## 26. 雅思原题（考试模式）与 AI 记忆题分离（2026-12-17）

背景：此前的「题目」只指 AI 生成的记忆题（`elc:quiz`），用来背划线词条与重难点；用户要的是**雅思模拟卷原题**，不做 AI 生成、按卷面做整套。两者彻底分开。

- **数据来源**：爱听写详情接口自带 `values.question`（阅读 `yuedu-zhenti/.../part/show/<id>`、听力 `zhenti/v1/xyy/part/show/<id>`，需登录 cookie）。每组有 `desc`（指令原文）、`collect_option.list`（配对/多选共用选项）、`table`（表格填空，占位符 `$<questionId>$`）；每题有 `display_answer`、`central_sentences`（定位句 + 中文）、`ai_analyze`（听力是含【题干】【原文】【推理】的 HTML）、`start_time/end_time`（听力每题音频区间）。
- **存储**：新块 `<!-- elc:exam -->` + ` ```json `，与 `elc:quiz` 并列；`parseMarkdown/toMarkdown`（`scripts/elc-md.mjs` 与 `obsidian-plugin/src/parser.js`）双向支持，`BLOCK_NAMES` 加 `exam`。JSON 结构：`{v,source,paperId,kind,name,groups:[{type,desc,title,options,letters,table,items:[{id,ids,n,numbers,stem,answer,accept,multi,options,evidence,explain,keys,audio}]}]}`。
- **注入脚本** `scripts/exam.mjs [--payload data/exam/jianya4.json] [--only seq] [--dry]`：按 `seq` 幂等替换/插入 exam 块，插在 vocab 前；写完用 `parseMarkdown` 复核题数与题号。
- **入口**：材料详情页（听力在播放器下方）出现「本卷原题 N 题 · 开始做题」，旁边显示上次成绩；有题库才显示。
- **考试模式布局**：对齐机考——阅读左栏原文（段落标 A/B/C…，独立滚动）、右栏题目（题组指令、题号、字母选项框、表格填空，底部吸底「交卷」）；窄容器自动改上下堆叠。听力顶部嵌入完整音频播放器（含进度条/语速/跳过无关内容），做题时可随时暂停；交卷后听力题仍可「听这一题」跳转到该题音频区间。
- **考试模式**：整卷一次做完，不即时反馈；题型自动适配合用选项（`options`）、字母段（`letters` A–I）、表格填空（`$id$` 换成输入框）、多选（答案含逗号→复选）。交卷后统一判分，逐题给正确答案、原文定位句（含中文）、解析；听力题可「▶ 听这一题」跳到该题音频区间。分数按题号数加权（如 Q33-35 算 3 题），写 `_elc/exam-log.jsonl`，**不影响复习级别与排期**。
- **术语**：工具条按钮改名「生成记忆题」/「记忆题 N · 重新生成」，避免与原题混淆。
- **首轮范围**：只回填并跑通 2 篇做样板——阅读 `4-2-3 PLAY IS A SERIOUS BUSINESS`（Q27-40，12 组项 / 14 题号）、听力 `4-4-2 Travelite`（Q11-20，10 题）。原始 payload 存 `data/exam/jianya4.json`。
- **回归测试** `obsidian-plugin/test/exam-test.mjs`：题数、表格占位命中、写回不丢 exam、单选/多选乱序/填空数字与英文/整卷满分。

## 27. 提示词体检与统一（2026-12-17）

- **单一真源**：`obsidian-plugin/src/prompts.js` 是唯一提示词定义；`scripts/elc.mjs` 的 outline / translate / extract / script / title 改为 `import { buildPrompt }`，删掉本地副本。`buildPrompt` 返回值新增 `temperature`、`cfg`，插件各调用点（quiz / card / fillWord / script / outline / translate / extract / title）与「查看提示词」面板都读它，不再各自硬编码温度。
- **修正**：
  - `card`「固定四段」→「固定五段」（结论/拆解/为什么/例句/易错）。
  - `aiGlossary` 删掉硬编码的 S.K.I. / micro-enterprise / credit 三条，只用 `outline.terms`（之前会把"credit → 信贷"塞进无关文章的翻译提示词）。
  - `extract`：写明「word 必须逐字一致，不还原词形；≤3 词、≤24 字符、不含 , ; : ( )；pos 取 n|v|adj|adv|phrase；category 取 word|collocation」；CLI 过滤阈值由 4 词/28 字符收紧到与插件一致的 3 词/24 字符；CLI 的 perPara 传 5（原「4–6 个」）。
  - `translate`：标题段明确「zh 给标题中文译名，theme 留空，禁止补成句子」；普通段加长度锚点「中文译文约为英文词数的 1.5–2.5 倍」；CLI 校验区间由 [0.9,5] 改为与插件一致的 [1,4]，并补标题段扩写校验；术语表为空时不输出「术语表：」空行。
  - `fillWord` / `outline` 的枚举占位改为「只能取其一：a | b | c」写法（防弱模型原样抄整串）；`outline` 的 terms 统一为 5–10 个，role 枚举收敛为 引言|背景|论点|例证|结论|过渡。
  - 统一 `extract` note 上限为 50 字、script 温度统一为 0.3（CLI 原 0.6）。
  - `skills/elc-import/SKILL.md` 中 `--title` 说明与 title 提示词对齐：正文中文→中文标题，正文英文→英文标题。
- **一并优化**：
  - `quiz`：提示词补干扰项要求（似是而非、长度相近、选项去重、禁「以上都对」）、quote 逐字取自原文、英文题干+中文解析；`aiQuiz` 的正文超 7000 字符时改为按段等比截断（每段露头，不再砍后半篇）；选项去重；新增 quote 校验（省略号拆段后至少一段 ≥6 字符逐字出现在正文，否则置空）。
  - `script`：提示词补正例与目标分，明确可保留必要的英文搭配；新增共用校验 `scriptIssue()`（zh 25–95 字、不含词性缩写，en 5–20 词），插件 `generateVocabScripts` 与 CLI `ensureScripts` 均丢弃不合格条目留待下次重生成。
  - `fillWord`：`aiFillWord` 结果清洗——pos 归一为 n/v/adj/adv/phrase，meaning 截 12 字、note 截 50 字；提示词补目标分。
  - `quiz` / `script` 提示词补「面向雅思 6.5–7 分」统一 persona。
  - `card` 泛化：先判定疑问类型——判断/纠错型（为什么是这个形式、能不能换、对不对）走原五段结构；开放/梳理型（怎么用、有哪些搭配、区别）改用「总览 / 分项（加粗搭配 + 中文说明 + 英文例句）/ 辨析」。原文上下文只作定位参考；不得把可接受的表达标成“错误写法”。

