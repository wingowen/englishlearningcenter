export interface AIConfig {
  baseUrl: string
  apiKey: string
  model: string
}

const KEY = 'elc_ai_config_v1'

export const DEFAULT_AI: AIConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
}

export function getAIConfig(): AIConfig {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT_AI }
    const p = JSON.parse(raw) as Partial<AIConfig>
    return { ...DEFAULT_AI, ...p }
  } catch {
    return { ...DEFAULT_AI }
  }
}

export function saveAIConfig(c: AIConfig) {
  localStorage.setItem(KEY, JSON.stringify(c))
}

export function clearAIConfig() {
  localStorage.removeItem(KEY)
}

export function hasAIConfig() {
  const c = getAIConfig()
  return Boolean(c.apiKey && c.model && c.baseUrl)
}

/** 用最小的 /models 请求验证地址、密钥与浏览器直连（CORS）是否可行 */
export async function pingAI(c: AIConfig): Promise<string> {
  const base = c.baseUrl.replace(/\/$/, '')
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${c.apiKey}` },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`${res.status} ${res.statusText}${text ? ` · ${text.slice(0, 120)}` : ''}`)
  }
  const data = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> }
  const n = data.data?.length ?? 0
  return n ? `连接成功，该地址返回 ${n} 个可用模型` : '连接成功，但未返回模型列表'
}
