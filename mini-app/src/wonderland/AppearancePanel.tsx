import type { Appearance } from './preferences'

export function AppearancePanel({value,onChange,reduced}:{value:Appearance;onChange:(next:Appearance)=>void;reduced:boolean}) {
  const set=<K extends keyof Appearance>(key:K,next:Appearance[K])=>onChange({...value,[key]:next})
  return <section className="card settings appearance-panel"><h2>Оформление</h2><p className="muted">Ваш маленький зимний мир. Настройте его под себя.</p>
    <div className="theme-options"><button aria-pressed={value.theme==='standard'} onClick={()=>set('theme','standard')}><span className="theme-swatch swatch-standard"/><b>Стандартная</b><small>Спокойно и просто</small></button>
      <button aria-pressed={value.theme==='wonderland'} onClick={()=>set('theme','wonderland')}><span className="theme-swatch swatch-wonderland"/><b>Christmas Wonderland</b><small>Маленькая зимняя сказка</small></button></div>
    {(['snow','kitten','animations','sounds','powerSave'] as const).map(key=><label key={key}>{({snow:'Падающий снег',kitten:'Котёнок',animations:'Анимации',sounds:'Звуки',powerSave:'Энергосберегающий режим'})[key]}<input type="checkbox" checked={value[key]} onChange={event=>set(key,event.target.checked)}/></label>)}
    <label>Интенсивность эффектов<select value={value.intensity} onChange={event=>set('intensity',event.target.value as Appearance['intensity'])}><option value="low">Нежная</option><option value="medium">Уютная</option><option value="high">Волшебная</option></select></label>
    {reduced&&<p className="muted">На устройстве включено уменьшение движения. Декоративные анимации приостановлены.</p>}
    {value.powerSave&&<p className="muted">Снег, параллакс и непрерывные анимации приостановлены. Котёнка всё ещё можно погладить.</p>}
    <small>Звуки воспроизводятся только после взаимодействия и успешного сохранения. По умолчанию выключены.</small>
  </section>
}
