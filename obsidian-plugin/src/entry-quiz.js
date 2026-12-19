// 词条复习出题：纯函数，不依赖 Obsidian，便于单测。
// 输入是「一篇材料 + 本篇词条的进度行」，输出一题一题的结构，全部离线可生成。
// 不设题量上限：一轮要把本篇到期词条全部过完。

const PREP_WORDS = [
  'for', 'of', 'to', 'in', 'on', 'at', 'with', 'from', 'by', 'about',
  'into', 'up', 'out', 'as', 'over', 'against', 'off', 'down', 'under', 'through',
]

const escapeRe = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 词条释义压成一行短选项：去掉第二义、括注、词性前缀
export const glossOf = (v) => {
  let s = String(v?.core || v?.meaning || '').trim()
  if (!s) return ''
  s = s.split(/[；;]/)[0]
  s = s.split(/[②③④⑤⑥⑦⑧⑨⑩]/)[0]
  s = s.replace(/^[①\s]+/, '')
  const bare = s.replace(/[（(][^）)]*[）)]/g, '').trim()
  if (bare.length >= 3) s = bare
  s = s.replace(/^\s*(n|v|adj|adv|prep|conj|pron)\.\s*/i, '').trim()
  return s.length > 18 ? `${s.slice(0, 18)}…` : s
}

export const posKey = (s) => {
  const t = String(s || '').toLowerCase()
  for (const p of ['adj', 'adv', 'prep', 'conj', 'pron']) if (t.includes(p)) return p
  if (t.includes('phrase')) return 'phrase'
  if (/(^|[^a-z])v(\.|[^a-z]|$)/.test(t) || t.includes('verb')) return 'v'
  if (/(^|[^a-z])n(\.|[^a-z]|$)/.test(t) || t.includes('noun')) return 'n'
  return t.split(/[.\s/]/)[0] || ''
}

// 拼写判定：忽略大小写、全半角撇号、多余空格与标点
export const normalizeAnswer = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z' -]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

// 搭配末尾是介词/小品词时拆成 head + tail，用于「补全搭配」
export const splitPrep = (word) => {
  const parts = String(word || '').trim().split(/\s+/)
  if (parts.length < 2) return null
  const tail = parts[parts.length - 1].toLowerCase()
  if (!PREP_WORDS.includes(tail)) return null
  return { head: parts.slice(0, -1).join(' '), tail }
}

const pickDistractors = (right, entry, pool) => {
  const taken = new Set([right.toLowerCase(), String(entry.word || '').toLowerCase()])
  const picks = []
  const take = (list) => {
    for (const p of list) {
      if (picks.length >= 3) return
      const g = String(p.gloss || '')
      if (!g || taken.has(g.toLowerCase())) continue
      taken.add(g.toLowerCase())
      picks.push({ word: p.word, gloss: g })
    }
  }
  const pos = posKey(entry.pos)
  const cat = entry.category === 'collocation' ? 'collocation' : 'word'
  const samePosCat = pool.filter((p) => p.pos === pos && p.cat === cat)
  const samePos = pool.filter((p) => p.pos === pos)
  take(samePosCat)
  take(samePos)
  take(pool)
  return picks
}

// 释义去重用的归一化：去掉空格与标点，只看汉字
export const glossKey = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[\s·・，,。.、；;：:""''""''()（）\-—…]/g, '')

// 语义轴归一：模型可能写「态度/评价」「具体事物」，先落到骨架词上再判重
const AXIS_KEYS = [
  '程度', '频率', '时间', '方式', '态度', '评价', '范围', '数量', '因果', '归属',
  '具体', '动作', '性质', '情感', '方向', '位置', '身份', '工具', '目的', '条件', '主体', '客体',
]

export const axisOf = (v) => {
  const t = String(v || '').trim()
  if (!t) return ''
  for (const k of AXIS_KEYS) if (t.includes(k)) return k
  return t
}

// 同一维度只换程度（明显/显著/大幅/略微）或汉字 bigram 重叠的，都当同义改写挡掉
const DEGREE_TOKENS = ['明显', '显著', '大幅', '极大', '相当', '略微', '稍微', '极其', '非常', '十分', '格外', '尤为', '轻微', '可观', '颇']

const bigramsOf = (t) => {
  const chars = [...String(t || '').replace(/[^\u4e00-\u9fa5]/g, '')]
  const out = new Set()
  for (let i = 0; i + 1 < chars.length; i += 1) out.add(chars[i] + chars[i + 1])
  return out
}

