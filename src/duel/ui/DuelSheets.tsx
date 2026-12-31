import { useState, type ReactNode } from 'react'
import type { CardDatabase } from '../../cards/card-db'
import { cardTypeLabel, positionLabel } from '../../cards/constants'
import { Sheet } from '../../components/Sheet'
import { CardFace } from '../../components/CardFace'
import { useAppStore } from '../../app/app-store'
import { TypeDot } from '../../components/CardFace'
import { useDuelStore } from '../state/store'
import type { CardInstance, Seat } from '../state/types'
import { locationText } from '../log/format'
import { DuelCardTile, isFaceDownOnField } from './DuelCardTile'
import type { LogEntry } from '../state/store'

export type ZoneKind = 'deck' | 'extra' | 'grave' | 'banished'

/** 区域查看器：主卡组 / 额外卡组 / 墓地 / 除外区 */
export function ZoneViewerSheet(props: {
  db: CardDatabase
  open: boolean
  seat: Seat
  kind: ZoneKind | null
  seatLabel: (seat: number) => string
  revealDecks: boolean
  selectableCodes?: Set<string> | null
  /** 在当前提示下可以直接操作的卡牌：key → 金色徽标文案（如「可特召」「可发动」） */
  actionableKeys?: ReadonlyMap<string, string> | null
  selectedKeys?: Set<string>
  onTapCard: (inst: CardInstance, zone: ZoneKind) => void
  onLongPressCard: (inst: CardInstance) => void
  onClose: () => void
}) {
  const snapshot = useDuelStore((s) => s.snapshot)
  const prompt = useDuelStore((s) => s.prompt)
  if (!props.open || !props.kind || !snapshot) return null
  const player = snapshot.players[props.seat]
  const kind = props.kind
  const isOwnSeat = props.seat === useDuelStore.getState().config?.seat
  const list: CardInstance[] = kind === 'deck' ? player.deck : kind === 'extra' ? player.extra : kind === 'grave' ? player.grave : player.banished
  const titles: Record<ZoneKind, string> = { deck: '主卡组', extra: '额外卡组', grave: '墓地', banished: '除外区' }
  const deckHidden = kind === 'deck' && !isOwnSeat && !props.revealDecks && !(prompt && promptReferencesZone(prompt, props.seat, 0x01))
  const ordered = kind === 'deck' && !deckHidden
  return (
    <Sheet open={props.open} title={`${props.seatLabel(props.seat)} · ${titles[kind]}（${list.length}）`} onClose={props.onClose} tall>
      {kind === 'deck' && (
        <div className="tiny muted" style={{ marginBottom: 8 }}>
          {deckHidden ? '对方卡组顺序不可见（可在设置或练习配置中开启「显示卡组剩余顺序」）。' : ordered ? '按卡组顶 → 卡组底顺序显示剩余卡牌。' : '按顺序显示。'}
        </div>
      )}
      {list.length === 0 ? <div className="empty">该区域没有卡牌</div> : (
        <div className="list">
          {list.map((inst, idx) => {
            const selectable = props.selectableCodes ? props.selectableCodes.has(inst.key) : false
            const hidden = deckHidden
            return (
              <div key={inst.key} className="result-row" style={{ height: 62 }}>
                {hidden ? (
                  <div className="dept-hidden" style={{ width: 36, height: 50, borderRadius: 4, background: 'repeating-linear-gradient(45deg,#1b202b 0 4px,#151922 4px 8px)' }} />
                ) : (
                  <div
                    style={{ cursor: 'pointer' }}
                    onPointerUp={(e) => {
                      // 在区域查看器中同样支持长按查看详情（简化：短按执行选择，长按由按钮的 contextmenu 触发）
                      void e
                    }}
                  >
                    <button
                      className={`mini ${selectable ? 'sel' : ''}`}
                      style={{ position: 'relative', width: 36, height: 50, padding: 0, border: '1px solid var(--line)', borderRadius: 4, overflow: 'hidden', background: 'transparent', outline: selectable ? '2px solid var(--accent)' : 'none' }}
                      aria-label={props.db.name(inst.code)}
                      onClick={() => props.onTapCard(inst, kind)}
                      onContextMenu={(e) => { e.preventDefault(); props.onLongPressCard(inst) }}
                    >
                      <DuelCardTile
                        db={props.db} instance={inst} faceDown={false}
                        selected={props.selectedKeys?.has(inst.key)}
                        onTap={() => props.onTapCard(inst, kind)}
                        onLongPress={() => props.onLongPressCard(inst)}
                      />
                    </button>
                  </div>
                )}
                <div className="grow col" style={{ gap: 2, minWidth: 0 }}>
                  <div className="ellipsis" style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {hidden ? '（里侧卡牌）' : props.db.name(inst.code)}
                  </div>
                  <div className="ellipsis small muted">
                    {hidden ? `第 ${idx + 1} 张` : `${cardTypeLabel(inst.type || (props.db.get(inst.code)?.type ?? 0))}${inst.location === 0x10 || inst.location === 0x20 || inst.location === 0x40 ? ` · ${positionLabel(inst.position)}` : ''}${inst.location === 0x20 ? ' · 表侧表示除外' : ''}`}
                  </div>
                </div>
                {selectable && <span className="badge">可选</span>}
                {(() => {
                  const act = props.actionableKeys?.get(inst.key)
                  return act ? <span className="badge gold" data-testid="zone-actionable-badge">{act}</span> : null
                })()}
                {!hidden && (
                  <button
                    className="btn xs"
                    onClick={(e) => { e.stopPropagation(); props.onLongPressCard(inst) }}
                  >详情</button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Sheet>
  )
}

/** 判断当前提示（card/unselect/tribute/sum/counter 等）是否包含指定区域的候选项 */
export function promptReferencesZone(prompt: import('../state/types').DuelPrompt, seat: number, location: number): boolean {
  const anyRef = (refs: { controller: number; location: number }[]) => refs.some((r) => r.controller === seat && r.location === location)
  switch (prompt.kind) {
    case 'card': return anyRef(prompt.selects)
    case 'tribute': return anyRef(prompt.selects)
    case 'sum': return anyRef(prompt.selects) || anyRef(prompt.selectsMust)
    case 'counter': return anyRef(prompt.cards)
    case 'unselectCard': return anyRef(prompt.selectCards) || anyRef(prompt.unselectCards)
    default: return false
  }
}

/** 卡牌操作面板（idle / battle 时点按可操作卡牌弹出） */
export interface CardActionItem {
  key: string
  label: string
  description?: string
  /** 主操作 / 次要操作 */
  tone?: 'primary' | 'default'
  onSelect: () => void
}

export function ActionSheet(props: {
  open: boolean
  title: ReactNode
  subtitle?: ReactNode
  /** 若提供卡牌 ID，则在面板顶部显示该卡的卡图与信息 */
  cardCode?: number
  /** 里侧盖放的卡：面板顶部卡图同样覆盖半透明黑色暗角 */
  faceDown?: boolean
  actions: CardActionItem[]
  emptyText?: string
  onDetail?: () => void
  onClose: () => void
}) {
  const db = useAppStore((s) => s.db)
  return (
    <Sheet open={props.open} title={props.title} onClose={props.onClose}>
      {props.cardCode && db ? (
        <div className="as-card-row">
          <div className="as-card-face"><CardFace db={db} code={props.cardCode} faceDown={props.faceDown} /></div>
          <div className="col grow" style={{ gap: 4, minWidth: 0 }}>
            <div className="as-card-name">{db.name(props.cardCode)}</div>
            {props.subtitle && <div className="small muted">{props.subtitle}</div>}
            <div className="chips">
              <span className="chip">{cardTypeLabel(db.get(props.cardCode)?.type ?? 0)}</span>
              {db.text(props.cardCode, 'zh-CN')?.name && db.text(props.cardCode, 'en-US')?.name && (
                <span className="chip ellipsis" style={{ maxWidth: '100%' }}>{db.text(props.cardCode, 'en-US')?.name}</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        props.subtitle && <div className="small muted" style={{ marginBottom: 8 }}>{props.subtitle}</div>
      )}
      <div className="btn-col">
        {props.actions.map((a) => (
          <button key={a.key} className={`btn ${a.tone === 'primary' ? 'primary' : ''}`} style={{ justifyContent: 'flex-start', minHeight: 48, whiteSpace: 'normal', textAlign: 'left', height: 'auto', padding: '8px 12px' }} onClick={a.onSelect}>
            <span className="col" style={{ gap: 1, alignItems: 'flex-start' }}>
              <span>{a.label}</span>
              {a.description && <span className="tiny" style={{ fontWeight: 400, opacity: 0.85 }}>{a.description}</span>}
            </span>
          </button>
        ))}
        {props.actions.length === 0 && <div className="muted small">{props.emptyText ?? '当前没有可用操作'}</div>}
        {props.onDetail && <button className="btn outline" onClick={props.onDetail}>查看卡牌详情</button>}
      </div>
    </Sheet>
  )
}

/** 决斗日志抽屉 */
export function LogSheet(props: { open: boolean; log: LogEntry[]; onClose: () => void }) {
  return (
    <Sheet open={props.open} title={`决斗日志（${props.log.length}）`} onClose={props.onClose} tall>
      {props.log.length === 0 ? <div className="empty">暂无记录</div> : (
        <div className="log-list">
          {props.log.slice().reverse().map((l) => (
            <div key={l.id} className={`log-line ${l.kind}`}>{l.text}</div>
          ))}
        </div>
      )}
    </Sheet>
  )
}

/** 底部/顶部提示气泡使用的示例卡牌列表（超量素材等） */
export function MaterialsSheet(props: { db: CardDatabase; open: boolean; title: string; codes: number[]; onClose: () => void }) {
  const [detail, setDetail] = useState<number | null>(null)
  if (!props.open) return null
  return (
    <Sheet open={props.open} title={props.title} onClose={props.onClose}>
      {props.codes.length === 0 ? <div className="empty">没有超量素材</div> : (
        <div className="list">
          {props.codes.map((c, i) => (
            <button key={i} className="list-row" onClick={() => setDetail(c)}>
              <TypeDot type={props.db.get(c)?.type ?? 0} />
              <div className="grow col" style={{ gap: 1 }}>
                <div className="title">{props.db.name(c)}</div>
                <div className="meta">{cardTypeLabel(props.db.get(c)?.type ?? 0)} · {c}</div>
              </div>
            </button>
          ))}
        </div>
      )}
      {detail !== null && (
        <div className="card-detail-desc">
          <b>{props.db.name(detail)}</b>
          {'\n'}{props.db.desc(detail) || '（无效果文本）'}
        </div>
      )}
    </Sheet>
  )
}

export function seatZoneLabel(inst: CardInstance): string {
  return locationText(inst.location)
}

export { isFaceDownOnField }
