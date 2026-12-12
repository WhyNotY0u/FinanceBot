import { describe, expect, it } from 'vitest'
import { balances, checkLedger, confirmPayment, post, reverse, shift, tableNames, type Tables } from '../ledger'
import { accountLabel, artForAccount, committedEffect, forecastGoal } from './model'
import { defaultAppearance, parseAppearance, particleBudget } from './preferences'
import { nextPetState, petImage } from './petState'

function tables():Tables {
  const t:Tables=Object.fromEntries(tableNames.map(key=>[key,[]]))
  t.settings.push({key:'start',value:'"2026-09-01"'})
  for(const id of ['apartment','car','travel','reserve','food'])t.accounts.push({id,name:id,kind:id==='reserve'?'reserve':'primary',archived:0})
  post(t,'opening','opening','2026-09-01',{apartment:100,car:50,travel:25})
  return t
}
describe('Wonderland preferences and pet',()=>{
  it('keeps sounds off by default and recovers corrupt settings',()=>{
    expect(parseAppearance(null)).toEqual(defaultAppearance)
    expect(parseAppearance('invalid')).toEqual(defaultAppearance)
    expect(parseAppearance('{"sounds":true,"snow":false,"intensity":"ultra","theme":"other"}')).toEqual({...defaultAppearance,sounds:true,snow:false})
    expect(parseAppearance(JSON.stringify({...defaultAppearance,theme:'standard',powerSave:true}))).toEqual({...defaultAppearance,theme:'standard',powerSave:true})
  })
  it('bounds snow on mobile and turns continuous particles off for power saving',()=>{
    expect(particleBudget({...defaultAppearance,intensity:'high'},390)).toBe(48)
    expect(particleBudget({...defaultAppearance,powerSave:true},1200)).toBe(0)
    expect(particleBudget({...defaultAppearance,animations:false},1200)).toBe(0)
  })
  it('uses raster poses and sleeps after inactivity',()=>{
    expect(nextPetState(0,46000,.2)).toBe('sleep')
    expect(nextPetState(0,1000,0)).toBe('blink')
    expect(nextPetState(0,1000,.99)).toBe('play')
    expect(petImage('ears')).toBe('attentive')
    expect(petImage('wake')).toBe('wake')
  })
  it('retains account names and maps every category to an existing illustration',()=>{
    expect(accountLabel('🚗 Бибика')).toBe('Бибика')
    expect(accountLabel('Капитал')).toBe('Капитал')
    expect(artForAccount('reserve')).toBe('reserve')
    expect(artForAccount('arbitrary-expense')).toBe('gift')
  })
})
describe('real-data goal forecast',()=>{
  it('never invents a target or projects from opening balances alone',()=>{
    const t=tables()
    expect(forecastGoal(t,'apartment',undefined,'2026-12-12').status).toBe('unset')
    expect(forecastGoal(t,'apartment',100,'2026-12-12').status).toBe('achieved')
    expect(forecastGoal(t,'apartment',200,'2026-12-12').status).toBe('insufficient')
  })
  it('uses net real contributions over the actual observed window and excludes transfers',()=>{
    const t=tables()
    post(t,'deposit-one','income','2026-10-01',{apartment:30})
    post(t,'deposit-two','income','2026-11-01',{apartment:30})
    post(t,'withdrawal','expense','2026-11-02',{apartment:-10})
    post(t,'internal','transfer','2026-11-03',{car:-20,apartment:20})
    const before=structuredClone(t)
    expect(forecastGoal(t,'apartment',320,'2026-12-12')).toEqual({status:'estimated',days:270,date:shift('2026-12-12',270),observedDays:90,net:50})
    expect(t).toEqual(before)
  })
  it('does not count reversed deposits as stable recurring savings',()=>{
    const t=tables()
    post(t,'one','income','2026-10-01',{apartment:30})
    post(t,'two','income','2026-11-01',{apartment:30})
    reverse(t,'undo','two')
    expect(forecastGoal(t,'apartment',300,'2026-12-12').status).toBe('insufficient')
  })
})
describe('visual reactions leave the ledger and payment rules intact',()=>{
  it('celebrates only a genuine crossing of an existing target',()=>{
    const before=tables();before.goals.push({account:'apartment',target:125})
    const after=structuredClone(before)
    post(after,'new','income','2026-12-12',{apartment:25})
    const snapshot=structuredClone(after)
    expect(committedEffect(before,after,'income',{apartment:25})).toMatchObject({kind:'income',to:'apartment',goals:['apartment']})
    expect(committedEffect(after,after,'income',{apartment:25}).goals).toEqual([])
    expect(after).toEqual(snapshot)
  })
  it('still confirms payment with its full original allocation exactly once',()=>{
    const t=tables()
    t.plans.push({effective:'2026-09-01'})
    t.schedule.push({effective:'2026-09-01',kind:'salary',day:12,amount:60})
    t.plan_items.push({effective:'2026-09-01',kind:'salary',account:'apartment',amount:40},{effective:'2026-09-01',kind:'salary',account:'food',amount:20})
    const p={id:'2026-12:salary',kind:'salary',nominal:'2026-12-12',due:'2026-12-11',effective:'2026-09-01',amount:60,attempt:0,status:'pending'}
    t.payments.push(p)
    const expected={...p},before=structuredClone(t)
    confirmPayment(t,expected,'2026-12-12')
    expect(balances(t)).toMatchObject({apartment:140,food:20})
    expect(()=>confirmPayment(t,expected,'2026-12-12')).toThrow()
    expect(committedEffect(before,t,'salary',{apartment:40,food:20}).kind).toBe('salary')
    expect(checkLedger({format:1,tables:t}).tables.payments[0].status).toBe('distributed')
  })
})
