// 跑法：node obsidian-plugin/test/entry-quiz-test.mjs
// 只测纯函数出题逻辑，不需要 Obsidian。
import {
  buildEntryQuestions,
  entryContext,
  entryWordRe,
  mergeProgressData,
  mergeMapData,
  mergeReviewLog,
  reviewLogKey,
  pickRoundRows,
  parseGlossText,
  sanitizePack,
  axisOf,
  entryCloze,
  entryQuestion,
  glossOf,
  normalizeAnswer,
  splitPrep,
} from '../src/entry-quiz.js'

let pass = 0
let fail = 0
const ok = (cond, name, extra) => {
  if (cond) {
    pass += 1
  } else {
    fail += 1
    console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra))
  }
}

// —— 文本工具 ——
ok(glossOf({ meaning: '占（比例）' }) === '占（比例）', 'gloss 保留短括注')
ok(glossOf({ meaning: '① 解决方案 ② 溶液（化学必考）' }) === '解决方案', 'gloss 砍第二义', glossOf({ meaning: '① 解决方案 ② 溶液（化学必考）' }))
ok(glossOf({ core: '力量；权力' }) === '力量', 'core 多义取首')
ok(normalizeAnswer("Each Other’s") === "each other's", '拼写归一化')
ok(JSON.stringify(splitPrep('account for')) === JSON.stringify({ head: 'account', tail: 'for' }), '拆搭配')
ok(splitPrep('play to strengths') === null, '非介词结尾不拆')

// —— 挖空 ——
const item = {
  paragraphs: [
    { id: 1, text: 'The number of participants fluctuated marginally between 20 and 40 over the period.' },
    { id: 2, text: 'A viable solution was proposed by the committee last year.' },
  ],
  sentenceTranslations: [{ en: 'The fabric remained fast after washing.', zh: '' }],
}
const cloze = entryCloze(item, 'viable')
ok(cloze && cloze.prompt.includes('______') && cloze.quote.includes('viable'), '挖空命中', cloze)

// —— 题型路由 ——
const pool = [
  { word: 'viable', gloss: '可行的', pos: 'adj', cat: 'word' },
  { word: 'fabric', gloss: '织物', pos: 'n', cat: 'word' },
  { word: 'solution', gloss: '解决方案', pos: 'n', cat: 'word' },
  { word: 'account for', gloss: '占（比例）', pos: 'phrase', cat: 'collocation' },
  { word: 'peak at', gloss: '达到峰值', pos: 'phrase', cat: 'collocation' },
  { word: 'annotate', gloss: '注释', pos: 'v', cat: 'word' },
]
const row = (word, level, cat = 'word', pos = 'n', meaning = '测试释义') => ({
  key: `4-1-1::${word}`,
  entry: { word, level, pos, category: cat, core: meaning },
  vocab: { word, pos, meaning, category: cat },
})

const q1 = entryQuestion(item, row('viable', 0, 'word', 'adj.', '可行的'), pool)
ok(q1.kind === 'mc' && q1.options.length === 4, 'L0 单词 → 四选一', q1)
ok(q1.options[q1.answer.charCodeAt(0) - 65] === '可行的', 'L0 正确项就位', q1.options)

const q2 = entryQuestion(item, row('account for', 2, 'collocation', 'phrase', '占（比例）'), pool)
ok(q2.kind === 'mc' && q2.tag === '搭配补全' && q2.options[q2.answer.charCodeAt(0) - 65] === 'for', 'L2 搭配 → 补介词', q2)

// 答完后要能给出每个选项对应的词
ok(q1.optionNotes.length === q1.options.length, '每个选项都有对应词', q1.optionNotes)
ok(q1.optionNotes[q1.answer.charCodeAt(0) - 65] === 'viable', '正确项 note 是原词', q1.optionNotes)
ok(new Set(q1.optionNotes.map((w) => String(w).toLowerCase())).size === 4, 'note 四个词互不重复', q1.optionNotes)
const wrongIdx = [0, 1, 2, 3].filter((i) => i !== q1.answer.charCodeAt(0) - 65)
ok(wrongIdx.every((i) => q1.optionNotes[i] && q1.optionNotes[i] !== 'viable'), '干扰项 note 指向各自的词', q1.optionNotes)
ok(q2.optionNotes[q2.answer.charCodeAt(0) - 65] === 'account for', '搭配正确项 note 是完整短语', q2.optionNotes)

