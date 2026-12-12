import { applyOperation, balances, monthStart, shift, sum, type Row, type Tables } from './ledger'

export const dreams = [
  {id:'apartment',name:'Квартира',caption:'Место, где начинается своё',short:'Свой дом'},
  {id:'car',name:'Машина',caption:'Свобода выбирать маршрут',short:'Своя дорога'},
  {id:'travel',name:'Путешествия',caption:'Впереди — целый мир',short:'Новые горизонты'},
] as const
export type DreamId = typeof dreams[number]['id']
export const isDream = (id: string): id is DreamId => dreams.some(dream => dream.id === id)
export const dreamName = (id: string) => dreams.find(dream => dream.id === id)?.name ?? id
export const savingsEntries = (t: Tables, tx: string) => t.entries.filter(e => e.tx === tx && isDream(e.account))
export function savingsSummary(t: Tables, day: string) {
  const current = balances(t,day)
  const start = monthStart(day)
  const prior = balances(t,shift(start,-1))
  const opening = new Set(t.transactions.filter(tx => tx.kind === 'opening' && tx.day >= start && tx.day <= day).map(tx => tx.id))
  const initial = sum(t.entries.filter(e => isDream(e.account) && opening.has(e.tx)).map(e => e.amount))
  const total = sum(dreams.map(dream => current[dream.id] ?? 0))
  return {current,total,change:sum([total,-sum(dreams.map(dream => prior[dream.id] ?? 0)),-initial])}
}
export function savingsHistory(t: Tables) {
  const ids = new Set(t.entries.filter(e => isDream(e.account)).map(e => e.tx))
  return t.transactions.filter(tx => ids.has(tx.id)).sort((a,b) => b.day.localeCompare(a.day) || String(b.created ?? '').localeCompare(String(a.created ?? '')))
}
export function canReverseSavings(t: Tables, tx: Row) {
  return ['income','expense','transfer','bonus','gift','interest','correction'].includes(tx.kind) &&
    t.entries.filter(e => e.tx === tx.id).every(e => isDream(e.account)) && !t.transactions.some(row => row.reverses === tx.id)
}
export function saveSavingsOperation(t: Tables,id: string,kind: string,day: string,entries: Record<string,number>,note: string) {
  const values = Object.values(entries)
  if (!['income','expense','transfer'].includes(kind) || !Object.keys(entries).every(isDream) ||
      values.some(value => !Number.isSafeInteger(value) || value === 0 || Math.abs(value) > 10**14) ||
      (kind === 'transfer' ? values.length !== 2 || sum(values) !== 0 : values.length !== 1))
    throw Error('Выберите накопление и проверьте сумму')
  applyOperation(t,id,kind,day,entries,note)
}
