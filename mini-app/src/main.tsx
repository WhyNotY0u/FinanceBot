import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDown, ArrowLeftRight, ArrowUp, BarChart3, CalendarDays, ChevronRight, Eye, EyeOff, History, House, Settings, Wallet, X } from 'lucide-react'
import { Store, type State } from './cloud'
import { allocations, applyOperation, balances, checkLedger, closeMonths, confirmPayment, labels, money, monthStart, payNames, reverse, schedule, sum, today, validDay, type Ledger, type Row, type Tables } from './ledger'
import './style.css'

const Analytics = lazy(() => import('./Analytics'))

const tabs = [
  {label:'Главная',icon:House}, {label:'Выплаты',icon:CalendarDays}, {label:'Аналитика',icon:BarChart3},
  {label:'История',icon:History}, {label:'Настройки',icon:Settings},
]
const statuses: Record<string,string> = {pending:'Ожидает подтверждения',distributed:'Получено',opening:'Получено до учёта',cancelled:'Отменено'}
const operationNames: Record<string,string> = {income:'Пополнить',expense:'Списать',transfer:'Перевести'}
const telegram = window.Telegram?.WebApp
const store = telegram?.initData && telegram.CloudStorage ? new Store(telegram.CloudStorage) : null
const message = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие'
const dateLabel = (day: string) => day.split('-').reverse().join('.')
const signed = (value: number, display: (value: number) => string) => (value > 0 ? '+' : '') + display(value)

type Draft = {type:'operation'; kind:string} | {type:'payment'; payment:Row} | {type:'reverse'; tx:Row}
type Review = { day:string; note:string; entries:Record<string,number>; id:string; draft:Draft; custom?:boolean }

