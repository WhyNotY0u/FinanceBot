import { useEffect, useState } from 'react'
import { CalendarDays, Sparkles } from 'lucide-react'
import { balances, type Row, type Tables } from '../ledger'
import { asset, artForAccount, accountLabel, forecastGoal } from './model'
import { AnimatedMoney } from './AnimatedMoney'

export function CategoryArt({account,large=false}:{account:Row;large?:boolean}) {
  const art=artForAccount(account.id,account.kind)
  return <div className={'category-art scene-'+art} aria-hidden="true">
    <picture>{!large&&['house','car','travel','reserve'].includes(art)&&<source srcSet={asset(art+'-small')}/>}<img src={asset(art)} alt="" loading={large?'eager':'lazy'} decoding="async"/></picture>
    {(art==='house'||art==='car')&&<span className="scene-window-glow"/>}
    {art==='travel'&&<><span className="scene-cloud cloud-one"/><span className="scene-cloud cloud-two"/></>}
    {art==='reserve'&&<><span className="jar-star"/><span className="jar-sparkles"/></>}
  </div>
}
export function SceneObjects() {
  return <div className="scene-objects" aria-hidden="true">
    <div className="cocoa-cup"><img src={asset('mug')} alt="" loading="lazy"/><span className="steam steam-one"/><span className="steam steam-two"/><span className="steam steam-three"/></div>
    <div className="snow-globe"><div className="globe-glass"><img src={asset('house-small')} alt="" loading="lazy"/><span className="globe-snow"/><span className="globe-shine"/></div><span className="globe-base"/></div>
  </div>
}
export function CategoryScene({account,t,day,hide,animate,blocked,onTopup}:{account:Row;t:Tables;day:string;hide:boolean;animate:boolean;blocked:boolean;onTopup:()=>void}) {
  const current=balances(t,day)[account.id]??0
  const goal=t.goals.find(row=>row.account===account.id&&Number.isSafeInteger(row.target)&&row.target>0)
  const target=goal?.target as number|undefined
  const percent=target?Math.min(100,Math.max(0,current/target*100)):0
  const forecast=forecastGoal(t,account.id,target,day)
  const [progress,setProgress]=useState(animate?0:percent)
  useEffect(()=>{
    if(!animate){setProgress(percent);return}
    let second=0
    const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>setProgress(percent))})
    return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second)}
  },[percent,animate])
  const dateLabel=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'))
  return <section className="goal-scene">
    <span className="eyebrow">ВАША БОЛЬШАЯ МАЛЕНЬКАЯ МЕЧТА</span><h2>{accountLabel(account.name)}</h2>
    <div className="goal-diorama"><CategoryArt account={account} large/>
      <div className="goal-ring" role={hide?undefined:'progressbar'} aria-label="Прогресс финансовой цели" aria-valuemin={0} aria-valuemax={100} aria-valuenow={hide?undefined:Math.floor(percent)}>
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle className="ring-track" cx="60" cy="60" r="53"/><circle className="ring-value" cx="60" cy="60" r="53" pathLength="100" strokeDasharray="100" strokeDashoffset={hide?100:100-progress}/></svg>
        <span>{hide?'••':target?Math.floor(percent)+'%':'—'}<small>к мечте</small></span>
      </div>
    </div>
    <div className="goal-current"><small>Уже накоплено</small><strong><AnimatedMoney value={current} hide={hide} animate={animate}/></strong></div>
    <dl className="goal-metrics"><div><dt>Целевая сумма</dt><dd>{target?<AnimatedMoney value={target} hide={hide} animate={false}/>: 'Не задана'}</dd></div><div><dt>Осталось накопить</dt><dd>{target?<AnimatedMoney value={Math.max(0,target-current)} hide={hide} animate={false}/>: '—'}</dd></div></dl>
    <div className="goal-forecast"><CalendarDays size={18}/><div><b>Когда мечта может сбыться</b>
      {hide?<p>Прогноз скрыт вместе с суммами.</p>:forecast.status==='estimated'?<p>Ориентир — {dateLabel(forecast.date!)}. По чистым поступлениям за последние {forecast.observedDays} дн. Темп может измениться.</p>:
        <p>{forecast.status==='achieved'?'Цель достигнута. Это стоит отметить!':forecast.status==='unset'?'У этой категории пока нет целевой суммы.':forecast.status==='flat'?'Пока нет устойчивого роста для расчёта даты.': 'Для прогноза нужны минимум 30 дней наблюдений и пополнения в две разные даты.'}</p>}</div></div>
    <button className="primary" disabled={blocked||Boolean(account.archived)} onClick={onTopup}><Sparkles size={16}/> Пополнить накопление</button>
  </section>
}
