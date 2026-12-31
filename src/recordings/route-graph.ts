// 展开路线节点 → 有向树/图（纯逻辑，可在 Node 单元测试中直接运行）。
// 以卡牌为节点，把「发动效果 → 抽卡/检索/送墓/除外/回手」「素材 → 融合/同调/超量/连接/仪式召唤」
// 等操作整理为带颜色分类与短标签的边，供 route-image.ts 绘制树状展开路线图。
import type { RouteCard, RouteNode, RouteNodeKind, RouteRecording } from './types'

export type EdgeTone = 'search' | 'effect' | 'summon' | 'battle' | 'misc'

export interface GraphEdge {
  from: string
  to: string
  label: string
  tone: EdgeTone
}

export interface GraphNode {
  id: string
  type: 'card' | 'pill'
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
  /** 在录制节点中的序号（用于排序/调试） */
  seq: number
}

export interface RouteGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  roots: string[]
  byId: Map<string, GraphNode>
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

function extractNumber(text: string): string {
  // 取「N 点」中的数值，避免把「玩家2」的座位号误当成点数
  const m = text.match(/(\d[\d,]*)\s*点/) ?? text.match(/[+-]?\s*(\d[\d,]*)/)
  return m ? m[1] : ''
}

/** 根据录制节点序列构建路线图（树状：每个节点至多一个「来源」时为树，召唤素材等多来源时为汇合 DAG） */
export function buildRouteGraph(routeNodes: RouteNode[]): RouteGraph {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const byId = new Map<string, GraphNode>()
  /** 每张卡（按卡密）最近一次出现的节点 */
  const lastByCode = new Map<number, string>()
  /** 当前效果来源节点：紧随其后的抽卡/送墓/检索/特殊召唤等结果连到该节点 */
  let effectNode: string | null = null
  let lastAttack: string | null = null
  let lastBattle: string | null = null
  let prevTurn: string | undefined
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
      tone: EdgeTone
      parent?: string | null
      edgeLabel?: string
      edgeTone?: EdgeTone
      rootLabel?: string
      note?: string
      node?: RouteNode
      /** 是否更新 lastByCode（默认 true） */
      track?: boolean
    },
  ): string => {
    const id = nextId()
    const parent = opts.parent ?? null
    const gn: GraphNode = {
      id, type: 'card', card,
      tone: opts.tone,
      note: opts.note,
      rootLabel: parent ? undefined : opts.rootLabel,
      turn: opts.node?.turn,
      player: opts.node?.player,
      seq: seq++,
    }
    nodes.push(gn)
    byId.set(id, gn)
    if (parent) addEdge(parent, id, opts.edgeLabel ?? '', opts.edgeTone ?? opts.tone)
    if (opts.track !== false && card.code) lastByCode.set(card.code, id)
    return id
  }

  const addPillNode = (
    pill: string,
    opts: {
      tone: EdgeTone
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
      id, type: 'pill', pill,
      tone: opts.tone,
      note: opts.note,
      rootLabel: parent ? undefined : (opts.rootLabel ?? pill),
      turn: opts.node?.turn,
      player: opts.node?.player,
      seq: seq++,
    }
    nodes.push(gn)
    byId.set(id, gn)
    if (parent) addEdge(parent, id, opts.edgeLabel ?? '', opts.edgeTone ?? opts.tone)
    return id
  }

  const rootParent = () => (effectNode && byId.has(effectNode) ? effectNode : null)

  for (const rn of routeNodes) {
    if (rn.turn && rn.turn !== prevTurn) {
      // 回合变更：上一回合的效果链不再作为新回合操作的来源
      if (prevTurn !== undefined) { effectNode = null; lastAttack = null; lastBattle = null }
      prevTurn = rn.turn
    }
    seq++
    const kind = rn.kind
    const cards = rn.cards ?? []
    const first = cards[0]

    switch (kind) {
      case 'activate': {
        if (!first) break
        let parent: string | null = null
        let edgeLabel = '发动效果'
        let edgeTone: EdgeTone = 'effect'
        if (rn.chain && rn.chain > 1 && effectNode && byId.has(effectNode)) {
          // 连锁响应：从当前连锁的上一张发动卡连出
          parent = effectNode
          edgeLabel = `连锁 C${rn.chain}`
          edgeTone = 'effect'
        } else {
          const prev = first.code ? lastByCode.get(first.code) : undefined
          if (prev && prev !== effectNode) {
            parent = prev
            edgeLabel = '发动效果'
            edgeTone = 'effect'
          }
        }
        const id = addCardNode(first, {
          tone: 'effect',
          parent,
          edgeLabel,
          edgeTone,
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
        let edgeLabel = title
        let edgeTone: EdgeTone = 'summon'
        const matSources: string[] = []
        if (mats.length) {
          for (const m of mats) {
            let src = m.code ? lastByCode.get(m.code) : undefined
            if (!src || !byId.has(src)) {
              // 素材没有更早的出现记录：作为独立卡牌根节点显示在召唤节点左侧
              src = addCardNode(m, { tone: 'summon', node: rn, track: false })
            }
            matSources.push(src)
          }
        } else if (isNormal) {
          const prev = first.code ? lastByCode.get(first.code) : undefined
          if (prev && byId.has(prev)) parent = prev
        } else {
          const prev = first.code ? lastByCode.get(first.code) : undefined
          // 由效果特殊召唤时优先连到当前效果来源；否则连到这张卡上一次出现的位置（手牌/墓地）
          if (effectNode && byId.has(effectNode) && effectNode !== prev) parent = effectNode
          else if (prev && byId.has(prev)) parent = prev
        }
        const id = addCardNode(first, {
          tone: 'summon',
          parent: matSources.length ? null : parent,
          edgeLabel,
          edgeTone,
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
        effectNode = id
        break
      }

      case 'set': {
        if (!first) break
        const prev = first.code ? lastByCode.get(first.code) : undefined
        const parent = prev && byId.has(prev) ? prev : rootParent()
        const id = addCardNode(first, {
          tone: 'effect',
          parent,
          edgeLabel: '盖放',
          edgeTone: 'effect',
          rootLabel: '盖放',
          node: rn,
        })
        effectNode = id
        break
      }

      case 'draw': {
        if (!cards.length) {
          addPillNode('抽卡', {
            tone: 'search', parent: rootParent(), edgeLabel: '抽卡', edgeTone: 'search',
            rootLabel: '抽卡', note: rn.text.match(/抽了\s*\d+\s*张/)?.[0], node: rn,
          })
          break
        }
        const parent = rootParent()
        for (const c of cards) {
          addCardNode(c, {
            tone: 'search',
            parent,
            edgeLabel: '抽卡',
            edgeTone: 'search',
            rootLabel: '抽卡',
            node: rn,
          })
        }
        break
      }

      case 'toGrave':
      case 'discard':
      case 'release':
      case 'banish':
      case 'toDeck':
      case 'move':
      case 'toHand': {
        if (rn.text.includes('（规则）')) break // 发动/结算后魔法陷阱按规则进墓，不进入展开树
        let label = '送墓'
        let tone: EdgeTone = 'effect'
        if (kind === 'discard') label = '丢弃'
        else if (kind === 'release') label = rn.title === '解放' ? '解放' : '送墓'
        else if (kind === 'banish') label = '除外'
        else if (kind === 'move') { label = '移动'; tone = 'misc' }
        else if (kind === 'toHand') {
          label = rn.title === '返回手牌' ? '回手' : '检索'
          tone = 'search'
        } else if (kind === 'toDeck') {
          label = rn.title === '返回额外卡组' ? '回额外' : '回卡组'
          tone = 'effect'
        }
        if (!cards.length) {
          addPillNode(label, { tone, parent: rootParent(), edgeLabel: label, edgeTone: tone, rootLabel: label, node: rn })
          break
        }
        for (const c of cards) {
          const prev = c.code ? lastByCode.get(c.code) : undefined
          // 卡片自身所在节点优先作为来源（如场上的怪兽被弹回手牌）；否则连到当前效果来源
          let parent: string | null
          if (prev && byId.has(prev) && prev !== effectNode) parent = prev
          else parent = rootParent()
          addCardNode(c, {
            tone,
            parent,
            edgeLabel: label,
            edgeTone: tone,
            rootLabel: label,
            node: rn,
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
          tone: 'misc', parent, edgeLabel: '表示形式', edgeTone: 'misc', rootLabel: '变更表示形式',
          note: pos, node: rn,
        })
        break
      }

      case 'attack': {
        if (!first) break
        const prev = first.code ? lastByCode.get(first.code) : undefined
        const parent = prev && byId.has(prev) ? prev : rootParent()
        const target = rn.targets?.[0]
        const note = target ? `→ ${target.name}` : '直接攻击'
        const id = addCardNode(first, {
          tone: 'battle',
          parent,
          edgeLabel: '攻击',
          edgeTone: 'battle',
          rootLabel: '攻击',
          note,
          node: rn,
        })
        lastAttack = id
        break
      }

      case 'battle': {
        const parent = lastAttack && byId.has(lastAttack) ? lastAttack : rootParent()
        const destroyed = rn.text.includes('被战斗破坏') ? '战斗破坏' : (rn.targets?.length ? '与怪兽战斗' : '直接攻击结算')
        const id = addPillNode('战斗结算', {
          tone: 'battle', parent, edgeLabel: '战斗', edgeTone: 'battle', rootLabel: '战斗结算',
          note: destroyed, node: rn,
        })
        lastBattle = id
        break
      }

      case 'damage': {
        const n = extractNumber(rn.text)
        const parent = lastBattle && byId.has(lastBattle) ? lastBattle : rootParent()
        addPillNode(`伤害${n ? ` -${n}` : ''}`, {
          tone: 'battle', parent, edgeLabel: '伤害', edgeTone: 'battle', rootLabel: '受到伤害', node: rn,
        })
        break
      }

      case 'recover': {
        const n = extractNumber(rn.text)
        addPillNode(`回复${n ? ` +${n}` : ''}`, {
          tone: 'search', parent: rootParent(), edgeLabel: '回复', edgeTone: 'search', rootLabel: '回复生命', node: rn,
        })
        break
      }

      case 'payLp': {
        const n = extractNumber(rn.text)
        addPillNode(`支付${n ? ` -${n}` : ''}`, {
          tone: 'battle', parent: rootParent(), edgeLabel: '支付', edgeTone: 'battle', rootLabel: '支付生命', node: rn,
        })
        break
      }

      case 'win': {
        const p = typeof rn.player === 'number' ? `玩家${rn.player + 1} 获胜` : '决斗结束'
        addPillNode('决斗结束', {
          tone: 'search', parent: rootParent(), edgeLabel: '胜利', edgeTone: 'search', rootLabel: '决斗结束',
          note: p, node: rn,
        })
        break
      }

      default: {
        if (cards.length) {
          for (const c of cards) {
            addCardNode(c, { tone: 'misc', parent: rootParent(), edgeLabel: rn.title || '操作', edgeTone: 'misc', rootLabel: rn.title || '操作', node: rn })
          }
        } else {
          addPillNode(rn.title || '操作', { tone: 'misc', parent: rootParent(), edgeLabel: rn.title || '操作', edgeTone: 'misc', node: rn })
        }
        break
      }
    }
  }

  const incoming = new Set(edges.map((e) => e.to))
  const roots = nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id)
  return { nodes, edges, roots, byId }
}

export interface RouteGraphStats {
  cardNodes: number
  pillNodes: number
  edges: number
}

export function routeGraphStats(g: RouteGraph): RouteGraphStats {
  return {
    cardNodes: g.nodes.filter((n) => n.type === 'card').length,
    pillNodes: g.nodes.filter((n) => n.type === 'pill').length,
    edges: g.edges.length,
  }
}

export function recordToGraph(rec: RouteRecording): RouteGraph {
  return buildRouteGraph(rec.nodes ?? [])
}
