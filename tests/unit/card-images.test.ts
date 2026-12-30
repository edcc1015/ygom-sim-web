// 卡图适配层单元测试：清单加载、自身卡图、alias 回退、缺失回退、离线请求策略。
import { afterEach, describe, expect, it } from 'vitest'
import {
  cardImageCount, hasCardImageManifest, hasOwnCardImage, markCardImageLoaded,
  resolveCardImageUrl, setCardImageManifest, shouldRequestCardImage,
} from '../../src/cards/card-images'
import { getNodeEnv } from '../helpers/node-env'

const BEWD = 89631139 // 青眼白龙（本体）
const BEWD_ALT = 89631133 // 青眼白龙异画（alias → 89631139）
const GIANT = 13039848 // 岩石巨兵

afterEach(() => {
  setCardImageManifest(null)
})

describe('card-images 卡图解析', () => {
  it('未设置清单时不解析任何卡图', async () => {
    const env = await getNodeEnv()
    expect(hasCardImageManifest()).toBe(false)
    expect(cardImageCount()).toBe(0)
    expect(resolveCardImageUrl(env.db, BEWD)).toBeNull()
  })

  it('自身 ID 存在卡图时直接返回 /cards/<code>.webp', async () => {
    const env = await getNodeEnv()
    setCardImageManifest([BEWD, GIANT])
    expect(hasCardImageManifest()).toBe(true)
    expect(cardImageCount()).toBe(2)
    expect(hasOwnCardImage(BEWD)).toBe(true)
    expect(resolveCardImageUrl(env.db, BEWD)).toBe('/cards/89631139.webp')
    expect(resolveCardImageUrl(env.db, GIANT)).toBe('/cards/13039848.webp')
  })

  it('异画/别名卡缺少自身卡图时沿 alias 链回退到本体卡图', async () => {
    const env = await getNodeEnv()
    const alt = env.db.get(BEWD_ALT)
    expect(alt?.alias).toBe(BEWD)
    setCardImageManifest([BEWD])
    expect(hasOwnCardImage(BEWD_ALT)).toBe(false)
    expect(resolveCardImageUrl(env.db, BEWD_ALT)).toBe('/cards/89631139.webp')
  })

  it('不在清单且无可用 alias 的卡牌返回 null（使用占位卡面）', async () => {
    const env = await getNodeEnv()
    setCardImageManifest([GIANT])
    expect(resolveCardImageUrl(env.db, BEWD)).toBeNull()
    expect(resolveCardImageUrl(env.db, 10000110)).toBeNull() // 数据库中的纯 TOKEN 占位条目
    expect(resolveCardImageUrl(env.db, 0)).toBeNull()
  })

  it('空清单等价于无卡图清单', () => {
    setCardImageManifest([])
    expect(hasCardImageManifest()).toBe(false)
  })

  it('离线时仅对本次会话已加载过的卡图继续发起请求', () => {
    const url = '/cards/89631139.webp'
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine')
    const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v })
    try {
      setOnline(true)
      expect(shouldRequestCardImage(url)).toBe(true)
      setOnline(false)
      expect(shouldRequestCardImage(url)).toBe(false)
      markCardImageLoaded(url)
      expect(shouldRequestCardImage(url)).toBe(true)
      expect(shouldRequestCardImage('/cards/13039848.webp')).toBe(false)
    } finally {
      if (original) Object.defineProperty(Navigator.prototype, 'onLine', original)
      else delete (navigator as unknown as Record<string, unknown>).onLine
    }
  })
})
