let current: SpeechSynthesisUtterance | null = null

/** 用系统 TTS 朗读；失败静默（不阻塞 UI） */
export function speak(text: string, rate = 0.95): void {
  try {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text.replace(/[（(][^）)]*[）)]/g, ''))
    const voices = window.speechSynthesis.getVoices()
    const en = voices.find((v) => /en-GB/i.test(v.lang) && /Daniel|Serena|Sonia/i.test(v.name)) ||
      voices.find((v) => /en-US/i.test(v.lang)) ||
      voices.find((v) => /^en/i.test(v.lang))
    if (en) u.voice = en
    u.lang = en?.lang || 'en-GB'
    u.rate = rate
    current = u
    window.speechSynthesis.speak(u)
  } catch {
    /* ignore */
  }
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis?.cancel()
    current = null
  } catch {
    /* ignore */
  }
}

export function isSpeaking(): boolean {
  try {
    return window.speechSynthesis?.speaking ?? false
  } catch {
    return false
  }
}
