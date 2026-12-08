import type { View } from '../types'

const COPY: Record<string, { icon: string; title: string; desc: string }> = {
  library: {
    icon: '📚',
    title: '我的文章',
    desc: '5 篇已迁移进本机，导入/重命名/删除与整篇重生成在下个版本补齐。',
  },
  favorites: {
    icon: '★',
    title: '生词本',
    desc: '收藏的词条会即时出现在这里。当前备份里是 0 条，在词条抽屉里点星即可收藏。',
  },
  listening: {
    icon: '🎧',
    title: '雅思听力',
    desc: '2 份听力原文已迁移，但音频未随备份导出。重新导入音频后才能播放与打点。',
  },
  vocabulary: {
    icon: '🏷️',
    title: '场景词汇材料库',
    desc: '124 条、6 类场景已迁移。分组浏览、熟读模式与顺序朗读在下个版本补齐。',
  },
  notes: {
    icon: '📝',
    title: '学习笔记',
    desc: '2 张卡片已迁移。Markdown 渲染、分类筛选与后台生成下个版本补齐。',
  },
  confusable: {
    icon: '≠',
    title: '形近词辨析',
    desc: '6 组词对需要补全词义、例句与记忆技巧，补齐后按标签页展示。',
  },
  settings: {
    icon: '⚙️',
    title: '模型接入',
    desc: '填 Base URL / API Key / Model，存本机、不写进构建产物。接入后划词、重生成才会生效。',
  },
  stub: { icon: '…', title: '待开发', desc: '' },
}

export function Stub({ view, onBack }: { view: View; onBack: () => void }) {
  const c = COPY[view] ?? COPY.stub
  return (
    <div className="page">
      <button className="bk" onClick={onBack} style={{ marginBottom: 12 }}>
        ‹ 返回
      </button>
      <div className="stub">
        <div className="big">{c.icon}</div>
        <h2>{c.title}</h2>
        <p>{c.desc}</p>
        {view === 'settings' && (
          <div className="card" style={{ marginTop: 18, padding: 14, textAlign: 'left' }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 8 }}>即将支持</div>
            <div style={{ fontSize: 13, lineHeight: 1.9 }}>
              Base URL · API Key · Model
              <br />
              测试连接 · 流式开关 · 结构化输出
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
