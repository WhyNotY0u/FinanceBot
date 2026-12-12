import { describe, expect, it } from 'vitest'
import { balances, checkLedger, post, reverse, tableNames, type Ledger, type Tables } from './ledger'
import { canReverseSavings, saveSavingsOperation, savingsEntries, savingsHistory, savingsSummary } from './savings'

function fixture(): Ledger {
  const tables: Tables = Object.fromEntries(tableNames.map(name => [name,[]]))
  tables.settings.push({key:'start',value:'"2026-12-01"'})
  for (const id of ['apartment','car','travel','food','reserve','other-saving'])
    tables.accounts.push({id,name:id,kind:id==='reserve'?'reserve':id==='food'?'expense':'primary',archived:0})
  post(tables,'opening','opening','2026-12-01',{apartment:1000,car:200,travel:100,food:500,reserve:50,'other-saving':700})
  return {format:1,tables}
}

describe('только три накопления', () => {
  it('исключает остальные счета из итога и начальные деньги из прироста', () => {
    const ledger = fixture()
    const snapshot = structuredClone(ledger)
    expect(savingsSummary(ledger.tables,'2026-12-12')).toMatchObject({total:1300,change:0})
    savingsHistory(ledger.tables)
    expect(ledger).toEqual(snapshot)
  })
  it('сохраняет пополнение, снятие, перевод и сторно без изменения остальных счетов', () => {
    const ledger = fixture()
    const t = ledger.tables
    const snapshot = structuredClone(t.entries)
    saveSavingsOperation(t,'deposit','income','2026-12-12',{apartment:100},'Новая сумма')
    saveSavingsOperation(t,'withdraw','expense','2026-12-12',{travel:-20},'')
    saveSavingsOperation(t,'transfer','transfer','2026-12-12',{apartment:-40,car:40},'')
    expect(savingsSummary(t,'2026-12-12')).toMatchObject({total:1380,change:80})
    expect(balances(t)).toMatchObject({apartment:1060,car:240,travel:80,food:500,reserve:50,'other-saving':700})
    expect(t.entries.slice(0,snapshot.length)).toEqual(snapshot)
    expect(canReverseSavings(t,t.transactions.find(tx => tx.id==='deposit')!)).toBe(true)
    reverse(t,'reversal','deposit')
    expect(savingsSummary(t,'2026-12-12').total).toBe(1280)
    expect(checkLedger(JSON.parse(JSON.stringify(ledger)))).toEqual(ledger)
  })
  it('не допускает записи в скрытый счёт, ненулевой перевод и перерасход', () => {
    const {tables:t} = fixture()
    const before = structuredClone(t)
    for (const [kind,entries] of [['income',{food:1}],['transfer',{apartment:-1,car:2}],['expense',{travel:-101}],['income',{'other-saving':1}]] as const)
      expect(() => saveSavingsOperation(t,'invalid',kind,'2026-12-12',entries,'')).toThrow()
    expect(t).toEqual(before)
  })
  it('показывает только проводки накоплений из смешанной истории и запрещает отмену чужих проводок', () => {
    const {tables:t} = fixture()
    post(t,'food-only','expense','2026-12-10',{food:-50})
    post(t,'old-income','income','2026-12-11',{apartment:25,food:75})
    expect(savingsHistory(t).map(tx => tx.id)).toEqual(['old-income','opening'])
    expect(savingsEntries(t,'old-income')).toEqual([{tx:'old-income',account:'apartment',amount:25}])
    expect(canReverseSavings(t,t.transactions.find(tx => tx.id==='old-income')!)).toBe(false)
    expect(canReverseSavings(t,t.transactions[0])).toBe(false)
  })
  it('сохраняет исторический начальный остаток и не включает будущие операции в текущий итог', () => {
    const {tables:t} = fixture()
    saveSavingsOperation(t,'next-month','income','2027-01-01',{car:50},'')
    expect(savingsSummary(t,'2026-12-12')).toMatchObject({total:1300,change:0})
    expect(savingsSummary(t,'2027-01-05')).toMatchObject({total:1350,change:50})
  })
})
