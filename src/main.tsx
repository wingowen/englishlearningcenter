import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

// 宿主/浏览器内的兜底日志，方便排查生成失败
const origError = console.error
console.error = (...args: unknown[]) => {
  try {
    window.dispatchEvent(new CustomEvent('app:log', { detail: { level: 'error', args } }))
  } catch {
    /* ignore */
  }
  origError(...args)
}

createRoot(document.getElementById('root')!).render(<App />)