const q3 = entryQuestion(item, row('viable', 2, 'word', 'adj.', '可行的'), pool)
ok(q3.kind === 'spell' && q3.answer === 'viable' && /v·+/.test(q3.sub), 'L2 单词 → 拼写', q3)

const q4 = entryQuestion(item, row('viable', 4, 'word', 'adj.', '可行的'), pool)
ok(q4.kind === 'spell' && q4.tag === '看句填词' && q4.prompt.includes('______'), 'L4 单词 → 挖空', q4)

const q5 = entryQuestion(item, row('account for', 4, 'collocation', 'phrase', '占（比例）'), pool)
ok(q5.kind === 'spell' && q5.answer === 'account for' && /a f/.test(q5.sub), 'L4 搭配 → 整条拼写', q5)

const q6 = entryQuestion(item, row('annotate', 0, 'word', 'v.', '注释'), [
  { word: 'x', gloss: '可行的', pos: 'v', cat: 'word' },
  { word: 'y', gloss: '织物', pos: 'v', cat: 'word' },
  { word: 'z', gloss: '解决方案', pos: 'v', cat: 'word' },
])
ok(q6.kind === 'mc' && q6.options.length === 4, '干扰项互不重复', q6)

const q7 = entryQuestion(item, row('lonely', 0, 'word', 'n.', '孤词'), [])
ok(q7 && q7.kind === 'spell', '凑不出干扰项时退拼写', q7)

// —— 一轮批量 ——
const rows = [
  row('viable', 0, 'word', 'adj.', '可行的'),
  row('account for', 2, 'collocation', 'phrase', '占（比例）'),
  row('peak at', 4, 'collocation', 'phrase', '达到峰值'),
]
const quiz = buildEntryQuestions(item, rows, pool)
ok(quiz.length === 3, '批量出题条数', quiz.length)
ok(new Set(quiz.map((q) => q.key)).size === 3, 'key 唯一')

// —— AI 词包：统一短义 + 同域干扰项 ——
const r1 = row('resourcefulness', 0, 'word', 'n.', '文中指儿童在游戏中表现出的机智')
const packs = new Map([
  [r1.key, { gloss: '机智', d: [{ zh: '时长', en: 'duration' }, { zh: '误解', en: 'misconception' }, { zh: '图解', en: 'graphic illustration' }] }],
])
const pq = buildEntryQuestions(item, [r1], pool, packs)[0]
ok(pq && pq.kind === 'mc', '词包出选择题', pq)
ok(pq.options.includes('机智'), '词包用 AI 短义作正确项', pq.options)
ok(pq.options.every((o) => o.length <= 8), '四个选项都是短义', pq.options)
ok(pq.options[pq.answer.charCodeAt(0) - 65] === '机智', '答案指向正确项', pq)
ok(pq.optionNotes.length === 4 && pq.optionNotes.includes('misconception'), '干扰项带回英文词', pq.optionNotes)
// 词包缺一条时回退本地池
const r2 = row('viable', 0, 'word', 'adj.', '可行的')
const fq = entryQuestion(item, r2, pool, { gloss: '可行的', d: [{ zh: '上升' }] })
ok(fq && fq.kind === 'mc' && fq.options.includes('可行的'), '词包不全回退本地', fq && fq.options)


// —— 提示：原句上下文 ——
const ctxItem = {
  paragraphs: [
    { id: 1, text: 'Play is a serious business. Resourcefulness in children shows when they invent games.' },
    { id: 2, text: 'Nothing here mentions it.' },
  ],
  sentenceTranslations: [{ en: 'Resourcefulness in children shows when they invent games.', zh: '孩子的机智体现在他们自己发明游戏。' }],
}
const ctx = entryContext(ctxItem, 'resourcefulness')
ok(ctx.length === 1, '提示命中唯一含该词的句子', ctx)
ok(ctx[0].pid === 1 && ctx[0].zh.includes('机智'), '提示带段号与译文', ctx)
ok(entryContext(ctxItem, 'nowhere').length === 0, '没有原句返回空')

