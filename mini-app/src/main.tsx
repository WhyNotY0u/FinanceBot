import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, ChevronRight, Eye, EyeOff, History, House, Plus, Settings, ShieldCheck, Snowflake, Sparkles, X } from 'lucide-react'
import { Store, type State } from './cloud'
import { allocations, applyOperation, balances, checkLedger, confirmPayment, labels, money, monthStart, payNames, reverse, schedule, sum, today, validDay, type Ledger, type Row, type Tables } from './ledger'
import { canReverseSavings, dreamName, dreams, isDream, saveSavingsOperation, savingsEntries, savingsHistory, savingsSummary } from './savings'
import { BackupPanel } from './BackupPanel'
import { DreamArt, WinterTree } from './WinterArt'
import './style.css'
import { useAppearance } from './wonderland/useAppearance'
import { AppearancePanel } from './wonderland/AppearancePanel'
import { Environment } from './wonderland/Environment'
import { Kitten } from './wonderland/Kitten'
import { CategoryArt, CategoryScene, SceneObjects } from './wonderland/CategoryScene'
import { AnimatedMoney } from './wonderland/AnimatedMoney'
import { SuccessEffects } from './wonderland/SuccessEffects'
import { accountLabel, committedEffect, type SuccessEffect } from './wonderland/model'
import { pauseSound, primeSound, successSound } from './wonderland/sound'
import './wonderland/wonderland.css'

const tabs = [{label:'Мои мечты',icon:House},{label:'История',icon:History},{label:'Настройки',icon:Settings}]
const operations: Record<string,string> = {income:'Пополнить',expense:'Снять',transfer:'Перевести'}
const telegram = window.Telegram?.WebApp
const store = telegram?.initData && telegram.CloudStorage ? new Store(telegram.CloudStorage) : null
const message = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие'
const dateLabel = (day: string) => day.split('-').reverse().join('.')
const signed = (value: number, display: (value: number) => string) => (value > 0 ? '+' : '') + display(value)
type Draft = {type:'operation';kind:string;account?:string} | {type:'reverse';tx:Row} | {type:'payment';payment:Row}
type Review = {day:string;note:string;entries:Record<string,number>;id:string;draft:Draft}

