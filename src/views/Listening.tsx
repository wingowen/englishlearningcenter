import { useEffect, useRef, useState } from 'react'
import { AnnotatedText } from '../components/AnnotatedText'
import { MEDIA } from '../data/media'
import ALIGN from '../data/audio-alignment.json'
import type { ListeningMaterial, VocabEntry } from '../types'

interface Props {
  materials: ListeningMaterial[]
  openId?: string | null
  onBack: () => void
  onWord: (e: VocabEntry, origin: { id: string; title: string }) => void
  onPractice: (id: string) => void
}

const label = (src: string) => (src && src !== 'not-provided' ? src : 'Section 4')

const fmt = (s: number) => {
  if (!Number.isFinite(s)) return '00:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

export function Listening({ materials, openId, onBack, onWord, onPractice }: Props) {
  const debugOpen = new URLSearchParams(window.location.search).get('open')
  const [current, setCurrent] = useState<string | null>(openId ?? debugOpen)

  if (!current) {
    return (
      <div className="page">
        <div className="r-head" style={{ paddingLeft: 0 }}>
          <button className="bk" onClick={onBack} aria-label="返回">‹</button>
          <div className="tt">
            <b>雅思听力</b>
            <span>{materials.length} 份原文 · 词条来源</span>
          </div>
        </div>

        {materials.map((m) => {
          const media = MEDIA[m.id]
          return (
            <button key={m.id} className="card mod" onClick={() => setCurrent(m.id)}>
              <span className="ico b">🎧</span>
              <span className="txt">
                <b>{m.title}</b>
                <span>
                  {m.article.paragraphs.length} 段 · {m.article.vocab.length} 条词条 ·{' '}
                  {media ? `音频 ${fmt(media.duration)}` : '音频待导入'}
                </span>
              </span>
              {media ? <span className="arw">›</span> : <span className="chip warn">无音频</span>}
            </button>
          )
        })}

        <div className="foot">听力原文与音频按材料归档，词条与阅读共用一套练习。</div>
      </div>
    )
  }

  const m = materials.find((x) => x.id === current)
  if (!m) return null

  return (
    <Detail
      material={m}
      onBack={() => setCurrent(null)}
      onWord={onWord}
      onPractice={() => onPractice(m.id)}
    />
  )
}

function Detail({
  material,
  onBack,
  onWord,
  onPractice,
}: {
  material: ListeningMaterial
  onBack: () => void
  onWord: (e: VocabEntry, origin: { id: string; title: string }) => void
  onPractice: () => void
}) {
  const media = MEDIA[material.id]
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [rate, setRate] = useState(1)
  const [zh, setZh] = useState(false)
  const [range, setRange] = useState<{ start: number; end: number; loop: boolean } | null>(null)
  const rangeRef = useRef(range)
  rangeRef.current = range

  useEffect(() => {
    const el = audio.current
    if (!el) return
    const onTime = () => {
      const r = rangeRef.current
      if (r && el.currentTime >= r.end - 0.03) {
        if (r.loop) {
          el.currentTime = r.start
        } else {
          el.pause()
          setPlaying(false)
          el.currentTime = r.end
          setRange(null)
        }
      }
      setTime(el.currentTime)
    }
    const onEnd = () => setPlaying(false)
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('ended', onEnd)
    return () => {
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('ended', onEnd)
    }
  }, [])

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (playing) {
      el.pause()
      setPlaying(false)
      setRange(null)
    } else {
      el.play()
      setPlaying(true)
    }
  }

  // 按句/按段播放：到达 end 自动停，loop=true 时单句循环
  const playRange = (start: number, end: number, loop = false) => {
    const el = audio.current
    if (!el) return
    el.currentTime = start
    setTime(start)
    setRange({ start, end, loop })
    el.play()
    setPlaying(true)
  }

  const seek = (t: number) => {
    const el = audio.current
    if (!el) return
    el.currentTime = Math.min(Math.max(t, 0), el.duration || media?.duration || 0)
    setTime(el.currentTime)
  }

  // 整段播放：跳过没有时间戳的句子
  const playParagraph = (lines: Array<{ start: number | null; end: number | null }>) => {
    const timed = lines.filter((l) => l.start !== null && l.end !== null)
    if (!timed.length) return
    playRange(timed[0].start!, timed[timed.length - 1].end!)
  }

  const cycleRate = () => {
    const next = rate === 1 ? 0.75 : rate === 0.75 ? 1.25 : rate === 1.25 ? 1.5 : 1
    setRate(next)
    if (audio.current) audio.current.playbackRate = next
  }

  const pct = media ? (time / media.duration) * 100 : 0
  const paragraphs = material.article.paragraphs
  const align = (
    ALIGN as Record<
      string,
      Record<string, Array<{ start: number | null; end: number | null; text: string }>>
    >
  )[material.id]

  return (
    <div className="page">
      <div className="r-head">
        <button className="bk" onClick={onBack} aria-label="返回">‹</button>
        <div className="tt">
          <b>{material.title}</b>
          <span>
            {label(material.source)} · {paragraphs.length} 段
          </span>
        </div>
      </div>

      {media ? (
        <div className="card player">
          <audio ref={audio} src={media.audioUrl} preload="metadata" />
          <div className="row">
            <button className="pl" onClick={toggle} aria-label="播放">
              {playing ? '■' : '▶'}
            </button>
            <div className="track" onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              seek(((e.clientX - box.left) / box.width) * media.duration)
            }}>
              <i style={{ width: `${pct}%` }} />
              {media.chapters.map((c) => (
                <em key={c.t} style={{ left: `${(c.t / media.duration) * 100}%` }} title={c.label} />
              ))}
            </div>
            <button className="rate" onClick={cycleRate}>
              {rate}x
            </button>
          </div>
          <div className="times">
            <span>{fmt(time)}</span>
            <span>{fmt(media.duration)}</span>
          </div>
          <div className="tools">
            <button onClick={() => seek(time - 15)}>« 15s</button>
            {media.chapters.map((c) => (
              <button key={c.t} onClick={() => seek(c.t)}>
                {fmt(c.t)} {c.label}
              </button>
            ))}
            <button onClick={() => seek(time + 15)}>15s »</button>
            {range && (
              <button className="on" onClick={() => setRange({ ...range, loop: !range.loop })}>
                {range.loop ? '单句循环中' : '循环当前句'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="card" style={{ padding: 16 }}>
          <div className="k">NO AUDIO</div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 6, lineHeight: 1.8 }}>
            这份材料还没导入音频，原文和词条照常可用。
          </div>
        </div>
      )}

      <div className="sec" style={{ marginTop: 16 }}>
        <b>听力原文</b>
        <button className="regen" onClick={() => setZh(!zh)}>{zh ? '隐藏译文' : '显示译文'}</button>
      </div>

      {paragraphs.map((p, i) => {
        const translation = material.article.translations.find(
          (t) => String(t.paragraphId) === String(p.id),
        )
        const lines = align?.[String(p.id)]
        return (
          <div key={p.id} className="card lp">
            <div className="lp-hd">
              <span className="no">{String(i + 1).padStart(2, '0')}</span>
              <span className="th">{p.theme}</span>
              {lines && lines.some((l) => l.start !== null) && (
                <button className="p-play" onClick={() => playParagraph(lines)}>
                  ▶ {fmt(lines.find((l) => l.start !== null)!.start!)}
                </button>
              )}
            </div>

            {lines && lines.length > 0 ? (
              <div className="sns">
                {lines.map((l, li) =>
                  l.start === null || l.end === null ? (
                    <div key={li} className="sn dim">
                      <span className="sn-t">·</span>
                      <span className="sn-x">{l.text}</span>
                    </div>
                  ) : (
                    <div key={li} className="sn">
                      <button
                        className="sn-t"
                        onClick={() => playRange(l.start!, l.end!)}
                        title="播放这句"
                      >
                        {fmt(l.start)}
                      </button>
                      <span className="sn-x" onClick={() => playRange(l.start!, l.end!)}>
                        {l.text}
                      </span>
                      <button
                        className="sn-loop"
                        onClick={() => playRange(l.start!, l.end!, true)}
                        title="单句循环"
                      >
                        ↻
                      </button>
                    </div>
                  ),
                )}
              </div>
            ) : (
              <AnnotatedText
                text={p.text}
                vocab={material.article.vocab}
                onWord={(e) => onWord(e, { id: material.id, title: material.title })}
              />
            )}
            {zh && translation && <div className="zh">{translation.zh}</div>}
          </div>
        )
      })}

      {material.article.vocab.length > 0 && (
        <>
          <div className="sec" style={{ marginTop: 14 }}>
            <b>本份词条</b>
            <i>{material.article.vocab.length} 个</i>
          </div>
          <div className="vocab">
            {material.article.vocab.map((v) => (
              <button
                key={v.key}
                className="vchip"
                onClick={() => onWord(v, { id: material.id, title: material.title })}
              >
                <span>{v.key}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="nav">
        <button className="btn" style={{ flex: 1 }} onClick={onBack}>
          ‹ 材料列表
        </button>
        <button className="btn primary" style={{ flex: 1 }} onClick={onPractice}>
          进入词条练习 ›
        </button>
      </div>
    </div>
  )
}
