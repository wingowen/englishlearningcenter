import type { VocabEntry } from '../types'

export interface Token {
  text: string
  entry?: VocabEntry
}

const isLetter = (c: string | undefined) => !!c && /[A-Za-z]/.test(c)

/**
 * 按词条长度降序贪心匹配：当前位置找最近的匹配点，命中即切分。
 * 加了词边界判断，避免 "art" 命中 "part"。
 */
export function annotate(text: string, vocab: VocabEntry[]): Token[] {
  const sorted = [...vocab].filter((v) => v.key && v.key.length > 1).sort((a, b) => b.key.length - a.key.length)
  const out: Token[] = []
  const lower = text.toLowerCase()
  let i = 0
  let buf = ''

  while (i < text.length) {
    let hit: { idx: number; entry: VocabEntry } | null = null
    for (const v of sorted) {
      const idx = lower.indexOf(v.key.toLowerCase(), i)
      if (idx === -1) continue
      const before = idx > 0 ? text[idx - 1] : ' '
      const after = text[idx + v.key.length]
      if (isLetter(before) || isLetter(after)) continue
      if (!hit || idx < hit.idx || (idx === hit.idx && v.key.length > hit.entry.key.length)) {
        hit = { idx, entry: v }
      }
    }
    if (!hit) {
      buf += text[i]
      i += 1
      continue
    }
    if (hit.idx > i) buf += text.slice(i, hit.idx)
    if (buf) {
      out.push({ text: buf })
      buf = ''
    }
    out.push({ text: text.slice(hit.idx, hit.idx + hit.entry.key.length), entry: hit.entry })
    i = hit.idx + hit.entry.key.length
  }
  if (buf) out.push({ text: buf })
  return out
}

/** 划词清洗：去首尾标点、压缩空白 */
export function cleanSelection(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[\s"“”'‘’()（）[\]{}<>《》,，.。;；:：!！?？—–-]+/, '')
    .replace(/[\s"“”'‘’()（）[\]{}<>《》,，.。;；:：!！?？—–-]+$/, '')
    .trim()
}

/** 在已有词条里找本地命中（先精确，再包含） */
export function findLocal(text: string, vocab: VocabEntry[]): VocabEntry | undefined {
  const key = text.toLowerCase()
  const exact = vocab.find((v) => v.key.toLowerCase() === key)
  if (exact) return exact
  return vocab.find((v) => v.key.toLowerCase().includes(key) || v.word.toLowerCase().includes(key))
}
