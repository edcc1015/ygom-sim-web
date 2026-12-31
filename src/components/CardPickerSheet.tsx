import { Icon } from './Icon'
import { useMemo, useState } from 'react'
import { useAppStore } from '../app/app-store'
import { CardType, cardTypeLabel } from '../cards/constants'
import { Sheet } from './Sheet'
import { TypeDot } from './CardFace'
import { VirtualList } from './VirtualList'

export interface CardPickerSheetProps {
  open: boolean
  title: string
  onClose: () => void
  onPick: (code: number) => void
  /** 只显示某种大类（例如手坑练习里仅允许选择卡片） */
  filter?: (card: { code: number; type: number }) => boolean
  /** 已选中的卡牌（显示「已选」标记，可继续重复选择） */
  picked?: number[]
  hint?: string
  allowDuplicates?: boolean
}

/** 按名称/卡密搜索全卡池并选择一张卡（用于自定义起手、宣言卡名等）。 */
export function CardPickerSheet(props: CardPickerSheetProps) {
  const db = useAppStore((s) => s.db)
  const [text, setText] = useState('')
  const results = useMemo(() => {
    if (!db) return []
    const filter: import('../cards/card-db').CardSearchFilter = { text: text.trim() || undefined, excludeTokens: true }
    const base = db.search(filter, { sort: 'code' })
    const codes = base.codes.filter((code) => {
      if (!props.filter) return true
      const c = db.get(code)
      return c ? props.filter({ code, type: c.type }) : false
    })
    return codes.slice(0, 400)
  }, [db, text, props.filter])

  if (!props.open || !db) return null
  const pickedCount = new Map<number, number>()
  for (const c of props.picked ?? []) pickedCount.set(c, (pickedCount.get(c) ?? 0) + 1)

  return (
    <Sheet open={props.open} title={props.title} onClose={props.onClose} tall>
      <div className="col" style={{ height: '100%', minHeight: 0 }}>
        {props.hint && <div className="small muted">{props.hint}</div>}
        <input
          className="input"
          placeholder="输入中文卡名、英文卡名或卡密搜索"
          value={text}
          autoFocus
          onChange={(e) => setText(e.target.value)}
        />
        <div className="tiny mute">共 {results.length}{results.length >= 400 ? '+' : ''} 条结果（点击选择；可搜索卡密精确查找）</div>
        <div style={{ height: '52dvh', margin: '0 -14px', display: 'flex', flexDirection: 'column' }}>
          <VirtualList
            className="search-results"
            items={results}
            rowHeight={62}
            resetKey={text}
            empty={<div className="empty"><div>没有找到匹配的卡牌</div></div>}
            renderRow={(code) => {
              const c = db.get(code)
              const cnt = pickedCount.get(code) ?? 0
              return (
                <button key={code} className="result-row" style={{ width: '100%' }} onClick={() => props.onPick(code)}>
                  <TypeDot type={c?.type ?? 0} />
                  <div className="grow col" style={{ gap: 2 }}>
                    <div className="ellipsis" style={{ fontWeight: 700, fontSize: 13.5 }}>{db.name(code)}</div>
                    <div className="ellipsis small muted">{cardTypeLabel(c?.type ?? 0)} · {c?.atk ?? 0}/{c?.def ?? 0} · {code}</div>
                  </div>
                  {cnt > 0 && <span className="badge gold">已选 {cnt}</span>}
                  <span className="add-btn"><Icon name="plus" size={16} /></span>
                </button>
              )
            }}
          />
        </div>
      </div>
    </Sheet>
  )
}

export function isExtraDeckCard(type: number): boolean {
  return (type & CardType.MONSTER) !== 0 && (type & (CardType.FUSION | CardType.SYNCHRO | CardType.XYZ | CardType.LINK)) !== 0
}
