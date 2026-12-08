# 英语学习中心 · 技术架构与重构方案

> 目标：功能等价重建，同时修掉原实现的结构性问题。功能基线见 `01-PRD.md`。

## 1. 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 框架 | React 18 + TypeScript + Vite | 沿用 |
| 样式 | Tailwind CSS + CSS 变量 | 沿用；`cn = clsx + tailwind-merge` |
| Markdown | react-markdown | 笔记卡片 |
| 时间 | dayjs | 沿用 |
| 音频 | howler（Howl 封装） | 沿用 |
| 提示音 | tone | 仅保留极简封装（解锁音频上下文），无实际音效则移除 |
| 图标 | Material Icons 字体 | 沿用；后续可替换为内联 SVG 以免外链字体 |
| 状态 | **zustand**（待确认） | 替代散落的 `useState` + 全局事件 |
| 校验 | **zod**（待确认） | 存储 schema 校验 + 迁移 |
| 测试 | vitest（待确认） | 纯函数与解析器 |

移除依赖（原 `package.json` 声明但未使用）：`three`、`pixi`、`phaser`、`echarts`、`antd-mobile`、`@dnd-kit/*`。

## 2. 目标目录结构

```
src/
  main.tsx                    # 入口、错误边界、全局样式
  app/
    App.tsx                   # 壳：当前视图 + TabBar + NoteFAB
    navigation.tsx            # 视图联合类型 + 返回栈
    providers/                # 平台能力、音频、存储注入
  platform/                   # ★ 平台适配层（重构核心）
    ports.ts                  # 接口定义
    host/                     # window.lingguang 实现（原闪应用宿主）
    http/                     # 自建后端实现（/api/ai/*、/api/tts）
    local/                    # 本地降级实现（mock 数据 + Web Speech）
    resolve.ts                # 运行时能力探测与降级
  features/
    launch/                   # 学习中心
    reading/                  # 精读（段落、标注、词条抽屉、词条网络）
    articles/                 # 我的文章、粘贴
    practice/
    translation/
    favorites/
    listening/                # 材料、原文、听力精读、区块标记
    vocabulary/
    notes/
    confusable/
  domain/
    models.ts                 # 数据类型
    reading/                  # 词条匹配、翻译解析、练习生成
    vocabulary/               # normalize、stripVocabQuotes
  data/
    repository/               # 各实体的读写仓储
    storage/                  # localStorage / IndexedDB 适配 + schema 迁移
    corpus/                   # 语料包（迁移产物，随仓库版本化，启动时导入）
    importer/                 # 语料包导入器（校验 + 写入 IndexedDB）
  lib/                        # 生成器、hash、audio manager、文本清洗
  ui/                         # Card / Button / Chip / Sheet / Notice / EmptyState
  styles/                     # 变量、基础类
```

## 3. 平台适配层（必须解决的前提）

原实现全部 AI / TTS / 文件 / DB 能力都挂在宿主 `window.lingguang` 上。脱离宿主后这些调用全部失效，所以重建的第一件事是把它们抽成接口，运行时按能力探测选实现。

```ts
// platform/ports.ts
export interface AiPort {
  chat<T>(req: { schema: JsonSchema; messages: Msg[]; timeoutMs?: number }): Promise<T>;
  streamChat<T>(req: { schema: JsonSchema; messages: Msg[]; onDelta?(t: string): void; timeoutMs?: number }): Promise<T>;
}

export interface TtsPort {
  play(text: string, voice?: 'en' | 'common'): Promise<void>;
  stopAll(): void;
}

export interface SpeechClipPort {          // 段落朗读音频
  generate(req: { text: string; durationSec: number }): Promise<{ url: string }>;
}

export interface FilePort { pickAudio(): Promise<{ name: string; base64: string; mime: string } | null>; }

export interface DbPort { query<T>(sql: string, params?: unknown[]): Promise<T[]>; execute(sql: string, params?: unknown[]): Promise<void>; }

export interface KvPort { get<T>(key: string): T | null; set(key: string, v: unknown): void; remove(key: string): void; }

export interface Platform { ai: AiPort; tts: TtsPort; clip: SpeechClipPort; file: FilePort; db: DbPort; kv: KvPort; capabilities: { ai: boolean; tts: boolean; clip: boolean; file: boolean; db: boolean }; }
```

三种实现：

