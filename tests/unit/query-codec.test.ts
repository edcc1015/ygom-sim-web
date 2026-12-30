// 查询缓冲区解码器单元测试：样本字节取自 ocgcore-wasm@0.1.7 实际 WASM 二进制的查询输出（见 docs/PROTOCOL.md）。
import { describe, expect, it } from 'vitest'
import { decodeCardQuery, decodeQueryLocation, QUERY_FLAG } from '../../src/duel/protocol/query-codec'

function hex(s: string): Uint8Array {
  const clean = s.replace(/\s+/g, '')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

// 手牌中的「青眼白龙」（89631139），查询标志为 FULL（含 TYPE/REASON_CARD/EQUIP_CARD/LINK 等全部属性）
const HAND_CARD_HEX = `
0800 01000000 a3a95705 0800 02000000 0a000000 0800 04000000 a3a95705 0800 08000000 11000000
0800 10000000 08000000 0800 20000000 00000000 0800 40000000 10000000 0c00 80000000 0020000000000000
0800 00010000 b80b0000 0800 00020000 c4090000 0800 00040000 b80b0000 0800 00080000 c4090000
0800 00100000 00000000 0800 00200000 00000000 0e00 00400000 00000000000000000000
0800 00800000 00000000 0800 00000100 00000000 0800 00000200 00000000
0500 00000400 00 0800 00000800 00040000 0500 00001000 00
0800 00002000 00000000 0800 00004000 00000000 0c00 00008000 0000000000000000
0500 00000001 00 0400 00000080
`

// 怪兽区域（MZONE）缓冲区：0..4 号主要怪兽区为空槽，5 号额外怪兽区为超量怪兽 No.39 希望皇霍普（2 个素材），6 号为空
const MZONE_XYZ_HEX = `2901000000000000000000000000080001000000b5f0010508000200000001000000080004000000b5f00105080008000000210080000800100000000000000008002000000004000000080040000000100000000c00800000000100000000000000080000010000c4090000080000020000d0070000080000040000c4090000080000080000d007000008000010000000080000080000000002000000000e0000200000000000000000000000000e0000400000000000000000000000000800008000000000000010000000010002000000956e8101ce9891020800000002000000000005000000040000080000000800080400400500000010000108000000200000000000080000004000000000000c00000080000000000000000000050000000001000400000000800000`

describe('query-codec（OCGCore 查询缓冲区解码）', () => {
  it('解码单张卡的完整属性（含 TYPE，修复 ocgcore-wasm 0.1.7 缺少 TYPE 分支的缺陷）', () => {
    const q = decodeCardQuery(hex(HAND_CARD_HEX))
    expect(q).not.toBeNull()
    expect(q!.code).toBe(89631139)
    expect(q!.position).toBe(0x0a)
    expect(q!.alias).toBe(89631139)
    expect(q!.type).toBe(0x11) // MONSTER | NORMAL
    expect(q!.level).toBe(8)
    expect(q!.rank).toBe(0)
    expect(q!.attribute).toBe(0x10) // LIGHT
    expect(q!.race).toBe(0x2000) // DRAGON
    expect(q!.attack).toBe(3000)
    expect(q!.defense).toBe(2500)
    expect(q!.baseAttack).toBe(3000)
    expect(q!.baseDefense).toBe(2500)
    expect(q!.reason).toBe(0)
    expect(q!.leftScale).toBe(0)
    expect(q!.rightScale).toBe(0)
    expect(q!.reasonCard).toBeUndefined()
    expect(q!.equipCard).toBeUndefined()
    expect(q!.targetCards).toEqual([])
    expect(q!.overlayCards).toEqual([])
    expect(q!.counters).toEqual({})
    expect(q!.owner).toBe(0)
    expect(q!.status).toBe(0x400)
    expect(q!.isPublic).toBe(false)
    expect(q!.link).toEqual({ rating: 0, marker: 0 })
    expect(q!.isHidden).toBe(false)
    expect(q!.unknownFlags ?? []).toEqual([])
  })

  it('解码区域缓冲区：空槽（u16 0）与超量素材列表', () => {
    const cards = decodeQueryLocation(hex(MZONE_XYZ_HEX))
    expect(cards).toHaveLength(7)
    for (let i = 0; i < 5; i++) expect(cards[i]).toBeNull()
    const xyz = cards[5]! // 额外怪兽区（MZONE seq 5）
    expect(cards[6]).toBeNull()
    expect(xyz.code).toBe(84013237)
    expect(xyz.type).toBe(0x800021) // XYZ | EFFECT | MONSTER
    expect(xyz.rank).toBe(4)
    expect(xyz.level).toBe(0)
    expect(xyz.attribute).toBe(0x10)
    expect(xyz.race).toBe(0x1)
    expect(xyz.attack).toBe(2500)
    expect(xyz.defense).toBe(2000)
    expect(xyz.overlayCards).toEqual([25259669, 43096270]) // 哥布林德伯格 + 紫翠玉龙
    expect(xyz.status).toBe(0x40000408)
    expect(xyz.isPublic).toBe(true)
  })

  it('未知属性按声明的 size 跳过，不影响后续属性解码', () => {
    // 构造：CODE(0x1) → 未知标志 0x6000000（4 字节负载）→ ATTACK(0x100) → END
    const buf = hex('0800 01000000 39313238 0800 00000006 deadbeef 0800 00010000 b80b0000 0400 00000080')
    const q = decodeCardQuery(buf)
    expect(q!.code).toBe(0x38323139)
    expect(q!.attack).toBe(3000)
    expect(q!.unknownFlags).toEqual([0x6000000])
  })

  it('空缓冲区与截断缓冲区不会抛出异常', () => {
    expect(decodeQueryLocation(new Uint8Array(0))).toEqual([])
    const q = decodeCardQuery(new Uint8Array([0x08, 0x00, 0x01]))
    expect(q).toEqual({})
  })

  it('ALL_QUERY_FLAGS 包含 TYPE 与 OVERLAY_CARD 等关键标志', () => {
    expect(QUERY_FLAG.TYPE).toBe(0x8)
    expect(QUERY_FLAG.OVERLAY_CARD).toBe(0x10000)
    expect(QUERY_FLAG.COUNTERS).toBe(0x20000)
  })
})
