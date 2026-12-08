# 数据审计：whale-reading-backup-20261208-1600.json

文件：346 KB · `format: whale-reading-backup` · `version: 1` · 导出于 2026-12-08T08:00Z

## 结论

**这是一份完整语料，可以直接字段映射，不需要重跑 AI。** 5 篇文章、203 条词条、2 份听力原文、124 条场景词、2 张知识卡，字段与目标 `ReadingArticle` 基本对齐。

但有四类问题需要处理：**6 处内容缺口**（要定向补生成）、**1 个明文 API Key**（安全）、**听力音频没导出**、**3 条词条匹配不到正文**。

## 1. 数据总览

| 段落 | 内容 | 数量 | 状态 |
|---|---|---|---|
| `whale_reading_custom_articles_v1` | 文章（含段落/词条/译文/练习/句子） | 5 篇 | 可用，有缺口 |
| `whale_reading_favorites_v1` | 生词本 | 0 | 空，正常 |
| `whale_listening_transcripts_v1` | 听力原文 | 2 份 | 可用，缺音频 |
| `whale_listening_markers_v1` | 听力区块标记 | 2 组 | 旧格式，需迁移 |
| `whale_scene_library_v1` | 场景词库 | 124 条（6 类，全为 base） | 可用 |
| `study_notes_cards_v1` | 知识卡片 | 2 张 | 可用 |
| `study_notes_pending_v1` | 笔记占位 | 0 | 正常 |
| `aiRequestConfig` | AI 配置 | 含 **明文 Key** | 必须剔除 |

## 2. 文章覆盖矩阵

| 文章 | 来源 | 段 | 词条 | 译文 | 摘要 | 句子 | 句译 | 练习 |
|---|---|---|---|---|---|---|---|---|
| What Do Whales Feel? | 4-1-2 | 7 | 76 | 7 | 7 | 8 | **5（仅第1段）** | 6 |
| Alternative Medicine in Australia | 4-2-2 | 7 | 40 | 7 | **0** | 7 | 30 | 7 |
| How Do Blind People Understand Visual Metaphors? | 4-1-3 | 8 | 22 | 8 | **0** | 8 | 37 | 4 |
| Lost for Words | 4-2-1 | 8 | 34 | **0** | **0** | 7 | 48 | **1** |
| Children's Ideas… Tropical Rainforests | 4-1-1 | 12 | 31 | **0** | 12 | 8 | **4（仅第1段）** | **0** |

合计 203 条词条（原文文档写"约 45 条"，实际丰富得多）。

## 3. 字段映射

| 备份字段 | 目标 | 处理 |
|---|---|---|
| `article.paragraphs[]` `{id,label,theme,text}` | 段落 | 直取，`id` 从 1 连续，无需重排 |
| `article.vocab`（**对象**，键为短语） | `VocabEntry[]` | `Object.entries` 展开；`key` 与 `word` 可能不同（如 key=`take for granted`，word=`take sth for granted`），保留双字段 |
| `translations[]` `{paragraphId,zh}` | 段落译文 | 按 `paragraphId` 对齐，不按数组下标 |
| `summaries[]` | 段落摘要 | 按顺序补位；缺失时译文卡走"无句子翻译→旧版 summary"回退 |
| `sentences[]` `{id,paragraphId,sentence,structure}` | 长难句拆解 | `structure` 即拆解文本 |
| `sentenceTranslations[]` `{id,paragraphId,en,zh}` | 逐句精翻 | 有 `en` 可做英文对齐校验 |
| `quiz[]` `{id,type,question,options,answer,quote}` | 练习题 | `answer` 是字母（B/C），不是选项全文；`quote` 是原文出处，可保留做解析 |
| `rawText` | 听力原文 | 保留，供说话人轮次解析 |
| `markers` `{段落: {start, end}}` | `BlockMarker` | 旧格式：键是字符串段落号、`end` 可为 null，需迁移 |

## 4. 数据质量问题

| 问题 | 影响 | 处理 |
|---|---|---|
| `vocab` 是对象不是数组 | 前端 `normalize()` 需兼容（文档里已有） | 导入时统一转数组 |
| 3 条 key 在正文中找不到：`sprawling across`、`brought back from the dead`、`not only...but also` | `AnnotatedText` 匹配不上，词条标不出来 | 加模糊匹配（去停用词/取词干），或人工改成正文里的原形 |
| 练习题选项前缀不统一：`"A. 为了…"` 与 `"B为了…"` | 展示难看，字母对不齐 | 导入时统一剥离前缀再重排 |
| 听力 markers `end: null`、段号为字符串 | 区块高亮可能异常 | 迁移时补 `end` 或标记为无效 |
| 第 2 份听力原文词条为 0 | 「听力词条列表」里该篇无内容 | 可按需补生成 |
| 2 篇句译只覆盖第 1 段 | 逐句精翻卡大部分段落空白 | 补生成或隐藏该卡 |

## 5. 需要补生成的缺口

| 文章 | 缺什么 | 预计调用 |
|---|---|---|
| Lost for Words | 译文 8 段 + 练习 7 题 + 摘要 | 3 |
| Rainforests | 译文 12 段 + 练习 8 题 + 句译 7 段 | 3 |
| What Do Whales Feel? | 句译 6 段 | 1 |
| Alternative Medicine | 摘要 7 段（可选，有译文兜底） | 1 |
| Blind People | 摘要 8 段 + 练习补到 8 题 | 2 |
| 听力《Student Consultation》 | 词条 | 1 |

合计 11 次调用，全部是「按项补」，不重做整篇。

## 6. 安全

`data.aiRequestConfig` 里有 **明文 API Key（51 字符）**、接口地址 `https://apihub.agnes-ai.com/v1`、模型 `agnes-3.0-flash`。

- 这份备份**不要提交到任何仓库**，也不要再发给别人。
- 迁移脚本第一步就是剔除 `aiRequestConfig`，只保留文章与学习数据。
- 如果这把 key 已经在别处流传过，建议直接吊销重发。

## 7. 迁移步骤

1. 剔除 `aiRequestConfig`（脱敏后的文件才进仓库）。
2. `normalize`：vocab 对象→数组、选项前缀重排、markers 结构升级。
3. zod 校验：段落词条 key ⊆ vocab、译文段数对齐、题量、句译覆盖。
4. 按第 5 节补生成缺口（可跳过，先上线再补）。
5. 生成 `corpus/manifest.json`（id/标题/hash/版本）。
6. 音频：备份里没有 IndexedDB 的音频 Blob，需要在 App 里重新导入一次。

## 8. 待确认

1. 缺口是现在就补，还是先上线、用页面上的「重新生成」按钮逐个补？
2. 听力音频你手上还有原文件吗？
3. 那份带 Key 的备份要不要我直接生成一份脱敏副本？
