// 备份与恢复：导出全部本地数据为 JSON，导入前做大小与结构校验。
// 卡牌 ID 是否真实存在由卡组层/引擎层校验，存储层只校验数据类型与数量上限。

import type { Deck } from '../decks/types'
import { openAppDb, toStorageError } from './idb'
import { deckRepo, metaRepo, recordRepo, settingsRepo, SETTING_KEYS } from './repositories'
import type { PracticeRecord, PracticeResult, PracticeSummary } from './types'

export const BACKUP_FORMAT = 'cts-backup'
export const BACKUP_VERSION = 1
/** 导入的备份 JSON 字节数上限（UTF-8，20 MB） */
export const MAX_BACKUP_BYTES = 20_000_000

/** 单个卡组每个分区（main / extra / side）的最大条目数 */
export const MAX_DECK_ENTRIES = 200
/** 卡组名称最大长度 */
export const MAX_DECK_NAME_LENGTH = 100
/** 备份中允许的最大练习记录条数 */
export const MAX_RECORDS = 2000

export interface BackupAppInfo {
  dataVersion?: string
}

export interface BackupFile {
  format: 'cts-backup'
  version: number
  exportedAt: string
  app?: BackupAppInfo
  decks: Deck[]
  records: PracticeRecord[]
  settings: Record<string, unknown>
}

export interface CreateBackupOptions {
  /** 是否包含练习记录（默认 true；false 时 records 为空数组，适合快速导出卡组/设置） */
  includeRecords?: boolean
}

export interface ImportBackupOptions {
  /** merge：按 id 覆盖同 id 条目并保留其余现有数据（默认）；replace：先清空 decks/records/settings 再写入 */
  mode?: 'merge' | 'replace'
}

export interface ImportBackupResult {
  decks: number
  records: number
  settings: number
}

export type BackupValidationResult =
  | { ok: true; backup: BackupFile }
  | { ok: false; error: string }

const PRACTICE_RESULTS: readonly PracticeResult[] = ['win', 'lose', 'draw', 'aborted']

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

/** 计算字符串的 UTF-8 字节长度（不分配额外缓冲区） */
export function utf8ByteLength(str: string): number {
  let bytes = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else bytes += 3
  }
  return bytes
}

type SectionKey = 'main' | 'extra' | 'side'

const SECTION_LABELS: Record<SectionKey, string> = {
  main: '主卡组',
  extra: '额外卡组',
  side: '副卡组',
}

function validateDeck(raw: unknown, index: number): { ok: true; deck: Deck } | { ok: false; error: string } {
  const label = `第 ${index + 1} 个卡组`
  if (!isPlainObject(raw)) return { ok: false, error: `${label}无效：必须是对象。` }

  const id = raw.id
  if (typeof id !== 'string' || id.length === 0) {
    return { ok: false, error: `${label}缺少有效的 id（必须是非空字符串）。` }
  }
  if (typeof raw.name !== 'string') {
    return { ok: false, error: `${label}（${id}）缺少有效的名称（name 必须是字符串）。` }
  }
  if (raw.name.length > MAX_DECK_NAME_LENGTH) {
    return { ok: false, error: `${label}（${id}）名称过长：最多 ${MAX_DECK_NAME_LENGTH} 个字符。` }
  }

  const lists: Record<SectionKey, number[]> = { main: [], extra: [], side: [] }
  const sections: SectionKey[] = ['main', 'extra', 'side']
  for (const key of sections) {
    const value = raw[key]
    const sectionLabel = `${label}（${id}）的${SECTION_LABELS[key]}（${key}）`
    if (!Array.isArray(value)) {
      return { ok: false, error: `${sectionLabel}必须是数组。` }
    }
    if (value.length > MAX_DECK_ENTRIES) {
      return { ok: false, error: `${sectionLabel}条目过多：共 ${value.length} 条，最多 ${MAX_DECK_ENTRIES} 条。` }
    }
    const codes: number[] = []
    for (let i = 0; i < value.length; i++) {
      const code: unknown = value[i]
      if (typeof code !== 'number' || !Number.isInteger(code) || code <= 0) {
        return { ok: false, error: `${sectionLabel}第 ${i + 1} 项不是有效的卡牌 ID（必须是正整数）。` }
      }
      codes.push(code)
    }
    lists[key] = codes
  }

  const now = Date.now()
  const coverCode = typeof raw.coverCode === 'number' && Number.isInteger(raw.coverCode) && raw.coverCode >= 0
    ? raw.coverCode : 0
  const createdAt = isNonNegativeFinite(raw.createdAt) ? raw.createdAt : now
  const updatedAt = isNonNegativeFinite(raw.updatedAt) ? raw.updatedAt : createdAt
  const legalityMode = raw.legalityMode === 'standard' || raw.legalityMode === 'unlimited' || raw.legalityMode === 'custom'
    ? raw.legalityMode : undefined
  const lflistId = typeof raw.lflistId === 'string' && raw.lflistId.trim().length > 0
    ? raw.lflistId.trim() : (raw.lflistId === null ? null : undefined)

  return {
    ok: true,
    deck: {
      id,
      name: raw.name,
      coverCode,
      main: lists.main,
      extra: lists.extra,
      side: lists.side,
      ...(legalityMode !== undefined ? { legalityMode } : {}),
      ...(lflistId !== undefined ? { lflistId } : {}),
      createdAt,
      updatedAt,
    },
  }
}

