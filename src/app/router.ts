// 极简 Hash 路由（静态部署无需服务端重写即可直达任意页面）。
import { useEffect, useState } from 'react'

export type Route =
  | { name: 'home' }
  | { name: 'decks' }
  | { name: 'deck'; id: string }
  | { name: 'practice' }
  | { name: 'duel' }
  | { name: 'records' }
  | { name: 'settings' }

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '')
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0) return { name: 'home' }
  switch (parts[0]) {
    case 'decks':
      return parts[1] ? { name: 'deck', id: decodeURIComponent(parts[1]) } : { name: 'decks' }
    case 'practice': return { name: 'practice' }
    case 'duel': return { name: 'duel' }
    case 'records': return { name: 'records' }
    case 'settings': return { name: 'settings' }
    default: return { name: 'home' }
  }
}

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'home': return '#/'
    case 'decks': return '#/decks'
    case 'deck': return `#/decks/${encodeURIComponent(route.id)}`
    case 'practice': return '#/practice'
    case 'duel': return '#/duel'
    case 'records': return '#/records'
    case 'settings': return '#/settings'
  }
}

export function navigate(path: string): void {
  const target = path.startsWith('#') ? path : `#/${path.replace(/^\/+/, '')}`
  if (window.location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = target
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
