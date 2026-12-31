// 连锁动画层（参考游戏王 Master Duel）：
// - 发动连锁：卡片从侧边弹出 + 连锁序号徽标 C{n} + 效果简述，右侧显示当前连锁堆叠（C1、C2…）
// - 连锁处理：逐条放大高亮正在处理的那张连锁卡（旋转黄铜环 + 「连锁 n 处理」）
// - 发动/效果被无效：红色印章盖章动画；连锁结束：中央显示「连锁处理完毕」
// 纯展示层：pointer-events:none，不阻挡任何操作与弹窗。
import { useEffect, useState } from 'react'
import type { CardDatabase } from '../cards/card-db'
import type { ChainFxItem, ChainFxKind } from '../duel/state/chain-fx'
import { useChainFxStore } from '../duel/state/chain-fx-store'
import { CardFace } from './CardFace'

const DURATION: Record<ChainFxKind, { hold: number; out: number }> = {
  activate: { hold: 380, out: 150 },
  resolve: { hold: 540, out: 170 },
  disabled: { hold: 480, out: 160 },
  negated: { hold: 480, out: 160 },
  end: { hold: 380, out: 140 },
}

export function ChainFxOverlay(props: { db: CardDatabase; mySeat: number }) {
  const { db, mySeat } = props
  const queue = useChainFxStore((s) => s.queue)
  const [cur, setCur] = useState<ChainFxItem | null>(null)
  const [out, setOut] = useState(false)

  // 队列取下一条
  useEffect(() => {
    if (cur || !queue.length) return
    const next = queue[0]
    useChainFxStore.getState().shift()
    setCur(next)
    setOut(false)
  }, [queue, cur])

  // 当前动画项的停留 / 淡出计时
  useEffect(() => {
    if (!cur) return
    const dur = DURATION[cur.kind]
    const t1 = window.setTimeout(() => setOut(true), dur.hold)
    const t2 = window.setTimeout(() => setCur(null), dur.hold + dur.out)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [cur])

  if (!cur) return null

  const isEnd = cur.kind === 'end'
  const hasCard = Boolean(cur.code) && !isEnd
  const seatText = cur.controller === undefined ? '' : cur.controller === mySeat ? '我方' : '对方'
  const kicker = cur.kind === 'activate'
    ? `连锁 ${cur.chainLink} · 发动`
    : cur.kind === 'resolve'
      ? `连锁 ${cur.chainLink} · 处理`
      : cur.kind === 'negated'
        ? `连锁 ${cur.chainLink} · 发动无效`
        : cur.kind === 'disabled'
          ? `连锁 ${cur.chainLink} · 效果无效`
          : ''
  const stampText = cur.kind === 'negated' ? '发动被无效' : cur.kind === 'disabled' ? '效果被无效' : ''

  return (
    <div
      className={`chain-fx-overlay kind-${cur.kind} ${out ? 'is-out' : ''}`}
      data-testid="chain-fx-overlay"
      data-kind={cur.kind}
      aria-hidden="true"
    >
      <div className="cfx-dim" />

      {!isEnd && cur.links.length > 0 && (
        <div className="cfx-stack" data-testid="chain-fx-stack">
          {cur.links.map((l) => (
            <div
              key={l.chainLink}
              className={`cfx-link ${cur.chainLink === l.chainLink ? 'active' : ''} ${l.controller === mySeat ? 'mine' : 'opp'}`}
              data-testid="chain-fx-link"
              data-link={l.chainLink}
            >
              <div className="cfx-link-face"><CardFace db={db} code={l.code} /></div>
              <span className="cfx-link-badge">C{l.chainLink}</span>
              <span className="cfx-link-name">{l.name}</span>
            </div>
          ))}
        </div>
      )}

      {isEnd ? (
        <div className="cfx-end" data-testid="chain-fx-end">
          <span className="cfx-end-sub">CHAIN COMPLETE</span>
          <span className="cfx-end-main">连锁处理完毕</span>
        </div>
      ) : hasCard ? (
        <div
          className={`cfx-hero ${stampText ? 'is-negate' : ''}`}
          data-testid={`chain-fx-${cur.kind}`}
          data-chain-link={cur.chainLink}
        >
          <div className="cfx-card-wrap">
            <div className="cfx-ring" aria-hidden="true" />
            <div className="cfx-card-face"><CardFace db={db} code={cur.code!} /></div>
            {(cur.kind === 'activate' || cur.kind === 'resolve') && (
              <span className="cfx-big-badge">C{cur.chainLink}</span>
            )}
            {stampText && <span className="cfx-stamp">{stampText}</span>}
          </div>
          <div className="cfx-info">
            <div className="cfx-kicker">{kicker}</div>
            <div className="cfx-name">{cur.cardName}</div>
            {seatText && <div className="cfx-owner">{seatText}</div>}
            {cur.desc && <div className="cfx-desc">{cur.desc}</div>}
          </div>
        </div>
      ) : null}
    </div>
  )
}