function App() {
  const {appearance,setAppearance,animate,active,reduced} = useAppearance()
  const wonderland = appearance.theme === 'wonderland'
  const [effect,setEffect] = useState<SuccessEffect>()
  const [selectedAccount,setSelectedAccount] = useState<string>()
  const [allHistory,setAllHistory] = useState(false)
  const [state,setState] = useState<State>()
  const [tab,setTab] = useState(0)
  const [hide,setHide] = useState(() => localStorage.getItem('mf-hide') === 'true')
  const [theme,setTheme] = useState(() => localStorage.getItem('mf-theme') ?? 'winter')
  const [telegramTheme,setTelegramTheme] = useState(telegram?.colorScheme ?? 'light')
  const [busy,setBusy] = useState(false)
  const [alert,setAlert] = useState('')
  const [feedback,setFeedback] = useState('')
  const [needsSync,setNeedsSync] = useState(false)
  const [draft,setDraft] = useState<Draft>()
  const [review,setReview] = useState<Review>()
  const [pendingImport,setPendingImport] = useState<Ledger>()
  const [exportLedger,setExportLedger] = useState<Ledger>()
  const lock = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const day = today()
  useEffect(()=>{if(!effect)return;const timer=setTimeout(()=>setEffect(undefined),3000);return()=>clearTimeout(timer)},[effect?.id])
  useEffect(()=> {
    document.documentElement.dataset.appearance = appearance.theme
    document.documentElement.dataset.motion = animate?'on':'off'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',appearance.theme==='wonderland'?'#131332':'#111e1a')
    if(!active)pauseSound()
  },[appearance.theme,animate,active])
  useEffect(() => {
    telegram?.ready(); telegram?.expand()
    const change = () => setTelegramTheme(telegram?.colorScheme ?? 'light')
    telegram?.onEvent('themeChanged',change)
    return () => telegram?.offEvent('themeChanged',change)
  },[])
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'telegram' ? telegramTheme : theme
    localStorage.setItem('mf-theme',theme); localStorage.setItem('mf-hide',String(hide))
  },[theme,telegramTheme,hide])
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true); setAlert(''); setFeedback('')
    try { await fn() }
    catch (error) { setAlert(message(error)); telegram?.HapticFeedback?.notificationOccurred('error') }
    finally { lock.current = false; setBusy(false) }
  },[])
  const reload = useCallback(() => run(async () => {
    if (!store) return
    setState(await store.read()); setNeedsSync(false)
  }),[run])
  useEffect(() => { void reload() },[reload])
  const t = state?.ledger?.tables
  const summary = useMemo(() => t ? savingsSummary(t,day) : undefined,[t,day])
  const history = useMemo(() => t ? savingsHistory(t) : [],[t])
  const completeHistory = useMemo(()=> t?[...t.transactions].sort((a,b)=>b.day.localeCompare(a.day)||String(b.created??'').localeCompare(String(a.created??''))):[],[t])
  const paymentTables = useMemo(()=> {if(!t)return;const copy=structuredClone(t);schedule(copy,monthStart(day,3),day);return copy},[t,day])
  const display = (value: number) => hide ? '••••' : money(value)
  const blocked = busy || needsSync || Boolean(state?.recovered)
  const same = (latest: State) => latest.head?.current.id === state?.head?.current.id && latest.head?.current.version === state?.head?.current.version
  const openFile = () => fileInput.current?.click()
  const available = t?.accounts.filter(a => isDream(a.id) && !a.archived) ?? []
  async function saveReview(item: Review) {
    primeSound(wonderland&&appearance.sounds&&active)
    await run(async () => {
      if (!store || blocked) return
      const latest = await store.read()
      if (!same(latest) || latest.recovered || !latest.ledger) {
        setState(latest); setReview(undefined); setDraft(undefined)
        throw Error('Данные изменились. Проверьте историю и повторите операцию')
      }
      const next = structuredClone(latest.ledger)
      if(item.draft.type === 'payment') {
        schedule(next.tables,monthStart(day,3),day)
        const split=allocations(next.tables,item.draft.payment)
        if(Object.keys(split).length!==Object.keys(item.entries).length||Object.entries(split).some(([key,value])=>item.entries[key]!==value))throw Error('Распределение изменилось. Проверьте выплату ещё раз')
        confirmPayment(next.tables,item.draft.payment,item.day)
      } else if (item.draft.type === 'reverse') {
        if (!canReverseSavings(next.tables,item.draft.tx)) throw Error('Эту операцию нельзя отменить в накоплениях')
        reverse(next.tables,item.id,item.draft.tx.id)
      } else if(Object.keys(item.entries).every(isDream))saveSavingsOperation(next.tables,item.id,item.draft.kind,item.day,item.entries,item.note)
      else applyOperation(next.tables,item.id,item.draft.kind,item.day,item.entries,item.note)
      try { setState(await store.save(next,latest)) }
      catch (error) {
        setNeedsSync(true); setReview(undefined); setDraft(undefined)
        throw Error(message(error) + '. Перечитайте историю перед повтором')
      }
      setReview(undefined); setDraft(undefined); setFeedback('Готово. Накопления обновлены')
      const kind=item.draft.type==='payment'?item.draft.payment.kind:item.draft.type==='operation'?item.draft.kind:'reversal'
      setEffect(committedEffect(latest.ledger.tables,next.tables,kind,item.entries))
      if(item.draft.type==='payment')setTab(0)
      successSound(wonderland&&appearance.sounds&&active)
      telegram?.HapticFeedback?.notificationOccurred('success')
    })
  }
  async function importLedger(ledger: Ledger, recover = false) {
    await run(async () => {
      if (!store || needsSync) return
      const latest = await store.read()
      if (!same(latest)) { setState(latest); setPendingImport(undefined); throw Error('Облачная версия изменилась') }
      if (latest.ledger && !recover) throw Error('Данные уже существуют. Используйте восстановление в настройках')
      try { setState(await store.save(ledger,latest)) }
      catch (error) { setNeedsSync(true); setPendingImport(undefined); throw error }
      setPendingImport(undefined); setFeedback('Копия сохранена. Накопления пересчитаны по журналу')
    })
  }
  function reconcile() {
    void run(async () => {
      if (!store || blocked) return
      const latest = await store.read()
      if (!latest.ledger || latest.recovered) { setState(latest); throw Error('Нужна проверенная резервная копия') }
      checkLedger(latest.ledger); setState(latest); setFeedback('Облачная копия прочитана. Балансы накоплений проверены')
    })
  }
  function switchTab(index: number) {
    setTab(index); setFeedback(''); telegram?.HapticFeedback?.impactOccurred('light'); window.scrollTo(0,0)
  }
  const begin = (kind: string, account?: string) => { setAlert('');setSelectedAccount(undefined);setDraft({type:'operation',kind,account}) }
  const categoryName=(id:string)=>accountLabel(t?.accounts.find(a=>a.id===id)?.name??dreamName(id))
  return <div className={'shell '+(wonderland?'wonderland ':'')+(animate?'motion-on':'motion-paused')}>
    {wonderland&&<Environment appearance={appearance} animate={animate}/>}
    {wonderland&&<SuccessEffects effect={effect} animate={animate} appearance={appearance}/>}
    <div className="garland" aria-hidden="true">{Array.from({length:13},(_,i) => <i key={i}/>)}</div>
    <header><div className="brand"><span className="brand-icon"><Snowflake size={23}/></span><div>{wonderland?'MyFinance':'Три мечты'}<small>{wonderland?'CHRISTMAS WONDERLAND':'маленькие шаги к большому'}</small></div></div>
      <button className="icon-button" aria-label={hide?'Показать суммы':'Скрыть суммы'} onClick={() => setHide(!hide)}>{hide?<EyeOff size={19}/>:<Eye size={19}/>}</button></header>
    <main>
      {alert && <div className="banner warning" role="alert">{alert} {store && <button onClick={reload} disabled={busy}>Перечитать из Telegram</button>}</div>}
      {feedback && <div className="banner" role="status"><Check size={17}/>{feedback}</div>}
      {needsSync && !alert && <div className="banner warning">Нужна сверка облачной версии. <button onClick={reload} disabled={busy}>Перечитать</button></div>}
      {busy && <div className="progress" role="status" aria-label="Сохранение"/>}
      <input ref={fileInput} hidden type="file" accept=".json,application/json" onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (file) void run(async () => { setPendingImport(checkLedger(JSON.parse(await file.text()))) })
      }}/>
      {!store && <section className="card empty"><Snowflake size={36}/><h1>Мечты ближе,<br/>чем кажется</h1><p className="muted">Откройте приложение кнопкой вашего бота в Telegram.</p></section>}
      {store && !state && !alert && <div className="skeletons" aria-label="Загрузка"><i/><i/><i/></div>}
      {store && state && !state.ledger && <section className="card empty"><ShieldCheck size={36}/><h1>{state.damaged ? 'Восстановим накопления' : 'Ваши мечты — с вами'}</h1>
        <p className="muted">{state.damaged ? 'Перечитайте данные или выберите проверенную резервную копию.' : 'Импортируйте сохранённую копию, чтобы продолжить накопления.'}</p>
        <button className="primary" onClick={openFile} disabled={busy}>Импортировать данные</button></section>}
      {state?.recovered && <section className="card settings"><p className="warning">Открыта предыдущая проверенная версия. Сохраните её копию перед восстановлением.</p>
        <button onClick={() => state.ledger && setExportLedger(structuredClone(state.ledger))}>Экспортировать резервную копию</button>
        <button onClick={() => state.ledger && setPendingImport(state.ledger)} disabled={busy || needsSync}>Восстановить</button></section>}
      {t && summary && tab === 0 && <>
        <section className="hero"><div className="season-label"><Sparkles size={13}/> ВРЕМЯ МАЛЕНЬКИХ ЧУДЕС</div>
          <h1>{wonderland?'Пусть мечты':'Новый год.'}<br/><em>{wonderland?'сбываются.':'Большие мечты.'}</em></h1><p>Свой дом, своя дорога, целый мир.<br/>Каждое пополнение — ближе к мечте.</p>
          {wonderland?<div className="cozy-corner">{appearance.kitten&&<Kitten animate={animate} active={active} effect={effect}/>}<SceneObjects/></div>:<WinterTree/>}
          <div className="hero-balance"><span>Всего на три мечты</span><strong><AnimatedMoney value={summary.total} hide={hide} animate={animate}/></strong>
            <small className={summary.change < 0 ? 'negative' : ''}><ArrowUpRight size={14}/>{signed(summary.change,display)} за этот месяц</small></div></section>
        <div className="section-heading"><div><span className="eyebrow">ТО, ЧТО ВАЖНО</span><h2>Мои накопления</h2></div><span className="count-pill">3 мечты</span></div>
        <section className="dream-grid" aria-label="Три накопления">{dreams.map((dream,index) => {
          const account = t.accounts.find(a => a.id === dream.id)
          const balance = summary.current[dream.id] ?? 0
          const goal = t.goals.find(g => g.account === dream.id && Number.isSafeInteger(g.target) && g.target > 0)
          const percent = goal ? Math.min(100,Math.max(0,balance / goal.target * 100)) : 0
          return <article className={'dream-card '+dream.id} key={dream.id} data-account={dream.id}>
            <div className="dream-card-top"><span className="dream-number">0{index+1} / {dream.short}</span><Snowflake size={15}/></div>
            <button className="scene-open" disabled={!account} onClick={()=>setSelectedAccount(dream.id)} aria-label={'Открыть цель: '+categoryName(dream.id)}>{wonderland&&account?<CategoryArt account={account}/>:<DreamArt id={dream.id}/>}</button>
            <div className="dream-content"><h3><button className="goal-link" disabled={!account} onClick={()=>setSelectedAccount(dream.id)}>{categoryName(dream.id)}</button></h3><p>{dream.caption}</p><strong><AnimatedMoney value={balance} hide={hide} animate={animate}/></strong>
              {goal ? <div className="goal-track"><div className="spread"><span>из {display(goal.target)}</span><span>{hide?'••':Math.floor(percent)+'%'}</span></div>
                <progress aria-label={'Прогресс: '+dream.name} max={100} value={hide?0:percent}/><small>{hide?'Суммы скрыты':balance >= goal.target?'Цель достигнута!':'Осталось '+display(Math.max(0,goal.target-balance))}</small></div> :
                <div className="goal-track no-target"><span>{account?'Каждое пополнение — шаг к мечте':'Счёт отсутствует в импортированной копии'}</span></div>}
              <button className="dream-add" disabled={blocked || !account || Boolean(account.archived)} onClick={() => begin('income',dream.id)} aria-label={'Пополнить: '+categoryName(dream.id)}><Plus size={17}/> Пополнить <ChevronRight size={16}/></button>
            </div></article>
        })}</section>
        <div className="quick"><button disabled={blocked || !available.length} onClick={() => begin('expense')}><ArrowUpRight size={18}/><span>Снять из накоплений</span></button>
          <button disabled={blocked || available.length < 2} onClick={() => begin('transfer')}><ArrowLeftRight size={18}/><span>Между мечтами</span></button></div>
        {t.accounts.some(a=>!isDream(a.id))&&<details className="other-categories"><summary>Остальные категории <ChevronRight size={16}/></summary><section className="dream-grid other-grid">{t.accounts.filter(a=>!isDream(a.id)).map(account=><article className="dream-card extra-card" key={account.id} data-account={account.id}>
          <button className="scene-open" onClick={()=>setSelectedAccount(account.id)} aria-label={'Открыть категорию: '+accountLabel(account.name)}>{wonderland?<CategoryArt account={account}/>:<span className="standard-account-icon"><ShieldCheck size={34}/></span>}</button>
          <div className="dream-content"><h3>{accountLabel(account.name)}</h3><strong><AnimatedMoney value={balances(t,day)[account.id]??0} hide={hide} animate={animate}/></strong><button className="dream-add" disabled={blocked||Boolean(account.archived)} onClick={()=>begin('income',account.id)}><Plus size={16}/> Пополнить</button></div></article>)}</section></details>}
        <section className="recent"><div className="section-heading"><h2>Шаги к мечте</h2><button className="text-button" onClick={() => switchTab(1)}>Все <ChevronRight size={15}/></button></div><Journal t={t} rows={history.slice(0,4)} display={display}/></section>
        <div className="winter-note"><Snowflake size={16}/><span>Пусть в новом году сбудется то, что вы задумали.</span><Snowflake size={16}/></div>
      </>}
      {t && tab === 1 && <><div className="page-heading"><span className="eyebrow">КАЖДЫЙ ШАГ ИМЕЕТ ЗНАЧЕНИЕ</span><h1>История накоплений</h1><label className="history-filter">Показать<select aria-label="Категории истории" value={allHistory?'all':'dreams'} onChange={event=>setAllHistory(event.target.value==='all')}><option value="dreams">Три накопления</option><option value="all">Все категории</option></select></label></div><Journal t={t} rows={allHistory?completeHistory:history} all={allHistory} display={display} onReverse={blocked?undefined:tx => {setAlert('');setDraft({type:'reverse',tx})}}/></>}
      {t && tab === 2 && <><div className="page-heading"><span className="eyebrow">ВСЁ ПОД КОНТРОЛЕМ</span><h1>Настройки</h1><p>Накопления, оформление и резервная копия.</p></div>
        <AppearancePanel value={appearance} onChange={setAppearance} reduced={reduced}/>
        <section className="card settings"><h2>Суммы и стандартная тема</h2><label>Стандартное оформление<select aria-label="Оформление" value={theme} onChange={event => setTheme(event.target.value)}><option value="winter">Зимний вечер</option><option value="light">Снежное утро</option><option value="telegram">Как в Telegram</option><option value="dark">Тёмная</option></select></label><label>Скрывать суммы<input type="checkbox" checked={hide} onChange={event => setHide(event.target.checked)}/></label></section>
        {paymentTables&&<section className="card settings"><details className="payment-calendar"><summary>Календарь выплат</summary><p className="muted">Существующие планы и правила распределения сохранены. Подтверждайте только реально полученные выплаты.</p>{paymentTables.payments.slice().reverse().map(payment=><article className="payment-row" data-payment-id={payment.id} key={payment.id}><div className="spread"><b>{payNames[payment.kind]}</b><span>{display(payment.actual??payment.amount)}</span></div><small>{dateLabel(payment.due)} · {payment.status==='pending'?'Ожидает подтверждения':payment.status==='opening'?'Получено до учёта':payment.status==='distributed'?'Подтверждено':'Отменено'}</small>{payment.status==='pending'&&<button disabled={blocked} onClick={()=>{setAlert('');setReview({day,note:payNames[payment.kind],entries:allocations(paymentTables,payment),id:crypto.randomUUID(),draft:{type:'payment',payment}})}}>Проверить распределение</button>}</article>)}</details></section>}
        <section className="card settings"><h2><ShieldCheck size={19}/> Сохранность накоплений</h2><p className="muted">Изменения сохраняются в Telegram. Отдельную копию можно сохранить на своё устройство.</p>
          <button onClick={reload} disabled={busy}>Обновить данные <ChevronRight size={16}/></button><button onClick={reconcile} disabled={blocked}>Проверить сохранение <ChevronRight size={16}/></button>
          <button onClick={() => state?.ledger && setExportLedger(structuredClone(state.ledger))}>Экспортировать резервную копию <ChevronRight size={16}/></button><button onClick={openFile} disabled={busy || needsSync}>Восстановить из файла <ChevronRight size={16}/></button>
          <details><summary>Дополнительно</summary><button disabled={busy || needsSync} onClick={() => void run(async () => {if (store && state) { await store.clean(state); setFeedback('Незавершённые копии удалены') }})}>Очистить незавершённые копии</button><small>Версия {state?.head?.current.version ?? 0} · UZS · Asia/Tashkent</small></details>
          <p className="muted">Вносите изменения с одного устройства. Перед сменой устройства закройте приложение и дождитесь завершения сохранения.</p></section></>}
    </main>
    {t && <nav aria-label="Разделы">{tabs.map(({label,icon:Icon},index) => <button key={label} onClick={() => switchTab(index)} aria-current={index===tab?'page':undefined}><Icon size={20}/><span>{label}</span></button>)}</nav>}
    {t && draft && !review && <Sheet close={() => setDraft(undefined)}><OperationForm draft={draft} t={t} day={day} display={display} onReview={setReview}/></Sheet>}
    {review && <Sheet close={() => setReview(undefined)}><span className="eyebrow">ЕЩЁ ОДИН ШАГ</span><h2>Всё верно?</h2><p className="muted">{dateLabel(review.day)}{review.note && ' · '+review.note}</p>
      <dl>{Object.entries(review.entries).map(([key,value]) => <div className="spread" key={key}><dt>{categoryName(key)}</dt><dd>{signed(value,display)}</dd></div>)}</dl>{alert && <p className="warning" role="alert">{alert}</p>}<button className="primary" disabled={blocked} onClick={() => void saveReview(review)}>Записать операцию</button></Sheet>}
    {t&&selectedAccount&&t.accounts.some(a=>a.id===selectedAccount)&&<Sheet close={()=>setSelectedAccount(undefined)}><CategoryScene account={t.accounts.find(a=>a.id===selectedAccount)!} t={t} day={day} hide={hide} animate={animate} blocked={blocked} onTopup={()=>begin('income',selectedAccount)}/></Sheet>}
    {exportLedger && <Sheet close={() => setExportLedger(undefined)}><BackupPanel ledger={exportLedger} day={day}/></Sheet>}
    {pendingImport && <Sheet close={() => setPendingImport(undefined)}><h2>{state?.ledger?'Восстановить журнал':'Импортировать журнал'}</h2><p className="muted">Накоплено на три мечты: {display(savingsSummary(pendingImport.tables,day).total)}.</p>
      {state?.ledger && <p className="warning">Эта копия станет текущим журналом. Сохраните экспорт текущей версии перед восстановлением.</p>}{alert && <p className="warning" role="alert">{alert}</p>}<button className="primary" disabled={busy || needsSync} onClick={() => void importLedger(pendingImport,Boolean(state?.ledger))}>Подтвердить</button></Sheet>}
  </div>
}
function Sheet({children,close}:{children:ReactNode;close:()=>void}) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = modal.current; dialog?.showModal(); return () => dialog?.close() },[])
  return <dialog ref={modal} className="sheet" onCancel={event => {event.preventDefault();close()}} onClick={event => {if (event.target === event.currentTarget) close()}}><div className="sheet-body"><button className="icon-button close" aria-label="Закрыть" onClick={close}><X size={20}/></button>{children}</div></dialog>
}
function OperationForm({draft,t,day,display,onReview}:{draft:Draft;t:Tables;day:string;display:(value:number)=>string;onReview:(item:Review)=>void}) {
  const [kind,setKind] = useState(draft.type === 'operation' ? draft.kind : '')
  const [error,setError] = useState('')
  const accounts = [...dreams.flatMap(dream=>t.accounts.filter(a=>a.id===dream.id&&!a.archived)),...t.accounts.filter(a=>!isDream(a.id)&&!a.archived)]
  const preferred = draft.type === 'operation' ? draft.account : undefined
  const [from,setFrom] = useState(preferred ?? accounts[0]?.id ?? '')
  const [to,setTo] = useState(preferred ?? accounts[1]?.id ?? accounts[0]?.id ?? '')
  const tx = draft.type === 'reverse' ? draft.tx : undefined
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('')
    const form = new FormData(event.currentTarget)
    const date = tx?.day ?? String(form.get('date'))
    if (!validDay(date) || date > day) {setError('Проверьте дату');return}
    const amount = Number(form.get('amount'))
    let entries: Record<string,number>
    if (tx) entries = Object.fromEntries(savingsEntries(t,tx.id).map(e => [e.account,-e.amount]))
    else {
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10**14 || (kind === 'transfer' && from === to)) {setError('Проверьте сумму и выберите разные накопления для перевода');return}
      entries = kind === 'income' ? {[to]:amount} : kind === 'expense' ? {[from]:-amount} : {[from]:-amount,[to]:amount}
    }
    onReview({day:date,note:String(form.get('note') ?? ''),entries,id:crypto.randomUUID(),draft:draft.type === 'operation'?{...draft,kind}:draft})
  }
  const options = accounts.map(a => <option key={a.id} value={a.id}>{accountLabel(a.name)}</option>)
  return <form onSubmit={submit}><span className="eyebrow">ВАШИ НАКОПЛЕНИЯ</span><h2>{tx?'Отменить операцию':operations[kind]}</h2>
    {!tx && <><label>Действие<select value={kind} onChange={event => setKind(event.target.value)}>{Object.entries(operations).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {kind !== 'income' && <label>Откуда<select aria-label="Откуда" value={from} onChange={event => setFrom(event.target.value)} required>{options}</select><small>Накоплено: {display(balances(t,day)[from] ?? 0)}</small></label>}
      {kind !== 'expense' && <label>Куда<select aria-label="Куда" value={to} onChange={event => setTo(event.target.value)} required>{options}</select></label>}
      <label>{kind === 'income'?'Сколько добавить':'Сумма'} · сум<input name="amount" inputMode="numeric" type="number" placeholder="0" required min="1" max="100000000000000" step="1" autoFocus/></label>
      <label>Дата<input name="date" type="date" required min={JSON.parse(t.settings.find(row => row.key==='start')!.value)} max={day} defaultValue={day}/></label><label>Заметка <span className="muted">необязательно</span><input aria-label="Заметка" name="note" maxLength={500} placeholder="Например, ещё немного к мечте"/></label></>}
    {tx && <p className="muted">Будут добавлены обратные проводки на {dateLabel(tx.day)}. Первоначальная запись сохранится в истории.</p>}{error && <p className="warning" role="alert">{error}</p>}<button className="primary" type="submit">Проверить операцию <ArrowUpRight size={16}/></button></form>
}
function Journal({t,rows,display,onReverse,all=false}:{t:Tables;rows:Row[];display:(value:number)=>string;onReverse?:(tx:Row)=>void;all?:boolean}) {
  return <div className="journal-list">{rows.length === 0 && <div className="card empty"><Sparkles size={24}/><p>Здесь появятся ваши первые шаги к мечте.</p></div>}{rows.map(tx => {
    const items = all?t.entries.filter(e=>e.tx===tx.id):savingsEntries(t,tx.id)
    const net = sum(items.map(e => e.amount))
    const title = tx.kind === 'income'?'Пополнение':tx.kind === 'expense'?'Снятие':labels[tx.kind] ?? tx.kind
    const Icon = net > 0 ? ArrowDownLeft : net < 0 ? ArrowUpRight : ArrowLeftRight
    const name=(id:string)=>accountLabel(t.accounts.find(a=>a.id===id)?.name??dreamName(id))
    return <details className="journal" key={tx.id}><summary><span className={'transaction-icon '+(net > 0?'positive':'')}><Icon size={19}/></span><span className="transaction-title"><b>{title}</b><small>{items.map(e => name(e.account)).join(' · ')}<span className="transaction-date"> · {dateLabel(tx.day)}</span></small></span><strong className={net > 0?'positive':''}>{signed(net,display)}</strong></summary>
      <div className="journal-detail"><small>{dateLabel(tx.day)}</small><dl>{items.map(e => <div className="spread" key={e.account}><dt>{name(e.account)}</dt><dd>{signed(e.amount,display)}</dd></div>)}</dl>{tx.note && <p className="muted">{tx.note}</p>}{onReverse && canReverseSavings(t,tx) && <button className="subtle" onClick={() => onReverse(tx)}>Отменить эту операцию</button>}</div></details>
  })}</div>
}
createRoot(document.getElementById('root')!).render(<App/>)