| 实现 | AI | TTS | 段落朗读 | 文件 | DB |
|---|---|---|---|---|---|
| `host`（原宿主） | `lingguang.ai.*` | `playTTS` | `ai.musicGeneration` | `chooseFile/readFile` | `db.query/execute` |
| `http`（推荐默认） | `POST /api/ai/chat` 转发 | `POST /api/tts` 返回音频 | `POST /api/speech` | `<input type=file>` | IndexedDB 模拟查询 |
| `local`（演示/离线） | 预置 JSON 应答 | Web Speech API | 直接走 TTS | `<input type=file>` | IndexedDB |

`resolve.ts` 探测顺序：显式配置 → 宿主存在 → HTTP 后端可达 → local。任何能力缺失时 UI 显示「当前环境不支持」，而不是白屏。

## 4. 导航

原实现：单一 `View` 值 + `readingFrom` / `favoritesFrom` 手工记返回。问题：新增页面要加字段，深链回退容易错。

改法：保留 `View` 联合类型（不引入路由库），但把返回关系抽成一个**视图栈**：

```ts
type Route = { view: View; params?: Record<string, unknown> };
const useNav = () => ({ route, push, pop, replace, canBack });
```

- `readingFrom` / `favoritesFrom` 由栈自动推导，`pop()` 回上一页。
- `autoStart`、`articleId`、`transcriptId`、`materialId` 全部走 `params`，不再散落在 App 顶层 state。
- 持久化偏好（提示词、收藏、文章）仍走仓储，不进栈。

## 5. 数据模型

### 5.1 实体

| 类型 | 关键字段 |
|---|---|
| `ReadingArticle` | `id / source / title / enSubtitle / zhSubtitle / footnote / paragraphs[] / vocab[] / summaries[] / sentences[][] / sentenceTranslations / translations[] / quiz[]` |
| `VocabEntry` | `key / word / phonetic / pos / meaning / note / category: 'word' \| 'collocation'` |
| `FavoriteItem` | 词条快照 + `articleId / articleTitle / addedAt` |
| `NoteCard` | `id / title / rawInput / content(md) / tags[] / category / regenerating / regenerateError / createdAt / updatedAt` |
| `PendingNote` | `status: 'generating' \| 'failed' / progress / errorMessage` |
| `ListeningMaterial` | `id / title / fileName / mime / audioBase64 / duration / createdAt` |
| `ListeningTranscriptRecord` | `article / materialId / materialTitle` |
| `LibraryItem` | `scenario / term / phonetic / meaning / example / note / source: 'base' \| 'manual'` |
| `ConfusableGroup` | `words[] / corePoints[] / memoryTips / confuseNotes` |
| `QuizQuestion` | `type: 'tf' \| 'mc'` + 题干/选项/答案/解析 |
| `BlockMarker` | `start / end`（毫秒） |

### 5.2 存储

| 介质 | Key | 内容 |
|---|---|---|
| localStorage | `whale_reading_custom_articles_v1` | 文章（全部来自导入语料，无写死的内置文章） |
| localStorage | `whale_reading_favorites_v1` | 生词本快照 |
| localStorage | `study_notes_cards_v1` | 知识卡片 |
| localStorage | `study_notes_pending_v1` | 生成中/失败占位 |
| localStorage | `whale_listening_transcripts_v1` | 听力原文记录 |
| localStorage | `whale_scene_library_v1` | 场景词库（损坏/空则回写种子） |
| localStorage | `ielts-reading-prompt-settings-v1` | 提示词 |
| localStorage | `reading-paragraph-audio-v2` | 段落音频缓存（按文本哈希失效） |
| localStorage | `whale_listening_markers_v1` | 区块标记（旧数字格式自动迁移） |
| IndexedDB | `whale_listening_db / materials` | 听力音频 base64 |
| IndexedDB | `quiz_attempts` | 练习记录 |

改动：键名**保持不变**（可无痛接旧数据），新增 `app_schema_version` 与 `migrate()`；所有读写经 zod 校验，损坏时回写语料包或留空态并记一条本地日志（原实现是 `try-catch` 静默吞掉，出问题无从排查）。

### 5.3 词条规范化

- `normalize()` 兼容「数组」与「对象」两种历史格式。
- 段落词条缺失时 `matchVocabKeys` 兜底：按词条长度降序、在当前位置向后找最近匹配点，最多取 8 个。
- `stripVocabQuotes()` 去引号后作为 `key`。

### 5.4 语料包与一次性迁移

**没有"内置文章"。** 所有课文、词条、译文、练习、形近词组、场景词库都是导入 + AI 结构化之后的产物。代码仓库里只有**语料包**（`data/corpus/*.json` + `manifest.json`），不含手写内容。

两段式：

