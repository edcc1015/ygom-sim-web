import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/app.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// 生产环境注册 Service Worker（PWA 离线缓存）；开发模式不注册以免缓存干扰热更新
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then((reg) => {
      // 定期检查更新
      setInterval(() => { reg.update().catch(() => undefined) }, 60 * 60 * 1000)
    }).catch((e) => {
      console.warn('Service Worker 注册失败：', e)
    })
  })
}
