import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const PROVIDER_DOT = {
  gemini: 'bg-emerald-500',
  openrouter: 'bg-violet-500',
}

function ModelSelector({ selectedModel, selectedProvider: providerSelection, models, modelLabels, onModelChange }) {
  const { t } = useTranslation()
  const normalizedModels = (models || []).map(model => typeof model === 'string'
    ? { modelId: model, provider: 'gemini', label: modelLabels[model] || model }
    : model)

  const [open, setOpen] = useState(false)
  const selectedProvider = providerSelection || normalizedModels.find(model => model.modelId === selectedModel)?.provider
  const rootRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const selected = normalizedModels.find(model => model.modelId === selectedModel && model.provider === selectedProvider)
  const selectedLabel = selected?.label || modelLabels[selectedModel] || selectedModel
  const selectedDot = PROVIDER_DOT[selectedProvider] || 'bg-muted-foreground'

  const chooseModel = (modelId, provider) => {
    setOpen(false)
    if (modelId !== selectedModel || provider !== selectedProvider) onModelChange(modelId, provider)
  }

  return (
    <div ref={rootRef} className="group relative min-w-[132px] max-w-[170px]">
      <button
        type="button"
        data-testid="model-selector"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('chat.tooltips.model_selector')}
        title={t('chat.tooltips.model_selector')}
        onClick={() => setOpen(prev => !prev)}
        className="flex h-7 w-full items-center justify-between gap-1 truncate rounded-lg border border-border/70 bg-secondary/55 py-0 pl-2.5 pr-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary focus:outline-none focus:ring-2 focus:ring-primary/30"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          {selectedDot && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${selectedDot}`} />}
          <span className="min-w-0 flex-1 truncate">{selectedLabel}</span>
        </span>
        <ChevronDown className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={t('chat.tooltips.model_selector')}
          className="absolute bottom-full left-0 z-50 mb-1.5 max-h-72 w-48 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl shadow-black/10"
        >
          {normalizedModels.map(model => {
            const isSelected = model.modelId === selectedModel && model.provider === selectedProvider
            const dot = PROVIDER_DOT[model.provider] || 'bg-muted-foreground'
            return (
              <button
                key={model.key || model.modelId}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-model-id={model.modelId}
                onClick={() => chooseModel(model.modelId, model.provider)}
                className={`flex min-h-8 w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-secondary/60 ${isSelected ? 'font-semibold text-primary' : 'text-foreground'}`}
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
                  <span className="min-w-0 flex-1 truncate">
                    {model.label || modelLabels[model.modelId] || model.modelId}
                  </span>
                  {model.capabilities?.supportsImage === true && (
                    <span aria-hidden="true" className="shrink-0 text-[10px] leading-none">📷</span>
                  )}
                </span>
                {isSelected && <Check className="h-4 w-4 shrink-0" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default ModelSelector
