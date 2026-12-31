import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  DB_NAME,
  DB_VERSION,
  DeckRepository,
  MAX_BACKUP_BYTES,
  MAX_DECK_ENTRIES,
  MAX_DECK_NAME_LENGTH,
  MAX_RECORDS,
  MetaRepository,
  RecordRepository,
  SETTING_KEYS,
  SettingsRepository,
  StorageError,
  createBackup,
  deckRepo,
  estimateStorage,
  exportBackupJson,
  idbClear,
  idbDelete,
  idbGet,
  idbGetAll,
  idbPut,
  importBackupJson,
  isQuotaError,
  metaRepo,
  openAppDb,
  recordRepo,
  requestPersistence,
  settingsRepo,
  validateBackup,
  type BackupFile,
  type Deck,
  type PracticeRecord,
  type StoreName,
} from '../../src/storage'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function makeDeck(over: Partial<Deck> = {}): Deck {
  return {
    id: 'deck-1',
    name: '测试卡组',
    coverCode: 89631139,
    main: [89631139, 89631139, 46986414, 46986414],
    extra: [1234567],
    side: [7654321],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...over,
  }
}

function makeRecord(over: Partial<PracticeRecord> = {}): PracticeRecord {
  return {
    id: 'rec-1',
    name: '练习 1',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_500,
    replay: {
      version: 1,
      seed: 'abc',
      steps: [{ kind: 'respond', response: { type: 1, cards: [0, 1] } }],
      nested: { ok: true, n: null, list: [1, 2, 3] },
    },
    summary: { result: 'win', turns: 4, actions: 12, deckName0: '测试卡组', deckName1: '对手', note: '备注' },
    log: ['第 1 回合', '召唤 青眼白龙'],
    ...over,
  }
}

function validBackup(): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2025-01-02T03:04:05.000Z',
    app: { dataVersion: '2025.01' },
    decks: [makeDeck(), makeDeck({ id: 'deck-2', name: '第二套', updatedAt: 1_700_000_001_000 })],
    records: [makeRecord()],
    settings: { settings: { language: 'zh-CN', volume: 0 }, recentDecks: ['deck-1'] },
  }
}

beforeEach(async () => {
  vi.restoreAllMocks()
  await Promise.all([
    idbClear('decks'),
    idbClear('records'),
    idbClear('settings'),
    idbClear('meta'),
  ])
})

describe('idb 基础封装', () => {
  it('openAppDb 创建四个对象存储并缓存同一连接', async () => {
    const db = await openAppDb()
    expect(db.name).toBe(DB_NAME)
    expect(db.version).toBe(DB_VERSION)
    for (const name of ['decks', 'records', 'settings', 'meta']) {
      expect(db.objectStoreNames.contains(name)).toBe(true)
    }
    expect(await openAppDb()).toBe(db)
  })

  it('底层 CRUD：put / get / getAll / delete / clear', async () => {
    await idbPut('meta', { key: 'k1', value: { a: 1 } })
    await idbPut('settings', { key: 's1', value: [1, 2, 3] })

    expect(await idbGet('meta', 'k1')).toEqual({ key: 'k1', value: { a: 1 } })
    expect(await idbGet('meta', 'missing')).toBeUndefined()

    await idbPut('meta', { key: 'k2', value: 'two' })
    const all = await idbGetAll<{ key: string; value: unknown }>('meta')
    expect(all).toHaveLength(2)
    expect(all.map((e) => e.key).sort()).toEqual(['k1', 'k2'])

    await idbDelete('meta', 'k1')
    expect(await idbGet('meta', 'k1')).toBeUndefined()
    expect(await idbGetAll('meta')).toHaveLength(1)

    await idbClear('meta')
    expect(await idbGetAll('meta')).toEqual([])
    // 其他存储不受影响
    expect(await idbGet('settings', 's1')).toEqual({ key: 's1', value: [1, 2, 3] })
  })

  it('未知存储名以 StorageError 拒绝', async () => {
    await expect(idbGet('nope' as StoreName, 'x')).rejects.toBeInstanceOf(StorageError)
    await expect(idbPut('nope' as StoreName, { id: 'x' })).rejects.toMatchObject({ kind: 'unknown' })
  })

  it('写入后事务提交才返回（put 后立刻可读）', async () => {
    await idbPut('decks', makeDeck({ id: 'commit-check' }))
    const got = await idbGet<Deck>('decks', 'commit-check')
    expect(got?.name).toBe('测试卡组')
  })

  it('indexedDB 不可用时 openAppDb 以中文错误拒绝', async () => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', undefined)
    try {
      const fresh = await import('../../src/storage/idb')
      // 重新加载模块后 StorageError 是新的类，用 fresh.StorageError 判断实例
      await expect(fresh.openAppDb()).rejects.toBeInstanceOf(fresh.StorageError)
      await expect(fresh.openAppDb()).rejects.toMatchObject({
        name: 'StorageError',
        kind: 'unavailable',
        message: '当前环境不支持 IndexedDB',
      })
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })
})

