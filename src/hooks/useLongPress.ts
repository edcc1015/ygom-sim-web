import { useCallback, useRef } from 'react'
import type React from 'react'

export interface LongPressHandlers {
  onPointerDown: (e: React.PointerEvent) => void
  onPointerUp: (e: React.PointerEvent) => void
  onPointerLeave: (e: React.PointerEvent) => void
  onPointerCancel: (e: React.PointerEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
  onPointerMove: (e: React.PointerEvent) => void
}

/**
 * 长按检测（触摸/鼠标通用）：按住 450ms 且移动不超过 10px 触发 onLongPress。
 * 触发后紧随的 click 会被拦截（suppressClick），避免同时打开操作面板。
 */
export function useLongPress(onLongPress: () => void, onClick?: () => void, delay = 450): LongPressHandlers {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)

  const clear = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    start.current = null
  }, [])

  return {
    onPointerDown: (e) => {
      if (e.button !== undefined && e.button !== 0) return
      fired.current = false
      start.current = { x: e.clientX, y: e.clientY }
      clearTimeout(timer.current as never)
      timer.current = setTimeout(() => {
        fired.current = true
        onLongPress()
      }, delay)
    },
    onPointerMove: (e) => {
      if (!start.current) return
      const dx = e.clientX - start.current.x
      const dy = e.clientY - start.current.y
      if (dx * dx + dy * dy > 100) {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
      }
    },
    onPointerUp: () => {
      const longPressed = fired.current
      clear()
      if (!longPressed && onClick) onClick()
    },
    onPointerLeave: () => clear(),
    onPointerCancel: () => clear(),
    onContextMenu: (e) => {
      e.preventDefault()
      if (!fired.current) {
        clear()
        fired.current = true
        onLongPress()
      }
    },
  }
}
