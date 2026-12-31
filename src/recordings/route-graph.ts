// 展开路线节点 → 有向树/图（纯逻辑，可在 Node 单元测试中直接运行）。
// 先规范化录制节点：把相邻的「作为素材」节点合并到随后的召唤节点、合并重复的同一次召唤、跳过规则送墓；
// 再以卡牌为节点，把「发动效果 → 抽卡/检索/送墓/除外/回手」「素材 → 融合/同调/超量/连接/仪式召唤」
// 等操作整理为带颜色分类与短标签的边；送墓/代价/除外等不再单独画大卡，而是在导致它的效果卡上做小卡批注。
import type { RouteCard, RouteNode, RouteNodeKind, RouteRecording } from './types'

export type EdgeTone = 'search' | 'effect' | 'summon' | 'battle' | 'misc'

export interface GraphEdge {
  from: string
  to: string
  label: string
  tone: EdgeTone
}

export interface GraphMove {
  card: RouteCard
  /** 送墓 / 丢弃 / 解放 / 除外 */
  label: string
  /** 原因小字：代价 / 效果 / 规则 / '' */
  why: string
  kind: RouteNodeKind
}

export interface GraphNode {
  id: string
  type: 'card' | 'pill'
  kind: RouteNodeKind
  /** 节点动作标题（如 发动魔法 / 通常召唤 / 同调召唤 / 检索 / 回卡组） */
  title: string
  /** 卡牌节点显示的卡牌（pill 节点为空） */
  card?: RouteCard
  /** pill 节点主文字 */
  pill?: string
  /** pill / 卡牌节点附注小字 */
  note?: string
  /** 根节点上方的小字标签（如「通常召唤」「发动魔法」） */
  rootLabel?: string
  /** 根节点标签与边的颜色分类 */
  tone: EdgeTone
  turn?: string
  player?: number
  /** 操作步数（从 1 开始，供路线图标注序号；同一抽卡/检索动作的多张卡共用步数） */
  step: number
  /** 小卡批注：由这张卡导致送去墓地/除外/丢弃等的卡牌（不再重复画大卡） */
  moves: GraphMove[]
}

export interface RouteGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  roots: string[]
  byId: Map<string, GraphNode>
  /** 有效操作步数（= 最大 step） */
  stepCount: number
}

const SUMMON_LABEL: Partial<Record<RouteNodeKind, string>> = {
  summon: '通常召唤',
  special: '特殊召唤',
  fusion: '融合召唤',
  synchro: '同调召唤',
  xyz: '超量召唤',
  link: '连接召唤',
  ritual: '仪式召唤',
  pendulum: '灵摆召唤',
}

const SUMMON_KINDS = new Set<RouteNodeKind>(['summon', 'special', 'fusion', 'synchro', 'xyz', 'link', 'ritual', 'pendulum'])
const ANNOTATE_KINDS = new Set<RouteNodeKind>(['toGrave', 'discard', 'release', 'banish'])

function dedupeCards(cards: RouteCard[]): RouteCard[] {
  const seen = new Set<number>()
  const out: RouteCard[] = []
  for (const c of cards) {
    if (c.code && seen.has(c.code)) continue
    if (c.code) seen.add(c.code)
    out.push(c)
  }
  return out
}

function sameCodes(a: RouteCard[], b: RouteCard[]): boolean {
  const x = a.map((c) => c.code).sort((p, q) => p - q).join(',')
  const y = b.map((c) => c.code).sort((p, q) => p - q).join(',')
  return x === y
}

function isMaterialLike(n: RouteNode): boolean {
  if (n.kind !== 'toGrave' && n.kind !== 'release') return false
  if (n.title !== '作为素材' && n.title !== '解放') return false
  return (n.cards?.length ?? 0) > 0
}

function nextMeaningfulIsSummon(nodes: RouteNode[], i: number): boolean {
  for (let j = i + 1; j < nodes.length; j++) {
    const m = nodes[j]
    if (m.text.includes('（规则）')) continue
    if (isMaterialLike(m)) continue
    return SUMMON_KINDS.has(m.kind)
  }
  return false
}

/**
 * 规范化录制节点（兼容旧录制/导入文件）：
 * - 跳过规则送墓（发动后的魔法陷阱按规则进墓，不入展开树）
 * - 作为素材/解放节点暂存，附加到随后的召唤节点（material）
 * - 合并连续重复的同一次召唤（引擎偶尔重复派发 summoning 事件）
 */
