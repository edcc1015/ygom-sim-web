import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface VirtualListProps<T> {
  items: T[]
  /** 单行高度（含间距） */
  rowHeight: number
  renderRow: (item: T, index: number) => ReactNode
  className?: string
  overscan?: number
  /** 列表为空时显示的内容 */
  empty?: ReactNode
  /** 滚动到顶部当 key 变化（例如搜索条件变化） */
  resetKey?: string
}

/** 固定行高的虚拟列表（只渲染可视区域附近的行），用于全卡池检索结果。 */
export function VirtualList<T>(props: VirtualListProps<T>) {
  const { items, rowHeight, renderRow, className = '', overscan = 6, empty, resetKey } = props
  const ref = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(520)
  const raf = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setHeight(el.clientHeight || 520)
    measure()
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure)
      ro.observe(el)
    }
    return () => ro?.disconnect()
  }, [])

  useEffect(() => {
    if (resetKey !== undefined && ref.current) {
      ref.current.scrollTop = 0
      setScrollTop(0)
    }
  }, [resetKey])

  const total = items.length * rowHeight
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
  const visible = Math.ceil(height / rowHeight) + overscan * 2
  const end = Math.min(items.length, start + visible)
  const slice: ReactNode[] = []
  for (let i = start; i < end; i++) slice.push(renderRow(items[i], i))

  return (
    <div
      ref={ref}
      className={className}
      onScroll={(e) => {
        const top = (e.target as HTMLDivElement).scrollTop
        if (raf.current) return
        raf.current = requestAnimationFrame(() => {
          raf.current = 0
          setScrollTop(top)
        })
      }}
    >
      {items.length === 0 && empty ? empty : (
        <div className="vlist-inner" style={{ height: total }}>
          <div className="vlist-window" style={{ transform: `translateY(${start * rowHeight}px)` }}>
            {slice}
          </div>
        </div>
      )}
    </div>
  )
}
