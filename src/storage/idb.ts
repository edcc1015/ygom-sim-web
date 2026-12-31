// 极简 Promise 化 IndexedDB 封装（无第三方依赖）。
// 数据库 card-training-sim：decks / records / settings / meta 四个对象存储。
// 所有读写错误统一转换为带中文用户提示的 StorageError（配额不足 → kind 'quota'）。

export const DB_NAME = 'card-training-sim'
export const DB_VERSION = 2

export type StoreName = 'decks' | 'records' | 'settings' | 'meta' | 'recordings'

export const STORE_NAMES: readonly StoreName[] = ['decks', 'records', 'settings', 'meta', 'recordings']

const STORE_KEY_PATHS: Record<StoreName, string> = {
  decks: 'id',
  records: 'id',
  settings: 'key',
  meta: 'key',
  recordings: 'id',
}

export type StorageErrorKind = 'quota' | 'unavailable' | 'unknown'

const DEFAULT_MESSAGES: Record<StorageErrorKind, string> = {
  quota: '存储空间不足，保存失败。请清理浏览器存储空间或先导出备份后重试。',
  unavailable: '当前环境不支持 IndexedDB',
  unknown: '本地存储操作失败，请重试。',
}

/** 存储层错误：kind 供调用方分支处理，message 为可直接展示的中文提示 */
export class StorageError extends Error {
  kind: StorageErrorKind

  constructor(kind: StorageErrorKind, message?: string, cause?: unknown) {
    super(message ?? DEFAULT_MESSAGES[kind], cause === undefined ? undefined : { cause })
    this.name = 'StorageError'
    this.kind = kind
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/** 判断错误是否为存储配额不足（QuotaExceededError；code 22 / 旧版 Firefox 1014） */
export function isQuotaError(e: unknown): boolean {
  return isQuotaErrorInner(e, 0)
}

function isQuotaErrorInner(e: unknown, depth: number): boolean {
  if (e === null || e === undefined || depth > 3) return false
  if (typeof e === 'string') return e === 'QuotaExceededError'
  if (typeof e !== 'object') return false
  const obj = e as { name?: unknown; code?: unknown; cause?: unknown }
  if (obj.name === 'QuotaExceededError' || obj.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true
  if (obj.code === 22 || obj.code === 1014) return true
  return isQuotaErrorInner(obj.cause, depth + 1)
}

/** 将任意错误规范化为 StorageError（配额不足 / 不可用 / 未知） */
export function toStorageError(e: unknown, context?: string): StorageError {
  if (e instanceof StorageError) return e
  if (isQuotaError(e)) return new StorageError('quota', undefined, e)
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  const prefix = context ?? '本地存储操作失败'
  return new StorageError('unknown', raw ? `${prefix}：${raw}` : prefix, e)
}

function assertStore(store: StoreName): void {
  if (!(STORE_NAMES as readonly string[]).includes(store)) {
    throw new StorageError('unknown', `未知的数据表：${String(store)}`)
  }
}

let dbPromise: Promise<IDBDatabase> | null = null

/**
 * 打开（并缓存）应用数据库连接。
 * 首次打开时在 onupgradeneeded 中创建全部对象存储；失败时清除缓存以便下次重试。
 */
export function openAppDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  if (typeof indexedDB === 'undefined' || indexedDB === null) {
    return Promise.reject(new StorageError('unavailable', '当前环境不支持 IndexedDB'))
  }
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (e) {
      reject(toStorageError(e, '打开本地数据库失败'))
      return
    }
    let settled = false
    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      reject(toStorageError(err, `打开本地数据库失败（${DB_NAME}）`))
    }
    request.onupgradeneeded = () => {
      const db = request.result
      for (const name of STORE_NAMES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: STORE_KEY_PATHS[name] })
        }
      }
    }
    request.onblocked = () => {
      // 其他标签页仍占用旧版本连接：不无限等待，直接给出明确错误
      fail(new StorageError('unknown', `本地数据库被其他页面占用，无法升级（${DB_NAME}）。请关闭其他标签页后重试。`))
    }
    request.onerror = () => {
      fail(request.error ?? new Error('未知错误'))
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        // 曾因 blocked 拒绝，但之后又成功打开：立即关闭，避免泄漏连接
        try { db.close() } catch { /* 忽略 */ }
        return
      }
      settled = true
      db.onversionchange = () => {
        try { db.close() } catch { /* 忽略 */ }
        dbPromise = null
      }
      resolve(db)
    }
  })
  dbPromise = p
  // 打开失败不缓存，允许后续重试
  p.catch(() => {
    if (dbPromise === p) dbPromise = null
  })
  return p
}

