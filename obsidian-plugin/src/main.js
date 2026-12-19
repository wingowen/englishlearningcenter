import { ItemView, MarkdownRenderer, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting, requestUrl, setIcon } from 'obsidian'
import { parseMarkdown, parseFavorites, favoritesToMarkdown, toMarkdown, slugify, setNotesBlock, setParagraphTranslation } from './parser.js'
import { PROMPT_CATALOG, buildPrompt, scriptIssue } from './prompts.js'
import {
  buildEntryQuestions,
  entryContext,
  entryWordRe,
  glossKey,
  glossOf,
  mergeProgressData,
  mergeMapData,
  mergeReviewLog,
  reviewLogKey,
  normalizeAnswer,
  parseGlossText,
  pickRoundRows,
  posKey,
  sanitizePack,
} from './entry-quiz.js'

const VIEW_TYPE = 'elc-center'

const isDesktopApp = () => Boolean(Platform?.isDesktopApp)
const hasNode = () => {
  try {
    return typeof require === 'function' && Boolean(require('fs'))
  } catch (e) {
    return false
  }
}

const DEFAULT_SETTINGS = {
  dataRoot: '',
  showZh: true,
  sortOrder: 'desc',
  cardAutoSec: 15,
  aiBase: '',
  aiKey: '',
  aiModel: '',
  aiProvider: '',
  orModels: [],
  orFetched: 0,
  asrCmd: '/opt/homebrew/bin/uv run --with openai-whisper python',
  asrModel: 'base.en',
  skipIntro: true,
  vocabSayMeaning: false,
  vocabSayKey: false,
  vocabSayOrigin: true,
  scriptAiBase: 'https://open.bigmodel.cn/api/paas/v4',
  scriptAiKey: '',
  scriptAiModel: 'glm-4-flash',
  ttsCmd: '/opt/homebrew/bin/uv run --with edge-tts python',
  ttsVoiceZh: 'zh-CN-XiaoxiaoNeural',
  ttsVoiceEn: 'en-GB-SoniaNeural',
  ttsRate: '+0%',
  notesCollapsed: false,
  qaCollapsed: true,
  qaLinked: false,
  entrySpeak: false,
  vocabCollapsed: true,
  cardsCollapsed: true,
}

// 复习间隔（天），对应 level 0..5，level 6 = 归档
const REVIEW_INTERVALS = [1, 3, 7, 15, 30, 60]
const DAY = 86400000
const PASS_LINE = 0.8
const startOfDay = (ts = Date.now()) => {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
const dayDiff = (later, earlier) => Math.round((startOfDay(later) - startOfDay(earlier)) / DAY)
const shuffle = (arr) => {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const seqCmp = (a, b) => {
  const sa = String(a.seq || '').trim()
  const sb = String(b.seq || '').trim()
  if (sa && sb) {
    const c = sa.localeCompare(sb, undefined, { numeric: true })
    if (c) return c
  } else if (sa) return -1
  else if (sb) return 1
  return String(a.title).localeCompare(String(b.title))
}
const sortItems = (items, order) => {
  const arr = items.slice().sort(seqCmp)
  return order === 'desc' ? arr.reverse() : arr
}
const stateLabel = (state, rec) => {
  const due = rec?.dueAt ? fmtDay(rec.dueAt) : ''
  if (state === 'due') return `今天该复习 · 第 ${Number(rec?.level || 0) + 1} 轮`
  if (state === 'overdue') return `逾期 ${dayDiff(Date.now(), rec.dueAt)} 天`
  if (state === 'later') return due ? `下次 ${due}` : '已学习'
  if (state === 'archived') return '已归档'
  return '未学习'
}
const dayKey = (ts) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fmtDay = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// 同步状态用：刚刚 / x 分钟前 / 今天 18:50 / 12-18 09:20
const fmtAgo = (ts) => {
  const t = Number(ts) || 0
  if (!t) return '未知'
  const diff = Date.now() - t
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return `${Math.round(diff / 60000)} 分钟前`
  const d = new Date(t)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const sameDay = dayKey(t) === dayKey(Date.now())
  return sameDay ? `今天 ${hm}` : `${fmtDay(t)} ${hm}`
}

const parseJsonArray = (text) => {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  const tryParse = (s) => {
    try {
      return JSON.parse(s)
    } catch (e) {
      return null
    }
  }
  const direct = tryParse(raw)
  if (direct) return direct
  const a = raw.indexOf('[')
  const b = raw.lastIndexOf(']')
  if (a >= 0 && b > a) {
    const hit = tryParse(raw.slice(a, b + 1))
    if (hit) return hit
  }
  const c = raw.indexOf('{')
  const d = raw.lastIndexOf('}')
  if (c >= 0 && d > c) {
    const obj = tryParse(raw.slice(c, d + 1))
    if (obj) return obj.items || obj.questions || obj.quiz || [obj]
  }
  return null
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const txt = (node, s) => {
  if (node) node.textContent = String(s)
  return node
}
const dis = (node, v) => {
  if (node) node.disabled = Boolean(v)
  return node
}

const isHeadingText = (text) => {
  const t = String(text || '').trim()
  const words = t.split(/\s+/).filter(Boolean).length
  if (words <= 8) return true
  return t.length <= 60 && !/[.!?]$/.test(t)
}

const PARA_SELECTOR = '.elc-para-text, .elc-sn-text, .elc-para-zh'

const vocabRow = (entry) => {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()
  return `| ${cell(entry.word)} | ${cell(entry.phonetic)} | ${cell(entry.pos)} | ${cell(entry.meaning)} | ${cell(entry.core)} | ${cell(entry.note)} | ${entry.category === 'collocation' ? 'collocation' : 'word'} | ${cell(entry.alias)} |`
}

// 旧表缺列（core / alias）时就地补齐：按列名搬运单元格，已有数据不丢
const VOCAB_COLS = ['word', 'phonetic', 'pos', 'meaning', 'core', 'note', 'category', 'alias']
const upgradeVocabTable = (lines) => {
  const hi = lines.findIndex((l) => l.trim().startsWith('|') && /\bword\b/.test(l))
  if (hi < 0) return lines
  const cellsOf = (line) => line.replace(/\s*\|\s*$/, '').split('|').slice(1).map((x) => x.trim())
  const head = cellsOf(lines[hi])
  const hasAll = VOCAB_COLS.every((c) => head.includes(c))
  if (hasAll && head.length === VOCAB_COLS.length) return lines
  let i = hi + 2
  const rows = []
  for (; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) break
    if (/^\s*\|?[\s|:-]+$/.test(lines[i])) continue
    const cells = cellsOf(lines[i])
    const obj = {}
    head.forEach((h, k) => (obj[h] = cells[k] ?? ''))
    rows.push(VOCAB_COLS.map((c) => obj[c] ?? ''))
  }
  const rebuilt = [
    ...lines.slice(0, hi),
    `| ${VOCAB_COLS.join(' | ')} |`,
    `| ${VOCAB_COLS.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map((x) => x || ' ').join(' | ')} |`),
    ...lines.slice(i),
  ]
  return rebuilt
}


const shortGloss = (s) => {
  if (!s) return ''
  const first = String(s).split(/[，。；;：:,]/)[0].trim()
  const base = first.length >= 2 ? first : String(s).trim()
  return base.length > 16 ? `${base.slice(0, 16)}…` : base
}

const titleNode = (parent, item, cls) => {
  const d = parent.createEl('div', { cls })
  if (item.seq) d.createEl('span', { cls: 'elc-seq', text: item.seq })
  d.createEl('span', { text: item.title })
  return d
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const aliasList = (v) =>
  String((v && v.alias) || '')
    .split(/[,，;；/、|]+/)
    .map((x) => x.trim())
    .filter(Boolean)

const buildVocabRe = (vocab) => {
  const words = [...new Set((vocab || []).flatMap((v) => [v.word, ...aliasList(v)]).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  )
  if (!words.length) return null
  return new RegExp(`(?<![A-Za-z])(${words.map(escapeRe).join('|')})(?![A-Za-z])`, 'gi')
}

// 把原文里出现的词条标上虚线并可点击，长词组优先匹配，避免被短词切开
function paintVocab(container, text, vocab, onPick) {
  const re = buildVocabRe(vocab)
  if (!re) {
    container.appendChild(document.createTextNode(text))
    return
  }
  const map = new Map()
  for (const v of vocab) {
    map.set(String(v.word).toLowerCase(), v)
    for (const a of aliasList(v)) map.set(a.toLowerCase(), v)
  }
  let last = 0
  let m
  re.lastIndex = 0
  while ((m = re.exec(text)) !== null) {
    if (!m[0]) {
      re.lastIndex++
      continue
    }
    if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)))
    const entry = map.get(m[0].toLowerCase())
    const span = document.createElement('span')
    span.className = 'elc-vocab-hit'
    span.textContent = m[0]
    if (entry?.meaning) span.setAttribute('title', entry.meaning)
    span.addEventListener('click', (e) => {
      e.stopPropagation()
      if (entry) onPick(entry)
    })
    container.appendChild(span)
    last = m.index + m[0].length
  }
  if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)))
}

const POS_ZH = {
  adj: '形容词',
  adv: '副词',
  n: '名词',
  v: '动词',
  vt: '及物动词',
  vi: '不及物动词',
  prep: '介词',
  conj: '连词',
  pron: '代词',
  num: '数词',
  art: '冠词',
  phr: '短语',
}

const ABBR_ZH = {
  'e.g.': '例如',
  'i.e.': '也就是',
  'etc.': '等等',
  'esp.': '尤其',
  'usu.': '通常',
  'sb.': '某人',
  "sb's": '某人的',
  'sth.': '某物',
  'pl.': '复数',
  'sing.': '单数',
  cefr: '欧洲语言共同参考框架',
  awl: '学术词表',
  ielts: '雅思',
  toefl: '托福',
  'p.': '第',
}

