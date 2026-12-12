import { useEffect, useRef } from 'react'
import { particleBudget, type Appearance } from './preferences'
import { asset } from './model'

export function Environment({appearance,animate}:{appearance:Appearance;animate:boolean}) {
  const layer = useRef<HTMLDivElement>(null)
  useEffect(()=> {
    if (!animate) return
    let frame = 0
    const move = (event:PointerEvent)=> {
      if (event.pointerType !== 'mouse') return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(()=> {
        layer.current?.style.setProperty('--parallax-x',((event.clientX/innerWidth-.5)*8)+'px')
        layer.current?.style.setProperty('--parallax-y',((event.clientY/innerHeight-.5)*5)+'px')
      })
    }
    window.addEventListener('pointermove',move,{passive:true})
    return ()=> {window.removeEventListener('pointermove',move);cancelAnimationFrame(frame)}
  },[animate])
  return <div ref={layer} className="wonderland-environment" aria-hidden="true">
    <picture className="village-background"><source media="(max-width:600px)" srcSet={asset('village-mobile')}/><source type="image/avif" srcSet="./wonderland/village.avif"/><img src={asset('village')} alt="" fetchPriority="high"/></picture>
    <div className="night-vignette"/><div className="aurora aurora-one"/><div className="aurora aurora-two"/>
    <div className="wonderland-stars"/><div className="village-lights"/>
    {appearance.snow && <SnowCanvas appearance={appearance} animate={animate}/>}
  </div>
}
function SnowCanvas({appearance,animate}:{appearance:Appearance;animate:boolean}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(()=> {
    const canvas = ref.current,ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let frame = 0,last = 0,width = 0,height = 0
    let particles:{x:number;y:number;r:number;speed:number;phase:number;glow:boolean}[] = []
    const resize = ()=> {
      width = innerWidth; height = innerHeight
      const dpr = Math.min(devicePixelRatio||1,1.5)
      canvas.width = Math.round(width*dpr);canvas.height = Math.round(height*dpr)
      ctx.setTransform(dpr,0,0,dpr,0,0)
      particles = Array.from({length:particleBudget(appearance,width)},(_,i)=>({x:Math.random()*width,y:Math.random()*height,r:.7+Math.random()*2.1,speed:9+Math.random()*25,phase:Math.random()*Math.PI*2,glow:i%7===0}))
      if (!animate) ctx.clearRect(0,0,width,height)
    }
    resize()
    const draw = (time:number)=> {
      frame = requestAnimationFrame(draw)
      if (last && time-last<32) return
      const dt = last?Math.min(.08,(time-last)/1000):0;last=time
      ctx.clearRect(0,0,width,height)
      for (const p of particles) {
        p.y += (p.glow?-p.speed*.3:p.speed)*dt
        p.x += Math.sin(time/2800+p.phase)*dt*7
        if(p.y>height+8)p.y=-8;if(p.y< -9)p.y=height+8
        ctx.beginPath();ctx.fillStyle=p.glow?'rgba(255,222,158,.65)':'rgba(232,240,255,.62)'
        ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fill()
        if(p.glow){ctx.beginPath();ctx.fillStyle='rgba(255,215,140,.09)';ctx.arc(p.x,p.y,p.r*4,0,Math.PI*2);ctx.fill()}
      }
    }
    if(animate && particles.length)frame=requestAnimationFrame(draw)
    window.addEventListener('resize',resize,{passive:true})
    return ()=> {cancelAnimationFrame(frame);window.removeEventListener('resize',resize);ctx.clearRect(0,0,width,height)}
  },[animate,appearance.snow,appearance.animations,appearance.intensity,appearance.powerSave])
  return <canvas ref={ref} className="snow-canvas" data-running={animate&&!appearance.powerSave} />
}
