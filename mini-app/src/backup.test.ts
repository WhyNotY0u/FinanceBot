import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupFile, saveBackup } from './backup'
import { tableNames, type Ledger, type Tables } from './ledger'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

function fixture(): Ledger {
  const tables: Tables = Object.fromEntries(tableNames.map(name => [name,[]]))
  tables.settings.push({key:'start',value:'"2026-12-01"'})
  tables.accounts.push({id:'reserve',name:'Тестовый резерв',kind:'reserve'})
  tables.transactions.push({id:'opening-test',day:'2026-12-01',kind:'opening'})
  tables.entries.push({tx:'opening-test',account:'reserve',amount:123})
  return {format:1,tables}
}

describe('приватная резервная копия', () => {
  it('сохраняет весь журнал и кириллицу в JSON, пригодном для импорта', async () => {
    const ledger = fixture()
    const backup = backupFile(ledger,'2026-12-12')
    expect(backup.name).toBe('myfinance-2026-12-12.private.json')
    expect(JSON.parse(await backup.file.text())).toEqual(ledger)
    expect(await backup.file.text()).toBe(backup.text)
  })

  it('подтверждает сохранение только после записи и закрытия файла', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn().mockResolvedValue(undefined)
    const picker = vi.fn().mockResolvedValue({createWritable:async () => ({write,close})})
    vi.stubGlobal('window',{showSaveFilePicker:picker})
    const file = backupFile(fixture(),'2026-12-12').file
    await expect(saveBackup(file)).resolves.toBe('saved')
    expect(write).toHaveBeenCalledWith(file)
    expect(close).toHaveBeenCalledOnce()
    close.mockRejectedValueOnce(Error('disk full'))
    await expect(saveBackup(file)).rejects.toThrow('Не удалось сохранить файл')
  })

  it('при отмене диалога не начинает другое скачивание', async () => {
    const error = Object.assign(Error('cancelled'),{name:'AbortError'})
    vi.stubGlobal('window',{showSaveFilePicker:vi.fn().mockRejectedValue(error)})
    const create = vi.spyOn(URL,'createObjectURL')
    await expect(saveBackup(backupFile(fixture(),'2026-12-12').file)).resolves.toBe('cancelled')
    expect(create).not.toHaveBeenCalled()
  })

  it('в клиенте без диалога запрашивает скачивание и освобождает временный файл', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('window',{})
    const link = {href:'',download:'',click:vi.fn(),remove:vi.fn()}
    const append = vi.fn()
    vi.stubGlobal('document',{createElement:() => link,body:{appendChild:append}})
    vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test-backup')
    const revoke = vi.spyOn(URL,'revokeObjectURL').mockImplementation(() => {})
    const file = backupFile(fixture(),'2026-12-12').file
    await expect(saveBackup(file)).resolves.toBe('requested')
    expect(append).toHaveBeenCalledWith(link)
    expect(link.download).toBe(file.name)
    expect(link.click).toHaveBeenCalledOnce()
    expect(link.remove).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60000)
    expect(revoke).toHaveBeenCalledWith('blob:test-backup')
  })
})
