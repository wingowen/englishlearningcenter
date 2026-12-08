import { useMemo } from 'react'
import { MEDIA } from '../data/media'
import type { Article, ListeningMaterial, View, VocabEntry } from '../types'

interface Props {
  articles: Article[]
  materials: ListeningMaterial[]
  onOpenArticle: (a: Article) => void
  onOpenListening: (id: string) => void
  onOpen: (v: View) => void
  onWord: (entry: VocabEntry, origin: { id: string; title: string }) => void
}

/** createdAt 在语料里是毫秒时间戳（数字），兼容字符串形式 */
const ts = (a: Article) => {
  const v = a.createdAt
  if (typeof v === 'number') return v
  const parsed = v ? Date.parse(String(v)) : NaN
  return Number.isNaN(parsed) ? 0 : parsed
}

export function Home({ articles, materials, onOpenArticle, onOpenListening, onOpen, onWord }: Props) {
  const readParagraphs = articles.reduce((n, a) => n + a.paragraphs.length, 0)
  const listenParagraphs = materials.reduce((n, m) => n + m.article.paragraphs.length, 0)
  const readVocab = articles.reduce((n, a) => n + a.vocab.length, 0)
  const listenVocab = materials.reduce((n, m) => n + m.article.vocab.length, 0)
  const total = readVocab + listenVocab

  const pool = useMemo(
    () => [...articles.flatMap((a) => a.vocab), ...materials.flatMap((m) => m.article.vocab)],
    [articles, materials],
  )
  const hero = pool.length ? pool[new Date().getDate() % pool.length] : undefined
  const heroOrigin = useMemo(() => {
    if (!hero) return undefined
    const r = articles.find((a) => a.vocab.includes(hero))
    if (r) return { id: r.id, title: r.title, label: '雅思阅读', entry: hero }
    const l = materials.find((m) => m.article.vocab.includes(hero))
    if (l) return { id: l.id, title: l.title, label: '雅思听力', entry: hero }
    return undefined
  }, [articles, materials, hero])

  const recent = useMemo(() => [...articles].sort((a, b) => ts(b) - ts(a)).slice(0, 3), [articles])

  return (
    <div className="page with-tabbar">
      <header className="hx-top">
        <button className="hx-set" onClick={() => onOpen('settings')}>
          设置
        </button>
        <div className="hx-kicker">English Learning Center</div>
        <h1>英语学习中心</h1>
        <p>
          {articles.length} 篇精读 · {materials.length} 份听力 · {total} 条词条
        </p>
      </header>

      {heroOrigin && (
        <button
          className="hx-hero"
          onClick={() => onWord(heroOrigin.entry, { id: heroOrigin.id, title: heroOrigin.title })}
        >
          <span className="hx-hero-k">Today’s word</span>
          <span className="hx-hero-w">{hero?.word || hero?.key}</span>
          <span className="hx-hero-p">{hero?.phonetic || hero?.pos}</span>
          <span className="hx-hero-m">{hero?.meaning}</span>
          <span className="hx-hero-f">
            来自{heroOrigin.label} · {heroOrigin.title}
          </span>
        </button>
      )}

      <div className="hx-head">
        <span>来源</span>
        <span className="hx-head-r">{readParagraphs + listenParagraphs} 段</span>
      </div>
      <div className="hx-card">
        <button className="hx-row" onClick={() => onOpen('reading')}>
          <span className="hx-row-m">
            <b>雅思阅读</b>
            <em>
              {articles.length} 篇 · {readParagraphs} 段
            </em>
          </span>
          <span className="hx-num">
            {readVocab}
            <i>词条</i>
          </span>
        </button>
        <button className="hx-row" onClick={() => onOpen('listening')}>
          <span className="hx-row-m">
            <b>雅思听力</b>
            <em>
              {materials.length} 份 · {listenParagraphs} 段
            </em>
          </span>
          <span className="hx-num">
            {listenVocab}
            <i>词条</i>
          </span>
        </button>
      </div>

      <button className="hx-practice" onClick={() => onOpen('practice')}>
        <span className="hx-row-m">
          <b>词条练习</b>
          <em>两个来源合并 · 看词选义 / 看义选词</em>
        </span>
        <span className="hx-go">{total} 条 ›</span>
      </button>

      <div className="hx-head">
        <span>继续阅读</span>
        <span className="hx-head-r">最近 {recent.length} 篇</span>
      </div>
      <div className="hx-card">
        {recent.map((a) => (
          <button key={a.id} className="hx-row" onClick={() => onOpenArticle(a)}>
            <span className="hx-row-m">
              <b>{a.title}</b>
              <em>
                {a.source} · {a.paragraphs.length} 段
              </em>
            </span>
            <span className="hx-num">
              {a.vocab.length}
              <i>词条</i>
            </span>
          </button>
        ))}
      </div>

      <div className="hx-head">
        <span>听力材料</span>
        <span className="hx-head-r">{materials.length} 份</span>
      </div>
      <div className="hx-card">
        {materials.map((m) => (
          <button key={m.id} className="hx-row" onClick={() => onOpenListening(m.id)}>
            <span className="hx-row-m">
              <b>{m.title}</b>
              <em>
                {MEDIA[m.id]?.duration ? `${Math.round(MEDIA[m.id].duration / 60)} 分钟 · ` : ''}逐句对齐
              </em>
            </span>
            <span className="hx-num">
              {m.article.vocab.length || '—'}
              <i>词条</i>
            </span>
          </button>
        ))}
      </div>

      <div className="hx-head">
        <span>工具</span>
        <span className="hx-head-r">独立模块</span>
      </div>
      <div className="hx-tools">
        <button onClick={() => onOpen('favorites')}>
          <b>生词本</b>
          <em>两个来源混在一起</em>
        </button>
        <button onClick={() => onOpen('vocabulary')}>
          <b>场景词库</b>
          <em>124 条 · 6 类场景</em>
        </button>
        <button onClick={() => onOpen('notes')}>
          <b>学习笔记</b>
          <em>2 张卡片</em>
        </button>
        <button onClick={() => onOpen('confusable')}>
          <b>形近词辨析</b>
          <em>6 组</em>
        </button>
      </div>

      <div className="foot">译文与注释为学习辅助内容，仅供参考。</div>
    </div>
  )
}
