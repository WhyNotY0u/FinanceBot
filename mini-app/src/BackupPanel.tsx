import { useMemo, useRef, useState } from 'react'
import { backupFile, saveBackup } from './backup'
import type { Ledger } from './ledger'

export function BackupPanel({ledger,day}:{ledger:Ledger;day:string}) {
  const backup = useMemo(() => backupFile(ledger,day),[ledger,day])
  const [busy,setBusy] = useState(false)
  const [status,setStatus] = useState('')
  const [error,setError] = useState('')
  const [showText,setShowText] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  let canShare = false
  try { canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({files:[backup.file]}) }
  catch { /* The client may block the native share menu. */ }

  async function perform(action:()=>Promise<string>) {
    setBusy(true)
    setStatus('')
    setError('')
    try { setStatus(await action()) }
    catch (error) { setError(error instanceof Error ? error.message : 'Не удалось сохранить копию') }
    finally { setBusy(false) }
  }

  return <>
    <h2>Резервная копия</h2>
    <p className="muted">{backup.name}. Содержит весь журнал. Храните файл приватно.</p>
    <button className="primary" disabled={busy} onClick={() => void perform(async () => {
      const result = await saveBackup(backup.file)
      return result === 'saved' ? 'Файл сохранён.' : result === 'cancelled' ? 'Сохранение отменено.' :
        'Скачивание запрошено. Проверьте папку загрузок. Если файла нет, используйте копирование JSON ниже.'
    })}>Сохранить файл</button>
    {canShare && <button className="subtle" disabled={busy} onClick={() => void perform(async () => {
      try { await navigator.share({files:[backup.file]}); return 'Окно передачи файла закрыто. Проверьте выбранное место сохранения.' }
      catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return 'Передача файла отменена.'
        throw Error('Не удалось передать файл. Используйте копирование JSON ниже.')
      }
    })}>Поделиться файлом</button>}
    <button className="subtle" disabled={busy} onClick={() => {
      setShowText(true)
      void perform(async () => {
        try {
          await navigator.clipboard.writeText(backup.text)
          return 'JSON скопирован. Вставьте его в Блокнот и сохраните в UTF-8 с указанным выше именем. Тип файла: «Все файлы».'
        } catch {
          return 'Автоматическое копирование недоступно. Нажмите «Выделить весь JSON», затем Ctrl+C. Вставьте в Блокнот и сохраните в UTF-8 с указанным выше именем; тип файла «Все файлы».'
        }
      })
    }}>Скопировать JSON</button>
    {status && <p role="status">{status}</p>}
    {error && <p className="warning" role="alert">{error}</p>}
    {showText && <>
      <label>Полный JSON резервной копии
        <textarea className="backup-json" ref={text} readOnly spellCheck={false} value={backup.text}/>
      </label>
      <button className="subtle" onClick={() => { text.current?.focus(); text.current?.select() }}>Выделить весь JSON</button>
    </>}
  </>
}
