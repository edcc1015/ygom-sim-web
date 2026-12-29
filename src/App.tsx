import { useEffect } from 'react'
import { useAppStore } from './app/app-store'
import { useRoute, navigate } from './app/router'
import { ToastHost } from './components/Toast'
import { HomePage } from './pages/HomePage'
import { DecksPage } from './pages/DecksPage'
import { DeckEditorPage } from './pages/DeckEditorPage'
import { PracticeSetupPage } from './pages/PracticeSetupPage'
import { DuelPage } from './pages/DuelPage'
import { RecordsPage } from './pages/RecordsPage'
import { SettingsPage } from './pages/SettingsPage'

export default function App() {
  const route = useRoute()
  const ready = useAppStore((s) => s.ready)
  const loading = useAppStore((s) => s.loading)
  const loadError = useAppStore((s) => s.loadError)
  const progress = useAppStore((s) => s.progress)
  const settings = useAppStore((s) => s.settings)
  const init = useAppStore((s) => s.init)

  useEffect(() => {
    void init()
  }, [init])

  if (!ready) {
    return (
      <div className={`app-root ${settings.animations && !settings.fastMode ? '' : 'no-anim'}`}>
        <div className="app-loading">
          <div className="logo">卡组展开训练模拟器</div>
          {loadError ? (
            <>
              <div className="sub" style={{ color: '#ff9aa5' }}>资源加载失败：{loadError}</div>
              <button className="btn primary" onClick={() => { void init() }}>重试</button>
            </>
          ) : (
            <>
              <div className="sub">{progress.label || '正在初始化…'}</div>
              <div className="progress-bar"><i style={{ width: `${Math.round((progress.ratio || 0) * 100)}%` }} /></div>
              <div className="tiny mute">{Math.round((progress.ratio || 0) * 100)}%{loading ? ' · 首次打开需要下载约 17MB 卡牌文本与禁限卡表，之后将被浏览器缓存' : ''}</div>
            </>
          )}
        </div>
        <ToastHost />
      </div>
    )
  }

  return (
    <div className={`app-root ${settings.animations && !settings.fastMode ? '' : 'no-anim'}`}>
      {route.name === 'home' && <HomePage />}
      {route.name === 'decks' && <DecksPage />}
      {route.name === 'deck' && <DeckEditorPage key={route.id} deckId={route.id} />}
      {route.name === 'practice' && <PracticeSetupPage />}
      {route.name === 'duel' && <DuelPage />}
      {route.name === 'records' && <RecordsPage />}
      {route.name === 'settings' && <SettingsPage />}
      <ToastHost />
    </div>
  )
}

export { navigate }
