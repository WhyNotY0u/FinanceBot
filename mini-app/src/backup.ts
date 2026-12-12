import { checkLedger, type Ledger } from './ledger'

export function backupFile(ledger: Ledger, day: string) {
  const text = JSON.stringify(checkLedger(ledger))
  const name = 'myfinance-' + day + '.private.json'
  return {text, name, file: new File([text], name, {type:'application/json'})}
}

type SaveWindow = Window & {
  showSaveFilePicker?: (options: {suggestedName:string; types:{description:string; accept:Record<string,string[]>}[]}) => Promise<{
    createWritable(): Promise<{write(data:Blob):Promise<void>; close():Promise<void>}>
  }>
}

export async function saveBackup(file: File): Promise<'saved' | 'requested' | 'cancelled'> {
  const browser = window as SaveWindow
  if (browser.showSaveFilePicker) {
    try {
      const handle = await browser.showSaveFilePicker({suggestedName:file.name,
        types:[{description:'Резервная копия MyFinance',accept:{'application/json':['.json']}}]})
      const output = await handle.createWritable()
      await output.write(file)
      await output.close()
      return 'saved'
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled'
      throw Error('Не удалось сохранить файл. Используйте копирование JSON ниже.')
    }
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.appendChild(link)
  try { link.click() }
  finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url),60000)
  }
  return 'requested'
}