// —— 原句匹配要吃得下词形变化 / 连字符 / 省略号 / 搭配拆开 ——
const flex = {
  paragraphs: [
    { id: 1, text: 'The researchers pioneered a method that many colleagues later copied.' },
    { id: 2, text: 'Adages such as this one rarely survive contact with real data.' },
    { id: 3, text: 'Most decision makers ignored the warning signs for years.' },
    { id: 4, text: 'It is not merely cheap but also remarkably durable.' },
    { id: 5, text: 'Their approach proved incompatible with the older framework.' },
  ],
  sentenceTranslations: [],
}
ok(entryContext(flex, 'pioneer').length === 1, '词形变化：pioneer → pioneered')
ok(entryContext(flex, 'adage').length === 1, '词形变化：adage → adages')
ok(entryContext(flex, 'decision-maker').length === 1, '连字符宽松：decision-maker → decision makers')
ok(entryContext(flex, 'not only...but also').length === 1, '省略号搭配：not only...but also')
ok(entryContext(flex, 'incompatible with').length === 1, '整条搭配命中')
ok(entryContext(flex, 'incompatible upon').length === 1, '搭配找不到时退回实词')
ok(entryWordRe('wobble').test('the table wobbled'), '去 e 词形：wobble → wobbled')

// —— 选项去重：AI 给重复/同义重复时不能出现两个一样的选项 ——
const rd = row('adage', 0, 'word', 'n.', '谚语，格言')
const dupPack = {
  gloss: '谚语',
  d: [
    { zh: '谚语', en: 'proverb' },
    { zh: '谚语 ', en: 'saying' },
    { zh: '格言', en: 'maxim' },
    { zh: '轶事', en: 'anecdote' },
  ],
}
const dq = entryQuestion(item, rd, pool, dupPack)
ok(dq && dq.options.length === 4, '去重后仍凑满四项', dq && dq.options)
ok(new Set(dq.options).size === 4, '四个选项互不相同', dq.options)
ok(dq.options.filter((o) => o === '谚语').length === 1, '正确义只出现一次', dq.options)

// —— 同维度近似干扰项要挡掉（appreciably = 明显地，不能拿「显著地」当干扰） ——
const rA = row('appreciably', 0, 'word', 'adv.', '明显地')
const nearPack = {
  gloss: '明显地',
  d: [
    { zh: '显著地', en: 'markedly' },
    { zh: '相当大地', en: 'considerably' },
    { zh: '明显', en: 'noticeable' },
  ],
}
const nearQ = entryQuestion(item, rA, pool, nearPack)
ok(!nearQ.options.includes('显著地'), '程度副词近义干扰被挡掉', nearQ && nearQ.options)
ok(!nearQ.options.includes('相当大地'), '同程度轴干扰被挡掉', nearQ && nearQ.options)
ok(!nearQ.options.includes('明显'), '汉字重叠的同义改写被挡掉', nearQ && nearQ.options)
const okPack = {
  gloss: '明显地',
  d: [
    { zh: '偶尔地', en: 'occasionally' },
    { zh: '公开地', en: 'openly' },
    { zh: '自愿地', en: 'willingly' },
  ],
}
const okQ = entryQuestion(item, rA, pool, okPack)
ok(okQ.optionNotes.includes('occasionally') && okQ.optionNotes.includes('openly'), '不同维度的干扰项正常通过', okQ && okQ.optionNotes)