export function normalizeRouteNodes(nodes: RouteNode[]): RouteNode[] {
  const out: RouteNode[] = []
  let pending: RouteCard[] = []
  let lastSummon: { code: number; mats: RouteCard[]; lastEmitted: boolean } | null = null
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.text.includes('（规则）')) continue
    if (isMaterialLike(n) && nextMeaningfulIsSummon(nodes, i)) {
      pending.push(...n.cards)
      continue
    }
    if (SUMMON_KINDS.has(n.kind)) {
      const mats = dedupeCards(pending)
      pending = []
      const code = n.cards?.[0]?.code ?? 0
      if (lastSummon && lastSummon.lastEmitted && lastSummon.code === code &&
          (mats.length === 0 || sameCodes(mats, lastSummon.mats))) {
        // 同一次召唤的重复节点：跳过（保留 lastSummon 以便处理紧随其后的重复素材）
        continue
      }
      const node: RouteNode = mats.length ? { ...n, materials: mats } : { ...n }
      out.push(node)
      lastSummon = { code, mats: mats.slice(), lastEmitted: true }
      continue
    }
    out.push(n)
    if (lastSummon) lastSummon.lastEmitted = false
  }
  if (pending.length) {
    const mats = dedupeCards(pending)
    out.push({
      id: 'pending-mats', kind: 'toGrave', title: '作为素材',
      text: `${mats.map((c) => `「${c.name}」`).join('、')} 送去墓地`,
      player: 0, cards: mats, dest: '墓地',
    })
  }
  return out
}

