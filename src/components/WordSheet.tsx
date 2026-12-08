import { useState } from 'react'
import { isFavorite, toggleFavorite } from '../lib/storage'
import { speak, stopSpeaking } from '../lib/tts'
import type { VocabEntry } from '../types'

export interface WordOrigin {
  id: string
  title: string
}

interface Props {
  entry: VocabEntry
  origin: WordOrigin
  onClose: () => void
}

const splitNote = (note: string) => note.split(/[；;。\n]+/).map((s) => s.trim()).filter(Boolean)

export function WordSheet({ entry, origin, onClose }: Props) {
  const [fav, setFav] = useState(() => isFavorite(entry.key))
  const [playing, setPlaying] = useState(false)

  const play = () => {
    if (playing) {
      stopSpeaking()
      setPlaying(false)
      return
    }
    setPlaying(true)
    speak(entry.word || entry.key, 0.9)
    setTimeout(() => setPlaying(false), 1200)
  }

  return (
    <div className="sheet-wrap" role="dialog" aria-label={entry.word}>
      <div className="sheet-dim" onClick={onClose} />
      <div className="sheet">
        <div className="handle" />
        <div className="sh-head">
          <div className="l">
            <div className="sh-badges">
              {entry.pos && <span className="chip">{entry.pos.split('—')[0].trim()}</span>}
              {entry.category === 'collocation' && <span className="chip blue">固定搭配</span>}
            </div>
            <div className="sh-word">{entry.word || entry.key}</div>
            {entry.phonetic && <div className="sh-ph">{entry.phonetic}</div>}
          </div>
          <div className="sh-r">
            <button className="c" onClick={play} aria-label="朗读">
              {playing ? '■' : '🔊'}
            </button>
            <button
              className={fav ? 'c on' : 'c'}
              aria-label="收藏"
              onClick={() => setFav(toggleFavorite(entry, origin.id, origin.title))}
            >
              {fav ? '★' : '☆'}
            </button>
          </div>
        </div>

        <div className="blk">
          <div className="h">
            <b>释义</b>
            <button onClick={() => speak(entry.meaning)}>朗读</button>
          </div>
          <p>{entry.meaning || '暂无释义，可重新生成。'}</p>
        </div>

        {entry.note && (
          <div className="blk">
            <div className="h">
              <b>考点扩展</b>
            </div>
            <div className="note-box">
              {splitNote(entry.note).map((line, i) => (
                <div key={i}>· {line}</div>
              ))}
            </div>
          </div>
        )}

        <div className="sh-foot">
          <button className="btn" style={{ flex: 1 }} onClick={onClose}>
            关闭
          </button>
          <button className="btn primary" style={{ flex: 1 }} onClick={play}>
            {playing ? '停止' : '朗读单词'}
          </button>
        </div>
      </div>
    </div>
  )
}
