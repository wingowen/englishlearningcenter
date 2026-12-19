/**
 * Markdown ⇄ 数据结构（Obsidian 插件与导出脚本共用）
 * 约定见 docs/08-OBSIDIAN.md：frontmatter + `## ¶n 主题` 段落 + 注释块表格。
 */

const CELL = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()

function splitRow(line) {
  const cells = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  cells.push(cur.trim())
  return cells.filter((_, i, arr) => !(i === 0 && arr[0] === '') || i > 0)
}

const table = (headers, rows) => {
  const head = `| ${headers.join(' | ')} |`
  const sep = `| ${headers.map(() => '---').join(' | ')} |`
  const body = rows.map((r) => `| ${r.map(CELL).join(' | ')} |`).join('\n')
  return body ? `${head}\n${sep}\n${body}` : `${head}\n${sep}`
}

/**
 * meaning 只保留短语级释义（≤18 字、无逗号句号），多出来的解释挪进 note。
 * 旧数据里 meaning 常塞进整段说明，卡片墙会很脏。
 */
export function splitMeaning(meaning, note = '') {
  const m = String(meaning ?? '').trim()
  const n = String(note ?? '').trim()
  if (!m) return { meaning: m, note: n }
  if (m.length <= 18 && !/[，。；、（(]/.test(m)) return { meaning: m, note: n }

  // 去掉「在文中指 / 在此语境中指 / 指」这类前缀，只看核心释义
  const core = m
    .replace(/^在?(此|原文|文中|语境|此处|本节|句中)?中?(，)?(指|指的是|意思是|表示|形容)\s*/, '')
    .replace(/^在[^，。；]{0,8}中(，)?指\s*/, '')
    .trim()

  let cut = -1
  for (const set of ['（(', '。', '，', '；', '、']) {
    for (const ch of set) {
      const i = core.indexOf(ch)
      if (i >= 2) {
        cut = i
        break
      }
    }
    if (cut >= 0) break
  }
  if (cut < 0 && core.length > 18) cut = 18
  if (cut < 0) return { meaning: m, note: n } // 切不出来就原样留着，别硬切

  const head = core.slice(0, cut).trim()
  const rest = [core.slice(cut + 1).trim(), m.slice(core.length).trim()].filter(Boolean).join('').trim()
  return { meaning: head, note: [`补充：${rest}`, n].filter(Boolean).join(' ') }
}

export function slugify(title, id) {
  const base = String(title)
    .replace(/[’'"]/g, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return base || String(id)
}

/* ---------------- 序列化 ---------------- */

export function toMarkdown(material, { type = 'reading', audioFile = '' } = {}) {
  const a = material.article ?? material
  const fm = [
    '---',
    'elc: material',
    `type: ${type}`,
    `id: ${material.id ?? a.id}`,
    `title: ${JSON.stringify(a.title)}`,
    `source: ${JSON.stringify(a.source || 'not-provided')}`,
    ...(a.seq ? [`seq: ${JSON.stringify(String(a.seq))}`] : []),
    `created: ${a.createdAt ?? new Date().toISOString()}`,
    '---',
  ].join('\n')

  const parts = [fm, '', `# ${a.title}`, '']

  for (const p of a.paragraphs) {
    parts.push(`## ¶${p.id} ${p.theme || ''}`.trimEnd(), '', p.text.trim(), '')
    const zh = a.translations?.find((t) => String(t.paragraphId) === String(p.id))?.zh
    if (zh) parts.push(`> 译：${zh.replace(/\n+/g, ' ')}`, '')
    const sn = (a.sentenceTranslations || []).filter((s) => String(s.paragraphId) === String(p.id))
    if (sn.length) {
      parts.push(
        '<!-- elc:sn -->',
        table(['en', 'zh'], sn.map((s) => [s.en, s.zh])),
        '<!-- /elc:sn -->',
        '',
      )
    }
  }

  if (audioFile || material.audioUrl) {
    const duration = Math.round(material.duration || 0)
    parts.push(
      '<!-- elc:audio -->',
      table(['file', 'duration'], [[audioFile || '(外部链接)', duration]]),
      '<!-- /elc:audio -->',
      '',
      ...(audioFile ? [`![[${audioFile}]]`, ''] : []),
    )
  }

  const lines = material.alignment
  if (lines && Object.keys(lines).length) {
    const rows = Object.entries(lines).flatMap(([pid, arr]) =>
      arr.map((l) => [pid, l.start ?? '', l.end ?? '', l.text]),
    )
    parts.push('<!-- elc:align -->', table(['p', 'start', 'end', 'text'], rows), '<!-- /elc:align -->', '')
  }

  if (a.vocab?.length) {
    parts.push(
      '<!-- elc:vocab -->',
      table(
        ['word', 'phonetic', 'pos', 'meaning', 'core', 'note', 'category', 'alias'],
        a.vocab.map((v) => {
          const sm = splitMeaning(v.meaning, v.note)
          return [v.word, v.phonetic, v.pos, sm.meaning, v.core || '', sm.note, v.category, v.alias || '']
        }),
      ),
      '<!-- /elc:vocab -->',
      '',
    )
  }

  if (a.cards?.length) {
    parts.push('<!-- elc:cards -->', '%%', '```json', JSON.stringify(a.cards), '```', '%%', '<!-- /elc:cards -->', '')
  }

  if (a.exam?.groups?.length) {
    parts.push('<!-- elc:exam -->', '%%', '```json', JSON.stringify(a.exam), '```', '%%', '<!-- /elc:exam -->', '')
  }

  if (a.quiz?.length) {
    parts.push(
      '<!-- elc:quiz -->',
      table(
        ['id', 'type', 'question', 'options', 'answer', 'quote', 'analysis'],
        a.quiz.map((q) => [
          q.id,
          q.type,
          q.question,
          (q.options || []).join(' / '),
          q.answer,
          q.quote ?? '',
          q.analysis ?? '',
        ]),
      ),
      '<!-- /elc:quiz -->',
      '',
    )
  }

  const notes = String(a.notes ?? '').trim()
  if (notes) {
    parts.push('<!-- elc:notes -->', notes, '<!-- /elc:notes -->', '')
  }

  return parts.join('\n').replace(/\n{3,}/g, '\n\n')
}

/** 只替换/增删笔记块，保留用户对正文与表格的手改 */
export function setNotesBlock(markdown, text) {
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim()
  const re = /<!-- elc:notes -->\n?[\s\S]*?<!-- \/elc:notes -->\n?/
  if (re.test(markdown)) {
    return body
      ? markdown.replace(re, `<!-- elc:notes -->\n${body}\n<!-- /elc:notes -->\n`)
      : markdown.replace(re, '')
  }
  if (!body) return markdown
  return `${markdown.replace(/\s*$/, '')}\n\n<!-- elc:notes -->\n${body}\n<!-- /elc:notes -->\n`
}

/* ---------------- 解析 ---------------- */

function parseFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text)
  const data = {}
  if (!m) return { data, body: text }
  for (const line of m[1].split('\n')) {
    const mm = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!mm) continue
    let v = mm[2].trim()
    if (/^".*"$/.test(v) || /^'.*'$/.test(v)) v = v.slice(1, -1)
    data[mm[1]] = v
  }
  return { data, body: text.slice(m[0].length) }
}