describe('isQuotaError / StorageError', () => {
  it('识别 QuotaExceededError（name 或 code 22 / 1014）', () => {
    expect(isQuotaError(new DOMException('quota', 'QuotaExceededError'))).toBe(true)
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true)
    expect(isQuotaError({ code: 22 })).toBe(true)
    expect(isQuotaError({ code: 1014 })).toBe(true)
    expect(isQuotaError(new Error('x', { cause: { name: 'QuotaExceededError' } }))).toBe(true)

    expect(isQuotaError(new Error('boom'))).toBe(false)
    expect(isQuotaError(new DOMException('abort', 'AbortError'))).toBe(false)
    expect(isQuotaError({ name: 'AbortError', code: 20 })).toBe(false)
    expect(isQuotaError(null)).toBe(false)
    expect(isQuotaError(undefined)).toBe(false)
    expect(isQuotaError('QuotaExceededError')).toBe(true)
    expect(isQuotaError(42)).toBe(false)
  })

  it('StorageError 带 kind 与中文提示', () => {
    const quota = new StorageError('quota')
    expect(quota).toBeInstanceOf(Error)
    expect(quota.name).toBe('StorageError')
    expect(quota.kind).toBe('quota')
    expect(quota.message).toMatch(/存储空间不足/)

    const unavailable = new StorageError('unavailable', '当前环境不支持 IndexedDB')
    expect(unavailable.kind).toBe('unavailable')
    expect(unavailable.message).toBe('当前环境不支持 IndexedDB')

    const unknown = new StorageError('unknown', '自定义错误', new Error('cause'))
    expect(unknown.kind).toBe('unknown')
    expect(unknown.message).toBe('自定义错误')
    expect((unknown.cause as Error).message).toBe('cause')
  })
})

describe('DeckRepository', () => {
  it('save 设置 updatedAt、保持其余字段并可读回', async () => {
    const before = Date.now()
    const deck = makeDeck({ id: 'd-1', main: [3, 1, 2, 1] })
    const saved = await deckRepo.save(deck)
    const after = Date.now()

    expect(saved.updatedAt).toBeGreaterThanOrEqual(before)
    expect(saved.updatedAt).toBeLessThanOrEqual(after)
    expect(saved.createdAt).toBe(deck.createdAt)
    expect(saved.main).toEqual([3, 1, 2, 1])
    // 不修改调用方传入的对象
    expect(deck.updatedAt).toBe(1_700_000_000_000)

    const got = await deckRepo.get('d-1')
    expect(got).toEqual(saved)
    expect(await deckRepo.get('missing')).toBeUndefined()
  })

  it('list 按 updatedAt 降序排列', async () => {
    const a = await deckRepo.save(makeDeck({ id: 'a', name: 'A' }))
    await sleep(5)
    const b = await deckRepo.save(makeDeck({ id: 'b', name: 'B' }))
    await sleep(5)
    const a2 = await deckRepo.save({ ...a, name: 'A 改' })

    expect(a2.updatedAt).toBeGreaterThan(b.updatedAt)
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt)

    const list = await deckRepo.list()
    expect(list.map((d) => d.id)).toEqual(['a', 'b'])
    expect(list[0].name).toBe('A 改')

    await deckRepo.remove('b')
    expect((await deckRepo.list()).map((d) => d.id)).toEqual(['a'])
    expect(await deckRepo.get('b')).toBeUndefined()
  })

  it('removing 所有卡组后 list 为空', async () => {
    await deckRepo.save(makeDeck({ id: 'x' }))
    await deckRepo.remove('x')
    expect(await deckRepo.list()).toEqual([])
  })

  it('配额不足时 save 抛出 kind=quota 的 StorageError', async () => {
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('模拟配额不足', 'QuotaExceededError')
    })
    try {
      const err = await deckRepo.save(makeDeck({ id: 'quota-deck' })).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(StorageError)
      expect((err as StorageError).kind).toBe('quota')
      expect((err as StorageError).message).toMatch(/存储空间不足/)
    } finally {
      spy.mockRestore()
    }
    // 事务已中止，未写入任何数据
    expect(await deckRepo.list()).toEqual([])
  })
})

