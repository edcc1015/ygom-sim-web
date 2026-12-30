// 离线数据预热与状态检查。生产环境中 Service Worker 以 cache-first 策略缓存 /data、/wasm 与页面外壳；
// 这里的 warmOfflineCache 依次请求全部关键资源，促使它们进入缓存。
const BASE = import.meta.env.BASE_URL

export const OFFLINE_DATA_FILES = [
  'data/version.json',
  'data/cards.engine.bin',
  'data/cards.i18n.zh-CN.bin',
  'data/cards.i18n.en-US.bin',
  'data/strings.zh-CN.json',
  'data/strings.en-US.json',
  'data/lflists.json',
  'data/scripts.pack.gz',
]

export const OFFLINE_SHELL_FILES = [
  'index.html',
  'manifest.webmanifest',
  'icons/icon.svg',
  'wasm/ocgcore.sync.wasm',
]

export function offlineAssetUrls(): string[] {
  return [...OFFLINE_SHELL_FILES, ...OFFLINE_DATA_FILES].map((f) => `${BASE}${f}`)
}

export interface WarmResult {
  cached: number
  total: number
  failed: string[]
}

export async function warmOfflineCache(onProgress?: (done: number, total: number, label: string) => void): Promise<WarmResult> {
  const urls = offlineAssetUrls()
  const failed: string[] = []
  let cached = 0
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]
    onProgress?.(i, urls.length, url)
    try {
      if (typeof caches !== 'undefined') {
        // 若已缓存且可用则跳过重新下载
        const names = await caches.keys()
        let hit = false
        for (const n of names) {
          const c = await caches.open(n)
          if (await c.match(url)) { hit = true; break }
        }
        if (hit) { cached++; continue }
      }
      const res = await fetch(url, { cache: 'default' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await res.arrayBuffer()
      cached++
    } catch (e) {
      failed.push(`${url}（${e instanceof Error ? e.message : String(e)}）`)
    }
    onProgress?.(i + 1, urls.length, url)
  }
  return { cached, total: urls.length, failed }
}

/** 检查各资源是否已存在于任意缓存中 */
export async function checkOfflineStatus(): Promise<{ url: string; cached: boolean; size: number }[]> {
  const urls = offlineAssetUrls()
  const out: { url: string; cached: boolean; size: number }[] = []
  if (typeof caches === 'undefined') return urls.map((url) => ({ url, cached: false, size: 0 }))
  const names = await caches.keys()
  const opened = await Promise.all(names.map((n) => caches.open(n)))
  for (const url of urls) {
    let cached = false
    let size = 0
    for (const c of opened) {
      const m = await c.match(url)
      if (m) {
        cached = true
        try {
          const len = m.headers.get('content-length')
          if (len) size = Number(len)
          else size = (await m.clone().arrayBuffer()).byteLength
        } catch { /* 忽略大小统计失败 */ }
        break
      }
    }
    out.push({ url, cached, size })
  }
  return out
}

export async function clearOfflineCaches(): Promise<number> {
  if (typeof caches === 'undefined') return 0
  const names = await caches.keys()
  let n = 0
  for (const name of names) {
    if (name.startsWith('cts-')) {
      if (await caches.delete(name)) n++
    }
  }
  return n
}
