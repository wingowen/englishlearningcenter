export type VocabCategory = 'word' | 'collocation'

export interface VocabEntry {
  key: string
  word: string
  phonetic: string
  pos: string
  meaning: string
  note: string
  category: VocabCategory
}

export interface Paragraph {
  id: number
  label: string
  theme: string
  text: string
}

export interface QuizQuestion {
  id: string
  type: 'tf' | 'mc'
  question: string
  options: string[]
  answer: string
  quote?: string
  analysis?: string
}

export interface Sentence {
  id: string
  paragraphId: number
  sentence: string
  structure: string
  translation?: string
}

export interface SentenceTranslation {
  id: string
  paragraphId: number
  en: string
  zh: string
}

export interface ParagraphTranslation {
  paragraphId: number
  zh: string
}

export interface ParagraphSummary {
  paragraphId: number
  summary: string
}

export interface Article {
  id: string
  source: string
  title: string
  enSubtitle?: string
  zhSubtitle?: string
  createdAt?: string | number
  paragraphs: Paragraph[]
  vocab: VocabEntry[]
  summaries: ParagraphSummary[]
  sentences: Sentence[]
  sentenceTranslations: SentenceTranslation[]
  translations: ParagraphTranslation[]
  quiz: QuizQuestion[]
}

export interface Corpus {
  version: number
  generatedAt: string
  articles: Article[]
  listening: unknown[]
  library: unknown[]
  notes: unknown[]
  markers: Record<string, unknown>
}

// 词条来源集合：文章或听力材料
export interface Collection {
  id: string
  title: string
  label: string
  kind: 'reading' | 'listening'
  vocab: VocabEntry[]
}

export interface ListeningMaterial {
  id: string
  title: string
  source: string
  rawText: string
  article: Article
}

export type View =
  | 'home'
  | 'reading'
  | 'practice'
  | 'wordlist'
  | 'favorites'
  | 'library'
  | 'listening'
  | 'vocabulary'
  | 'notes'
  | 'confusable'
  | 'settings'
  | 'stub'
