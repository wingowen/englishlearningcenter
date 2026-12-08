import { useMemo, useState } from 'react'
import type { Collection, VocabEntry } from '../types'

type Phase = 'intro' | 'quiz' | 'result'
type QType = 'w2m' | 'm2w'

interface Item {
  v: VocabEntry
  aid: string
}

interface Question {
  entry: VocabEntry
  type: QType
  options: Array<{ key: string; text: string }>
  answerKey: string
}

const LETTERS = 'ABCDEFGH'
const MAX_QUESTIONS = 12

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function buildQuestions(items: Item[]): Question[] {
  const pool = items.filter((it) => it.v.meaning && it.v.key)
  const picks = shuffle(pool).slice(0, MAX_QUESTIONS)
  return picks.map((it, i) => {
    const entry = it.v
    const type: QType = i % 2 === 0 ? 'w2m' : 'm2w'
    const usable = (o: Item) => o.v.key !== entry.key && o.v.meaning !== entry.meaning
    // 干扰项优先取同篇文章，不够再跨篇补
    const near = shuffle(pool.filter((o) => o.aid === it.aid && usable(o)))
    const far = shuffle(pool.filter((o) => o.aid !== it.aid && usable(o)))
    const others = [...near, ...far].slice(0, 3).map((o) => o.v)
    const opts = shuffle([entry, ...others]).map((o) => ({
      key: o.key,
      text: type === 'w2m' ? o.meaning : o.word || o.key,
    }))
    return { entry, type, options: opts, answerKey: entry.key }
  })
}

interface Props {
  collections: Collection[]
  scope: string
  onScope: (id: string) => void
  onBack: () => void
}

