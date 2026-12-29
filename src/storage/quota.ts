// 浏览器存储配额估算与持久化申请（对不支持 Storage API 的环境做保护，返回 null / false）。

export interface StorageEstimateInfo {
  /** 已使用字节数 */
  usage?: number
  /** 配额字节数 */
  quota?: number
  /** 已使用百分比（0–100） */
  percent?: number
}

/** 估算当前源的存储用量；环境不支持或调用失败时返回 null */
export async function estimateStorage(): Promise<StorageEstimateInfo | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.estimate !== 'function') {
      return null
    }
    const est = await navigator.storage.estimate()
    const out: StorageEstimateInfo = {}
    if (typeof est.usage === 'number' && Number.isFinite(est.usage)) out.usage = est.usage
    if (typeof est.quota === 'number' && Number.isFinite(est.quota)) out.quota = est.quota
    if (out.usage !== undefined && out.quota !== undefined && out.quota > 0) {
      const pct = (out.usage / out.quota) * 100
      out.percent = Math.max(0, Math.min(100, pct))
    }
    return out
  } catch {
    return null
  }
}

/** 申请持久化存储（避免浏览器在空间紧张时自动清除数据）；环境不支持或失败时返回 false */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.persist !== 'function') {
      return false
    }
    return await navigator.storage.persist()
  } catch {
    return false
  }
}
