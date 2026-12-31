// 展开路线录制：全局录制状态（Zustand）+ 路由节点构建 + IndexedDB 持久化。
import { create } from 'zustand'
import type { CardDatabase } from '../cards/card-db'
import type { DuelEvent } from '../duel/state/types'
import { recordingRepo } from '../storage'
import { RouteBuilder, type RouteBuilderOptions } from './route-builder'
import type { RouteRecording } from './types'

export interface StartRecordingOptions extends RouteBuilderOptions {
  deckName0?: string
  deckName1?: string
  dataVersion?: string
  startTurn?: number
}

interface ActiveMeta {
  startedAt: number
  deckName0?: string
  deckName1?: string
  dataVersion?: string
  startTurn?: number
}

let builder: RouteBuilder | null = null
let activeMeta: ActiveMeta | null = null

interface RecordingState {
  active: boolean
  startedAt: number | null
  nodeCount: number
  recordings: RouteRecording[]
  loaded: boolean
  /** 开始录制（记录从此刻起的决斗操作，直到在菜单中结束） */
  startRecording: (db: CardDatabase, opts: StartRecordingOptions) => void
  /** 结束录制并保存（无操作记录时不保存，返回 null） */
  stopRecording: () => Promise<RouteRecording | null>
  /** 放弃当前录制 */
  cancelRecording: () => void
  loadRecordings: () => Promise<void>
  removeRecording: (id: string) => Promise<void>
  renameRecording: (id: string, name: string) => Promise<void>
  saveImportedRecording: (rec: RouteRecording) => Promise<RouteRecording>
}

function formatWhen(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const useRecordingStore = create<RecordingState>((set, get) => ({
  active: false,
  startedAt: null,
  nodeCount: 0,
  recordings: [],
  loaded: false,

  startRecording: (db, opts) => {
    builder = new RouteBuilder(db, { playerLabel: opts.playerLabel, hideDrawOf: opts.hideDrawOf })
    const now = Date.now()
    activeMeta = {
      startedAt: now,
      deckName0: opts.deckName0,
      deckName1: opts.deckName1,
      dataVersion: opts.dataVersion,
      startTurn: opts.startTurn,
    }
    set({ active: true, startedAt: now, nodeCount: 0 })
  },

  stopRecording: async () => {
    const b = builder
    const meta = activeMeta
    builder = null
    activeMeta = null
    set({ active: false, startedAt: null, nodeCount: 0 })
    if (!b || !meta) return null
    const nodes = b.finish().slice()
    if (nodes.length === 0) return null
    const now = Date.now()
    let endTurn: number | undefined
    for (let i = nodes.length - 1; i >= 0; i--) {
      const m = /第(\d+)回合/.exec(nodes[i].turn ?? '')
      if (m) { endTurn = Number(m[1]); break }
    }
    const rec: RouteRecording = {
      id: `route-${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: `${meta.deckName0 ?? '己方'} vs ${meta.deckName1 ?? '对方'} · ${formatWhen(meta.startedAt)}`,
      createdAt: meta.startedAt,
      updatedAt: now,
      deckName0: meta.deckName0,
      deckName1: meta.deckName1,
      startTurn: meta.startTurn,
      endTurn,
      dataVersion: meta.dataVersion,
      nodes,
      source: 'local',
    }
    try {
      await recordingRepo.save(rec)
    } catch (e) {
      // 保存失败（如存储配额不足）时仍把本次录制保留在内存列表中，避免用户丢失记录
      console.warn('保存展开路线失败：', e)
    }
    set({ recordings: [rec, ...get().recordings.filter((r) => r.id !== rec.id)] })
    return rec
  },

  cancelRecording: () => {
    builder = null
    activeMeta = null
    set({ active: false, startedAt: null, nodeCount: 0 })
  },

  loadRecordings: async () => {
    try {
      const list = await recordingRepo.list()
      set({ recordings: list, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },

  removeRecording: async (id) => {
    try {
      await recordingRepo.remove(id)
    } catch (e) {
      console.warn('删除展开路线失败：', e)
    }
    set({ recordings: get().recordings.filter((r) => r.id !== id) })
  },

  renameRecording: async (id, name) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const prev = get().recordings.find((r) => r.id === id)
    if (!prev) return
    const updated: RouteRecording = { ...prev, name: trimmed, updatedAt: Date.now() }
    try {
      await recordingRepo.save(updated)
    } catch (e) {
      console.warn('重命名展开路线失败：', e)
    }
    set({ recordings: get().recordings.map((r) => (r.id === id ? updated : r)) })
  },

  saveImportedRecording: async (rec) => {
    try {
      await recordingRepo.save(rec)
    } catch (e) {
      console.warn('保存导入的展开路线失败：', e)
    }
    set({ recordings: [rec, ...get().recordings.filter((r) => r.id !== rec.id)] })
    return rec
  },
}))

/** 供 DuelController 在每次决策结果产生后调用：若正在录制，把事件整理为路线节点追加 */
export function ingestRecordingEvents(events: DuelEvent[]): void {
  if (!builder || !useRecordingStore.getState().active || !events.length) return
  const added = builder.ingest(events)
  if (added.length) useRecordingStore.setState({ nodeCount: builder.getNodes().length })
}
