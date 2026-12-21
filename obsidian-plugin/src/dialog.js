// 对话练习：纯函数（prompt 组装、模型输出解析、记录落盘），不依赖 Obsidian，便于单测。
// 一轮只发一次请求：模型同时「扮演对方回话」和「给学习者这句打分/改写」。

export const LEVELS = ['5.5', '6.0', '6.5', '7.0', '7.5']

export const SCENES = [
  {
    id: 'ielts-p1',
    label: '雅思 Part 1 · 日常问答',
    role: 'a friendly IELTS examiner',
    brief: 'Examiner asks short questions about your home, work, study, hobbies, food, weather.',
  },
  {
    id: 'ielts-p3',
    label: '雅思 Part 3 · 深入讨论',
    role: 'an IELTS examiner pushing for opinions',
    brief: 'Examiner asks abstract follow-up questions: why people behave this way, what may change in future.',
  },
  {
    id: 'cafe',
    label: '咖啡店点单',
    role: 'a barista at a busy city cafe',
    brief: 'Taking the order: size, milk, takeaway or not, payment.',
  },
  {
    id: 'interview',
    label: '求职面试',
    role: 'a hiring manager for a junior developer role',
    brief: 'Asking about background, one project, strengths, and a question for the team.',
  },
  {
    id: 'smalltalk',
    label: '寒暄闲聊',
    role: 'a friendly colleague you meet in the office kitchen',
    brief: 'Small talk: weekend, commute, lunch, plans.',
  },
  {
    id: 'custom',
    label: '自由对话',
    role: 'a patient English-speaking conversation partner',
    brief: 'Follow the learner’s topic; keep it light and practical.',
  },
]

export const sceneOf = (id) => SCENES.find((s) => s.id === id) || SCENES[0]

const str = (v) => String(v === undefined || v === null ? '' : v).trim()