describe('RecordRepository', () => {
  it('save / get 往返保留 replay、summary、log', async () => {
    const record = makeRecord({ id: 'round-trip' })
    await recordRepo.save(record)
    const got = await recordRepo.get('round-trip')
    expect(got).toEqual(record)
    expect(got?.replay).toEqual(record.replay)
    expect(got?.summary).toEqual(record.summary)
    expect(got?.log).toEqual(record.log)
    expect(await recordRepo.get('missing')).toBeUndefined()
  })

  it('list 按 createdAt 降序排列，remove 与 clear 生效', async () => {
    await recordRepo.save(makeRecord({ id: 'r-old', createdAt: 100 }))
    await recordRepo.save(makeRecord({ id: 'r-new', createdAt: 300 }))
    await recordRepo.save(makeRecord({ id: 'r-mid', createdAt: 200 }))

    expect((await recordRepo.list()).map((r) => r.id)).toEqual(['r-new', 'r-mid', 'r-old'])

    await recordRepo.remove('r-mid')
    expect((await recordRepo.list()).map((r) => r.id)).toEqual(['r-new', 'r-old'])

    await recordRepo.clear()
    expect(await recordRepo.list()).toEqual([])
  })

  it('save 同 id 覆盖旧记录', async () => {
    await recordRepo.save(makeRecord({ id: 'same', name: '旧' }))
    await recordRepo.save(makeRecord({ id: 'same', name: '新', summary: { result: 'lose', turns: 1, actions: 2 } }))
    const all = await recordRepo.list()
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('新')
    expect(all[0].summary.result).toBe('lose')
  })
})

describe('SettingsRepository / MetaRepository', () => {
  it('SETTING_KEYS 常量值正确', () => {
    expect(SETTING_KEYS.settings).toBe('settings')
    expect(SETTING_KEYS.recentDecks).toBe('recentDecks')
    expect(SETTING_KEYS.lastPracticeConfig).toBe('lastPracticeConfig')
    expect(SETTING_KEYS.dataVersion).toBe('dataVersion')
  })

  it('getSetting 缺失时返回 fallback，set / get / remove 生效', async () => {
    expect(await settingsRepo.getSetting('not-exist', 'fallback')).toBe('fallback')
    expect(await settingsRepo.getSetting('not-exist', { a: 1 })).toEqual({ a: 1 })

    const uiSettings = { language: 'zh-CN', volume: 0.5, showHints: true }
    await settingsRepo.setSetting(SETTING_KEYS.settings, uiSettings)
    expect(await settingsRepo.getSetting(SETTING_KEYS.settings, {})).toEqual(uiSettings)

    await settingsRepo.setSetting(SETTING_KEYS.recentDecks, ['d1', 'd2'])
    expect(await settingsRepo.getSetting<string[]>(SETTING_KEYS.recentDecks, [])).toEqual(['d1', 'd2'])
    expect(await settingsRepo.getSetting(SETTING_KEYS.lastPracticeConfig, {})).toEqual({})

    await settingsRepo.removeSetting(SETTING_KEYS.recentDecks)
    expect(await settingsRepo.getSetting<string[]>(SETTING_KEYS.recentDecks, [])).toEqual([])
  })

  it('getSetting 对假值（0 / false / null / 空串）不回落 fallback', async () => {
    await settingsRepo.setSetting('num', 0)
    await settingsRepo.setSetting('bool', false)
    await settingsRepo.setSetting('nil', null)
    await settingsRepo.setSetting('empty', '')
    expect(await settingsRepo.getSetting('num', 99)).toBe(0)
    expect(await settingsRepo.getSetting('bool', true)).toBe(false)
    expect(await settingsRepo.getSetting('nil', 'x')).toBeNull()
    expect(await settingsRepo.getSetting('empty', 'x')).toBe('')
  })

  it('getAllSettings 返回全部键值', async () => {
    await settingsRepo.setSetting('a', 1)
    await settingsRepo.setSetting('b', { c: [1, 2] })
    expect(await settingsRepo.getAllSettings()).toEqual({ a: 1, b: { c: [1, 2] } })
    await settingsRepo.removeSetting('a')
    expect(await settingsRepo.getAllSettings()).toEqual({ b: { c: [1, 2] } })
  })

  it('MetaRepository getMeta 回落 fallback，setMeta / getMeta 往返', async () => {
    expect(await metaRepo.getMeta('dataVersion', 'none')).toBe('none')
    await metaRepo.setMeta('dataVersion', '2025.01')
    expect(await metaRepo.getMeta('dataVersion', 'none')).toBe('2025.01')
    await metaRepo.setMeta('count', 0)
    expect(await metaRepo.getMeta('count', 5)).toBe(0)
    // meta 与 settings 相互隔离
    expect(await settingsRepo.getSetting('dataVersion', 'none')).toBe('none')
  })

  it('类可独立实例化并共享同一数据库', async () => {
    const decks = new DeckRepository()
    const records = new RecordRepository()
    const settings = new SettingsRepository()
    const meta = new MetaRepository()
    await decks.save(makeDeck({ id: 'inst-1' }))
    expect(await deckRepo.get('inst-1')).toBeDefined()
    await records.save(makeRecord({ id: 'inst-r' }))
    expect(await recordRepo.get('inst-r')).toBeDefined()
    await settings.setSetting('k', 'v')
    expect(await settingsRepo.getSetting('k', '')).toBe('v')
    await meta.setMeta('mk', 'mv')
    expect(await metaRepo.getMeta('mk', '')).toBe('mv')
  })
})

