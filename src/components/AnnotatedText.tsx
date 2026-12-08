import { useMemo } from 'react'
import { annotate } from '../lib/annotate'
import type { VocabEntry } from '../types'

interface Props {
  text: string
  vocab: VocabEntry[]
  onWord: (entry: VocabEntry) => void
}

export function AnnotatedText({ text, vocab, onWord }: Props) {
  const tokens = useMemo(() => annotate(text, vocab), [text, vocab])
  return (
    <div className="text">
      {tokens.map((t, i) =>
        t.entry ? (
          <button
            key={i}
            className={t.entry.category === 'collocation' ? 'tok c' : 'tok v'}
            onClick={() => onWord(t.entry!)}
          >
            {t.text}
          </button>
        ) : (
          <span key={i}>{t.text}</span>
        ),
      )}
    </div>
  )
}