/** 根据录制节点序列构建路线图 */
export function buildRouteGraph(routeNodes: RouteNode[]): RouteGraph {
  const norm = normalizeRouteNodes(routeNodes)
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const byId = new Map<string, GraphNode>()
  /** 每张卡（按卡密）最近一次出现的节点 */
  const lastByCode = new Map<number, string>()
  /** 每张卡最近一次作为召唤怪兽登场的节点（同调等召唤素材优先连到场上怪兽） */
  const lastMonsterByCode = new Map<number, string>()
  /** 当前效果来源节点（严格归因）：由哪张卡发动的效果触发了后续的抽卡/检索/送墓/特殊召唤等 */
  let effectNode: string | null = null
  let lastAttack: string | null = null
  let lastBattle: string | null = null
  let lastEmitted: string | null = null
  let prevTurn: string | undefined
  let stepNo = 0
  let seq = 0
  let gseq = 0

  const nextId = () => `g${++gseq}`
  const getNode = (id: string) => byId.get(id)!

  const addEdge = (from: string | null, to: string, label: string, tone: EdgeTone) => {
    if (!from || from === to) return
    edges.push({ from, to, label, tone })
  }

  const addCardNode = (
    card: RouteCard,
    opts: {
      kind: RouteNodeKind
      tone: EdgeTone
      step: number
      parent?: string | null
      edgeLabel?: string
      edgeTone?: EdgeTone
      rootLabel?: string
      note?: string
      node?: RouteNode
      /** 是否更新 lastByCode / lastMonsterByCode（默认 true） */
      track?: boolean
    },
  ): string => {
    const id = nextId()
    const parent = opts.parent ?? null
    const gn: GraphNode = {
      id, type: 'card', kind: opts.kind, title: opts.node?.title || opts.rootLabel || opts.kind, card,
      tone: opts.tone, note: opts.note,
      rootLabel: parent ? undefined : opts.rootLabel,
      turn: opts.node?.turn, player: opts.node?.player,
      step: opts.step, moves: [],
    }
    nodes.push(gn)
    byId.set(id, gn)
    if (parent) addEdge(parent, id, opts.edgeLabel ?? '', opts.edgeTone ?? opts.tone)
    if (opts.track !== false && card.code) {
      lastByCode.set(card.code, id)
      if (opts.tone === 'summon') lastMonsterByCode.set(card.code, id)
    }
    lastEmitted = id
    seq++
    return id
  }

  const addPillNode = (
    pill: string,
    opts: {
      kind: RouteNodeKind
      tone: EdgeTone
      step: number
      parent?: string | null
      edgeLabel?: string
      edgeTone?: EdgeTone
      rootLabel?: string
      note?: string
      node?: RouteNode
    },
  ): string => {
    const id = nextId()
    const parent = opts.parent ?? null
    const gn: GraphNode = {
      id, type: 'pill', kind: opts.kind, title: opts.node?.title || opts.rootLabel || pill, pill,
      tone: opts.tone, note: opts.note,
      rootLabel: parent ? undefined : (opts.rootLabel ?? pill),
      turn: opts.node?.turn, player: opts.node?.player,
      step: opts.step, moves: [],
    }
    nodes.push(gn)
    byId.set(id, gn)
    if (parent) addEdge(parent, id, opts.edgeLabel ?? '', opts.edgeTone ?? opts.tone)
    lastEmitted = id
    seq++
    return id
  }

  const rootParent = () => (effectNode && byId.has(effectNode) ? effectNode : null)

  for (const rn of norm) {
    if (rn.turn && rn.turn !== prevTurn) {
      // 回合变更：上一回合的效果链不再作为新回合操作的来源
      if (prevTurn !== undefined) { effectNode = null; lastAttack = null; lastBattle = null }
      prevTurn = rn.turn
    }
    const kind = rn.kind
    const cards = rn.cards ?? []
    const first = cards[0]
    // 送墓/代价/丢弃/除外批注到导致它的节点，不占用独立步骤序号
    const annotateOnly = ANNOTATE_KINDS.has(kind) && cards.length > 0 && Boolean(effectNode && byId.has(effectNode))
    let step = stepNo
    if (!annotateOnly) { stepNo++; step = stepNo }
    seq++

    switch (kind) {
      case 'activate': {
        if (!first) break
        let parent: string | null = null
        let edgeLabel = '发动效果'
        let edgeTone: EdgeTone = 'effect'
        if (rn.chain && rn.chain > 1 && effectNode && byId.has(effectNode)) {
          parent = effectNode
          edgeLabel = `连锁 C${rn.chain}`
          edgeTone = 'effect'
        } else {
          const prev = first.code ? lastByCode.get(first.code) : undefined
          if (prev && byId.has(prev)) parent = prev
          else if (effectNode && byId.has(effectNode) && byId.get(effectNode)!.tone === 'effect' && lastEmitted === effectNode) {
            // 紧接在上一张效果发动之后发动的卡（如效果放置的魔陷/连续发动）
            parent = effectNode
            edgeLabel = rn.title || '发动效果'
          }
        }
        const id = addCardNode(first, {
          kind, tone: 'effect', step, parent, edgeLabel, edgeTone,
          rootLabel: rn.title || '发动效果',
          note: rn.chain && rn.chain > 1 ? `连锁 C${rn.chain}` : undefined,
          node: rn,
        })
        effectNode = id
        break
      }

      case 'summon':
      case 'special':
      case 'fusion':
      case 'synchro':
      case 'xyz':
      case 'link':
      case 'ritual':
      case 'pendulum': {
        if (!first) break
        const title = rn.title || SUMMON_LABEL[kind] || '特殊召唤'
        const mats = rn.materials ?? []
        const isNormal = kind === 'summon'
        let parent: string | null = null
        const matSources: string[] = []
        if (mats.length) {
          for (const m of mats) {
            let src = (m.code ? lastMonsterByCode.get(m.code) : undefined) ?? (m.code ? lastByCode.get(m.code) : undefined)
            if (!src || !byId.has(src)) {
              // 素材没有更早的出现记录：作为独立卡牌根节点显示在召唤节点左侧
              src = addCardNode(m, { kind: 'special', tone: 'summon', step, node: rn, track: false })
            }
            matSources.push(src)
          }
        } else if (isNormal) {
          // 通常召唤不是卡牌效果触发：从这张卡上一次被检索/抽到/加入手牌的位置连出
          const prev = first.code ? lastByCode.get(first.code) : undefined
          if (prev && byId.has(prev)) parent = prev
        } else {
          // 严格归因：由哪张卡的效果触发了这次特殊召唤，就从那张卡连出新箭头到被召唤的卡；
          // 绝不从被召唤卡之前的送墓/回手节点接续（避免「A 送墓 → A 特殊召唤」的假因果）。
          if (effectNode && byId.has(effectNode)) parent = effectNode
        }
        const id = addCardNode(first, {
          kind, tone: 'summon', step,
          parent: matSources.length ? null : parent,
          edgeLabel: title, edgeTone: 'summon',
          rootLabel: title,
          note: mats.length ? `素材：${mats.map((m) => m.name).join(' + ')}` : undefined,
          node: rn,
        })
        for (const src of matSources) {
          addEdge(src, id, title, 'summon')
          const sn = getNode(src)
          // 素材卡后续再被提到（如从墓地苏生）时连到召唤节点之后
          if (sn.card?.code) lastByCode.set(sn.card.code, id)
        }
        if (isNormal) {
          // 通常召唤是玩家动作：中断上一个效果来源
          effectNode = null
        } else if (kind === 'special') {
          // 效果引发的特殊召唤不覆盖当前效果来源：同一效果连续特召多张卡时都从原效果卡连出；
          // 带素材的特殊召唤（极少见）才视为新的来源节点
          if (mats.length) effectNode = id
        } else {
          // 同调/融合/超量/连接/仪式/灵摆召唤成功后，随后由召唤触发的效果归属这只召唤怪兽
          effectNode = id
        }
        break
      }

      case 'set': {
        if (!first) break
        const prev = first.code ? lastByCode.get(first.code) : undefined
        const parent = prev && byId.has(prev) ? prev : rootParent()
        addCardNode(first, {
          kind, tone: 'effect', step, parent, edgeLabel: '盖放', edgeTone: 'effect', rootLabel: '盖放', node: rn,
        })
        effectNode = null
        break
      }

      case 'draw': {
        if (!cards.length) {
          addPillNode('抽卡', {
            kind, tone: 'search', step, parent: rootParent(), edgeLabel: '抽卡', edgeTone: 'search',
            rootLabel: '抽卡', note: rn.text.match(/抽了\s*\d+\s*张/)?.[0], node: rn,
          })
          break
        }
        const parent = rootParent()
        for (const c of cards) {
          addCardNode(c, {
            kind, tone: 'search', step, parent, edgeLabel: '抽卡', edgeTone: 'search', rootLabel: '抽卡', node: rn,
          })
        }
        break
      }

      case 'toGrave':
      case 'discard':
      case 'release':
      case 'banish': {
        // 小卡批注：挂到导致送墓/除外/丢弃的效果卡上（无论之后是否还会用到）
        let label = '送墓'
        if (kind === 'discard') label = '丢弃'
        else if (kind === 'release') label = rn.title === '解放' ? '解放' : '送墓'
        else if (kind === 'banish') label = '除外'
        const whyRaw = (rn.text.match(/（([^）]*)）/) ?? [])[1] ?? ''
        const why = whyRaw.includes('代价') ? '代价' : whyRaw.includes('效果') ? '效果' : whyRaw.includes('规则') ? '规则' : ''
        const target = effectNode && byId.has(effectNode) ? byId.get(effectNode)! : null
        if (target && target.type === 'card') {
          for (const c of cards) {
            if (target.moves.some((m) => m.card.code === c.code && m.label === label)) continue
            target.moves.push({ card: c, label, why, kind })
            if (c.code) lastByCode.set(c.code, target.id)
          }
          break
        }
        // 没有可批注的来源卡：退回为普通卡牌节点
        if (!cards.length) {
          addPillNode(label, { kind, tone: 'effect', step, parent: rootParent(), edgeLabel: label, edgeTone: 'effect', rootLabel: label, node: rn })
          break
        }
        for (const c of cards) {
          const prev = c.code ? lastByCode.get(c.code) : undefined
          const parent = prev && byId.has(prev) && prev !== effectNode ? prev : rootParent()
          addCardNode(c, { kind, tone: 'effect', step, parent, edgeLabel: label, edgeTone: 'effect', rootLabel: label, node: rn })
        }
        break
      }

      case 'toHand':
      case 'toDeck':
      case 'move': {
        let label = '送墓'
        let tone: EdgeTone = 'effect'
        if (kind === 'move') { label = '移动'; tone = 'misc' }
        else if (kind === 'toHand') {
          label = rn.title === '返回手牌' ? '回手' : (rn.text.includes('从墓地') ? '回收' : '检索')
          tone = 'search'
        } else {
          label = rn.title === '返回额外卡组' ? '回额外' : '回卡组'
          tone = 'effect'
        }
        if (!cards.length) {
          addPillNode(label, { kind, tone, step, parent: rootParent(), edgeLabel: label, edgeTone: tone, rootLabel: label, node: rn })
          break
        }
        for (const c of cards) {
          // 严格归因：检索/回收/回手/返回卡组等由当前效果卡触发，从效果卡连到被移动的卡
          const prev = c.code ? lastByCode.get(c.code) : undefined
          const parent = rootParent() ?? (prev && byId.has(prev) ? prev : null)
          addCardNode(c, {
            kind, tone, step, parent, edgeLabel: label, edgeTone: tone, rootLabel: label, node: rn,
          })
        }
        break
      }

      case 'posChange': {
        if (!first) break
        const pos = rn.text.includes('变为') ? rn.text.slice(rn.text.indexOf('变为') + 2).trim() : ''
        const prev = first.code ? lastByCode.get(first.code) : undefined
        const parent = prev && byId.has(prev) ? prev : rootParent()
        addPillNode('变更表示形式', {
          kind, tone: 'misc', step, parent, edgeLabel: '表示形式', edgeTone: 'misc', rootLabel: '变更表示形式',
          note: pos, node: rn,
        })
        effectNode = null
        break
      }

      case 'attack': {
        if (!first) break
        const prev = first.code ? lastByCode.get(first.code) : undefined
        const parent = prev && byId.has(prev) ? prev : rootParent()
        const target = rn.targets?.[0]
        const note = target ? `→ ${target.name}` : '直接攻击'
        const id = addCardNode(first, {
          kind, tone: 'battle', step, parent, edgeLabel: '攻击', edgeTone: 'battle',
          rootLabel: '攻击', note, node: rn,
        })
        lastAttack = id
        effectNode = null
        break
      }

      case 'battle': {
        const parent = lastAttack && byId.has(lastAttack) ? lastAttack : rootParent()
        const destroyed = rn.text.includes('被战斗破坏') ? '战斗破坏' : (rn.targets?.length ? '与怪兽战斗' : '直接攻击结算')
        const id = addPillNode('战斗结算', {
          kind, tone: 'battle', step, parent, edgeLabel: '战斗', edgeTone: 'battle', rootLabel: '战斗结算',
          note: destroyed, node: rn,
        })
        lastBattle = id
        break
      }

      case 'damage': {
        const n = rn.text.match(/(\d[\d,]*)\s*点/)?.[1] ?? ''
        const parent = lastBattle && byId.has(lastBattle) ? lastBattle : rootParent()
        addPillNode(`伤害${n ? ` -${n}` : ''}`, {
          kind, tone: 'battle', step, parent, edgeLabel: '伤害', edgeTone: 'battle', rootLabel: '受到伤害', node: rn,
        })
        break
      }

      case 'recover': {
        const n = rn.text.match(/(\d[\d,]*)\s*点/)?.[1] ?? ''
        addPillNode(`回复${n ? ` +${n}` : ''}`, {
          kind, tone: 'search', step, parent: rootParent(), edgeLabel: '回复', edgeTone: 'search', rootLabel: '回复生命', node: rn,
        })
        break
      }

      case 'payLp': {
        const n = rn.text.match(/(\d[\d,]*)\s*点/)?.[1] ?? ''
        addPillNode(`支付${n ? ` -${n}` : ''}`, {
          kind, tone: 'battle', step, parent: rootParent(), edgeLabel: '支付', edgeTone: 'battle', rootLabel: '支付生命', node: rn,
        })
        break
      }

      case 'win': {
        const p = typeof rn.player === 'number' ? `玩家${rn.player + 1} 获胜` : '决斗结束'
        addPillNode('决斗结束', {
          kind, tone: 'search', step, parent: rootParent(), edgeLabel: '胜利', edgeTone: 'search', rootLabel: '决斗结束',
          note: p, node: rn,
        })
        break
      }

      default: {
        if (cards.length) {
          for (const c of cards) {
            addCardNode(c, { kind, tone: 'misc', step, parent: rootParent(), edgeLabel: rn.title || '操作', edgeTone: 'misc', rootLabel: rn.title || '操作', node: rn })
          }
        } else {
          addPillNode(rn.title || '操作', { kind, tone: 'misc', step, parent: rootParent(), edgeLabel: rn.title || '操作', edgeTone: 'misc', node: rn })
        }
        break
      }
    }
  }

  const incoming = new Set(edges.map((e) => e.to))
  const roots = nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id)
  return { nodes, edges, roots, byId, stepCount: stepNo }
}

/** 有效操作步数（与路线图上的序号上限一致；用于列表/查看器显示） */
export function countRouteSteps(routeNodes: RouteNode[]): number {
  return buildRouteGraph(routeNodes).stepCount
}

export function routeGraphStats(g: RouteGraph): { cardNodes: number; pillNodes: number; edges: number; steps: number } {
  return {
    cardNodes: g.nodes.filter((n) => n.type === 'card').length,
    pillNodes: g.nodes.filter((n) => n.type === 'pill').length,
    edges: g.edges.length,
    steps: g.stepCount,
  }
}

export function recordToGraph(rec: RouteRecording): RouteGraph {
  return buildRouteGraph(rec.nodes ?? [])
}

export type { RouteCard }
