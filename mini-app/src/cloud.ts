import { checkLedger, type Ledger } from './ledger'

export interface Cloud {
  getItem(key: string, cb: (error: string | null, value: string) => void): void
  setItem(key: string, value: string, cb: (error: string | null, ok: boolean) => void): void
  removeItems(keys: string[], cb: (error: string | null, ok: boolean) => void): void
  getItems(keys: string[], cb: (error: string | null, values: Record<string,string>) => void): void
  getKeys(cb: (error: string | null, keys: string[]) => void): void
}
export interface Telegram {
  isActive?: boolean
  CloudStorage?: Cloud
  initData: string
  colorScheme: 'light' | 'dark'
  ready(): void
  expand(): void
  onEvent(event: string, cb: () => void): void
  offEvent(event: string, cb: () => void): void
  HapticFeedback?: { impactOccurred(style: 'light'): void; notificationOccurred(type: 'success' | 'error'): void }
}
declare global { interface Window { Telegram?: { WebApp?: Telegram } } }
type Revision = { id: string; version: number; chunks: number; hash: string }
type Head = { current: Revision; previous: Revision | null }
export type State = { head: Head | null; ledger: Ledger | null; recovered?: boolean; damaged?: boolean }
const headKey = 'mf1_head'
const prefix = 'mf1_rev_'
const chunkSize = 3900
const maxChunks = 320

function request<T>(start: (cb: (error: string | null,value: T) => void) => void): Promise<T> {
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(() => reject(Error('Telegram не подтвердил ответ хранилища')),15000)
    start((error,value) => {
      clearTimeout(timeout)
      if (error) reject(Error('Telegram CloudStorage недоступно или переполнено'))
      else resolve(value)
    })
  })
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes),n => n.toString(16).padStart(2,'0')).join('')
}
function keys(rev: Revision) {
  if (!/^[a-f0-9-]{36}$/.test(rev.id) || !Number.isSafeInteger(rev.version) || rev.version < 1 ||
      !Number.isInteger(rev.chunks) || rev.chunks < 1 || rev.chunks > maxChunks || !/^[a-f0-9]{64}$/.test(rev.hash))
    throw Error('Некорректная версия облачных данных')
  return Array.from({length:rev.chunks},(_,i) => prefix+rev.id+'_'+i)
}
export class Store {
  constructor(private readonly cloud: Cloud) {}
  private async head(): Promise<Head | null> {
    const value = await request<string>(cb => this.cloud.getItem(headKey,cb))
    if (!value) return null
    const head = JSON.parse(value) as Head
    keys(head.current)
    if (head.previous) {
      keys(head.previous)
      if (head.previous.version >= head.current.version || head.previous.id === head.current.id)
        throw Error('Нарушена последовательность облачных версий')
    }
    return head
  }
  private async readRevision(rev: Revision) {
    const names = keys(rev)
    const batches = []
    for (let i = 0; i < names.length; i += 32) {
      batches.push(await request<Record<string,string>>(cb => this.cloud.getItems(names.slice(i,i+32),cb)))
    }
    const values = Object.assign({},...batches)
    const payload = names.map(key => values[key] ?? '').join('')
    if (await digest(payload) !== rev.hash) throw Error('Контрольная сумма облачной версии не совпала')
    return checkLedger(JSON.parse(payload))
  }
  async read(): Promise<State> {
    const head = await this.head()
    if (!head) return {head:null,ledger:null}
    try {
      return {head,ledger:await this.readRevision(head.current)}
    } catch {
      if (head.previous) {
        try { return {head,ledger:await this.readRevision(head.previous),recovered:true} }
        catch { return {head,ledger:null,damaged:true} }
      }
      return {head,ledger:null,damaged:true}
    }
  }
  private async assertVersion(expected: Head | null) {
    const actual = await this.head()
    if (actual?.current.id !== expected?.current.id || actual?.current.version !== expected?.current.version)
      throw Error('Данные изменились. Обновите экран и проверьте журнал')
  }
  async save(ledger: Ledger, expected: State): Promise<State> {
    await this.assertVersion(expected.head)
    checkLedger(ledger)
    const payload = JSON.stringify(ledger)
    const parts: string[] = []
    let part = ''
    for (const char of payload) {
      if (part.length + char.length > chunkSize) { parts.push(part); part = '' }
      part += char
    }
    parts.push(part)
    if (parts.length > maxChunks) throw Error('Журнал достиг лимита CloudStorage. Сохраните резервную копию')
    const current = {id:crypto.randomUUID(),version:(expected.head?.current.version ?? 0)+1,
      chunks:parts.length,hash:await digest(payload)}
    const names = keys(current)
    const previous = expected.damaged ? null :
      expected.recovered ? expected.head?.previous ?? null : expected.head?.current ?? null
    const head = {current,previous}
    const write = async (key: string,value: string) => {
      if (!await request<boolean>(cb => this.cloud.setItem(key,value,cb)))
        throw Error('Telegram отклонил запись')
    }
    for (const [i, key] of names.entries()) await write(key,parts[i])
    await this.readRevision(current)
    await this.assertVersion(expected.head)
    await write(headKey,JSON.stringify(head))
    await this.assertVersion(head)
    await this.readRevision(current)
    await this.assertVersion(head)
    const obsolete = [expected.head?.current,expected.head?.previous]
      .flatMap(rev => rev && rev.id !== previous?.id ? keys(rev) : [])
    for (let i = 0; i < obsolete.length; i += 32) {
      const batch = obsolete.slice(i,i+32)
      await request<boolean>(cb => this.cloud.removeItems(batch,cb)).catch(() => undefined)
    }
    return {head,ledger}
  }
  async clean(expected: State) {
    await this.assertVersion(expected.head)
    const keep = new Set([...(expected.head ? keys(expected.head.current) : []),
      ...(expected.head?.previous ? keys(expected.head.previous) : [])])
    const all = await request<string[]>(cb => this.cloud.getKeys(cb))
    await this.assertVersion(expected.head)
    const orphaned = all.filter(key => key.startsWith(prefix) && !keep.has(key))
    for (let i = 0; i < orphaned.length; i += 32) {
      await this.assertVersion(expected.head)
      if (!await request<boolean>(cb => this.cloud.removeItems(orphaned.slice(i,i+32),cb)))
        throw Error('Не удалось очистить незавершённые копии')
    }
  }
}
