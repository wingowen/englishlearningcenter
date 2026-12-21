// 校验 ob/ielts100/ 的结构与规模，数字与 docs/plugin/02 一致
// 用法：node scripts/check-ielts100.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMarkdown } from '../obsidian-plugin/src/parser.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'ob', 'ielts100')

// 与 main.js 里的同名辅助保持一致
const elcBlockRe = (name) => new RegExp(`<!-- elc:${name} -->\\n([\\s\\S]*?)\\n<!-- /elc:${name} -->\\n?`)
const stripElcBlock = (t, n) => String(t).replace(elcBlockRe(n), '')

function tableRows(src) {
  const lines = String(src || '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'))
  if (lines.length < 3) return []
  const cells = (line) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim())
  const head = cells(lines[0])
  return lines.slice(2).map((line) => {
    const cols = cells(line)
    return Object.fromEntries(head.map((h, i) => [h, cols[i] ?? '']))
  })
}

function parseWordset(text) {
  const m = elcBlockRe('wordset').exec(String(text))
  if (!m) return []
  const groups = []
  const by = new Map()
  for (const r of tableRows(m[1])) {
    if (!r.word) continue
    const label = r.group || '主题词群'
    let g = by.get(label)
    if (!g) {
      g = { label, words: [] }
      by.set(label, g)
      groups.push(g)
    }
    g.words.push({ word: r.word, meaning: r.meaning })
  }
  return groups
}

const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : []
let bad = 0
let coreSum = 0
let groupSum = 0
let wordSum = 0
let quizSum = 0
let maxCore = 0
const seqs = new Set()

for (const f of files) {
  const raw = fs.readFileSync(path.join(dir, f), 'utf8')
  const groups = parseWordset(raw)
  let d
  try {
    d = parseMarkdown(stripElcBlock(raw, 'wordset'))
  } catch (e) {
    console.log('解析失败', f, e.message)
    bad++
    continue
  }
  const issues = []
  if ((d.paragraphs || []).length !== 3) issues.push(`段落 ${(d.paragraphs || []).length}`)
  if (!(d.translations || []).length) issues.push('无译文')
  if (!d.vocab.length) issues.push('无核心词')
  if (!groups.length) issues.push('无词群')
  if (d.quiz.length !== 4) issues.push(`题 ${d.quiz.length}`)
  if (d.quiz.some((q) => !(q.options || []).includes(q.answer))) issues.push('答案不在选项')
  if (d.type !== 'sentence') issues.push(`type ${d.type}`)
  if (issues.length) {
    console.log('问题', f, issues.join('; '))
    bad++
  }
  seqs.add(d.seq)
  coreSum += d.vocab.length
  maxCore = Math.max(maxCore, d.vocab.length)
  groupSum += groups.length
  wordSum += groups.reduce((n, g) => n + g.words.length, 0)
  quizSum += d.quiz.length
}

console.log({
  文件数: files.length,
  异常篇数: bad,
  seq唯一: seqs.size,
  核心词: coreSum,
  词群组: groupSum,
  词群词: wordSum,
  词条合计: coreSum + wordSum,
  题目数: quizSum,
  单篇核心词最多: maxCore,
})
process.exit(bad || files.length !== 100 || seqs.size !== 100 ? 1 : 0)
