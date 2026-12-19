/**
 * 生成可发布的插件产物（main.js / manifest.json / styles.css / versions.json）
 * 用法：
 *   node obsidian-plugin/release.mjs                 # 只构建到 obsidian-plugin/dist
 *   node obsidian-plugin/release.mjs --bump patch    # 版本号 +1 后构建
 *   node obsidian-plugin/release.mjs --to ~/Documents/obsidian-elc-english
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const argv = process.argv.slice(2)
const getArg = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : ''
}

const manifestPath = path.join(HERE, 'manifest.json')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))

const bump = getArg('--bump')
if (bump) {
  const parts = String(manifest.version).split('.').map((n) => parseInt(n, 10) || 0)
  while (parts.length < 3) parts.push(0)
  if (bump === 'major') {
    parts[0] += 1
    parts[1] = 0
    parts[2] = 0
  } else if (bump === 'minor') {
    parts[1] += 1
    parts[2] = 0
  } else {
    parts[2] += 1
  }
  manifest.version = parts.join('.')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`版本号 → ${manifest.version}`)
}

const outDir = path.join(HERE, 'dist')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(HERE, 'src/main.js')],
  outfile: path.join(outDir, 'main.js'),
  bundle: true,
  format: 'cjs',
  target: 'es2020',
  platform: 'browser',
  external: ['obsidian', 'fs', 'path', 'child_process'],
  minify: true,
  logLevel: 'warning',
})

fs.copyFileSync(manifestPath, path.join(outDir, 'manifest.json'))
fs.copyFileSync(path.join(HERE, 'styles.css'), path.join(outDir, 'styles.css'))

const versionsPath = path.join(HERE, 'versions.json')
let versions = {}
if (fs.existsSync(versionsPath)) {
  try {
    versions = JSON.parse(fs.readFileSync(versionsPath, 'utf8'))
  } catch {
    versions = {}
  }
}
versions[manifest.version] = manifest.minAppVersion
fs.writeFileSync(versionsPath, JSON.stringify(versions, null, 2) + '\n')
fs.copyFileSync(versionsPath, path.join(outDir, 'versions.json'))

const size = (f) => `${(fs.statSync(path.join(outDir, f)).size / 1024).toFixed(1)}KB`
console.log(`产物 ${manifest.id}@${manifest.version}  main.js ${size('main.js')}  styles.css ${size('styles.css')}`)

const to = getArg('--to')
if (to) {
  const repo = path.resolve(to.replace(/^~/, process.env.HOME || '~'))
  if (!fs.existsSync(repo)) {
    console.error(`目标目录不存在：${repo}`)
    process.exit(1)
  }
  for (const f of ['main.js', 'manifest.json', 'styles.css', 'versions.json']) {
    fs.copyFileSync(path.join(outDir, f), path.join(repo, f))
  }
  console.log(`已复制到 ${repo}`)
  try {
    execFileSync('git', ['-C', repo, 'add', '-A'], { stdio: 'inherit' })
    execFileSync('git', ['-C', repo, 'commit', '-m', `release ${manifest.version}`], { stdio: 'inherit' })
    execFileSync('git', ['-C', repo, 'tag', manifest.version], { stdio: 'inherit' })
    console.log(`已提交并打 tag ${manifest.version}，执行 git -C ${repo} push --follow-tags 即可发布`)
  } catch (e) {
    console.log('git 提交跳过（没有改动或目录还不是 git 仓库）')
  }
}