// 模型经常把 schema 里的占位符原样吐出来（"…" / "..." / "无"），这些都当空
const PLACEHOLDER = /^(?:…+|\.{2,}|。{2,}|-+|—+|无|没有|none|null|n\/?a|tbd|x{2,}|\?+)$/i
const cleanField = (v) => {
  const s = str(v)
    .replace(/^["“'「]+|["”'」]+$/g, '')
    .trim()
  if (!s || s.length < 3) return ''
  return PLACEHOLDER.test(s) ? '' : s
}

const words = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

// 判回话是不是在复述学习者：包含原句，或词重合过多
export function isEcho(reply, said) {
  const a = words(reply)
  const b = words(said)
  if (!a.length || !b.length) return false
  const bare = String(said || '')
    .toLowerCase()
    .replace(/[.?!。？！\s]+$/g, '')
    .trim()
  if (bare.length >= 4 && String(reply || '').toLowerCase().includes(bare)) return true
  const set = new Set(b)
  const hit = a.filter((w) => set.has(w)).length
  return a.length >= 3 && hit / a.length >= 0.7
}

const pickJson = (text) => {
  const raw = String(text || '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .replace(/[“”]/g, '"')
    .trim()
  const cut = (s) => {
    try {
      return JSON.parse(s)
    } catch (e) {
      return null
    }
  }
  const direct = cut(raw)
  if (direct && typeof direct === 'object') return direct
  const a = raw.indexOf('{')
  const b = raw.lastIndexOf('}')
  if (a >= 0 && b > a) {
    const hit = cut(raw.slice(a, b + 1))
    if (hit && typeof hit === 'object') return hit
  }
  return null
}

// 送进 TTS 之前洗一遍：去 markdown、去表情、压空白
export const cleanSpeech = (text) => {
  let s = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>~]/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length > 600) s = `${s.slice(0, 600)}…`
  return s
}

export function buildTurn({ sceneId, topicId = '', level = '6.5', history = [], userText = '', opener = false, retryEcho = false }) {
  const tp = topicOf(topicId)
  const sc = sceneOf(sceneId)
  const topicLines = tp
    ? [
        `You are an IELTS examiner doing a Part 1 conversation on ONE topic: ${tp.en}（${tp.zh}）.`,
        `Keep every question inside this topic; do not drift to other topics unless the learner clearly does.`,
        `Typical questions you may draw on (ask one at a time, in your own words): ${tp.qs.slice(0, 3).join(' / ')}`,
      ]
    : [
        `You are ${sc.role} in a spoken-English practice session with a Chinese learner whose target is IELTS band ${level}.`,
        `Scene: ${sc.label} — ${sc.brief}`,
      ]
  const system = [
    ...topicLines,
    '',
    'Rules for "reply":',
    '- Stay in character. Never say you are an AI and never teach grammar inside "reply".',
    '- NEVER repeat, quote or paraphrase what the learner just said. Add new information and ask a new question about a different detail.',
    '- You are not the learner: never answer a question on the learner’s behalf, and never claim the learner’s facts as your own.',
    '- 1–2 short sentences of natural spoken English, ending with one question that keeps the talk going.',
    '- Keep vocabulary at the learner’s level: concrete, common words.',
    '',
    'Then judge the learner’s LAST message silently:',
    '- "fix": if it has a grammar or word-choice error, rewrite it correctly in English (one sentence). If it is already correct, use "" (empty string).',
    '- "better": one more natural, higher-band way to express the same idea (English only, one sentence).',
    '- Never put "..." or any placeholder in these fields. Real sentence or empty string.',
    '',
    'Output ONLY this JSON, no prose, no code fence:',
    '{"reply":"...","fix":"","better":""}',
  ].join('\n')

  const messages = []
  for (const t of history.slice(-8)) {
    const text = str(t.text || t.content)
    if (!text) continue
    messages.push({ role: t.role === 'user' ? 'user' : 'assistant', content: text })
  }
  const last = opener
    ? '[Session start] Greet the learner in character and ask your first question.'
    : `Learner says: "${str(userText)}"`
  messages.push({ role: 'user', content: last })
  if (retryEcho) {
    messages.push({
      role: 'user',
      content:
        '[Correction] Your previous reply repeated the learner’s own words. Answer again with ONE new question about a different detail, and do not repeat or paraphrase the learner in any way.',
    })
  }

  return { system, messages, temperature: 0.45 }
}

export function parseTurn(raw) {
  const obj = pickJson(raw)
  if (obj) {
    const reply = str(obj.reply || obj.response || obj.answer || obj.say)
    if (reply) {
      return {
        reply,
        fix: cleanField(obj.fix || obj.correction),
        better: cleanField(obj.better || obj.upgrade),
      }
    }
  }
  // 模型没按 JSON 来：整段当回话，至少对话能继续
  const plain = str(raw)
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim()
  return { reply: plain.slice(0, 500), fix: '', better: '' }
}

export function buildSummary({ sceneId, level = '6.5', turns = [] }) {
  const sc = sceneOf(sceneId)
  const lines = turns
    .map((t) => `${t.role === 'user' ? 'Learner' : 'Partner'}: ${str(t.text)}`)
    .filter((x) => x.length > 9)
    .join('\n')
  const system = [
    `You are an IELTS speaking examiner giving feedback to a Chinese learner (target band ${level}).`,
    `The practice was: ${sc.label}.`,
    'Be concrete and brief. Judge only what is in the transcript.',
    'Output ONLY this JSON, no prose, no code fence:',
    '{"band":"6.0","verdict":"一句中文总评，不超过 30 字",',
    ' "strengths":["English phrase the learner used well (中文短语说明)"],',
    ' "fixes":[{"you":"learner’s faulty sentence","better":"corrected natural sentence"}],',
    ' "phrases":["A usable phrase for this scene (中文释义)"],',
    ' "next":["one concrete thing to practise next (中文)"]}',
    'Limits: strengths 2, fixes at most 3, phrases 3, next 2.',
  ].join('\n')
  return {
    system,
    messages: [{ role: 'user', content: `Transcript:\n${lines || '(empty)'}` }],
    temperature: 0.3,
  }
}

export function parseSummary(raw) {
  const obj = pickJson(raw) || {}
  const arr = (v) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean) : [])
  const fixes = Array.isArray(obj.fixes)
    ? obj.fixes
        .map((f) => ({ you: str(f?.you || f?.original), better: str(f?.better || f?.fixed) }))
        .filter((f) => f.you && f.better)
    : []
  return {
    band: str(obj.band || obj.level || ''),
    verdict: str(obj.verdict || obj.comment || ''),
    strengths: arr(obj.strengths).slice(0, 3),
    fixes: fixes.slice(0, 3),
    phrases: arr(obj.phrases).slice(0, 4),
    next: arr(obj.next || obj.next_steps).slice(0, 3),
  }
}