const tooClose = (a, b) => {
  const x = String(a || '')
  const y = String(b || '')
  if (!x || !y) return false
  const A = bigramsOf(x)
  for (const g of bigramsOf(y)) if (A.has(g)) return true
  const dx = DEGREE_TOKENS.filter((w) => x.includes(w))
  if (!dx.length) return false
  return DEGREE_TOKENS.some((w) => !dx.includes(w) && y.includes(w))
}

// 一条词条记录的判分时间：lastAt 优先，其次 createdAt
export const entryStampOf = (rec) => {
  const t = Date.parse(String((rec && (rec.lastAt || rec.createdAt)) || ''))
  return Number.isFinite(t) ? t : 0
}

// 两台设备各自的进度文件合并：按 key 并集，同 key 保留判分较新的那条。
// 坚果云对 JSON 只能整文件覆盖，这里靠 lastAt 把「谁也别抹掉谁」兜住。
export const mergeProgressData = (mine, disk) => {
  const base = mine && mine.items ? mine : { version: 1, items: {} }
  if (!disk || !disk.items) return { data: base, merged: 0 }
  const items = { ...disk.items }
  let merged = 0
  for (const [k, rec] of Object.entries(base.items || {})) {
    const other = items[k]
    if (!other) {
      items[k] = rec
      merged += 1
      continue
    }
    const a = entryStampOf(rec)
    const b = entryStampOf(other)
    if (a >= b) items[k] = rec
    if (a !== b) merged += 1
  }
  return { data: { version: 1, items }, merged }
}

// 缓存类文件（entry-pack / entry-explain / progress）的写前合并：
// 按 key 取并集，同 key 取时间戳较新的那条；drop 是本端刚删掉的 key
// （用户点「重出」时），别让盘上的旧版复活。
export const mergeMapData = (mine, disk, opts = {}) => {
  const field = opts.field || 'at'
  const drop = opts.drop instanceof Set ? opts.drop : new Set(opts.drop || [])
  const base = mine && mine.items ? mine : { version: 1, items: {} }
  if (!disk || !disk.items) return { data: base, merged: 0 }
  const stamp = (rec) => {
    const t = Date.parse(String((rec && rec[field]) || ''))
    return Number.isFinite(t) ? t : 0
  }
  const items = {}
  for (const [k, rec] of Object.entries(disk.items)) if (!drop.has(k)) items[k] = rec
  for (const [k, rec] of Object.entries(base.items || {})) {
    const other = items[k]
    if (!other || stamp(rec) >= stamp(other)) items[k] = rec
  }
  let merged = drop.size
  for (const [k, rec] of Object.entries(items)) if (base.items[k] !== rec) merged += 1
  return { data: { ...disk, ...base, version: base.version || disk.version || 1, items }, merged }
}

// 复习日志的一行去重键：同一条记录（同 id）只留一条。
// 老记录没有 id，就按整行原文比，只吃掉「合并/复制」造成的完全重复行。
export const reviewLogKey = (line) => {
  const t = String(line || '').trim()
  if (!t) return ''
  let o = null
  try {
    o = JSON.parse(t)
  } catch (e) {
    return `raw:${t}`
  }
  if (o && typeof o === 'object' && o.id) return `id:${o.id}`
  return `raw:${t}`
}

// 复习日志的写前合并：两边行取并集、按 at 时间排序。
// 坚果云整文件覆盖时，这样不会把另一台追加的行抹掉，也不会出现重复行。
export const mergeReviewLog = (mineText, diskText) => {
  const rows = []
  const seen = new Set()
  const push = (text) => {
    for (const raw of String(text || '').split('\n')) {
      const t = raw.trim()
      if (!t) continue
      const k = reviewLogKey(t)
      if (!k || seen.has(k)) continue
      seen.add(k)
      let at = 0
      try {
        const v = Date.parse(JSON.parse(t).at || '')
        if (Number.isFinite(v)) at = v
      } catch (e) {
        at = 0
      }
      rows.push({ t, at })
    }
  }
  push(diskText)
  push(mineText)
  rows.sort((a, b) => a.at - b.at)
  return { text: rows.length ? `${rows.map((r) => r.t).join('\n')}\n` : '' }
}

