// 统一的线性图标（lucide 风格几何：24 网格、1.5 描边、圆角端点，颜色继承文字 currentColor）
import type { ReactNode } from 'react'

export type IconName =
  | 'play' | 'layers' | 'history' | 'sliders' | 'cards' | 'clock' | 'package'
  | 'x' | 'menu' | 'rewind' | 'list'
  | 'chevron-up' | 'chevron-down' | 'chevron-left' | 'chevron-right'
  | 'plus' | 'minus' | 'more' | 'edit' | 'copy' | 'trash' | 'upload' | 'download' | 'search' | 'check' | 'info'

const DOTS = (
  <>
    <circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none" />
  </>
)

function path(name: IconName): ReactNode {
  switch (name) {
    case 'play': return <path d="M8.5 5.5v13l9.5-6.5z" />
    case 'layers': return <><path d="M12 3.5l8.5 4.5L12 12.5 3.5 8z" /><path d="M3.5 12L12 16.5 20.5 12" /><path d="M3.5 16L12 20.5 20.5 16" /></>
    case 'history': return <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4.5V9h4.5" /><path d="M12 8v4.5l3 1.8" /></>
    case 'sliders': return <><path d="M4 7h8.5" /><path d="M17.5 7H20" /><circle cx="15" cy="7" r="2.2" /><path d="M4 17h2.5" /><path d="M11.5 17H20" /><circle cx="9" cy="17" r="2.2" /></>
    case 'cards': return <><rect x="7.5" y="4.5" width="11" height="15" rx="1.5" /><path d="M5 7.5v11a1.5 1.5 0 0 0 1.5 1.5H16" /></>
    case 'clock': return <><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>
    case 'package': return <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5" /><path d="M12 12v9" /><path d="M12 12L4 7.5" /></>
    case 'x': return <path d="M6 6l12 12M18 6L6 18" />
    case 'menu': return <path d="M4 7h16M4 12h16M4 17h16" />
    case 'rewind': return <><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>
    case 'list': return <><path d="M8.5 6h11.5M8.5 12h11.5M8.5 18h11.5" /><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth="2.2" /></>
    case 'chevron-up': return <path d="M6 15l6-6 6 6" />
    case 'chevron-down': return <path d="M6 9l6 6 6-6" />
    case 'chevron-left': return <path d="M15 5l-7 7 7 7" />
    case 'chevron-right': return <path d="M9 5l7 7-7 7" />
    case 'plus': return <path d="M12 5v14M5 12h14" />
    case 'minus': return <path d="M5 12h14" />
    case 'more': return DOTS
    case 'edit': return <><path d="M4 20h4l10-10-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></>
    case 'copy': return <><rect x="8" y="8" width="12" height="12" rx="1.5" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>
    case 'trash': return <><path d="M4 7h16" /><path d="M9 7V4.5h6V7" /><path d="M6.5 7l1 13h9l1-13" /><path d="M10 11v5M14 11v5" /></>
    case 'upload': return <><path d="M12 16V4" /><path d="M8 8l4-4 4 4" /><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" /></>
    case 'download': return <><path d="M12 4v12" /><path d="M8 12l4 4 4-4" /><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" /></>
    case 'search': return <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>
    case 'check': return <path d="M5 12.5l4.5 4.5L19 7.5" />
    case 'info': return <><circle cx="12" cy="12" r="8" /><path d="M12 11v5" /><path d="M12 8h.01" strokeWidth="2.2" /></>
  }
}

export function Icon(props: { name: IconName; size?: number; className?: string }) {
  const { name, size = 18, className } = props
  return (
    <svg
      className={className ? `ic-svg ${className}` : 'ic-svg'}
      width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false"
    >
      {path(name)}
    </svg>
  )
}
