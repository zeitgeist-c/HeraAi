import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../lib/notify'
import {
  normalizeQuickCommands, QUICK_COMMANDS_KEY, QUICK_COMMAND_INPUT_TYPES,
  QUICK_COMMAND_PROMPT_LIMIT, QUICK_COMMAND_TITLE_LIMIT, saveQuickCommand,
} from '../lib/quickCommands'

const EMPTY_DRAFT = { title: '', prompt: '', inputTypes: ['text'] }
const fieldClass = 'block w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs'
const buttonClass = 'rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary disabled:opacity-50'

export default function QuickCommandSettings({ commands = [], onChange }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const label = name => t(`chat.quick_commands.${name}`)

  async function mutate(update, clearDraft = false) {
    setBusy(true)
    setFormError('')
    try {
      const write = async () => {
        const stored = await chrome.storage.local.get([QUICK_COMMANDS_KEY])
        const next = update(normalizeQuickCommands(stored?.[QUICK_COMMANDS_KEY]))
        await chrome.storage.local.set({ [QUICK_COMMANDS_KEY]: next })
        onChange?.(next)
      }
      if (navigator.locks?.request) await navigator.locks.request('heraai-quick-commands', write)
      else await write()
      if (clearDraft) setDraft(EMPTY_DRAFT)
    } catch (error) {
      if (error.message?.startsWith('quick_command_')) setFormError(label(error.message))
      else notifyError(label('write_error'))
    } finally {
      setBusy(false)
    }
  }

  const move = (id, offset) => mutate(current => {
    const index = current.findIndex(command => command.id === id)
    const target = index + offset
    if (index < 0 || target < 0 || target >= current.length) return current
    const next = [...current]
    next[index] = current[target]
    next[target] = current[index]
    return next
  })

  return (
    <section aria-label={label('title')} className="space-y-3 rounded-xl border border-border/70 p-3">
      <h2 className="text-xs font-semibold">{label('title')}</h2>
      {commands.length > 0 && (
        <ul className="space-y-2">
          {commands.map((command, index) => (
            <li key={command.id} className="min-w-0 rounded-lg bg-secondary/40 p-2">
              <p className="truncate text-xs font-medium">{command.title}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <button type="button" className={buttonClass} disabled={busy} onClick={() => { setDraft(command); setFormError('') }}>{label('edit')}</button>
                <button type="button" className={buttonClass} disabled={busy || index === 0} onClick={() => void move(command.id, -1)}>{label('up')}</button>
                <button type="button" className={buttonClass} disabled={busy || index === commands.length - 1} onClick={() => void move(command.id, 1)}>{label('down')}</button>
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void mutate(current => current.filter(entry => entry.id !== command.id), draft.id === command.id)}>{label('delete')}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); void mutate(current => saveQuickCommand(current, draft), true) }}>
        <label className="block text-xs">{label('name')}<input className={fieldClass} value={draft.title} maxLength={QUICK_COMMAND_TITLE_LIMIT} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label className="block text-xs">{label('prompt')}<textarea className={fieldClass} value={draft.prompt} rows={3} maxLength={QUICK_COMMAND_PROMPT_LIMIT} onChange={event => setDraft({ ...draft, prompt: event.target.value })} /></label>
        <fieldset className="text-xs">
          <legend>{label('inputs')}</legend>
          <div className="flex flex-wrap gap-2">
            {QUICK_COMMAND_INPUT_TYPES.map(type => (
              <label key={type} className="flex items-center gap-1">
                <input type="checkbox" checked={draft.inputTypes.includes(type)} onChange={() => setDraft({
                  ...draft,
                  inputTypes: draft.inputTypes.includes(type) ? draft.inputTypes.filter(value => value !== type) : [...draft.inputTypes, type],
                })} />
                {label(type)}
              </label>
            ))}
          </div>
        </fieldset>
        {formError && <p role="alert" className="text-xs text-destructive">{formError}</p>}
        <div className="flex gap-2">
          <button type="submit" className={buttonClass} disabled={busy}>{label(draft.id ? 'save_changes' : 'add')}</button>
          {draft.id && <button type="button" className={buttonClass} disabled={busy} onClick={() => { setDraft(EMPTY_DRAFT); setFormError('') }}>{t('common.cancel')}</button>}
        </div>
      </form>
    </section>
  )
}