function validateRecord(raw: unknown, index: number): { ok: true; record: PracticeRecord } | { ok: false; error: string } {
  const label = `第 ${index + 1} 条练习记录`
  if (!isPlainObject(raw)) return { ok: false, error: `${label}无效：必须是对象。` }

  const id = raw.id
  if (typeof id !== 'string' || id.length === 0) {
    return { ok: false, error: `${label}缺少有效的 id（必须是非空字符串）。` }
  }
  const prefix = `${label}（${id}）`
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) {
    return { ok: false, error: `${prefix}缺少有效的 createdAt（必须是数字时间戳）。` }
  }
  if (!isPlainObject(raw.summary)) {
    return { ok: false, error: `${prefix}缺少有效的 summary（必须是对象）。` }
  }

  const s = raw.summary
  const result: PracticeResult = typeof s.result === 'string' && (PRACTICE_RESULTS as readonly string[]).includes(s.result)
    ? (s.result as PracticeResult) : 'aborted'
  const turns = isNonNegativeFinite(s.turns) ? Math.floor(s.turns) : 0
  const actions = isNonNegativeFinite(s.actions) ? Math.floor(s.actions) : 0
  const summary: PracticeSummary = { result, turns, actions }
  if (typeof s.deckName0 === 'string') summary.deckName0 = s.deckName0
  if (typeof s.deckName1 === 'string') summary.deckName1 = s.deckName1
  if (typeof s.note === 'string') summary.note = s.note

  let log: string[] | undefined
  if (raw.log !== undefined) {
    if (!Array.isArray(raw.log) || raw.log.some((line) => typeof line !== 'string')) {
      return { ok: false, error: `${prefix}的 log 必须是字符串数组。` }
    }
    log = [...(raw.log as string[])]
  }

  const record: PracticeRecord = {
    id,
    name: typeof raw.name === 'string' ? raw.name : '未命名记录',
    createdAt: raw.createdAt,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : raw.createdAt,
    // 重放数据保持不透明，原样保存（只在导出/导入时作为 JSON 值流转）
    replay: raw.replay,
    summary,
  }
  if (log) record.log = log
  return { ok: true, record }
}

function validateSettings(raw: unknown): { ok: true; settings: Record<string, unknown> } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: '备份文件损坏：settings 必须是对象。' }
  const settings: Record<string, unknown> = {}
  for (const key of Object.keys(raw)) {
    if (key.length === 0) continue
    // defineProperty 避免 '__proto__' 等键污染原型
    Object.defineProperty(settings, key, { value: raw[key], enumerable: true, writable: true, configurable: true })
  }
  return { ok: true, settings }
}

/**
 * 校验并规范化备份数据。
 * 成功时返回一份清洗后的 BackupFile（仅含已知字段）；失败时返回中文错误说明。
 */
export function validateBackup(data: unknown): BackupValidationResult {
  if (!isPlainObject(data)) {
    return { ok: false, error: '备份文件无效：内容必须是一个 JSON 对象。' }
  }
  if (data.format !== BACKUP_FORMAT) {
    return { ok: false, error: `备份文件格式不受支持：format 必须为 "${BACKUP_FORMAT}"。` }
  }
  const version = data.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: '备份文件版本无效：version 必须是正整数。' }
  }
  if (version > BACKUP_VERSION) {
    return { ok: false, error: `备份文件版本（v${version}）高于当前支持的版本（v${BACKUP_VERSION}），请更新应用后再导入。` }
  }
  if (version < BACKUP_VERSION) {
    return { ok: false, error: `不支持的备份文件版本：v${version}（当前仅支持 v${BACKUP_VERSION}）。` }
  }

  if (!Array.isArray(data.decks)) {
    return { ok: false, error: '备份文件损坏：decks 必须是数组。' }
  }
  const decks: Deck[] = []
  for (let i = 0; i < data.decks.length; i++) {
    const res = validateDeck(data.decks[i], i)
    if (!res.ok) return res
    decks.push(res.deck)
  }

  if (!Array.isArray(data.records)) {
    return { ok: false, error: '备份文件损坏：records 必须是数组。' }
  }
  if (data.records.length > MAX_RECORDS) {
    return { ok: false, error: `备份文件中的练习记录过多：共 ${data.records.length} 条，最多允许 ${MAX_RECORDS} 条。` }
  }
  const records: PracticeRecord[] = []
  for (let i = 0; i < data.records.length; i++) {
    const res = validateRecord(data.records[i], i)
    if (!res.ok) return res
    records.push(res.record)
  }

  const settingsRes = validateSettings(data.settings)
  if (!settingsRes.ok) return settingsRes

  let app: BackupAppInfo | undefined
  if (isPlainObject(data.app) && typeof data.app.dataVersion === 'string' && data.app.dataVersion.length > 0) {
    app = { dataVersion: data.app.dataVersion }
  }

  const exportedAt = typeof data.exportedAt === 'string' && data.exportedAt.length > 0
    ? data.exportedAt : new Date().toISOString()

  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    decks,
    records,
    settings: settingsRes.settings,
  }
  if (app) backup.app = app
  return { ok: true, backup }
}

