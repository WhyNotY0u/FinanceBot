import { useEffect, useState } from 'react'
import { appearanceKey, defaultAppearance, parseAppearance, type Appearance } from './preferences'

export function useAppearance() {
  const [appearance,setAppearance] = useState<Appearance>(()=> {
    try { return parseAppearance(localStorage.getItem(appearanceKey)) } catch { return {...defaultAppearance} }
  })
  const [visible,setVisible] = useState(!document.hidden)
  const [telegramActive,setTelegramActive] = useState(window.Telegram?.WebApp?.isActive !== false)
  const [reduced,setReduced] = useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(()=> {
    try { localStorage.setItem(appearanceKey,JSON.stringify(appearance)) } catch { /* Settings may be session-only in a restricted webview. */ }
  },[appearance])
  useEffect(()=> {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const visibility = ()=>setVisible(!document.hidden)
    const motion = ()=>setReduced(media.matches)
    const active = ()=>setTelegramActive(true), inactive = ()=>setTelegramActive(false)
    document.addEventListener('visibilitychange',visibility)
    media.addEventListener('change',motion)
    const telegram = window.Telegram?.WebApp
    telegram?.onEvent('activated',active); telegram?.onEvent('deactivated',inactive)
    return ()=> {
      document.removeEventListener('visibilitychange',visibility); media.removeEventListener('change',motion)
      telegram?.offEvent('activated',active); telegram?.offEvent('deactivated',inactive)
    }
  },[])
  const active = visible && telegramActive
  const animate = active && !reduced && appearance.animations && !appearance.powerSave
  return {appearance,setAppearance,active,animate,reduced}
}
