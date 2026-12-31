// 「展开路线」录制数据类型：决斗中录制一段操作 → 首页查看/管理/删除 → 导出路线图图片与可导入的记录文件。

export interface RouteCard {
  code: number
  name: string
}

export type RouteNodeKind =
  | 'activate' | 'summon' | 'special' | 'synchro' | 'fusion' | 'xyz' | 'link' | 'ritual' | 'pendulum'
  | 'set' | 'toGrave' | 'release' | 'discard' | 'banish' | 'toHand' | 'toDeck' | 'draw' | 'posChange'
  | 'attack' | 'battle' | 'damage' | 'recover' | 'payLp' | 'win' | 'move' | 'other'

export interface RouteNode {
  id: string
  kind: RouteNodeKind
  /** 简短类别标题，如「发动魔法」「同调召唤」「送去墓地」「抽卡」 */
  title: string
  /** 说明文本（中文，一条操作一句） */
  text: string
  /** 操作玩家（0/1；无玩家归属的节点省略） */
  player?: number
  /** 主卡牌（卡图 + 卡名） */
  cards: RouteCard[]
  /** 箭头左侧的素材/祭品牌（素材 → 主卡牌） */
  materials?: RouteCard[]
  /** 箭头右侧的对象/目标牌（主卡牌 → 目标） */
  targets?: RouteCard[]
  /** 去向标签（如 墓地 / 除外区 / 手牌 / 卡组），用于「卡牌 → 墓地」箭头 */
  dest?: string
  /** 连锁序号（C1/C2…） */
  chain?: number
  /** 所属回合（如「第2回合」） */
  turn?: string
}

export interface RouteRecording {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  deckName0?: string
  deckName1?: string
  startTurn?: number
  endTurn?: number
  dataVersion?: string
  nodes: RouteNode[]
  /** 来源：本机录制 / 从文件导入 */
  source?: 'local' | 'imported'
}

export const ROUTE_FILE_FORMAT = 'cts-route' as const
export const ROUTE_FILE_VERSION = 1
export const ROUTE_FILE_EXT = 'ygroute.json'
export const MAX_ROUTE_FILE_BYTES = 5_000_000
export const MAX_ROUTE_NODES = 600

export interface RouteFile {
  format: typeof ROUTE_FILE_FORMAT
  version: number
  exportedAt: string
  dataVersion?: string
  recording: RouteRecording
}
