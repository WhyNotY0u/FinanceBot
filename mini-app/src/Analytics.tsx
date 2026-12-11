import { useState } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { balances, monthStart, report, sum, type Tables } from './ledger'

const dateLabel = (day: string) => day.split('-').reverse().join('.')
export default function Analytics({t,day,display,hide}:{t:Tables;day:string;display:(value:number)=>string;hide:boolean}) {
  const [period,setPeriod] = useState('month')
  const start = period === 'month' ? monthStart(day) : period === 'year' ? day.slice(0,4)+'-01-01' : JSON.parse(t.settings.find(row => row.key==='start')!.value)
  const data = report(t,start,day)
  const points = [...new Set<string>([start,...t.transactions.map(tx => tx.day as string).filter(date => date >= start && date <= day),day])]
    .sort().map(date => ({date:dateLabel(date),total:sum(Object.values(balances(t,date)))}))
  return <><div className="spread"><h1>Аналитика</h1><select aria-label="Период" value={period} onChange={event => setPeriod(event.target.value)}><option value="month">Месяц</option><option value="year">Год</option><option value="all">Всё время</option></select></div>
    <section className="card chart"><h2>Динамика баланса</h2>{hide ? <p className="muted">Суммы скрыты</p> :
      <ResponsiveContainer width="100%" height={210}><AreaChart data={points}><defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#9678ff" stopOpacity={0.5}/><stop offset="100%" stopColor="#9678ff" stopOpacity={0}/></linearGradient></defs>
        <XAxis dataKey="date" minTickGap={32} tickFormatter={value => String(value).slice(0,5)} tick={{fontSize:11,fill:'var(--muted)'}}/>
        <Tooltip formatter={(value) => [display(Number(value)),'Баланс']} contentStyle={{background:'var(--card)',borderColor:'var(--line)',borderRadius:12}}/>
        <Area type="monotone" dataKey="total" stroke="#8d6bfa" strokeWidth={3} fill="url(#area)" activeDot={{r:5}}/>
      </AreaChart></ResponsiveContainer>}</section>
    <div className="accounts analytics-accounts">{[['Доходы',data.income],['Расходы',data.expenses],['Изменение',data.change],['Известные выплаты до учёта',data.known]].map(([label,value]) =>
      <article className="card account" key={label}><small>{label}</small><strong>{display(Number(value))}</strong></article>)}</div></>
}