function App() {
  const [state,setState] = useState<State>()
  const [tab,setTab] = useState(0)
  const [hide,setHide] = useState(() => localStorage.getItem('mf-hide') === 'true')
  const [theme,setTheme] = useState(() => localStorage.getItem('mf-theme') ?? 'telegram')
  const [telegramTheme,setTelegramTheme] = useState(telegram?.colorScheme ?? 'light')
  const [busy,setBusy] = useState(false)
  const [alert,setAlert] = useState('')
  const [feedback,setFeedback] = useState('')
  const [needsSync,setNeedsSync] = useState(false)
  const [draft,setDraft] = useState<Draft>()
  const [review,setReview] = useState<Review>()
  const [pendingImport,setPendingImport] = useState<Ledger>()
  const lock = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const day = today()

  useEffect(() => {
    telegram?.ready()
    telegram?.expand()
    const change = () => setTelegramTheme(telegram?.colorScheme ?? 'light')
    telegram?.onEvent('themeChanged',change)
    return () => telegram?.offEvent('themeChanged',change)
  },[])
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'telegram' ? telegramTheme : theme
    localStorage.setItem('mf-theme',theme)
    localStorage.setItem('mf-hide',String(hide))
  },[theme,telegramTheme,hide])

  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setAlert('')
    setFeedback('')
    try { await fn() }
    catch (error) {
      setAlert(message(error))
      telegram?.HapticFeedback?.notificationOccurred('error')
    } finally { lock.current = false; setBusy(false) }
  },[])

  const reload = useCallback(() => run(async () => {
    if (!store) return
    setState(await store.read())
    setNeedsSync(false)
  }),[run])
  useEffect(() => { void reload() },[reload])

  const t = useMemo(() => {
    if (!state?.ledger) return
    const copy = structuredClone(state.ledger.tables)
    schedule(copy,monthStart(day,3),day)
    return copy
  },[state,day])
  const current = useMemo(() => t ? balances(t) : {},[t])
  const display = (value: number) => hide ? '••••' : money(value)
  const name = (key: string) => t?.accounts.find(a => a.id === key)?.name ?? key
  const titles = (id: number) => {
    telegram?.HapticFeedback?.impactOccurred('light')
    setTab(id)
    window.scrollTo(0,0)
  }
  const syncRequired = needsSync || Boolean(state?.recovered)
  const blocked = busy || syncRequired
  const same = (latest: State) => latest.head?.current.id === state?.head?.current.id &&
    latest.head?.current.version === state?.head?.current.version

  async function saveReview(item: Review) {
    await run(async () => {
      if (!store || blocked) return
      const latest = await store.read()
      if (!same(latest) || latest.recovered || !latest.ledger) {
        setState(latest)
        setReview(undefined)
        setDraft(undefined)
        throw Error('Данные изменились. Проверьте журнал и повторите операцию')
      }
      const next = structuredClone(latest.ledger)
      schedule(next.tables,monthStart(day,3),day)
      closeMonths(next.tables,day)
      if (item.draft.type === 'payment') {
        const currentSplit = allocations(next.tables,item.draft.payment)
        if (!item.custom && (Object.keys(currentSplit).length !== Object.keys(item.entries).length ||
            Object.entries(currentSplit).some(([account,value]) => item.entries[account] !== value)))
          throw Error('Распределение изменилось. Проверьте новый расчёт')
        confirmPayment(next.tables,item.draft.payment,item.day,item.custom ? item.entries : undefined)
      } else if (item.draft.type === 'reverse') {
        reverse(next.tables,item.id,item.draft.tx.id)
      } else {
        applyOperation(next.tables,item.id,item.draft.kind,item.day,item.entries,item.note)
      }
      try { setState(await store.save(next,latest)) }
      catch (error) {
        setNeedsSync(true)
        setReview(undefined)
        setDraft(undefined)
        throw Error(message(error) + '. Перечитайте журнал перед повтором')
      }
      setReview(undefined)
      setDraft(undefined)
      setFeedback('Операция сохранена')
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
      setPendingImport(undefined)
      setFeedback('Копия сохранена. Балансы пересчитаны по журналу')
    })
  }
  async function reconcile() {
    await run(async () => {
      if (!store || blocked) return
      const latest = await store.read()
      if (!same(latest) || latest.recovered || !latest.ledger) {
        setState(latest)
        throw Error('Облачная версия изменилась')
      }
      const next = structuredClone(latest.ledger)
      schedule(next.tables,monthStart(day,3),day)
      closeMonths(next.tables,day)
      const checked = balances(checkLedger(next).tables)
      if (JSON.stringify(latest.ledger) !== JSON.stringify(next)) {
        try { setState(await store.save(next,latest)) }
        catch (error) { setNeedsSync(true); throw error }
      } else {
        setState(latest)
      }
      setFeedback('Балансы сверены. Счетов: '+Object.keys(checked).length+'. Проводок: '+next.tables.entries.length)
    })
  }
  const openFile = () => fileInput.current?.click()
  function download(ledger: Ledger) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(ledger)],{type:'application/json'}))
    const link = document.createElement('a')
    link.href = url
    link.download = 'myfinance-'+day+'.private.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),30000)
  }
  const next = t?.payments.find(p => p.status === 'pending' && p.due >= day) ??
    t?.payments.find(p => p.status === 'pending')
  const history = t ? [...t.transactions].sort((a,b) => b.day.localeCompare(a.day) || b.created.localeCompare(a.created)) : []
  const scopeInfo = <p className="muted">Для записи используй одно устройство. Перед сменой устройства закрой приложение и дождись завершения сохранения.</p>

  return <div className="shell">
    <header><div className="brand"><Wallet size={20}/> MyFinance</div><button className="icon-button" aria-label={hide?'Показать суммы':'Скрыть суммы'} onClick={() => setHide(!hide)}>{hide?<EyeOff size={20}/>:<Eye size={20}/>}</button></header>
    <main>
      {alert && <div className="banner warning" role="alert">{alert} {store && <button onClick={reload} disabled={busy}>Перечитать</button>}</div>}
      {feedback && <div className="banner" role="status">{feedback}</div>}
      {needsSync && !alert && <div className="banner warning">Нужна сверка облачной версии. <button onClick={reload} disabled={busy}>Перечитать</button></div>}
      {busy && <div className="progress" role="status" aria-label="Работа с облачным хранилищем"/>}
      <input ref={fileInput} hidden type="file" accept=".json,application/json" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void run(async () => { setPendingImport(checkLedger(JSON.parse(await file.text()))) })
      }}/>
      {!store && <section className="card empty"><Wallet size={32}/><h1>Открой MyFinance в Telegram</h1><p className="muted">CloudStorage доступно внутри Mini App.</p></section>}
      {store && !state && !alert && <div className="skeletons" aria-label="Загрузка"><i/><i/><i/></div>}
      {store && state && !state.ledger && <section className="card empty"><Wallet size={32}/>
        <h1>{state.damaged ? 'Восстановление журнала' : 'Перенос учёта'}</h1>
        <p className="muted">{state.damaged ? 'Облачная копия не прошла проверку. Перечитай данные или выбери проверенную резервную копию.' : 'Выбери приватный JSON, созданный из SQLite.'}</p>
        {state.damaged && <button className="subtle" onClick={reload} disabled={busy}>Перечитать данные</button>}
        <button className="primary" onClick={openFile} disabled={blocked}>{state.damaged ? 'Выбрать резервную копию' : 'Импортировать данные'}</button>
      </section>}
      {state?.recovered && <div className="banner warning">Доступна предыдущая проверенная версия. Перед восстановлением выгрузи её копию.
        <button onClick={() => state.ledger && download(state.ledger)}>Скачать</button>
        <button onClick={() => state.ledger && setPendingImport(state.ledger)} disabled={busy || needsSync}>Восстановить</button>
      </div>}
      {t && tab === 0 && <>
        <section className="hero"><span>Общий баланс</span><strong>{display(sum(Object.values(current)))}</strong><div><span>Резерв</span><b>{display(current.reserve ?? 0)}</b></div></section>
        <div className="quick">
          {([['income',ArrowDown],['expense',ArrowUp],['transfer',ArrowLeftRight]] as const).map(([kind,Icon]) =>
            <button key={kind} disabled={blocked} onClick={() => setDraft({type:'operation',kind})}><Icon size={20}/>{operationNames[kind]}</button>)}
        </div>
        {next && <button className="card upcoming" disabled={blocked} onClick={() => setDraft({type:'payment',payment:next})}>
          <CalendarDays size={23}/><span><small>Ближайшая выплата · {dateLabel(next.due)}</small><b>{payNames[next.kind]} · {display(next.amount)}</b></span><ChevronRight size={19}/>
        </button>}
        <h2>Категории</h2>
        <div className="accounts">{t.accounts.filter(a => a.id !== 'reserve').map(a => <article className="card account" key={a.id}><span>{a.name}</span><strong>{display(current[a.id])}</strong>{a.location && <small>{a.location}</small>}</article>)}</div>
        {t.goals.length > 0 && <><h2>Финансовые цели</h2><div className="list">{t.goals.map(g => <article className="card goal" key={g.account}>
          <b>{g.name}</b><progress value={Math.max(0,Math.min(current[g.account],g.target))} max={g.target}/><small>{display(current[g.account])} / {display(g.target)}</small>
        </article>)}</div></>}
        <h2>Последние операции</h2><Journal t={t} rows={history.slice(0,5)} display={display}/>
      </>}
      {t && tab === 1 && <><h1>Выплаты</h1><div className="list">{[...t.payments].reverse().map(p => <article className="card payment" key={p.id}>
        <div className="spread"><div><b>{payNames[p.kind]}</b><small>{dateLabel(p.due)} · {statuses[p.status]}</small></div><strong>{display(p.actual ?? p.amount)}</strong></div>
        {p.status === 'distributed' && <details><summary>Распределение</summary><dl>
          {t.entries.filter(e => e.tx === ['pay',p.id,p.attempt].join(':')).map(e =>
            <div className="spread" key={e.account}><dt>{name(e.account)}</dt><dd>{display(e.amount)}</dd></div>)}
        </dl></details>}
        {p.status === 'pending' && <button className="subtle" disabled={blocked} onClick={() => setDraft({type:'payment',payment:p})}>Распределение и подтверждение <ChevronRight size={16}/></button>}
      </article>)}</div></>}
      {t && tab === 2 && <Suspense fallback={<div className="skeletons" aria-label="Загрузка аналитики"><i/></div>}><Analytics t={t} day={day} display={display} hide={hide}/></Suspense>}
      {t && tab === 3 && <><h1>История</h1><Journal t={t} rows={history} display={display} onReverse={blocked?undefined:tx => setDraft({type:'reverse',tx})}/></>}
      {t && tab === 4 && <><h1>Настройки</h1><div className="list">
        <section className="card settings"><label>Тема <select value={theme} onChange={event => setTheme(event.target.value)}><option value="telegram">Как в Telegram</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>
          <label>Скрывать суммы <input type="checkbox" checked={hide} onChange={event => setHide(event.target.checked)}/></label></section>
        <section className="card settings"><h2>Данные</h2><small>Версия {state?.head?.current.version ?? 0} · UZS · Asia/Tashkent</small>
          <button onClick={reload} disabled={busy}>Перечитать из Telegram</button>
          <button onClick={reconcile} disabled={blocked}>Сверить балансы и закрыть прошедшие месяцы</button>
          <button onClick={() => state?.ledger && download(state.ledger)}>Экспортировать резервную копию</button>
          <button onClick={openFile} disabled={busy || needsSync}>Восстановить из файла</button>
          <button disabled={busy || needsSync} onClick={() => void run(async () => {
            if (store && state) { await store.clean(state); setFeedback('Незавершённые копии удалены') }
          })}>Очистить незавершённые копии</button>{scopeInfo}</section>
        <section className="card settings"><h2>Напоминания</h2><p className="muted">Отправляются ботом по календарю. Статус подтверждения меняется здесь.</p></section>
      </div></>}
    </main>
    {t && <nav aria-label="Разделы">{tabs.map(({label,icon:Icon},index) => <button key={label} onClick={() => titles(index)} aria-current={index===tab?'page':undefined}><Icon size={21}/><span>{label}</span></button>)}</nav>}
    {t && draft && !review && <Sheet close={() => setDraft(undefined)}>
      <OperationForm draft={draft} t={t} display={display} day={day} onReview={setReview}/>
    </Sheet>}
    {review && <Sheet close={() => setReview(undefined)}>
      <h2>Подтверждение</h2><p className="muted">{dateLabel(review.day)}{review.note && ' · '+review.note}</p>
      <dl>{Object.entries(review.entries).map(([key,value]) => <div className="spread" key={key}><dt>{name(key)}</dt><dd>{signed(value,display)}</dd></div>)}</dl>
      {alert && <p className="warning" role="alert">{alert}</p>}
      <button className="primary" disabled={blocked} onClick={() => void saveReview(review)}>Записать операцию</button>
    </Sheet>}
    {pendingImport && <Sheet close={() => setPendingImport(undefined)}>
      <h2>{state?.ledger?'Восстановить журнал':'Импортировать журнал'}</h2>
      <p className="muted">Проводок: {pendingImport.tables.entries.length}. Баланс: {display(sum(Object.values(balances(pendingImport.tables))))}.</p>
      {state?.ledger && <p className="warning">Эта копия станет текущим журналом. Сохрани экспорт текущей версии перед восстановлением.</p>}
      <button className="primary" disabled={busy || needsSync} onClick={() => void importLedger(pendingImport,Boolean(state?.ledger))}>Подтвердить</button>
    </Sheet>}
  </div>
}
function Sheet({children,close}:{children:ReactNode;close:()=>void}) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = modal.current
    dialog?.showModal()
    return () => dialog?.close()
  },[])
  return <dialog ref={modal} className="sheet" onCancel={event => {event.preventDefault();close()}}
    onClick={event => {if (event.target === event.currentTarget) close()}}>
    <div className="sheet-body"><button className="icon-button close" aria-label="Закрыть" onClick={close}><X size={20}/></button>{children}</div>
  </dialog>
}
function OperationForm({draft,t,day,display,onReview}:{draft:Draft;t:Tables;day:string;display:(value:number)=>string;onReview:(item:Review)=>void}) {
  const [custom,setCustom] = useState(false)
  const [error,setError] = useState('')
  const [kind,setKind] = useState(draft.type === 'operation' ? draft.kind : '')
  const [split,setSplit] = useState(draft.type === 'payment' ? allocations(t,draft.payment) : {})
  const accounts = t.accounts.filter(a => !a.archived)
  const tx = draft.type === 'reverse' ? draft.tx : undefined
  const title = draft.type === 'payment' ? payNames[draft.payment.kind] : tx ? 'Сторнировать операцию' : operationNames[kind]
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const date = tx?.day ?? String(form.get('date'))
    if (!validDay(date) || date > day) {setError('Проверьте дату');return}
    const note = String(form.get('note') ?? '')
    let entries: Record<string,number>
    if (draft.type === 'payment') {
      entries = Object.fromEntries(Object.entries(split).filter(([,value]) => value !== 0))
      if (!Object.keys(entries).length || Object.values(entries).some(value => !Number.isSafeInteger(value) || value < 1 || value > 10**14)) {
        setError('Проверьте суммы распределения');return
      }
    } else if (tx) {
      entries = Object.fromEntries(t.entries.filter(e => e.tx === tx.id).map(e => [e.account,-e.amount]))
    } else {
      const amount = Number(form.get('amount'))
      const from = String(form.get('from'))
      const to = String(form.get('to'))
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10**14 || (kind === 'transfer' && from === to)) {
        setError('Проверьте сумму и счета');return
      }
      entries = kind === 'income' ? {[to]:amount} : kind === 'expense' ? {[from]:-amount} : {[from]:-amount,[to]:amount}
    }
    onReview({day:date,note,entries,id:crypto.randomUUID(),draft:draft.type === 'operation' ? {...draft,kind} : draft,custom})
  }
  const options = accounts.map(a => <option value={a.id} key={a.id}>{a.name}</option>)
  return <form onSubmit={onSubmit}><h2>{title}</h2>
    {draft.type === 'payment' && <>
      <p className="muted">План {display(draft.payment.amount)} · {dateLabel(draft.payment.due)}</p>
      <label className="toggle">Указать фактическое распределение <input type="checkbox" checked={custom} onChange={event => {
        setCustom(event.target.checked)
        if (!event.target.checked) setSplit(allocations(t,draft.payment))
      }}/></label>
      <div className="split">{accounts.filter(a => custom || split[a.id]).map(a => <label key={a.id}>{a.name}
        {custom ? <input type="number" aria-label={a.name} min="0" max="100000000000000" step="1" value={split[a.id] ?? 0}
          onChange={event => setSplit({...split,[a.id]:event.target.valueAsNumber || 0})}/> : <b>{display(split[a.id])}</b>}
      </label>)}</div>
      <div className="spread"><span>Распределено</span><b>{display(sum(Object.values(split)))}</b></div>
      <div className="spread"><span>Разница с планом</span><b>{display(draft.payment.amount-sum(Object.values(split)))}</b></div>
    </>}
    {draft.type === 'operation' && <>
      <label>Вид операции<select value={kind} onChange={event => setKind(event.target.value)}>{Object.entries(operationNames).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {kind !== 'income' && <label>Откуда<select name="from" defaultValue="reserve">{options}</select></label>}
      {kind !== 'expense' && <label>Куда<select name="to">{options}</select></label>}
      <label>Сумма в сумах<input name="amount" inputMode="numeric" type="number" placeholder="0" required min="1" max="100000000000000" step="1"/></label>
      <label>Комментарий<input name="note" maxLength={500}/></label>
    </>}
    {!tx && <label>Дата операции<input name="date" type="date" required min={JSON.parse(t.settings.find(row => row.key==='start')!.value)} max={day} defaultValue={day}/></label>}
    {tx && <p className="muted">Будут добавлены обратные проводки на {dateLabel(tx.day)}.</p>}
    {error && <p className="warning">{error}</p>}
    <button className="primary" type="submit">Проверить операцию</button>
  </form>
}
function Journal({t,rows,display,onReverse}:{t:Tables;rows:Row[];display:(amount:number)=>string;onReverse?:(tx:Row)=>void}) {
  const titles = new Map(t.accounts.map(a => [a.id,a.name]))
  const entries = new Map<string,Row[]>()
  for (const e of t.entries) {
    const list = entries.get(e.tx) ?? []
    list.push(e)
    entries.set(e.tx,list)
  }
  const reversed = new Set(t.transactions.map(tx => tx.reverses))
  return <div className="list">{rows.length === 0 && <p className="muted">Операций пока нет</p>}{rows.map(tx => {
    const items = entries.get(tx.id) ?? []
    return <details className="card journal" key={tx.id}>
      <summary><div className="transaction-icon"><ArrowLeftRight size={17}/></div><div><b>{labels[tx.kind] ?? tx.kind}</b><small>{dateLabel(tx.day)}</small></div><strong>{signed(sum(items.map(e => e.amount)),display)}</strong></summary>
      <dl>{items.map(e => <div className="spread" key={e.account}><dt>{titles.get(e.account)}</dt><dd>{signed(e.amount,display)}</dd></div>)}</dl>
      {tx.note && <p className="muted">{tx.note}</p>}
      <small className="id">{tx.id}</small>
      {onReverse && !['opening','closure','reversal'].includes(tx.kind) && !reversed.has(tx.id) && <button className="subtle" onClick={() => onReverse(tx)}>Сторнировать</button>}
    </details>
  })}</div>
}
createRoot(document.getElementById('root')!).render(<App/>)