describe('backup：导出', () => {
  it('createBackup 读取全部数据并附带 app.dataVersion', async () => {
    const d1 = await deckRepo.save(makeDeck({ id: 'b-1', name: '卡组一' }))
    await sleep(5)
    const d2 = await deckRepo.save(makeDeck({ id: 'b-2', name: '卡组二' }))
    await recordRepo.save(makeRecord({ id: 'br-1', createdAt: 100 }))
    await recordRepo.save(makeRecord({ id: 'br-2', createdAt: 200 }))
    await settingsRepo.setSetting(SETTING_KEYS.settings, { language: 'zh-CN' })
    await settingsRepo.setSetting(SETTING_KEYS.recentDecks, ['b-2', 'b-1'])
    await metaRepo.setMeta(SETTING_KEYS.dataVersion, '2025.06')

    const backup = await createBackup()
    expect(backup.format).toBe('cts-backup')
    expect(backup.format).toBe(BACKUP_FORMAT)
    expect(backup.version).toBe(BACKUP_VERSION)
    expect(Number.isNaN(Date.parse(backup.exportedAt))).toBe(false)
    expect(backup.app).toEqual({ dataVersion: '2025.06' })
    // 卡组按 updatedAt 降序，记录按 createdAt 降序
    expect(backup.decks.map((d) => d.id)).toEqual(['b-2', 'b-1'])
    expect(backup.decks[0]).toEqual(d2)
    expect(backup.decks[1]).toEqual(d1)
    expect(backup.records.map((r) => r.id)).toEqual(['br-2', 'br-1'])
    expect(backup.settings).toEqual({
      settings: { language: 'zh-CN' },
      recentDecks: ['b-2', 'b-1'],
    })
  })

  it('includeRecords: false 时不包含练习记录', async () => {
    await deckRepo.save(makeDeck({ id: 'only-deck' }))
    await recordRepo.save(makeRecord({ id: 'skip-me' }))
    const backup = await createBackup({ includeRecords: false })
    expect(backup.decks).toHaveLength(1)
    expect(backup.records).toEqual([])
    expect(backup.settings).toEqual({})
    expect(backup.app).toBeUndefined()
  })

  it('exportBackupJson 输出可解析的美化 JSON', async () => {
    await deckRepo.save(makeDeck({ id: 'json-deck' }))
    await recordRepo.save(makeRecord({ id: 'json-rec' }))
    await settingsRepo.setSetting('k', 'v')

    const json = await exportBackupJson()
    expect(typeof json).toBe('string')
    expect(json).toContain('\n  "format": "cts-backup"')
    const parsed = JSON.parse(json) as BackupFile
    expect(parsed.format).toBe(BACKUP_FORMAT)
    expect(parsed.version).toBe(BACKUP_VERSION)
    expect(parsed.decks.map((d) => d.id)).toEqual(['json-deck'])
    expect(parsed.records.map((r) => r.id)).toEqual(['json-rec'])
    expect(parsed.settings).toEqual({ k: 'v' })

    const noRecords = JSON.parse(await exportBackupJson({ includeRecords: false })) as BackupFile
    expect(noRecords.records).toEqual([])
  })

  it('createBackup 生成的备份可通过 validateBackup', async () => {
    await deckRepo.save(makeDeck({ id: 'v-1' }))
    await recordRepo.save(makeRecord({ id: 'v-r1' }))
    await settingsRepo.setSetting(SETTING_KEYS.settings, { a: 1 })
    const res = validateBackup(await createBackup())
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.backup.decks).toHaveLength(1)
      expect(res.backup.records).toHaveLength(1)
    }
  })
})

