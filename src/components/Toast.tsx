import { create } from 'zustand'
import { useEffect } from 'react'

interface ToastItem {
  id: number
  text: string
  error?: boolean
}

interface ToastState {
  items: ToastItem[]
  push: (text: string, error?: boolean) => void
  remove: (id: number) => void
}

let seq = 1
export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (text, error) => {
    const id = seq++
    set((s) => ({ items: [...s.items.slice(-2), { id, text, error }] }))
    setTimeout(() => {
      set((s) => ({ items: s.items.filter((t) => t.id !== id) }))
    }, error ? 3600 : 2200)
  },
  remove: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}))

export function toast(text: string, error = false) {
  useToastStore.getState().push(text, error)
}

export function ToastHost() {
  const items = useToastStore((s) => s.items)
  useEffect(() => undefined, [])
  if (!items.length) return null
  return (
    <div className="toast-wrap" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}>{t.text}</div>
      ))}
    </div>
  )
}
