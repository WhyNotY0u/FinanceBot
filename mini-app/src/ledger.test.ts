import { describe, expect, it } from 'vitest'
import { Store, type Cloud } from './cloud'
import { allocations, applyOperation, balances, closeMonths, confirmPayment, report, reverse, schedule, tableNames, type Ledger, type Row, type Tables } from './ledger'

function fixture(): Ledger {
  const t: Tables = Object.fromEntries(tableNames.map(name => [name,[]]))
  t.settings.push({key:'start',value:'"2026-01-01"'})
  for (const [id,kind] of [['car','primary'],['food','expense'],['reserve','reserve']])
    t.accounts.push({id,name:id,kind,archived:0})
  t.plans.push({effective:'2026-01-01'})
  t.schedule.push({effective:'2026-01-01',kind:'salary',day:31,amount:100})
  t.plan_items.push({effective:'2026-01-01',kind:'salary',account:'car',amount:60},
    {effective:'2026-01-01',kind:'salary',account:'food',amount:40})
  t.calendar.push({day:'2026-01-30',working:0})
  return {format:1,tables:t}
}

describe('журнал выплат', () => {
  it('сдвигает выплату по календарю, применяет план и исключает повторное начисление', () => {
    const {tables:t} = fixture()
    schedule(t,'2026-01-31','2026-01-01')
    const payment = {...t.payments[0]}
    expect(payment.due).toBe('2026-01-29')
    expect(allocations(t,payment)).toEqual({car:60,food:40})
    confirmPayment(t,payment,'2026-01-29')
    expect(() => confirmPayment(t,payment,'2026-01-29')).toThrow('уже обработана')
    expect(t.transactions).toHaveLength(1)
    expect(balances(t)).toEqual({car:60,food:40,reserve:0})
    reverse(t,'reverse-1',t.transactions[0].id)
    expect(t.payments[0]).toMatchObject({status:'pending',attempt:1})
    expect(() => confirmPayment(t,payment,'2026-01-29')).toThrow()
    confirmPayment(t,{...t.payments[0]},'2026-01-30')
    expect(t.transactions.at(-1)?.id).toBe('pay:2026-01:salary:1')
    expect(report(t,'2026-01-01','2026-01-31').income).toBe(100)
  })

  it('сохраняет нулевую сумму перевода и закрывает остатки в резерв', () => {
    const {tables:t} = fixture()
    applyOperation(t,'income','income','2026-01-05',{food:100})
    applyOperation(t,'transfer','transfer','2026-01-06',{food:-10,car:10})
    closeMonths(t,'2026-02-01')
    closeMonths(t,'2026-02-01')
    expect(balances(t)).toEqual({car:10,food:0,reserve:90})
    expect(t.closures).toHaveLength(1)
    expect(t.snapshots).toHaveLength(1)
    expect(() => applyOperation(t,'expense','expense','2026-02-02',{food:-1})).toThrow('Недостаточно')
  })

  it('проверяет достаточность средств с учётом будущих проводок', () => {
    const {tables:t} = fixture()
    applyOperation(t,'income','income','2026-01-03',{food:100})
    applyOperation(t,'later','expense','2026-01-05',{food:-80})
    expect(() => applyOperation(t,'earlier','expense','2026-01-04',{food:-30})).toThrow('Недостаточно')
    expect(t.transactions.map((row:Row) => row.id)).toEqual(['income','later'])
  })
})

function memoryCloud() {
  const values = new Map<string,string>()
  let failHead = false
  const cloud: Cloud = {
    getItem(key,cb) { cb(null,values.get(key) ?? '') },
    getItems(keys,cb) { cb(null,Object.fromEntries(keys.map(key => [key,values.get(key) ?? '']))) },
    setItem(key,value,cb) {
      if (failHead && key === 'mf1_head') cb('failed',false)
      else { values.set(key,value); cb(null,true) }
    },
    getKeys(cb) { cb(null,[...values.keys()]) },
    removeItems(keys,cb) { keys.forEach(key => values.delete(key)); cb(null,true) },
  }
  return {values,store:new Store(cloud),breakSave:() => { failHead = true }}
}

describe('облачные версии', () => {
  it('обнаруживает устаревшую версию и восстанавливает предыдущую при повреждении', async () => {
    const {store,values} = memoryCloud()
    const first = await store.save(fixture(),await store.read())
    const next = fixture()
    applyOperation(next.tables,'income','income','2026-01-01',{reserve:10})
    const second = await store.save(next,first)
    await expect(store.save(fixture(),first)).rejects.toThrow('изменились')
    values.delete('mf1_rev_'+second.head!.current.id+'_0')
    const recovered = await store.read()
    expect(recovered.recovered).toBe(true)
    expect(recovered.ledger).toEqual(fixture())
    const restored = await store.save(recovered.ledger!,recovered)
    expect(restored.head!.previous).toEqual(first.head!.current)
    expect((await store.read()).recovered).toBeUndefined()
  })

  it('при отказе публикации версии возвращает ошибку и сохраняет текущий журнал', async () => {
    const {store,breakSave} = memoryCloud()
    const first = await store.save(fixture(),await store.read())
    breakSave()
    await expect(store.save(fixture(),first)).rejects.toThrow()
    expect((await store.read()).head).toEqual(first.head)
    await store.clean(first)
  })
})