const speakable = (text) =>
  String(text || '')
    .replace(/\b[A-Z](?:\s+[A-Z]){1,4}\b/g, (m) => m.replace(/\s+/g, ''))
    .replace(/\b(adj|adv|n|v|vt|vi|prep|conj|pron|num|art|phr)\b\.?/gi, (m) => POS_ZH[m.toLowerCase().replace(/\./g, '')] || m)
    .replace(/\b(e\.g|i\.e|etc|esp|usu|pl|sing)\./gi, (m) => ABBR_ZH[m.toLowerCase()] || m)
    .replace(/\bsb's\b/gi, '某人的')
    .replace(/\b(sb|sth)\b\.?/gi, (m) => ABBR_ZH[m.toLowerCase().replace(/\./g, '')] || m)
    .replace(/\b(cefr|awl|ielts|toefl)\b/gi, (m) => ABBR_ZH[m.toLowerCase()] || m)
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\/([^\/\n]{1,40})\//g, (m, inner) => (/[ˈˌʃʒθðŋɪʊəɑɔɛɜʌɒæ]/.test(inner) ? '' : m))
    .replace(/[|\\/*_#<>{}~^]/g, '，')
    .replace(/[（）()]/g, '，')
    .replace(/，{2,}/g, '，')
    .replace(/^，|，$/g, '')
    .trim()

const hashText = (text) => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const alignSeq = (it) => {
  const out = []
  for (const p of it.paragraphs || []) {
    for (const l of it.alignment?.[String(p.id)] || []) {
      if (Number.isFinite(l.start) && Number.isFinite(l.end)) out.push(l)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

const fmt = (s) => {
  if (!Number.isFinite(s) || s <= 0) return '00:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

class ScriptModal extends Modal {
  constructor(app, plugin, items, word = '') {
    super(app)
    this.plugin = plugin
    const seen = new Set()
    this.items = []
    for (const raw of items || []) {
      const obj = typeof raw === 'string' ? { word: raw } : raw
      const w = String(obj?.word || '').trim()
      if (!w || seen.has(w.toLowerCase())) continue
      seen.add(w.toLowerCase())
      this.items.push(obj)
    }
    this.items.sort((a, b) => String(a.word).localeCompare(String(b.word)))
    this.focusWord = word || this.items[0]?.word || ''
  }

  async onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-modal')
    this.modalEl.addClass('elc-modal-wide')
    contentEl.createEl('div', { cls: 'elc-modal-word', text: '编辑朗读稿' })
    contentEl.createEl('div', {
      cls: 'elc-script-tip',
      text: '这里就是语音实际要读的文字，可直接改。词性写成中文全称（形容词 / 副词 / 名词 / 动词），不要音标、括号、斜杠；某段留空则跳过该段。',
    })
    if (!this.items.length) {
      contentEl.createEl('div', { cls: 'elc-empty', text: '还没有词条' })
      return
    }
    const map = await this.plugin.loadVocabScripts()
    const work = {}
    const list = contentEl.createEl('div', { cls: 'elc-script-list' })
    for (const it of this.items) {
      const k = String(it.word).toLowerCase()
      const v = map[k] || {}
      const card = list.createEl('div', { cls: 'elc-script-item' })
      const head = card.createEl('div', { cls: 'elc-script-head' })
      head.createEl('span', { cls: 'elc-script-word', text: it.word })
      if (v.local) {
        head.createEl('span', { cls: 'elc-script-badge', text: '本地模板' })
      } else if (v.edited) {
        head.createEl('span', { cls: 'elc-script-badge is-edited', text: '手改' })
      } else if (!v.zh && !v.en && !v.zh2) {
        head.createEl('span', { cls: 'elc-script-badge', text: '未生成 · 已按释义预填' })
      }
      const field = (label, key, rows, ph, fallback) => {
        const row = card.createEl('div', { cls: 'elc-script-row' })
        row.createEl('span', { cls: 'elc-script-k', text: label })
        const ta = row.createEl('textarea', { cls: 'elc-script-area' })
        ta.rows = rows
        ta.placeholder = ph
        ta.value = v[key] || fallback || ''
        return ta
      }
      const zhFallback = it.meaning ? speakable([it.pos, it.meaning].filter(Boolean).join('，')) : ''
      const zh = field('讲解', 'zh', 2, '这个词……', zhFallback)
      const en = field('例句', 'en', 2, '英文例句', '')
      const zh2 = field('译文', 'zh2', 1, '例句中文翻译', '')
      work[k] = { zh, en, zh2 }
      if (String(it.word).toLowerCase() === String(this.focusWord).toLowerCase()) {
        setTimeout(() => zh.scrollIntoView({ block: 'nearest' }), 80)
      }
    }
    const foot = contentEl.createEl('div', { cls: 'elc-script-foot' })
    const save = foot.createEl('button', { cls: 'elc-btn elc-btn-primary', text: '保存全部' })
    save.onclick = async () => {
      let n = 0
      for (const k of Object.keys(work)) {
        const val = { zh: work[k].zh.value.trim(), en: work[k].en.value.trim(), zh2: work[k].zh2.value.trim() }
        if (!val.zh && !val.en && !val.zh2) {
          delete map[k]
          continue
        }
        map[k] = Object.assign({}, map[k], val, { edited: true })
        n++
      }
      await this.plugin.saveVocabScripts(map)
      new Notice(`已保存 ${n} 条朗读稿`)
      this.close()
    }
  }
}

class WordModal extends Modal {
  constructor(app, plugin, entry, sourceTitle, article = null, onChanged = null) {
    super(app)
    this.plugin = plugin
    this.entry = entry
    this.sourceTitle = sourceTitle
    this.article = article
    this.onChanged = onChanged
  }

  onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-modal')
    contentEl.createEl('div', { cls: 'elc-modal-word', text: this.entry.word })
    if (this.entry.phonetic) contentEl.createEl('div', { cls: 'elc-modal-ipa', text: this.entry.phonetic })
    const core = this.entry.core || (this.entry.meaning || '')
    const meta = [this.entry.pos, core].filter(Boolean).join(' · ')
    if (meta) contentEl.createEl('div', { cls: 'elc-modal-mean', text: meta })
    if (this.entry.core && this.entry.meaning) contentEl.createEl('div', { cls: 'elc-modal-ctx', text: `文中：${this.entry.meaning}` })

    const dictBox = contentEl.createEl('div', { cls: 'elc-dict' })
    dictBox.createEl('div', { cls: 'elc-dict-hint', text: '英文释义加载中…' })
    this.plugin.fetchDict(this.entry.word).then((d) => {
      if (!dictBox.isConnected) return
      dictBox.empty()
      if (!d || d.miss || !d.groups || !d.groups.length) {
        dictBox.createEl('div', { cls: 'elc-dict-hint', text: '未收录英文释义（词组、专有名词通常查不到）' })
        return
      }
      dictBox.createEl('div', { cls: 'elc-dict-title', text: '英文释义 · Wiktionary' })
      const posMap = { n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition', phr: 'phrase' }
      const want = posMap[String(this.entry.pos || '').replace(/\.$/, '').toLowerCase()] || ''
      const groups = d.groups.slice().sort((a, b) => (b.pos === want ? 1 : 0) - (a.pos === want ? 1 : 0)).slice(0, 3)
      for (const g of groups) {
        const wrap = dictBox.createEl('div', { cls: 'elc-dict-group' })
        if (g.pos) wrap.createEl('span', { cls: 'elc-dict-pos', text: g.pos })
        const ol = wrap.createEl('ol', { cls: 'elc-dict-defs' })
        for (const dd of g.defs) {
          const li = ol.createEl('li', { text: dd.def })
          if (dd.example) li.createEl('div', { cls: 'elc-dict-eg', text: dd.example })
        }
      }
    })

    const aliases = aliasList(this.entry)
    if (aliases.length) contentEl.createEl('div', { cls: 'elc-modal-ipa', text: `词形：${aliases.join(' · ')}` })
    if (this.entry.note) contentEl.createEl('div', { cls: 'elc-modal-note', text: this.entry.note })

    const row = contentEl.createEl('div', { cls: 'elc-modal-row' })
    const sounds = row.createEl('div', { cls: 'elc-sounds' })
    const uk = sounds.createEl('button', { cls: 'elc-sound', text: '英音', attr: { 'aria-label': '播放英音' } })
    const us = sounds.createEl('button', { cls: 'elc-sound', text: '美音', attr: { 'aria-label': '播放美音' } })
    uk.onclick = () => this.plugin.speak(this.entry.word, 1)
    us.onclick = () => this.plugin.speak(this.entry.word, 2)

    const scriptBtn = row.createEl('button', { cls: 'elc-btn', text: '朗读稿' })
    scriptBtn.onclick = () => new ScriptModal(this.app, this.plugin, [this.entry], this.entry.word).open()

    if (this.article) {
      const editBtn = row.createEl('button', { cls: 'elc-btn', text: '编辑' })
      editBtn.onclick = () => {
        this.close()
        new AddVocabModal(this.app, this.plugin, this.article, this.entry.word, '', this.onChanged, {
          entry: this.entry,
          mode: 'edit',
        }).open()
      }
      const delBtn = row.createEl('button', { cls: 'elc-btn', text: '删除' })
      let armed = false
      delBtn.onclick = async () => {
        if (!armed) {
          armed = true
          txt(delBtn, '确认删除？')
          delBtn.addClass('is-danger')
          setTimeout(() => {
            armed = false
            if (delBtn.isConnected) {
              txt(delBtn, '删除')
              delBtn.removeClass('is-danger')
            }
          }, 3000)
          return
        }
        try {
          await this.plugin.deleteVocab(this.article, this.entry.word)
          new Notice(`已删除词条：${this.entry.word}`)
          this.close()
          if (this.onChanged) await this.onChanged()
        } catch (e) {
          new Notice(`删除失败：${e.message || e}`)
        }
      }
    }

    const favBtn = row.createEl('button', { cls: 'elc-btn', text: '收藏' })
    const refresh = async () => {
      const saved = await this.plugin.isFavorite(this.entry.word)
      txt(favBtn, saved ? '已收藏 · 点击移除' : '收藏到生词本')
      favBtn.toggleClass('is-on', saved)
    }
    refresh()
    favBtn.onclick = async () => {
      const added = await this.plugin.toggleFavorite(this.entry, this.sourceTitle)
      new Notice(added ? `已加入生词本：${this.entry.word}` : `已从生词本移除：${this.entry.word}`)
      refresh()
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}


class AddVocabModal extends Modal {
  constructor(app, plugin, article, word, context, onSaved, opts = {}) {
    super(app)
    this.plugin = plugin
    this.article = article
    this.word = word
    this.context = context || ''
    this.onSaved = onSaved
    this.opts = opts || {}
  }

  onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-import')
    try {
      const editEntry = this.opts.entry || null
      contentEl.createEl('div', { cls: 'elc-modal-word', text: editEntry ? '编辑词条' : '添加词条' })
      const state = {
        word: editEntry ? editEntry.word : this.word,
        phonetic: editEntry ? editEntry.phonetic || '' : '',
        pos: editEntry ? editEntry.pos || '' : '',
        meaning: editEntry ? editEntry.meaning || '' : '',
        core: editEntry ? editEntry.core || '' : '',
        note: editEntry ? editEntry.note || '' : '',
        alias: editEntry ? editEntry.alias || '' : '',
        category: editEntry ? editEntry.category || 'word' : /\s/.test(this.word.trim()) ? 'collocation' : 'word',
      }

      if (this.context) contentEl.createEl('div', { cls: 'elc-import-hint', text: `上下文：${this.context.slice(0, 120)}` })
      let dictHintEl = null
      let dictSeq = 0
      const prefetchDict = async () => {
        const w = state.word
        if (!w || !dictHintEl) return
        const seq = ++dictSeq
        txt(dictHintEl, '正在获取英文释义…')
        let d = null
        try {
          d = await this.plugin.fetchDict(w)
        } catch (e) {}
        if (!this.contentEl.isConnected || seq !== dictSeq || state.word !== w) return
        txt(dictHintEl, d && d.groups && d.groups.length ? '英文释义已缓存，词条点开即可对照' : '未收录英文释义（词组、专有名词通常查不到）')
      }
      setTimeout(() => autoFetchPhonetic(), 0)
      setTimeout(() => prefetchDict(), 0)

      let ipaInput = null
      let posInput = null
      let meanInput = null
      let coreInput = null
      let noteInput = null
      let aliasInput = null

      this._phoneticTried = this._phoneticTried || new Set()
      const autoFetchPhonetic = async () => {
        const w = state.word
        if (!/^[A-Za-z][A-Za-z'-]*$/.test(w) || state.phonetic) return
        if (this._phoneticTried.has(w.toLowerCase())) return
        this._phoneticTried.add(w.toLowerCase())
        let ipa = ''
        try {
          ipa = await this.plugin.fetchPhonetic(w)
        } catch (e) {}
        if (!ipa || state.phonetic || state.word !== w) return
        state.phonetic = ipa
        if (ipaInput) ipaInput.value = ipa
      }

      new Setting(contentEl)
        .setName('词 / 词组')
        .addText((t) => {
          if (!this.word) setTimeout(() => t.inputEl.focus(), 0)
          t.setValue(state.word)
            .setPlaceholder('划词后自动带入，也可手输')
            .onChange((v) => {
              state.word = v.trim()
              if (!state.phonetic) setTimeout(() => autoFetchPhonetic(), 280)
              setTimeout(() => prefetchDict(), 500)
            })
        })
      dictHintEl = contentEl.createEl('div', { cls: 'elc-dict-hint', text: '正在获取英文释义…' })

      new Setting(contentEl).setName('音标').addText((t) => {
        ipaInput = t.inputEl
        t.setValue(state.phonetic).setPlaceholder('/…/').onChange((v) => (state.phonetic = v.trim()))
      }).addButton((b) => {
        b.setButtonText('查音标').onClick(async () => {
          b.setDisabled(true)
          const ipa = await this.plugin.fetchPhonetic(state.word, true)
          b.setDisabled(false)
          if (!ipa) return new Notice('没查到音标（仅支持单个英文单词）')
          state.phonetic = ipa
          if (ipaInput) ipaInput.value = ipa
        })
      })

      new Setting(contentEl)
        .setName('词性')
        .addText((t) => {
          posInput = t.inputEl
          t.setValue(state.pos).setPlaceholder('n. / v. / adj.').onChange((v) => (state.pos = v.trim()))
        })

      new Setting(contentEl)
        .setName('词典义')
        .setDesc('脱离上下文也成立的意思，多个用「；」分开，≤10 字')
        .addText((t) => {
          coreInput = t.inputEl
          t.setValue(state.core).setPlaceholder('联邦；联合会').onChange((v) => (state.core = v.trim()))
        })

      new Setting(contentEl)
        .setName('文中释义')
        .setDesc('只在本文语境下成立的具体所指，≤12 字；与词典义相同可留空')
        .addText((t) => {
          meanInput = t.inputEl
          t.setValue(state.meaning).setPlaceholder('国际体育联合会').onChange((v) => (state.meaning = v.trim()))
        })

      new Setting(contentEl)
        .setName('别名 / 词形')
        .setDesc('文中出现的其它形态，逗号分隔（limits, limiting）；会一起高亮、查重')
        .addText((t) => {
          aliasInput = t.inputEl
          t.setValue(state.alias || '').setPlaceholder('limits, limiting, limited').onChange((v) => (state.alias = v.trim()))
        })

      new Setting(contentEl)
        .setName('注释')
        .addTextArea((t) => {
          noteInput = t.inputEl
          t.setValue(state.note).setPlaceholder('搭配 / 同义替换 / 为何重要').onChange((v) => (state.note = v.trim()))
        })

      new Setting(contentEl)
        .setName('类型')
        .addDropdown((d) =>
          d
            .addOption('word', '单词')
            .addOption('collocation', '搭配 / 词组')
            .setValue(state.category)
            .onChange((v) => (state.category = v)),
        )

      const hasAi = !!this.plugin.settings.aiKey
      const status = contentEl.createEl('div', { cls: 'elc-import-status', text: '' })
      const actions = contentEl.createEl('div', { cls: 'elc-modal-row' })

      if (hasAi) {
        const ai = actions.createEl('button', { cls: 'elc-btn', text: 'AI 补释义' })
        ai.onclick = async () => {
          dis(ai, true)
          txt(ai, '生成中…')
          try {
            const got = await this.plugin.aiFillWord(state.word, this.context, this.article.title)
            if (got.pos) {
              state.pos = got.pos
              if (posInput) posInput.value = got.pos
            }
            if (got.core) {
              state.core = got.core
              if (coreInput) coreInput.value = got.core
            }
            if (got.meaning) {
              state.meaning = got.meaning
              if (meanInput) meanInput.value = got.meaning
            }
            if (got.note) {
              state.note = got.note
              if (noteInput) noteInput.value = got.note
            }
            if (!got.meaning && !got.core) txt(status, 'AI 没给出释义，可手填或换个上下文再试')
            else txt(status, `已填入：${[got.core, got.meaning && `文中 ${got.meaning}`].filter(Boolean).join(' · ')}${got.note ? ' · ' + got.note : ''}`)
          } catch (e) {
            txt(status, `AI 失败：${e.message || e}`)
          } finally {
            dis(ai, false)
            txt(ai, 'AI 补释义')
          }
        }
      }

      const cancel = actions.createEl('button', { cls: 'elc-btn', text: '取消' })
      cancel.onclick = () => this.close()
      const save = actions.createEl('button', { cls: 'elc-btn is-on', text: '保存' })
      save.onclick = async () => {
        if (!state.word) return new Notice('先填词或词组')
        if (!state.meaning && !state.core) return new Notice('先填词典义或文中释义')
        if (!state.meaning) state.meaning = state.core
        dis(save, true)
        txt(save, '保存中…')
        try {
          if (editEntry) {
            await this.plugin.updateVocab(this.article, state, editEntry.word)
            new Notice(`已更新词条：${state.word}`)
            this.close()
            if (this.onSaved) await this.onSaved()
            return
          }
          const dup = await this.plugin.hasVocab(this.article, state.word)
          if (dup) {
            txt(status, '这篇里已经有这个词条了')
            dis(save, false)
            txt(save, '保存')
            return
          }
          await this.plugin.appendVocab(this.article, state)
          new Notice(`已加入词条：${state.word}`)
          this.close()
          if (this.onSaved) await this.onSaved()
        } catch (e) {
          this.plugin.logError(e)
          txt(status, `保存失败：${e.message || e}`)
          new Notice(`保存失败：${e.message || e}`)
          dis(save, false)
          txt(save, '保存')
        }
      }
    } catch (e) {
      this.plugin.logError(e)
      new Notice(`词条面板出错：${e.message || e}`)
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}

class KnowledgeCardModal extends Modal {
  constructor(app, plugin, article, phrase, context, onSaved, existing = null) {
    super(app)
    this.plugin = plugin
    this.article = article
    this.phrase = phrase
    this.context = context || ''
    this.onSaved = onSaved
    this.existing = existing
  }

  onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-import')
    contentEl.addClass('elc-kc-modal')
    const edit = this.existing
    contentEl.createEl('div', { cls: 'elc-modal-word', text: edit ? '编辑知识卡片' : '添加知识卡片' })
    const state = {
      phrase: edit ? edit.phrase || '' : this.phrase,
      question: edit ? edit.question || '' : '',
      answer: edit ? edit.answer || '' : '',
      context: edit ? edit.context || this.context : this.context,
    }
    if (state.context) contentEl.createEl('div', { cls: 'elc-import-hint', text: `上下文：${state.context.slice(0, 120)}` })

    new Setting(contentEl)
      .setName('词组 / 结构')
      .setDesc('认识但不会用的表达，例如 limits to human sporting performance')
      .addText((t) => t.setValue(state.phrase).onChange((v) => (state.phrase = v.trim())))

    let qInput = null
    new Setting(contentEl)
      .setName('我的疑问')
      .setDesc('写清卡在哪里：为什么加 s、为什么用 to、能不能换别的介词')
      .addTextArea((t) => {
        qInput = t.inputEl
        t.inputEl.rows = 2
        t.setValue(state.question)
          .setPlaceholder('例如：为什么 limit 要加 s？为什么是 limits to，不是 limits of？')
          .onChange((v) => (state.question = v.trim()))
      })

    let aInput = null
    new Setting(contentEl).setName('解释').addTextArea((t) => {
      aInput = t.inputEl
      t.inputEl.rows = 12
      t.setValue(state.answer)
        .setPlaceholder('点下方「AI 生成解释」，或自己写')
        .onChange((v) => (state.answer = v.trim()))
    })

    const status = contentEl.createEl('div', { cls: 'elc-import-status', text: '' })
    const actions = contentEl.createEl('div', { cls: 'elc-modal-row' })

    const ai = actions.createEl('button', {
      cls: 'elc-btn' + (this.plugin.settings.aiKey ? '' : ' is-hidden'),
      text: state.answer ? '重新生成解释' : 'AI 生成解释',
    })
    ai.onclick = async () => {
      if (!state.phrase) return new Notice('先填词组')
      dis(ai, true)
      txt(ai, '生成中…')
      txt(status, '正在按你的疑问解释…')
      try {
        const out = await this.plugin.aiExplainCard(state.phrase, state.question, state.context)
        if (!out) throw new Error('模型返回空内容')
        state.answer = out
        if (aInput) aInput.value = out
        txt(status, '已生成，可直接修改后保存')
      } catch (e) {
        txt(status, `生成失败：${e.message || e}`)
      } finally {
        dis(ai, false)
        txt(ai, '重新生成解释')
      }
    }

    if (!this.plugin.settings.aiKey) {
      status.setText('没配 AI Key，可手写解释；配好后同一张卡片可以再让 AI 补充。')
    }

    if (edit) {
      const del = actions.createEl('button', { cls: 'elc-btn', text: '删除' })
      del.onclick = async () => {
        if (!window.confirm('删除这张知识卡片？')) return
        await this.plugin.deleteCard(this.article, edit.id)
        new Notice('已删除卡片')
        this.close()
        if (this.onSaved) await this.onSaved()
      }
    }

    const cancel = actions.createEl('button', { cls: 'elc-btn', text: '取消' })
    cancel.onclick = () => this.close()
    const save = actions.createEl('button', { cls: 'elc-btn is-on', text: '保存' })
    save.onclick = async () => {
      if (!state.phrase) return new Notice('先填词组')
      dis(save, true)
      txt(save, '保存中…')
      try {
        if (edit) {
          await this.plugin.updateCard(this.article, { ...edit, ...state })
          new Notice('卡片已更新')
        } else {
          await this.plugin.appendCard(this.article, state)
          new Notice('已加入知识卡片')
        }
        this.close()
        if (this.onSaved) await this.onSaved()
      } catch (e) {
        txt(status, `保存失败：${e.message || e}`)
        dis(save, false)
        txt(save, '保存')
      }
    }

    setTimeout(() => (qInput || {}).focus?.(), 50)
  }

  onClose() {
    this.contentEl.empty()
  }
}


class KnowledgeCardViewer extends Modal {
  constructor(app, plugin, rows, index, onChanged = null) {
    super(app)
    this.plugin = plugin
    this.rows = rows || []
    this.index = Math.max(0, Math.min(Number(index) || 0, this.rows.length - 1))
    this.onChanged = onChanged
    this.timer = null
    this.playing = false
    this.body = null
    this.foot = null
  }

  onOpen() {
    this.modalEl.addClass('elc-kc-view-modal')
    this.contentEl.addClass('elc-kc-view')
    this.titleEl.setText('知识卡片')
    this.render()
    this.registerDomEvent(document, 'keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        this.step(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        this.step(1)
      } else if (e.key === ' ') {
        e.preventDefault()
        this.togglePlay()
      }
    })
  }

  onClose() {
    this.stop()
    this.contentEl.empty()
  }

  current() {
    return this.rows[this.index] || null
  }

  render() {
    const el = this.contentEl
    el.empty()
    if (!this.rows.length) {
      el.createEl('div', { cls: 'elc-empty', text: '还没有知识卡片' })
      return
    }
    const r = this.current()

    const head = el.createEl('div', { cls: 'elc-kcview-head' })
    head.createEl('div', { cls: 'elc-kcview-phrase', text: r.c.phrase })
    head.createEl('div', {
      cls: 'elc-kcview-src',
      text: `${r.it.seq ? r.it.seq + ' · ' : ''}${r.it.title}${r.c.created ? ' · ' + String(r.c.created).slice(0, 10) : ''}`,
    })

    const stage = el.createEl('div', { cls: 'elc-kcview-stage' })
    const prev = stage.createEl('button', { cls: 'elc-kcview-arrow', text: '‹' })
    prev.title = '上一张（←）'
    prev.onclick = () => this.step(-1)
    const body = stage.createEl('div', { cls: 'elc-kcview-body' })
    const next = stage.createEl('button', { cls: 'elc-kcview-arrow', text: '›' })
    next.title = '下一张（→）'
    next.onclick = () => this.step(1)
    if (this.index === 0) prev.addClass('is-off')
    if (this.index >= this.rows.length - 1) next.addClass('is-off')
    this.body = body

    if (r.c.question) {
      const q = body.createEl('div', { cls: 'elc-kcview-q' })
      q.createEl('span', { cls: 'elc-kcview-label', text: '我的疑问' })
      q.createEl('div', { cls: 'elc-kcview-qtext', text: r.c.question })
    }
    if (r.c.context) body.createEl('div', { cls: 'elc-kcview-context', text: r.c.context.slice(0, 200) })

    const ans = body.createEl('div', { cls: 'elc-kcview-answer' })
    if (r.c.answer) {
      MarkdownRenderer.render(this.app, String(r.c.answer), ans, r.it.path || '', this).catch(() => {
        ans.setText(String(r.c.answer))
      })
    } else {
      ans.createEl('div', { cls: 'elc-kcview-empty', text: '这张卡片还没有解释，点「编辑」补充。' })
    }

    const foot = el.createEl('div', { cls: 'elc-kcview-foot' })
    this.foot = foot
    foot.createEl('span', { cls: 'elc-kcview-count', text: `${this.index + 1} / ${this.rows.length}` })
    const play = foot.createEl('button', {
      cls: 'elc-btn elc-kcview-play' + (this.playing ? ' is-on' : ''),
      text: this.playing ? '⏸ 暂停' : '▶ 自动播放',
    })
    play.onclick = () => this.togglePlay()
    const secWrap = foot.createEl('label', { cls: 'elc-kcview-sec' })
    secWrap.createEl('span', { text: '每' })
    const sec = secWrap.createEl('input', { cls: 'elc-kcview-secinput' })
    sec.type = 'number'
    sec.min = '3'
    sec.max = '600'
    sec.value = String(this.plugin.settings.cardAutoSec || 15)
    secWrap.createEl('span', { text: '秒' })
    sec.onchange = async () => {
      const v = Math.max(3, Math.min(600, Number(sec.value) || 15))
      sec.value = String(v)
      this.plugin.settings.cardAutoSec = v
      await this.plugin.saveSettings()
      if (this.playing) {
        this.stop()
        this.start()
      }
    }
    const edit = foot.createEl('button', { cls: 'elc-btn', text: '编辑' })
    edit.onclick = () => this.editCurrent()
    const close = foot.createEl('button', { cls: 'elc-btn', text: '关闭' })
    close.onclick = () => this.close()

    if (this.playing) this.start()
  }

  editCurrent() {
    const r = this.current()
    if (!r) return
    this.stop()
    new KnowledgeCardModal(this.app, this.plugin, r.it, r.c.phrase, r.c.context || '', async () => {
      await this.reload()
      if (this.onChanged) await this.onChanged()
    }, r.c).open()
  }

  async reload() {
    const lib = await this.plugin.loadLibrary(true)
    const rows = []
    for (const it of [...lib.reading, ...lib.listening]) {
      for (const c of it.cards || []) rows.push({ it, c })
    }
    rows.sort((a, b) => String(b.c.created || '').localeCompare(String(a.c.created || '')))
    const cur = this.current()
    this.rows = rows
    if (cur) {
      const i = rows.findIndex((x) => x.c.id === cur.c.id)
      this.index = i >= 0 ? i : Math.min(this.index, rows.length - 1)
    }
    this.render()
  }

  step(d) {
    const next = this.index + d
    if (next < 0 || next >= this.rows.length) return
    this.index = next
    this.render()
  }

  start() {
    this.stop()
    this.playing = true
    const ms = Math.max(3, Number(this.plugin.settings.cardAutoSec) || 15) * 1000
    this.timer = window.setInterval(() => {
      if (this.index >= this.rows.length - 1) {
        this.stop()
        new Notice('已到最后一张')
        this.render()
        return
      }
      this.index += 1
      this.render()
    }, ms)
  }

  stop() {
    this.playing = false
    if (this.timer) window.clearInterval(this.timer)
    this.timer = null
  }

  togglePlay() {
    if (this.playing) {
      this.stop()
      this.render()
    } else if (this.rows.length > 1) {
      this.start()
      this.render()
    }
  }
}


class PromptCatalogModal extends Modal {
  onOpen() {
    this.modalEl.addClass('elc-prompt-modal')
    const el = this.contentEl
    el.addClass('elc-prompts')
    this.titleEl.setText('AI 提示词')
    el.createEl('div', {
      cls: 'elc-prompts-hint',
      text: '下面是插件当前实际发送给模型的内容；第二块是填入真实变量后的样子，正式调用时替换成你的文章、词条或疑问。',
    })
    for (const def of PROMPT_CATALOG) {
      const p = buildPrompt(def.id, def.sample || {})
      const card = el.createEl('div', { cls: 'elc-prompt-card' })
      const head = card.createEl('div', { cls: 'elc-prompt-head' })
      head.createEl('div', { cls: 'elc-prompt-title', text: def.title })
      const meta = head.createEl('div', { cls: 'elc-prompt-meta' })
      meta.createEl('span', { text: def.where })
      meta.createEl('span', { text: `温度 ${p.temperature}` })
      meta.createEl('span', { text: p.cfg === 'script' ? '模型：朗读稿配置' : '模型：主 AI 配置' })
      const copy = head.createEl('button', { cls: 'elc-btn elc-prompt-copy', text: '复制' })
      copy.onclick = async () => {
        const text = `【${def.title}】\n用于：${def.where}\n温度：${p.temperature}\n模型：${p.cfg === 'script' ? '朗读稿配置（留空则用主配置）' : '主 AI 配置'}\n\n[System]\n${p.system}\n\n[User 示例]\n${p.user}`
        try {
          await navigator.clipboard.writeText(text)
          copy.setText('已复制')
          setTimeout(() => copy.setText('复制'), 1200)
        } catch (e) {
          new Notice('复制失败，可手动选中文本')
        }
      }
      card.createEl('div', { cls: 'elc-prompt-label', text: 'System' })
      card.createEl('pre', { cls: 'elc-prompt-pre', text: p.system })
      card.createEl('div', { cls: 'elc-prompt-label', text: 'User（示例变量）' })
      card.createEl('pre', { cls: 'elc-prompt-pre', text: p.user })
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}

class ImportModal extends Modal {
  constructor(app, plugin, kind = 'reading', onDone = null) {
    super(app)
    this.plugin = plugin
    this.kind = kind
    this.onDone = onDone
  }

  onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-import')
    try {
    contentEl.createEl('div', { cls: 'elc-modal-word', text: '导入新材料' })

    const state = { type: this.kind, seq: '', title: '', source: '学习资料', audio: '', body: '', ai: !!this.plugin.settings.aiKey }

    let audioRow = null
    let tools = null
    const syncType = () => {
      const listening = state.type === 'listening'
      if (audioRow) audioRow.settingEl.style.display = listening ? '' : 'none'
      if (tools) tools.style.display = listening ? '' : 'none'
      txt(hint, listening ? '纯文本可直接导入；有音频文件可填路径。' : '按空行分段，粘贴原文即可。')
    }

    new Setting(contentEl)
      .setName('类型')
      .addDropdown((d) =>
        d
          .addOption('reading', '阅读')
          .addOption('listening', '听力')
          .setValue(state.type)
          .onChange((v) => {
            state.type = v
            if (!v || v === 'reading') state.audio = ''
            syncType()
          }),
      )

    new Setting(contentEl)
      .setName('编号')
      .setDesc('列表按它排序，例如 4-2-2 或 01；留空则排到最后')
      .addText((t) => t.setPlaceholder('4-2-2').onChange((v) => (state.seq = v.trim())))

    let titleInput = null
    const titleRow = new Setting(contentEl)
      .setName('标题')
      .setDesc('留空则用 AI 按正文生成；没配模型就取首句')
      .addText((t) => {
        titleInput = t.inputEl
        t.setPlaceholder('例如 The Lost City of Atlantis').onChange((v) => (state.title = v.trim()))
      })
    titleRow.addButton((b) => {
      b.setButtonText('AI 生成').onClick(async () => {
        const body = state.body.trim()
        if (!body) return new Notice('先粘贴正文')
        b.setDisabled(true)
        b.setButtonText('生成中…')
        try {
          let t = ''
          try {
            t = await this.plugin.aiTitle(body)
          } catch (e) {
            t = ''
          }
          if (!t) t = guessTitle(body)
          state.title = t
          if (titleInput) titleInput.value = t
        } finally {
          b.setDisabled(false)
          b.setButtonText('AI 生成')
        }
      })
    })

    new Setting(contentEl)
      .setName('来源')
      .addText((t) => t.setPlaceholder('学习资料').setValue('学习资料').onChange((v) => (state.source = v.trim() || '学习资料')))

    let audioInput = null
    const pickInput = document.createElement('input')
    pickInput.type = 'file'
    pickInput.accept = 'audio/*,.mp3,.m4a,.wav,.ogg,.aac'
    pickInput.style.display = 'none'
    pickInput.onchange = async () => {
      const file = pickInput.files && pickInput.files[0]
      if (!file) return
      const hintEl = contentEl.querySelector('.elc-import-hint')
      try {
        new Notice(`正在复制 ${file.name} …`)
        const rel = await this.plugin.saveAudioFile(file)
        state.audio = rel
        state.duration = await readAudioDuration(file)
        if (audioInput) audioInput.value = rel
        if (hintEl) hintEl.setText(`已选中：${rel}${state.duration ? ` · ${Math.floor(state.duration / 60)}:${String(state.duration % 60).padStart(2, '0')}` : ''}`)
        new Notice('音频已放入 listening/audio')
      } catch (e) {
        new Notice(`复制音频失败：${e.message || e}`)
      } finally {
        pickInput.value = ''
      }
    }
    contentEl.appendChild(pickInput)

    audioRow = new Setting(contentEl)
      .setName('音频')
      .setDesc('点「选择文件」从电脑挑，或手填相对路径')
      .addText((t) => {
        audioInput = t.inputEl
        t.setPlaceholder('audio/xxx.mp3').onChange((v) => (state.audio = v.trim()))
      })
    audioRow.addButton((b) => {
      b.setButtonText('选择文件').onClick(() => pickInput.click())
    })

    const hint = contentEl.createEl('div', { cls: 'elc-import-hint', text: '' })

    let ta = null
    tools = contentEl.createEl('div', { cls: 'elc-import-tools' })
    const fmtBtn = tools.createEl('button', { cls: 'elc-btn', text: '格式化原文' })
    fmtBtn.title = '去掉题号、Qxx 标记、时间戳，每个条目单独成段'
    fmtBtn.onclick = () => {
      const before = ta.value.trim()
      if (!before) return new Notice('先粘贴听力原文')
      const after = formatListeningText(before)
      ta.value = after
      state.body = after
      new Notice(`已格式化：${after.split('\n\n').length} 段`)
    }

    ta = contentEl.createEl('textarea', { cls: 'elc-import-body' })
    ta.placeholder = '粘贴原文，段落之间空一行…'
    ta.oninput = () => (state.body = ta.value)

    syncType()

    const aiRow = new Setting(contentEl)
      .setName('AI 生成译文')
      .setDesc(this.plugin.settings.aiKey ? '用设置里配置的模型逐段写译文' : '未配置模型：先在设置里填 API Key / 模型，或先只导入原文')
      .addToggle((t) =>
        t.setValue(state.ai).setDisabled(!this.plugin.settings.aiKey).onChange((v) => (state.ai = v)),
      )
    aiRow.settingEl.toggleClass('is-disabled', !this.plugin.settings.aiKey)

    const status = contentEl.createEl('div', { cls: 'elc-import-status', text: '' })
    const actions = contentEl.createEl('div', { cls: 'elc-modal-row' })
    const cancel = actions.createEl('button', { cls: 'elc-btn', text: '取消' })
    cancel.onclick = () => this.close()
    const go = actions.createEl('button', { cls: 'elc-btn is-on', text: '导入' })

    go.onclick = async () => {
      const body = state.body.trim()
      if (!body) return new Notice('先粘贴正文')
      if (state.ai && !this.plugin.settings.aiKey) return new Notice('还没配置模型，把 AI 开关关掉再导入')
      dis(go, true)
      txt(go, state.ai ? '生成中…' : '写入中…')
      try {
        if (!state.title) {
          txt(status, '生成标题…')
          try {
            state.title = await this.plugin.aiTitle(body)
          } catch (e) {
            state.title = ''
          }
          if (!state.title) state.title = guessTitle(body)
          if (titleInput) titleInput.value = state.title
        }
        const paragraphs = splitParagraphs(body)
        const material = {
          id: `custom-${Date.now()}`,
          seq: state.seq,
          title: state.title,
          createdAt: new Date().toISOString(),
          duration: state.duration || 0,
          source: state.source || '学习资料',
          created: Date.now(),
          paragraphs,
          translations: [],
          sentenceTranslations: [],
          vocab: [],
          quiz: [],
          alignment: {},
        }
        if (state.ai) {
          this.plugin.currentImportTitle = state.title
          await this.plugin.aiRunPipeline(material, {
            withVocab: false,
            onProgress: (msg) => txt(status, msg),
          })
        }

        if (state.type === 'listening' && state.audio) {
          try {
            const renamed = await this.plugin.renameAudio(state.audio, state.title)
            if (renamed !== state.audio) {
              state.audio = renamed
              if (audioInput) audioInput.value = renamed
              contentEl.querySelector('.elc-import-hint')?.setText(`音频已按标题重命名：${renamed}`)
            }
          } catch (e) {
            console.warn('[elc] 重命名音频失败', e)
          }
        }
        const path = await this.plugin.writeMaterial(material, state.type, state.audio)
        new Notice(`已导入：${path}`)
        this.close()
        await this.plugin.loadLibrary(true)
        if (this.onDone) this.onDone(path)
      } catch (e) {
        console.error('[elc] import failed', e)
        txt(status, `失败：${e.message || e}`)
        this.plugin.logError(e)
        new Notice(`导入失败：${e.message || e}`)
        dis(go, false)
        txt(go, '导入')
      }
    }
    } catch (e) {
      this.plugin.logError(e)
      new Notice(`导入面板出错：${e.message || e}`)
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}

class AlignModal extends Modal {
  constructor(app, plugin, material, onDone = null) {
    super(app)
    this.plugin = plugin
    this.material = material
    this.onDone = onDone
  }

  onOpen() {
    const { contentEl } = this
    contentEl.addClass('elc-align')
    contentEl.createEl('div', { cls: 'elc-modal-word', text: '自动对齐（whisper）' })
    contentEl.createEl('div', {
      cls: 'elc-import-hint',
      text: '首次运行要下载 whisper 依赖与模型（base.en ≈150MB），可能几分钟；同一音频再次对齐会命中缓存。',
    })
    this.logEl = contentEl.createEl('pre', { cls: 'elc-align-log' })
    this.status = contentEl.createEl('div', { cls: 'elc-import-status', text: '准备中…' })
    const row = contentEl.createEl('div', { cls: 'elc-modal-row' })
    this.btn = row.createEl('button', { cls: 'elc-btn is-danger', text: '停止' })
    this.btn.onclick = () => {
      if (this.running) this.stop()
      else this.close()
    }
    this.start()
  }

  log(line) {
    this.logEl.textContent += `${line}\n`
    this.logEl.scrollTop = this.logEl.scrollHeight
  }

  async start() {
    this.running = true
    txt(this.status, '运行中…')
    try {
      const r = await this.plugin.runAlignment(this.material, {
        onLog: (l) => this.log(l),
        onChild: (c) => (this.child = c),
      })
      txt(this.status, `完成：${r.aligned}/${r.total} 句已对齐`)
      this.log(`done: ${r.aligned}/${r.total}`)
      this.running = false
      txt(this.btn, '关闭')
      this.btn.removeClass('is-danger')
      if (this.onDone) await this.onDone()
    } catch (e) {
      this.running = false
      txt(this.status, `失败：${e.message}`)
      this.log(`! ${e.message}`)
      txt(this.btn, '关闭')
      this.btn.removeClass('is-danger')
      new Notice(`对齐失败：${e.message}`)
      this.plugin.logError(e)
    }
  }

  stop() {
    try {
      if (this.child) this.child.kill('SIGTERM')
    } catch (e) {}
    txt(this.status, '已停止')
    this.running = false
  }

  onClose() {
    if (this.running) this.stop()
    this.contentEl.empty()
  }
}

const guessTitle = (text) => {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return '未命名材料'
  const first = flat.split(/(?<=[.!?。！？])\s*/)[0] || flat
  const cut = first.length > 34 ? first.slice(0, 34).trim() : first
  return cut.replace(/[，,、;；:：]+$/, '') || '未命名材料'
}

const readAudioDuration = (file) =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const a = new Audio()
    a.preload = 'metadata'
    const done = (v) => {
      URL.revokeObjectURL(url)
      resolve(v)
    }
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? Math.round(a.duration) : 0)
    a.onerror = () => done(0)
    a.src = url
  })

function formatListeningText(raw) {
  let s = String(raw || '').replace(/\r\n?/g, '\n')
  s = s.replace(/^[ \t]*-{3,}[ \t]*$/gm, '')

  // 每一条独立成块：编号单独一行，或「编号 + 正文」同一行
  s = s.replace(/^[ \t]*(\d{1,3})[.、)．][ \t]*$/gm, '\n')
  s = s.replace(/^[ \t]*(\d{1,3})[.、)．][ \t]+/gm, '\n')
  // 行首时间戳：[00:12] / 00:12
  s = s.replace(/^[ \t]*\[?\d{1,2}:\d{2}(?::\d{2})?\]?[ \t]*/gm, '\n')

  // 题干标记：Q11 / Q19、Q20 / Q19,Q20 / (Q20)，只吃行内空格，不跨行
  s = s.replace(/[（(]?[ \t]*Q[ \t]*\d{1,3}[ \t]*[)）]?(?:[ \t]*[、,，/][ \t]*Q[ \t]*\d{1,3}[ \t]*[)）]?)*/g, ' ')

  // PDF 断词：self -esteem / full -time
  s = s.replace(/([A-Za-z])[ \t]+-[ \t]*([A-Za-z])/g, '$1-$2')

  const blocks = s
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+([,.!?;:，。！？；：”’])/g, '$1')
        .trim(),
    )
    .filter(Boolean)
  return blocks.join('\n\n')
}