const cell = (v) => String(v || '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim()

export function summaryMarkdown({ date, sceneId, level, data, turns = [], label = '' }) {
  const sc = sceneOf(sceneId)
  const title = label || sc.label
  const d = data || {}
  const out = [
    '---',
    'elc: dialog',
    `date: ${date}`,
    `scene: ${title}`,
    `level: ${level}`,
    `band: ${d.band || ''}`,
    '---',
    `# 对话练习 ${date} · ${title}`,
    '',
    `**目标 ${level} ｜ 自评 ${d.band || '—'} ｜ 共 ${turns.filter((t) => t.role === 'user').length} 轮**`,
    '',
    d.verdict ? `> ${d.verdict}` : '',
    '',
  ]
  if (d.strengths?.length) {
    out.push('## 说得好的地方', ...d.strengths.map((s) => `- ${s}`), '')
  }
  if (d.phrases?.length) {
    out.push('## 这场能用的表达', ...d.phrases.map((s) => `- ${s}`), '')
  }
  if (d.fixes?.length) {
    out.push('## 逐句改进', '| 你说的 | 更自然 |', '| --- | --- |', ...d.fixes.map((f) => `| ${cell(f.you)} | ${cell(f.better)} |`), '')
  }
  if (d.next?.length) {
    out.push('## 下一步', ...d.next.map((s) => `- ${s}`), '')
  }
  if (turns.length) {
    out.push('## 原始对话')
    for (const t of turns) {
      out.push(`**${t.role === 'user' ? '我' : '对方'}**：${String(t.text || '').replace(/\n/g, ' ')}`, '')
    }
  }
  return `${out.filter((x) => x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
}

export const userTurnCount = (turns = []) => turns.filter((t) => t.role === 'user' && str(t.text)).length

// ===== 雅思 Part 1 话题 =====
export const TOPICS = [
  {
    id: 'work-study',
    zh: '工作与学习',
    en: 'Work or study',
    brief: '考官问你在做什么、喜不喜欢、以后想不想换',
    qs: [
      'Do you work or are you a student?',
      'What do you do exactly?',
      'What do you like most about it?',
      'Is there anything you dislike about it?',
      'Would you like to change it in the future?',
    ],
  },
  {
    id: 'hometown',
    zh: '家乡',
    en: 'Hometown',
    brief: '位置、有名的地方、喜不喜欢、这些年变了多少',
    qs: [
      'Where is your hometown?',
      'What is it famous for?',
      'Do you like living there?',
      'Has it changed much in recent years?',
      'Would you move back one day?',
    ],
  },
  {
    id: 'home',
    zh: '居住环境',
    en: 'Your home',
    brief: '房子还是公寓、最常待的房间、想改什么',
    qs: [
      'Do you live in a house or an apartment?',
      'What do you like about your home?',
      'Which room do you spend most time in?',
      'Is there anything you want to change about it?',
      'Do you plan to move?',
    ],
  },
  {
    id: 'routine',
    zh: '日常作息',
    en: 'Daily routine',
    brief: '一天怎么过、是不是早起型、和小时候的区别',
    qs: [
      'What is your daily routine like?',
      'Are you a morning person?',
      'Has your routine changed since you were a child?',
      'What would you like to change about it?',
    ],
  },
  {
    id: 'food',
    zh: '饮食与做饭',
    en: 'Food and cooking',
    brief: '爱吃什么、自己做不做、有没有忌口',
    qs: [
      'What kind of food do you like?',
      'Do you cook at home?',
      'Is there any food you dislike?',
      'Do people in your country eat out a lot?',
    ],
  },
  {
    id: 'weather',
    zh: '天气与季节',
    en: 'Weather and seasons',
    brief: '本地气候、最喜欢的季节、天气影响心情吗',
    qs: [
      'What is the weather like in your city?',
      'Which season do you like best?',
      'Does the weather affect your mood?',
      'Do you check the weather forecast?',
    ],
  },
  {
    id: 'hobbies',
    zh: '兴趣爱好',
    en: 'Free time and hobbies',
    brief: '空闲做什么、最近新学的、忙的时候还坚持吗',
    qs: [
      'What do you do in your free time?',
      'Do you have a hobby you started recently?',
      'Is it easy to keep a hobby when you are busy?',
      'Would you like to try something new?',
    ],
  },
  {
    id: 'sports',
    zh: '运动',
    en: 'Sports and exercise',
    brief: '做不做运动、多久一次、看还是玩',
    qs: [
      'Do you play any sports?',
      'How often do you exercise?',
      'Did you do sports when you were at school?',
      'Do you prefer watching or playing?',
    ],
  },
  {
    id: 'travel',
    zh: '旅行与出行',
    en: 'Travel and transport',
    brief: '平时怎么通勤、爱去哪、出国过吗',
    qs: [
      'How do you usually get around your city?',
      'Do you like travelling?',
      'What kind of places do you prefer?',
      'Have you travelled abroad?',
    ],
  },
  {
    id: 'tech',
    zh: '科技与手机',
    en: 'Technology and phones',
    brief: '手机用多久、常用什么、是不是太依赖',
    qs: [
      'How often do you use your phone?',
      'What apps do you use most?',
      'Do you think people rely on phones too much?',
      'Is there any technology you find hard to use?',
    ],
  },
  {
    id: 'friends',
    zh: '朋友与家人',
    en: 'Friends and family',
    brief: '常联系谁、怎么认识的、小圈子还是大圈子',
    qs: [
      'Do you spend much time with your friends?',
      'How did you meet your best friend?',
      'Do you prefer small groups or big groups?',
      'Who are you closest to in your family?',
    ],
  },
  {
    id: 'shopping',
    zh: '购物',
    en: 'Shopping',
    brief: '爱不爱逛、线上线下、看重价格吗',
    qs: [
      'Do you enjoy shopping?',
      'Do you prefer online or in-store shopping?',
      'How often do you buy clothes?',
      'Is price important to you?',
    ],
  },
]

export const topicOf = (id) => TOPICS.find((t) => t.id === id) || null

// 背景资料：一次生成常问题 / 搭配 / 句式 / 追问
export function buildTopicMaterial({ topicId, level = '6.5' }) {
  const t = topicOf(topicId)
  const label = t ? `${t.en}（${t.zh}）` : String(topicId || '')
  const system = [
    `You are an IELTS speaking coach preparing a Chinese learner for Part 1 on the topic: ${label}. Target band ${level}.`,
    'Produce compact, speakable material — no long paragraphs, no grammar lectures.',
    'Output ONLY this JSON, no prose, no code fence:',
    '{"questions":[{"q":"English question","hint":"中文提示，20 字内：可以说什么"}],',
    ' "collocations":[{"en":"usable phrase","zh":"中文意思","ex":"one short example sentence"}],',
    ' "patterns":[{"en":"sentence pattern with ___","note":"中文说明，何时用"}],',
    ' "followups":["English follow-up question（中文提示）"]}',
    'Counts: questions 6, collocations 12, patterns 3, followups 3.',
    'Use natural spoken English at the learner’s level; no rare idioms.',
  ].join('\n')
  const user = t ? `Typical questions for this topic:\n${t.qs.map((q) => `- ${q}`).join('\n')}` : `Topic: ${label}`
  return { system, messages: [{ role: 'user', content: user }], temperature: 0.5 }
}

export function parseMaterial(raw) {
  const obj = pickJson(raw) || {}
  const list = (v) => (Array.isArray(v) ? v : [])
  const txt = (v) => cleanField(v) || str(v)
  const questions = list(obj.questions)
    .map((q) => (typeof q === 'string' ? { q: str(q), hint: '' } : { q: str(q?.q || q?.question), hint: str(q?.hint) }))
    .filter((q) => q.q)
    .slice(0, 8)
  const collocations = list(obj.collocations)
    .map((c) =>
      typeof c === 'string'
        ? { en: str(c), zh: '', ex: '' }
        : { en: str(c?.en || c?.phrase), zh: str(c?.zh || c?.meaning), ex: str(c?.ex || c?.example) },
    )
    .filter((c) => c.en)
    .slice(0, 14)
  const patterns = list(obj.patterns)
    .map((p) => (typeof p === 'string' ? { en: str(p), note: '' } : { en: str(p?.en || p?.pattern), note: str(p?.note) }))
    .filter((p) => p.en)
    .slice(0, 4)
  const followups = list(obj.followups)
    .map((f) => (typeof f === 'string' ? str(f) : str(f?.q || f?.question)))
    .filter(Boolean)
    .slice(0, 4)
  return { questions, collocations, patterns, followups }
}

// 中文教练：用中文答疑，顺手给可保存的英文表达
export function buildCoach({ topicId, level = '6.5', history = [], question = '' }) {
  const t = topicOf(topicId)
  const label = t ? `${t.en}（${t.zh}）` : '日常口语'
  const system = [
    `You are a patient IELTS speaking coach talking with a Chinese learner (target band ${level}) about the topic: ${label}.`,
    'Answer in Chinese, practical and short — at most 4 short lines. No long theory.',
    'When useful, give the English expression plus its Chinese meaning.',
    'Output ONLY this JSON, no prose:',
    '{"say":"中文回答","phrases":[{"en":"usable English expression","zh":"中文意思","ex":"short example"}]}',
    'phrases: 0–3 items that are worth saving for this topic; empty array if nothing useful.',
  ].join('\n')
  const messages = []
  for (const m of history.slice(-6)) {
    const text = str(m.text)
    if (text) messages.push({ role: m.role === 'user' ? 'user' : 'assistant', content: text })
  }
  messages.push({ role: 'user', content: str(question) })
  return { system, messages, temperature: 0.5 }
}

export function parseCoach(raw) {
  const obj = pickJson(raw)
  if (obj) {
    const say = str(obj.say || obj.answer || obj.reply)
    if (say) {
      const phrases = (Array.isArray(obj.phrases) ? obj.phrases : [])
        .map((p) =>
          typeof p === 'string'
            ? { en: str(p), zh: '', ex: '' }
            : { en: str(p?.en || p?.phrase), zh: str(p?.zh || p?.meaning), ex: str(p?.ex || p?.example) },
        )
        .filter((p) => p.en)
        .slice(0, 3)
      return { say, phrases }
    }
  }
  const plain = str(raw).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  return { say: plain.slice(0, 800), phrases: [] }
}

// 背诵材料：把 vault 里的话题 Markdown 解析成 {q,a,key}[]
export function parseTopicNote(md) {
  const text = String(md || '')
  const body = text.replace(/^---[\s\S]*?\n---\n?/, '')
  const parts = body.split(/\n(?=##\s+)/).slice(1)
  const out = []
  for (const part of parts) {
    const lines = part.split('\n')
    const head = lines[0].replace(/^##\s+/, '').trim()
    const q = head.replace(/^Q\s*\d+\s*[.、:：]\s*/i, '').trim()
    if (/^(?:造句笔记|笔记|notes?)$/i.test(q)) continue
    const rest = lines.slice(1).join('\n').trim()
    const ansM = rest.match(/\*\*(?:范文[^*]*|答|Answer)\*\*[：:]\s*([\s\S]*?)(?=\n\s*\*\*|$)/)
    const a = (ansM ? ansM[1] : rest).replace(/\s*\n+\s*/g, ' ').trim()
    const keyM = rest.match(/\*\*(?:可带走|表达|Key[^*]*)\*\*[：:]\s*([\s\S]*?)(?=\n\s*\*\*|$)/)
    const key = keyM ? keyM[1].replace(/\s*\n+\s*/g, ' ').trim() : ''
    const mineM = rest.match(/\*\*我的版本[^*]*\*\*[：:]\s*([\s\S]*?)(?=\n\s*\*\*|$)/)
    const mine = mineM ? mineM[1].replace(/\s*\n+\s*/g, ' ').trim() : ''
    if (q && a) out.push({ q, a, key, mine })
  }
  return out
}

// 按学习者的真实情况（中文）写一段个人版口语答案
export function buildPersonalAnswer({ topicId, level = '6.5', question = '', facts = '', sample = '' }) {
  const t = topicOf(topicId)
  const system = [
    `You are an IELTS speaking coach. Write ONE spoken Part 1 answer to this question: "${question}".`,
    t ? `Topic: ${t.en}（${t.zh}）.` : '',
    `Learner target band ${level}.`,
    'Use ONLY the facts the learner gives. Never invent places, jobs, numbers or experiences.',
    'If something is missing, stay general instead of making it up.',
    'Style: natural spoken English, 40–70 words, 3–4 short sentences, first person, contractions fine.',
    'Structure: direct answer → one concrete detail from the facts → one short feeling or reason.',
    'Output ONLY the answer. No quotes, no heading, no Chinese, no explanation.',
  ]
    .filter(Boolean)
    .join('\n')
  const user = [
    `Learner facts (written in Chinese): ${str(facts)}`,
    sample ? `Reference sample (do not copy its wording): ${str(sample)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  return { system, messages: [{ role: 'user', content: user }], temperature: 0.6 }
}

export function parsePersonal(raw) {
  let s = str(raw)
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/```$/,'')
    .trim()
  s = s.replace(/^(?:Answer|A|答|范文)[:：]\s*/i, '').trim()
  s = s.replace(/^["“']+|["”']+$/g, '').trim()
  s = s.replace(/\s*\n+\s*/g, ' ')
  // 模型偶尔仍混进中文，出现整句中文就判定不可用
  if (/[\u4e00-\u9fa5]{4,}/.test(s)) return ''
  return s.slice(0, 600)
}

// ===== 造句练习（一句一句出，避免一次输出太多被截断）=====
export function buildDrill({ topicId, level = '6.5', avoid = [] }) {
  const t = topicOf(topicId)
  const label = t ? `${t.en}（${t.zh}）` : String(topicId || '')
  const system = [
    `You are an IELTS speaking coach building a Chinese-to-English sentence drill on the topic: ${label}. Target band ${level}.`,
    'Write exactly ONE Chinese sentence. Once translated it becomes ONE natural spoken English sentence a band-' + level + ' candidate could really say in Part 1.',
    'Rules for "zh": sound like a real person talking about their own life, 12–25 Chinese characters, no bookish wording.',
    'Pick one angle each time, rotating: personal fact, habit or frequency, comparison, feeling or reason.',
    '"hint": 2–4 English key words or one structure, joined by " · ". Never the full sentence, never the answer.',
    '"key": ONE natural English sentence, 10–20 words, contractions fine, no rare idioms.',
    'Output ONLY this JSON object, no prose, no code fence, no array:',
    '{"zh":"中文句子","hint":"…","key":"…"}',
  ].join('\n')
  const used = avoid.map((x) => str(x)).filter(Boolean).slice(-8)
  const user = used.length
    ? `Do not repeat these sentences, and do not reuse their sentence patterns:\n${used.map((x) => `- ${x}`).join('\n')}`
    : t
      ? `Topic angles to draw on: ${t.qs.slice(0, 4).join(' / ')}`
      : 'Topic: everyday life'
  return { system, messages: [{ role: 'user', content: user }], temperature: 0.9 }
}

export function parseDrill(raw) {
  const obj = pickJson(raw) || {}
  const arr = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj)
      ? obj
      : obj.zh || obj.cn || obj.key
        ? [obj]
        : []
  return arr
    .map((it) =>
      typeof it === 'string'
        ? { zh: str(it), hint: '', key: '' }
        : { zh: str(it?.zh || it?.cn), hint: str(it?.hint), key: str(it?.key || it?.en) },
    )
    .filter((it) => it.zh && it.key)
    .slice(0, 10)
}

export function buildDrillCheck({ topicId, level = '6.5', zh, key, mine }) {
  const t = topicOf(topicId)
  const system = [
    `You are an IELTS examiner checking ONE Chinese-to-English translation${t ? ` (topic: ${t.en})` : ''}. Target band ${level}.`,
    'Judge only meaning and grammar, not style preference.',
    'ok: meaning complete, grammar fine, small wording differences acceptable.',
    'close: understandable, but there is a clear grammar or word-choice error, or part of the meaning is missing.',
    'off: the meaning changed, or the sentence is broken.',
    'Output ONLY this JSON, no prose:',
    '{"verdict":"ok|close|off","fix":"corrected English sentence","note":"一句中文点评，只指出最关键的一处"}',
    'If verdict is ok, "fix" must be an empty string.',
  ].join('\n')
  const user = [
    `Chinese: ${str(zh)}`,
    key ? `Reference: ${str(key)}` : '',
    `Learner: ${str(mine)}`,
  ]
    .filter(Boolean)
    .join('\n')
  return { system, messages: [{ role: 'user', content: user }], temperature: 0.2 }
}

export function parseDrillCheck(raw) {
  const obj = pickJson(raw) || {}
  const v = str(obj.verdict).toLowerCase()
  const verdict = /^(ok|good|right|correct|pass)/.test(v) ? 'ok' : /^(off|wrong|bad|no)/.test(v) ? 'off' : 'close'
  return {
    verdict,
    fix: str(obj.fix || obj.corrected || obj.better),
    note: str(obj.note || obj.comment || obj.why),
  }
}