// 一轮要考哪些词条：到期的先考，未到期的补齐；但「今天已经判过的」默认跳过，
// 于是中途退出再进来是接着练剩下的，而不是从头再练一遍。again=true 忽略当天过滤。
export const pickRoundRows = (rows, opts = {}) => {
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const maxLevel = Number.isFinite(opts.maxLevel) ? opts.maxLevel : 6
  const d0 = new Date(now)
  d0.setHours(0, 0, 0, 0)
  const dayStart = d0.getTime()
  const todayEnd = dayStart + 86400000 - 1
  const seen = new Set()
  const uniq = []
  for (const r of rows || []) {
    if (!r || seen.has(r.key)) continue
    seen.add(r.key)
    uniq.push(r)
  }
  const open = uniq.filter((r) => Number(r.entry?.level || 0) < maxLevel)
  const doneToday = (r) => {
    const t = Date.parse(String(r.entry?.lastAt || ''))
    return Number.isFinite(t) && t >= dayStart
  }
  const pool = opts.again ? open : open.filter((r) => !doneToday(r))
  const due = pool.filter((r) => {
    const t = Date.parse(String(r.entry?.dueAt || ''))
    return Number.isFinite(t) && t <= todayEnd
  })
  const rest = pool.filter((r) => !due.includes(r))
  const byDue = (a, b) => String(a.entry?.dueAt || '').localeCompare(String(b.entry?.dueAt || ''))
  due.sort(byDue)
  rest.sort(byDue)
  return {
    picks: [...due, ...rest],
    dueCount: due.length,
    total: uniq.length,
    skipped: open.length - pool.length,
    filling: due.length === 0,
  }
}

