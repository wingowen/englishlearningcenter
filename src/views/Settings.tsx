import { useEffect, useState } from 'react'
import { DEFAULT_AI, clearAIConfig, getAIConfig, pingAI, saveAIConfig, type AIConfig } from '../lib/ai'
import { APP_ENV, isLocal } from '../lib/env'

export function Settings({ onBack }: { onBack: () => void }) {
  const [cfg, setCfg] = useState<AIConfig>(DEFAULT_AI)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [showKey, setShowKey] = useState(false)

  useEffect(() => {
    setCfg(getAIConfig())
  }, [])

  const set = (k: keyof AIConfig) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setCfg({ ...cfg, [k]: e.target.value })
    setMsg(null)
  }

  const save = () => {
    saveAIConfig({ ...cfg, baseUrl: cfg.baseUrl.trim(), apiKey: cfg.apiKey.trim(), model: cfg.model.trim() })
    setMsg({ ok: true, text: '已保存到本机，仅这个浏览器可见' })
  }

  const test = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const text = await pingAI(cfg)
      setMsg({ ok: true, text })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="r-head" style={{ paddingLeft: 0 }}>
        <button className="bk" onClick={onBack} aria-label="返回">
          ‹
        </button>
        <div className="tt">
          <b>模型接入</b>
          <span>{isLocal ? '本地模式 · 允许本地资源处理' : '线上静态版 · 仅浏览器内处理'}</span>
        </div>
      </div>

      <div className="hx-head">
        <span>连接参数</span>
        <span className="hx-head-r">存本机</span>
      </div>
      <div className="hx-card st-form">
        <label>
          <span>Base URL</span>
          <input value={cfg.baseUrl} onChange={set('baseUrl')} placeholder="https://api.openai.com/v1" spellCheck={false} />
        </label>
        <label>
          <span>API Key</span>
          <div className="st-key">
            <input
              value={cfg.apiKey}
              onChange={set('apiKey')}
              type={showKey ? 'text' : 'password'}
              placeholder="sk-…"
              spellCheck={false}
            />
            <button className="st-eye" onClick={() => setShowKey((v) => !v)}>
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </label>
        <label>
          <span>Model</span>
          <input value={cfg.model} onChange={set('model')} placeholder="gpt-4o-mini" spellCheck={false} />
        </label>
      </div>

      <div className="st-actions">
        <button className="btn primary" onClick={save}>
          保存
        </button>
        <button className="btn" onClick={test} disabled={busy || !cfg.apiKey}>
          {busy ? '测试中…' : '测试连接'}
        </button>
        <button
          className="btn"
          onClick={() => {
            clearAIConfig()
            setCfg({ ...DEFAULT_AI })
            setMsg({ ok: true, text: '已清除本机配置' })
          }}
        >
          清除
        </button>
      </div>

      {msg && <div className={msg.ok ? 'st-ok' : 'st-err'}>{msg.text}</div>}

      <div className="hx-head">
        <span>运行环境</span>
        <span className="hx-head-r">env={APP_ENV}</span>
      </div>
      <div className="st-note">
        <p>
          {isLocal
            ? '当前是本机运行：可以读写本地语料、跑批处理、直连模型调试。'
            : '当前是线上静态产物：所有逻辑只在浏览器里跑，没有后端、没有服务端密钥；需要批处理或重生成时请在本地执行。'}
        </p>
      </div>

      <div className="hx-head">
        <span>说明</span>
      </div>
      <div className="st-note">
        <p>
          密钥只写进这个浏览器的 localStorage，不随代码、不随仓库、不进构建产物。换设备需要重新填。
        </p>
        <p>
          浏览器直连要求服务端允许跨域（CORS）。OpenAI 官方域名会拒绝，建议填中转地址（Azure OpenAI、One-API、
          New API 之类）或自建代理的 Base URL。
        </p>
        <p>「测试连接」只请求一次 /models，不会消耗 token，也不会写入任何内容。</p>
      </div>

      <div className="foot">译文与注释为学习辅助内容，仅供参考。</div>
    </div>
  )
}