// —— 两台设备的进度合并（坚果云整文件覆盖的兜底） ——
const mineP = { items: { 'a::x': { word: 'x', lastAt: '2026-12-19T10:00:00Z' }, 'a::y': { word: 'y', lastAt: '2026-12-19T09:00:00Z' } } }
const diskP = { items: { 'a::x': { word: 'x', lastAt: '2026-12-19T08:00:00Z' }, 'a::z': { word: 'z', lastAt: '2026-12-18T08:00:00Z' } } }
const mp = mergeProgressData(mineP, diskP)
ok(Object.keys(mp.data.items).length === 3, '并集：本机新 key 与磁盘独有 key 都保留', Object.keys(mp.data.items))
ok(mp.data.items['a::x'].lastAt === '2026-12-19T10:00:00Z', '同 key 保留判分更新的那条', mp.data.items['a::x'])
const mp2 = mergeProgressData({ items: { 'a::x': { lastAt: '2026-12-19T07:00:00Z' } } }, { items: { 'a::x': { lastAt: '2026-12-19T11:00:00Z' } } })
ok(mp2.data.items['a::x'].lastAt === '2026-12-19T11:00:00Z', '磁盘更新时不回退')
ok(mergeProgressData({ items: { 'a::x': {} } }, null).data.items['a::x'] !== undefined, '没有磁盘文件时原样返回')

// —— 缓存类文件的写前合并（entry-pack / entry-explain / progress）——
const mineC = { version: 1, items: { k1: { gloss: '旧的', at: '2026-12-19T07:00:00Z' }, k2: { gloss: '本机新', at: '2026-12-19T12:00:00Z' } } }
const diskC = { version: 1, items: { k1: { gloss: '磁盘新', at: '2026-12-19T11:00:00Z' }, k3: { gloss: '另一台', at: '2026-12-19T09:00:00Z' } } }
const mc = mergeMapData(mineC, diskC)
ok(Object.keys(mc.data.items).length === 3, '缓存并集：本机独有 + 磁盘独有都留着', Object.keys(mc.data.items))
ok(mc.data.items.k1.gloss === '磁盘新', '同 key 取 at 较新的那条', mc.data.items.k1)
ok(mc.data.items.k2.gloss === '本机新', '本机更新时不回退', mc.data.items.k2)
ok(mc.merged === 2, '合并条数按实际改动算', mc.merged)
const drop = mergeMapData({ version: 1, items: {} }, diskC, { drop: ['k1'] })
ok(drop.data.items.k1 === undefined && drop.data.items.k3, 'drop 的 key 不被盘上旧版复活', Object.keys(drop.data.items))
const lastAtMerge = mergeMapData(
  { items: { s1: { lastAt: '2026-12-19T08:00:00Z' } } },
  { items: { s1: { lastAt: '2026-12-19T09:00:00Z' } } },
  { field: 'lastAt' },
)
ok(lastAtMerge.data.items.s1.lastAt === '2026-12-19T09:00:00Z', '篇级进度按 lastAt 取新', lastAtMerge.data.items.s1)
ok(mergeMapData({ items: {} }, null).merged === 0, '没有磁盘文件时不算合并')

// —— 复习日志：行并集 + 去重 + 按时间排序 ——
const l1 = '{"at":"2026-12-19T10:00:00Z","kind":"entry","seq":"4-4-1","word":"rub","ok":true}'
const l2 = '{"at":"2026-12-19T10:05:00Z","kind":"entry","seq":"4-4-1","word":"rob","ok":false}'
const l3 = '{"at":"2026-12-19T10:03:00Z","kind":"article","key":"4-4-2","title":"x"}'
const ml = mergeReviewLog(`${l2}\n`, `${l1}\n${l3}\n`)
const mlLines = ml.text.trim().split('\n')
ok(mlLines.length === 3, '日志并集：两边行都留', mlLines.length)
ok(mlLines[0] === l1 && mlLines[1] === l3 && mlLines[2] === l2, '按 at 时间排序', mlLines)
ok(mergeReviewLog(`${l1}\n`, `${l1}\n`).text.trim().split('\n').length === 1, '同一行不重复')
ok(reviewLogKey(l1) === reviewLogKey(`${l1}`), '去重键稳定')
ok(mergeReviewLog('', '').text === '', '两边都空时输出空串')
ok(mergeReviewLog('not json\n', '').text.trim() === 'not json', '损坏行原样保留不丢')

