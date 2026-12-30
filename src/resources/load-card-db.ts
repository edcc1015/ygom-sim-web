// 浏览器端加载卡牌数据库与静态元数据（全部来自本站 /data 目录，不依赖任何外部 API）。
import { parseEngineCards } from '../cards/binary'
import { CardDatabase, type StringsData } from '../cards/card-db'
import { loadLflists } from '../decks/lflist'
import { setCardImageManifest } from '../cards/card-images'
import type { Lflist } from '../decks/types'

export interface DataVersionInfo {
  dataVersion: string
  builtAt: string
  engine: { name: string; version: string; core: string; coreCommit: string }
  sources: Record<string, unknown>
  counts: { cards: number; zhCards: number; scripts: number; lflists: number }
  sizes?: Record<string, number>
}

export interface LoadedData {
  db: CardDatabase
  lflists: Lflist[]
  version: DataVersionInfo
  /** 本地卡图清单包含的卡牌数量（0 表示无卡图，使用占位卡面） */
  imageCount: number
}

export type LoadProgress = { label: string; ratio: number }

export function dataUrl(file: string): string {
  return `${import.meta.env.BASE_URL}data/${file}`
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`加载失败：${url}（HTTP ${res.status}）`)
  return (await res.json()) as T
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`加载失败：${url}（HTTP ${res.status}）`)
  return await res.arrayBuffer()
}

export async function loadCardDatabase(onProgress?: (p: LoadProgress) => void): Promise<LoadedData> {
  const steps = 8
  let done = 0
  const tick = (label: string) => {
    done++
    onProgress?.({ label, ratio: Math.min(1, done / steps) })
  }
  onProgress?.({ label: '读取数据版本信息', ratio: 0.02 })
  const version = await fetchJson<DataVersionInfo>(dataUrl('version.json'))
  tick('加载卡牌数值数据库')
  const engineBuf = await fetchBuffer(dataUrl('cards.engine.bin'))
  const cards = parseEngineCards(engineBuf)
  tick('加载简体中文卡牌文本')
  const i18nZh = await fetchBuffer(dataUrl('cards.i18n.zh-CN.bin'))
  tick('加载英文卡牌文本')
  const i18nEn = await fetchBuffer(dataUrl('cards.i18n.en-US.bin'))
  tick('加载系统字符串')
  const [stringsZh, stringsEn, lflistsRaw] = await Promise.all([
    fetchJson<StringsData>(dataUrl('strings.zh-CN.json')),
    fetchJson<StringsData>(dataUrl('strings.en-US.json')),
    fetchJson<unknown>(dataUrl('lflists.json')),
  ])
  tick('加载禁限卡表')
  const lflists = loadLflists(lflistsRaw)
  tick('构建卡牌索引')
  const db = new CardDatabase({ cards, i18nZh, i18nEn, stringsZh, stringsEn })
  // 卡图清单（可选资源）：不存在或加载失败时静默回退为占位卡面
  let imageCount = 0
  try {
    const imgManifest = await fetchJson<{ codes?: number[] }>(dataUrl('card-images.json'))
    if (Array.isArray(imgManifest?.codes)) {
      setCardImageManifest(imgManifest.codes)
      imageCount = imgManifest.codes.length
    } else {
      setCardImageManifest(null)
    }
  } catch {
    setCardImageManifest(null)
  }
  tick('载入卡图清单')
  onProgress?.({ label: '卡牌数据就绪', ratio: 1 })
  return { db, lflists, version, imageCount }
}
