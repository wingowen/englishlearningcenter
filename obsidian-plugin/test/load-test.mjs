import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(HERE, '.bundle.cjs')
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
console.log('keys', Object.keys(mod), typeof mod.default)
const Cls = typeof mod.default === 'function' ? mod.default : mod.default.default
const p = new Cls()
const fs = await import('node:fs')
p.app = { vault: { adapter: {}, on: () => {}, getAbstractFileByPath: () => null, read: async () => '' } }
await p.onload()
console.log('loaded ok; settings', p.settings, 'base', p.base('reading'))

// —— 词条更新 / 删除 ——
const os = await import('node:os')
const nodePath = await import('node:path')
const tmpDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'elc-'))
const tmpFile = nodePath.join(tmpDir, 'test.md')
fs.copyFileSync(new URL('../../ob/reading/Micro-Enterprise-Credit-for-Street-Youth.md', import.meta.url), tmpFile)
const local = { 'reading/test.md': tmpFile }
p.app.vault.getAbstractFileByPath = (path) => (local[path] ? { path } : path.endsWith('vocab-db.json') ? { path } : null)
p.app.vault.read = async (f) => fs.readFileSync(local[f.path], 'utf8')
p.app.vault.modify = async (f, text) => fs.writeFileSync(local[f.path], text)

const art2 = { path: 'reading/test.md', title: 't' }
await p.updateVocab(art2, { word: 'buns', phonetic: '/bʌnz/', pos: 'n.', meaning: '小圆面包', note: '早餐常吃', category: 'word' }, 'buns')
await p.deleteVocab(art2, 'purchase')
const after = fs.readFileSync(tmpFile, 'utf8')
console.log('update rows:', (after.match(/\| buns \|/g) || []).length, '· purchase 残留:', /\| purchase \|/.test(after))
console.log(after.slice(after.indexOf('<!-- elc:vocab -->'), after.indexOf('<!-- elc:vocab -->') + 260))
