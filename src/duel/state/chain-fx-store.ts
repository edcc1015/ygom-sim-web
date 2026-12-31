// 连锁动画队列的全局状态（独立于决斗 store，避免动画项触发决斗状态订阅重渲染）。
import { create } from 'zustand'
import type { ChainFxItem } from './chain-fx'

interface ChainFxStoreState {
  queue: ChainFxItem[]
  enqueue: (items: ChainFxItem[]) => void
  shift: () => void
  clear: () => void
}

export const useChainFxStore = create<ChainFxStoreState>((set) => ({
  queue: [],
  enqueue: (items) => {
    if (!items.length) return
    set((s) => ({ queue: [...s.queue, ...items] }))
  },
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
  clear: () => set({ queue: [] }),
}))
