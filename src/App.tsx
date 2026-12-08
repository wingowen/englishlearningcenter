import { useMemo, useState } from 'react'
import corpusJson from './data/corpus.json'
import type { Article, Collection, Corpus, ListeningMaterial, View, VocabEntry } from './types'
import { Home } from './views/Home'
import { Reading } from './views/Reading'
import { Practice } from './views/Practice'
import { Favorites } from './views/Favorites'
import { Settings } from './views/Settings'
import { Listening } from './views/Listening'
import { Stub } from './views/Stub'
import { WordSheet } from './components/WordSheet'

const corpus = corpusJson as unknown as Corpus

// 调试入口：?view=reading&article=custom-xxx 可直接落到某一屏
const params = new URLSearchParams(window.location.search)
const initialView = (params.get('view') as View) || 'home'
const initialArticle = params.get('article')

export default function App() {
  const articles = corpus.articles
  const [view, setView] = useState<View>(initialView)
  const [articleId, setArticleId] = useState<string>(initialArticle ?? articles[0]?.id ?? '')
  const [index, setIndex] = useState(Math.max(0, Number(params.get('p') ?? 1) - 1))
  const [word, setWord] = useState<{ entry: VocabEntry; origin: { id: string; title: string } } | null>(null)
  const [practiceScope, setPracticeScope] = useState<string>('all')
  const [listeningId, setListeningId] = useState<string | null>(null)

  const article: Article | undefined = useMemo(
    () => articles.find((a) => a.id === articleId) ?? articles[0],
    [articles, articleId],
  )

  // 深读文章与听力原文都是词条来源，词条练习统一按 collection 取题
  const collections: Collection[] = useMemo(
    () => [
      ...articles.map((a) => ({
        id: a.id,
        title: a.title,
        label: a.source || '文章',
        kind: 'reading' as const,
        vocab: a.vocab,
      })),
      ...(corpus.listening as ListeningMaterial[]).map((l, i) => ({
        id: l.id,
        title: l.title,
        label: `听力 ${i + 1}`,
        kind: 'listening' as const,
        vocab: l.article.vocab,
      })),
    ],
    [articles],
  )

  const openArticle = (a: Article) => {
    setArticleId(a.id)
    setIndex(0)
    setView('reading')
  }

  const changeView = (v: View) => {
    if (v === 'reading' && !article) return
    setView(v)
  }

  const openWord = (entry: VocabEntry, origin: { id: string; title: string }) => setWord({ entry, origin })

  const openListening = (id: string) => {
    setListeningId(id)
    setView('listening')
  }

  const openPractice = (scope: string) => {
    setPracticeScope(scope)
    setView('practice')
  }

  return (
    <div className="app">
      {view === 'home' && article && (
        <Home
          articles={articles}
          materials={corpus.listening as ListeningMaterial[]}
          onOpenArticle={openArticle}
          onOpenListening={openListening}
          onOpen={changeView}
          onWord={openWord}
        />
      )}

      {view === 'reading' && article && (
        <Reading
          article={article}
          index={Math.min(index, article.paragraphs.length - 1)}
          onIndex={setIndex}
          onBack={() => setView('home')}
          onWord={openWord}
          onPractice={() => openPractice(article.id)}
        />
      )}

      {view === 'listening' && (
        <Listening
          materials={corpus.listening as ListeningMaterial[]}
          openId={listeningId}
          onBack={() => { setListeningId(null); setView('home') }}
          onWord={openWord}
          onPractice={openPractice}
        />
      )}

      {view === 'practice' && (
        <Practice
          collections={collections}
          scope={practiceScope}
          onScope={setPracticeScope}
          onBack={() => setView('home')}
        />
      )}

      {view === 'favorites' && <Favorites onWord={openWord} onBack={() => setView('home')} />}

      {view === 'settings' && <Settings onBack={() => setView('home')} />}

      {!['home', 'reading', 'listening', 'practice', 'favorites', 'settings'].includes(view) && (
        <Stub view={view} onBack={() => setView('home')} />
      )}

      {word && <WordSheet entry={word.entry} origin={word.origin} onClose={() => setWord(null)} />}
    </div>
  )
}
