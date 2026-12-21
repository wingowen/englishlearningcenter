/**
 * 打包插件到 ob/.obsidian/plugins/elc-english/
 * 用法：node obsidian-plugin/build.mjs [--vault ob]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const argv = process.argv.slice(2)
const i = argv.indexOf('--vault')
const vault = path.resolve(ROOT, i >= 0 ? argv[i + 1] : 'ob')
const outDir = path.join(vault, '.obsidian', 'plugins', 'elc-english')

fs.mkdirSync(outDir, { recursive: true })
await build({
  entryPoints: [path.join(HERE, 'src/main.js')],
  outfile: path.join(outDir, 'main.js'),
  bundle: true,
  format: 'cjs',
  target: 'es2020',
  platform: 'browser',
  external: ['obsidian', 'fs', 'path', 'child_process'],
  logLevel: 'info',
})
fs.copyFileSync(path.join(HERE, 'manifest.json'), path.join(outDir, 'manifest.json'))
fs.copyFileSync(path.join(HERE, 'styles.css'), path.join(outDir, 'styles.css'))
fs.copyFileSync(path.join(HERE, 'asr-align.py'), path.join(outDir, 'asr-align.py'))
fs.copyFileSync(path.join(HERE, 'asr-transcribe.py'), path.join(outDir, 'asr-transcribe.py'))
fs.copyFileSync(path.join(HERE, 'tts-edge.py'), path.join(outDir, 'tts-edge.py'))

// 让 Obsidian 首次打开就启用插件
const community = path.join(vault, '.obsidian', 'community-plugins.json')
let list = []
if (fs.existsSync(community)) {
  try {
    list = JSON.parse(fs.readFileSync(community, 'utf8'))
  } catch {
    list = []
  }
}
if (!list.includes('elc-english')) list.push('elc-english')
fs.writeFileSync(community, JSON.stringify(list, null, 2))
fs.writeFileSync(path.join(vault, '.obsidian', 'app.json'), JSON.stringify({}, null, 2))

console.log(JSON.stringify({ outDir: path.relative(ROOT, outDir), enabled: list }, null, 2))