function splitParagraphs(body) {
  const cleaned = String(body)
    .replace(/^#\s+.*$/m, '')
    .replace(/^##\s*¶\d+\s*/gm, '')
    .replace(/^>\s*译：.*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  const chunks = cleaned
    .split(/\n{2,}/)
    .map((s) => s.replace(/\s+\n/g, '\n').trim())
    .filter(Boolean)
  // 整段粘成一块时，按句号切；
  const out = []
  for (const c of chunks) {
    if (c.length > 1200) {
      const parts = c.match(/[^.!?]+[.!?]+["'”)]?\s*/g) || [c]
      let buf = ''
      for (const s of parts) {
        if ((buf + s).length > 500) {
          if (buf) out.push(buf.trim())
          buf = s
        } else buf += s
      }
      if (buf.trim()) out.push(buf.trim())
    } else out.push(c)
  }
  return out.map((text, i) => ({ id: i + 1, label: `第 ${i + 1} 段`, theme: '', text }))
}

export default class ElcPlugin extends Plugin {
  async onload() {
    try {
      const fs = require('fs')
      const base = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
      const dir = `${base}/_elc`
      if (fs.existsSync(dir)) fs.writeFileSync(`${dir}/loaded.txt`, `${new Date().toISOString()} ${this.manifest.version}`)
    } catch (e) {}
    await this.loadSettings()

    this.audio = null
    this.audioSrc = null
    this.rate = 1
    this.library = { reading: [], listening: [], loadedAt: 0 }
    this.favorites = []
    this.progress = null

    this.registerView(VIEW_TYPE, (leaf) => new ElcView(leaf, this))

    this.addRibbonIcon('book-open', '英语学习中心', () => this.activateView())
    this.addCommand({ id: 'open-center', name: '打开英语学习中心', callback: () => this.activateView() })
    this.addCommand({
      id: 'import-material',
      name: '导入阅读 / 听力材料',
      callback: () => new ImportModal(this.app, this, 'reading', () => this.activateView()).open(),
    })
    this.addCommand({
      id: 'refresh-library',
      name: '重新读取 Markdown 材料',
      callback: async () => {
        await this.loadLibrary(true)
        new Notice('已重新读取')
      },
    })

    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file.path.startsWith(this.base('reading')) || file.path.startsWith(this.base('listening')) || file.basename === '生词本') {
          this.library.loadedAt = 0
        }
      }),
    )

    // 词条进度被外部（坚果云同步）改写时，丢掉内存副本并刷新界面
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file.path !== this.entryProgressPath()) return
        if (Date.now() - (this._entrySavedAt || 0) < 1500) return
        clearTimeout(this._entryReloadTimer)
        this._entryReloadTimer = setTimeout(() => {
          this.reloadEntryProgress({ silent: true })
        }, 500)
      }),
    )

    this.addSettingTab(new ElcSettingTab(this.app, this))
  }

  onunload() {}

  base(sub) {
    const root = (this.settings.dataRoot || '').trim().replace(/^\/+|\/+$/g, '')
    return root ? `${root}/${sub}` : sub
  }



  async activateView() {
    const { workspace } = this.app
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0]
    if (!leaf) {
      leaf = workspace.getLeaf('tab')
      await leaf.setViewState({ type: VIEW_TYPE, active: true })
    }
    workspace.revealLeaf(leaf)
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData())
  }

  async saveSettings() {
    await this.saveData(this.settings)
  }

  /* ---------------- 学习进度 / 复习 ---------------- */

  progressPath() {
    return `${this.base('_elc')}/progress.json`
  }

  reviewLogPath() {
    return `${this.base('_elc')}/review-log.jsonl`
  }

  // 写前统一从磁盘读一遍：多端同步能不能兜住覆盖，全靠这里「先读后写」
  async readJsonFile(path) {
    try {
      if (!(await this.app.vault.adapter.exists(path))) return null
      const j = JSON.parse(await this.app.vault.adapter.read(path))
      return j && typeof j === 'object' ? j : null
    } catch (e) {
      console.warn('[elc] 读取失败', path, e)
      return null
    }
  }

  async loadProgress(force = false) {
    if (!force && this.progress) return this.progress
    let data = { version: 1, items: {} }
    try {
      const p = this.progressPath()
      if (await this.app.vault.adapter.exists(p)) {
        const j = JSON.parse(await this.app.vault.adapter.read(p))
        if (j && j.items) data = j
      }
    } catch (e) {
      console.warn('[elc] 进度文件读取失败', e)
    }
    this.progress = data
    return data
  }

  async saveProgress() {
    await this.ensureDir(this.base('_elc'))
    const mine = this.progress || { version: 1, items: {} }
    const { data, merged } = mergeMapData(mine, await this.readJsonFile(this.progressPath()), {
      field: 'lastAt',
    })
    this.progress = data
    await this.app.vault.adapter.write(this.progressPath(), JSON.stringify(data, null, 1))
    if (merged) console.log(`[elc] 篇级进度已按 key 合并 ${merged} 条`)
  }

  progressKey(item) {
    return String(item.seq || item.path || item.id || item.title || '')
  }

  async progressOf(item) {
    const data = await this.loadProgress()
    const key = this.progressKey(item)
    return { key, status: 'new', level: 0, ...(data.items[key] || {}) }
  }

  /* ---------------- 词条进度（复习的真正单元） ---------------- */

  entryProgressPath() {
    return `${this.base('_elc')}/entry-progress.json`
  }

  entryKey(item, word) {
    return `${this.progressKey(item)}::${String(word || '').trim().toLowerCase()}`
  }

  async loadEntryProgress(force = false) {
    if (!force && this.entryProgress) return this.entryProgress
    let data = { version: 1, items: {} }
    try {
      const p = this.entryProgressPath()
      if (await this.app.vault.adapter.exists(p)) {
        const j = JSON.parse(await this.app.vault.adapter.read(p))
        if (j && j.items) data = j
      }
    } catch (e) {
      console.warn('[elc] 词条进度读取失败', e)
    }
    // 强制重读时跟内存里的合并，别把本轮刚判完还没落盘的那几条冲掉
    if (force && this.entryProgress) data = mergeProgressData(this.entryProgress, data).data
    this.entryProgress = data
    return data
  }

  // 写盘前先读磁盘上的最新版：按 seq::word 取并集，同 key 保留 lastAt 更新的那条。
  // 这样两台设备各自离线做题、坚果云后到的那份也不会把另一台判过的记录抹掉。
  async mergeEntryProgress(mine) {
    return mergeProgressData(mine, await this.readJsonFile(this.entryProgressPath()))
  }

  async saveEntryProgress() {
    await this.ensureDir(this.base('_elc'))
    const { data, merged } = await this.mergeEntryProgress(this.entryProgress)
    this.entryProgress = data
    this._entrySavedAt = Date.now() // 自己写的，modify 事件别当成外部同步
    await this.app.vault.adapter.write(this.entryProgressPath(), JSON.stringify(data, null, 1))
    this._entryDiskAt = this._entrySavedAt
    this._entryStatsAt = 0
    if (merged) console.log(`[elc] 词条进度已按 key 合并 ${merged} 条`)
    return merged
  }

  // 磁盘上词条进度的修改时间（给界面上「进度更新于…」用）
  async entryDiskTime() {
    try {
      const st = await this.app.vault.adapter.stat(this.entryProgressPath())
      return (st && st.mtime) || this._entryDiskAt || 0
    } catch (e) {
      return this._entryDiskAt || 0
    }
  }

  // 重新读盘并刷新界面：同步下来 / 手动点「重新载入」都走这里
  async reloadEntryProgress(opts = {}) {
    await this.loadEntryProgress(true)
    this._entryStatsAt = 0
    this._entryDiskAt = await this.entryDiskTime()
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view
    if (view && typeof view.render === 'function') {
      if (typeof view.keepScroll === 'function') view.keepScroll()
      view.render()
    }
    if (opts.notice) new Notice('已重新载入词条进度')
  }

  // ===== AI 词包：把词条释义统一成词典式短义 + 三个同域干扰项 =====
  entryPackPath() {
    return `${this.base('_elc')}/entry-pack.json`
  }

  async loadEntryPack(force = false) {
    if (!force && this.entryPack) return this.entryPack
    let data = { version: 1, items: {} }
    try {
      const p = this.entryPackPath()
      if (await this.app.vault.adapter.exists(p)) {
        const j = JSON.parse(await this.app.vault.adapter.read(p))
        if (j && j.items) data = j
      }
    } catch (e) {
      console.warn('[elc] 词包读取失败', e)
    }
    if (force && this.entryPack) data = mergeMapData(this.entryPack, data).data
    this.entryPack = data
    return data
  }

  // 写前先读盘合并：另一台刚出的短义/干扰项不会被这一台的旧缓存盖掉
  async saveEntryPack(opts = {}) {
    await this.ensureDir(this.base('_elc'))
    const { data, merged } = mergeMapData(
      this.entryPack || { version: 1, items: {} },
      await this.readJsonFile(this.entryPackPath()),
      { drop: opts.drop },
    )
    this.entryPack = data
    await this.app.vault.adapter.write(this.entryPackPath(), JSON.stringify(data, null, 1))
    if (merged) console.log(`[elc] 词包已按 key 合并 ${merged} 条`)
    return merged
  }

  // 释义/词性变了就重算这个词条；PACK_VERSION 变更会整体重算（提示词规则升级时用）
  packSig(vocab) {
    return [
      'v4',
      vocab?.meaning,
      vocab?.core,
      vocab?.pos,
      vocab?.category,
    ]
      .map((x) => String(x || '').trim())
      .join('¦')
  }

  entryExplainPath() {
    return `${this.base('_elc')}/entry-explain.json`
  }

  async loadEntryExplain(force = false) {
    if (!force && this.entryExplain) return this.entryExplain
    let data = { version: 1, items: {} }
    try {
      const p = this.entryExplainPath()
      if (await this.app.vault.adapter.exists(p)) {
        const j = JSON.parse(await this.app.vault.adapter.read(p))
        if (j && j.items) data = j
      }
    } catch (e) {
      console.warn('[elc] 解析缓存读取失败', e)
    }
    if (force && this.entryExplain) data = mergeMapData(this.entryExplain, data).data
    this.entryExplain = data
    return data
  }

  // 同上：解析缓存也写前合并，另一台刚解析过的条目不会丢
  async saveEntryExplain() {
    await this.ensureDir(this.base('_elc'))
    const { data, merged } = mergeMapData(
      this.entryExplain || { version: 1, items: {} },
      await this.readJsonFile(this.entryExplainPath()),
    )
    this.entryExplain = data
    await this.app.vault.adapter.write(this.entryExplainPath(), JSON.stringify(data, null, 1))
    if (merged) console.log(`[elc] 解析缓存已按 key 合并 ${merged} 条`)
    return merged
  }

  // 只由用户在答题后点「AI 解析」触发；同词同四个选项复用缓存
  async explainEntry(q, picked = '') {
    const data = await this.loadEntryExplain(true)
    const sig = [q.word, q.answer, [...(q.options || [])].sort().join('/')].join('|')
    const hit = data.items[q.key]
    if (hit && hit.sig === sig && hit.text) return hit.text
    const { system, user, temperature } = buildPrompt('entryExplain', {
      word: q.word,
      pos: q.pos || '',
      gloss: q.answer,
      context: q.quote || (q.ctx && q.ctx[0] && q.ctx[0].en) || q.prompt || '',
      options: q.options || [],
      answer: q.answer,
      picked,
    })
    const raw = await this.aiChatRetry(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      { label: 'AI 解析', tries: 3, delay: 4000 },
    )
    const text = String(raw || '').trim()
    if (!text) throw new Error('模型没返回内容')
    data.items[q.key] = { sig, text, at: new Date().toISOString() }
    await this.saveEntryExplain()
    return text
  }

  // 本篇正文里实在找不到该词的原句时，借 AI 造一句（仍是人工触发，结果缓存）
  async aiEntrySentence(q) {
    const data = await this.loadEntryExplain(true)
    const key = `${q.key}#s`
    const sig = [q.word, q.answer].join('|')
    const hit = data.items[key]
    if (hit && hit.sig === sig && hit.sentence) return hit.sentence
    const { system, user, temperature } = buildPrompt('entrySentence', {
      word: q.word,
      pos: q.pos || '',
      gloss: q.answer,
      title: q.title || '',
    })
    const raw = await this.aiChatRetry(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      { label: 'AI 例句', tries: 3, delay: 4000 },
    )
    const txt = String(raw || '').trim().replace(/^```[a-z]*\n?|```$/g, '')
    const m = txt.match(/\{[\s\S]*\}/)
    let obj = null
    try {
      obj = JSON.parse(m ? m[0] : txt)
    } catch (e) {
      obj = null
    }
    const sentence = {
      en: String((obj && obj.en) || '').trim() || txt.split(/\n/)[0],
      zh: String((obj && obj.zh) || '').trim(),
    }
    if (!sentence.en) throw new Error('模型没给例句')
    data.items[key] = { sig, sentence, at: new Date().toISOString() }
    await this.saveEntryExplain()
    return sentence
  }

  // 出题拆成两步：先要「短义」，再要「干扰项」。一步一个请求，失败了只重试这一步
  // packs: 调用方传入的 Map(entryKey → {gloss, axis, d:[{zh,en,axis}]})，函数往里填
  async entryPackStream(item, rows, opts = {}) {
    const packs = opts.packs || new Map()
    const onBatch = opts.onBatch
    const onProgress = opts.onProgress
    // 一轮开始先读一遍盘：同步下来的短义/干扰项直接复用，不用重新请求
    const data = await this.loadEntryPack(true)
    const need = []
    const needD = []
    const ready = []
    for (const r of rows) {
      const sig = this.packSig(r.vocab)
      const hit = data.items[r.key]
      const glossOk = !!(hit && hit.gloss && hit.sig === sig)
      if (glossOk) {
        packs.set(r.key, hit)
        ready.push(r)
        const dSig = `${hit.gloss}¦${hit.axis || ''}`
        if (!(Array.isArray(hit.d) && hit.d.length >= 3 && hit.dSig === dSig)) needD.push({ row: r, sig })
      } else {
        need.push({ row: r, sig })
      }
    }
    // 短义已在盘的先出题，不用等网络
    if (ready.length && onBatch) onBatch(ready)

    const st = this.settings || {}
    const hasAI = !!(st.aiKey && st.aiModel)
    if (!hasAI) {
      if (!this._packNoKeyNoticed) {
        this._packNoKeyNoticed = true
        new Notice('没配主模型，词条题先用本地释义和干扰项')
      }
      if (need.length && onBatch) onBatch(need.map((x) => x.row))
      return packs
    }

    const fails = []
    let done = 0
    // 逐条串行：先要短义，再要干扰项；这条一出题就推给界面
    for (const x of need) {
      if (onProgress) onProgress(done, need.length, x.row.entry.word)
      try {
        await this.packSteps(item, x, data, packs)
      } catch (e) {
        fails.push({ word: x.row.entry.word, msg: String((e && e.message) || e) })
        console.warn('[elc] 短义失败', x.row.entry.word, e)
      }
      done += 1
      await this.saveEntryPack() // 每出一条就落盘，中途退出也不丢
      if (onBatch) onBatch([x.row])
      await new Promise((r) => setTimeout(r, 200))
    }
    // 已经有短义、只缺干扰项的：静默补，不影响当前轮出题
    for (const x of needD) {
      try {
        await this.packSteps(item, x, data, packs, { glossDone: true })
        await this.saveEntryPack()
      } catch (e) {
        console.warn('[elc] 补干扰项失败', x.row.entry.word, e)
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    if (fails.length) {
      const first = fails[0].msg.slice(0, 40)
      new Notice(`${fails.length} 条没拿到 AI 短义，先用本地释义（${first}）`)
    }
    return packs
  }

  // 用户手动「重出」：丢掉这个词的缓存，两步都重新要
  async forcePackEntry(item, row) {
    const data = await this.loadEntryPack()
    delete data.items[row.key]
    const packs = new Map()
    const x = { row, sig: this.packSig(row.vocab) }
    try {
      await this.packSteps(item, x, data, packs)
    } catch (e) {
      console.warn('[elc] 重出失败', e)
    }
    await this.saveEntryPack({ drop: [row.key] })
    return packs.get(row.key) || null
  }

  // 第一步：短义 + 语义轴（请求体很小，失败率最低）
  async entryGlossStep(item, row) {
    const { system, user, temperature } = buildPrompt('entryGloss', {
      word: row.entry.word,
      pos: row.entry.pos || row.vocab?.pos || '',
      meaning: String(row.vocab?.meaning || row.entry.core || '').trim(),
    })
    const raw = await this.aiChatRetry(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      {
        label: `短义 ${row.entry.word}`,
        tries: 3,
        delay: 3000,
        onRetry: (i, msg, wait) => {
          const s2 = this.session
          if (s2 && s2.mode === 'entry' && s2.loading) {
            s2.loadMsg = `AI 有点慢，第 ${i} 次重试（${Math.round(wait / 1000)} 秒后）…`
            this.render()
          }
        },
      },
    )
    const parsed = parseGlossText(raw)
    if (!parsed.gloss) throw new Error(`没解析出短义：${String(raw || '').slice(0, 40)}`)
    return parsed
  }

  // 第二步：只要三个干扰项；不合格就带「避开的维度/义项」再要一轮
  async entryDistractStep(item, row, rec, opts = {}) {
    let avoid = Array.isArray(opts.avoid) ? opts.avoid : []
    let best = []
    for (let round = 0; round < 2; round += 1) {
      const { system, user, temperature } = buildPrompt('entryDistract', {
        word: row.entry.word,
        pos: row.entry.pos || row.vocab?.pos || '',
        gloss: rec.gloss,
        axis: rec.axis || '',
        avoid,
      })
      const raw = await this.aiChatRetry(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature,
        { label: `干扰项 ${row.entry.word}`, tries: 2, delay: 2500 },
      )
      let parsed = null
      try {
        parsed = this.aiParse(raw)
      } catch (e) {
        parsed = null
      }
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.d)
          ? parsed.d
          : Array.isArray(parsed?.items) && parsed.items[0]
            ? parsed.items[0].d
            : []
      const clean = sanitizePack(rec.gloss, rec.axis, list)
      if (clean.d.length > best.length) best = clean.d
      if (best.length >= 3) break
      avoid = [{ usedAxis: clean.usedAxis, usedZh: clean.usedZh.slice(0, 6) }]
    }
    return best
  }

  // 两步串起来：有短义就跳过第一步；干扰项不够就补，补不到就先放着（出题时用本地池补位）
  async packSteps(item, x, data, out, opts = {}) {
    const key = x.row.key
    let rec = data.items[key]
    const glossFresh = !!(rec && rec.gloss && rec.sig === x.sig)
    if (!glossFresh) {
      const g = await this.entryGlossStep(item, x.row)
      rec = {
        sig: x.sig,
        word: x.row.entry.word,
        gloss: g.gloss,
        axis: g.axis,
        d: [],
        dSig: '',
        at: new Date().toISOString(),
      }
      data.items[key] = rec
      out.set(key, rec)
    }
    const dSig = `${rec.gloss}¦${rec.axis || ''}`
    if (Array.isArray(rec.d) && rec.d.length >= 3 && rec.dSig === dSig) return rec
    const d = await this.entryDistractStep(item, x.row, rec)
    if (d && d.length) {
      rec.d = d
      rec.dSig = dSig
      rec.at = new Date().toISOString()
      out.set(key, rec)
    }
    return rec
  }

  // 建池：本篇词条缺记录就补一条，首次到期 = 今天
  async ensureEntryPool(item) {
    const vocab = (item.vocab || []).filter((v) => v && v.word)
    if (!vocab.length) return []
    const data = await this.loadEntryProgress()
    const seq = this.progressKey(item)
    const now = new Date().toISOString()
    let changed = false
    const rows = []
    for (const v of vocab) {
      const key = this.entryKey(item, v.word)
      let rec = data.items[key]
      if (!rec) {
        rec = {
          seq,
          word: v.word,
          pos: v.pos || '',
          core: glossOf(v),
          category: v.category === 'collocation' ? 'collocation' : 'word',
          level: 0,
          dueAt: now,
          lastAt: null,
          right: 0,
          wrong: 0,
          lapses: 0,
          kinds: [],
          createdAt: now,
        }
        data.items[key] = rec
        changed = true
      } else {
        // 词条表被手改过：同步显示字段，但不碰 level/dueAt
        const core = glossOf(v)
        if (rec.seq !== seq) {
          rec.seq = seq
          changed = true
        }
        if (core && rec.core !== core) {
          rec.core = core
          changed = true
        }
        if (v.pos && rec.pos !== v.pos) {
          rec.pos = v.pos
          changed = true
        }
        const cat = v.category === 'collocation' ? 'collocation' : 'word'
        if (rec.category !== cat) {
          rec.category = cat
          changed = true
        }
      }
      rows.push({ key, entry: rec, vocab: v })
    }
    if (changed) await this.saveEntryProgress()
    return rows
  }

  // 本篇词条统计：total / due（今天及以前）/ next（最早到期）/ done（已归档条数）
  entryStatsOf(item, data) {
    const items = data?.items || {}
    const prefix = `${this.progressKey(item)}::`
    const todayEnd = startOfDay() + DAY - 1
    let total = 0
    let due = 0
    let done = 0
    let next = null
    for (const k in items) {
      if (!k.startsWith(prefix)) continue
      const r = items[k]
      total += 1
      if (Number(r.level || 0) >= REVIEW_INTERVALS.length) {
        done += 1
        continue
      }
      const t = Date.parse(r.dueAt || '')
      if (Number.isFinite(t) && t <= todayEnd) due += 1
      if (Number.isFinite(t) && (next === null || t < next)) next = t
    }
    return { total, due, done, next }
  }

  async entryStats(item, ensure = false) {
    if (ensure) await this.ensureEntryPool(item)
    const data = await this.loadEntryProgress()
    return this.entryStatsOf(item, data)
  }

  // 本轮要考的词条：本篇全部未归档词条，到期排前面；不设题量上限
  async entryRound(item, opts = {}) {
    // 开一轮之前先读一遍盘：另一台刚判过的词条，这边不会当没做过再考一遍
    if (opts.fresh) await this.loadEntryProgress(true)
    const rows = await this.ensureEntryPool(item)
    // 今天判过的默认不再出（中断后再进来＝接着练），again=true 时才整篇重练
    return pickRoundRows(rows, { again: opts.again, maxLevel: REVIEW_INTERVALS.length })
  }

  // 单条判分：对升一档、错降一档；间隔按新档位，level 6 归档
  async gradeEntry(key, ok, kind = '') {
    // 判分前先读盘：同一条词条另一台也可能刚判过，档位要基于最新的那条算
    const data = await this.loadEntryProgress(true)
    const rec = data.items[key]
    if (!rec) return null
    const prevLevel = Number(rec.level || 0)
    const level = ok ? Math.min(REVIEW_INTERVALS.length, prevLevel + 1) : Math.max(0, prevLevel - 1)
    rec.level = level
    rec.lastAt = new Date().toISOString()
    rec.dueAt =
      level >= REVIEW_INTERVALS.length
        ? null
        : new Date(Date.now() + (REVIEW_INTERVALS[Math.min(level, REVIEW_INTERVALS.length - 1)] || 1) * DAY).toISOString()
    if (ok) rec.right = Number(rec.right || 0) + 1
    else {
      rec.wrong = Number(rec.wrong || 0) + 1
      rec.lapses = Number(rec.lapses || 0) + 1
      const kinds = Array.isArray(rec.kinds) ? rec.kinds : []
      if (kind && !kinds.includes(kind)) rec.kinds = [...kinds, kind].slice(-5)
    }
    await this.saveEntryProgress()
    await this.appendReviewLog({
      at: new Date().toISOString(),
      kind: 'entry',
      seq: rec.seq,
      word: rec.word,
      ok: Boolean(ok),
      level,
      kindName: ok ? '' : kind,
    })
    return { word: rec.word, level, prevLevel, dueAt: rec.dueAt, archived: level >= REVIEW_INTERVALS.length }
  }

  // 一篇词条跑完，写一行到当天复习记录
  async appendEntryRound({ item, total, correct, down = [], up = [] }) {
    try {
      const now = new Date()
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      const day = `${ym}-${String(now.getDate()).padStart(2, '0')}`
      const dir = `${this.base('复习')}/${ym}`
      const file = `${dir}/${day}.md`
      await this.ensureDir(dir)
      let text = ''
      if (await this.app.vault.adapter.exists(file)) text = await this.app.vault.adapter.read(file)
      if (!text.trim()) text = `# ${day} 复习记录\n\n> 由插件自动追加，一天一篇。\n`
      const head = `## ${item.seq ? `${item.seq} · ` : ''}${item.title}`
      const line = `- ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} · 词条 ${total} 条 · 对 ${correct} · 降档 ${down.length}`
      const downLine = down.length ? [`- 降档词条：${down.join('、')}`] : []
      const upLine = up.length ? [`- 升级词条：${up.join('、')}`] : []
      text = `${text.replace(/\s*$/, '')}\n\n${head}\n\n${[line, ...downLine, ...upLine].join('\n')}\n`
      await this.app.vault.adapter.write(file, text)
    } catch (e) {
      console.warn('[elc] 词条复习记录写入失败', e)
    }
  }

  // new | due | overdue | later | archived
  reviewState(rec) {
    if (!rec || !rec.status || rec.status === 'new') return 'new'
    if (rec.status === 'archived') return 'archived'
    if (!rec.dueAt) return 'later'
    const diff = dayDiff(Date.now(), rec.dueAt)
    if (diff > 0) return 'overdue'
    if (diff === 0) return 'due'
    return 'later'
  }

  async updateProgress(item, patch) {
    // 先读盘再改：篇级进度也是一次 read-modify-write，不能拿内存里的旧版去覆盖
    const data = await this.loadProgress(true)
    const key = this.progressKey(item)
    const prev = data.items[key] || {}
    data.items[key] = {
      ...prev,
      ...patch,
      key,
      path: item.path,
      title: item.title,
      type: item.type || 'reading',
      updatedAt: new Date().toISOString(),
    }
    await this.saveProgress()
    return data.items[key]
  }

  async setLearned(item, on = true) {
    const rec = await this.progressOf(item)
    if (!on) {
      return this.updateProgress(item, { status: 'new', level: 0, dueAt: null, learnedAt: null, lastAt: null })
    }
    const level = rec.status === 'new' ? 0 : Number(rec.level || 0)
    const next = await this.updateProgress(item, {
      status: rec.status === 'archived' ? 'archived' : 'learned',
      learnedAt: rec.learnedAt || new Date().toISOString(),
      level,
      lapses: Number(rec.lapses || 0),
      rounds: Number(rec.rounds || 0),
      wrong: rec.wrong || [],
      dueAt: new Date(Date.now() + (REVIEW_INTERVALS[Math.min(level, REVIEW_INTERVALS.length - 1)] || 1) * DAY).toISOString(),
    })
    // 复习单元是词条：标记已学即把本篇词条放进池子，到期 = 今天
    await this.ensureEntryPool(item)
    return next
  }

  async finishRound(item, { total, correct, wrong = [] }) {
    const rec = await this.progressOf(item)
    const prevLevel = Number(rec.level || 0)
    const pass = total > 0 && correct / total >= PASS_LINE
    const level = pass ? Math.min(REVIEW_INTERVALS.length, prevLevel + 1) : Math.max(0, prevLevel - 1)
    const archived = pass && level >= REVIEW_INTERVALS.length
    const dueAt = archived ? null : new Date(Date.now() + (REVIEW_INTERVALS[Math.min(level, REVIEW_INTERVALS.length - 1)] || 1) * DAY).toISOString()
    await this.updateProgress(item, {
      status: archived ? 'archived' : 'reviewing',
      level,
      dueAt,
      lastAt: new Date().toISOString(),
      lastScore: total ? Math.round((correct / total) * 100) : 0,
      lapses: Number(rec.lapses || 0) + (pass ? 0 : 1),
      rounds: Number(rec.rounds || 0) + 1,
      wrong: wrong.slice(0, 20),
    })
    await this.appendReviewLog({
      at: new Date().toISOString(),
      key: this.progressKey(item),
      title: item.title,
      type: item.type,
      total,
      correct,
    })
    await this.appendDailyReview({ item, total, correct, pass, level, dueAt, wrong })
    return { level, prevLevel, pass, archived, dueAt }
  }

  async appendDailyReview({ item, total, correct, pass, level, dueAt, wrong = [] }) {
    try {
      const now = new Date()
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      const day = `${ym}-${String(now.getDate()).padStart(2, '0')}`
      const dir = `${this.base('复习')}/${ym}`
      const file = `${dir}/${day}.md`
      await this.ensureDir(dir)
      let text = ''
      if (await this.app.vault.adapter.exists(file)) text = await this.app.vault.adapter.read(file)
      if (!text.trim()) text = `# ${day} 复习记录\n\n> 由插件自动追加，一天一篇。\n`
      const head = `## ${item.seq ? `${item.seq} · ` : ''}${item.title}`
      const score = total ? Math.round((correct / total) * 100) : 0
      const line = `- ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} · ${correct}/${total} · ${score} 分 · ${pass ? '通过' : '未过'}（第 ${level + 1} 级）${dueAt ? ` · 下次 ${fmtDay(dueAt)}` : ' · 已归档'}`
      const wrongLine = wrong.length ? [`- 错词：${[...new Set(wrong)].join('、')}`] : []
      text = `${text.replace(/\s*$/, '')}\n\n${head}\n\n${[line, ...wrongLine].join('\n')}\n`
      await this.app.vault.adapter.write(file, text)
    } catch (e) {
      console.warn('[elc] 复习归档写入失败', e)
    }
  }

  async appendReviewLog(entry) {
    try {
      const p = this.reviewLogPath()
      await this.ensureDir(this.base('_elc'))
      let prev = ''
      if (await this.app.vault.adapter.exists(p)) prev = await this.app.vault.adapter.read(p)
      // 并集写回：另一台这期间追加的行不会被整文件覆盖抹掉，重复行也只留一条
      const row = { ...entry, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }
      const { text } = mergeReviewLog(`${JSON.stringify(row)}\n`, prev)
      await this.app.vault.adapter.write(p, text)
    } catch (e) {
      console.warn('[elc] 复习日志写入失败', e)
    }
  }

  async readReviewLog() {
    try {
      const p = this.reviewLogPath()
      if (!(await this.app.vault.adapter.exists(p))) return []
      const { text } = mergeReviewLog('', await this.app.vault.adapter.read(p))
      return text
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l)
          } catch (e) {
            return null
          }
        })
        .filter(Boolean)
    } catch (e) {
      return []
    }
  }

  async reviewQueue() {
    const lib = await this.loadLibrary()
    const data = await this.loadProgress()
    const entryData = await this.loadEntryProgress()
    const out = { due: [], later: [], archived: [], fresh: [], dueEntries: 0 }
    for (const it of [...lib.reading, ...lib.listening]) {
      const rec = data.items[this.progressKey(it)]
      let state = this.reviewState(rec)
      // 已学的篇先补词条池：老的 progress.json 升级成词条级时靠这一步迁移
      if (state !== 'new') await this.ensureEntryPool(it)
      const stats = this.entryStatsOf(it, entryData)
      let dueAt = rec?.dueAt || null
      if (state !== 'new' && stats.total) {
        // 篇的到期状态由词条派生：任一词条到期即到期，全归档才算归档
        if (stats.due > 0) {
          dueAt = new Date(stats.next || Date.now()).toISOString()
          state = dayDiff(stats.next || Date.now(), Date.now()) > 0 ? 'overdue' : 'due'
        } else if (stats.done >= stats.total) state = 'archived'
        else {
          state = 'later'
          if (stats.next) dueAt = new Date(stats.next).toISOString()
        }
      }
      const row = { item: it, rec: { ...(rec || { status: 'new' }), dueAt }, state, stats }
      if (state === 'new') out.fresh.push(row)
      else if (state === 'archived') out.archived.push(row)
      else if (state === 'due' || state === 'overdue') {
        out.due.push(row)
        out.dueEntries += stats.due
      } else out.later.push(row)
    }
    const byDue = (a, b) => String(a.rec.dueAt || '').localeCompare(String(b.rec.dueAt || ''))
    out.due.sort(byDue)
    out.later.sort(byDue)
    return out
  }

  /* ---------------- 出题 ---------------- */

  async saveQuiz(item, quiz) {
    item.quiz = quiz
    const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
    const rows = quiz.map((q) => [
      q.id || '',
      q.type === 'tf' ? 'tf' : 'mc',
      esc(q.question),
      (q.options || []).map(esc).join(' / '),
      esc(q.answer),
      esc(q.quote || ''),
      esc(q.analysis || ''),
    ])
    const block = [
      '<!-- elc:quiz -->',
      '| id | type | question | options | answer | quote | analysis |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...rows.map((r) => `| ${r.join(' | ')} |`),
      '<!-- /elc:quiz -->',
    ].join('\n')
    // 只替换题库块，避免整篇重写把词条/对齐的细节洗掉
    let text = await this.app.vault.adapter.read(item.path)
    const re = /<!-- elc:quiz -->[\s\S]*?<!-- \/elc:quiz -->/
    text = re.test(text) ? text.replace(re, block) : `${text.replace(/\s*$/, '')}\n\n${block}\n`
    await this.app.vault.adapter.write(item.path, text)
    this.library.loadedAt = 0
  }

  async retranslateParagraph(item, para) {
    const idx = item.paragraphs.findIndex((x) => String(x.id) === String(para.id))
    const prevText = idx > 0 ? item.paragraphs[idx - 1].text : ''
    this.currentImportTitle = item.title
    const r = await this.aiTranslateOne({ id: para.id, text: para.text }, prevText, null)
    const md = await this.app.vault.adapter.read(item.path)
    const next = setParagraphTranslation(md, para.id, r.zh, r.theme)
    if (next !== md) await this.app.vault.adapter.write(item.path, next)
    const cur = (item.translations || []).find((t) => String(t.paragraphId) === String(para.id))
    if (cur) cur.zh = r.zh
    else (item.translations = item.translations || []).push({ paragraphId: para.id, zh: r.zh })
    if (r.theme) {
      const target = item.paragraphs.find((x) => String(x.id) === String(para.id))
      if (target) target.theme = r.theme
    }
    this.library.loadedAt = 0
    return r.zh
  }

  async saveNotes(item, text) {
    const body = String(text ?? '').replace(/\r\n/g, '\n')
    item.notes = body.trim()
    const md = await this.app.vault.adapter.read(item.path)
    const next = setNotesBlock(md, body)
    if (next !== md) await this.app.vault.adapter.write(item.path, next)
    this.library.loadedAt = 0
  }

  async aiQuiz(item, n = 8) {
    const full = item.paragraphs.map((p) => `[¶${p.id}] ${p.text}`).join('\n\n')
    let body = full
    if (full.length > 7000 && item.paragraphs.length) {
      // 超长文章按段等比截断，保证每段都露头，而不是直接砍掉后半篇
      const per = Math.max(200, Math.floor(7000 / item.paragraphs.length) - 10)
      body = item.paragraphs
        .map((p) => `[¶${p.id}] ${p.text.length > per ? `${p.text.slice(0, per)}…` : p.text}`)
        .join('\n\n')
    }
    const words = (item.vocab || [])
      .slice(0, 40)
      .map((v) => `${v.word}${v.pos ? ` (${v.pos})` : ''}: ${v.meaning || ''}`)
      .join('\n')
    const { system: sys, user, temperature, cfg } = buildPrompt('quiz', { title: item.title, body, words, n })
    const raw = await this.aiChat(
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature,
      cfg === 'script' ? this.scriptAiCfg() : null,
    )
    const arr = parseJsonArray(raw)
    if (!Array.isArray(arr)) throw new Error(`模型没返回题目数组：${String(raw).slice(0, 60)}`)
    const letters = ['A', 'B', 'C', 'D']
    const normQ = (s) =>
      String(s || '')
        .toLowerCase()
        .replace(/[’‘]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/\s+/g, ' ')
        .trim()
    const bodyNorm = normQ(body)
    // quote 至少有一段（省略号拆开后 ≥6 字符）逐字出现在正文里，否则丢弃引用
    const quoteOk = (q) =>
      normQ(q)
        .split('…')
        .map((x) => x.trim())
        .some((x) => x.length >= 6 && bodyNorm.includes(x))
    return arr
      .map((q, i) => {
        const type = q.type === 'tf' ? 'tf' : 'mc'
        let options = Array.isArray(q.options) ? [...new Set(q.options.map((o) => String(o).trim()).filter(Boolean))] : []
        let answer = String(q.answer || '').trim()
        if (type === 'tf') {
          options = ['T', 'F']
          const v = answer.toUpperCase()
          answer = /^(T|TRUE|对|正确)$/.test(v) ? 'T' : 'F'
          if (!/^(T|F)$/.test(answer)) return null
        } else {
          if (options.length !== 4) return null
          if (!letters.includes(answer.toUpperCase())) {
            const idx = options.findIndex((o) => o === answer)
            if (idx < 0) return null
            answer = letters[idx]
          } else answer = answer.toUpperCase()
        }
        const question = String(q.question || '').trim()
        if (!question) return null
        const quote = String(q.quote || '').trim()
        return {
          id: `q${i + 1}`,
          type,
          question,
          options,
          answer,
          quote: quoteOk(quote) ? quote : '',
          analysis: String(q.analysis || '').trim(),
        }
      })
      .filter(Boolean)
      .slice(0, n)
  }

  // AI 不可用时的兜底：纯词义四选一，保证复习不中断
  localQuiz(item, n = 8) {
    const pool = (item.vocab || []).filter((v) => v.word && v.meaning)
    // 单字词优先，短语只在凑不够时补
    pool.sort((a, b) => (a.word.includes(' ') ? 1 : 0) - (b.word.includes(' ') ? 1 : 0))
    const gloss = (v) => String(v.meaning || '').split(/[；;，,]/)[0].trim()
    const all = pool.map(gloss).filter(Boolean)
    const out = []
    for (const v of shuffle(pool)) {
      if (out.length >= n) break
      const right = gloss(v)
      const others = shuffle([...new Set(all.filter((m) => m && m !== right))]).slice(0, 3)
      if (!right || others.length < 3) continue
      const opts = shuffle([right, ...others])
      const sentence = (item.paragraphs || [])
        .flatMap((p) => String(p.text).split('\n'))
        .find((s) => new RegExp(`\\b${v.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(s))
      out.push({
        id: `q${out.length + 1}`,
        type: 'mc',
        question: `“${v.word}” 的意思是？`,
        options: opts,
        answer: String.fromCharCode(65 + opts.indexOf(right)),
        quote: sentence || '',
        analysis: `${v.word} ${v.pos || ''} ${right}`,
      })
    }
    return out
  }

  async ensureQuiz(item, n = 8) {
    if ((item.quiz || []).length >= 4) return { quiz: item.quiz.slice(0, n), from: 'cache' }
    let quiz = []
    let why = ''
    try {
      quiz = await this.aiQuiz(item, n)
    } catch (e) {
      why = String(e?.message || e)
    }
    if (quiz.length >= 4) {
      await this.saveQuiz(item, quiz)
      return { quiz, from: 'ai' }
    }
    const local = this.localQuiz(item, n)
    return { quiz: local, from: 'local', why: why || (local.length ? '' : '词条太少，出不了题') }
  }

  async loadLibrary(force = false) {
    if (!force && this.library.loadedAt && Date.now() - this.library.loadedAt < 5000) return this.library
    const files = this.app.vault.getMarkdownFiles()
    const readingBase = `${this.base('reading')}/`
    const listeningBase = `${this.base('listening')}/`
    const reading = []
    const listening = []
    for (const f of files) {
      if (!f.path.startsWith(readingBase) && !f.path.startsWith(listeningBase)) continue
      const text = await this.app.vault.cachedRead(f)
      let d
      try {
        d = parseMarkdown(text)
      } catch (e) {
        console.warn('[elc] 解析失败', f.path, e)
        continue
      }
      if (!d.id) d.id = f.basename
      const item = { ...d, path: f.path, mtime: f.stat.mtime }
      if (f.path.startsWith(listeningBase)) listening.push(item)
      else reading.push(item)
    }
    this.library = { reading: reading.sort(seqCmp), listening: listening.sort(seqCmp), loadedAt: Date.now() }
    return this.library
  }

  favPath() {
    const root = (this.settings.dataRoot || '').trim().replace(/^\/+|\/+$/g, '')
    return root ? `${root}/生词本.md` : '生词本.md'
  }

  async loadFavorites() {
    const file = this.app.vault.getAbstractFileByPath(this.favPath())
    if (!file) return []
    this.favorites = parseFavorites(await this.app.vault.read(file))
    return this.favorites
  }

  async isFavorite(word) {
    await this.loadFavorites()
    return this.favorites.some((f) => f.key === word.toLowerCase())
  }

  async toggleFavorite(entry, sourceTitle) {
    await this.loadFavorites()
    const key = entry.word.toLowerCase()
    const idx = this.favorites.findIndex((f) => f.key === key)
    if (idx >= 0) {
      this.favorites.splice(idx, 1)
      await this.writeFavorites()
      return false
    }
    this.favorites.unshift({
      key,
      word: entry.word,
      phonetic: entry.phonetic || '',
      meaning: entry.meaning || '',
      articleTitle: sourceTitle || '',
      addedAt: Date.now(),
    })
    await this.writeFavorites()
    return true
  }

  async writeFavorites() {
    const path = this.favPath()
    const generated = favoritesToMarkdown(this.favorites)
    const block = generated.slice(generated.indexOf('<!-- elc:fav -->'), generated.lastIndexOf('<!-- /elc:fav -->') + '<!-- /elc:fav -->'.length)
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (!existing) {
      await this.app.vault.create(path, generated)
      return
    }
    const text = await this.app.vault.read(existing)
    const re = /<!-- elc:fav -->[\s\S]*?<!-- \/elc:fav -->/
    const next = re.test(text) ? text.replace(re, block) : `${text.trimEnd()}\n\n${block}\n`
    await this.app.vault.modify(existing, next)
  }


  async fetchPhonetic(word, force = false) {
    const w = String(word || '').trim()
    if (!/^[A-Za-z][A-Za-z'-]*$/.test(w)) return ''
    this.phoneticCache = this.phoneticCache || {}
    const key = w.toLowerCase()
    if (!force && key in this.phoneticCache) return this.phoneticCache[key]
    try {
      const res = await requestUrl({
        url: `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w.toLowerCase())}`,
        throw: false,
      })
      if (res.status >= 400) return ''
      const arr = res.json
      if (!Array.isArray(arr)) return ''
      for (const entry of arr) {
        for (const p of entry.phonetics || []) {
          if (p.text) {
            this.phoneticCache[key] = p.text
            return p.text
          }
        }
        if (entry.phonetic) {
          this.phoneticCache[key] = entry.phonetic
          return entry.phonetic
        }
      }
      this.phoneticCache[key] = ''
    } catch (e) {}
    return ''
  }

  async loadDictCache() {
    if (this._dictCache) return this._dictCache
    this._dictCache = {}
    try {
      const path = `${this.manifest.dir}/dict-cache.json`
      if (await this.app.vault.adapter.exists(path)) {
        const obj = JSON.parse(await this.app.vault.adapter.read(path))
        if (obj && typeof obj === 'object') this._dictCache = obj
      }
    } catch (e) {}
    return this._dictCache
  }

  async persistDictCache() {
    try {
      await this.app.vault.adapter.write(`${this.manifest.dir}/dict-cache.json`, JSON.stringify(this._dictCache || {}))
    } catch (e) {}
  }

  async fetchDict(word, force = false) {
    const w = String(word || '').trim()
    const DAY = 86400000
    if (!/^[A-Za-z][A-Za-z'’-]*(\s+[A-Za-z][A-Za-z'’-]*){0,2}$/.test(w)) return { word: w, miss: true, at: Date.now() }
    const cache = await this.loadDictCache()
    const key = w.toLowerCase()
    const hit = cache[key]
    if (!force && hit && Date.now() - (hit.at || 0) < (hit.miss ? 7 : 90) * DAY) return hit
    let out = { word: w, at: Date.now(), miss: true }
    try {
      const res = await requestUrl({
        url: `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(key)}`,
        throw: false,
      })
      if (res.status < 400 && Array.isArray(res.json)) {
        const groups = []
        let phonetic = ''
        for (const entry of res.json) {
          if (!phonetic) {
            for (const p of entry.phonetics || []) {
              if (p.text) {
                phonetic = p.text
                break
              }
            }
            if (!phonetic && entry.phonetic) phonetic = entry.phonetic
          }
          for (const m of entry.meanings || []) {
            const defs = (m.definitions || [])
              .filter((d) => d && d.definition)
              .slice(0, 4)
              .map((d) => ({ def: d.definition, example: d.example || '' }))
            if (defs.length) groups.push({ pos: m.partOfSpeech || '', defs })
            if (groups.length >= 4) break
          }
          if (groups.length >= 4) break
        }
        if (groups.length) out = { word: w, at: Date.now(), phonetic, groups }
      }
    } catch (e) {}
    cache[key] = out
    this.persistDictCache()
    return out
  }

  async hasVocab(article, word) {
    const lib = await this.loadLibrary(true)
    const hit = [...lib.reading, ...lib.listening].find((a) => a.path === article.path)
    const w = String(word || '').trim().toLowerCase()
    return !!hit && hit.vocab.some((v) => String(v.word).toLowerCase() === w || aliasList(v).some((a) => a.toLowerCase() === w))
  }

  async appendVocab(article, entry) {
    const file = this.app.vault.getAbstractFileByPath(article.path)
    if (!file) throw new Error(`找不到文件：${article.path}`)
    const row = vocabRow(entry)
    const text = await this.app.vault.read(file)
    const re = /<!-- elc:vocab -->[\s\S]*?<!-- \/elc:vocab -->/
    let next
    if (re.test(text)) {
      const block = text.match(re)[0]
      const lines = upgradeVocabTable(block.split('\n'))
      lines.splice(lines.length - 1, 0, row)
      next = text.replace(re, lines.join('\n'))
    } else {
      const head = '| word | phonetic | pos | meaning | core | note | category | alias |\n| --- | --- | --- | --- | --- | --- | --- | --- |'
      next = `${text.trimEnd()}\n\n<!-- elc:vocab -->\n${head}\n${row}\n<!-- /elc:vocab -->\n`
    }
    await this.app.vault.modify(file, next)
    this.library.loadedAt = 0
  }

  async updateVocab(article, entry, oldWord) {
    const file = this.app.vault.getAbstractFileByPath(article.path)
    if (!file) throw new Error(`找不到文件：${article.path}`)
    const row = vocabRow(entry)
    const text = await this.app.vault.read(file)
    const re = /<!-- elc:vocab -->[\s\S]*?<!-- \/elc:vocab -->/
    if (!re.test(text)) {
      await this.appendVocab(article, entry)
      return
    }
    const block = text.match(re)[0]
    const lines = upgradeVocabTable(block.split('\n'))
    const target = String(oldWord || entry.word || '').trim().toLowerCase()
    let done = false
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.startsWith('| ') || line.includes('---')) continue
      const first = line.split('|')[1]
      if (first && first.trim().replace(/\\\|/g, '|').toLowerCase() === target) {
        lines[i] = row
        done = true
        break
      }
    }
    if (!done) lines.splice(lines.length - 1, 0, row)
    await this.app.vault.modify(file, text.replace(re, lines.join('\n')))
    this.library.loadedAt = 0
  }

  async deleteVocab(article, word) {
    const file = this.app.vault.getAbstractFileByPath(article.path)
    if (!file) throw new Error(`找不到文件：${article.path}`)
    const text = await this.app.vault.read(file)
    const re = /<!-- elc:vocab -->[\s\S]*?<!-- \/elc:vocab -->/
    if (!re.test(text)) return false
    const block = text.match(re)[0]
    const target = String(word || '').trim().toLowerCase()
    const lines = block.split('\n').filter((line) => {
      if (!line.startsWith('| ') || line.includes('---')) return true
      const first = line.split('|')[1]
      return !(first && first.trim().replace(/\\\|/g, '|').toLowerCase() === target)
    })
    await this.app.vault.modify(file, text.replace(re, lines.join('\n')))
    this.library.loadedAt = 0
    return true
  }

  cardBlock(list) {
    return `<!-- elc:cards -->\n%%\n\`\`\`json\n${JSON.stringify(list)}\n\`\`\`\n%%\n<!-- /elc:cards -->`
  }

  async readCards(article) {
    const file = this.app.vault.getAbstractFileByPath(article.path)
    if (!file) return []
    const text = await this.app.vault.read(file)
    const m = /<!-- elc:cards -->\n([\s\S]*?)\n<!-- \/elc:cards -->/.exec(text)
    if (!m) return []
    const raw = m[1]
      .replace(/^%%\s*/, '')
      .replace(/%%\s*$/, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim()
    try {
      const arr = JSON.parse(raw)
      return Array.isArray(arr) ? arr.filter((c) => c && c.phrase) : []
    } catch (e) {
      return []
    }
  }

  async writeCards(article, list) {
    const file = this.app.vault.getAbstractFileByPath(article.path)
    if (!file) throw new Error(`找不到文件：${article.path}`)
    const text = await this.app.vault.read(file)
    const block = this.cardBlock(list)
    const re = /<!-- elc:cards -->[\s\S]*?<!-- \/elc:cards -->/
    const next = re.test(text) ? text.replace(re, block) : `${text.trimEnd()}\n\n${block}\n`
    await this.app.vault.modify(file, next)
    this.library.loadedAt = 0
  }

  async appendCard(article, card) {
    const list = await this.readCards(article)
    const rec = { ...card, id: card.id || `c_${Date.now().toString(36)}`, created: card.created || new Date().toISOString() }
    list.push(rec)
    await this.writeCards(article, list)
    return rec
  }

  async updateCard(article, card) {
    const list = await this.readCards(article)
    const i = list.findIndex((c) => c.id === card.id)
    if (i < 0) return this.appendCard(article, card)
    list[i] = { ...list[i], ...card, updated: new Date().toISOString() }
    await this.writeCards(article, list)
    return list[i]
  }

  async deleteCard(article, id) {
    const list = await this.readCards(article)
    await this.writeCards(article, list.filter((c) => c.id !== id))
  }

  async aiExplainCard(phrase, question, context) {
    const { system: sys, user, temperature } = buildPrompt('card', { phrase, question, context })
    const out = await this.aiChat(
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature,
    )
    return String(out || '').trim()
  }

  async aiFillWordCore(word) {
    const { system: sys, user, temperature } = buildPrompt('wordCore', { word })
    const content = await this.aiChat(
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature,
    )
    const raw = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
    const m = raw.match(/\{[\s\S]*\}/)
    if (!m) throw new Error('模型没返回合法 JSON')
    const data = JSON.parse(m[0])
    const posMap = { noun: 'n', verb: 'v', adjective: 'adj', adverb: 'adv', adverbial: 'adv', phrase: 'phrase', phr: 'phrase' }
    const cleanPos = String(data.pos || '')
      .trim()
      .toLowerCase()
      .replace(/\.+$/, '')
      .split(/[\/,|]/)[0]
      .trim()
    const core = String(data.core || '')
      .split(/[；;]/)
      .map((x) => String(x).replace(/[A-Za-z\s]/g, '').trim())
      .filter(Boolean)
      .slice(0, 2)
      .join('；')
    return { pos: posMap[cleanPos] || cleanPos, core: core.slice(0, 16) }
  }

  async aiFillWord(word, context, title) {
    let base = { pos: '', core: '' }
    try {
      base = await this.aiFillWordCore(word)
    } catch (e) {
      console.warn('[elc] 词典义失败', e)
    }
    const { system: sys, user, temperature } = buildPrompt('fillWord', { word, title, context })
    const content = await this.aiChat(
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature,
    )
    const raw = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
    const m = raw.match(/\{[\s\S]*\}/)
    if (!m) throw new Error('模型没返回合法 JSON')
    const data = JSON.parse(m[0])
    const posMap = { noun: 'n', verb: 'v', adjective: 'adj', adverb: 'adv', adverbial: 'adv', phrase: 'phrase', phr: 'phrase' }
    const cleanPos = String(data.pos || '')
      .trim()
      .toLowerCase()
      .replace(/\.+$/, '')
      .split(/[\/,|]/)[0]
      .trim()
    const clip = (s, n) => String(s || '').trim().slice(0, n)
    return {
      pos: posMap[cleanPos] || cleanPos || base.pos,
      core: base.core,
      meaning: clip(data.meaning, 12) || base.core.slice(0, 12),
      note: clip(data.note, 50),
    }
  }

  logError(e) {
    try {
      const fs = require('fs')
      const base = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
      const dir = `${base}/_elc`
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.appendFileSync(`${dir}/error.log`, `[${new Date().toISOString()}] ${e && e.stack ? e.stack : e}\n`)
    } catch (_) {}
    console.error('[elc]', e)
  }

  speak(word, type = 1) {
    try {
      const audio = new Audio(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${type}`)
      audio.play().catch(() => new Notice('发音加载失败（需要联网）'))
    } catch (e) {
      new Notice('发音加载失败')
    }
  }

  async ttsUrl(text, voice) {
    const basePath = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
    if (!basePath) throw new Error('当前 vault 不在本地文件系统上，无法生成本地语音')
    const rate = this.settings.ttsRate || '+0%'
    const dir = `${this.base('_elc')}/tts`
    const hash = hashText(`${voice}|${rate}|${text}`)
    const rel = `${dir}/${hash}.mp3`
    if (!this.app.vault.getAbstractFileByPath(rel)) {
      await this.ensureDir(dir)
      const scriptRel = `${this.manifest.dir}/tts-edge.py`
      if (!(await this.app.vault.adapter.exists(scriptRel))) throw new Error('缺少 tts-edge.py：重新构建插件')
      const txtRel = `${dir}/${hash}.txt`
      await this.app.vault.adapter.write(txtRel, text)
      const cmd = String(this.settings.ttsCmd || '').trim()
      const parts = (cmd.match(/(?:[^\s"]+|"[^"]*")+/g) || []).map((x) => x.replace(/"/g, ''))
      if (!parts.length) throw new Error('设置里没填 TTS 命令')
      const args = [
        ...parts.slice(1),
        `${basePath}/${scriptRel}`,
        '--text-file', `${basePath}/${txtRel}`,
        '--voice', voice,
        '--rate', rate,
        '--out', `${basePath}/${rel}`,
      ]
      const { spawn } = require('child_process')
      const env = { ...process.env }
      env.PATH = `/opt/homebrew/bin:/usr/local/bin:${env.PATH || ''}`
      await new Promise((resolve, reject) => {
        const child = spawn(parts[0], args, { cwd: basePath, env })
        let err = ''
        child.stderr.on('data', (b) => (err = (err + String(b)).slice(-1200)))
        child.on('error', (e) => reject(new Error(`TTS 启动失败：${e.message}`)))
        child.on('close', (code) => {
          if (code === 0) resolve()
          else reject(new Error(err.trim() || `TTS 退出码 ${code}`))
        })
      })
      try {
        await this.app.vault.adapter.remove(txtRel)
      } catch (e) {}
    }
    return this.app.vault.adapter.getResourcePath(rel)
  }

  async loadVocabScripts() {
    const path = `${this.base('_elc')}/vocab-scripts.json`
    if (this.vocabScripts && this.vocabScriptsPath === path) return this.vocabScripts
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!file) {
      this.vocabScriptsPath = path
      return (this.vocabScripts = {})
    }
    try {
      this.vocabScripts = JSON.parse(await this.app.vault.read(file)) || {}
    } catch (e) {
      this.vocabScripts = {}
    }
    this.vocabScriptsPath = path
    return this.vocabScripts
  }

  async saveVocabScripts(map) {
    await this.ensureDir(`${this.base('_elc')}`)
    const path = `${this.base('_elc')}/vocab-scripts.json`
    await this.app.vault.adapter.write(path, JSON.stringify(map, null, 2))
    this.vocabScripts = map
    this.vocabScriptsPath = path
    return map
  }

  async generateVocabScripts(items, onProgress = () => {}, { force = false } = {}) {
    const map = await this.loadVocabScripts()
    const has = (it) => Boolean(map[String(it.word || '').toLowerCase()])
    const manual = (it) => Boolean(map[String(it.word || '').toLowerCase()]?.edited)
    const todo = force ? items.filter((it) => !manual(it)) : items.filter((it) => !has(it))
    if (!todo.length) {
      onProgress(`朗读稿已齐全 ${Object.keys(map).length} 条`)
      return map
    }
    const cfg = this.scriptAiCfg()
    const BATCH = 8
    let done = 0
    let okCount = 0
    let firstErr = ''
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH)
      const prompt = buildPrompt('script', { batch })
      onProgress(`朗读稿 ${done}/${todo.length}`)
      try {
        const raw = await this.aiChat(
          [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          prompt.temperature,
          cfg,
        )
        const arr = this.aiParse(raw)
        const list = Array.isArray(arr) ? arr : arr.items || arr.words || []
        let wrote = 0
        for (const row of list) {
          const k = String(row.w || row.word || '').toLowerCase()
          if (!k) continue
          const val = {
            zh: String(row.zh || '').trim(),
            en: String(row.en || '').trim(),
            zh2: String(row.zh2 || '').trim(),
          }
          // 与提示词硬指标对齐：zh 40–70 字且不含英文字母、en 8–14 词；不合格的留给下次重生成
          if (scriptIssue(val)) continue
          map[k] = val
          wrote++
        }
        okCount += wrote
        if (!wrote && !firstErr) firstErr = '模型返回的内容里没有可用词条'
      } catch (e) {
        if (!firstErr) firstErr = String(e?.message || e)
        console.warn('[elc] 朗读稿失败', e)
      }
      done += batch.length
    }
    onProgress(`朗读稿 ${done}/${todo.length}`)
    if (!okCount && !Object.keys(map).length) throw new Error(firstErr || 'AI 没有返回可用内容')
    if (!okCount) throw new Error(firstErr || 'AI 没有返回可用内容')
    await this.saveVocabScripts(map)
    return map
  }

  async buildLocalScripts(items, sentences = []) {
    const map = await this.loadVocabScripts()
    const pool = (sentences || [])
      .map((s) => ({ en: String(s.en || '').trim(), zh: String(s.zh || '').trim() }))
      .filter((s) => s.en && s.en.split(/\s+/).length <= 24)
    let added = 0
    for (const it of items || []) {
      const k = String(it.word || '').toLowerCase().trim()
      if (!k || map[k]) continue
      const pos = String(it.pos || '').toLowerCase().replace(/\./g, '').trim()
      const posZh = POS_ZH[pos] || (pos.includes('colloc') ? '固定搭配' : '词语')
      const mean = speakable(it.meaning || '').replace(/；/g, '，')
      let zh = mean ? `${it.word} 是${posZh}，意思是${mean}。` : `${it.word} 是${posZh}，可以在原文里看它怎么用。`
      if (it.note) {
        const tip = speakable(String(it.note)).slice(0, 40)
        if (tip) zh += `原文提示：${tip}。`
      }
      const hit = pool.find((s) => s.en.toLowerCase().includes(k))
      map[k] = { zh, en: hit?.en || '', zh2: hit?.zh || '', local: true }
      added++
    }
    if (added) await this.saveVocabScripts(map)
    return added
  }

  providerBase(provider) {
    if (provider === 'openrouter') return 'https://openrouter.ai/api/v1'
    if (provider === 'zhipu') return 'https://open.bigmodel.cn/api/paas/v4'
    return ''
  }

  detectProvider() {
    const s = this.settings || {}
    if (s.aiProvider) return s.aiProvider
    const base = (s.aiBase || '').toLowerCase()
    if (base.includes('openrouter')) return 'openrouter'
    if (base.includes('bigmodel')) return 'zhipu'
    return base ? 'custom' : 'zhipu'
  }

  async fetchOpenRouterFree() {
    const key = (this.settings.aiKey || '').trim()
    if (!key) throw new Error('先填 OpenRouter 的 API Key')
    const req = requestUrl({
      url: 'https://openrouter.ai/api/v1/models',
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      throw: false,
    })
    const res = await Promise.race([
      req,
      new Promise((_, rej) => setTimeout(() => rej(new Error('拉取超时（20 秒）')), 20000)),
    ])
    if (res.status >= 400) {
      throw new Error(res.json?.error?.message || res.text || `HTTP ${res.status}`)
    }
    const data = Array.isArray(res.json?.data) ? res.json.data : []
    const list = data
      .filter((m) => {
        const p = m.pricing || {}
        const freePricing = String(p.prompt) === '0' && String(p.completion) === '0'
        return freePricing || /:free$/.test(m.id || '')
      })
      .map((m) => ({
        id: m.id,
        name: String(m.name || m.id || '').replace(/\s*\(free\)$/i, ''),
        ctx: Number(m.context_length) || 0,
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    this.settings.orModels = list
    this.settings.orFetched = Date.now()
    await this.saveSettings()
    return list
  }

  scriptAiCfg() {
    const s = this.settings
    if (!s.scriptAiKey || !s.scriptAiModel) return null
    return { base: s.scriptAiBase || s.aiBase || 'https://api.openai.com/v1', key: s.scriptAiKey, model: s.scriptAiModel }
  }

  async aiChat(messages, temperature = 0.2, cfg = null) {
    try {
      return await this.aiChatOnce(messages, temperature, cfg)
    } catch (e) {
      const fb = this.scriptAiCfg()
      const differs = fb && (!cfg || cfg.model !== fb.model || cfg.base !== fb.base)
      if (!cfg && differs) {
        const out = await this.aiChatOnce(messages, temperature, fb)
        if (!this._aiFallbackNoticed) {
          this._aiFallbackNoticed = true
          new Notice(`主模型不可用，已临时改用 ${fb.model}`)
        }
        return out
      }
      throw e
    }
  }

  // 串行重试：免费模型常限流/断连，失败就退避再试；总共是「一条一条发」，没有并发
  async aiChatRetry(messages, temperature = 0.2, opts = {}) {
    const tries = Math.max(1, Number(opts.tries) || 3)
    const want = String(opts.label || '')
    let delay = Number(opts.delay) || 3000
    let last = null
    for (let i = 1; i <= tries; i++) {
      try {
        return await this.aiChat(messages, temperature)
      } catch (e) {
        last = e
        const msg = String((e && e.message) || e)
        // 配置类错误重试没用，直接抛
        if (/先在设置里填|401|403|invalid.*(api|key)|unauthorized/i.test(msg)) throw e
        console.warn(`[elc] AI 请求失败（${want} 第 ${i}/${tries} 次）：${msg}`)
        if (i < tries) {
          if (opts.onRetry) opts.onRetry(i, msg, delay)
          await new Promise((r) => setTimeout(r, delay))
          delay = Math.min(Math.round(delay * 1.8), 30000)
        }
      }
    }
    throw last
  }

  async aiChatOnce(messages, temperature = 0.2, cfg = null) {
    const s = this.settings
    const base = ((cfg && cfg.base) || s.aiBase || 'https://api.openai.com/v1').replace(/\/+$/, '')
    const key = (cfg && cfg.key) || s.aiKey
    const model = (cfg && cfg.model) || s.aiModel
    if (!key || !model) throw new Error('先在设置里填 API Key 与模型名')
    const res = await requestUrl({
      url: `${base}/chat/completions`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, temperature, messages }),
      throw: false,
    })
    if (res.status >= 400) {
      const msg = res.json?.error?.message || res.text || `HTTP ${res.status}`
      throw new Error(msg)
    }
    return res.json?.choices?.[0]?.message?.content || ''
  }

  async quickAsk(item, question, opts = {}) {
    const history = Array.isArray(opts.history) ? opts.history.filter((h) => h && h.a).slice(-3) : []
    const hist = history.map((h) => `问：${h.q}\n答：${String(h.a).slice(0, 500)}`).join('\n\n')
    const { system, user, temperature } = buildPrompt('quickAsk', {
      title: item.title || '',
      selection: opts.selection || '',
      history: hist,
      question,
    })
    const out = await this.aiChat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
    )
    return String(out || '').trim()
  }

  aiParse(text) {
    const raw = String(text)
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/, '')
      .replace(/[“”]/g, '"') // 模型偶尔用全角引号，JSON 会直接解析失败
      .trim()
    try {
      return JSON.parse(raw)
    } catch (e) {
      const m = raw.match(/\{[\s\S]*\}/)
      if (!m) throw new Error(`模型没返回合法 JSON：${raw.slice(0, 60)}`)
      return JSON.parse(m[0])
    }
  }

  async aiOutline(material) {
    const numbered = material.paragraphs.map((p) => `[${p.id}] ${p.text.slice(0, 400)}`).join('\n')
    const ids = material.paragraphs.map((p) => p.id)
    const { system: sys, user, temperature } = buildPrompt('outline', { title: material.title, numbered, ids })
    let last = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.aiChat([
          { role: 'system', content: sys + (last ? `\n上一次不合格：${last}` : '') },
          { role: 'user', content: user },
        ], temperature)
        const data = this.aiParse(raw)
        const got = new Set((data.paragraphs || []).map((x) => Number(x.id)))
        const missing = ids.filter((id) => !got.has(id))
        if (missing.length) throw new Error(`缺段落 ${missing.join(',')}`)
        return {
          type: data.type || '',
          paragraphs: (data.paragraphs || []).map((x) => ({ id: Number(x.id), role: x.role || '', gist: x.gist || '' })),
          terms: (data.terms || [])
            .map((t) =>
              typeof t === 'string'
                ? { en: t.split(/→|=>|=/)[0].trim(), zh: (t.split(/→|=>|=/)[1] || '').trim() }
                : { en: t.en || t.english || t.term || '', zh: t.zh || t.chinese || t.translation || '' },
            )
            .filter((t) => t.en && t.zh),
        }
      } catch (e) {
        last = e.message
      }
    }
    throw new Error(last || '骨架生成失败')
  }

  aiGlossary(outline) {
    return ((outline && outline.terms) || [])
      .filter((t) => t && t.en && t.zh)
      .map((t) => `${t.en} → ${t.zh}`)
      .join('\n')
  }

  async aiTranslateOne(p, prevText, outline) {
    const heading = isHeadingText(p.text)
    const skeleton = ((outline && outline.paragraphs) || []).map((o) => `${o.id}. ${o.gist}`).join('\n')
    const { system: sys, user, temperature } = buildPrompt('translate', {
      title: this.currentImportTitle,
      skeleton,
      glossary: this.aiGlossary(outline),
      prevText,
      text: p.text,
      pid: p.id,
      heading,
    })
    let lastErr = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await this.aiChat([
        { role: 'system', content: sys + (lastErr ? `\n上一次不合格：${lastErr}，修正后重做。` : '') },
        { role: 'user', content: user },
      ], temperature)
      try {
        const data = this.aiParse(raw)
        const zh = String(data.zh || '').trim()
        if (!zh) throw new Error('zh 为空')
        if (heading && zh.length > Math.max(30, p.text.length * 3)) throw new Error('标题段被扩写')
        if (!heading) {
          const engRun = zh.match(/[A-Za-z][A-Za-z'’-]*(?:\s+[a-z][A-Za-z'’-]*){2,}/)
          if (engRun) throw new Error(`有未翻译的英文片段「${engRun[0].slice(0, 30)}」`)
          const words = Math.max(1, p.text.split(/\s+/).filter(Boolean).length)
          const ratio = zh.length / words
          if (ratio < 1) throw new Error(`译文过短(${ratio.toFixed(2)})，请完整翻译`)
          if (ratio > 4) throw new Error(`译文过长(${ratio.toFixed(2)})，只译本段`)
        }
        return { theme: String(data.theme || '').trim(), zh }
      } catch (e) {
        lastErr = e.message
      }
    }
    throw new Error(lastErr || '翻译失败')
  }

  async aiExtractOne(p, zh, taken, perPara = 0) {
    if (isHeadingText(p.text) || p.text.length < 120) return []
    const { system: sys, user, temperature } = buildPrompt('extract', { text: p.text, zh, taken, perPara })
    const raw = await this.aiChat([{ role: 'system', content: sys }, { role: 'user', content: user }], temperature)
    const data = this.aiParse(raw)
    return (data.vocab || [])
      .filter((v) => {
        const w = String((v && v.word) || '').trim()
        if (!w || /[,;:()]/.test(w) || w.split(/\s+/).length > 3 || w.length > 24) return false
        if (w.split(/\s+/).filter((x) => /^[A-Z]/.test(x)).length >= 2) return false
        return p.text.toLowerCase().includes(w.toLowerCase())
      })
      .map((v) => ({
        key: String(v.word).toLowerCase(),
        word: String(v.word),
        phonetic: '',
        pos: v.pos || '',
        meaning: String(v.meaning || '').trim(),
        core: String(v.core || '').trim(),
        note: String(v.note || '').trim(),
        category: v.category === 'collocation' ? 'collocation' : 'word',
      }))
  }

  async aiPickVocabAll(material, { perPara = 3, onProgress = () => {} } = {}) {
    const seen = new Set(material.vocab.map((v) => String(v.key || v.word).toLowerCase()))
    const taken = material.vocab.map((v) => v.word)
    const total = material.paragraphs.length
    const added = []
    const fails = []
    for (let i = 0; i < total; i++) {
      const p = material.paragraphs[i]
      onProgress(`挑词 ${i + 1}/${total}`)
      const zh = material.translations.find((t) => t.paragraphId === p.id)?.zh || ''
      let list = []
      for (let attempt = 0; attempt < 2 && !list.length; attempt++) {
        try {
          list = await this.aiExtractOne(p, zh, taken, perPara)
        } catch (e) {
          if (attempt) fails.push(`¶${p.id}`)
          else await new Promise((r) => setTimeout(r, 600))
        }
      }
      for (const v of list) {
        if (seen.has(v.key)) continue
        seen.add(v.key)
        taken.push(v.word)
        material.vocab.push(v)
        added.push(v.word)
      }
    }
    return { added, fails }
  }

  async aiRunPipeline(material, { withVocab = false, onProgress = () => {} } = {}) {
    const total = material.paragraphs.length
    onProgress(`骨架 0/1 · 段落 ${total}`)
    let outline = { type: '', paragraphs: [], terms: [] }
    try {
      outline = await this.aiOutline(material)
    } catch (e) {
      console.warn('[elc] 骨架失败，继续逐段翻译', e)
    }
    onProgress(`骨架 1/1 · 翻译 0/${total}`)

    const failures = []
    for (let i = 0; i < total; i++) {
      const p = material.paragraphs[i]
      onProgress(`翻译 ${i + 1}/${total}`)
      try {
        const r = await this.aiTranslateOne(p, material.paragraphs[i - 1]?.text || '', outline)
        p.theme = r.theme
        material.translations.push({ paragraphId: p.id, zh: r.zh })
      } catch (e) {
        failures.push(`¶${p.id}`)
        console.warn('[elc] 段落失败', p.id, e)
      }
    }

    if (withVocab) {
      const taken = []
      const seen = new Set()
      for (let i = 0; i < total; i++) {
        onProgress(`词条 ${i + 1}/${total}`)
        try {
          const list = await this.aiExtractOne(
            material.paragraphs[i],
            material.translations.find((t) => t.paragraphId === material.paragraphs[i].id)?.zh || '',
            taken,
          )
          for (const v of list) {
            if (seen.has(v.key)) continue
            seen.add(v.key)
            taken.push(v.word)
            material.vocab.push(v)
          }
        } catch (e) {
          console.warn('[elc] 词条失败', material.paragraphs[i].id, e)
        }
      }
    }

    onProgress(`完成 · ${material.translations.length}/${total} 段译${failures.length ? `，失败 ${failures.join(' ')}` : ''}`)
    return { translated: material.translations.length, failures }
  }

  async aiTitle(text) {
    const sample = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200)
    if (!sample) return ''
    const { system: sys, user, temperature, cfg } = buildPrompt('title', { sample })
    const raw = await this.aiChat(
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature,
      cfg === 'script' ? this.scriptAiCfg() : null,
    )
    return String(raw || '')
      .trim()
      .replace(/^["'“”「」《》]+|["'“”「」《》]+$/g, '')
      .split('\n')[0]
      .trim()
      .slice(0, 60)
  }

  async saveAudioFile(file) {
    const dir = `${this.base('listening')}/audio`
    if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.createFolder(dir)
    const raw = String(file.name || 'audio.mp3').replace(/[\\/:*?"<>|]/g, '-')
    const dot = raw.lastIndexOf('.')
    const stem = dot > 0 ? raw.slice(0, dot) : raw
    const ext = dot > 0 ? raw.slice(dot) : '.mp3'
    let name = `${stem}${ext}`
    let i = 1
    while (await this.app.vault.adapter.exists(`${dir}/${name}`)) {
      name = `${stem}-${i}${ext}`
      i++
    }
    const buf = await file.arrayBuffer()
    await this.app.vault.adapter.writeBinary(`${dir}/${name}`, buf)
    return `audio/${name}`
  }

  async renameAudio(audioRel, title) {
    const m = String(audioRel || '').match(/^audio\/(.+?)(\.[A-Za-z0-9]+)$/)
    if (!m) return audioRel
    const ext = m[2]
    const stem = slugify(title, '').slice(0, 60)
    if (!stem || stem === m[1]) return audioRel
    const dir = `${this.base('listening')}/audio`
    const exists = (p) => this.app.vault.adapter.exists(p)
    let name = `${stem}${ext}`
    let i = 1
    while (await exists(`${dir}/${name}`)) name = `${stem}-${i++}${ext}`
    const from = `${dir}/${m[1]}${ext}`
    if (!(await exists(from))) return audioRel
    await this.app.vault.adapter.rename(from, `${dir}/${name}`)
    return `audio/${name}`
  }

  async writeMaterial(material, type = 'reading', audioFile = '') {
    const sub = type === 'listening' ? 'listening' : 'reading'
    const dir = this.base(sub)
    if (!(await this.app.vault.adapter.exists(dir))) {
      try {
        await this.app.vault.createFolder(dir)
      } catch (e) {}
    }
    let path = `${dir}/${slugify(material.title, material.id)}.md`
    if (await this.app.vault.adapter.exists(path)) path = `${dir}/${slugify(material.title, material.id)}-${material.id.slice(-6)}.md`
    const md = toMarkdown(material, { type: sub, audioFile: audioFile || '' })
    await this.app.vault.create(path, md)
    return path
  }

  async ensureDir(path) {
    const parts = String(path).split('/').filter(Boolean)
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!(await this.app.vault.adapter.exists(cur))) {
        try {
          await this.app.vault.createFolder(cur)
        } catch (e) {}
      }
    }
  }

  audioAbs(material) {
    const file = String(material.audioFile || '').trim()
    if (!file) return ''
    const rel = `${this.base('listening')}/${file}`
    const basePath = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
    return basePath ? `${basePath}/${rel}` : ''
  }

  async runAlignment(material, { onLog = () => {}, onChild = () => {} } = {}) {
    const audio = this.audioAbs(material)
    if (!audio) throw new Error('这篇没有本地音频：先在 audio 块填入 listening 下的 mp3 路径')
    const scriptRel = `${this.manifest.dir}/asr-align.py`
    if (!(await this.app.vault.adapter.exists(scriptRel))) {
      throw new Error('缺少 asr-align.py：重新构建插件（node obsidian-plugin/build.mjs）')
    }
    const basePath = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
    if (!basePath) throw new Error('当前 vault 不在本地文件系统上，无法运行 ASR')

    const dir = `${this.base('_elc')}/asr`
    await this.ensureDir(dir)
    const tag = String(material.id || 'material').replace(/[^\w-]/g, '_')
    const pfile = `${dir}/paragraphs-${tag}.json`
    const ofile = `${dir}/alignment-${tag}.json`
    const cache = `${dir}/cache`
    await this.app.vault.adapter.write(
      pfile,
      JSON.stringify(material.paragraphs.map((p) => ({ id: p.id, text: p.text }))),
    )
    if (await this.app.vault.adapter.exists(ofile)) {
      try {
        await this.app.vault.adapter.remove(ofile)
      } catch (e) {}
    }

    const cmd = String(this.settings.asrCmd || '').trim()
    const parts = (cmd.match(/(?:[^\s"]+|"[^"]*")+/g) || []).map((x) => x.replace(/"/g, ''))
    if (!parts.length) throw new Error('设置里没填 ASR 命令')
    const abs = (rel) => `${basePath}/${rel}`
    const model = this.settings.asrModel || 'base.en'
    const args = [
      ...parts.slice(1),
      abs(scriptRel),
      '--audio', audio,
      '--paragraphs', abs(pfile),
      '--out', abs(ofile),
      '--cache', abs(cache),
      '--model', model,
      '--language', 'en',
    ]

    const { spawn } = require('child_process')
    onLog(`$ ${cmd} asr-align.py --model ${model}`)
    const env = { ...process.env }
    env.PATH = `/opt/homebrew/bin:/usr/local/bin:${env.PATH || ''}`
    const child = spawn(parts[0], args, { cwd: basePath, env })
    onChild(child)

    const result = await new Promise((resolve, reject) => {
      let stderr = ''
      child.stdout.on('data', (b) => {
        for (const line of String(b).split(/\r?\n/)) if (line.trim()) onLog(line.trim())
      })
      child.stderr.on('data', (b) => {
        const t = String(b)
        stderr = (stderr + t).slice(-2000)
        for (const line of t.split(/\r?\n/)) if (line.trim()) onLog(`! ${line.trim()}`)
      })
      child.on('error', (e) => {
        reject(new Error(`启动失败：${e.message}（检查设置里的 ASR 命令，例如 /opt/homebrew/bin/uv run --with openai-whisper python）`))
      })
      child.on('close', (code, signal) => {
        if (signal) return reject(new Error(`已中止（${signal}）`))
        if (code !== 0) return reject(new Error(stderr.trim() || `ASR 退出码 ${code}`))
        resolve()
      })
    })

    let alignment = {}
    try {
      alignment = JSON.parse(await this.app.vault.adapter.read(ofile))
    } catch (e) {
      throw new Error(`没有生成对齐结果：${e.message}`)
    }
    await this.writeAlignment(material, alignment)
    const lines = Object.values(alignment).reduce((n, arr) => n + arr.length, 0)
    const ok = Object.values(alignment).reduce(
      (n, arr) => n + arr.filter((x) => x.start !== null).length,
      0,
    )
    onLog(`写入 align 块：${lines} 句，其中 ${ok} 句有精确时间`)
    this.library.loadedAt = 0
    return { alignment, total: lines, aligned: ok }
  }

  async writeAlignment(material, alignment) {
    const file = this.app.vault.getAbstractFileByPath(material.path)
    if (!file) throw new Error('找不到材料文件')
    const rows = []
    for (const p of material.paragraphs) {
      for (const l of alignment[String(p.id)] || []) {
        const cell = (v) => String(v === null || v === undefined ? '' : v).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
        rows.push([p.id, cell(l.start), cell(l.end), cell(l.text)])
      }
    }
    const block = [
      '<!-- elc:align -->',
      '| p | start | end | text |',
      '| --- | --- | --- | --- |',
      ...rows.map((r) => `| ${r.join(' | ')} |`),
      '<!-- /elc:align -->',
    ].join('\n')
    let md = await this.app.vault.read(file)
    const re = /<!-- elc:align -->[\s\S]*?<!-- \/elc:align -->/
    if (re.test(md)) md = md.replace(re, block)
    else md = `${md.replace(/\s*$/, '')}\n\n${block}\n`
    await this.app.vault.modify(file, md)
    material.alignment = alignment
    this.library.loadedAt = 0
  }
}

class ElcView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf)
    this.plugin = plugin
    this.mode = 'home'
    this.kind = 'reading'
    this.current = null
    this.loopRange = null
    this.vocabQueue = null
    this._audioHandlers = []
    this.session = null
  }

  getViewType() {
    return VIEW_TYPE
  }

  getDisplayText() {
    return '英语学习中心'
  }

  getIcon() {
    return 'book-open'
  }

  async onOpen() {
    this.root = this.containerEl.children[1]
    this.root.addClass('elc-root')
    this.root.style.userSelect = 'text'
    this.root.style.webkitUserSelect = 'text'
    this.mountSelectionTip()
    this.registerDomEvent(document, 'keydown', (e) => this.onGlobalKey(e))
    await this.render()
  }

  async onClose() {
    this.detachAudio()
    if (this.plugin.audio) this.plugin.audio.pause()
    this.stopVocab()
    if (this.selTip) this.selTip.remove()
    this.selTip = null
  }

  detachAudio() {
    const a = this.plugin.audio
    if (a) for (const [ev, fn] of this._audioHandlers) a.removeEventListener(ev, fn)
    this._audioHandlers = []
  }

  mountSelectionTip() {
    const tip = document.createElement('div')
    tip.className = 'elc-sel-tips'
    tip.style.display = 'none'
    const bV = document.createElement('button')
    bV.className = 'elc-sel-tip'
    bV.textContent = '词条'
    bV.addEventListener('mousedown', (e) => e.preventDefault())
    bV.onclick = () => this.addVocabFromSelection()
    const bC = document.createElement('button')
    bC.className = 'elc-sel-tip'
    bC.textContent = '知识卡片'
    bC.addEventListener('mousedown', (e) => e.preventDefault())
    bC.onclick = () => this.addCardFromSelection()
    tip.appendChild(bV)
    tip.appendChild(bC)
    document.body.appendChild(tip)
    this.selTip = tip
    this.registerDomEvent(document, 'mouseup', () => setTimeout(() => this.updateSelectionTip(), 30))
    this.registerDomEvent(this.root, 'mouseup', () => setTimeout(() => this.updateSelectionTip(), 30))
    this.registerDomEvent(document, 'selectionchange', () => setTimeout(() => this.updateSelectionTip(), 70))
    this.registerDomEvent(this.root, 'scroll', () => this.hideSelectionTip(), true)
  }

  logSelection(info) {
    try {
      const text = String(info.text || '')
      if (!text || text === this._lastSelLog) return
      this._lastSelLog = text
      const fs = require('fs')
      const base = this.app.vault.adapter.getBasePath ? this.app.vault.adapter.getBasePath() : ''
      if (!base) return
      const line = `${new Date().toISOString()} root=${this.root ? this.root.className : '-'} para=${info.para} inRoot=${info.inRoot} len=${text.length} text=${text.slice(0, 40)}\n`
      fs.appendFileSync(`${base}/_elc/selection.log`, line)
    } catch (e) {}
  }

  hideSelectionTip() {
    if (this.selTip) this.selTip.style.display = 'none'
    this.selPayload = null
  }

  updateSelectionTip() {
    const tip = this.selTip
    if (!tip) return
    if (this.suppressTip) return
    if (!this.current) return this.hideSelectionTip()
    const sel = document.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return this.hideSelectionTip()
    const range = sel.getRangeAt(0)
    const nearest = (n) => {
      const node = n && n.nodeType === 3 ? n.parentElement : n
      return node && node.closest ? node.closest(PARA_SELECTOR) : null
    }
    const para = nearest(range.startContainer) || nearest(range.endContainer)
    let text = sel.toString().replace(/\s+/g, ' ').trim()
    text = text.replace(/^[\s\"'“”‘’(]+|[\s\"'“”‘’;,.!?)]+$/g, '').trim()
    this.logSelection({ text, para: !!para, inRoot: !!(para && this.root.contains(para)) })
    if (!para || !this.root.contains(para)) return this.hideSelectionTip()
    if (!text || text.length > 60) return this.hideSelectionTip()
    let rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height) {
      const r0 = range.getClientRects()[0]
      if (r0) rect = r0
    }
    if (!rect.width && !rect.height) return this.hideSelectionTip()
    this.selPayload = { text, context: (para.textContent || '').trim(), para }
    tip.style.display = 'flex'
    tip.style.visibility = 'hidden'
    const tw = tip.offsetWidth || 120
    const th = tip.offsetHeight || 30
    const left = Math.min(window.innerWidth - tw - 8, Math.max(8, rect.left + rect.width / 2 - tw / 2))
    let top = rect.top - th - 8
    const bar = this.root.querySelector('.elc-tools')
    const barBottom = bar ? bar.getBoundingClientRect().bottom : 0
    if (top < 8 || top < barBottom) top = Math.min(window.innerHeight - th - 8, rect.bottom + 8)
    tip.style.left = `${left}px`
    tip.style.top = `${Math.max(8, top)}px`
    tip.style.visibility = 'visible'
  }

  addVocabFromSelection() {
    const payload = this.selPayload
    if (!payload || !this.current) return
    this.hideSelectionTip()
    this.openAddVocab(payload.text, payload.context)
  }

  addCardFromSelection() {
    const payload = this.selPayload
    if (!payload || !this.current) return
    this.hideSelectionTip()
    new KnowledgeCardModal(this.app, this.plugin, this.current, payload.text, payload.context, async () => {
      await this.refreshCurrent()
    }).open()
  }

  sayText(text, lang = 'zh-CN') {
    return new Promise((resolve) => {
      if (!text || typeof speechSynthesis === 'undefined') return resolve()
      try {
        const u = new SpeechSynthesisUtterance(text)
        u.lang = lang
        u.rate = 0.95
        u.onend = () => resolve()
        u.onerror = () => resolve()
        speechSynthesis.speak(u)
        setTimeout(resolve, Math.max(4000, text.length * 260))
      } catch (e) {
        resolve()
      }
    })
  }

  async speakAsync(text, voice) {
    const clean = speakable(text)
    if (!clean) return
    const isEn = String(voice || '').startsWith('en')
    const q = this.vocabQueue
    try {
      const url = await this.plugin.ttsUrl(clean, voice)
      if (this.vocabQueue !== q || q?.paused) return
      const a = new Audio(url)
      this.ttsAudio = a
      await new Promise((res) => {
        a.onended = res
        a.onerror = res
        a.play().catch(res)
      })
      this.ttsAudio = null
      return
    } catch (e) {
      this.ttsAudio = null
    }
    await this.sayText(clean, isEn ? 'en-US' : 'zh-CN')
  }



  playVocabList(list, ui, start = 0) {
    this.stopVocab()
    if (!list.length) return
    const q = { list, i: Math.max(0, start), paused: false, audio: null, ui, run: 0, step: null }
    this.vocabQueue = q
    txt(ui.btn, '暂停')
    ui.btn.addClass('is-on')
    const step = async () => {
      const run = ++q.run
      const alive = () => this.vocabQueue === q && q.run === run && !q.paused
      if (!alive()) return
      if (q.i >= q.list.length) {
        this.stopVocab()
        txt(ui.now, `共 ${q.list.length} 个词条`)
        return
      }
      const item = q.list[q.i]
      txt(ui.now, `${q.i + 1} / ${q.list.length} · ${item.word}`)
      const sayOrigin = this.plugin.settings.vocabSayOrigin !== false
      if (sayOrigin) {
        const a = new Audio(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(item.word)}&type=1`)
        q.audio = a
        await new Promise((res) => {
          a.onended = () => res()
          a.onerror = () => res()
          a.play().catch(() => res())
        })
        if (!alive()) return
      }
      const script = this.plugin.vocabScripts?.[String(item.word || '').toLowerCase()]
      const vZh = this.plugin.settings.ttsVoiceZh || 'zh-CN-XiaoxiaoNeural'
      const vEn = this.plugin.settings.ttsVoiceEn || 'en-GB-SoniaNeural'
      const mobile = Boolean(Platform?.isMobileApp || Platform?.isMobile)
      if (mobile) {
        q.i++
        setTimeout(() => { if (alive()) step() }, 600)
        return
      }
      if (script && (script.zh || script.en)) {
        if (script.zh) await this.speakAsync(script.zh, vZh)
        if (!alive()) return
        if (sayOrigin && script.en) await this.speakAsync(script.en, vEn)
        if (!alive()) return
        if (sayOrigin && script.zh2) await this.speakAsync(script.zh2, vZh)
        if (!alive()) return
      } else {
        if (this.plugin.settings.vocabSayMeaning) {
          const say = [item.pos, item.meaning].filter(Boolean).join('，')
          if (say) await this.speakAsync(say, vZh)
          if (!alive()) return
        }
        if (this.plugin.settings.vocabSayKey) {
          const say = item.note || ''
          if (say) await this.speakAsync(say, vZh)
          if (!alive()) return
        }
      }
      q.i++
      setTimeout(() => { if (alive()) step() }, 300)
    }
    q.step = step
    step()
  }

  stopVocab() {
    const q = this.vocabQueue
    if (q?.audio) {
      q.audio.onended = null
      q.audio.onerror = null
      q.audio.pause()
    }
    if (this.ttsAudio) {
      this.ttsAudio.pause()
      this.ttsAudio = null
    }
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
    if (q?.ui?.btn) {
      txt(q.ui.btn, '播放词条')
      q.ui.btn.removeClass('is-on')
    }
    this.vocabQueue = null
  }

  async refreshCurrent() {
    const it = this.current
    if (!it) return
    const lib = await this.plugin.loadLibrary(true)
    const hit = [...lib.reading, ...lib.listening].find((a) => a.path === it.path)
    if (hit) this.current = hit
    this.keepScroll()
    this.render()
  }

  openAddVocabIn(item, word = '', context = '') {
    if (!item) return
    this.suppressTip = true
    setTimeout(() => (this.suppressTip = false), 500)
    new AddVocabModal(this.app, this.plugin, item, word, context, async () => {
      await this.plugin.loadLibrary(true)
      new Notice(`已加入本篇词条：${word}（下一轮会考到）`)
    }).open()
  }

  // 复习页的浮动面板：跟文章页同一套 `.elc-float` 小窗，只是只有 AI 问答
  renderReviewFloats(it) {
    document.querySelectorAll('.elc-float-stack').forEach((el) => el.remove())
    const stack = document.body.createEl('div', { cls: 'elc-float-stack' })
    this.renderQaFloat(stack, it, { review: true })
  }

  // 关联当前题时要带给 AI 的上下文：拼写题没答之前不能把答案词带进去
  reviewQaContext() {
    const s = this.session
    const q = s && s.quiz ? s.quiz[s.idx] : null
    if (!q) return ''
    const revealed = !!s.answered || q.kind === 'mc'
    const parts = []
    if (revealed && q.word) parts.push(`${q.word}${q.pos ? ` (${q.pos})` : ''}`)
    else if (q.prompt) parts.push(`题干：${q.prompt}`)
    if (q.ctx && q.ctx[0] && q.ctx[0].en) parts.push(`原句：${q.ctx[0].en}`)
    return parts.join('\n')
  }

  // 复习题上手动听单词（拼写题的答案就是这个单词，不给发音）
  async speakWord(text) {
    const word = String(text || '').trim()
    if (!word) return
    const voice = this.plugin.settings.ttsVoiceEn || 'en-GB-SoniaNeural'
    try {
      const url = await this.plugin.ttsUrl(word, voice)
      const a = new Audio(url)
      this.ttsAudio = a
      const clear = () => {
        if (this.ttsAudio === a) this.ttsAudio = null
      }
      a.onended = clear
      a.onerror = clear
      await a.play()
      return
    } catch (e) {
      this.ttsAudio = null
    }
    await this.sayText(word, 'en-US')
  }

  // 当前默认英文音色的中文名，给按钮的 title 用
  spokenVoiceName() {
    const v = this.plugin.settings.ttsVoiceEn || 'en-GB-SoniaNeural'
    const map = {
      'en-GB-SoniaNeural': 'Sonia · 英音女声',
      'en-GB-RyanNeural': 'Ryan · 英音男声',
      'en-US-AriaNeural': 'Aria · 美音女声',
      'en-US-GuyNeural': 'Guy · 美音男声',
    }
    return map[v] || v
  }

  // 复习模式下按设置自动读单词：一题只读一次，重绘不重播
  maybeAutoSpeak() {
    const s = this.session
    if (!s || s.mode !== 'entry' || s.loading) return
    if (!this.plugin.settings.entrySpeak) return
    const q = s.quiz[s.idx]
    // 拼写题的答案就是这个词，不能自动报
    if (!q || q.kind !== 'mc' || !q.word) return
    if (s.spokeIdx === s.idx) return
    s.spokeIdx = s.idx
    this.speakWord(q.word)
  }

  // 键盘：1–4 选选项、Enter 下一题（只在词条复习里，且焦点不在输入框）
  onGlobalKey(e) {
    const s = this.session
    if (!s || s.mode !== 'entry' || this.mode !== 'session') return
    // 只在复习页是当前活动页时接管按键，别抢别的标签页的输入
    if (this.app.workspace.activeLeaf && this.app.workspace.activeLeaf !== this.leaf) return
    const el = e.target
    const tag = (el && el.tagName) || ''
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Enter') {
      if (!s.answered || s.loading) return
      e.preventDefault()
      this.nextEntry()
      return
    }
    if (s.answered || s.loading || s.picked) return
    const i = ['1', '2', '3', '4'].indexOf(e.key)
    if (i < 0) return
    const q = s.quiz[s.idx]
    if (!q || q.kind !== 'mc' || !q.options || !q.options[i]) return
    e.preventDefault()
    const id = 'ABCD'[i]
    s.picked = id
    this.settleEntry(id === q.answer)
  }

  nextEntry() {
    const s = this.session
    if (!s) return
    s.idx += 1
    s.picked = null
    s.answered = null
    s.typed = ''
    this.keepScroll()
    this.render()
  }

  openAddVocab(word = '', context = '') {
    const it = this.current
    if (!it) return
    this.suppressTip = true
    setTimeout(() => (this.suppressTip = false), 500)
    new AddVocabModal(this.app, this.plugin, it, word, context, () => this.refreshCurrent()).open()
  }

  keepScroll() {
    const root = this.root
    if (!root) return
    const b = root.querySelector('.elc-body')
    this._scrollKeep = { body: b ? b.scrollTop : 0, root: root.scrollTop || 0 }
  }

  async render() {
    document.querySelectorAll('.elc-float-stack').forEach((el) => el.remove())
    const root = this.root
    if (!root) return
    const keepTop = this._scrollKeep
    this._scrollKeep = null
    const restore = () => {
      if (!keepTop) return
      const apply = () => {
        const b = root.querySelector('.elc-body')
        if (b) b.scrollTop = keepTop.body
        root.scrollTop = keepTop.root
      }
      apply()
      requestAnimationFrame(apply)
      setTimeout(apply, 50)
    }
    this.detachAudio()
    this.stopVocab()
    this.audioStopAt = null
    this.curRow = null
    this.follow = true
    root.empty()
    const head = root.createEl('div', { cls: 'elc-head' })
    const title = head.createEl('div', { cls: 'elc-title', text: '英语学习中心' })
    title.onclick = () => this.go('home')
    const refresh = head.createEl('button', { cls: 'elc-icon-btn', text: '↻' })
    refresh.title = '重新读取 Markdown'
    refresh.onclick = async () => {
      await this.plugin.loadLibrary(true)
      this.render()
    }

    const body = root.createEl('div', { cls: 'elc-body' })

    if (this.mode === 'article' || this.mode === 'listen') {
      await this.renderDetail(body)
      restore()
      return
    }

    if (this.mode === 'session') {
      await this.renderSession(body)
      restore()
      return
    }

    const tabs = body.createEl('div', { cls: 'elc-tabs' })
    for (const [id, label] of [
      ['home', '首页'],
      ['reading', '阅读'],
      ['listening', '听力'],
      ['cards', '卡片'],
      ['review', '复习'],
    ]) {
      const t = tabs.createEl('button', { cls: 'elc-tab', text: label })
      if (this.mode === id) t.addClass('is-on')
      t.onclick = () => this.go(id)
    }
    if (this.mode === 'home') await this.renderHome(body)
    else if (this.mode === 'review') await this.renderReview(body)
    else if (this.mode === 'cards') await this.renderCards(body)
    else await this.renderList(body, this.mode)
    restore()
  }

  go(mode) {
    this.mode = mode
    this.current = null
    if (mode !== 'session') this.session = null
    if (this.plugin.audio) this.plugin.audio.pause()
    this.stopVocab()
    this.render()
  }

  openItem(kind, item) {
    this.kind = kind
    this.current = item
    this.mode = kind === 'listening' ? 'listen' : 'article'
    this.render()
  }

  async renderHome(body) {
    const lib = await this.plugin.loadLibrary()
    await this.plugin.loadVocabScripts()

    const actions = body.createEl('div', { cls: 'elc-home-actions' })
    const impBtn = actions.createEl('button', { cls: 'elc-tab elc-import-btn', text: '+ 导入材料' })
    impBtn.onclick = () =>
      new ImportModal(this.app, this.plugin, 'reading', async (path) => {
        const next = await this.plugin.loadLibrary(true)
        const hit = [...next.reading, ...next.listening].find((a) => a.path === path)
        if (hit) this.openItem(hit.type === 'listening' ? 'listening' : 'reading', hit)
      }).open()
    actions.createEl('span', { cls: 'elc-home-hint', text: '导入会在这个目录里生成一个 Markdown' })

    const queue = await this.plugin.reviewQueue()
    const learnedCount = queue.due.length + queue.later.length + queue.archived.length
    const stats = body.createEl('div', { cls: 'elc-stats' })
    for (const [n, label] of [
      [lib.reading.length, '阅读'],
      [lib.listening.length, '听力'],
      [learnedCount, '已学习'],
      [queue.due.length, '今日待复习'],
    ]) {
      const c = stats.createEl('div', { cls: 'elc-stat' })
      c.createEl('b', { text: String(n) })
      c.createEl('span', { text: label })
    }

    const reviewCard = body.createEl('div', { cls: 'elc-review-card' })
    const rcMain = reviewCard.createEl('div', { cls: 'elc-review-main' })
    rcMain.createEl('b', {
      text: queue.due.length ? `今日复习 · ${queue.dueEntries} 条词条到期` : '今天没有到期词条',
    })
    rcMain.createEl('span', {
      cls: 'elc-review-sub',
      text: queue.due.length
        ? `${queue.due.length} 篇里有到期词条，按 1/3/7/15/30/60 天间隔逐条升级`
        : queue.later.length
          ? `还有 ${queue.later.length} 篇在复习队列里`
          : '读完一篇，在文章底部点「标记为已学习」就会进入复习队列',
    })
    if (queue.due.length) {
      const go = reviewCard.createEl('button', { cls: 'elc-btn is-on', text: '开始复习' })
      go.onclick = () => this.startEntrySession(queue.due[0].item)
    } else if (queue.fresh.length) {
      const go = reviewCard.createEl('button', { cls: 'elc-btn', text: '去看未学习' })
      go.onclick = () => this.renderList(body, 'reading')
    }

    const sources = [...lib.reading, ...lib.listening]
      .filter((it) => (it.vocab || []).length)
      .map((it) => ({
        path: it.path,
        label: `${it.seq ? `${it.seq} · ` : ''}${it.title}（${it.vocab.length}）`,
        items: it.vocab,
      }))
    const allVocab = []
    const seen = new Set()
    for (const s of sources) {
      for (const v of s.items) {
        const k = String(v.word || '').toLowerCase()
        if (!k || seen.has(k)) continue
        seen.add(k)
        allVocab.push(v)
      }
    }
    if (allVocab.length) {
      const card = body.createEl('div', { cls: 'elc-vplayer' })
      const row = card.createEl('div', { cls: 'elc-vplayer-row' })
      const btn = row.createEl('button', { cls: 'elc-tab elc-import-btn', text: '播放词条' })
      const sel = row.createEl('select', { cls: 'elc-select' })
      const opt = (val, label) => {
        const n = document.createElement('option')
        n.value = val
        n.textContent = label
        sel.appendChild(n)
      }
      opt('__all', `全部（${allVocab.length}）`)
      for (const s of sources) opt(s.path, s.label)
      const now = card.createEl('div', { cls: 'elc-vplayer-now', text: `共 ${allVocab.length} 个词条` })
      const opts = card.createEl('div', { cls: 'elc-vplayer-opts' })
      const check = (label, key) => {
        const wrap = opts.createEl('label', { cls: 'elc-skip' })
        const box = wrap.createEl('input', { type: 'checkbox' })
        box.checked = !!this.plugin.settings[key]
        wrap.createEl('span', { text: label })
        box.onchange = async () => {
          this.plugin.settings[key] = box.checked
          await this.plugin.saveSettings()
        }
      }
      check('念原文', 'vocabSayOrigin')
      check('读释义', 'vocabSayMeaning')
      check('读雅思重点', 'vocabSayKey')
      const editScript = opts.createEl('button', { cls: 'elc-btn', text: '编辑朗读稿' })
      editScript.onclick = () => {
        this.stopVocab()
        new ScriptModal(this.app, this.plugin, list()).open()
      }
      const hasScripts = Object.keys(this.plugin.vocabScripts || {}).length > 0
      const genBtn = opts.createEl('button', { cls: 'elc-btn', text: hasScripts ? '重新生成朗读稿' : '生成朗读稿' })
      genBtn.onclick = async () => {
        if (!this.plugin.settings.aiKey) {
          new Notice('先在设置里填 AI Key')
          return
        }
        genBtn.disabled = true
        const sentences = [...lib.reading, ...lib.listening].flatMap((a) => a.sentenceTranslations || [])
        try {
          await this.plugin.generateVocabScripts(allVocab, (m) => txt(genBtn, m), { force: true })
          new Notice('朗读稿已重新生成')
        } catch (e) {
          const why = String(e?.message || e).slice(0, 80)
          try {
            const n = await this.plugin.buildLocalScripts(allVocab, sentences)
            new Notice(`AI 不可用（${why}），已用本地模板补 ${n} 条，可直接编辑或明天再试`)
          } catch (e2) {
            new Notice(`生成失败：${why}`)
          }
        } finally {
          genBtn.disabled = false
          txt(genBtn, hasScripts ? '重新生成朗读稿' : '生成朗读稿')
        }
      }
      const list = () => (sel.value === '__all' ? allVocab : (sources.find((s) => s.path === sel.value)?.items || []))
      btn.onclick = () => {
        const q = this.vocabQueue
        if (q && !q.paused) {
          q.paused = true
          q.run++
          q.audio?.pause()
          if (this.ttsAudio) {
            this.ttsAudio.pause()
            this.ttsAudio = null
          }
          if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
          txt(btn, '继续')
          btn.removeClass('is-on')
          return
        }
        if (q && q.paused) {
          q.paused = false
          txt(btn, '暂停')
          btn.addClass('is-on')
          q.step?.()
          return
        }
        this.playVocabList(list(), { btn, now })
      }
      sel.onchange = () => {
        this.stopVocab()
        txt(now, `共 ${list().length} 个词条`)
      }
    }

    const recent = [...lib.reading, ...lib.listening]
      .sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
      .slice(0, 3)
    body.createEl('div', { cls: 'elc-sec-title', text: '最近新增' })
    if (!recent.length) {
      body.createEl('div', { cls: 'elc-empty', text: '还没有材料，点上方「导入材料」开始' })
    }
    for (const it of recent) {
      const kind = it.type === 'listening' || String(it.path).startsWith(`${this.plugin.base('听力')}/`) ? 'listening' : 'reading'
      const card = body.createEl('div', { cls: 'elc-card' })
      titleNode(card, it, 'elc-card-title')
      card.createEl('div', {
        cls: 'elc-card-meta',
        text: `${kind === 'listening' ? '听力' : '阅读'} · ${it.paragraphs.length} 段 · ${it.vocab.length} 词条`,
      })
      card.onclick = () => this.openItem(kind, it)
    }
    body.createEl('div', { cls: 'elc-foot', text: '材料来自 vault 里的 Markdown；词条表手改即生效。' })
  }

  async renderList(body, kind) {
    const lib = await this.plugin.loadLibrary()
    const order = this.plugin.settings.sortOrder === 'asc' ? 'asc' : 'desc'
    const items = sortItems(kind === 'reading' ? lib.reading : lib.listening, order)
    const progress = await this.plugin.loadProgress()

    const bar = body.createEl('div', { cls: 'elc-list-bar' })
    bar.createEl('span', { cls: 'elc-list-count', text: `${items.length} 篇` })
    const sbtn = bar.createEl('button', {
      cls: 'elc-sort-btn' + (order === 'desc' ? ' is-on' : ''),
      text: order === 'desc' ? '序号 ↓ 倒序' : '序号 ↑ 正序',
    })
    sbtn.onclick = async () => {
      this.plugin.settings.sortOrder = order === 'desc' ? 'asc' : 'desc'
      await this.plugin.saveSettings()
      this.render()
    }

    for (const it of items) {
      const card = body.createEl('div', { cls: 'elc-card' })
      const rec = progress.items[this.plugin.progressKey(it)]
      const state = this.plugin.reviewState(rec)
      const head = card.createEl('div', { cls: 'elc-card-head' })
      titleNode(head, it, 'elc-card-title')
      head.createEl('span', { cls: `elc-dot is-${state}`, title: stateLabel(state, rec) })
      const meta =
        kind === 'reading'
          ? `${it.paragraphs.length} 段 · ${it.vocab.length} 词条 · ${it.translations.length} 段译文`
          : `${it.paragraphs.length} 段 · ${it.vocab.length} 词条 · ${it.audioFile ? '有音频' : '无音频'} · ${Object.values(it.alignment).flat().filter((l) => l.start !== null).length} 句时间戳`
      card.createEl('div', { cls: 'elc-card-meta', text: meta })
      if (state !== 'new') {
        card.createEl('div', { cls: 'elc-card-state', text: stateLabel(state, rec) })
      }
      card.onclick = () => this.openItem(kind, it)
    }
    if (!items.length) body.createEl('div', { cls: 'elc-empty', text: '还没有材料' })
  }

  async renderDetail(body) {
    const it = this.current
    if (!it) return this.go('home')
    const bar = body.createEl('div', { cls: 'elc-detail-bar' })
    const back = bar.createEl('button', { cls: 'elc-icon-btn', text: '‹' })
    back.onclick = () => this.go(this.kind === 'listening' ? 'listening' : 'reading')
    const path = bar.createEl('div', { cls: 'elc-path', text: it.path })
    path.onclick = () => this.app.workspace.openLinkText(it.path, '', false)

    titleNode(body, it, 'elc-detail-title')
    body.createEl('div', { cls: 'elc-detail-src', text: `${it.source === 'not-provided' ? 'Section' : it.source} · ${it.paragraphs.length} 段` })

    if (this.kind === 'listening') await this.renderPlayer(body, it)

    const tools = body.createEl('div', { cls: 'elc-tools' })
    const zhBtn = tools.createEl('button', { cls: 'elc-btn', text: this.plugin.settings.showZh ? '隐藏译文' : '显示译文' })
    zhBtn.onclick = async () => {
      this.plugin.settings.showZh = !this.plugin.settings.showZh
      await this.plugin.saveSettings()
      this.render()
    }
    const genBtn = tools.createEl('button', { cls: 'elc-btn', text: it.translations.length ? '更新译文' : '生成译文' })
    genBtn.onclick = async () => {
      if (!this.plugin.settings.aiKey) {
        new Notice('先在设置里填 AI Key')
        return
      }
      const label = genBtn.textContent
      genBtn.disabled = true
      it.translations = []
      try {
        await this.plugin.aiRunPipeline(it, { onProgress: (m) => txt(genBtn, m) })
        const md = toMarkdown(it, { type: this.kind === 'listening' ? 'listening' : 'reading', audioFile: it.audioFile || '' })
        await this.app.vault.adapter.write(it.path, md)
        await this.refreshCurrent()
        new Notice('译文已写入 Markdown')
      } catch (e) {
        new Notice(`生成译文失败：${e.message || e}`)
        txt(genBtn, label)
      } finally {
        genBtn.disabled = false
      }
    }
    const pickBtn = tools.createEl('button', { cls: 'elc-btn', text: 'AI 挑词' })
    pickBtn.title = '分段调用模型挑重点词，写回本页词条表'
    pickBtn.onclick = () => {
      if (!this.plugin.settings.aiKey) {
        new Notice('先在设置里填 AI Key')
        return
      }
      new AiVocabModal(this.app, this.plugin, it, this.kind === 'listening' ? 'listening' : 'reading', () => this.refreshCurrent()).open()
    }
    const quizBtn = tools.createEl('button', { cls: 'elc-btn', text: it.quiz?.length ? `记忆题 ${it.quiz.length} · 重新生成` : '生成记忆题' })
    quizBtn.title = 'AI 生成 8 道记忆题（服务词条与重难点），和本卷雅思原题完全分开'
    quizBtn.onclick = async () => {
      quizBtn.disabled = true
      txt(quizBtn, '出题中…')
      try {
        const quiz = await this.plugin.aiQuiz(it, 8)
        if (quiz.length < 4) throw new Error('题目太少，换个模型再试')
        await this.plugin.saveQuiz(it, quiz)
        new Notice(`已生成 ${quiz.length} 道题`)
        await this.refreshCurrent()
      } catch (e) {
        new Notice(`出题失败：${String(e?.message || e).slice(0, 80)}`)
      } finally {
        quizBtn.disabled = false
      }
    }
    if (this.kind === 'listening' && it.audioFile && hasNode()) {
      const hasAlign = Object.values(it.alignment || {}).some((arr) => arr.some((l) => l.start !== null))
      const alignBtn = tools.createEl('button', { cls: 'elc-btn', text: hasAlign ? '重新对齐' : '自动对齐' })
      alignBtn.title = 'whisper 识别音频 → 与原文句子对齐 → 写回 align 块'
      alignBtn.onclick = () => new AlignModal(this.app, this.plugin, it, () => this.refreshCurrent()).open()
    }

    const snSeq = []
    if (this.kind === 'listening' && it.alignment) {
      for (const p of it.paragraphs) for (const l of it.alignment[String(p.id)] || []) snSeq.push(l)
    }
    const snStop = new Map()
    snSeq.forEach((l, i) => {
      if (!Number.isFinite(l.end)) return
      const next = snSeq[i + 1]
      const cap = next && Number.isFinite(next.start) ? next.start - 0.05 : Infinity
      snStop.set(l, Math.max(l.end + 0.1, Math.min(l.end + 0.6, cap)))
    })

    for (const p of it.paragraphs) {
      const block = body.createEl('div', { cls: 'elc-para' })

      if (this.kind === 'listening' && it.alignment?.[String(p.id)]) {
        const sns = block.createEl('div', { cls: 'elc-sns' })
        for (const line of it.alignment[String(p.id)]) {
          const row = sns.createEl('div', { cls: 'elc-sn-row' })
          if (line.start !== null && line.end !== null) {
            const t = row.createEl('button', { cls: 'elc-sn-time', text: fmt(line.start) })
            const stopAt = snStop.get(line)
            t.onclick = () => this.seek(line.start, line.end, stopAt)
            const st = row.createEl('span', { cls: 'elc-sn-text' })
            paintVocab(st, line.text, it.vocab, (v) => new WordModal(this.app, this.plugin, v, it.title, it, () => this.refreshCurrent()).open())
            row.dataset.start = String(line.start)
            row.dataset.end = String(line.end)
            row.onclick = (e) => {
              if (e.target.closest?.('button, .elc-vocab-hit')) return
              if (window.getSelection()?.toString().trim()) return
              this.seek(line.start, line.end, stopAt)
            }
          } else {
            row.createEl('span', { cls: 'elc-sn-text is-dim', text: line.text })
          }
        }
      } else {
        const pt = block.createEl('div', { cls: 'elc-para-text' })
        paintVocab(pt, p.text, it.vocab, (v) => new WordModal(this.app, this.plugin, v, it.title, it, () => this.refreshCurrent()).open())
      }

      const zh = it.translations.find((t) => String(t.paragraphId) === String(p.id))
      if (this.plugin.settings.showZh && zh?.zh) {
        const zhEl = block.createEl('div', { cls: 'elc-para-zh' })
        const zhText = zhEl.createEl('span', { cls: 'elc-para-zh-text', text: zh.zh })
        const redo = zhEl.createEl('button', { cls: 'elc-para-zh-redo', text: '↻ 重译' })
        redo.title = '只重新翻译这一段并写回文件'
        redo.onclick = async () => {
          if (redo.hasClass('is-busy')) return
          redo.addClass('is-busy')
          txt(redo, '重译中…')
          try {
            txt(zhText, await this.plugin.retranslateParagraph(it, p))
            new Notice(`第 ${p.id} 段已重译`)
          } catch (e) {
            new Notice(`重译失败：${(e && e.message) || e}`)
          } finally {
            redo.removeClass('is-busy')
            txt(redo, '↻ 重译')
          }
        }
      }
    }



    await this.renderLearnBlock(body, it)
    this.renderFloats(body, it)
  }

  qaThread(it) {
    this._qa = this._qa || new Map()
    const key = it.path || it.title || 'x'
    if (!this._qa.has(key)) this._qa.set(key, [])
    return this._qa.get(key)
  }

  collapseOtherFloats(panel) {
    const stack = panel.parentElement
    if (!stack) return
    const s = this.plugin.settings
    for (const el of stack.querySelectorAll('.elc-float')) {
      if (el === panel) continue
      el.addClass('is-collapsed')
      const k = el.dataset.kind
      if (k === 'vocab') s.vocabCollapsed = true
      else if (k === 'cards') s.cardsCollapsed = true
      else if (k === 'qa') s.qaCollapsed = true
      else if (k === 'notes') s.notesCollapsed = true
    }
    this.plugin.saveSettings()
  }

  renderFloats(host, it) {
    document.querySelectorAll('.elc-float-stack').forEach((el) => el.remove())
    const stack = document.body.createEl('div', { cls: 'elc-float-stack' })
    this.renderVocabFloat(stack, it)
    this.renderCardsFloat(stack, it)
    this.renderQaFloat(stack, it)
    this.renderNotesFloat(stack, it)
    // 同一时间只留一个展开
    const panels = [...stack.querySelectorAll('.elc-float')]
    const opened = panels.find((p) => !p.hasClass('is-collapsed'))
    if (opened) {
      for (const p of panels) if (p !== opened) p.addClass('is-collapsed')
      this.collapseOtherFloats(opened)
    }
  }

  renderVocabFloat(stack, it) {
    const s = this.plugin.settings
    const panel = stack.createEl('div', { cls: 'elc-float elc-vocabfloat' })
    panel.dataset.kind = 'vocab'
    if (s.vocabCollapsed !== false) panel.addClass('is-collapsed')

    const head = panel.createEl('div', { cls: 'elc-notes-head' })
    const label = head.createEl('div', { cls: 'elc-notes-label' })
    label.createEl('b', { text: '本篇词条' })
    label.createEl('span', { cls: 'elc-notes-state', text: String(it.vocab.length) })

    const box = panel.createEl('div', { cls: 'elc-notes-body' })
    const add = box.createEl('button', { cls: 'elc-btn elc-vocab-add', text: '＋ 添加词条' })
    add.onclick = (e) => {
      e.stopPropagation()
      this.plugin.settings.vocabCollapsed = false
      this.plugin.saveSettings()
      this.openAddVocab('', '')
    }
    const grid = box.createEl('div', { cls: 'elc-chips' })
    for (const v of it.vocab) {
      const chip = grid.createEl('button', { cls: 'elc-chip' })
      const chipHead = chip.createEl('div', { cls: 'elc-chip-head' })
      chipHead.createEl('b', { text: v.word })
      if (v.phonetic) chipHead.createEl('i', { cls: 'elc-chip-ipa', text: v.phonetic })
      chip.createEl('span', { text: shortGloss(v.meaning) })
      chip.onclick = (e) => {
        e.stopPropagation()
        new WordModal(this.app, this.plugin, v, it.title, it, () => this.refreshCurrent()).open()
      }
    }
    if (!it.vocab.length) box.createEl('div', { cls: 'elc-empty', text: '这篇还没有词条' })

    const setFold = async (collapsed) => {
      panel.toggleClass('is-collapsed', collapsed)
      this.plugin.settings.vocabCollapsed = collapsed
      if (!collapsed) this.collapseOtherFloats(panel)
      await this.plugin.saveSettings()
    }
    head.onclick = (e) => {
      if (e.target.closest?.('button')) return
      setFold(!panel.hasClass('is-collapsed'))
    }
  }

  renderCardsFloat(stack, it) {
    const s = this.plugin.settings
    const panel = stack.createEl('div', { cls: 'elc-float elc-cardsfloat' })
    panel.dataset.kind = 'cards'
    if (s.cardsCollapsed !== false) panel.addClass('is-collapsed')

    const head = panel.createEl('div', { cls: 'elc-notes-head' })
    const label = head.createEl('div', { cls: 'elc-notes-label' })
    label.createEl('b', { text: '知识卡片' })
    label.createEl('span', { cls: 'elc-notes-state', text: String((it.cards || []).length) })

    const box = panel.createEl('div', { cls: 'elc-notes-body' })
    const add = box.createEl('button', { cls: 'elc-btn elc-cards-add', text: '＋ 添加知识卡片' })
    add.onclick = (e) => {
      e.stopPropagation()
      this.plugin.settings.cardsCollapsed = false
      this.plugin.saveSettings()
      new KnowledgeCardModal(this.app, this.plugin, it, '', '', async () => {
        await this.refreshCurrent()
      }).open()
    }

    const list = box.createEl('div', { cls: 'elc-kc-list elc-kc-float-list' })
    for (const c of it.cards || []) {
      const row = list.createEl('div', { cls: 'elc-kc-card' })
      const top = row.createEl('div', { cls: 'elc-kc-top' })
      top.createEl('b', { cls: 'elc-kc-phrase', text: c.phrase })
      if (c.question) row.createEl('div', { cls: 'elc-kc-q', text: c.question })
      row.onclick = () =>
        new KnowledgeCardModal(this.app, this.plugin, it, c.phrase, c.context || '', async () => {
          await this.refreshCurrent()
        }, c).open()
    }
    if (!(it.cards || []).length) {
      const hint = box.createEl('div', { cls: 'elc-notes-hint', text: '认识但不会用的表达' })
      hint.title = '选中正文后点浮条「+ 知识卡片」也能加'
    }

    const setFold = async (collapsed) => {
      panel.toggleClass('is-collapsed', collapsed)
      this.plugin.settings.cardsCollapsed = collapsed
      if (!collapsed) this.collapseOtherFloats(panel)
      await this.plugin.saveSettings()
    }
    head.onclick = (e) => {
      if (e.target.closest?.('button')) return
      setFold(!panel.hasClass('is-collapsed'))
    }
  }

  renderQaFloat(stack, it, opts = {}) {
    const s = this.plugin.settings
    const review = !!opts.review
    const panel = stack.createEl('div', { cls: 'elc-float elc-qa' })
    panel.dataset.kind = 'qa'
    if (s.qaCollapsed) panel.addClass('is-collapsed')

    const head = panel.createEl('div', { cls: 'elc-notes-head' })
    const label = head.createEl('div', { cls: 'elc-notes-label' })
    label.createEl('b', { text: 'AI 快速问答' })
    const state = label.createEl('span', { cls: 'elc-notes-state', text: '' })

    const box = panel.createEl('div', { cls: 'elc-notes-body' })
    const thread = box.createEl('div', { cls: 'elc-qa-thread is-hidden' })
    const chip = box.createEl('div', { cls: 'elc-qa-chip is-hidden' })
    // 复习页：默认不带当前题，可以手动打开「关联当前题」
    let linkRow = null
    if (review) {
      linkRow = box.createEl('div', { cls: 'elc-qa-linkrow' })
      const lb = linkRow.createEl('button', {
        cls: `elc-qa-link${s.qaLinked ? ' is-on' : ''}`,
        text: s.qaLinked ? '关联当前题：开' : '关联当前题：关',
      })
      lb.title = '打开后提问会带上当前这道题的单词、词性与原句'
      lb.onclick = async (e) => {
        e.stopPropagation()
        this.plugin.settings.qaLinked = !this.plugin.settings.qaLinked
        await this.plugin.saveSettings()
        this.keepScroll()
        this.render()
      }
      const note = linkRow.createEl('span', { cls: 'elc-qa-linknote', text: '' })
      note.setText(s.qaLinked ? this.reviewQaContext() || '（当前没有题目）' : '')
    }
    const wrap = box.createEl('div', { cls: 'elc-qa-inputwrap' })
    const input = wrap.createEl('textarea', { cls: 'elc-qa-input' })
    input.rows = 2
    input.placeholder = '问点什么…（⌘/Ctrl + Enter 发送）'
    const send = wrap.createEl('button', { cls: 'elc-btn is-on elc-qa-send', text: '问' })
    // 复习页每答一题都会重绘，把没发出去的草稿和焦点接回来
    const draftKey = it.path || it.title || 'x'
    if (this._qaDraft && this._qaDraft.key === draftKey) input.value = this._qaDraft.text
    input.oninput = () => {
      this._qaDraft = { key: draftKey, text: input.value }
    }
    if (this._qaFocusKey === draftKey) {
      setTimeout(() => {
        input.focus()
        const n = input.value.length
        try {
          input.setSelectionRange(n, n)
        } catch (e) {}
      }, 0)
    }
    input.addEventListener('focus', () => {
      this._qaFocusKey = draftKey
    })
    input.addEventListener('blur', () => {
      if (this._qaFocusKey === draftKey) this._qaFocusKey = ''
    })

    const setFold = async (collapsed) => {
      panel.toggleClass('is-collapsed', collapsed)
      this.plugin.settings.qaCollapsed = collapsed
      if (!collapsed) this.collapseOtherFloats(panel)
      await this.plugin.saveSettings()
    }
    head.onclick = (e) => {
      if (e.target.closest?.('button')) return
      setFold(!panel.hasClass('is-collapsed'))
    }

    const renderChip = () => {
      const v = this._qaSel || ''
      chip.toggleClass('is-hidden', !v)
      chip.empty()
      if (!v) return
      const t = chip.createEl('span', { cls: 'elc-qa-chip-text', text: `带上选中：${v.slice(0, 40)}${v.length > 40 ? '…' : ''}` })
      t.title = v
      const x = chip.createEl('button', { cls: 'elc-notes-fold', text: '×' })
      x.onclick = () => {
        this._qaSel = ''
        renderChip()
      }
    }

    const renderThread = () => {
      const list = this.qaThread(it)
      thread.empty()
      thread.toggleClass('is-hidden', !list.length)
      for (const c of list) {
        const item = thread.createEl('div', { cls: 'elc-qa-item' })
        const q = item.createEl('div', { cls: 'elc-qa-q' })
        if (c.sel) q.createEl('span', { cls: 'elc-qa-ref', text: `「${c.sel.slice(0, 26)}${c.sel.length > 26 ? '…' : ''}」` })
        q.createEl('span', { text: c.q })
        const a = item.createEl('div', { cls: 'elc-qa-a' })
        if (c.err) a.createEl('div', { cls: 'elc-qa-err', text: `出错了：${c.err}` })
        else if (!c.a) a.createEl('div', { cls: 'elc-qa-wait', text: '思考中…' })
        else MarkdownRenderer.render(this.app, c.a, a, it.path || '', this).catch(() => a.setText(c.a))
      }
      thread.scrollTop = thread.scrollHeight
    }

    const ask = async () => {
      const q = input.value.trim()
      if (!q) return
      if (!this.plugin.settings.aiKey) return new Notice('先在设置里填 API Key 与模型')
      const list = this.qaThread(it)
      // 复习页只有打开「关联当前题」才带上下文，否则当普通提问
      const sel = review ? (this.plugin.settings.qaLinked ? this.reviewQaContext() : '') : this._qaSel || ''
      const entry = { q, a: '', err: '', sel }
      list.push(entry)
      input.value = ''
      if (this._qaDraft && this._qaDraft.key === draftKey) this._qaDraft = { key: draftKey, text: '' }
      this._qaSel = ''
      renderChip()
      renderThread()
      send.disabled = true
      txt(state, '思考中…')
      try {
        entry.a = await this.plugin.quickAsk(it, q, { selection: entry.sel, history: list.slice(0, -1) })
        txt(state, '')
      } catch (e) {
        entry.err = String((e && e.message) || e)
        txt(state, '出错了')
      } finally {
        send.disabled = false
        renderThread()
      }
    }

    send.onclick = ask
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        ask()
      }
    })

    // 划词后点面板：鼠标按下这一刻原生选中还在，先记下来
    stack.addEventListener(
      'pointerdown',
      () => {
        const sel = String(window.getSelection() || '').trim()
        if (sel.length > 1 && sel.length < 300) {
          this._qaSel = sel
          renderChip()
        }
      },
      true,
    )

    renderThread()
    renderChip()
  }

  renderNotesFloat(stack, it) {
    const panel = stack.createEl('div', { cls: 'elc-float elc-notes-float' })
    panel.dataset.kind = 'notes'
    if (this.plugin.settings.notesCollapsed) panel.addClass('is-collapsed')

    const head = panel.createEl('div', { cls: 'elc-notes-head' })
    const label = head.createEl('div', { cls: 'elc-notes-label' })
    label.createEl('b', { text: '我的笔记' })
    const state = label.createEl('span', { cls: 'elc-notes-state', text: it.notes ? '已保存' : '' })

    const box = panel.createEl('div', { cls: 'elc-notes-body' })
    box.createEl('div', {
      cls: 'elc-notes-hint',
      text: '只存本篇 Markdown，不发给模型',
    })
    const ta = box.createEl('textarea', { cls: 'elc-notes-input' })
    ta.placeholder = '随手记…'
    ta.value = it.notes || ''
    ta.rows = 12

    const setFold = async (collapsed) => {
      panel.toggleClass('is-collapsed', collapsed)
      this.plugin.settings.notesCollapsed = collapsed
      if (!collapsed) this.collapseOtherFloats(panel)
      await this.plugin.saveSettings()
    }
    head.onclick = (e) => {
      if (e.target.closest?.('button')) return
      setFold(!panel.hasClass('is-collapsed'))
    }
    let timer = null
    let saving = false
    let dirty = false
    const flush = async () => {
      if (saving) return
      saving = true
      dirty = false
      txt(state, '保存中…')
      try {
        await this.plugin.saveNotes(it, ta.value)
        txt(state, '已保存')
      } catch (e) {
        txt(state, '保存失败')
      } finally {
        saving = false
        if (dirty) flush()
      }
    }
    const queue = () => {
      dirty = true
      txt(state, '未保存')
      clearTimeout(timer)
      timer = setTimeout(flush, 700)
    }
    ta.addEventListener('input', queue)
    ta.addEventListener('blur', () => {
      clearTimeout(timer)
      if (dirty) flush()
    })
  }

  async renderLearnBlock(body, it) {
    const rec = await this.plugin.progressOf(it)
    const state = this.plugin.reviewState(rec)
    const box = body.createEl('div', { cls: 'elc-learn' })
    if (state === 'new') {
      const hint = box.createEl('div', { cls: 'elc-learn-hint', text: '读完了？标记后进入复习队列——考的是本篇词条，不是文章理解。' })
      hint.addClass('elc-learn-sub')
      const btn = box.createEl('button', { cls: 'elc-btn is-on elc-learn-btn', text: '✓ 标记为已学习' })
      btn.onclick = async () => {
        await this.plugin.setLearned(it, true)
        new Notice(`已加入复习队列：${(it.vocab || []).length} 条词条，今天可开始`)
        this.keepScroll()
        this.render()
      }
      return
    }
    const stats = await this.plugin.entryStats(it, true)
    const info = box.createEl('div', { cls: 'elc-learn-row' })
    info.createEl('b', { text: state === 'archived' ? '已归档' : '已学习' })
    info.createEl('span', {
      cls: 'elc-learn-sub',
      text: [
        rec.learnedAt ? `学习于 ${fmtDay(rec.learnedAt)}` : '',
        `词条 ${stats.total}`,
        stats.due ? `今日到期 ${stats.due}` : stats.done >= stats.total && stats.total ? '词条已全部归档' : stats.next ? `下次 ${fmtDay(new Date(stats.next).toISOString())}` : '',
        stats.done ? `归档 ${stats.done}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    })
    const acts = box.createEl('div', { cls: 'elc-learn-acts' })
    if (stats.total) {
      const go = acts.createEl('button', {
        cls: 'elc-btn is-on',
        text: stats.due
          ? `复习本篇词条 · 到期 ${stats.due} / 共 ${stats.total}`
          : `复习本篇词条 · ${stats.total} 条`,
      })
      go.title = '按词条出题：英→中、中→英拼写、搭配补全、看句填词'
      go.onclick = () => this.startEntrySession(it)
    }
    if ((it.quiz || []).length) {
      const deep = acts.createEl('button', { cls: 'elc-btn', text: `精读理解题 ${it.quiz.length}` })
      deep.title = '整篇文章的理解题，不参与词条排期'
      deep.onclick = () => this.startSession(it)
    }
    const undo = acts.createEl('button', { cls: 'elc-btn', text: '撤销已学习' })
    undo.onclick = async () => {
      await this.plugin.setLearned(it, false)
      new Notice('已撤销学习状态（词条进度保留）')
      this.keepScroll()
      this.render()
    }
  }

  async renderCards(body) {
    const lib = await this.plugin.loadLibrary()
    const rows = []
    for (const it of [...lib.reading, ...lib.listening]) {
      for (const c of it.cards || []) rows.push({ it, c })
    }
    rows.sort((a, b) => String(b.c.created || '').localeCompare(String(a.c.created || '')))

    const head = body.createEl('div', { cls: 'elc-kc-head' })
    head.createEl('div', { cls: 'elc-sec-title', text: `知识卡片 · ${rows.length}` })
    const search = head.createEl('input', { cls: 'elc-kc-search' })
    search.type = 'search'
    search.placeholder = '搜词组、疑问或解释'
    const list = body.createEl('div', { cls: 'elc-kc-list' })

    const draw = (kw) => {
      list.empty()
      const q = String(kw || '').trim().toLowerCase()
      const hit = q
        ? rows.filter((r) =>
            `${r.c.phrase} ${r.c.question || ''} ${r.c.answer || ''}`.toLowerCase().includes(q),
          )
        : rows
      if (!hit.length) {
        list.createEl('div', {
          cls: 'elc-empty',
          text: rows.length ? '没有匹配的卡片' : '还没有知识卡片：在原文里选中词组，点「+ 知识卡片」',
        })
        return
      }
      for (const r of hit) {
        const card = list.createEl('div', { cls: 'elc-kc-card' })
        const top = card.createEl('div', { cls: 'elc-kc-top' })
        top.createEl('b', { cls: 'elc-kc-phrase', text: r.c.phrase })
        top.createEl('span', {
          cls: 'elc-kc-src',
          text: `${r.it.seq ? r.it.seq + ' · ' : ''}${r.it.title}`,
        })
        if (r.c.question) card.createEl('div', { cls: 'elc-kc-q', text: r.c.question })
        if (r.c.answer) {
          const preview = String(r.c.answer)
            .replace(/[*#>`]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
          card.createEl('div', { cls: 'elc-kc-a', text: preview.slice(0, 160) + (preview.length > 160 ? '…' : '') })
        }
        card.onclick = () => {
          const idx = hit.findIndex((x) => x.c.id === r.c.id)
          new KnowledgeCardViewer(this.app, this.plugin, hit, idx, async () => {
            this.keepScroll()
            await this.render()
          }).open()
        }
      }
    }
    search.oninput = () => draw(search.value)
    draw('')
  }

  async renderReview(body) {
    const q = await this.plugin.reviewQueue()
    const head = body.createEl('div', { cls: 'elc-rv-head' })
    const main = head.createEl('div', { cls: 'elc-rv-headmain' })
    main.createEl('b', {
      text: q.due.length ? `今日到期 ${q.due.length} 篇 · ${q.dueEntries} 条词条` : '今天没有到期词条',
    })
    main.createEl('span', {
      cls: 'elc-rv-sub',
      text: `队列 ${q.due.length + q.later.length} 篇 · 已归档 ${q.archived.length} 篇 · 未学习 ${q.fresh.length} 篇`,
    })
    if (q.due.length) {
      const start = head.createEl('button', { cls: 'elc-btn is-on', text: '开始复习' })
      start.onclick = () => this.startEntrySession(q.due[0].item)
    }

    // 同步状态：这份进度文件最后一次落盘是什么时候，一眼看出坚果云有没有把它带过来
    const meta = body.createEl('div', { cls: 'elc-rv-meta' })
    const diskAt = await this.plugin.entryDiskTime()
    const totalEntries = Object.keys(this.plugin.entryProgress?.items || {}).length
    meta.createEl('span', {
      cls: 'elc-rv-meta-t',
      text: `词条进度更新于 ${fmtAgo(diskAt)} · ${totalEntries} 条词条 · 插件 v${this.plugin.manifest.version}`,
    })
    const reload = meta.createEl('button', { cls: 'elc-rv-reload', text: '重新载入' })
    reload.onclick = async () => {
      if (reload.disabled) return
      reload.disabled = true
      try {
        await this.plugin.reloadEntryProgress({ notice: true })
      } finally {
        reload.disabled = false
      }
    }

    const section = (title, rows, empty, mode) => {
      const sec = body.createEl('div', { cls: 'elc-rv-sec' })
      sec.createEl('div', { cls: 'elc-sec-title', text: `${title} · ${rows.length}` })
      if (!rows.length) {
        sec.createEl('div', { cls: 'elc-empty', text: empty })
        return
      }
      for (const row of rows) {
        const c = sec.createEl('div', { cls: 'elc-rv-row' })
        const m = c.createEl('div', { cls: 'elc-rv-main' })
        m.createEl('b', { text: `${row.item.seq ? `${row.item.seq} · ` : ''}${row.item.title}` })
        const st = row.stats || { total: 0, due: 0, done: 0 }
        m.createEl('span', {
          cls: 'elc-rv-sub',
          text: [
            row.item.type === 'listening' ? '听力' : '阅读',
            st.due ? `词条 ${st.due}/${st.total} 到期` : stateLabel(row.state, row.rec),
            st.done ? `归档 ${st.done}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        })
        if (mode === 'due') {
          const b = c.createEl('button', { cls: 'elc-btn', text: '开始' })
          b.onclick = (ev) => {
            ev.stopPropagation()
            this.startEntrySession(row.item)
          }
        }
        c.onclick = () =>
          mode === 'due'
            ? this.startEntrySession(row.item)
            : this.openItem(row.item.type === 'listening' ? 'listening' : 'reading', row.item)
      }
    }

    const soon = q.later.filter((r) => {
      const d = Date.parse(r.rec.dueAt || '')
      return Number.isFinite(d) && dayDiff(d, Date.now()) <= 7
    })
    section('今日到期', q.due, '没有到期词条——读完一篇，在文章底部点「标记为已学习」', 'due')
    section('未来 7 天', soon, '未来一周没有排期', 'later')
    section('未学习', q.fresh.slice(0, 60), '全部学完了', 'fresh')
    section('已归档', q.archived.slice(0, 30), '还没有归档的材料', 'archived')
  }

  /* ---------------- 词条复习（按词条出题，不考文章理解） ---------------- */

  entryGlossPool() {
    const lib = this.plugin.library || {}
    const pool = []
    for (const it of [...(lib.reading || []), ...(lib.listening || [])]) {
      for (const v of it.vocab || []) {
        const g = glossOf(v)
        if (g) {
          pool.push({
            word: v.word,
            gloss: g,
            pos: posKey(v.pos),
            cat: v.category === 'collocation' ? 'collocation' : 'word',
          })
        }
      }
    }
    return pool
  }

  async startEntrySession(item, opts = {}) {
    await this.plugin.loadLibrary()
    this.mode = 'session'
    const session = {
      mode: 'entry',
      item,
      quiz: [],
      idx: 0,
      picked: null,
      answered: null,
      settling: false,
      typed: '',
      results: [],
      correct: 0,
      loading: true,
      loadMsg: '正在整理本篇词条…',
      pending: 0,
      // 上下文默认展开：不少词义只有看原句才选得出来；折叠一次后整轮沿用
      hintOpen: true,
      sentences: {},
      from: 'entry',
      again: !!opts.again,
      result: null,
    }
    this.session = session
    this.render()

    const round = await this.plugin.entryRound(item, { fresh: true, again: session.again })
    const pool = this.entryGlossPool()
    const dueKeys = new Set(round.picks.slice(0, round.dueCount).map((r) => r.key))
    const picks = round.picks
    session.filling = round.filling
    session.dueCount = round.dueCount
    session.total = round.total
    session.skipped = round.skipped || 0
    session.pending = picks.length
    // 今天已经判过的默认跳过：所以中断后回来是接着练，不是从头再练
    session.why = picks.length
      ? ''
      : round.total
        ? session.skipped
          ? `本篇今天已经练过 ${session.skipped} 条，没有剩下没练的了`
          : '本篇词条已全部归档，没有待复习内容'
        : '本篇还没有带释义的词条，先用「AI 挑词」补几条'
    session.canAgain = !picks.length && session.skipped > 0
    if (!picks.length) {
      session.loading = false
      this.render()
      return
    }

    // 每回来一批（10 条）就把这批评成题目接到末尾，用户随时可以开始做
    let processed = 0
    const packs = new Map()
    session.pool = pool
    session.rowOf = new Map()
    const onBatch = (rows) => {
      processed += rows.length
      rows.forEach((r) => session.rowOf.set(r.key, r))
      if (this.session !== session) return
      const qs = buildEntryQuestions(item, rows, pool, packs)
      qs.forEach((q) => {
        q.due = dueKeys.has(q.key)
      })
      session.quiz.push(...qs)
      session.pending = Math.max(0, picks.length - processed)
      if (session.loading && session.quiz.length) {
        session.loading = false
        session.loadMsg = ''
      }
      this.keepScroll()
      this.render()
    }

    try {
      await this.plugin.entryPackStream(item, picks, {
        packs,
        onBatch,
        onProgress: (done, total, word) => {
          if (this.session !== session) return
          if (session.loading) {
            session.loadMsg = `AI 正在逐条理顺词条 ${done}/${total}${word ? `（${word}）` : ''}…`
            this.keepScroll()
            this.render()
          }
        },
      })
    } catch (e) {
      console.warn('[elc] 词包流程失败，改用本地出题', e)
      if (processed < picks.length) onBatch(picks.slice(processed))
    }
    if (this.session === session) {
      session.pending = 0
      session.loading = false
      this.render()
    }
  }

  async settleEntry(ok, typed = '') {
    const s = this.session
    if (!s || s.mode !== 'entry' || s.answered || s.settling) return
    const q = s.quiz[s.idx]
    s.settling = true
    const kindName = ok ? '' : q.tag.includes('英→中') ? '词义' : q.tag.includes('搭配') ? '搭配' : q.tag.includes('看句') ? '语境' : '拼写'
    let rec = null
    try {
      rec = await this.plugin.gradeEntry(q.key, ok, kindName)
    } catch (e) {
      console.warn('[elc] 词条判分失败', e)
    }
    s.settling = false
    s.answered = { ok, typed, rec, kindName }
    if (ok) s.correct += 1
    s.results.push({ word: q.word, ok, level: rec ? rec.level : q.level, prevLevel: rec ? rec.prevLevel : q.level })
    this.render()
  }

  renderEntrySession(body) {
    const s = this.session
    const { item } = s
    const bar = body.createEl('div', { cls: 'elc-detail-bar' })
    const back = bar.createEl('button', { cls: 'elc-icon-btn', text: '‹' })
    back.onclick = () => {
      this.session = null
      this.go('review')
    }
    bar.createEl('div', { cls: 'elc-path', text: `词条复习 · ${item.seq ? `${item.seq} · ` : ''}${item.title}` })

    if (s.loading) {
      body.createEl('div', { cls: 'elc-rv-loading', text: s.loadMsg || '正在准备题目…' })
      return
    }
    if (!s.quiz.length) {
      body.createEl('div', { cls: 'elc-empty', text: s.why || '本篇没有可考的词条' })
      const acts = body.createEl('div', { cls: 'elc-learn-acts' })
      if (s.canAgain) {
        const a2 = acts.createEl('button', { cls: 'elc-btn is-on', text: '今天再练一轮' })
        a2.onclick = () => this.startEntrySession(s.item, { again: true })
      }
      const b = acts.createEl('button', { cls: 'elc-btn', text: '返回复习' })
      b.onclick = () => {
        this.session = null
        this.go('review')
      }
      return
    }
    if (s.idx >= s.quiz.length) {
      // 题目还在按批生成，先别急着结算
      if (s.pending > 0) {
        body.createEl('div', { cls: 'elc-rv-loading', text: `还有 ${s.pending} 条词条在出题，稍等…` })
        return
      }
      return this.renderEntryResult(body)
    }

    const q = s.quiz[s.idx]
    const top = body.createEl('div', { cls: 'elc-rv-progress' })
    const fill = top.createEl('i')
    fill.style.width = `${(s.idx / s.quiz.length) * 100}%`
    top.createEl('span', { cls: 'elc-rv-count', text: `${s.idx + 1}/${s.quiz.length}` })
    if (s.skipped > 0) {
      body.createEl('div', { cls: 'elc-rv-pending', text: `今天已经练过 ${s.skipped} 条，本轮接着练剩下的` })
    }
    if (s.pending > 0) {
      body.createEl('div', { cls: 'elc-rv-pending', text: `还有 ${s.pending} 条在生成…` })
    }

    const card = body.createEl('div', { cls: 'elc-q' })
    const tagRow = card.createEl('div', { cls: 'elc-q-tagrow' })
    tagRow.createEl('span', { cls: 'elc-q-tag', text: q.tag })
    tagRow.createEl('span', { cls: 'elc-q-badge', text: `第 ${Number(q.level || 0) + 1} 档` })
    if (!q.due) tagRow.createEl('span', { cls: 'elc-q-badge is-warn', text: '未到期' })
    const aiD = Number(q.aiDistract || 0)
    tagRow.createEl('span', {
      cls: `elc-q-badge ${q.ai ? 'is-ai' : 'is-local'}`,
      text: q.ai ? (aiD >= 3 ? 'AI 出题' : 'AI 短义') : '本地出题',
      attr: {
        title: q.ai
          ? `短义由 AI 给，干扰项中 ${aiD}/3 条来自 AI，其余从本地词库补`
          : '短义与干扰项都来自本地词库',
      },
    })
    // 发音：选择题的词就在题面上，直接听；拼写题答完才给（否则等于报答案）
    if (q.word && (q.kind === 'mc' || s.answered)) {
      const sb = tagRow.createEl('button', { cls: 'elc-q-speak', text: '🔊' })
      const voice = this.spokenVoiceName()
      sb.title = `听「${q.word}」${voice ? ` · ${voice}` : ''}`
      sb.onclick = (e) => {
        e.stopPropagation()
        sb.addClass('is-busy')
        this.speakWord(q.word).finally(() => sb.removeClass('is-busy'))
      }
    }
    if (!s.answered && s.rowOf && s.rowOf.get(q.key)) {
      const regen = s.regenKey === q.key
      const rb = tagRow.createEl('button', {
        cls: 'elc-q-refresh',
        text: regen ? '重新生成中…' : '↻ 让 AI 重出',
      })
      rb.disabled = regen
      rb.onclick = async () => {
        if (s.regenKey) return
        const row = s.rowOf.get(q.key)
        const at = s.idx
        s.regenKey = q.key
        this.render()
        try {
          const pack = await this.plugin.forcePackEntry(item, row)
          if (!pack) {
            new Notice('AI 这次没给出可用的四个选项，稍后再试')
          } else {
            const fresh = buildEntryQuestions(item, [row], s.pool, new Map([[row.key, pack]]))[0]
            if (fresh) {
              fresh.due = q.due
              const i = s.quiz.indexOf(q)
              if (i >= 0) s.quiz[i] = fresh
              if (s.explain) delete s.explain[q.key]
              s.picked = null
              s.answered = null
              s.typed = ''
            }
          }
        } catch (e) {
          new Notice(`重出失败：${String((e && e.message) || e)}`)
        } finally {
          s.regenKey = ''
          if (this.session === s && s.idx === at) {
            this.keepScroll()
            this.render()
          }
        }
      }
    }
    card.createEl('div', { cls: 'elc-q-text', text: q.prompt })
    if (q.sub) card.createEl('div', { cls: 'elc-q-sub', text: q.sub })

    // 「提示」：看这个词在本篇里的原句（挖空题本身已经给了原句，不重复）
    const answered0 = !!s.answered
    // 只有选择题能看原句：拼写/挖空题的原句会把答案直接漏出来
    const hasCtx = q.kind === 'mc' && Array.isArray(q.ctx) && q.ctx.length
    const canHint = !answered0 && hasCtx
    if (canHint) {
      const hb = card.createEl('button', { cls: 'elc-q-hintbtn', text: s.hintOpen ? '收起原句' : '显示原句' })
      hb.onclick = () => {
        s.hintOpen = !s.hintOpen
        this.keepScroll()
        this.render()
      }
    }
    if (hasCtx && s.hintOpen) {
      const box = card.createEl('div', { cls: 'elc-q-hint' })
      q.ctx.forEach((c) => {
        const line = box.createEl('div', { cls: 'elc-q-hint-line' })
        if (c.pid) line.createEl('span', { cls: 'elc-q-hint-pid', text: `¶${c.pid}` })
        const txt = line.createEl('span')
        const re = new RegExp(entryWordRe(q.word).source, 'gi')
        const parts = String(c.en).split(re)
        const hits = String(c.en).match(re) || []
        parts.forEach((seg, i) => {
          if (i > 0) txt.createEl('b', { cls: 'elc-q-hint-w', text: hits[i - 1] || '' })
          if (seg) txt.appendText(seg)
        })
        if (c.zh) box.createEl('div', { cls: 'elc-q-hint-zh', text: c.zh })
      })
    }

    // 选择题但本篇正文里没有该词原句：说清楚，并允许借 AI 现造一句（人工触发）
    const ctxEmpty = q.kind === 'mc' && !hasCtx
    const sent = ctxEmpty ? (s.sentences || {})[q.key] : null
    if (ctxEmpty && sent) {
      const box = card.createEl('div', { cls: 'elc-q-hint' })
      const line = box.createEl('div', { cls: 'elc-q-hint-line' })
      line.createEl('span', { cls: 'elc-q-hint-pid', text: 'AI' })
      const txt = line.createEl('span')
      const sre = new RegExp(entryWordRe(q.word).source, 'gi')
      const segs = String(sent.en).split(sre)
      const hits = String(sent.en).match(sre) || []
      segs.forEach((seg, i) => {
        if (i > 0) txt.createEl('b', { cls: 'elc-q-hint-w', text: hits[i - 1] || '' })
        if (seg) txt.appendText(seg)
      })
      if (sent.zh) box.createEl('div', { cls: 'elc-q-hint-zh', text: sent.zh })
      box.createEl('div', { cls: 'elc-q-hint-zh', text: '本篇正文没有这个词的原句，上面是模型造的例句' })
    } else if (ctxEmpty && !answered0) {
      const box = card.createEl('div', { cls: 'elc-q-hint-empty' })
      box.createEl('span', { cls: 'elc-q-hint-note', text: `本篇正文里没找到「${q.word}」的原句` })
      const b = card.createEl('button', {
        cls: 'elc-q-hintbtn',
        text: s.sentLoading === q.key ? '造句中…' : 'AI 造一句',
      })
      if (s.sentLoading === q.key) b.addClass('is-busy')
      b.onclick = async () => {
        if (s.sentLoading === q.key) return
        s.sentLoading = q.key
        this.keepScroll()
        this.render()
        try {
          const out = await this.plugin.aiEntrySentence(q)
          s.sentences = s.sentences || {}
          s.sentences[q.key] = out
        } catch (e) {
          new Notice(`例句生成失败：${String((e && e.message) || e)}`)
        } finally {
          s.sentLoading = ''
          if (this.session === s) {
            this.keepScroll()
            this.render()
          }
        }
      }
    }

    const answered = s.answered
    if (q.kind === 'mc') {
      const opts = card.createEl('div', { cls: 'elc-q-opts' })
      const letters = ['A', 'B', 'C', 'D']
      q.options.forEach((o, i) => {
        const id = letters[i]
        const b = opts.createEl('button', { cls: 'elc-q-opt' })
        b.createEl('span', { cls: 'elc-q-letter', text: id })
        b.createEl('span', { cls: 'elc-q-opt-text', text: o })
        if (answered) {
          b.addClass('is-locked')
          if (id === q.answer) b.addClass('is-right')
          else if (id === s.picked) b.addClass('is-wrong')
          // 答完后四个选项都标出对应的词，正确项也标，右侧列才对齐
          const note = q.optionNotes?.[i]
          if (note) {
            const noteEl = b.createEl('span', { cls: 'elc-q-opt-note' })
            noteEl.createEl('span', { text: note })
            // 不认识的干扰词可以一键收进本篇词条
            if (String(note).toLowerCase() !== String(q.word).toLowerCase()) {
              const add = noteEl.createEl('span', { cls: 'elc-q-opt-add', text: '＋词条' })
              add.title = `把 ${note} 加进本篇词条`
              add.onclick = (ev) => {
                ev.stopPropagation()
                this.openAddVocabIn(item, note, '')
              }
            }
          }
        } else {
          b.onclick = () => {
            s.picked = id
            this.settleEntry(id === q.answer)
          }
        }
      })
      if (!answered) card.createEl('div', { cls: 'elc-q-keys', text: '键盘：1–4 直接选，答完按 Enter 进入下一题' })
    } else {
      const form = card.createEl('div', { cls: 'elc-spell' })
      const input = form.createEl('input', { cls: 'elc-spell-input' })
      input.type = 'text'
      input.spellcheck = false
      input.autocapitalize = 'off'
      input.placeholder = '输入英文后按 Enter'
      if (answered) {
        input.value = answered.typed || ''
        input.disabled = true
      } else {
        input.value = s.typed || ''
        input.oninput = () => {
          s.typed = input.value
        }
        const submit = () => {
          const v = String(input.value || '').trim()
          if (!v) return
          s.picked = v
          this.settleEntry(normalizeAnswer(v) === normalizeAnswer(q.answer), v)
        }
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        })
        const btn = form.createEl('button', { cls: 'elc-btn is-on', text: '提交' })
        btn.onclick = submit
        setTimeout(() => {
          input.focus()
          const n = input.value.length
          try {
            input.setSelectionRange(n, n)
          } catch (e) {}
        }, 0)
      }
    }

    if (!answered) return
    const ok = answered.ok
    const fb = body.createEl('div', { cls: 'elc-q-fb' })
    const ansText = q.kind === 'mc' ? `${q.answer}. ${q.options[q.answer.charCodeAt(0) - 65]}` : q.answer
    fb.createEl('b', {
      cls: ok ? 'is-ok' : 'is-no',
      text: ok ? '答对' : `答错 · 正确答案 ${ansText}`,
    })
    const rec = answered.rec
    if (rec) {
      fb.createEl('div', {
        cls: 'elc-q-sub',
        text: ok
          ? rec.archived
            ? '这条已完成全部间隔，归档'
            : `升到第 ${rec.level + 1} 档 · 下次 ${fmtDay(rec.dueAt)}`
          : `降到第 ${rec.level + 1} 档 · 下次 ${fmtDay(rec.dueAt)}`,
      })
    }
    if (q.quote) fb.createEl('div', { cls: 'elc-q-quote', text: q.quote })
    // 选择题的解析常常就是正确选项本身，不重复占一行
    const rightText = q.kind === 'mc' ? q.options[q.answer.charCodeAt(0) - 65] : q.answer
    if (q.analysis && q.analysis !== rightText && q.analysis !== q.answer) {
      fb.createEl('div', { cls: 'elc-q-ana', text: q.analysis })
    }

    // AI 解析：只有点了才发请求
    if (!s.explain) s.explain = {}
    const pickedText =
      q.kind === 'mc' && s.picked && /^[A-D]$/.test(s.picked) ? q.options[s.picked.charCodeAt(0) - 65] : s.picked || ''
    const cachedExplain = s.explain[q.key]
    if (cachedExplain) {
      const box = fb.createEl('div', { cls: 'elc-q-explain' })
      MarkdownRenderer.render(this.app, cachedExplain, box, item.path || '', this).catch(() => box.setText(cachedExplain))
    }
    const actions = fb.createEl('div', { cls: 'elc-q-actions' })
    if (!cachedExplain) {
      const busy = s.explainBusy === q.key
      const eb = actions.createEl('button', { cls: 'elc-btn', text: busy ? 'AI 解析中…' : 'AI 解析' })
      eb.disabled = busy
      eb.onclick = async () => {
        if (s.explainBusy) return
        const at = s.idx
        s.explainBusy = q.key
        this.render()
        try {
          const text = await this.plugin.explainEntry(q, pickedText)
          s.explain = s.explain || {}
          s.explain[q.key] = text
        } catch (e) {
          new Notice(`AI 解析失败：${String((e && e.message) || e)}`)
        } finally {
          s.explainBusy = ''
          if (this.session === s && s.idx === at) {
            this.keepScroll()
            this.render()
          }
        }
      }
    }
    const next = actions.createEl('button', {
      cls: 'elc-btn is-on',
      text: s.idx + 1 >= s.quiz.length ? '查看结果 ⏎' : '下一题 ⏎',
    })
    next.title = '按 Enter 也可以'
    next.onclick = () => this.nextEntry()
  }

  renderEntryResult(body) {
    const s = this.session
    if (!s.result) {
      const down = s.results.filter((r) => !r.ok).map((r) => r.word)
      const up = s.results.filter((r) => r.ok).map((r) => r.word)
      s.result = { total: s.results.length, correct: s.correct, down, up }
      this.plugin.appendEntryRound({ item: s.item, total: s.result.total, correct: s.correct, down, up })
    }
    const r = s.result
    const card = body.createEl('div', { cls: 'elc-rv-result' })
    card.createEl('div', {
      cls: `elc-rv-score ${r.correct * 2 >= r.total ? 'is-pass' : 'is-fail'}`,
      text: `对 ${r.correct}/${r.total}`,
    })
    card.createEl('div', {
      cls: 'elc-rv-sub',
      text: `升档 ${r.up.length} 条 · 降档 ${r.down.length} 条${r.down.length ? '（降档的下次更早）' : ''}`,
    })
    if (r.down.length) {
      const wrap = card.createEl('div', { cls: 'elc-rv-wrong' })
      wrap.createEl('span', { text: '降档词条：' })
      for (const w of r.down) wrap.createEl('b', { text: w })
    }
    const acts = card.createEl('div', { cls: 'elc-learn-acts' })
    const again = acts.createEl('button', { cls: 'elc-btn', text: '再练一轮' })
    // 已答过的今天默认不再出，这里显式要求整篇重练
    again.onclick = () => this.startEntrySession(s.item, { again: true })
    const done = acts.createEl('button', { cls: 'elc-btn is-on', text: '回到复习' })
    done.onclick = () => {
      this.session = null
      this.go('review')
    }
    const open = acts.createEl('button', { cls: 'elc-btn', text: '看原文' })
    open.onclick = () => {
      this.session = null
      this.openItem(s.item.type === 'listening' ? 'listening' : 'reading', s.item)
    }
  }

  async startSession(item) {
    this.session = {
      item,
      quiz: [],
      idx: 0,
      picked: null,
      correct: 0,
      wrong: [],
      loading: true,
      why: '',
      from: '',
      result: null,
    }
    this.mode = 'session'
    this.render()
    let r
    try {
      r = await this.plugin.ensureQuiz(item, 10)
    } catch (e) {
      r = { quiz: [], from: 'local', why: String(e?.message || e) }
    }
    if (!this.session || this.session.item !== item) return
    this.session.quiz = r.quiz || []
    this.session.from = r.from || ''
    this.session.why = r.why || ''
    this.session.loading = false
    this.render()
  }

  async renderSession(body) {
    const s = this.session
    if (!s) return this.go('review')
    if (s.mode === 'entry') {
      await this.renderEntrySession(body)
      if (this.session === s) {
        this.renderReviewFloats(s.item)
        this.maybeAutoSpeak()
      }
      return
    }
    const { item } = s
    const bar = body.createEl('div', { cls: 'elc-detail-bar' })
    const back = bar.createEl('button', { cls: 'elc-icon-btn', text: '‹' })
    back.onclick = () => {
      this.session = null
      this.go('review')
    }
    bar.createEl('div', { cls: 'elc-path', text: `复习 · ${item.seq ? `${item.seq} · ` : ''}${item.title}` })

    if (s.loading) {
      body.createEl('div', { cls: 'elc-rv-loading', text: '正在出题…（首次会调用 AI 并写进 Markdown，之后直接复用）' })
      return
    }
    if (!s.quiz.length) {
      body.createEl('div', { cls: 'elc-empty', text: s.why || '这篇出不了题：词条太少，先用「AI 挑词」补几个词条' })
      const b = body.createEl('button', { cls: 'elc-btn', text: '返回复习' })
      b.onclick = () => {
        this.session = null
        this.go('review')
      }
      return
    }
    if (s.idx >= s.quiz.length) return this.renderResult(body)

    const q = s.quiz[s.idx]
    const top = body.createEl('div', { cls: 'elc-rv-progress' })
    const fill = top.createEl('i')
    fill.style.width = `${(s.idx / s.quiz.length) * 100}%`
    top.createEl('span', { cls: 'elc-rv-count', text: `${s.idx + 1}/${s.quiz.length}` })

    const card = body.createEl('div', { cls: 'elc-q' })
    card.createEl('div', { cls: 'elc-q-tag', text: q.type === 'tf' ? '判断' : '选择' })
    card.createEl('div', { cls: 'elc-q-text', text: q.question })

    const opts = card.createEl('div', { cls: 'elc-q-opts' })
    const letters = ['A', 'B', 'C', 'D']
    const answered = s.picked !== null
    q.options.forEach((o, i) => {
      const id = q.type === 'tf' ? (i === 0 ? 'T' : 'F') : letters[i]
      const b = opts.createEl('button', { cls: 'elc-q-opt' })
      if (q.type === 'tf') {
        b.addClass('is-tf')
        b.createEl('span', { text: /^(true|t)$/i.test(String(o).trim()) ? '正确' : /^(false|f)$/i.test(String(o).trim()) ? '错误' : o })
      } else {
        b.createEl('span', { cls: 'elc-q-letter', text: id })
        b.createEl('span', { text: o })
      }
      if (answered) {
        b.disabled = true
        if (id === q.answer) b.addClass('is-right')
        else if (id === s.picked) b.addClass('is-wrong')
      } else {
        b.onclick = () => this.answerQuestion(id)
      }
    })

    if (!answered) return
    const ok = s.picked === q.answer
    const fb = body.createEl('div', { cls: 'elc-q-fb' })
    const ansText = q.type === 'tf' ? (q.answer === 'T' ? '正确' : '错误') : q.answer
    fb.createEl('b', { cls: ok ? 'is-ok' : 'is-no', text: ok ? '答对' : `答错 · 正确答案 ${ansText}` })
    if (q.quote) fb.createEl('div', { cls: 'elc-q-quote', text: q.quote })
    if (q.analysis) fb.createEl('div', { cls: 'elc-q-ana', text: q.analysis })
    const next = fb.createEl('button', {
      cls: 'elc-btn is-on',
      text: s.idx + 1 >= s.quiz.length ? '查看结果' : '下一题',
    })
    next.onclick = () => {
      s.idx += 1
      s.picked = null
      this.render()
    }
  }

  answerQuestion(id) {
    const s = this.session
    if (!s || s.picked !== null) return
    const q = s.quiz[s.idx]
    s.picked = id
    if (id === q.answer) s.correct += 1
    else {
      const hit = (s.item.vocab || []).find(
        (v) => v.word && new RegExp(`\\b${v.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q.question),
      )
      if (hit) s.wrong.push(hit.word)
    }
    this.render()
  }

  async renderResult(body) {
    const s = this.session
    if (!s.result) {
      s.result = await this.plugin.finishRound(s.item, {
        total: s.quiz.length,
        correct: s.correct,
        wrong: s.wrong,
      })
    }
    const r = s.result
    const total = s.quiz.length
    const score = total ? Math.round((s.correct / total) * 100) : 0
    const card = body.createEl('div', { cls: 'elc-rv-result' })
    card.createEl('div', { cls: `elc-rv-score ${r.pass ? 'is-pass' : 'is-fail'}`, text: `${s.correct}/${total} · ${score} 分` })
    card.createEl('div', {
      cls: 'elc-rv-sub',
      text: `${r.pass ? '通过' : '未过 80%'} · 精读理解题，不计入词条排期`,
    })
    if (s.wrong.length) {
      const wrap = card.createEl('div', { cls: 'elc-rv-wrong' })
      wrap.createEl('span', { text: '本轮错词：' })
      for (const w of [...new Set(s.wrong)]) wrap.createEl('b', { text: w })
    }
    const acts = card.createEl('div', { cls: 'elc-learn-acts' })
    const again = acts.createEl('button', { cls: 'elc-btn', text: '再练一轮' })
    again.onclick = () => this.startSession(s.item)
    const done = acts.createEl('button', { cls: 'elc-btn is-on', text: '回到复习' })
    done.onclick = () => {
      this.session = null
      this.go('review')
    }
    const open = acts.createEl('button', { cls: 'elc-btn', text: '看原文' })
    open.onclick = () => {
      this.session = null
      this.openItem(s.item.type === 'listening' ? 'listening' : 'reading', s.item)
    }
  }

  setFollow(on) {
    this.follow = on
    const back = this.root?.querySelector('.elc-fab-back')
    if (back) back.toggleClass('is-on', !on)
  }

  async renderPlayer(body, it) {
    if (!it.audioFile) {
      body.createEl('div', { cls: 'elc-empty', text: '这份材料没有音频' })
      return
    }
    const vaultPath = it.path.replace(/[^/]+$/, '') + it.audioFile
    let src
    try {
      src = this.app.vault.adapter.getResourcePath(vaultPath)
    } catch (e) {
      body.createEl('div', { cls: 'elc-empty', text: `音频路径无效：${vaultPath}` })
      return
    }

    const seq = alignSeq(it)
    const player = body.createEl('div', { cls: 'elc-player' })
    let audio = this.plugin.audio
    if (!audio || this.plugin.audioSrc !== src) {
      if (audio) audio.pause()
      audio = new Audio(src)
      audio.preload = 'metadata'
      this.plugin.audio = audio
      this.plugin.audioSrc = src
    }
    audio.playbackRate = this.plugin.rate || 1
    this.audioStopAt = null

    const r1 = player.createEl('div', { cls: 'elc-player-row' })
    const play = r1.createEl('button', { cls: 'elc-play' })
    const fab = this.root.createEl('button', { cls: 'elc-fab' })
    fab.title = '播放 / 暂停'
    const back = this.root.createEl('button', { cls: 'elc-fab elc-fab-back' })
    back.title = '回到当前朗读位置'
    setIcon(play, 'play')
    setIcon(fab, 'play')
    setIcon(back, 'target')
    back.onclick = () => {
      this.setFollow(true)
      this.curRow?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    body.addEventListener('wheel', () => {
      if (this.follow) this.setFollow(false)
    }, { passive: true })
    const time = r1.createEl('span', { cls: 'elc-time', text: '00:00' })
    const bar = r1.createEl('div', { cls: 'elc-bar' })
    const fill = bar.createEl('i')
    const durEl = r1.createEl('span', { cls: 'elc-time', text: '--:--' })

    const update = () => {
      const d = audio.duration || it.duration || 0
      fill.style.width = d ? `${Math.min(100, (audio.currentTime / d) * 100)}%` : '0%'
      txt(time, fmt(audio.currentTime))
      if (d) txt(durEl, fmt(d))
      if (this.loopRange && this.loopRange.on && audio.currentTime >= this.loopRange.end) {
        audio.currentTime = this.loopRange.start
        this.audioStopAt = null
        audio.play()
      } else if (this.audioStopAt !== null && audio.currentTime >= this.audioStopAt) {
        this.audioStopAt = null
        audio.pause()
      }
      if (this.plugin.settings.skipIntro && seq.length && !(this.loopRange && this.loopRange.on)) {
        const first = seq[0]
        const last = seq[seq.length - 1]
        const t = audio.currentTime
        if (t < first.start - 0.2) {
          audio.currentTime = first.start
        } else if (t >= last.end + 0.6) {
          this.audioStopAt = null
          audio.pause()
        } else {
          for (let i = 0; i < seq.length - 1; i++) {
            const g0 = seq[i].end + 0.6
            const g1 = seq[i + 1].start
            if (g1 - g0 > 3 && t >= g0 && t < g1 - 0.2) {
              audio.currentTime = g1
              break
            }
          }
        }
      }
      let cur = null
      for (const row of this.root.querySelectorAll('.elc-sn-row')) {
        const s = Number(row.dataset.start)
        const e = Number(row.dataset.end)
        const on = Number.isFinite(s) && audio.currentTime >= s && audio.currentTime <= e
        row.toggleClass('is-on', on)
        if (on) cur = row
      }
      if (cur && cur !== this.curRow) {
        this.curRow = cur
        if (this.follow) cur.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }

    const sync = (playing) => {
      setIcon(play, playing ? 'pause' : 'play')
      setIcon(fab, playing ? 'pause' : 'play')
      fab.toggleClass('is-playing', playing)
    }
    const toggle = () => {
      if (audio.paused) {
        this.audioStopAt = null
        this.setFollow(true)
        const last = seq[seq.length - 1]
        if (this.plugin.settings.skipIntro && last && audio.currentTime >= last.end + 0.6) {
          audio.currentTime = seq[0].start
        }
        audio.play()
      } else {
        audio.pause()
      }
    }
    const on = (ev, fn) => {
      audio.addEventListener(ev, fn)
      this._audioHandlers.push([ev, fn])
    }
    play.onclick = toggle
    fab.onclick = toggle
    on('timeupdate', update)
    on('loadedmetadata', update)
    on('play', () => sync(true))
    on('pause', () => sync(false))
    on('ended', () => {
      this.audioStopAt = null
      sync(false)
    })
    update()
    sync(!audio.paused)

    bar.onclick = (e) => {
      const d = audio.duration || it.duration || 0
      if (!d) return
      const box = bar.getBoundingClientRect()
      audio.currentTime = Math.max(0, Math.min(d, ((e.clientX - box.left) / box.width) * d))
      update()
    }

    const r2 = player.createEl('div', { cls: 'elc-player-tools' })
    const mk = (label, fn) => {
      const b = r2.createEl('button', { cls: 'elc-btn', text: label })
      b.onclick = fn
      return b
    }
    mk('« 15s', () => (audio.currentTime = Math.max(0, audio.currentTime - 15)))
    mk('15s »', () => (audio.currentTime = audio.currentTime + 15))
    const rateBtn = mk(`${this.plugin.rate || 1}x`, () => {
      const r = this.plugin.rate || 1
      this.plugin.rate = r === 1 ? 0.75 : r === 0.75 ? 1.25 : r === 1.25 ? 1.5 : 1
      audio.playbackRate = this.plugin.rate
      txt(rateBtn, `${this.plugin.rate}x`)
    })
    const loopBtn = mk('循环当前句', () => {
      const on = !(this.loopRange && this.loopRange.on)
      this.loopRange = on ? { ...(this.loopRange || { start: 0, end: 0 }), on } : null
      if (this.loopRange && !this.loopRange.end) {
        new Notice('先点一句话再开循环')
        this.loopRange = null
        return
      }
      loopBtn.toggleClass('is-on', on)
    })
    if (this.loopRange?.on) loopBtn.addClass('is-on')

    if (seq.length) {
      const wrap = r2.createEl('label', { cls: 'elc-skip' })
      const box = wrap.createEl('input', { type: 'checkbox' })
      box.checked = !!this.plugin.settings.skipIntro
      wrap.createEl('span', { text: '跳过无关内容' })
      wrap.title = '跳过原文之外的开场介绍、section 过渡与结尾'
      box.onchange = async () => {
        this.plugin.settings.skipIntro = box.checked
        await this.plugin.saveSettings()
        update()
      }
    }
  }

  seek(start, end, stopAt) {
    const audio = this.plugin.audio
    if (!audio) return
    audio.currentTime = start
    const stop = Number.isFinite(stopAt) ? stopAt : Number.isFinite(end) ? end : null
    this.audioStopAt = this.loopRange?.on ? null : stop
    this.setFollow(true)
    audio.play()
    if (this.loopRange) this.loopRange = { start, end: stop, on: this.loopRange.on }
  }
}

class AiVocabModal extends Modal {
  constructor(app, plugin, material, type, onDone = null) {
    super(app)
    this.plugin = plugin
    this.material = material
    this.type = type
    this.onDone = onDone
    this.running = false
    this.cancelled = false
  }

  onOpen() {
    const { contentEl } = this
    contentEl.createEl('div', { cls: 'elc-modal-word', text: 'AI 挑词' })
    contentEl.createEl('div', {
      cls: 'elc-import-hint',
      text: '按段落逐段调用模型：每段看原文（有译文就一起给），只挑本段自己的重点词，已收录的自动跳过。段落越多耗时越长。',
    })
    const state = { perPara: 3 }
    new Setting(contentEl)
      .setName('每段词条数')
      .setDesc('短段可能挑不满；长段按这个数控制上限感')
      .addDropdown((d) => {
        for (const n of [1, 2, 3, 4, 5]) d.addOption(String(n), `${n} 个`)
        d.setValue('3').onChange((v) => (state.perPara = Number(v)))
      })
    const skip = this.material.paragraphs.length
    this.status = contentEl.createEl('div', { cls: 'elc-import-status', text: `待挑词：${skip} 段 · 现有词条 ${this.material.vocab.length} 条` })
    this.logEl = contentEl.createEl('pre', { cls: 'elc-align-log elc-pick-log', text: '' })
    const row = contentEl.createEl('div', { cls: 'elc-modal-row' })
    this.btn = row.createEl('button', { cls: 'elc-btn is-on', text: '开始挑词' })
    this.btn.onclick = () => (this.running ? this.stop() : this.start(state.perPara))
    const close = row.createEl('button', { cls: 'elc-btn', text: '关闭' })
    close.onclick = () => {
      this.cancelled = true
      this.close()
    }
  }

  log(line) {
    if (!this.logEl) return
    this.logEl.textContent += `${line}\n`
    this.logEl.scrollTop = this.logEl.scrollHeight
  }

  async start(perPara) {
    this.running = true
    this.cancelled = false
    txt(this.btn, '停止')
    try {
      const { added, fails } = await this.plugin.aiPickVocabAll(this.material, {
        perPara,
        onProgress: (m) => {
          if (!this.cancelled) txt(this.status, m)
        },
      })
      if (this.cancelled) return
      const md = toMarkdown(this.material, { type: this.type, audioFile: this.material.audioFile || '' })
      await this.app.vault.adapter.write(this.material.path, md)
      txt(this.status, `完成：新增 ${added.length} 条${fails.length ? ` · 失败 ${fails.join(' ')}` : ''}`)
      if (added.length) this.log(added.map((w) => `· ${w}`).join('\n'))
      if (this.onDone) await this.onDone()
      new Notice(`AI 挑词完成：新增 ${added.length} 条`)
    } catch (e) {
      txt(this.status, `失败：${e.message || e}`)
    } finally {
      this.running = false
      if (!this.cancelled) txt(this.btn, '再挑一次')
    }
  }

  stop() {
    this.cancelled = true
    txt(this.status, '已停止（本段结果不写入）')
    txt(this.btn, '开始挑词')
    this.running = false
  }
}

class ElcSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin)
    this.plugin = plugin
  }

  display() {
    const { containerEl } = this
    const scrollChain = []
    let scNode = containerEl
    for (let i = 0; i < 5 && scNode; i++) {
      scrollChain.push([scNode, scNode.scrollTop])
      scNode = scNode.parentElement
    }
    containerEl.empty()
    const mobile = Boolean(Platform?.isMobileApp || Platform?.isMobile)
    containerEl.createEl('h2', { text: '英语学习中心' })
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: mobile
        ? '移动端只保留云端能力设置；本机 whisper 对齐与 Edge TTS 朗读依赖桌面端命令，已隐藏。'
        : '目录里需要 reading/ 与 listening/ 两个子文件夹，每篇材料一个 Markdown；留空表示使用 vault 根目录。',
    })

    requestAnimationFrame(() => {
      for (const [node, top] of scrollChain) {
        if (node && node.isConnected) node.scrollTop = top
      }
    })

    new Setting(containerEl)
      .setName('数据目录')
      .setDesc('相对 vault 的路径，例如 English；留空则为根目录')
      .addText((t) =>
        t.setPlaceholder('English').setValue(this.plugin.settings.dataRoot).onChange(async (v) => {
          this.plugin.settings.dataRoot = v.trim()
          await this.plugin.saveSettings()
          await this.plugin.loadLibrary(true)
        }),
      )

    new Setting(containerEl)
      .setName('默认显示译文')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showZh).onChange(async (v) => {
          this.plugin.settings.showZh = v
          await this.plugin.saveSettings()
        }),
      )

    if (!mobile) {
      containerEl.createEl('h3', { text: '听力对齐（whisper）' })
      containerEl.createEl('p', {
        cls: 'setting-item-description',
        text: '在听力详情页点「自动对齐」时调用本机 whisper，把句级时间戳写回 Markdown 的 align 块。需要本机有 uv 或 python3，首次会下载依赖与模型。',
      })
      new Setting(containerEl)
        .setName('ASR 命令')
        .setDesc('可执行命令，后面会自动追加 asr-align.py 与参数。默认用 uv 临时环境，不污染全局')
        .addText((t) =>
          t
            .setPlaceholder('/opt/homebrew/bin/uv run --with openai-whisper python')
            .setValue(this.plugin.settings.asrCmd || '')
            .onChange(async (v) => {
              this.plugin.settings.asrCmd = v.trim()
              await this.plugin.saveSettings()
            }),
        )
      new Setting(containerEl)
        .setName('whisper 模型')
        .setDesc('base.en 约 150MB，精度一般但快；small.en 约 500MB，人名与连读更稳')
        .addDropdown((d) =>
          d
            .addOption('tiny.en', 'tiny.en')
            .addOption('base.en', 'base.en')
            .addOption('small.en', 'small.en')
            .addOption('medium.en', 'medium.en')
            .setValue(this.plugin.settings.asrModel || 'base.en')
            .onChange(async (v) => {
              this.plugin.settings.asrModel = v
              await this.plugin.saveSettings()
            }),
        )

      containerEl.createEl('h3', { text: '词条朗读（Edge TTS）' })
      containerEl.createEl('p', {
        cls: 'setting-item-description',
        text: '首页词条播放器用微软 Edge 神经语音，联网合成后缓存到 _elc/tts，重复听不再请求。首次会由 uv 安装 edge-tts。',
      })
      new Setting(containerEl)
        .setName('TTS 命令')
        .setDesc('可执行命令，后面自动追加 tts-edge.py 与参数')
        .addText((t) =>
          t
            .setPlaceholder('/opt/homebrew/bin/uv run --with edge-tts python')
            .setValue(this.plugin.settings.ttsCmd || '')
            .onChange(async (v) => {
              this.plugin.settings.ttsCmd = v.trim()
              await this.plugin.saveSettings()
            }),
        )
      new Setting(containerEl)
        .setName('中文音色')
        .addDropdown((d) =>
          d
            .addOption('zh-CN-XiaoxiaoNeural', '晓晓 · 女声')
            .addOption('zh-CN-XiaoyiNeural', '晓伊 · 女声')
            .addOption('zh-CN-YunxiNeural', '云希 · 男声')
            .addOption('zh-CN-YunyangNeural', '云扬 · 男声')
            .setValue(this.plugin.settings.ttsVoiceZh || 'zh-CN-XiaoxiaoNeural')
            .onChange(async (v) => {
              this.plugin.settings.ttsVoiceZh = v
              await this.plugin.saveSettings()
            }),
        )
      new Setting(containerEl)
        .setName('英文音色')
        .setDesc('雅思以英音为主，默认 Sonia（英音女声）')
        .addDropdown((d) =>
          d
            .addOption('en-GB-SoniaNeural', 'Sonia · 英音女声')
            .addOption('en-GB-RyanNeural', 'Ryan · 英音男声')
            .addOption('en-US-AriaNeural', 'Aria · 美音女声')
            .addOption('en-US-GuyNeural', 'Guy · 美音男声')
            .setValue(this.plugin.settings.ttsVoiceEn || 'en-GB-SoniaNeural')
            .onChange(async (v) => {
              this.plugin.settings.ttsVoiceEn = v
              await this.plugin.saveSettings()
            }),
        )
      new Setting(containerEl)
        .setName('语速')
        .setDesc('Edge TTS 速率，如 +0%、-10%、+15%')
        .addText((t) =>
          t
            .setPlaceholder('+0%')
            .setValue(this.plugin.settings.ttsRate || '+0%')
            .onChange(async (v) => {
              this.plugin.settings.ttsRate = v.trim() || '+0%'
              await this.plugin.saveSettings()
            }),
        )
    }

      new Setting(containerEl)
        .setName('复习时自动读单词')
        .setDesc('进入每道选择题时自动读一遍单词（用上面的英文音色）；拼写题不自动读，避免把答案报出来')
        .addToggle((t) =>
          t.setValue(!!this.plugin.settings.entrySpeak).onChange(async (v) => {
            this.plugin.settings.entrySpeak = v
            await this.plugin.saveSettings()
          }),
        )

    containerEl.createEl('h3', { text: 'AI 生成（导入时用）' })
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: '选服务商并填 Key；导入时勾选「AI 生成译文」才会调用，Key 只存在本 vault 的插件数据里。',
    })
    new Setting(containerEl)
      .setName('提示词')
      .setDesc('查看所有 AI 功能当前实际发送的 system / user 内容')
      .addButton((b) => b.setButtonText('查看全部提示词').onClick(() => new PromptCatalogModal(this.app).open()))
    new Setting(containerEl)
      .setName('服务商')
      .setDesc('OpenRouter 可直接拉取当前免费模型；自定义填任意 OpenAI 兼容地址')
      .addDropdown((d) =>
        d
          .addOption('zhipu', '智谱 BigModel')
          .addOption('openrouter', 'OpenRouter')
          .addOption('custom', '自定义（OpenAI 兼容）')
          .setValue(this.plugin.detectProvider())
          .onChange(async (v) => {
            this.plugin.settings.aiProvider = v
            const base = this.plugin.providerBase(v)
            if (base) this.plugin.settings.aiBase = base
            await this.plugin.saveSettings()
            this.display()
          }),
      )
    new Setting(containerEl)
      .setName('接口地址')
      .setDesc('例如 https://api.openai.com/v1 或自建网关地址')
      .addText((t) =>
        t.setPlaceholder('https://api.openai.com/v1').setValue(this.plugin.settings.aiBase || '').onChange(async (v) => {
          this.plugin.settings.aiBase = v.trim()
          await this.plugin.saveSettings()
        }),
      )
    new Setting(containerEl)
      .setName('API Key')
      .addText((t) => {
        t.inputEl.type = 'password'
        t.setPlaceholder('sk-…').setValue(this.plugin.settings.aiKey || '').onChange(async (v) => {
          this.plugin.settings.aiKey = v.trim()
          await this.plugin.saveSettings()
        })
      })
    if (this.plugin.detectProvider() === 'openrouter') {
      const models = Array.isArray(this.plugin.settings.orModels) ? this.plugin.settings.orModels : []
      const status = containerEl.createEl('p', { cls: 'setting-item-description' })
      const showStatus = () => {
        const ts = this.plugin.settings.orFetched
        txt(
          status,
          models.length
            ? `已缓存 ${models.length} 个免费模型${ts ? ' · ' + new Date(ts).toLocaleString() : ''}`
            : '还没拉取：填好 Key 后点「拉取 / 刷新」',
        )
      }
      showStatus()
      new Setting(containerEl)
        .setName('免费模型')
        .setDesc('调用 /models 接口，只保留 pricing 为 0 的模型')
        .addButton((b) =>
          b.setButtonText('拉取 / 刷新').onClick(async () => {
            dis(b.buttonEl, true)
            txt(b.buttonEl, '拉取中…')
            try {
              const list = await this.plugin.fetchOpenRouterFree()
              new Notice(`拉到 ${list.length} 个免费模型`)
              this.display()
            } catch (e) {
              new Notice(`拉取失败：${e.message || e}`)
              txt(status, `拉取失败：${e.message || e}`)
            } finally {
              dis(b.buttonEl, false)
              txt(b.buttonEl, '拉取 / 刷新')
            }
          }),
        )
      if (!models.length && (this.plugin.settings.aiKey || '').trim() && !this._orFetching && !this.plugin.settings.orFetched) {
        this._orFetching = true
        txt(status, '自动拉取中…')
        this.plugin
          .fetchOpenRouterFree()
          .then(() => {
            this._orFetching = false
            this.display()
          })
          .catch((e) => {
            this._orFetching = false
            txt(status, `自动拉取失败：${e.message || e}（可点按钮重试）`)
          })
      }
      if (models.length) {
        new Setting(containerEl)
          .setName('选择免费模型')
          .setDesc('写入「模型名」，也可以直接在下一条里手改')
          .addDropdown((d) => {
            d.addOption('', '（未选择）')
            for (const m of models) d.addOption(m.id, `${m.name} · ${m.id}`)
            d.setValue(this.plugin.settings.aiModel || '').onChange(async (v) => {
              this.plugin.settings.aiModel = v
              await this.plugin.saveSettings()
            })
          })
      }
    }

    new Setting(containerEl)
      .setName('模型名')
      .setDesc('例如 gpt-4o-mini / openrouter/free-model-id')
      .addText((t) =>
        t.setPlaceholder('gpt-4o-mini').setValue(this.plugin.settings.aiModel || '').onChange(async (v) => {
          this.plugin.settings.aiModel = v.trim()
          await this.plugin.saveSettings()
        }),
      )

    new Setting(containerEl)
      .setName('测试连接')
      .setDesc('发一次最小请求，验证地址 / Key / 模型是否可用')
      .addButton((b) => {
        b.setButtonText('测试')
        b.onClick(async () => {
          b.setDisabled(true)
          b.setButtonText('测试中…')
          const t0 = Date.now()
          try {
            const out = await this.plugin.aiChat([{ role: 'user', content: '只回复两个字符：ok' }], 0)
            const reply = String(out || '').trim().slice(0, 60) || '(空回复)'
            new Notice(`连接正常 · ${Date.now() - t0}ms · ${reply}`)
          } catch (e) {
            new Notice(`连接失败：${e.message || e}`)
          } finally {
            b.setDisabled(false)
            b.setButtonText('测试')
          }
        })
      })

    containerEl.createEl('h3', { text: '朗读稿生成（可单独配置）' })
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: '只影响「生成 / 重新生成朗读稿」。留空则沿用上面的 AI 配置；建议用能稳定输出 JSON 的模型（GLM-4-Flash 即可）。',
    })
    const scriptRow = (name, desc, key, ph) =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((t) =>
        t
          .setPlaceholder(ph)
          .setValue(this.plugin.settings[key] || '')
          .onChange(async (v) => {
            this.plugin.settings[key] = v.trim()
            await this.plugin.saveSettings()
          }),
      )
    scriptRow('朗读稿地址', 'OpenAI 兼容地址，默认智谱', 'scriptAiBase', 'https://open.bigmodel.cn/api/paas/v4')
    scriptRow('朗读稿 Key', '留空则用上面的 Key', 'scriptAiKey', '')
    scriptRow('朗读稿模型', '留空则用上面的模型', 'scriptAiModel', 'glm-4-flash')

    new Setting(containerEl)
      .setName('音标补全')
      .setDesc('词条表里音标为空时，从 dictionaryapi.dev 免费查询（仅单词）')
      .addButton((b) =>
        b.setButtonText('补全当前词条').onClick(async () => {
          const lib = await this.plugin.loadLibrary()
          const all = [...lib.reading, ...lib.listening]
          let filled = 0
          for (const it of all) {
            const file = this.app.vault.getAbstractFileByPath(it.path)
            if (!file) continue
            const text = await this.app.vault.read(file)
            const missing = it.vocab.filter((v) => !v.phonetic && /^[a-zA-Z'-]+$/.test(v.word) && !v.word.includes(' '))
            const got = []
            for (const v of missing) {
              try {
                const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(v.word)}`)
                if (!res.ok) continue
                const data = await res.json()
                const ipa = (data[0]?.phonetic || data[0]?.phonetics?.find((p) => p.text)?.text || '').trim()
                if (ipa) got.push([v, ipa])
              } catch (e) {
                /* 网络失败跳过 */
              }
            }
            if (!got.length) continue
            let next = text
            for (const [v, ipa] of got) {
              const needle = `| ${v.word} |  |`
              if (next.includes(needle)) {
                next = next.replace(needle, `| ${v.word} | ${ipa} |`)
                filled++
              }
            }
            await this.app.vault.modify(file, next)
          }
          new Notice(filled ? `已补全 ${filled} 个音标` : '没有可补全的词条')
        }),
      )
  }
}