```
原文素材（你导出/手输）
   │  ① 一次性离线管线（脚本，跑一次）
   ▼
语料包 JSON（随仓库版本化，可 diff、可回滚）
   │  ② 启动时导入本机 IndexedDB（幂等）
   ▼
App 内数据
```

① 迁移脚本（`scripts/corpus-build`）：

- 输入：你导出的素材（纯文本 / 旧应用 JSON 都行）。
- 每条文章调一次结构化生成，产出 `ReadingArticle`；同 schema 的 zod 校验（前端运行时共用同一份）。
- 断点续跑：已生成的按 `sourceHash` 跳过；失败单篇重试 2 次后写入 `errors.log`，不拖住整批。
- 产出 `manifest.json`：`id / title / sourceHash / paragraphs / vocabCount / version / createdAt`。
- 一致性检查（不通过就标红等人工看一眼）：段落词条 key 必须都在 `vocab` 里、译文段数与段落数对齐、练习题数 ≥ 6、句子翻译覆盖每段。

② 导入器（`data/importer`）：启动时读 `manifest.version`，比本机已导入的版本高才增量导入；`sourceHash` 相同则跳过。清缓存、换设备后重新打开 App 也能自动回填。

**两条迁移路径的差别**：

| 你的导出物 | 是否需要 AI 调用 | 说明 |
|---|---|---|
| 旧应用完整数据（含注释/译文/练习） | 不需要 | 直接字段映射，1:1 搬过来，最快 |
| 只有原文文本 | 需要，跑一次 | 走上面①，产出语料包；以后新增文章也走这条 |

## 6. AI 生成管线

原来每个生成器各写一套「流式 → 失败降级非流式」的重试逻辑，参数散落。改法：统一 runner。

```ts
runGenerate(task, {
  attempts: [{ stream: true, retry: 1 }, { stream: false, retry: 2 }],
  timeoutMs: 180_000,
  backoffMs: [1200, 2400],
  validate: schema,          // zod
  onStage?: (s) => void,     // 阶段文案（用于整篇重生成）
  signal?: AbortSignal,
})
```

| 任务 | 超时 | 重试 |
|---|---|---|
| 精读主生成 | 180s | 流式 1 + 非流式 2 |
| 段落级生成 | 120s | 同上 |
| 听力生成 | 120s | 流式 1 + 非流式 2，间隔 1200/2400ms |
| 知识卡片 | 60s | 最多 4 次 |
| 词条/翻译等小任务 | 60s | 2 次 |

编排 `generateReading`：主生成 → 翻译（失败不阻塞）→ 词条不足 5 条则补生成。翻译/词汇失败不阻断主体交付，页面留独立刷新入口。

容错约定：

- 翻译解析按编号顺序补位 + 英文原文匹配兜底。
- 词条并发信号量 2；失败标 `pending/failed`，chip 显示红色重试。
- 笔记后台任务用 `AbortController`；失败可重试；重新生成保留 `id` 覆盖内容并标 `regenerating`。
- `extractReason()` 把网络/超时错误转成人话。

### 6.3 运行时动态生成：划词 → 词条

这是全站唯一"用户随手触发、不可预生成"的 AI 调用，单独设计。

**两类生成要分清**：内置文章的词表、译文、练习是**离线结构化**产物（一次性跑 AI 转 JSON，打包进 bundle）；划词是**运行时按需**调用。前者不需要用户等，后者必须容忍失败。

链路：

1. `pointerup` / `selectionchange`（180ms 防抖）读选区 → `cleanSelection` 去首尾标点 → 校验（≤40 字符、含字母）。
2. **先查本地**：本文词条 → 全局词条 → 场景词库。命中直接开 `WordSheet`，零延迟零成本。
3. 未命中：生成 `pending` chip 立即上屏（乐观更新），任务入队。
4. 队列并发 2，单任务 60s 超时、2 次退避重试；回包时校验 `articleId` 未变，否则丢弃。
5. 成功：写库 + 更新该段标注 + 刷新词条索引；失败：chip 变红「添加失败·重试」。
6. `pending/failed` 任务持久化，刷新页面后可恢复（原实现只存在内存里）。

移动端三个坑：浮动条 `pointerdown` 必须 `preventDefault` 否则选区被清空；浮动条定位在底部安全区上方而非跟随选区（躲开 iOS 系统选择菜单）；`-webkit-touch-callout: none` 只管链接和图片，文本选择菜单无法禁用，只能错位。

## 7. 音频子系统

