import { Icon } from './Icon'
import type { ReactNode } from 'react'
import { useEffect } from 'react'

export function Sheet(props: { open: boolean; title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; tall?: boolean; className?: string }) {
  const { open, title, onClose, children, footer, tall } = props
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`sheet ${tall ? 'tall' : ''} ${props.className ?? ''}`} role="dialog" aria-modal="true">
        <div className="handle" />
        {title !== undefined && (
          <div className="sheet-head">
            <h3>{title}</h3>
            <button className="btn ghost icon sm" aria-label="关闭" onClick={onClose}><Icon name="x" size={16} /></button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Modal(props: { open: boolean; title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const { open, title, onClose, children, footer } = props
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="backdrop center" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" role="dialog" aria-modal="true">
        {title !== undefined && (
          <div className="modal-head">
            <h3>{title}</h3>
            <button className="btn ghost icon sm" aria-label="关闭" onClick={onClose}><Icon name="x" size={16} /></button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}
