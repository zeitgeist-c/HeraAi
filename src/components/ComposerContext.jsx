import { X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const ACTIONS = ['explain', 'summarize', 'translate', 'question']
const buttonClass = 'rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary disabled:opacity-50'

export default function ComposerContext({
  captures, selection, historyCount, includeHistory, onIncludeHistory,
  onRemoveCapture, onPageAction, onExcludeAttachment, onExcludeUrl,
  omittedCount, onRestoreOmitted,
  commands, commandInputTypes, preparedCommand, onPrepareCommand, onClearCommand, disabled,
  compatibilityWarning,
}) {
  const { t } = useTranslation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const prefix = 'chat.composer_context'
  const total = selection.attachments.length + selection.urls.length
  return (
    <>
      {captures.length > 0 && (
        <div className="max-h-40 space-y-2 overflow-y-auto border-b border-border/60 px-3 py-2" data-composer-scroll="true">
          {captures.map(capture => (
            <section key={capture.id} aria-label={t(`${prefix}.page`)} className="space-y-1.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate font-medium" title={capture.title || capture.url}>{capture.title || t(`${prefix}.page`)}</span>
                <button type="button" className="hera-icon-button h-6 w-6 shrink-0" onClick={() => onRemoveCapture(capture.id)} aria-label={t(`${prefix}.remove_page`)} disabled={disabled}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {capture.url && <div className="truncate text-muted-foreground" title={capture.url}>{capture.url}</div>}
              {capture.kind === 'page' && !capture.url && <p role="status" className="text-muted-foreground">{t('chat.generation_errors.url_private')}</p>}
              {capture.text && <blockquote className="line-clamp-2 border-l border-primary/50 pl-2">{capture.text}</blockquote>}
              {capture.truncated && <div className="text-muted-foreground">{t(`${prefix}.selection_truncated`)}</div>}
            </section>
          ))}
          {captures.some(capture => capture.text || capture.url) && <div className="flex flex-wrap gap-1.5">
            {ACTIONS.map(action => (
              <button type="button" key={action} className={buttonClass} onClick={() => onPageAction(action)} disabled={disabled}>{t(`${prefix}.${action}`)}</button>
            ))}
          </div>}
        </div>
      )}
      {(total > 0 || historyCount > 0 || commands.length > 0 || preparedCommand || compatibilityWarning || omittedCount > 0) && (
        <div className="space-y-1 border-b border-border/60 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
            {total > 0 && (
              <details className="min-w-0" onToggle={event => setDetailsOpen(event.currentTarget.open)}>
                <summary className="cursor-pointer">{t(`${prefix}.context`)} ({total})</summary>
                {detailsOpen && <ul className="mt-1 space-y-1">
                  {selection.attachments.map(attachment => (
                    <li key={attachment.id || attachment.name} className="flex items-center gap-2">
                      <span className="max-w-44 truncate" title={attachment.name}>{attachment.name}</span>
                      {attachment.id && <button type="button" className={buttonClass} disabled={disabled} onClick={() => onExcludeAttachment(attachment.id)} aria-label={t(`${prefix}.omit`, { item: attachment.name })}><X className="h-3 w-3" /></button>}
                    </li>
                  ))}
                  {selection.urls.map(url => (
                    <li key={url} className="flex items-center gap-2">
                      <span className="max-w-44 truncate" title={url}>{url}</span>
                      <button type="button" className={buttonClass} disabled={disabled} onClick={() => onExcludeUrl(url)} aria-label={t(`${prefix}.omit`, { item: url })}><X className="h-3 w-3" /></button>
                    </li>
                  ))}
                </ul>}
              </details>
            )}
            {historyCount > 0 && (
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={includeHistory} disabled={disabled} onChange={event => onIncludeHistory(event.target.checked)} />
                {t(`${prefix}.history`)} ({includeHistory ? historyCount : 0})
              </label>
            )}
            {omittedCount > 0 && <button type="button" className={buttonClass} disabled={disabled} onClick={onRestoreOmitted}>{t(`${prefix}.restore_omitted`)} ({omittedCount})</button>}
            {commands.length > 0 && (
              <details className="min-w-0">
                <summary className="cursor-pointer">{t('chat.quick_commands.title')}</summary>
                <ul className="mt-1 space-y-1">
                  {commands.map(command => {
                    const eligible = command.inputTypes.some(type => commandInputTypes.has(type))
                    return (
                      <li key={command.id}>
                        <button type="button" className={buttonClass} disabled={disabled || !eligible} onClick={() => onPrepareCommand(command)}>{command.title}</button>
                        {!eligible && <span className="ml-1 text-muted-foreground">{t('chat.quick_commands.incompatible')}</span>}
                      </li>
                    )
                  })}
                </ul>
              </details>
            )}
          </div>
          {preparedCommand && (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium">{preparedCommand.title}</div>
                <div className="line-clamp-2 whitespace-pre-wrap text-muted-foreground" title={preparedCommand.prompt}>{preparedCommand.prompt}</div>
              </div>
              <button type="button" className="hera-icon-button h-6 w-6 shrink-0" disabled={disabled} onClick={onClearCommand} aria-label={t(`${prefix}.clear_command`)}><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
          {compatibilityWarning && <p role="status" className="text-amber-600 dark:text-amber-300">{compatibilityWarning}</p>}
        </div>
      )}
    </>
  )
}