- `AudioManager`（单例）：Howl 封装，`html5: true`；格式嗅探 `resolveFormat`（显式 → 扩展名 → `canPlayType` 兜底）。
- 段落朗读：AI 生成语音 → localStorage 缓存（文本哈希判失效）→ Howl 播放；失败或 `onloaderror` 清缓存并降级 `playTTS`；支持循环与「重新生成」。
- 听力材料：base64 存 IndexedDB，播放时 `materialToDataUrl` 转 data URL；进度 seek、倍速、时长回填。
- TTS：单词/例句/场景词库走 `tts.play`，朗读前清洗括号注释等不可读字符。
- 宿主静音镜像（`hostPaused / hostMuted / revision`）在独立版中降级为自有 `muted` 状态，保留接口以便接入。

## 8. 重构对照

| 原实现问题 | 本方案 |
|---|---|
| AI/TTS/文件/DB 硬绑 `window.lingguang`，脱离宿主不可用 | `platform/` 端口化，宿主 / HTTP / 本地三实现 |
| `App.tsx` 单值视图 + `readingFrom`/`favoritesFrom` 手工返回 | 视图栈，返回关系自动推导 |
| 每个生成器各写一套重试/超时 | `runGenerate` 统一 runner + 参数表 |
| 存储 try-catch 静默失败，坏数据无感知 | zod 校验 + 版本迁移 + 本地错误日志 |
| 精读单段页组件过重（一个文件承载 8 个区块） | 拆 `ParagraphAudioCard / AnnotationPanel / SelectionToolbar / TranslationCard / LongSentenceCard / VocabChips` |
| 词条网络手势与绘制耦合 | 抽 `useCanvasGestures` + `NetworkCanvas` |
| 全局事件 `FAVORITES_CHANGED_EVENT` 等三件套 | 仓储订阅（zustand slice），事件名保留给宿主兼容 |
| 未使用的重依赖 | 直接从依赖树移除 |

## 9. 构建与运行

- `npm run dev` 本地起 Vite；`npm run build` 产出纯静态 `dist/`。
- 环境变量：`VITE_PLATFORM=host|http|local`、`VITE_AI_BASE_URL`、`VITE_AI_MODEL`。
- 移动端视口：`#container` 处理顶部安全区，页面底部处理 `env(safe-area-inset-bottom)`；建议外层 `max-w-[480px]` 居中，桌面下呈现为手机宽度。
- 若走 HTTP 实现，需要一个极小的 Node/FastAPI 代理（转发模型请求 + 可选 TTS 合成），避免 key 进前端包。

## 10. 验收

按 `01-PRD.md` 第 6 节逐条勾。额外加两条工程验收：

- [ ] `VITE_PLATFORM=local` 下全功能可点（无 AI 时展示预置内容与明确提示，不白屏）
- [ ] 旧 localStorage 数据可直接读取（键名与结构兼容）

---

## 变更（2026-12-08）

- 视图栈移除 `translation`，`View` 联合类型同步删除；`src/views/Translation.tsx` 已删除。
- `Practice` 改为全库词条练习：`scope`（`'all' | articleId`）由 App 持有，Launch / TabBar / 文章末尾三处入口共用；题目构造在 `buildQuestions`，干扰项同篇优先、跨篇兜底。
- 新增 `scripts/pack-single.py`：把 `dist/` 的 JS/CSS 内联成单文件 `dist/app-single.html`，用于无构建环境的静态分发或 doubao-html 发布。
- 调试参数扩展为 `?view=&article=&p=&phase=`。

## 变更（2026-12-08 晚）

- 新增 `Collection`（id / title / label / kind / vocab）作为统一词条来源抽象，App 由 `articles` 与 `corpus.listening[].article` 合成；`Practice` 改为接收 `collections`，不再只认文章。
- `ListeningMaterial` 类型补齐 `listening` 字段结构；无词条的听力材料在练习里被过滤。
- Launch 统计口径改为「阅读篇数 / 自然段 / 全部来源词条（212）」。

## 音频句级时间轴（2026-12-08）

- 工具：`scripts/align-audio.py`（`.venv-asr` + openai-whisper `base.en`，`word_timestamps=True`）。
- 流程：ASR 词级时间戳 → 与语料原文分词后做单调词对齐（`SequenceMatcher`）→ 每句取首末命中词的起止时间，缓存到 `scripts/.cache/asr-*.json`，产物 `src/data/audio-alignment.json`。
- 当前结果：Section 4 共 31 句全部对齐（57.1s→297.2s）。0–57s 是考试说明（"Section 4. You'll hear a talk…"），不属于正文句子。
- 前端：句子时间戳驱动按句播放（播到 `end` 自动停）、单句循环、整段播放；无对齐数据的材料回退到整段原文。
