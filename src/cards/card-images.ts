// 卡图资源适配层：读取 public/data/card-images.json 清单，按卡牌 ID 解析本地卡图（public/cards/<id>.webp）。
// 清单不存在时不加载任何卡图，界面自动回退到通用占位卡面。
import type { CardDatabase } from './card-db'

let manifestCodes: Set<number> | null = null
/** 本次会话中已成功加载过的卡图 URL（离线时仅对这些卡图继续发起请求，避免离线状态下的失败请求） */
const loadedImageUrls = new Set<string>()

export function setCardImageManifest(codes: number[] | null): void {
  manifestCodes = codes && codes.length ? new Set(codes) : null
}

export function hasCardImageManifest(): boolean {
  return manifestCodes !== null
}

export function hasOwnCardImage(code: number): boolean {
  return Boolean(manifestCodes?.has(code))
}

export function markCardImageLoaded(url: string): void {
  loadedImageUrls.add(url)
}

/** 当前网络状态下是否应当请求该卡图：离线时仅请求本次会话已加载（因而很可能已在缓存中）的卡图，其余直接使用占位卡面 */
export function shouldRequestCardImage(url: string): boolean {
  if (typeof navigator === 'undefined') return true
  if (navigator.onLine !== false) return true
  return loadedImageUrls.has(url)
}

/** 已下载卡图的卡牌数量（不含 alias 回退） */
export function cardImageCount(): number {
  return manifestCodes?.size ?? 0
}

/**
 * 解析卡牌卡图 URL：
 *   1. 自身 ID 存在卡图 → /cards/<code>.webp
 *   2. 否则沿引擎 alias（异画/别名）链回溯（最多 6 层）到有卡图的本体卡
 *   3. 都没有 → null（使用占位卡面）
 */
export function resolveCardImageUrl(db: CardDatabase, code: number): string | null {
  if (!manifestCodes || !code) return null
  let cur = code
  for (let depth = 0; depth < 6 && cur; depth++) {
    if (manifestCodes.has(cur)) return `${import.meta.env.BASE_URL}cards/${cur}.webp`
    const card = db.get(cur)
    const next = card?.alias ?? 0
    if (!next || next === cur || !db.has(next)) break
    cur = next
  }
  return null
}
