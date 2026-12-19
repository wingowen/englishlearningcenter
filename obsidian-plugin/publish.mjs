/**
 * 一键发版到 GitHub（推代码 + 建 Release + 传 main.js/manifest.json/styles.css）
 * 用法：
 *   node obsidian-plugin/publish.mjs              # patch +1
 *   node obsidian-plugin/publish.mjs --bump minor
 *   node obsidian-plugin/publish.mjs --dry-run     # 只构建，不推送
 * 依赖：本机已存 github.com 的 git 凭据（git credential），仓库 remote 用 SSH/HTTPS 均可
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const REPO_DIR = path.join(process.env.HOME || '', 'Documents', 'obsidian-elc')
const argv = process.argv.slice(2)
const dry = argv.includes('--dry-run')
const releaseOnly = argv.includes('--release-only')
const bumpIdx = argv.indexOf('--bump')
const bump = bumpIdx >= 0 ? argv[bumpIdx + 1] : 'patch'

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts })
const capture = (cmd, args, input) =>
  execFileSync(cmd, args, { input, encoding: 'utf8' }).trim()

const remote = capture('git', ['-C', REPO_DIR, 'remote', 'get-url', 'origin'])
// 兼容 https://github.com/o/r.git、git@github.com:o/r.git、ssh://git@ssh.github.com:443/o/r.git（端口不能当 owner）
const clean = remote
  .replace(/^(?:ssh|https?):\/\//, '')
  .replace(/^[^@/]*@/, '')
  .replace(/^[^/]*github\.com(?::\d+)?[:/]/, '')
  .replace(/\.git$/, '')
  .replace(/\/+$/, '')
const [OWNER, REPO] = clean.split('/')
if (!OWNER || !REPO) throw new Error(`无法从 remote 解析 owner/repo：${remote}`)

// 1. 版本号 + 构建产物（--release-only 时跳过，直接用 dist 里现有的）
if (releaseOnly) {
  for (const f of ['main.js', 'manifest.json', 'styles.css']) {
    if (!fs.existsSync(path.join(REPO_DIR, f))) throw new Error(`缺少 ${f}，先跑一次正常发版`)
  }
} else {
  run('node', [path.join(HERE, 'release.mjs'), '--bump', bump, '--to', REPO_DIR])
}
const manifest = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'manifest.json'), 'utf8'))
const TAG = manifest.version
console.log(`→ ${OWNER}/${REPO}@${TAG}`)

if (dry) {
  console.log('dry-run：已构建并提交本地，跳过推送与 Release')
  process.exit(0)
}

// 2. 推送 main 与 tag（--release-only 时 tag 已在远端）
if (!releaseOnly) {
  run('git', ['-C', REPO_DIR, 'push', 'origin', 'main'])
  run('git', ['-C', REPO_DIR, 'push', 'origin', '--tags'])
}

// 3. 建 Release 并上传三个资产
const token = (() => {
  const out = capture('git', ['credential', 'fill'], 'protocol=https\nhost=github.com\n\n')
  const line = out.split('\n').find((l) => l.startsWith('password='))
  return line ? line.slice('password='.length) : ''
})()
if (!token) throw new Error('没找到 GitHub 凭据，先执行一次 git push（HTTPS）或在钥匙串里存 token')

const API = `https://api.github.com/repos/${OWNER}/${REPO}`
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'elc-publish' }

const res = await fetch(`${API}/releases`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    tag_name: TAG,
    name: TAG,
    body: `英语学习中心 ${TAG}`,
    draft: false,
    prerelease: false,
  }),
})
if (!res.ok) throw new Error(`建 Release 失败 ${res.status}：${await res.text()}`)
const release = await res.json()
console.log(`Release ${release.html_url}`)

const uploadUrl = release.upload_url.split('{')[0]
const types = { 'main.js': 'application/javascript', 'manifest.json': 'application/json', 'styles.css': 'text/css' }
for (const [file, type] of Object.entries(types)) {
  const body = fs.readFileSync(path.join(REPO_DIR, file))
  const up = await fetch(`${uploadUrl}?name=${file}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': type, 'Content-Length': String(body.length) },
    body,
  })
  if (!up.ok) throw new Error(`上传 ${file} 失败 ${up.status}：${await up.text()}`)
  console.log(`  ↑ ${file}`)
}
console.log('完成。安卓端 BRAT 里执行 Check for updates 即可拉到新版本。')
