// 内置示例卡组（首次使用即可直接进入展开练习）。
import type { Deck } from './types'
import { createDeck } from './deck-utils'

export interface PresetDeck {
  key: string
  name: string
  description: string
  main: number[]
  extra: number[]
}

const rep = (code: number, n: number): number[] => Array.from({ length: n }, () => code)

export const PRESET_DECKS: PresetDeck[] = [
  {
    key: 'starter-fusion-synchro-xyz-link',
    name: '示例卡组 · 融合/同调/超量/连接',
    description: '通常怪兽与经典魔法陷阱为主，附带融合、同调、超量、连接怪兽，适合熟悉召唤与素材选择。',
    main: [
      ...rep(13039848, 3), // 岩石巨兵
      ...rep(43096270, 3), // 紫翠玉龙
      ...rep(69140098, 3), // 双生精灵
      ...rep(89631139, 2), // 青眼白龙
      ...rep(6368038, 2), // 暗黑骑士 盖亚
      ...rep(46986414, 2), // 黑魔术师
      ...rep(63977008, 3), // 废品同调士（调整）
      ...rep(21844576, 3), // 元素英雄 羽翼侠
      ...rep(34460851, 2), // 火焰操纵者
      ...rep(44287299, 2), // 传说的剑豪 正树
      ...rep(24094653, 3), // 融合
      ...rep(5318639, 2), // 旋风
      ...rep(4206964, 2), // 落穴
      ...rep(97077563, 2), // 活死人的呼声
      ...rep(32807846, 1), // 增援（OCG 限制卡）
      ...rep(53129443, 2), // 黑洞
      ...rep(83764719, 1), // 死者苏生（OCG 限制卡）
      ...rep(15025844, 2), // 圣精灵
    ],
    extra: [
      45231177, // 炎之剑士
      60800381, // 废品战士
      84013237, // No.39 希望皇 霍普
      98978921, // 连接蜘蛛
      1861629, // 解码语者
      35809262, // 元素英雄 火焰翼侠
    ],
  },
  {
    key: 'starter-pendulum',
    name: '示例卡组 · 灵摆',
    description: '包含刻度 1 与 7/8 的灵摆怪兽，可同时进行灵摆召唤与连接召唤练习。',
    main: [
      ...rep(15146890, 3), // 龙脉之魔术师（刻度 1）
      ...rep(7868571, 3), // 炼装勇士·银鸟（刻度 1）
      ...rep(17390179, 3), // 闪光之骑士（刻度 7）
      ...rep(14105623, 2), // 异色眼霸弧灵摆龙（刻度 8）
      ...rep(16178681, 2), // 异色眼灵摆龙
      ...rep(13039848, 3), // 岩石巨兵
      ...rep(43096270, 3), // 紫翠玉龙
      ...rep(69140098, 3), // 双生精灵
      ...rep(5318639, 3), // 旋风
      ...rep(4206964, 3), // 落穴
      ...rep(97077563, 3), // 活死人的呼声
      ...rep(32807846, 1), // 增援（OCG 限制卡）
      ...rep(21844576, 3), // 元素英雄 羽翼侠
      ...rep(83764719, 1), // 死者苏生（OCG 限制卡）
      ...rep(15025844, 2), // 圣精灵
      ...rep(69247929, 2), // 基因狼人
    ],
    extra: [
      84013237, // No.39 希望皇 霍普
      98978921, // 连接蜘蛛
      1861629, // 解码语者
    ],
  },
  {
    key: 'test-handtraps',
    name: '手坑干扰用 · 对方卡组',
    description: '包含多种手坑（灰流丽、效果遮蒙者、D.D.乌鸦）与基础怪兽，用于手坑应对练习中作为对方卡组。',
    main: [
      ...rep(14558127, 2), // 灰流丽（OCG 准限制卡）
      ...rep(97268402, 3), // 效果遮蒙者
      ...rep(24508238, 3), // D.D.乌鸦
      ...rep(15025844, 3), // 圣精灵
      ...rep(13039848, 3), // 岩石巨兵
      ...rep(43096270, 3), // 紫翠玉龙
      ...rep(69140098, 3), // 双生精灵
      ...rep(69247929, 3), // 基因狼人
      ...rep(5318639, 3), // 旋风
      ...rep(4206964, 3), // 落穴
      ...rep(97077563, 3), // 活死人的呼声
      ...rep(83764719, 1), // 死者苏生（OCG 限制卡）
      ...rep(32807846, 1), // 增援（OCG 限制卡）
      ...rep(53129443, 2), // 黑洞
      ...rep(24094653, 1), // 融合
      ...rep(21844576, 3), // 元素英雄 翼侠
    ],
    extra: [84013237, 98978921],
  },
]

export function presetToDeck(preset: PresetDeck): Deck {
  return createDeck({ name: preset.name, main: [...preset.main], extra: [...preset.extra], side: [], coverCode: preset.main[0] ?? 0 })
}

/** 在卡牌数据库可用性未知时过滤掉不存在的卡牌 ID（保证示例卡组始终可导入） */
export function sanitizePreset(preset: PresetDeck, hasCard: (code: number) => boolean): { main: number[]; extra: number[] } {
  return { main: preset.main.filter(hasCard), extra: preset.extra.filter(hasCard) }
}
