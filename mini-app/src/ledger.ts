export type Row = Record<string, any>
export type Tables = Record<string, Row[]>
export type Ledger = { format: 1; tables: Tables }
export const tableNames = ['settings','accounts','transactions','entries','plans','schedule','plan_items','calendar','payments','goals','closures','snapshots']
export const payNames: Record<string,string> = {salary:'Зарплата',advance:'Аванс'}
export const labels: Record<string,string> = {...payNames,opening:'Начальный баланс',income:'Дополнительный доход',bonus:'Премия',gift:'Подарок',interest:'Проценты',expense:'Расход',transfer:'Перевод',topup:'Пополнение',withdraw:'Снятие',correction:'Корректировка',leftover:'Распределение остатков',closure:'Закрытие месяца',reversal:'Сторно'}
export const incomeKinds = ['salary','advance','income','bonus','gift','interest']
export const sum = (values: number[]) => values.reduce((total,value) => {
  const next = total + value
  if (!Number.isSafeInteger(next)) throw Error('Превышен допустимый размер баланса')
  return next
}, 0)
export const money = (value: number) => new Intl.NumberFormat('ru-RU').format(value) + ' сум'
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'})
export const today = () => dateFormat.format(new Date())
const dayISO = (day: Date) => day.toISOString().slice(0,10)
const utc = (day: string) => new Date(day + 'T00:00:00Z')
export function shift(day: string, offset: number) {
  const date = utc(day)
  date.setUTCDate(date.getUTCDate() + offset)
  return dayISO(date)
}
export function monthStart(day: string, offset = 0) {
  const date = utc(day.slice(0,7) + '-01')
  date.setUTCMonth(date.getUTCMonth() + offset)
  return dayISO(date)
}
export function validDay(day: unknown): day is string {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    !Number.isNaN(+utc(day)) && dayISO(utc(day)) === day
}
export const setting = (tables: Tables, key: string) => {
  const row = tables.settings.find(item => item.key === key)
  return row ? JSON.parse(row.value) : undefined
}
export function balances(t: Tables, through = '9999-12-31'): Record<string,number> {
  const days = new Map(t.transactions.map(tx => [tx.id, tx.day]))
  const values = new Map(t.accounts.map(account => [account.id,0]))
  for (const e of t.entries) {
    if (days.get(e.tx) <= through) values.set(e.account,sum([values.get(e.account)!,e.amount]))
  }
  return Object.fromEntries(values)
}
export function checkLedger(value: unknown): Ledger {
  const ledger = value as Ledger
  if (ledger?.format !== 1 || !ledger.tables || !tableNames.every(name => Array.isArray(ledger.tables[name])))
    throw Error('Неверный формат резервной копии')
  const t = ledger.tables
  const unique = (rows: Row[], key: (row: Row) => string) => {
    const ids = new Set(rows.map(key))
    if (ids.size !== rows.length) throw Error('В копии найдены повторяющиеся записи')
    return ids
  }
  const accounts = unique(t.accounts,a => a.id)
  const transactions = unique(t.transactions,tx => tx.id)
  unique(t.entries,e => JSON.stringify([e.tx,e.account]))
  unique(t.payments,p => p.id)
  unique(t.schedule,p => JSON.stringify([p.effective,p.kind]))
  unique(t.plan_items,p => JSON.stringify([p.effective,p.kind,p.account]))
  const plans = unique(t.plans,p => p.effective)
  unique(t.calendar,r => r.day)
  const validAmount = (value: unknown) => typeof value === 'number' &&
    Number.isSafeInteger(value) && value > 0 && value <= 10**14
  if (!accounts.has('reserve') || !validDay(setting(t,'start')) ||
      t.accounts.some(a => typeof a.id !== 'string' || typeof a.name !== 'string' ||
        !['primary','saving','expense','free','reserve'].includes(a.kind)) ||
      t.plans.some(p => !validDay(p.effective)) ||
      t.schedule.some(p => !plans.has(p.effective) || !Object.hasOwn(payNames,p.kind) ||
        !Number.isInteger(p.day) || p.day < 1 || p.day > 31 || !validAmount(p.amount) ||
        sum(Object.values(allocations(t,p))) !== p.amount) ||
      t.plan_items.some(p => !plans.has(p.effective) || !accounts.has(p.account) || !validAmount(p.amount)) ||
      t.calendar.some(r => !validDay(r.day) || ![0,1].includes(r.working)) ||
      t.transactions.some(tx => typeof tx.id !== 'string' || !validDay(tx.day) || !Object.hasOwn(labels,tx.kind)) ||
      t.entries.some(e => !accounts.has(e.account) || !transactions.has(e.tx) ||
        !Number.isSafeInteger(e.amount) || !e.amount || Math.abs(e.amount) > 10**14) ||
      t.payments.some(p => !Object.hasOwn(payNames,p.kind) || !validDay(p.due) || !validDay(p.nominal) ||
        !plans.has(p.effective) || !validAmount(p.amount) ||
        p.id !== p.nominal.slice(0,7)+':'+p.kind || !Number.isInteger(p.attempt) || p.attempt < 0 ||
        !['pending','opening','distributed','cancelled'].includes(p.status) ||
        (['distributed','opening'].includes(p.status) && !validAmount(p.actual)) ||
        (p.status === 'distributed' && !transactions.has('pay:'+p.id+':'+p.attempt)))) {
    throw Error('Журнал или выплаты не прошли сверку')
  }
  balances(t)
  return ledger
}
export function allocations(t: Tables, payment: Row): Record<string,number> {
  return Object.fromEntries(t.plan_items.filter(row => row.effective === payment.effective && row.kind === payment.kind)
    .map(row => [row.account,row.amount]))
}
export function schedule(t: Tables, through: string, current: string) {
  const start = setting(t,'start') as string
  const overrides = new Map(t.calendar.map(row => [row.day,Boolean(row.working)]))
  const payments = new Map(t.payments.map(p => [p.id,p]))
  const plans = [...t.schedule].sort((a,b) => b.effective.localeCompare(a.effective))
  for (let cursor = monthStart(start); cursor <= through; cursor = monthStart(cursor,1)) {
    const last = Number(shift(monthStart(cursor,1),-1).slice(8))
    for (const kind of Object.keys(payNames)) {
      const nominalDate = (day: number) => cursor.slice(0,8) + String(Math.min(day,last)).padStart(2,'0')
      const plan = plans.find(p => p.kind === kind && p.effective <= nominalDate(p.day))
      if (!plan) continue
      const nominal = nominalDate(plan.day)
      let due = nominal
      while (due >= start && !(overrides.get(due) ?? ![0,6].includes(utc(due).getUTCDay()))) due = shift(due,-1)
      if (due < start) continue
      const id = cursor.slice(0,7) + ':' + kind
      const existing = payments.get(id)
      if (!existing || (existing.status === 'pending' && !existing.manual && existing.due >= current)) {
        payments.set(id,{status:'pending',attempt:0,manual:0,actual:null,...existing,id,kind,nominal,due,
          amount:plan.amount,effective:plan.effective})
      }
    }
  }
  t.payments = [...payments.values()].sort((a,b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
}
export function post(t: Tables,id: string,kind: string,day: string,entries: Record<string,number>,note = '',reverses?: string) {
  if (t.transactions.some(tx => tx.id === id)) throw Error('Эта операция уже записана')
  if (!validDay(day) || day < setting(t,'start')) throw Error('Проверьте дату операции')
  const changes = Object.entries(entries).filter(([,value]) => value !== 0)
  const net = sum(changes.map(([,value]) => value))
  if (!changes.length || !Object.hasOwn(labels,kind) ||
      (['transfer','topup','withdraw','leftover','closure'].includes(kind) && net !== 0) ||
      (['opening',...incomeKinds].includes(kind) && (net <= 0 || changes.some(([,value]) => value < 0))) ||
      (kind === 'expense' && (net >= 0 || changes.some(([,value]) => value > 0)))) throw Error('Проверьте проводки')
  const days = new Map(t.transactions.map(tx => [tx.id,tx.day]))
  for (const [key,value] of changes) {
    const account = t.accounts.find(a => a.id === key)
    if (!account || (account.archived && kind !== 'reversal')) throw Error('Счёт недоступен')
    if (!Number.isSafeInteger(value) || Math.abs(value) > 10**14) throw Error('Введите допустимую целую сумму')
    if (value >= 0) continue
    const deltas = new Map<string,number>([[day,value]])
    for (const e of t.entries) {
      if (e.account !== key) continue
      const date = days.get(e.tx)!
      deltas.set(date,sum([deltas.get(date) ?? 0,e.amount]))
    }
    let balance = 0
    for (const date of [...deltas.keys()].sort()) {
      balance = sum([balance,deltas.get(date)!])
      if (date >= day && balance < 0) throw Error('Недостаточно средств с учётом даты и последующих операций')
    }
  }
  t.transactions.push({id,kind,day,note:note.slice(0,500),created:new Date().toISOString(),reverses:reverses ?? null})
  t.entries.push(...changes.map(([account,amount]) => ({tx:id,account,amount})))
}
export function confirmPayment(t: Tables, expected: Row, day: string, custom?: Record<string,number>) {
  const p = t.payments.find(item => item.id === expected.id)
  if (!p || p.status !== 'pending' || p.attempt !== expected.attempt) throw Error('Эта выплата уже обработана или изменилась')
  if (p.amount !== expected.amount || p.due !== expected.due || p.effective !== expected.effective)
    throw Error('План выплаты изменился. Проверьте новый расчёт')
  const split = custom ?? allocations(t,p)
  const actual = sum(Object.values(split))
  if (actual <= 0 || actual > 10**14 || (!custom && actual !== p.amount)) throw Error('Проверьте распределение')
  const id = ['pay',p.id,p.attempt].join(':')
  post(t,id,p.kind,day,split,payNames[p.kind])
  Object.assign(p,{actual,status:'distributed'})
}
export function applyOperation(t: Tables,id: string,kind: string,day: string,changes: Record<string,number>,note = '',reverses?: string) {
  const closed = [...t.closures].sort((a,b) => a.month.localeCompare(b.month)).find(r => r.month >= day.slice(0,7))
  function adjust(before: boolean) {
    if (!closed) return
    const values = Object.fromEntries(Object.entries(changes).filter(([key,value]) =>
      t.accounts.find(a => a.id === key)?.kind === 'expense' && (before ? value < 0 : value > 0))
      .map(([key,value]) => [key,-value]))
    if (!Object.keys(values).length) return
    values.reserve = -sum(Object.values(values))
    const end = shift(monthStart(closed.month+'-01',1),-1)
    post(t,id+(before ? ':release' : ':sweep'),'closure',end,values,closed.month)
  }
  adjust(true)
  post(t,id,kind,day,changes,note,reverses)
  adjust(false)
}
export function reverse(t: Tables,id: string,original: string) {
  const tx = t.transactions.find(r => r.id === original)
  if (!tx || ['opening','closure','reversal'].includes(tx.kind) || t.transactions.some(r => r.reverses === original))
    throw Error('Эту операцию нельзя сторнировать')
  const changes = Object.fromEntries(t.entries.filter(e => e.tx === original).map(e => [e.account,-e.amount]))
  applyOperation(t,id,'reversal',tx.day,changes,'',original)
  const p = t.payments.find(item => ['pay',item.id,item.attempt].join(':') === original)
  if (p) Object.assign(p,{status:'pending',actual:null,attempt:p.attempt+1})
}
export function report(t: Tables,start: string,end: string) {
  const closing = balances(t,end)
  const prior = balances(t,shift(start,-1))
  const transactions = new Map(t.transactions.map(tx => [tx.id,tx]))
  const lines = new Map<string,number[]>()
  const expensesByAccount = new Map<string,number>()
  let income = 0, expenses = 0, opening = 0, interest = 0
  for (const e of t.entries) {
    const tx = transactions.get(e.tx)!
    if (tx.day < start || tx.day > end) continue
    const original = transactions.get(tx.reverses)
    const kind = original?.kind ?? tx.kind
    const line = lines.get(e.account) ?? [0,0,0,0]
    lines.set(e.account,line)
    if (incomeKinds.includes(kind)) income = sum([income,e.amount])
    if (kind === 'expense') {
      expenses = sum([expenses,-e.amount])
      expensesByAccount.set(e.account,sum([expensesByAccount.get(e.account) ?? 0,-e.amount]))
    }
    if (kind === 'opening') {
      opening = sum([opening,e.amount])
      line[0] = sum([line[0],e.amount])
    } else if (kind !== 'closure') {
      const index = (original ? -e.amount : e.amount) > 0 ? 1 : 2
      line[index] = sum([line[index],e.amount])
    }
    if (kind === 'interest') {
      interest = sum([interest,e.amount])
      line[3] = sum([line[3],e.amount])
    }
  }
  const known = sum(t.payments.filter(p => p.status === 'opening' && p.due >= start && p.due <= end).map(p => p.actual))
  const plan = new Map<string,number>()
  for (const payment of t.payments.filter(p => p.due >= start && p.due <= end && p.status !== 'cancelled')) {
    for (const [account,value] of Object.entries(allocations(t,payment))) {
      plan.set(account,sum([plan.get(account) ?? 0,value]))
    }
  }
  const capital = sum(Object.values(closing))
  const subtotal = (...kinds: string[]) => sum(t.accounts.filter(a => kinds.includes(a.kind)).map(a => closing[a.id]))
  const beginning = sum([...Object.values(prior),opening])
  return {first:setting(t,'start'),start,end,income,expenses,opening,known,interest,beginning,
    capital:{capital,core:subtotal('primary'),savings:subtotal('primary','saving'),
      budget:subtotal('expense','free'),reserve:subtotal('reserve')},
    accounts:Object.fromEntries(t.accounts.map(a => [a.id,{...a,balance:closing[a.id]}])),
    goals:t.goals,plan:Object.fromEntries(plan),lines:Object.fromEntries(lines),
    expenses_by_account:Object.fromEntries(expensesByAccount),
    received:sum([income,known]),change:sum([capital,-beginning])}
}
export function closeMonths(t: Tables,current: string) {
  const existing = new Set(t.closures.map(row => row.month))
  for (let start = monthStart(setting(t,'start')); start < monthStart(current); start = monthStart(start,1)) {
    const month = start.slice(0,7)
    if (existing.has(month)) continue
    const end = shift(monthStart(start,1),-1)
    const closing = balances(t,end)
    const changes: Record<string,number> = Object.fromEntries(t.accounts
      .filter(a => a.kind === 'expense' && closing[a.id]).map(a => [a.id,-closing[a.id]]))
    let tx = null
    if (Object.keys(changes).length) {
      tx = 'close:'+month
      changes.reserve = -sum(Object.values(changes))
      post(t,tx,'closure',end,changes,month)
    }
    t.closures.push({month,tx})
    const leftovers = Object.fromEntries(Object.entries(changes).filter(([key,value]) => key !== 'reserve' && value < 0)
      .map(([key,value]) => [key,-value]))
    t.snapshots.push({period:month,revision:1,payload:JSON.stringify({...report(t,start,end),leftovers})})
  }
  for (let year = Number(setting(t,'start').slice(0,4)); year < Number(current.slice(0,4)); year++) {
    const period = String(year)
    if (!t.snapshots.some(s => s.period === period))
      t.snapshots.push({period,revision:1,payload:JSON.stringify(report(t,period+'-01-01',period+'-12-31'))})
  }
}
