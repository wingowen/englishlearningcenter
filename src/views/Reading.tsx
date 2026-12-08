import { useMemo, useState } from 'react'
import { AnnotatedText } from '../components/AnnotatedText'
import { cleanSelection, findLocal } from '../lib/annotate'
import { speak, stopSpeaking } from '../lib/tts'
import { LOCAL_ONLY_HINT, isLocal } from '../lib/env'
import type { Article, VocabEntry } from '../types'

interface Props {
  article: Article
  index: number
  onIndex: (i: number) => void
  onBack: () => void
  onWord: (e: VocabEntry, origin: { id: string; title: string }) => void
  onPractice: () => void
}

export function Reading({ article, index, onIndex, onBack, onWord, onPractice }: Props) {
  const para = article.paragraphs[index]
  const [notice, setNotice] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)

  const say = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 3000)
  }

  const paraVocab = useMemo(() => {
    const lower = para?.text.toLowerCase() ?? ''
    return article.vocab.filter((v) => lower.includes(v.key.toLowerCase()))
  }, [article.vocab, para])

  const translation = article.translations.find((t) => t.paragraphId === para?.id)
  const summary = article.summaries.find((s) => s.paragraphId === para?.id)
  const sentences = article.sentenceTranslations.filter((s) => s.paragraphId === para?.id)

  const play = () => {
    if (playing) {
      stopSpeaking()
      setPlaying(false)
      return
    }
    if (!para) return
    setPlaying(true)
    speak(para.text, 0.92)
    window.setTimeout(() => setPlaying(false), Math.max(6000, para.text.split(' ').length / 2.2 * 1000))
  }

  const readSelection = () => {
    window.setTimeout(() => {
      const s = window.getSelection()
      if (!s || s.isCollapsed) {
        setSel(null)
        return
      }
      const text = cleanSelection(s.toString())
      if (!text || text.length > 40 || !/[a-zA-Z]/.test(text)) {
        setSel(null)
        return
      }
      setSel(text)
    }, 30)
  }

  const lookup = () => {
    if (!sel) return
    const hit = findLocal(sel, article.vocab)
    if (hit) {
      onWord(hit, { id: article.id, title: article.title })
      setSel(null)
      window.getSelection()?.removeAllRanges()
    } else {
      say('本地词条未命中。划词生成需要先接入模型（下个版本）。')
    }
  }

  if (!para) return null

  return (
    <div className="page">
      <div className="r-head">
        <button className="bk" onClick={onBack} aria-label="返回">
          ‹
        </button>
        <div className="tt">
          <b>{article.title}</b>
          <span>
            {article.source} · 第 {index + 1} 段
          </span>
        </div>
        <div className="pg">
          {String(index + 1).padStart(2, '0')} / {String(article.paragraphs.length).padStart(2, '0')}
        </div>
      </div>

      <div className="audio">
        <button className="pl" onClick={play} aria-label="朗读本段">
          {playing ? '■' : '▶'}
        </button>
        <div className="meta">
          <b>段落朗读</b>
          <span>{playing ? '正在朗读…' : `系统语音 · ${para.text.split(' ').length} 词`}</span>
        </div>
        <span className="regen" onClick={() => say(isLocal ? '整段音频生成需要接入模型，暂用系统语音。' : LOCAL_ONLY_HINT)}>
          重新生成
        </span>
      </div>

      <div onMouseUp={readSelection} onTouchEnd={readSelection}>
        <AnnotatedText
          text={para.text}
          vocab={article.vocab}
          onWord={(e) => {
            setSel(null)
            onWord(e, { id: article.id, title: article.title })
          }}
        />
      </div>

      {para.theme && <div className="fn">本段主题：{para.theme}</div>}

      {(sentences.length > 0 || translation || summary) && (
        <div className="card tr-card">
          <div className="hd">
            <b>逐句精翻</b>
            <button onClick={() => say(isLocal ? '重新生成单段翻译需要接入模型。' : LOCAL_ONLY_HINT)}>刷新 ↻</button>
          </div>
          {sentences.length > 0 ? (
            <>
              <div className="en">{sentences[0].en}</div>
              <div className="zh">{sentences[0].zh}</div>
            </>
          ) : translation ? (
            <div className="zh" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
              {translation.zh}
            </div>
          ) : (
            <div className="zh" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
              {summary?.summary}
            </div>
          )}
        </div>
      )}

      {paraVocab.length > 0 && (
        <>
          <div className="sec" style={{ marginTop: 14 }}>
            <b>本段词条</b>
            <i>{paraVocab.length} 个</i>
          </div>
          <div className="vocab">
            {paraVocab.map((v) => (
              <button
                key={v.key}
                className="vchip"
                onClick={() => onWord(v, { id: article.id, title: article.title })}
              >
                <span>{v.key}</span>
                {v.category === 'collocation' && <span className="b">搭配</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {index >= article.paragraphs.length - 1 && (
        <div className="foot" style={{ textAlign: 'left', marginTop: 16 }}>
          本篇读完了 · 共 {article.vocab.length} 条词条
        </div>
      )}

      <div className="nav">
        <button className="btn" style={{ flex: 1 }} disabled={index === 0} onClick={() => onIndex(index - 1)}>
          ‹ 上一段
        </button>
        {index >= article.paragraphs.length - 1 ? (
          <button className="btn primary" style={{ flex: 1 }} onClick={onPractice}>
            进入词条练习 ›
          </button>
        ) : (
          <button className="btn primary" style={{ flex: 1 }} onClick={() => onIndex(index + 1)}>
            下一段 ›
          </button>
        )}
      </div>

      {notice && <div className="notice warn">{notice}</div>}

      {sel && (
        <div className="sel-bar">
          <span className="q">{sel}</span>
          <button onClick={lookup}>查词</button>
          <button onClick={() => say(isLocal ? '添加词条需要接入模型。' : LOCAL_ONLY_HINT)}>添加词条</button>
          <button onClick={() => say(isLocal ? '划词翻译需要接入模型。' : LOCAL_ONLY_HINT)}>翻译</button>
        </div>
      )}
    </div>
  )
}
