import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// 支持部署到子路径（例如 GitHub Pages 项目站点 https://<user>.github.io/<repo>/）：
// 通过环境变量 BASE_PATH 指定（如 BASE_PATH=/ygom-sim/），默认 '/' 对应站点根路径。
function normalizeBase(raw: string | undefined): string {
  if (!raw) return '/'
  let b = raw.trim()
  if (!b.startsWith('/')) b = '/' + b
  if (!b.endsWith('/')) b += '/'
  return b
}

export default defineConfig({
  base: normalizeBase(process.env.BASE_PATH),
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/ocgcore-wasm')) return 'ocgcore'
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler') || id.includes('node_modules/zustand')) return 'vendor'
          return undefined
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
})