export function Practice({ collections, scope, onScope, onBack }: Props) {
  const debugPhase = new URLSearchParams(window.location.search).get('phase')
  const [phase, setPhase] = useState<Phase>(
    debugPhase === 'quiz' || debugPhase === 'result' ? debugPhase : 'intro',
  )
  const [seed, setSeed] = useState(0)
  const [idx, setIdx] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [score, setScore] = useState(0)

  // 没有词条的材料不进练习范围，避免出现 0 条的选项
  const sources = useMemo(
    () => collections.filter((c) => c.vocab.some((v) => v.key && v.meaning)),
    [collections],
  )

  const totalVocab = useMemo(
    () => sources.reduce((n, c) => n + c.vocab.length, 0),
    [sources],
  )

  const scoped = useMemo(() => {
    const src = sources.filter((c) => scope === 'all' || c.id === scope)
    return src.flatMap((c) => c.vocab.map((v) => ({ v, aid: c.id }))).filter((it) => it.v.key && it.v.meaning)
  }, [sources, scope])

  const questions = useMemo(() => buildQuestions(scoped), [scoped, seed])
  const total = questions.length

  const reset = (nextPhase: Phase = 'intro') => {
    setPhase(nextPhase)
    setIdx(0)
    setPicked(null)
    setScore(0)
    setSeed((s) => s + 1)
  }

  const q = questions[idx]
  const correct = picked === q?.answerKey

  return (
    <div className="page">
      <div className="p-head">
        <button className="bk" onClick={onBack} aria-label="返回首页">
          ‹
        </button>
        <b>词条练习</b>
        <span>
          {phase === 'quiz' ? `${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}` : `${scoped.length} 条词条`}
        </span>
      </div>

      <div className="scope-row">
        <button className={scope === 'all' ? 'scope on' : 'scope'} onClick={() => { onScope('all'); reset() }}>
          全部 {totalVocab}
        </button>
        {sources.map((c) => (
          <button
            key={c.id}
            className={scope === c.id ? 'scope on' : 'scope'}
            onClick={() => { onScope(c.id); reset() }}
            title={c.title}
          >
            {c.label}
          </button>
        ))}
      </div>

      {phase === 'intro' && (
        <div className="card q-card" style={{ textAlign: 'center', padding: '26px 18px' }}>
          <div className="k">READY</div>
          <div style={{ fontSize: 17, fontWeight: 600, margin: '10px 0 6px' }}>
            {scope === 'all' ? '全部来源词条' : sources.find((c) => c.id === scope)?.title}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.8 }}>
            共 {scoped.length} 条词条，随机抽 {Math.min(scoped.length, MAX_QUESTIONS)} 题。
            <br />
            看词选义与看义选词交替，干扰项来自同一批词条。
          </div>
          <button
            className="btn primary"
            style={{ width: '100%', marginTop: 18 }}
            disabled={scoped.length < 2}
            onClick={() => reset('quiz')}
          >
            开始练习
          </button>
          {scoped.length < 2 && <div className="foot">词条不足，先补生成或换一篇文章。</div>}
        </div>
      )}

      {phase === 'intro' && (
        <>
          <div className="sec" style={{ marginTop: 18 }}>
            <b>按来源练</b>
            <i>{sources.length} 组</i>
          </div>
          <div className="card plist">
            {sources.map((c) => (
              <button
                key={c.id}
                className={scope === c.id ? 'prow on' : 'prow'}
                onClick={() => { onScope(c.id); reset() }}
              >
                <span className="src">{c.label}</span>
                <span className="tt">{c.title}</span>
                <span className="n">{c.vocab.length}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {phase === 'quiz' && q && (
        <>
          <div className="bar">
            <i style={{ width: `${((idx + (picked ? 1 : 0)) / total) * 100}%` }} />
          </div>
          <div className="card q-card">
            <div className="k">{q.type === 'w2m' ? '看词选义' : '看义选词'}</div>
            {q.type === 'w2m' ? (
              <div className="w serif">{q.entry.word || q.entry.key}</div>
            ) : (
              <div className="q" style={{ marginTop: 12 }}>{q.entry.meaning}</div>
            )}
            <div className="q" style={{ fontWeight: 400, fontSize: 13.5, marginTop: 8, color: 'var(--ink-soft)' }}>
              {q.type === 'w2m' ? '最接近的释义是？' : '以下哪个词条最符合？'}
            </div>

            {q.options.map((opt, i) => {
              let cls = 'opt'
              if (picked) {
                if (opt.key === q.answerKey) cls = 'opt ok'
                else if (opt.key === picked) cls = 'opt bad'
              }
              return (
                <button key={opt.key} className={cls} onClick={() => !picked && setPicked(opt.key)}>
                  <span className="a">{LETTERS[i]}</span>
                  <span>{opt.text}</span>
                </button>
              )
            })}

            {picked && (
              <>
                <div className="exp">
                  <b>{correct ? '回答正确' : '回答错误'}</b>
                  {q.entry.word && q.entry.word !== q.entry.key && (
                    <div style={{ marginBottom: 4 }}>词条：{q.entry.word}</div>
                  )}
                  {q.entry.note || q.entry.meaning}
                </div>
                <button
                  className="btn primary"
                  style={{ width: '100%', marginTop: 12 }}
                  onClick={() => {
                    const nextScore = correct ? score + 1 : score
                    if (idx + 1 >= total) {
                      setScore(nextScore)
                      setPhase('result')
                    } else {
                      if (correct) setScore(nextScore)
                      setIdx(idx + 1)
                      setPicked(null)
                    }
                  }}
                >
                  {idx + 1 >= total ? '查看结果' : '下一题 ›'}
                </button>
              </>
            )}
          </div>
        </>
      )}

      {phase === 'result' && (
        <div className="card q-card" style={{ textAlign: 'center', padding: '28px 18px' }}>
          <div className="ring">
            <span>{Math.round((score / Math.max(total, 1)) * 100)}</span>
            <em>%</em>
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, marginTop: 12 }}>
            {score / total >= 0.8 ? '掌握良好' : score / total >= 0.6 ? '继续加油' : '建议回原文'}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 6 }}>
            答对 {score} / {total} 题
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 18 }}>
            <button className="btn" style={{ flex: 1 }} onClick={() => reset('intro')}>
              换范围
            </button>
            <button className="btn primary" style={{ flex: 1 }} onClick={() => reset('quiz')}>
              再来一组
            </button>
          </div>
        </div>
      )}

      <div className="foot">
        {phase === 'result' ? '练习记录暂存本机，历史列表下个版本补齐。' : '干扰项取自同一批词条，答案不会重复。'}
      </div>
    </div>
  )
}