describe('backup：validateBackup', () => {
  it('接受合法备份并规范化字段', () => {
    const res = validateBackup(validBackup())
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.backup.format).toBe(BACKUP_FORMAT)
    expect(res.backup.version).toBe(BACKUP_VERSION)
    expect(res.backup.exportedAt).toBe('2025-01-02T03:04:05.000Z')
    expect(res.backup.app).toEqual({ dataVersion: '2025.01' })
    expect(res.backup.decks).toHaveLength(2)
    expect(res.backup.records).toHaveLength(1)
    expect(res.backup.settings).toEqual({ settings: { language: 'zh-CN', volume: 0 }, recentDecks: ['deck-1'] })
  })

  it('校验并保留卡组保存的检查模式与禁限卡表字段（非法值丢弃）', () => {
    const res = validateBackup({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: '2025-01-01T00:00:00.000Z',
      decks: [
        { id: 'md', name: 'MD 卡组', main: [1], extra: [], side: [], legalityMode: 'standard', lflistId: 'MasterDuel' },
        { id: 'bad', name: '非法模式', main: [1], extra: [], side: [], legalityMode: 'weird', lflistId: 123 },
      ],
      records: [],
      settings: {},
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.backup.decks[0]).toMatchObject({ legalityMode: 'standard', lflistId: 'MasterDuel' })
    expect('legalityMode' in res.backup.decks[1]).toBe(false)
    expect('lflistId' in res.backup.decks[1]).toBe(false)
  })

  it('接受仅含必要字段的卡组/记录，并补齐默认值', () => {
    const res = validateBackup({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: '2025-01-01T00:00:00.000Z',
      decks: [{ id: 'min', name: '最小卡组', main: [1], extra: [], side: [] }],
      records: [{ id: 'min-r', createdAt: 123, summary: {} }],
      settings: {},
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const deck = res.backup.decks[0]
    expect(deck.coverCode).toBe(0)
    expect(typeof deck.createdAt).toBe('number')
    expect(deck.updatedAt).toBe(deck.createdAt)
    expect(deck.extra).toEqual([])
    const rec = res.backup.records[0]
    expect(rec.summary).toEqual({ result: 'aborted', turns: 0, actions: 0 })
    expect(rec.name).toBe('未命名记录')
    expect(rec.replay).toBeUndefined()
    expect(res.backup.app).toBeUndefined()
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['字符串', 'cts-backup'],
    ['数字', 123],
    ['数组', []],
  ])('拒绝根节点为 %s 的数据', (_label, data) => {
    const res = validateBackup(data)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/备份文件/)
  })

  it('拒绝错误的 format', () => {
    const res = validateBackup({ ...validBackup(), format: 'other-app' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/format/)
    const missing = validateBackup({ ...validBackup(), format: undefined })
    expect(missing.ok).toBe(false)
  })

  it('拒绝错误的 version', () => {
    for (const version of [0, 2, 99, -1, 1.5, '1', null, undefined]) {
      const res = validateBackup({ ...validBackup(), version })
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).toMatch(/版本/)
    }
    // 高于当前版本给出更新提示
    const newer = validateBackup({ ...validBackup(), version: BACKUP_VERSION + 1 })
    expect(newer.ok).toBe(false)
    if (!newer.ok) expect(newer.error).toContain(`v${BACKUP_VERSION + 1}`)
  })

  it.each([
    ['非整数', 1.5],
    ['负数', -1],
    ['零', 0],
    ['字符串', '123'],
    ['null', null],
    ['对象', { code: 1 }],
  ])('拒绝卡表含非法卡牌 ID（%s）', (_label, bad) => {
    const b = validBackup()
    b.decks[0].main = [1, 2, bad as unknown as number]
    const res = validateBackup(b)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/卡牌 ID/)
  })

  it('main / extra / side 任一非数组或长度超限均拒绝', () => {
    for (const section of ['main', 'extra', 'side'] as const) {
      const notArray = validBackup()
      ;(notArray.decks[0] as unknown as Record<string, unknown>)[section] = 'not-array'
      expect(validateBackup(notArray).ok).toBe(false)

      const tooLong = validBackup()
      tooLong.decks[0][section] = Array.from({ length: MAX_DECK_ENTRIES + 1 }, (_, i) => i + 1)
      const res = validateBackup(tooLong)
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error).toContain(String(MAX_DECK_ENTRIES))

      // 恰好 200 条可以接受
      const atLimit = validBackup()
      atLimit.decks[0][section] = Array.from({ length: MAX_DECK_ENTRIES }, (_, i) => i + 1)
      expect(validateBackup(atLimit).ok).toBe(true)
    }
  })

  it('拒绝缺少 id / 非法 name / 过长 name 的卡组', () => {
    const noId = validBackup()
    ;(noId.decks[0] as unknown as Record<string, unknown>).id = ''
    expect(validateBackup(noId).ok).toBe(false)

    const noName = validBackup()
    ;(noName.decks[0] as unknown as Record<string, unknown>).name = 42
    expect(validateBackup(noName).ok).toBe(false)

    const longName = validBackup()
    longName.decks[0].name = '名'.repeat(MAX_DECK_NAME_LENGTH + 1)
    const res = validateBackup(longName)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain(String(MAX_DECK_NAME_LENGTH))

    const maxName = validBackup()
    maxName.decks[0].name = '名'.repeat(MAX_DECK_NAME_LENGTH)
    expect(validateBackup(maxName).ok).toBe(true)
  })

  it('decks / records 必须是数组，settings 必须是对象', () => {
    expect(validateBackup({ ...validBackup(), decks: {} }).ok).toBe(false)
    expect(validateBackup({ ...validBackup(), decks: undefined }).ok).toBe(false)
    expect(validateBackup({ ...validBackup(), records: 'x' }).ok).toBe(false)
    expect(validateBackup({ ...validBackup(), settings: [] }).ok).toBe(false)
    expect(validateBackup({ ...validBackup(), settings: null }).ok).toBe(false)
    expect(validateBackup({ ...validBackup(), settings: undefined }).ok).toBe(false)
  })

  it('记录数上限 2000：2000 条接受，2001 条拒绝', () => {
    const records = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `r-${i}`, createdAt: i, summary: { result: 'win', turns: 1, actions: 1 } }))

    const atLimit = validateBackup({ ...validBackup(), records: records(MAX_RECORDS) })
    expect(atLimit.ok).toBe(true)
    if (atLimit.ok) expect(atLimit.backup.records).toHaveLength(MAX_RECORDS)

    const overLimit = validateBackup({ ...validBackup(), records: records(MAX_RECORDS + 1) })
    expect(overLimit.ok).toBe(false)
    if (!overLimit.ok) expect(overLimit.error).toContain(String(MAX_RECORDS))
  })

  it('拒绝缺少 id / createdAt / summary 或非法 log 的记录', () => {
    const mutateRecord = (patch: Record<string, unknown>) => {
      const b = validBackup()
      b.records[0] = { ...b.records[0], ...patch } as unknown as PracticeRecord
      return validateBackup(b)
    }
    expect(mutateRecord({ id: '' }).ok).toBe(false)
    expect(mutateRecord({ id: 7 }).ok).toBe(false)
    expect(mutateRecord({ createdAt: 'yesterday' }).ok).toBe(false)
    expect(mutateRecord({ createdAt: Number.NaN }).ok).toBe(false)
    expect(mutateRecord({ summary: null }).ok).toBe(false)
    expect(mutateRecord({ summary: 'win' }).ok).toBe(false)
    expect(mutateRecord({ summary: [] }).ok).toBe(false)
    expect(mutateRecord({ log: 'line' }).ok).toBe(false)
    expect(mutateRecord({ log: ['ok', 3] }).ok).toBe(false)

    const noLog = validBackup()
    delete noLog.records[0].log
    expect(validateBackup(noLog).ok).toBe(true)
  })

  it('不因未知卡牌 ID（正整数）或额外字段而拒绝', () => {
    const b = validBackup()
    b.decks[0].main = [999999999]
    ;(b.decks[0] as unknown as Record<string, unknown>).extraField = 'ignored'
    const res = validateBackup(b)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.backup.decks[0].main).toEqual([999999999])
      expect('extraField' in res.backup.decks[0]).toBe(false)
    }
  })

  it('规范化 truthy 但非法的 summary 字段，不污染原型', () => {
    const b = validBackup() as unknown as Record<string, unknown>
    const settingsWithProto = JSON.parse('{"__proto__": {"polluted": true}, "safe": 1}') as Record<string, unknown>
    b.settings = settingsWithProto
    b.records = [{ id: 'r', createdAt: 1, summary: { result: 'bogus', turns: -5, actions: 'many', note: 9 } }]
    const res = validateBackup(b)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.backup.records[0].summary).toEqual({ result: 'aborted', turns: 0, actions: 0 })
    expect(res.backup.settings.safe).toBe(1)
    expect(Object.getPrototypeOf(res.backup.settings)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(res.backup.settings, '__proto__')).toBe(true)
  })
})

