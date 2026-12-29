// 随机种子扩展与确定性洗牌工具。
// 引擎种子为 xoshiro256** 的 4×u64（不可全 0）。用户输入任意字符串（数字或文本）经 cyrb128 扩展。

export type DuelSeed = [bigint, bigint, bigint, bigint]

/** cyrb128 字符串哈希 → 4 个 32 位无符号整数 */
export function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0]
}

/** 将用户种子输入扩展为引擎所需的 4×u64（保证非全 0） */
export function seedFromString(input: string): DuelSeed {
  const [a, b, c, d] = cyrb128(`cts-seed:${input}`)
  const seed: DuelSeed = [
    (BigInt(a) << 32n) | BigInt(b),
    (BigInt(c) << 32n) | BigInt(d),
    (BigInt(d) << 32n) | BigInt(a),
    (BigInt(b) << 32n) | BigInt(c),
  ]
  if (seed.every((v) => v === 0n)) return [0x9e3779b97f4a7c15n, 0xbf58476d1ce4e5b9n, 0x94d049bb133111ebn, 0x2545f4914f6cdd1dn]
  return seed
}

export function seedToHex(seed: DuelSeed): string[] {
  return seed.map((v) => '0x' + BigInt.asUintN(64, v).toString(16).padStart(16, '0'))
}

export function seedFromHex(arr: string[]): DuelSeed {
  return [BigInt(arr[0]), BigInt(arr[1]), BigInt(arr[2]), BigInt(arr[3])] as DuelSeed
}

/** 由种子派生的确定性伪随机数生成器（mulberry32），用于我方生成的随机种子/模拟对手等 */
export function createRng(seedText: string): () => number {
  let a = cyrb128(`cts-rng:${seedText}`)[0] | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Fisher–Yates 洗牌（返回新数组，不修改入参） */
export function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const arr = items.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/** 生成用户可见的随机种子字符串（12 位数字，避免与常用数字混淆） */
export function randomSeedString(): string {
  const v = Math.floor(Math.random() * 1e12)
  return String(v).padStart(12, '0')
}
