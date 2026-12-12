import { balances, incomeKinds, setting, shift, sum, type Tables } from '../ledger'

export const artForAccount = (id:string,kind?:string) => id==='apartment'?'house':id==='car'?'car':id==='travel'?'travel':id==='reserve'||kind==='saving'?'reserve':'gift'
export const asset = (name:string) => './wonderland/'+name+'.webp'
export const accountLabel = (name:string) => name.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u,'').trim() || name

export type Forecast = {status:'unset'|'achieved'|'insufficient'|'flat'|'estimated';days?:number;date?:string;observedDays?:number;net?:number}
export function forecastGoal(t:Tables,account:string,target:number|undefined,day:string): Forecast {
  if (!Number.isSafeInteger(target) || !target || target <= 0) return {status:'unset'}
  const current = balances(t,day)[account] ?? 0
  if (current >= target) return {status:'achieved'}
  const start = [String(setting(t,'start')),shift(day,-89)].sort().at(-1)!
  const observedDays = Math.floor((Date.parse(day)-Date.parse(start))/86400000)+1
  const txs = new Map(t.transactions.map(tx=>[tx.id,tx]))
  const reversed = new Set(t.transactions.filter(tx=>tx.reverses&&tx.day<=day).map(tx=>tx.reverses))
  const deposits = new Set<string>()
  let net = 0
  for (const entry of t.entries) {
    const tx = txs.get(entry.tx)
    if (entry.account !== account || !tx || tx.day < start || tx.day > day) continue
    const original = tx.reverses ? txs.get(tx.reverses) : tx
    if (!original || ![...incomeKinds,'expense'].includes(original.kind)) continue
    net = sum([net,entry.amount])
    if (!tx.reverses && !reversed.has(tx.id) && incomeKinds.includes(tx.kind) && entry.amount > 0) deposits.add(tx.day)
  }
  if (observedDays < 30 || deposits.size < 2) return {status:'insufficient',observedDays}
  if (net <= 0) return {status:'flat',observedDays,net}
  const days = Math.ceil((target-current)/(net/observedDays))
  if (!Number.isSafeInteger(days) || days > 36525) return {status:'flat',observedDays,net}
  return {status:'estimated',days,date:shift(day,days),observedDays,net}
}
export type SuccessEffect = {id:string;kind:string;from?:string;to?:string;goals:string[]}
export function committedEffect(before:Tables,after:Tables,kind:string,entries:Record<string,number>): SuccessEffect {
  const old = balances(before), current = balances(after)
  return {id:crypto.randomUUID(),kind,from:Object.keys(entries).find(key=>entries[key]<0),to:Object.keys(entries).find(key=>entries[key]>0),
    goals:after.goals.filter(goal=>Number.isSafeInteger(goal.target)&&goal.target>0&&(old[goal.account]??0)<goal.target&&(current[goal.account]??0)>=goal.target).map(goal=>goal.account)}
}
