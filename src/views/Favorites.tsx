import { useEffect, useState } from 'react'
import { getFavorites, type FavoriteItem } from '../lib/storage'
import type { VocabEntry } from '../types'

interface Props {
  onWord: (entry: VocabEntry, origin: { id: string; title: string }) => void
  onBack: () => void
}

export function Favorites({ onWord, onBack }: Props) {
  const [items, setItems] = useState<FavoriteItem[]>([])

  useEffect(() => {
    setItems(getFavorites())
  }, [])

  const groups = items.reduce<Record<string, FavoriteItem[]>>((acc, it) => {
    const key = it.articleTitle || '未标注来源'
    ;(acc[key] ||= []).push(it)
    return acc
  }, {})

  return (
    <div className="page with-tabbar">
      <div className="r-head" style={{ paddingLeft: 0 }}>
        <button className="bk" onClick={onBack} aria-label="返回">
          ‹
        </button>
        <div className="tt">
          <b>生词本</b>
          <span>{items.length} 条 · 阅读与听力合并</span>
        </div>
      </div>

      {items.length === 0 && (
        <div className="card" style={{ padding: 18, textAlign: 'center' }}>
          <div className="k">EMPTY</div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 8, lineHeight: 1.8 }}>
            还没有收藏。精读或听力里点开词条卡，右上角 ☆ 收进来。
          </div>
        </div>
      )}

      {Object.entries(groups).map(([title, list]) => (
        <div key={title}>
          <div className="sec" style={{ marginTop: 16 }}>
            <b>{title}</b>
            <i>{list.length} 条</i>
          </div>
          <div className="card plist">
            {list.map((it) => (
              <button
                key={it.key}
                className="prow"
                onClick={() => onWord(it, { id: it.articleId, title: it.articleTitle })}
              >
                <span className="src">{it.category === 'collocation' ? '搭配' : '词'}</span>
                <span className="tt">
                  {it.word || it.key}
                  <span className="sub">{it.meaning}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {items.length > 0 && <div className="foot">点任意一条可重新打开词条卡，★ 取消收藏。</div>}
    </div>
  )
}
