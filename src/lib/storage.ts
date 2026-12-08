import type { VocabEntry } from '../types'

const KEY = 'whale_reading_favorites_v1'

export interface FavoriteItem extends VocabEntry {
  articleId: string
  articleTitle: string
  addedAt: number
}

export function getFavorites(): FavoriteItem[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as FavoriteItem[]) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function isFavorite(key: string): boolean {
  return getFavorites().some((f) => f.key === key)
}

export function toggleFavorite(entry: VocabEntry, articleId: string, articleTitle: string): boolean {
  const list = getFavorites()
  const idx = list.findIndex((f) => f.key === entry.key)
  if (idx >= 0) {
    list.splice(idx, 1)
  } else {
    list.unshift({ ...entry, articleId, articleTitle, addedAt: Date.now() })
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* storage full: silent */
  }
  return idx < 0
}