const blockSrc = (name, flags = '') =>
  new RegExp(`<!-- elc:${name} -->\\n([\\s\\S]*?)\\n<!-- /elc:${name} -->`, flags)

const BLOCK_NAMES = ['sn', 'vocab', 'quiz', 'cards', 'exam', 'audio', 'align', 'fav', 'notes']

// 段落正文里只保留文字，所有 <!-- elc:* --> 数据块（词条/测验/对齐/音频/句译）都剥掉
function stripBlocks(src) {
  let out = src
  for (const name of BLOCK_NAMES) out = out.replace(blockSrc(name, 'g'), '')
  return out.replace(/<!--\s*\/?elc:[a-z]+\s*-->/g, '')
}

function parseTable(src) {
  const rows = src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|'))
  if (rows.length < 2) return []
  const head = splitRow(rows[0].replace(/^\|/, '').replace(/\|$/, ''))
  return rows
    .slice(2)
    .map((l) => splitRow(l.replace(/^\|/, '').replace(/\|$/, '')))
    .filter((c) => c.some((x) => x))
    .map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ''])))
}

export function parseMarkdown(text) {
  const { data: fm, body } = parseFrontmatter(text)
  const type = fm.type || 'reading'

  const paragraphs = []
  const translations = []
  const sentenceTranslations = []
  const paraRe = /^## ¶(\d+)[ \t]*(.*)$/gm
  const marks = [...body.matchAll(paraRe)]
  for (let i = 0; i < marks.length; i++) {
    const id = Number(marks[i][1])
    const theme = marks[i][2].trim()
    const start = marks[i].index + marks[i][0].length
    const end = i + 1 < marks.length ? marks[i + 1].index : body.length
    const chunk = body.slice(start, end)

    const snBlock = chunk.match(blockSrc('sn'))
    const clean = stripBlocks(chunk).trim()
    const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean)
    const textLines = []
    let zh = ''
    for (const l of lines) {
      if (l.startsWith('> 译：') || l.startsWith('>译：')) {
        zh = l.replace(/^>\s*译：/, '').trim()
        continue
      }
      // 音频/图片嵌入行不属于正文
      if (/^!\[.*\]/.test(l)) continue
      textLines.push(l)
    }
    paragraphs.push({ id, label: `第 ${id} 段`, theme, text: textLines.join('\n').trim() })
    if (zh) translations.push({ paragraphId: id, zh })
    if (snBlock) {
      for (const r of parseTable(snBlock[1])) {
        sentenceTranslations.push({
          id: `${fm.id}-${id}-${sentenceTranslations.length}`,
          paragraphId: id,
          en: r.en || '',
          zh: r.zh || '',
        })
      }
    }
  }

  const vocabSrc = blockSrc('vocab').exec(body)?.[1]
  const vocab = (vocabSrc ? parseTable(vocabSrc) : [])
    .filter((r) => r.word)
    .map((r) => ({
      key: (r.word || '').toLowerCase(),
      word: r.word,
      phonetic: r.phonetic || '',
      pos: r.pos || '',
      meaning: r.meaning || '',
      core: r.core || '',
      note: r.note || '',
      alias: String(r.alias || '').trim(),
      category: r.category === 'collocation' ? 'collocation' : 'word',
    }))

  const quizSrc = blockSrc('quiz').exec(body)?.[1]
  const quiz = (quizSrc ? parseTable(quizSrc) : []).map((r) => ({
    id: r.id,
    type: r.type === 'mc' ? 'mc' : 'tf',
    question: r.question,
    options: (r.options || '').split(' / ').filter(Boolean),
    answer: r.answer,
    quote: r.quote || undefined,
    analysis: r.analysis || undefined,
  }))

  const cardsSrc = blockSrc('cards').exec(body)?.[1] || ''
  let cards = []
  if (cardsSrc) {
    const raw = cardsSrc
      .replace(/^%%\s*/, '')
      .replace(/%%\s*$/, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim()
    try {
      const obj = JSON.parse(raw)
      if (Array.isArray(obj)) cards = obj.filter((c) => c && c.phrase)
    } catch (e) {
      cards = []
    }
  }

  const examSrc = blockSrc('exam').exec(body)?.[1] || ''
  let exam = null
  if (examSrc) {
    const raw = examSrc
      .replace(/^%%\s*/, '')
      .replace(/%%\s*$/, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim()
    try {
      const obj = JSON.parse(raw)
      if (obj && Array.isArray(obj.groups)) exam = obj
    } catch (e) {
      exam = null
    }
  }

  const audioSrc = blockSrc('audio').exec(body)?.[1]
  const audioRow = audioSrc ? parseTable(audioSrc)[0] : null
  const duration = audioRow && Number(audioRow.duration) ? Number(audioRow.duration) : undefined
  const audioFile = audioRow?.file && audioRow.file !== '(外部链接)' ? audioRow.file : undefined

  const alignment = {}
  const alignSrc = blockSrc('align').exec(body)?.[1]
  if (alignSrc) {
    for (const r of parseTable(alignSrc)) {
      const pid = String(r.p)
      alignment[pid] = alignment[pid] || []
      alignment[pid].push({
        start: r.start === '' ? null : Number(r.start),
        end: r.end === '' ? null : Number(r.end),
        text: r.text || '',
      })
    }
  }

  const notes = (blockSrc('notes').exec(body)?.[1] || '').trim()

  return {
    notes,
    type,
    id: fm.id || '',
    title: fm.title || '',
    source: fm.source === 'not-provided' ? 'not-provided' : fm.source || '',
    seq: fm.seq || '',
    createdAt: fm.created || undefined,
    paragraphs,
    translations,
    sentenceTranslations,
    vocab,
    quiz,
    cards,
    exam,
    alignment,
    audioFile,
    duration,
  }
}

/** 生词本表格 */
export function favoritesToMarkdown(items) {
  return [
    '# 生词本',
    '',
    '> 由英语学习中心插件维护；手改表格同样生效，删行即删除词条。',
    '',
    '<!-- elc:fav -->',
    table(
      ['word', 'phonetic', 'meaning', 'source', 'added'],
      items.map((f) => [
        f.word,
        f.phonetic || '',
        f.meaning || '',
        f.articleTitle || f.articleId || '',
        new Date(f.addedAt || Date.now()).toISOString().slice(0, 10),
      ]),
    ),
    '<!-- /elc:fav -->',
    '',
  ].join('\n')
}

export function parseFavorites(text) {
  const src = blockSrc('fav').exec(text)?.[1]
  if (!src) return []
  return parseTable(src).map((r) => ({
    key: (r.word || '').toLowerCase(),
    word: r.word,
    phonetic: r.phonetic || '',
    meaning: r.meaning || '',
    articleTitle: r.source || '',
    addedAt: Date.parse(r.added) || Date.now(),
  }))
}

// 只替换某一段的「> 译：…」行，正文、其它段、其它块一律不动。
export function setParagraphTranslation(markdown, pid, zh, theme = '') {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const headRe = new RegExp(`^## ¶${pid}(\\s|$)`)
  const head = lines.findIndex((l) => headRe.test(l))
  if (head < 0) return text
  let end = lines.length
  for (let i = head + 1; i < lines.length; i++) {
    if (/^## ¶\d+/.test(lines[i])) {
      end = i
      break
    }
  }
  const cleanTheme = String(theme ?? '').replace(/\n+/g, ' ').trim()
  if (cleanTheme) lines[head] = `## ¶${pid} ${cleanTheme}`
  const line = `> 译：${String(zh ?? '').replace(/\n+/g, ' ').trim()}`
  const zhRe = /^>\s*译：/
  for (let i = head + 1; i < end; i++) {
    if (zhRe.test(lines[i])) {
      lines[i] = line
      return lines.join('\n')
    }
  }
  // 没有译文行：插在本段正文之后、任何块标记之前
  let at = end
  for (let i = head + 1; i < end; i++) {
    if (/^<!--/.test(lines[i])) {
      at = i
      break
    }
  }
  while (at > head + 1 && lines[at - 1].trim() === '') at--
  lines.splice(at, 0, '', line)
  return lines.join('\n')
}
