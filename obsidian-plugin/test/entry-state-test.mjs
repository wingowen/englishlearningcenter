// 跑法：node obsidian-plugin/test/entry-state-test.mjs
// 用真材料 + stub Obsidian 跑词条状态机：建池 → 到期 → 判分 → 升降档 → 归档。
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../..')
const out = path.join(HERE, '.bundle-state.cjs')

await build({
  entryPoints: [path.join(HERE, '../src/main.js')],
  outfile: out,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  alias: { obsidian: path.join(HERE, 'stub-obsidian.js') },
  logLevel: 'silent',
})

const mod = await import(out + '?t=' + Date.now())
const Cls = typeof mod.default === 'function' ? mod.default : mod.default.default
const p = new Cls()

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elc-state-'))
const adapter = {
  exists: async (f) => fs.existsSync(path.join(tmp, f)),
  read: async (f) => fs.readFileSync(path.join(tmp, f), 'utf8'),
  write: async (f, t) => {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true })
    fs.writeFileSync(path.join(tmp, f), t)
  },
}
p.app = {
  vault: {
    adapter,
    on: () => {},
    getAbstractFileByPath: () => null,
    createFolder: async (f) => fs.mkdirSync(path.join(tmp, f), { recursive: true }),
    read: async (f) => fs.readFileSync(path.join(tmp, f), 'utf8'),
  },
}
await p.onload()

const { parseMarkdown } = await import('../src/parser.js')
const md = fs.readFileSync(path.join(ROOT, 'ob/reading/How-much-higher-How-much-faster.md'), 'utf8')
const item = parseMarkdown(md)
item.path = 'reading/How-much-higher-How-much-faster.md'
item.type = 'reading'
console.log('材料词条数', item.vocab.length, '· seq', item.seq)

let pass = 0
let fail = 0
const ok = (c, name, extra) => {
  if (c) pass++
  else {
    fail++
    console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra))
  }
}

// 1. 建池
const rows = await p.ensureEntryPool(item)
ok(rows.length === item.vocab.length, '词条全部入池', rows.length)
const data = await p.loadEntryProgress()
ok(Object.keys(data.items).length === item.vocab.length, '一次建池不重复')
const stats0 = await p.entryStats(item)
ok(stats0.total === item.vocab.length && stats0.due === item.vocab.length, '新池全部今天到期', stats0)

// 2. 一轮：不设上限，到期词条一次过完
const round = await p.entryRound(item)
ok(round.picks.length === item.vocab.length, '一轮覆盖全部到期词条', round.picks.length)
ok(round.dueCount === item.vocab.length && round.filling === false, '到期优先', { due: round.dueCount, filling: round.filling })

// 3. 判分：对 → 升档 +1，下次 3 天
const target = round.picks[0]
const up = await p.gradeEntry(target.key, true, '')
ok(up.prevLevel === 0 && up.level === 1, '答对升一档', up)
const d1 = Math.round((Date.parse(up.dueAt) - Date.now()) / 86400000)
ok(d1 === 3, 'level1 间隔 3 天', d1)
ok(up.archived === false, 'level1 不归档')

// 4. 判分：错 → 降档（最低 0），记错因
const down = await p.gradeEntry(target.key, false, '拼写')
ok(down.level === 0, '答错降一档', down)
const rec = (await p.loadEntryProgress()).items[target.key]
ok(rec.wrong === 1 && rec.kinds.includes('拼写'), '错因落盘', { wrong: rec.wrong, kinds: rec.kinds })
const d2 = Math.round((Date.parse(rec.dueAt) - Date.now()) / 86400000)
ok(d2 === 1, 'level0 间隔 1 天', d2)

// 5. 连对到归档
for (let i = 0; i < 8; i++) await p.gradeEntry(target.key, true, '')
const archived = (await p.loadEntryProgress()).items[target.key]
ok(archived.level === 6 && archived.dueAt === null, '连对到 6 档并归档', archived)

// 6. 归档不再进轮
const round2 = await p.entryRound(item)
ok(!round2.picks.some((r) => r.key === target.key), '归档词条不再出题')

// 7. 建池幂等 + 手改词条表不重置档位
const rows2 = await p.ensureEntryPool(item)
ok(rows2.length === item.vocab.length, '重复建池保持条数')
ok((await p.loadEntryProgress()).items[target.key].level === 6, '重复建池不重置档位')

// 8. reviewQueue 派生篇状态
p.app.vault.getMarkdownFiles = () => [
  { path: item.path, basename: 'How-much-higher-How-much-faster', extension: 'md', stat: { mtime: 1 } },
]
p.app.vault.cachedRead = async () => md
const q = await p.reviewQueue()
ok(Array.isArray(q.due) || Array.isArray(q.later), 'reviewQueue 可运行', Object.keys(q))
const queueRow = [...q.due, ...q.later, ...q.archived, ...q.fresh].find((r) => r.item.path === item.path)
ok(queueRow && queueRow.stats.total === item.vocab.length, '篇行带词条统计', queueRow && queueRow.stats)

// 9. 落盘文件可读
const raw = JSON.parse(fs.readFileSync(path.join(tmp, '_elc/entry-progress.json'), 'utf8'))
ok(Object.keys(raw.items).length === item.vocab.length, 'entry-progress.json 已写盘')
const log = fs.readFileSync(path.join(tmp, '_elc/review-log.jsonl'), 'utf8').trim().split('\n')
ok(log.length === 10 && JSON.parse(log[0]).kind === 'entry', 'review-log 逐条追加', log.length)

console.log(`\n${pass} passed, ${fail} failed`)
console.log('tmp:', tmp)
process.exit(fail ? 1 : 0)
