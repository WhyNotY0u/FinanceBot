import { useEffect, useRef, useState } from 'react'
import { Heart } from 'lucide-react'
import { asset, type SuccessEffect } from './model'
import { nextPetState, petImage, type PetState } from './petState'

export function Kitten({animate,active,effect}:{animate:boolean;active:boolean;effect?:SuccessEffect}) {
  const [pose,setPose] = useState<PetState>('sleep')
  const [previous,setPrevious] = useState<PetState>('sleep')
  const [hearts,setHearts] = useState(false)
  const [reaction,setReaction] = useState(0)
  const current = useRef<PetState>('sleep'),lastActivity = useRef(Date.now())
  const actions = useRef<ReturnType<typeof setTimeout>[]>([])
  const randomReturn = useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const clear = ()=> {actions.current.forEach(clearTimeout);actions.current=[];clearTimeout(randomReturn.current);randomReturn.current=undefined}
  const change = (next:PetState)=> {setPrevious(current.current);current.current=next;setPose(next)}
  useEffect(()=> {
    if(!active||!animate)return
    const images=['idle','blink','attentive','stretch','wake','joy','play','paw','rig-body','ear-left','ear-right','rig-tail']
    let handle:number|undefined
    const preload=()=>images.forEach(name=>{const image=new Image();image.src=asset('kitten-'+name)})
    if('requestIdleCallback' in window)handle=window.requestIdleCallback(preload)
    else {const timer=setTimeout(preload,1500);return()=>clearTimeout(timer)}
    return()=> {if(handle!==undefined)window.cancelIdleCallback(handle)}
  },[active,animate])
  useEffect(()=> {
    if(!animate||!active){clear();setHearts(false);change('sleep');return}
    const activity=()=> {lastActivity.current=Date.now()}
    window.addEventListener('pointerdown',activity,{passive:true});window.addEventListener('keydown',activity)
    let timer:ReturnType<typeof setTimeout>
    const wander=()=> {
      const next=nextPetState(lastActivity.current,Date.now(),Math.random())
      if(!actions.current.length){change(next);if(next!=='sleep')randomReturn.current=setTimeout(()=>change('idle'),next==='blink'?180:1800)}
      timer=setTimeout(wander,5500+Math.random()*6500)
    }
    timer=setTimeout(wander,6000)
    return()=> {clearTimeout(timer);clear();window.removeEventListener('pointerdown',activity);window.removeEventListener('keydown',activity)}
  },[animate,active])
  const react = (happy=false)=> {
    lastActivity.current=Date.now();clear();setReaction(value=>value+1)
    if(!animate){change('idle');return}
    setHearts(true);change(happy?'joy':current.current==='sleep'?'wake':'paw')
    actions.current=[setTimeout(()=>change(happy?'play':'stretch'),900),setTimeout(()=> {change('idle');setHearts(false);actions.current=[]},2600)]
  }
  useEffect(()=> {if(effect&&active)react(true)},[effect?.id])
  useEffect(()=>()=>clear(),[])
  return <div className="kitten-stage">
    <button className={'kitten pet-pose-'+pose} data-pet-state={pose} onClick={()=>react()} aria-label="Погладить котёнка" title="Погладить котёнка">
      <span className="pet-shadow"/>
      <img key={'old-'+previous} className="kitten-previous" src={asset('kitten-'+petImage(previous))} alt="" draggable={false}/>
      <img key={pose+'-'+reaction} className="kitten-current" src={asset('kitten-'+petImage(pose))} alt="Пушистый котёнок в новогоднем шарфе" draggable={false} fetchPriority="high"/>
      {(pose==='ears'||pose==='tail')&&<span className="pet-rig" aria-hidden="true"><img src={asset('kitten-rig-body')} className="rig-body" alt=""/><img src={asset('kitten-ear-left')} className="rig-ear-left" alt=""/><img src={asset('kitten-ear-right')} className="rig-ear-right" alt=""/><img src={asset('kitten-rig-tail')} className="rig-tail" alt=""/></span>}
      {pose==='sleep'&&<span className="pet-sleep-bubbles" aria-hidden="true"><i/><i/><i/></span>}
      {hearts&&<span className="pet-hearts" key={reaction} aria-hidden="true"><Heart/><Heart/><Heart/></span>}
    </button>
    <small className="pet-hint">{pose==='sleep'?'Тихонько спит. Погладим?':pose==='joy'?'Радуется вашим успехам':'Ваш хранитель маленьких чудес'}</small>
  </div>
}