describe('backup：importBackupJson', () => {
  it('merge 模式：按 id 覆盖同 id 条目，保留其余现有数据', async () => {
    await deckRepo.save(makeDeck({ id: 'existing-deck', name: '保留' }))
    await deckRepo.save(makeDeck({ id: 'shared-deck', name: '旧名称' }))
    await recordRepo.save(makeRecord({ id: 'existing-rec', name: '保留记录' }))
    await recordRepo.save(makeRecord({ id: 'shared-rec', name: '旧记录' }))
    await settingsRepo.setSetting('keepKey', 'keep')
    await settingsRepo.setSetting('recentDecks', ['old'])

    const backup: BackupFile = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: '2025-01-01T00:00:00.000Z',
      decks: [
        makeDeck({ id: 'shared-deck', name: '新名称' }),
        makeDeck({ id: 'new-deck', name: '新增' }),
      ],
      records: [
        makeRecord({ id: 'shared-rec', name: '新记录', createdAt: 999 }),
        makeRecord({ id: 'new-rec', name: '新增记录', createdAt: 1000 }),
      ],
      settings: { recentDecks: ['shared-deck'], newKey: { x: 1 } },
    }

    const counts = await importBackupJson(JSON.stringify(backup), { mode: 'merge' })
    expect(counts).toEqual({ decks: 2, records: 2, settings: 2 })

    const decks = await deckRepo.list()
    expect(decks.map((d) => d.id).sort()).toEqual(['existing-deck', 'new-deck', 'shared-deck'])
    expect((await deckRepo.get('existing-deck'))?.name).toBe('保留')
    expect((await deckRepo.get('shared-deck'))?.name).toBe('新名称')
    expect((await deckRepo.get('new-deck'))?.main).toEqual(backup.decks[1].main)

    const records = await recordRepo.list()
    expect(records.map((r) => r.id).sort()).toEqual(['existing-rec', 'new-rec', 'shared-rec'])
    expect((await recordRepo.get('existing-rec'))?.name).toBe('保留记录')
    expect((await recordRepo.get('shared-rec'))?.createdAt).toBe(999)
    expect((await recordRepo.get('new-rec'))?.replay).toEqual(makeRecord().replay)

    expect(await settingsRepo.getAllSettings()).toEqual({
      keepKey: 'keep',
      recentDecks: ['shared-deck'],
      newKey: { x: 1 },
    })
  })

  it('replace 模式：清空 decks/records/settings 后写入，meta 保留', async () => {
    await deckRepo.save(makeDeck({ id: 'old-deck' }))
    await recordRepo.save(makeRecord({ id: 'old-rec' }))
    await settingsRepo.setSetting('oldKey', 'old')
    await metaRepo.setMeta(SETTING_KEYS.dataVersion, '2025.06')

    const backup = validBackup()
    const counts = await importBackupJson(JSON.stringify(backup), { mode: 'replace' })
    expect(counts).toEqual({ decks: 2, records: 1, settings: 2 })

    const decks = await deckRepo.list()
    expect(decks.map((d) => d.id)).toEqual(['deck-2', 'deck-1'])
    expect(await deckRepo.get('old-deck')).toBeUndefined()

    const records = await recordRepo.list()
    expect(records.map((r) => r.id)).toEqual(['rec-1'])
    expect(records[0]).toEqual(makeRecord())
    expect(await recordRepo.get('old-rec')).toBeUndefined()

    expect(await settingsRepo.getAllSettings()).toEqual(backup.settings)
    expect(await settingsRepo.getSetting('oldKey', 'gone')).toBe('gone')

    // meta 不属于用户数据，不被 replace 清除
    expect(await metaRepo.getMeta(SETTING_KEYS.dataVersion, '')).toBe('2025.06')
  })

  it('未指定 mode 时默认为 merge', async () => {
    await deckRepo.save(makeDeck({ id: 'keep-me' }))
    const backup = validBackup()
    const counts = await importBackupJson(JSON.stringify(backup))
    expect(counts.decks).toBe(2)
    expect((await deckRepo.list()).map((d) => d.id).sort()).toEqual(['deck-1', 'deck-2', 'keep-me'])
  })

  it('导出 → replace 导入 完整往返（卡组/记录/设置/重放数据）', async () => {
    await deckRepo.save(makeDeck({ id: 'rt-1', name: '往返一', main: [4, 3, 2, 1] }))
    await sleep(5)
    await deckRepo.save(makeDeck({ id: 'rt-2', name: '往返二' }))
    await recordRepo.save(makeRecord({ id: 'rt-rec-1', createdAt: 1000, replay: { deep: { array: [1, 'a', null, true] } } }))
    await recordRepo.save(makeRecord({
      id: 'rt-rec-2',
      createdAt: 2000,
      summary: { result: 'draw', turns: 10, actions: 30 },
      log: ['only log'],
    }))
    await settingsRepo.setSetting(SETTING_KEYS.settings, { language: 'en-US', volume: 0.8 })
    await settingsRepo.setSetting(SETTING_KEYS.recentDecks, ['rt-2', 'rt-1'])
    await settingsRepo.setSetting(SETTING_KEYS.lastPracticeConfig, { deckId: 'rt-1', seed: 'seed-1' })
    await metaRepo.setMeta(SETTING_KEYS.dataVersion, '2025.06')

    const original = await createBackup()
    const json = await exportBackupJson()

    // 破坏现有数据
    await deckRepo.clear()
    await recordRepo.clear()
    await settingsRepo.removeSetting(SETTING_KEYS.recentDecks)
    await idbPut('settings', { key: 'junk', value: true })
    expect(await deckRepo.list()).toEqual([])

    const counts = await importBackupJson(json, { mode: 'replace' })
    expect(counts).toEqual({ decks: 2, records: 2, settings: 3 })

    const restored = await createBackup()
    expect(restored.decks).toEqual(original.decks)
    expect(restored.records).toEqual(original.records)
    expect(restored.settings).toEqual(original.settings)
    expect(restored.app).toEqual(original.app)
    expect(restored.app).toEqual({ dataVersion: '2025.06' })
    expect((await recordRepo.get('rt-rec-1'))?.replay).toEqual({ deep: { array: [1, 'a', null, true] } })
    expect((await deckRepo.get('rt-1'))?.main).toEqual([4, 3, 2, 1])
  })

  it('拒绝非 JSON 文本', async () => {
    await expect(importBackupJson('{not valid json')).rejects.toThrow(/不是有效的 JSON/)
    await expect(importBackupJson('')).rejects.toThrow(/备份内容/)
    await expect(importBackupJson('   ')).rejects.toThrow(/备份内容/)
    await expect(importBackupJson(undefined as unknown as string)).rejects.toThrow(/JSON 文本/)
  })

  it('拒绝结构不合法的备份（不写入任何数据）', async () => {
    await deckRepo.save(makeDeck({ id: 'untouched' }))

    await expect(importBackupJson(JSON.stringify({ ...validBackup(), format: 'bad' }))).rejects.toThrow(/format/)
    await expect(importBackupJson(JSON.stringify({ ...validBackup(), version: 99 }))).rejects.toThrow(/版本/)

    const badDeck = validBackup()
    badDeck.decks[0].main = [1, 2.5]
    await expect(importBackupJson(JSON.stringify(badDeck), { mode: 'replace' })).rejects.toThrow(/卡牌 ID/)

    const tooManyDecksEntries = validBackup()
    tooManyDecksEntries.decks[0].side = Array.from({ length: MAX_DECK_ENTRIES + 1 }, () => 1)
    await expect(importBackupJson(JSON.stringify(tooManyDecksEntries))).rejects.toThrow(/条目过多/)

    const tooManyRecords = validBackup()
    tooManyRecords.records = Array.from({ length: MAX_RECORDS + 1 }, (_, i) => makeRecord({ id: `r-${i}` }))
    await expect(importBackupJson(JSON.stringify(tooManyRecords))).rejects.toThrow(/记录过多/)

    await expect(importBackupJson(JSON.stringify({ ...validBackup(), records: {} }))).rejects.toThrow(/records/)
    await expect(importBackupJson(JSON.stringify({ ...validBackup(), settings: [] }))).rejects.toThrow(/settings/)

    // 失败的导入不触碰现有数据
    expect((await deckRepo.list()).map((d) => d.id)).toEqual(['untouched'])
    expect(await settingsRepo.getAllSettings()).toEqual({})
  })

  it('超过 MAX_BACKUP_BYTES 的 JSON 文本先被字节长度检查拒绝', async () => {
    // ASCII：长度 = 字节数
    const asciiTooBig = 'x'.repeat(MAX_BACKUP_BYTES + 1)
    await expect(importBackupJson(asciiTooBig)).rejects.toThrow(/过大/)
    await expect(importBackupJson(asciiTooBig)).rejects.toThrow(new RegExp(String(MAX_BACKUP_BYTES / 1_000_000)))

    // 多字节字符：字符数不到上限但 UTF-8 字节数超过上限（每个汉字 3 字节）
    const multiByteChars = Math.floor(MAX_BACKUP_BYTES / 3) + 10
    const multiByteTooBig = '中'.repeat(multiByteChars)
    expect(multiByteTooBig.length).toBeLessThan(MAX_BACKUP_BYTES)
    await expect(importBackupJson(multiByteTooBig)).rejects.toThrow(/过大/)

    // 未超限的合法 JSON 仍可导入（边界：与上限相近但小于上限）
    const backup = validBackup()
    const padding = 'a'.repeat(Math.max(0, MAX_BACKUP_BYTES - 1024 - JSON.stringify(backup).length))
    backup.settings.padding = padding
    const json = JSON.stringify(backup)
    expect(json.length).toBeLessThanOrEqual(MAX_BACKUP_BYTES)
    await expect(importBackupJson(json)).resolves.toEqual({ decks: 2, records: 1, settings: 3 })
  })

  it('写入时配额不足抛出 kind=quota 的 StorageError，且 replace 的旧数据回滚保留', async () => {
    await deckRepo.save(makeDeck({ id: 'precious' }))
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('模拟配额不足', 'QuotaExceededError')
    })
    let caught: unknown
    try {
      await importBackupJson(JSON.stringify(validBackup()), { mode: 'replace' })
    } catch (e) {
      caught = e
    } finally {
      spy.mockRestore()
    }
    expect(caught).toBeInstanceOf(StorageError)
    expect((caught as StorageError).kind).toBe('quota')
    expect((caught as StorageError).message).toMatch(/存储空间不足/)

    // 事务整体回滚：原有卡组仍在
    expect((await deckRepo.list()).map((d) => d.id)).toEqual(['precious'])
  })
})

describe('quota 工具', () => {
  it('navigator.storage 不可用时返回 null / false', async () => {
    // Node 环境默认没有 navigator.storage
    expect(await estimateStorage()).toBeNull()
    expect(await requestPersistence()).toBe(false)
  })

  it('使用 navigator.storage.estimate / persist 的结果', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ usage: 500, quota: 2000 }),
        persist: async () => true,
      },
    })
    try {
      expect(await estimateStorage()).toEqual({ usage: 500, quota: 2000, percent: 25 })
      expect(await requestPersistence()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('quota 为 0 或字段缺失时不计算 percent，estimate 抛错时返回 null', async () => {
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 10 }) } })
    try {
      expect(await estimateStorage()).toEqual({ usage: 10 })
    } finally {
      vi.unstubAllGlobals()
    }

    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 10, quota: 0 }) } })
    try {
      expect(await estimateStorage()).toEqual({ usage: 10, quota: 0 })
    } finally {
      vi.unstubAllGlobals()
    }

    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => { throw new Error('denied') },
        persist: async () => { throw new Error('denied') },
      },
    })
    try {
      expect(await estimateStorage()).toBeNull()
      expect(await requestPersistence()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
