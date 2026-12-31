// 仓储层：卡组 / 练习记录 / 设置 / 元数据，基于 idb.ts 的对象存储。
// 写入失败（配额不足等）统一以 StorageError 抛出，由 UI 层提示用户。

import type { Deck } from '../decks/types'
import { idbClear, idbDelete, idbGet, idbGetAll, idbPut } from './idb'
import type { PracticeRecord } from './types'
import type { RouteRecording } from '../recordings/types'

/** 设置键名常量（settings 存储以 key 为主键，value 为任意可结构化克隆的值） */
export const SETTING_KEYS = {
  /** UI / 对局设置对象 */
  settings: 'settings',
  /** 最近打开的卡组 id 列表（string[]） */
  recentDecks: 'recentDecks',
  /** 上一次练习配置 */
  lastPracticeConfig: 'lastPracticeConfig',
  /** 数据版本 */
  dataVersion: 'dataVersion',
} as const

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS]

/** settings / meta 两个键值存储的统一记录形状 */
interface KeyValueEntry {
  key: string
  value: unknown
}

function defineValue(target: Record<string, unknown>, key: string, value: unknown): void {
  // 使用 defineProperty 而非赋值，避免 '__proto__' 等键污染原型
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

async function readSettingEntry(store: 'settings' | 'meta', key: string): Promise<KeyValueEntry | undefined> {
  return idbGet<KeyValueEntry>(store, key)
}

async function readAllEntries(store: 'settings' | 'meta'): Promise<Record<string, unknown>> {
  const entries = await idbGetAll<KeyValueEntry>(store)
  const out: Record<string, unknown> = {}
  for (const entry of entries) {
    if (!entry || typeof entry.key !== 'string') continue
    defineValue(out, entry.key, entry.value)
  }
  return out
}

export class DeckRepository {
  /** 全部卡组，按 updatedAt 降序（最近修改的在最前） */
  async list(): Promise<Deck[]> {
    const decks = await idbGetAll<Deck>('decks')
    return decks.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async get(id: string): Promise<Deck | undefined> {
    return idbGet<Deck>('decks', id)
  }

  /** 保存卡组（新增或覆盖），自动刷新 updatedAt；返回实际写入的卡组副本 */
  async save(deck: Deck): Promise<Deck> {
    const saved: Deck = {
      ...deck,
      main: [...deck.main],
      extra: [...deck.extra],
      side: [...deck.side],
      updatedAt: Date.now(),
    }
    await idbPut('decks', saved)
    return saved
  }

  async remove(id: string): Promise<void> {
    await idbDelete('decks', id)
  }

  async clear(): Promise<void> {
    await idbClear('decks')
  }
}

export class RecordRepository {
  /** 全部练习记录，按 createdAt 降序（最新的在最前） */
  async list(): Promise<PracticeRecord[]> {
    const records = await idbGetAll<PracticeRecord>('records')
    return records.sort((a, b) => b.createdAt - a.createdAt)
  }

  async get(id: string): Promise<PracticeRecord | undefined> {
    return idbGet<PracticeRecord>('records', id)
  }

  /** 保存练习记录（新增或按 id 覆盖）；replay 作为不透明数据原样存储 */
  async save(record: PracticeRecord): Promise<PracticeRecord> {
    await idbPut('records', record)
    return record
  }

  async remove(id: string): Promise<void> {
    await idbDelete('records', id)
  }

  async clear(): Promise<void> {
    await idbClear('records')
  }
}

export class SettingsRepository {
  /** 读取设置项；不存在（或值为 undefined）时返回 fallback（0 / '' / false / null 等假值会原样返回） */
  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const entry = await readSettingEntry('settings', key)
    if (!entry || entry.value === undefined) return fallback
    return entry.value as T
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await idbPut('settings', { key, value } satisfies KeyValueEntry)
  }

  async getAllSettings(): Promise<Record<string, unknown>> {
    return readAllEntries('settings')
  }

  async removeSetting(key: string): Promise<void> {
    await idbDelete('settings', key)
  }
}

export class RecordingRepository {
  /** 全部展开路线录制，按 createdAt 降序（最新的在最前） */
  async list(): Promise<RouteRecording[]> {
    const list = await idbGetAll<RouteRecording>('recordings')
    return list.sort((a, b) => b.createdAt - a.createdAt)
  }

  async get(id: string): Promise<RouteRecording | undefined> {
    return idbGet<RouteRecording>('recordings', id)
  }

  async save(rec: RouteRecording): Promise<RouteRecording> {
    await idbPut('recordings', rec)
    return rec
  }

  async remove(id: string): Promise<void> {
    await idbDelete('recordings', id)
  }

  async clear(): Promise<void> {
    await idbClear('recordings')
  }
}

export class MetaRepository {
  async getMeta<T>(key: string, fallback: T): Promise<T> {
    const entry = await readSettingEntry('meta', key)
    if (!entry || entry.value === undefined) return fallback
    return entry.value as T
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await idbPut('meta', { key, value } satisfies KeyValueEntry)
  }
}

/** 默认单例（应用内共享使用） */
export const deckRepo = new DeckRepository()
export const recordRepo = new RecordRepository()
export const settingsRepo = new SettingsRepository()
export const metaRepo = new MetaRepository()
export const recordingRepo = new RecordingRepository()

/** 单例别名（与类名对应的长命名，便于其他模块按习惯引用） */
export const deckRepository = deckRepo
export const recordRepository = recordRepo
export const settingsRepository = settingsRepo
export const metaRepository = metaRepo
export const recordingRepository = recordingRepo
