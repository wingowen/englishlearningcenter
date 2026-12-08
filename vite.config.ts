import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // dev 恒为 local；build 恒为 production（CI 也可用 APP_ENV 显式覆盖），.env.local 只影响 dev
  const appEnv = env.APP_ENV || (mode === 'development' ? 'local' : 'production')

  return {
    base: './',
    define: { __APP_ENV__: JSON.stringify(appEnv) },
    plugins: [react()],
    server: { host: true, port: 5173 },
  }
})