// 第一步的容错解析：模型可能给 JSON，也可能就吐一行短义
export const parseGlossText = (raw) => {
  const t = String(raw || '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim()
  let gloss = ''
  let axis = ''
  const m = t.match(/\{[\s\S]*\}/)
  if (m) {
    try {
      const o = JSON.parse(m[0])
      gloss = String(o.gloss || o.短义 || o.释义 || '').trim()
      axis = String(o.axis || '').trim()
    } catch (e) {
      gloss = ''
    }
  }
  if (!gloss) {
    const line = (t.split(/\n/).find((x) => x.trim()) || '').trim()
    gloss = line
      .replace(/^["'「『“]|["'」』”]$/g, '')
      .replace(/^(gloss|短义|释义|答案)\s*[:：]?\s*/i, '')
      .trim()
  }
  gloss = gloss
    .replace(/^(文中指|文中指的是|指的是|意思是)/, '')
    .replace(/[。．.,，]$/, '')
    .trim()
  return { gloss, axis: axisOf(axis) }
}

// 词包校验：去重 / 去近义 / 语义轴错开。给 packBatch 用，纯函数，可单测
export const sanitizePack = (gloss, axis, d, max = 3) => {
  const right = String(gloss || '').trim()
  const gKey = glossKey(right)
  const gAxis = axisOf(axis)
  const seenZh = new Set([gKey])
  const seenAxis = new Set(gAxis ? [gAxis] : [])
  const usedAxis = []
  const usedZh = []
  const kept = []
  for (const o of Array.isArray(d) ? d : []) {
    const zh = String((o && o.zh) || (typeof o === 'string' ? o : '') || '').trim()
    const en = String((o && o.en) || '').trim()
    const ax = axisOf(o && o.axis)
    const k = glossKey(zh)
    // 重复、同字、互相包含：丢
    if (!k || seenZh.has(k) || k.includes(gKey) || gKey.includes(k)) {
      if (zh) usedZh.push(zh)
      continue
    }
    // 同一语义轴（含只换程度的近义）：丢，并记下来让模型下一轮避开
    if (ax && (ax === gAxis || seenAxis.has(ax))) {
      usedZh.push(zh)
      usedAxis.push(ax)
      continue
    }
    if (tooClose(right, zh)) {
      usedZh.push(zh)
      if (ax) usedAxis.push(ax)
      continue
    }
    seenZh.add(k)
    if (ax) seenAxis.add(ax)
    kept.push({ zh, en, axis: ax })
    if (kept.length >= max) break
  }
  return { axis: gAxis, d: kept, usedAxis: [...new Set(usedAxis)], usedZh: [...new Set(usedZh)], ok: !!right && kept.length >= max }
}

const en2zh = (key, entry, gloss, pool, level, pack) => {
  const right = String(pack?.gloss || gloss || '').trim()
  if (!right) return null
  const items = [{ word: entry.word, gloss: right }]
  const seen = new Set([glossKey(right)])
  let aiCount = 0
  const push = (word, zh, fromAi = false) => {
    if (items.length >= 4) return
    const g = String(zh || '').trim()
    const k = glossKey(g)
    if (!k || seen.has(k)) return
    // 兜底：跟正确义只差程度、或汉字重叠的，不进选项（老的词包也能被拦住）
    if (tooClose(right, g)) return
    seen.add(k)
    items.push({ word: String(word || '').trim(), gloss: g })
    if (fromAi) aiCount += 1
  }
  // AI 干扰项：去重后不够三个就用本地词库补齐，避免出现两个一样的选项
  for (const x of Array.isArray(pack?.d) ? pack.d : []) push(x?.en, x?.zh, true)
  if (items.length < 4) {
    for (const p of pickDistractors(right, entry, pool)) push(p.word, p.gloss)
  }
  if (items.length < 4) return null
  const shuffled = shuffleWith(items)
  const options = shuffled.map((x) => x.gloss)
  return {
    key,
    word: entry.word,
    tag: '英→中',
    kind: 'mc',
    // 有 AI 短义就算「AI 出题」；aiDistract 记录真正由 AI 给出的干扰项数量
    ai: !!pack?.gloss,
    aiDistract: aiCount,
    level,
    prompt: `${entry.word}${entry.pos ? `  (${entry.pos})` : ''}`,
    sub: '选出正确释义',
    options,
    // 每个选项对应哪个词：答完后整列展开，顺便把干扰项也记下来
    optionNotes: shuffled.map((x) => x.word),
    answer: String.fromCharCode(65 + options.indexOf(right)),
    quote: '',
    analysis: right,
  }
}

const prepFill = (key, entry, prep, meaning, level, pack) => {
  const others = shuffleWith(PREP_WORDS.filter((p) => p !== prep.tail)).slice(0, 3)
  if (others.length < 3) return null
  const options = shuffleWith([prep.tail, ...others])
  return {
    key,
    word: entry.word,
    tag: '搭配补全',
    kind: 'mc',
    ai: !!pack?.gloss,
    level,
    prompt: `“${prep.head} ___” 表示「${meaning}」`,
    sub: '缺哪个词？',
    options,
    optionNotes: options.map((o) => `${prep.head} ${o}`),
    answer: String.fromCharCode(65 + options.indexOf(prep.tail)),
    quote: '',
    analysis: entry.word,
  }
}

const spell = (key, entry, level, tag, prompt, opt = {}) => {
  const w = String(entry.word || '').trim()
  const parts = w.split(/\s+/).filter(Boolean)
  const letters = w.replace(/[^A-Za-z]/g, '')
  const hint =
    parts.length > 1
      ? `${parts.map((p) => p[0]).join(' ')}（${parts.length} 个词）`
      : letters
        ? `${letters[0].toLowerCase()}${'·'.repeat(Math.max(0, letters.length - 1))}（${letters.length} 字母）`
        : ''
  return {
    key,
    word: w,
    tag,
    kind: 'spell',
    ai: !!opt.ai,
    level,
    prompt: prompt || '',
    sub: [opt.sub || '', hint].filter(Boolean).join(' · '),
    options: [],
    answer: w,
    quote: opt.quote || '',
    analysis: String(entry.core || '').trim(),
  }
}

// 在本篇找一句含该词的原文，挖空
export const entryCloze = (item, word) => {
  const w = String(word || '').trim()
  if (!w) return null
  const re = new RegExp(`\\b${escapeRe(w)}\\b`, 'i')
  const sents = []
  for (const p of item.paragraphs || []) {
    const chunks = String(p.text || '').split(/(?<=[.!?])\s+|\n+/)
    for (const s of chunks) {
      const line = s.trim()
      if (line.length < 20 || line.length > 220) continue
      if (re.test(line)) sents.push(line)
    }
  }
  for (const s of item.sentenceTranslations || []) {
    const line = String(s.en || '').trim()
    if (line.length >= 12 && line.length <= 220 && re.test(line)) sents.push(line)
  }
  const quote = sents[0]
  if (!quote) return null
  const prompt = quote.replace(re, '______')
  if (prompt === quote) return null
  return { prompt, quote }
}

// 词形变化/连字符/省略号的宽松匹配：原句里往往是 adages / pioneered / decision makers
export const entryWordRe = (raw) => {
  const w = String(raw || '').trim()
  if (!w) return null
  const one = (t) => {
    const base = escapeRe(t)
    const noE = base.replace(/(e|y)$/i, '')
    const inflect = `(?:${base}(?:s|es|ed|d|ly|'s)?|${noE}(?:ing|ed|ies|ier|iest)?)`
    return inflect
  }
  const parts = w
    .split(/\.{2,}|…+/)
    .map((x) => x.trim())
    .filter(Boolean)
  const body = parts
    .map((p) =>
      p
        .split(/[\s-]+/)
        .filter(Boolean)
        .map(one)
        .join('[\\s-]+'),
    )
    .join('[\\s\\S]{0,120}?')
  try {
    return new RegExp(`\\b${body}\\b`, 'i')
  } catch (e) {
    return null
  }
}

// 长句只截命中点附近，避免整段贴上来
const clipAround = (line, m, width = 150) => {
  if (line.length <= 300) return line
  const i = m.index || 0
  const from = Math.max(0, i - width)
  const to = Math.min(line.length, i + width)
  return `${from > 0 ? '…' : ''}${line.slice(from, to).trim()}${to < line.length ? '…' : ''}`
}

// 本篇里出现该词的句子（最多 3 句），带段号与逐句译文，给上下文用
export const entryContext = (item, word, max = 3) => {
  const w = String(word || '').trim()
  if (!w) return []
  const full = entryWordRe(w)
  // 搭配整条找不到时，退回其中最长的实词再找一次（incompatible with → incompatible）
  const parts = w
    .split(/[\s.…]+/)
    .map((x) => x.replace(/^\W+|\W+$/g, ''))
    .filter((x) => x.length >= 4 && x.toLowerCase() !== 'with')
    .sort((a, b) => b.length - a.length)
  const tries = [full, ...parts.map((p) => entryWordRe(p))].filter(Boolean)
  const zhOf = (en) =>
    String((item.sentenceTranslations || []).find((s) => String(s.en || '').trim() === String(en).trim())?.zh || '').trim()
  for (const re of tries) {
    const out = []
    const seen = new Set()
    for (const p of item.paragraphs || []) {
      const chunks = String(p.text || '').split(/(?<=[.!?])\s+|\n+/)
      for (const s of chunks) {
        const line = s.trim()
        if (line.length < 12 || line.length > 600) continue
        if (seen.has(line)) continue
        const m = line.match(re)
        if (!m) continue
        seen.add(line)
        const text = clipAround(line, m)
        out.push({ pid: p.id, en: text, zh: text === line ? zhOf(line) : '' })
        if (out.length >= max) return out
      }
    }
    for (const s of item.sentenceTranslations || []) {
      const line = String(s.en || '').trim()
      if (!line || seen.has(line)) continue
      const m = line.match(re)
      if (!m) continue
      seen.add(line)
      out.push({ pid: s.paragraphId, en: clipAround(line, m), zh: String(s.zh || '').trim() })
      if (out.length >= max) return out
    }
    if (out.length) return out
  }
  return []
}

const shuffleWith = (arr) => {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 单条：按 level 选题型
export const entryQuestion = (item, { key, entry, vocab }, pool, pack = null) => {
  const level = Number(entry.level || 0)
  const coll = (vocab.category || entry.category) === 'collocation'
  const gloss = glossOf(vocab) || entry.core || ''
  const raw = String(vocab.meaning || entry.core || '').trim()
  // 有 AI 词包就用它收过的短义做提示，没有才用原始释义
  const meaning = (pack && String(pack.gloss || '').trim()) || raw
  // 没有中文义就没法出题（拼写题没有提示），除非能在原句里挖空
  if (!gloss && !meaning) {
    const cloze = coll ? null : entryCloze(item, entry.word)
    return cloze ? spell(key, entry, level, '看句填词', cloze.prompt, { sub: '填出横线处的词', quote: cloze.quote }) : null
  }
  if (level <= 1) {
    const mc = en2zh(key, entry, gloss, pool, level, pack)
    if (mc) return mc
  }
  if (level >= 4) {
    if (!coll) {
      const cloze = entryCloze(item, entry.word)
      if (cloze) {
        return spell(key, entry, level, '看句填词', cloze.prompt, {
          sub: '填出横线处的词',
          quote: cloze.quote,
          ai: !!pack?.gloss,
        })
      }
    }
    return spell(key, entry, level, '中→英', meaning || gloss, { ai: !!pack?.gloss })
  }
  if (coll) {
    const p = splitPrep(entry.word)
    if (p) {
      const mc = prepFill(key, entry, p, meaning || gloss, level, pack)
      if (mc) return mc
    }
  }
  return spell(key, entry, level, '中→英 拼写', meaning || gloss, { ai: !!pack?.gloss })
}

// packs: Map(entryKey → {gloss, d:[{zh,en}]})，可为空
export const buildEntryQuestions = (item, rows, pool, packs = null) =>
  rows
    .map((r) => {
      const q = entryQuestion(item, r, pool, packs ? packs.get(r.key) || null : null)
      // 「提示」要用的原文上下文，每题自带一份，点击时不用再算
      if (q) q.ctx = entryContext(item, r.entry.word)
      return q
    })
    .filter(Boolean)
