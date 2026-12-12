import { useEffect, useRef } from 'react'
import { money } from '../ledger'

export function AnimatedMoney({value,hide,animate}:{value:number;hide:boolean;animate:boolean}) {
  const element = useRef<HTMLSpanElement>(null)
  const previous = useRef(value)
  useEffect(()=> {
    const node = element.current
    if (!node) return
    const from = previous.current; previous.current = value
    if (hide || !animate || from === value) { node.textContent = hide?'••••':money(value); return }
    let frame = 0, start = 0
    const tick = (time:number)=> {
      if (!start) start = time
      const fraction = Math.min(1,(time-start)/650)
      node.textContent = money(Math.round(from+(value-from)*(1-(1-fraction)**3)))
      if (fraction < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(frame)
  },[value,hide,animate])
  return <span ref={element} aria-label={hide?'Сумма скрыта':money(value)}>{hide?'••••':money(value)}</span>
}