/** 读取本地数据生成备份对象 */
export async function createBackup(opts?: CreateBackupOptions): Promise<BackupFile> {
  const includeRecords = opts?.includeRecords !== false
  const [decks, records, settings, metaVersion] = await Promise.all([
    deckRepo.list(),
    includeRecords ? recordRepo.list() : Promise.resolve<PracticeRecord[]>([]),
    settingsRepo.getAllSettings(),
    metaRepo.getMeta<string>(SETTING_KEYS.dataVersion, ''),
  ])

  let dataVersion = typeof metaVersion === 'string' ? metaVersion : ''
  if (!dataVersion) {
    const fromSettings = settings[SETTING_KEYS.dataVersion]
    if (typeof fromSettings === 'string') dataVersion = fromSettings
  }

  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    decks,
    records,
    settings,
  }
  if (dataVersion) backup.app = { dataVersion }
  return backup
}

/** 生成带缩进的美化 JSON 文本（用于下载为 .json 文件） */
export async function exportBackupJson(opts?: CreateBackupOptions): Promise<string> {
  return JSON.stringify(await createBackup(opts), null, 2)
}

/** 在单个 readwrite 事务中写入备份数据（跨 decks/records/settings 原子生效） */
function writeBackup(db: IDBDatabase, backup: BackupFile, mode: 'merge' | 'replace'): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(['decks', 'records', 'settings'], 'readwrite')
    } catch (e) {
      reject(toStorageError(e, '导入备份失败'))
      return
    }
    let settled = false
    let requestError: unknown
    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      reject(toStorageError(requestError ?? err, '导入备份失败'))
    }
    const track = (req: IDBRequest): void => {
      req.onerror = () => {
        if (requestError === undefined) requestError = req.error
      }
    }
    try {
      const decksStore = tx.objectStore('decks')
      const recordsStore = tx.objectStore('records')
      const settingsStore = tx.objectStore('settings')
      if (mode === 'replace') {
        // 仅替换用户数据；meta（如 dataVersion）保持不变
        track(decksStore.clear())
        track(recordsStore.clear())
        track(settingsStore.clear())
      }
      for (const deck of backup.decks) track(decksStore.put(deck))
      for (const record of backup.records) track(recordsStore.put(record))
      for (const key of Object.keys(backup.settings)) {
        track(settingsStore.put({ key, value: backup.settings[key] }))
      }
    } catch (e) {
      // 同步异常（例如数据无法克隆）：中止事务，已写入的内容会回滚
      try { tx.abort() } catch { /* 忽略 */ }
      fail(e)
      return
    }
    tx.oncomplete = () => {
      if (settled) return
      settled = true
      resolve()
    }
    tx.onerror = () => fail(tx.error)
    tx.onabort = () => fail(tx.error)
  })
}

/**
 * 从 JSON 文本导入备份。
 * 顺序：字节长度检查 → JSON.parse → 结构校验 → 单事务写入。
 */
export async function importBackupJson(json: string, opts?: ImportBackupOptions): Promise<ImportBackupResult> {
  if (typeof json !== 'string') {
    throw new Error('导入失败：备份内容必须是 JSON 文本。')
  }
  const mode: 'merge' | 'replace' = opts?.mode === 'replace' ? 'replace' : 'merge'

  const bytes = utf8ByteLength(json)
  if (bytes > MAX_BACKUP_BYTES) {
    const mb = (bytes / 1_000_000).toFixed(1)
    throw new Error(`备份文件过大（约 ${mb} MB），超过 ${MAX_BACKUP_BYTES / 1_000_000} MB 上限，无法导入。`)
  }
  if (json.trim().length === 0) {
    throw new Error('导入失败：备份内容为空。')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (e) {
    const detail = e instanceof Error ? e.message : ''
    throw new Error(`备份文件不是有效的 JSON 文本，无法解析${detail ? `：${detail}` : '。'}`)
  }

  const validated = validateBackup(parsed)
  if (!validated.ok) throw new Error(validated.error)
  const backup = validated.backup

  const db = await openAppDb()
  await writeBackup(db, backup, mode)

  return {
    decks: backup.decks.length,
    records: backup.records.length,
    settings: Object.keys(backup.settings).length,
  }
}
