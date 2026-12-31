import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/app.css'
import './styles/landscape.css'
import './styles/duel-landscape.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// 生产环境注册 Service Worker（PWA 离线缓存）；开发模式不注册以免缓存干扰热更新
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // 已由旧 Service Worker 控制的页面在检测到新版本接管后自动刷新一次，让修复尽快到达手机端（首次访问不刷新）
  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return
    reloaded = true
    window.location.reload()
  })
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then((reg) => {
      // 定期检查更新
      setInterval(() => { reg.update().catch(() => undefined) }, 60 * 60 * 1000)
    }).catch((e) => {
      console.warn('Service Worker 注册失败：', e)
    })
  })
}