// —— 一轮出哪些词条：今天判过的默认跳过（中断后回来是接着练）——
const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime()
const H = 3600000
const isoZ = (t) => new Date(t).toISOString()
const rowsP = [
  { key: 'a', entry: { level: 0, lastAt: isoZ(NOW - 3 * H), dueAt: isoZ(NOW + 21 * H) } },
  { key: 'b', entry: { level: 2, lastAt: isoZ(NOW - 48 * H), dueAt: isoZ(NOW - 2 * H) } },
  { key: 'c', entry: { level: 1, lastAt: isoZ(NOW - 24 * H), dueAt: isoZ(NOW + 48 * H) } },
  { key: 'd', entry: { level: 6, lastAt: isoZ(NOW - 200 * H), dueAt: null } },
  { key: 'b', entry: { level: 2, lastAt: isoZ(NOW - 48 * H), dueAt: isoZ(NOW - 2 * H) } },
]
const rp = pickRoundRows(rowsP, { now: NOW, maxLevel: 6 })
ok(rp.total === 4, '重复 key 只算一次', rp.total)
ok(rp.picks.map((r) => r.key).join('') === 'bc', '今天练过的 a 被跳过，到期的 b 排前', rp.picks.map((r) => r.key))
ok(rp.skipped === 1 && rp.dueCount === 1, '跳过数与到期数', { skipped: rp.skipped, due: rp.dueCount })
ok(pickRoundRows(rowsP, { now: NOW, maxLevel: 6, again: true }).picks.length === 3, 'again 时整篇重练（不跳今天）')
const rpAll = pickRoundRows([{ key: 'x', entry: { level: 0, lastAt: isoZ(NOW), dueAt: isoZ(NOW + 24 * H) } }], { now: NOW })
ok(rpAll.picks.length === 0 && rpAll.skipped === 1, '今天全练完就本轮为空', rpAll)

// —— 第一步解析要能容错：JSON / 裸文本 / 带前缀 ——
ok(parseGlossText('{"gloss":"明显地","axis":"程度"}').gloss === '明显地', 'JSON 短义解析')
ok(parseGlossText('{"gloss":"明显地","axis":"程度"}').axis === '程度', 'JSON 轴解析')
ok(parseGlossText('明显地').gloss === '明显地', '裸文本也当短义')
ok(parseGlossText('```json\n{"gloss":"明显地"}\n```').gloss === '明显地', '代码块包裹仍能解析')
ok(parseGlossText('短义：明显地。').gloss === '明显地', '去掉「短义：」前缀与句末标点')
ok(parseGlossText('文中指明显可察觉的变化').gloss === '明显可察觉的变化', '去掉「文中指」前缀')

// —— 词包校验（sanitizePack）：语义轴错开 ——
const badAxis = sanitizePack('明显地', '程度', [
  { zh: '显著地', en: 'markedly', axis: '程度' },
  { zh: '相当大地', en: 'considerably', axis: '程度' },
  { zh: '明显', en: 'noticeable' },
])
ok(!badAxis.ok && badAxis.d.length === 0, '同程度轴三项全判不合格', badAxis.d)
ok(badAxis.usedAxis.includes('程度') && badAxis.usedZh.includes('显著地'), '不合格项被记下来供重出避开', badAxis.usedAxis)
const goodAxis = sanitizePack('明显地', '程度', [
  { zh: '偶尔地', en: 'occasionally', axis: '频率' },
  { zh: '公开地', en: 'openly', axis: '方式' },
  { zh: '自愿地', en: 'willingly', axis: '态度评价' },
])
ok(goodAxis.ok && goodAxis.d.length === 3, '不同轴三项全通过', goodAxis.d)
const dupAxis = sanitizePack('明显地', '程度', [
  { zh: '偶尔地', en: 'occasionally', axis: '频率' },
  { zh: '整点地', en: 'hourly', axis: '频率' },
  { zh: '公开地', en: 'openly', axis: '方式' },
  { zh: '自愿地', en: 'willingly', axis: '态度评价' },
])
ok(dupAxis.d.length === 3 && !dupAxis.d.some((x) => x.zh === '整点地'), '同轴第二条被丢、后面补上', dupAxis.d)
ok(axisOf('态度评价') === '态度', '轴名归一', axisOf('态度评价'))

// —— AI 标记 ——
ok(pq.ai === true, '四项都来自 AI 时标记为 AI', pq && pq.ai)
ok(fq.ai === true && fq.aiDistract === 1, '干扰项补齐时仍算 AI 短义，AI 干扰项记 1 条', fq && fq.aiDistract)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
