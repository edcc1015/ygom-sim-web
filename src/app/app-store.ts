// 应用级状态：卡牌数据库、禁限卡表、数据版本、用户设置。设置持久化到 IndexedDB（失败时静默降级为内存态）。
import { create } from 'zustand'
import type { CardDatabase } from '../cards/card-db'
import type { Lflist } from '../decks/types'
import { loadCardDatabase, type DataVersionInfo } from '../resources/load-card-db'
import type { TimingMode } from '../duel/controller/practice-config'
import { SETTING_KEYS, settingsRepo } from '../storage'

export interface AppSettings {
  /** 是否播放轻量动画与过渡 */
  animations: boolean
  /** 快速处理模式：跳过自动对手的停顿、减少动效 */
  fastMode: boolean
  /** 默认展示对方手牌 */
  revealOpponentHand: boolean
  /** 默认展示卡组剩余顺序 */
  revealDecks: boolean
  /** 决斗结束时自动保存练习记录 */
  autoSaveRecord: boolean
  /** 无限制练习模式下的同名卡上限（0 = 不限） */
  unlimitedMaxCopies: number
  /** 默认时点提示模式（AUTO / ON / OFF），可在练习设置与决斗界面中切换 */
  timingMode: TimingMode
}

export const DEFAULT_SETTINGS: AppSettings = {
  animations: true,
  fastMode: false,
  revealOpponentHand: false,
  revealDecks: false,
  autoSaveRecord: true,
  unlimitedMaxCopies: 3,
  timingMode: 'auto',
}

export interface AppState {
  loading: boolean
  ready: boolean
  loadError: string | null
  progress: { label: string; ratio: number }
  db: CardDatabase | null
  lflists: Lflist[]
  version: DataVersionInfo | null
  /** 本地卡图数量（0 = 仅占位卡面） */
  imageCount: number
  settings: AppSettings
  settingsLoaded: boolean
  init: () => Promise<void>
  updateSettings: (patch: Partial<AppSettings>) => void
}

let initPromise: Promise<void> | null = null

export const useAppStore = create<AppState>((set, get) => ({
  loading: false,
  ready: false,
  loadError: null,
  progress: { label: '', ratio: 0 },
  db: null,
  lflists: [],
  version: null,
  imageCount: 0,
  settings: { ...DEFAULT_SETTINGS },
  settingsLoaded: false,
  init: async () => {
    if (get().ready) return
    if (initPromise) return initPromise
    initPromise = (async () => {
      set({ loading: true, loadError: null, progress: { label: '开始加载资源', ratio: 0 } })
      try {
        // 先读取用户设置（不阻塞数据加载失败时的设置读取）
        try {
          const saved = await settingsRepo.getSetting<Partial<AppSettings> | null>(SETTING_KEYS.settings, null)
          if (saved && typeof saved === 'object') {
            set({ settings: { ...DEFAULT_SETTINGS, ...saved }, settingsLoaded: true })
          } else set({ settingsLoaded: true })
        } catch {
          set({ settingsLoaded: true })
        }
        const { db, lflists, version, imageCount } = await loadCardDatabase((p) => set({ progress: p }))
        set({ db, lflists, version, imageCount, ready: true, loading: false, progress: { label: '就绪', ratio: 1 } })
        // 记录当前数据版本
        try {
          void settingsRepo.setSetting(SETTING_KEYS.dataVersion, version.dataVersion)
        } catch { /* 忽略持久化失败 */ }
      } catch (e) {
        initPromise = null
        set({ loading: false, loadError: e instanceof Error ? e.message : String(e), ready: false })
      }
    })()
    return initPromise
  },
  updateSettings: (patch) => {
    const next = { ...get().settings, ...patch }
    set({ settings: next })
    void settingsRepo.setSetting(SETTING_KEYS.settings, next).catch(() => undefined)
  },
}))

/** 非 React 环境读取 */
export function requireAppState(): AppState & { db: CardDatabase } {
  const s = useAppStore.getState()
  if (!s.db) throw new Error('卡牌数据尚未加载完成')
  return s as AppState & { db: CardDatabase }
}
