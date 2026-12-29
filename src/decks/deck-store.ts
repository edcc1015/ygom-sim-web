// 卡组列表状态（Zustand），持久化到 IndexedDB（DeckRepository + 最近编辑记录）。
import { create } from 'zustand'
import { useAppStore } from '../app/app-store'
import { SETTING_KEYS, deckRepo, settingsRepo } from '../storage'
import type { Deck } from './types'
import { createDeck, duplicateDeck, renameDeck as renameDeckUtil } from './deck-utils'
import { PRESET_DECKS, presetToDeck, sanitizePreset } from './presets'

export interface DecksState {
  decks: Deck[]
  loaded: boolean
  error: string | null
  recentIds: string[]
  load: () => Promise<void>
  save: (deck: Deck) => Promise<Deck>
  create: (partial?: Partial<Deck>) => Promise<Deck>
  duplicate: (id: string) => Promise<Deck | null>
  rename: (id: string, name: string) => Promise<void>
  remove: (id: string) => Promise<void>
  markRecent: (id: string) => Promise<void>
  importPresets: () => Promise<Deck[]>
  importParsed: (name: string, main: number[], extra: number[], side: number[]) => Promise<Deck>
  getDeck: (id: string) => Deck | undefined
}

let loadPromise: Promise<void> | null = null

export const useDecksStore = create<DecksState>((set, get) => ({
  decks: [],
  loaded: false,
  error: null,
  recentIds: [],
  load: async () => {
    if (get().loaded) return
    if (loadPromise) return loadPromise
    loadPromise = (async () => {
      try {
        let decks = await deckRepo.list()
        let recentIds = await settingsRepo.getSetting<string[]>(SETTING_KEYS.recentDecks, []).catch(() => [])
        if (!Array.isArray(recentIds)) recentIds = []
        // 首次使用：自动导入内置示例卡组，便于立即体验
        if (decks.length === 0) {
          const db = useAppStore.getState().db
          const has = (code: number) => !db || db.has(code)
          for (const preset of PRESET_DECKS.slice(0, 2)) {
            const { main, extra } = sanitizePreset(preset, has)
            if (main.length === 0) continue
            const d = await deckRepo.save(createDeck({ name: preset.name, main, extra, coverCode: main[0] ?? 0 }))
            decks.push(d)
          }
          decks = await deckRepo.list()
        }
        set({ decks, recentIds: recentIds.filter((id) => decks.some((d) => d.id === id)), loaded: true, error: null })
      } catch (e) {
        loadPromise = null
        set({ error: e instanceof Error ? e.message : String(e), loaded: true })
      }
    })()
    return loadPromise
  },
  save: async (deck) => {
    const saved = await deckRepo.save(deck)
    set((s) => {
      const idx = s.decks.findIndex((d) => d.id === saved.id)
      const next = idx >= 0 ? s.decks.map((d, i) => (i === idx ? saved : d)) : [saved, ...s.decks]
      next.sort((a, b) => b.updatedAt - a.updatedAt)
      return { decks: next }
    })
    return saved
  },
  create: async (partial) => {
    const deck = createDeck(partial)
    return get().save(deck)
  },
  duplicate: async (id) => {
    const src = get().decks.find((d) => d.id === id)
    if (!src) return null
    const copy = duplicateDeck(src)
    return get().save(copy)
  },
  rename: async (id, name) => {
    const src = get().decks.find((d) => d.id === id)
    if (!src) return
    await get().save(renameDeckUtil(src, name.trim() || src.name))
  },
  remove: async (id) => {
    await deckRepo.remove(id)
    set((s) => ({ decks: s.decks.filter((d) => d.id !== id), recentIds: s.recentIds.filter((r) => r !== id) }))
    void settingsRepo.setSetting(SETTING_KEYS.recentDecks, get().recentIds).catch(() => undefined)
  },
  markRecent: async (id) => {
    const next = [id, ...get().recentIds.filter((r) => r !== id)].slice(0, 6)
    set({ recentIds: next })
    void settingsRepo.setSetting(SETTING_KEYS.recentDecks, next).catch(() => undefined)
  },
  importPresets: async () => {
    const db = useAppStore.getState().db
    const has = (code: number) => !db || db.has(code)
    const created: Deck[] = []
    for (const preset of PRESET_DECKS) {
      const { main, extra } = sanitizePreset(preset, has)
      if (main.length === 0) continue
      const d = createDeck({ name: preset.name, main, extra, coverCode: main[0] ?? 0 })
      created.push(await get().save(d))
    }
    return created
  },
  importParsed: async (name, main, extra, side) => {
    const d = createDeck({ name, main, extra, side, coverCode: main[0] ?? extra[0] ?? 0 })
    return get().save(d)
  },
  getDeck: (id) => get().decks.find((d) => d.id === id),
}))

export { presetToDeck }
