import { useEffect, useRef } from 'react'
import { asset, type SuccessEffect } from './model'
import type { Appearance } from './preferences'

export function SuccessEffects({effect,animate,appearance}:{effect?:SuccessEffect;animate:boolean;appearance:Appearance}) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const played=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!effect||!animate||played.current===effect.id)return
    played.current=effect.id
    const node=canvas.current,ctx=node?.getContext('2d')
    if(!node||!ctx)return
    const width=innerWidth,height=innerHeight,dpr=Math.min(devicePixelRatio||1,1.5)
    node.width=width*dpr;node.height=height*dpr;ctx.scale(dpr,dpr)
    const center=(id?:string,fallback={x:width*.5,y:height*.42})=>{
      const element=id?document.querySelector<HTMLElement>('[data-account="'+CSS.escape(id)+'"]'):null
      if(!element)return fallback
      const rect=element.getBoundingClientRect()
      return {x:Math.min(width-25,Math.max(25,rect.x+rect.width*.5)),y:Math.min(height-95,Math.max(60,rect.y+rect.height*.45))}
    }
    const target=center(effect.to),source=center(effect.from,{x:width*.5,y:height*.3})
    const goal=effect.goals.length>0
    const count=goal?80:effect.kind==='salary'?65:({low:18,medium:32,high:52}[appearance.intensity])
    const particles=Array.from({length:count},(_,i)=>({delay:Math.random()*.3,phase:Math.random()*Math.PI*2,r:1.4+Math.random()*2.6,speed:50+Math.random()*140,color:['#ffe6ab','#c8b6ff','#b3f1e0','#ffc1cf'][i%4],offset:(Math.random()-.5)*35}))
    const card=effect.to?document.querySelector('[data-account="'+CSS.escape(effect.to)+'"]'):null
    card?.classList.add('operation-saved')
    let frame=0,start=0
    const draw=(time:number)=>{
      if(!start)start=time
      const elapsed=(time-start)/1000
      ctx.clearRect(0,0,width,height)
      for(const p of particles){
        const t=(elapsed-p.delay)/1.55;if(t<0||t>1)continue
        let x:number,y:number
        if(goal||effect.kind==='salary'){
          x=target.x+Math.cos(p.phase)*p.speed*t;y=target.y+Math.sin(p.phase)*p.speed*t+70*t*t
        }else{
          const ease=1-(1-t)**3
          x=source.x+(target.x-source.x)*ease+Math.sin(Math.PI*t)*p.offset
          y=source.y+(target.y-source.y)*ease-Math.sin(Math.PI*t)*85+p.offset
        }
        ctx.globalAlpha=Math.sin(Math.PI*t)*.9;ctx.fillStyle=p.color
        ctx.beginPath();ctx.arc(x,y,p.r,0,Math.PI*2);ctx.fill()
        ctx.globalAlpha*=.15;ctx.beginPath();ctx.arc(x,y,p.r*3,0,Math.PI*2);ctx.fill()
      }
      ctx.globalAlpha=1
      if(elapsed<2.1)frame=requestAnimationFrame(draw)
      else{ctx.clearRect(0,0,width,height);card?.classList.remove('operation-saved')}
    }
    frame=requestAnimationFrame(draw)
    return()=>{cancelAnimationFrame(frame);ctx.clearRect(0,0,width,height);card?.classList.remove('operation-saved')}
  },[effect?.id,animate,appearance.intensity])
  return <div className="success-effects" data-effect-id={effect?.id} data-effect-kind={effect?.goals.length?'goal':effect?.kind} aria-hidden="true"><canvas ref={canvas}/>{effect?.kind==='advance'&&animate&&<img key={effect.id} className="advance-gift" src={asset('gift')} alt=""/>}</div>
}