/** 读取单条记录；不存在时返回 undefined */
export async function idbGet<T = unknown>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  assertStore(store)
  const db = await openAppDb()
  return new Promise<T | undefined>((resolve, reject) => {
    let tx: IDBTransaction
    let req: IDBRequest<T | undefined>
    try {
      tx = db.transaction(store, 'readonly')
      req = tx.objectStore(store).get(key) as IDBRequest<T | undefined>
    } catch (e) {
      reject(toStorageError(e, `读取 ${store} 失败`))
      return
    }
    req.onsuccess = () => resolve(req.result)
    const onError = () => reject(toStorageError(req.error ?? tx.error, `读取 ${store} 失败`))
    req.onerror = onError
    tx.onerror = onError
    tx.onabort = onError
  })
}

/** 读取某个存储中的全部记录（按主键升序，业务层自行排序） */
export async function idbGetAll<T = unknown>(store: StoreName): Promise<T[]> {
  assertStore(store)
  const db = await openAppDb()
  return new Promise<T[]>((resolve, reject) => {
    let tx: IDBTransaction
    let req: IDBRequest<T[]>
    try {
      tx = db.transaction(store, 'readonly')
      req = tx.objectStore(store).getAll() as IDBRequest<T[]>
    } catch (e) {
      reject(toStorageError(e, `读取 ${store} 失败`))
      return
    }
    req.onsuccess = () => resolve(req.result)
    const onError = () => reject(toStorageError(req.error ?? tx.error, `读取 ${store} 失败`))
    req.onerror = onError
    tx.onerror = onError
    tx.onabort = onError
  })
}

/** 在 readwrite 事务中执行写入类操作，事务提交（oncomplete）后才 resolve */
async function runWrite(
  store: StoreName,
  context: string,
  action: (os: IDBObjectStore) => IDBRequest | undefined,
): Promise<void> {
  assertStore(store)
  const db = await openAppDb()
  await new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction | null = null
    let request: IDBRequest | undefined
    let requestError: unknown
    let done = false
    const fail = (err: unknown) => {
      if (done) return
      done = true
      reject(toStorageError(requestError ?? err, context))
    }
    try {
      tx = db.transaction(store, 'readwrite')
      request = action(tx.objectStore(store))
      if (request) {
        request.onerror = () => { requestError = request?.error }
      }
    } catch (e) {
      // 同步异常（例如 DataCloneError、连接已关闭）：中止事务并转换错误
      try { tx?.abort() } catch { /* 忽略 */ }
      fail(e)
      return
    }
    const t = tx
    t.oncomplete = () => {
      if (done) return
      done = true
      resolve()
    }
    t.onerror = () => fail(t.error)
    t.onabort = () => fail(t.error)
  })
}

/** 写入（新增或按主键覆盖）一条记录 */
export async function idbPut(store: StoreName, value: unknown): Promise<void> {
  await runWrite(store, `写入 ${store} 失败`, (os) => os.put(value))
}

/** 按主键删除一条记录 */
export async function idbDelete(store: StoreName, key: IDBValidKey): Promise<void> {
  await runWrite(store, `删除 ${store} 数据失败`, (os) => os.delete(key))
}

/** 清空整个存储 */
export async function idbClear(store: StoreName): Promise<void> {
  await runWrite(store, `清空 ${store} 失败`, (os) => os.clear())
}
