import { useState, useEffect } from 'react'
import {
  Settings,
  Save,
  Sparkles,
  ArrowLeft,
  Loader2,
  Key,
  Eye,
  EyeOff,
  ChevronDown,
  ExternalLink,
  Pause,
  Play,
  Star,
  TestTube2,
  Trash2,
  Cloud,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import LanguagePicker from './LanguagePicker'
import { notifyError, notifySuccess } from '../lib/notify'
import i18n from '../i18n'
import { testKey } from '../lib/api'
import { getKeys, addKey, removeKey, setPrimary, getRawKey, updateKeyMetadata } from '../lib/keyManager'
import SyncPanel from './SyncPanel'
import QuickCommandSettings from './QuickCommandSettings'
import { HISTORY_RETENTION_OPTIONS, normalizeHistoryRetentionDays } from '../lib/historyRetention'
import { ROLE_PRESETS } from '../lib/rolePresets'


const KEY_PROVIDERS = [
  { id: 'gemini', keyUrl: 'https://aistudio.google.com/api-keys' },
  { id: 'openrouter', keyUrl: 'https://openrouter.ai/settings/keys' },
  { id: 'tavily', keyUrl: 'https://app.tavily.com/home' },
]

function computeStatus(key) {
  const now = Date.now()
  if (key.status === 'paused') return 'paused'
  if (key.status === 'invalid') return 'invalid'
  if (key.status === 'cooldown' && key.cooldownUntil && key.cooldownUntil > now) return 'rate_limited'
  if (key.lastErrorType === 'rate_limited' && key.cooldownUntil && key.cooldownUntil > now) return 'rate_limited'
  if (key.lastErrorType === 'quota_exceeded') return 'quota_exceeded'
  if (key.lastErrorType === 'invalid') return 'invalid'
  if (['network', 'timeout', 'model_unavailable', 'service_unavailable', 'billing_required', 'permission_denied'].includes(key.lastErrorType)) {
    return key.lastSuccessAt ? 'success' : 'pending'
  }
  if (key.lastErrorAt && (!key.lastSuccessAt || key.lastErrorAt > key.lastSuccessAt)) return 'pending'
  if (key.lastSuccessAt) return 'success'
  return 'pending'
}

function statusPillClasses(status) {
  if (status === 'success') return 'bg-green-500/10 text-green-500 border-green-500/20'
  if (status === 'rate_limited') return 'bg-amber-500/10 text-amber-500 border-amber-500/20'
  if (status === 'quota_exceeded') return 'bg-red-500/10 text-red-500 border-red-500/20'
  if (status === 'invalid') return 'bg-red-500/10 text-red-500 border-red-500/20'
  if (status === 'paused') return 'bg-slate-500/10 text-slate-500 border-slate-500/20'
  return 'bg-secondary text-muted-foreground border-border'
}

// The "last used" row shows date + time; without the time the key rotation
// within the same day could not be followed from the panel.
function formatLastUsed(value) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function friendlyTestMessage(t, errorType) {
  switch (errorType) {
    case 'invalid': return t('setup.keys.test_invalid')
    case 'quota': return t('setup.keys.test_quota')
    case 'rate_limit': return t('setup.keys.test_rate_limit')
    case 'network': return t('setup.keys.test_network')
    case 'timeout': return t('setup.keys.test_timeout')
    case 'model_unavailable': return t('setup.keys.test_model_unavailable')
    case 'service_unavailable': return t('setup.keys.test_service_unavailable')
    case 'billing_required': return t('setup.keys.test_billing_required')
    case 'permission_denied': return t('setup.keys.test_permission_denied')
    default: return t('setup.keys.test_unknown')
  }
}

function SettingsPanel({ onSave, currentConfig, onClose, currentModel, quickCommands, onQuickCommandsChange }) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState('api')

  const [theme, setTheme] = useState(currentConfig?.theme || 'system')
  const [customPrimaryColor, setCustomPrimaryColor] = useState(currentConfig?.customPrimaryColor || '#7c5cff')

  const [systemInstruction, setSystemInstruction] = useState(currentConfig?.systemInstruction || '')
  const [selectedLanguage, setSelectedLanguage] = useState(currentConfig?.language || 'en')
  const [showSources, setShowSources] = useState(currentConfig?.showSources === true)
  const [autoCleanHistoryDays, setAutoCleanHistoryDays] = useState(
    normalizeHistoryRetentionDays(currentConfig?.autoCleanHistoryDays),
  )
  const [apiKeyUsageMode, setApiKeyUsageMode] = useState(
    currentConfig?.apiKeyUsageMode === 'balanced_rotation' ? 'balanced_rotation' : 'primary',
  )

  const [geminiKeys, setGeminiKeys] = useState([])
  const [tavilyKeys, setTavilyKeys] = useState([])
  const [openRouterKeys, setOpenRouterKeys] = useState([])
  const [newGeminiKey, setNewGeminiKey] = useState('')
  const [newTavilyKey, setNewTavilyKey] = useState('')
  const [newOpenRouterKey, setNewOpenRouterKey] = useState('')
  const [newKeyLabels, setNewKeyLabels] = useState({
    gemini: '',
    tavily: '',
    openrouter: '',
  })
  const [testingKeyId, setTestingKeyId] = useState(null)
  const [testingAllProvider, setTestingAllProvider] = useState(null)
  const [showGeminiInput, setShowGeminiInput] = useState(false)
  const [showTavilyInput, setShowTavilyInput] = useState(false)
  const [showOpenRouterInput, setShowOpenRouterInput] = useState(false)
  const [expandedProviders, setExpandedProviders] = useState([])

  const handleLanguageChange = (langCode) => {
    setSelectedLanguage(langCode)
    i18n.changeLanguage(langCode)
    // The language choice is persisted without waiting for Save: when
    // storage is updated App's storage listener also refreshes
    // appConfig.language, so the old language does not come back on reopen.
    chrome.storage.local.set({ language: langCode })
  }

  useEffect(() => {
    async function load() {
      // If the vault is unreachable (e.g. IndexedDB is cut while the tab
      // closes) the UI must not crash: the list stays empty and the error
      // goes to the console.
      try {
        setGeminiKeys(await getKeys('gemini'))
        setTavilyKeys(await getKeys('tavily'))
        setOpenRouterKeys(await getKeys('openrouter'))
      } catch (error) {
        console.error('key_vault_load_failed', error)
      }
    }
    load()
  }, [])

  const refreshKeys = async (provider) => {
    try {
      if (provider === 'gemini') setGeminiKeys(await getKeys('gemini'))
      else if (provider === 'tavily') setTavilyKeys(await getKeys('tavily'))
      else if (provider === 'openrouter') setOpenRouterKeys(await getKeys('openrouter'))
    } catch (error) {
      console.error('key_vault_refresh_failed', error)
    }
  }

  const handleAddKey = async (provider) => {
    const rawKeys = {
      gemini: newGeminiKey,
      tavily: newTavilyKey,
      openrouter: newOpenRouterKey,
    }
    const rawKey = rawKeys[provider] || ''
    if (!rawKey.trim()) {
      notifyError(t('setup.keys.empty_error'))
      return
    }
    try {
      await addKey(provider, rawKey, { label: newKeyLabels[provider] })
      notifySuccess(t('setup.keys.add_success'))
      if (provider === 'gemini') setNewGeminiKey('')
      else if (provider === 'tavily') setNewTavilyKey('')
      else if (provider === 'openrouter') setNewOpenRouterKey('')
      setNewKeyLabels(current => ({ ...current, [provider]: '' }))
      await refreshKeys(provider)
    } catch (err) {
      if (err.message === 'key_duplicate_error') {
        notifyError(t('setup.keys.duplicate_error'))
      } else {
        notifyError(t('setup.keys.add_failed'))
      }
    }
  }

  const handleRemoveKey = async (provider, id) => {
    await removeKey(provider, id)
    notifySuccess(t('setup.keys.delete_success'))
    await refreshKeys(provider)
  }

  const handleSetPrimary = async (provider, id) => {
    await setPrimary(provider, id)
    await refreshKeys(provider)
  }

  const handleTogglePaused = async (provider, key) => {
    await updateKeyMetadata(provider, key.id, {
      status: key.status === 'paused' ? 'ready' : 'paused',
      ...(key.status === 'paused' ? { cooldownUntil: null, failCount: 0 } : {}),
    })
    await refreshKeys(provider)
  }

  const applyTestResult = async (provider, id, result) => {
    if (result.success) {
      await updateKeyMetadata(provider, id, {
        lastSuccessAt: Date.now(),
        lastErrorAt: null,
        lastErrorType: null,
        cooldownUntil: null,
        failCount: 0,
      })
    } else {
      const mappedType = result.errorType === 'rate_limit'
        ? 'rate_limited'
        : result.errorType === 'quota'
          ? 'quota_exceeded'
          : result.errorType || 'unknown'
      const updates = {
        lastErrorAt: Date.now(),
        lastErrorType: mappedType,
        failCount: 1,
      }
      if (result.errorType === 'rate_limit') {
        updates.cooldownUntil = Date.now() + 60000
      }
      await updateKeyMetadata(provider, id, updates)
    }
  }

  const handleTestKey = async (provider, id) => {
    const keyId = `${provider}:${id}`
    setTestingKeyId(keyId)
    try {
      const rawKey = await getRawKey(provider, id)
      if (!rawKey) {
        notifyError(t('setup.keys.test_failed'))
        return
      }
      const result = await testKey(provider, rawKey, currentModel)
      await applyTestResult(provider, id, result)
      await refreshKeys(provider)
      if (result.success) {
        notifySuccess(t('setup.keys.test_success'))
      } else {
        notifyError(friendlyTestMessage(t, result.errorType))
      }
    } catch {
      notifyError(t('setup.keys.test_failed'))
    } finally {
      setTestingKeyId(null)
    }
  }

  const handleTestAll = async (provider) => {
    const keysList = {
      gemini: geminiKeys,
      tavily: tavilyKeys,
      openrouter: openRouterKeys,
    }[provider] || []
    if (keysList.length === 0) return
    setTestingAllProvider(provider)
    try {
      for (const key of keysList) {
        const rawKey = await getRawKey(provider, key.id)
        if (!rawKey) continue
        try {
          const result = await testKey(provider, rawKey, currentModel)
          await applyTestResult(provider, key.id, result)
          await refreshKeys(provider)
        } catch {
          // ignore per-key surprise; leave the stored status alone
        }
      }
    } finally {
      setTestingAllProvider(null)
    }
  }

  const handleSave = () => {
    const newConfig = {
      theme,
      startupBehavior: currentConfig?.startupBehavior || 'resume',
      systemInstruction,
      customPrimaryColor,
      language: selectedLanguage,
      showSources,
      autoCleanHistoryDays: normalizeHistoryRetentionDays(autoCleanHistoryDays),
      apiKeyUsageMode,
    }

    chrome.storage.local.set(newConfig, () => {
      // A write error (e.g. quota) is not swallowed silently: otherwise it
      // would say "saved" while the setting stayed at the old value.
      if (chrome.runtime?.lastError) {
        console.error('Settings save failed', chrome.runtime.lastError)
        notifyError(t('setup.api.save_failed'))
        return
      }
      onSave(newConfig)
      notifySuccess(t('setup.api.saved_success'))
    })
  }

  const renderKeyRow = (provider, key) => {
    const status = computeStatus(key)
    const statusLabel = t(`setup.keys.status_${status}`)
    const testing = testingKeyId === `${provider}:${key.id}`
    const minutesAgo = key.lastErrorAt ? Math.max(0, Math.floor((Date.now() - key.lastErrorAt) / 60000)) : null
    const hasCooldown = key.cooldownUntil && key.cooldownUntil > Date.now()
    const cooldownRemainingMs = hasCooldown ? key.cooldownUntil - Date.now() : 0

    return (
      <div key={key.id} data-testid="api-key-row" className="rounded-lg border border-border/75 bg-gradient-to-r from-primary/[0.07] to-transparent px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Key className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span
            className={`min-w-0 flex-1 truncate text-xs text-foreground ${key.label ? 'font-semibold' : 'font-mono tracking-wide'}`}
            title={key.label || key.masked}
          >
            {key.label || key.masked}
          </span>
          {key.isPrimary && (
            <span className="shrink-0 rounded-full bg-gradient-to-r from-primary to-violet-500 px-1.5 py-0.5 text-[9px] font-semibold text-primary-foreground">
              {t('setup.keys.primary_badge')}
            </span>
          )}
          <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${statusPillClasses(status)}`}>
            {statusLabel}
          </span>
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-2 pl-5">
          <div className="min-w-0 flex-1 truncate text-[9px] text-muted-foreground">
            {key.label && <span className="font-mono">{key.masked}</span>}
            {key.lastUsedAt && <span>{key.label ? ' · ' : ''}{t('setup.keys.last_used')}: {formatLastUsed(key.lastUsedAt)}</span>}
            {hasCooldown && <span className="text-amber-500">{key.label || key.lastUsedAt ? ' · ' : ''}{cooldownRemainingMs < 120000 ? t('setup.keys.cooldown_remaining', { seconds: Math.max(1, Math.ceil(cooldownRemainingMs / 1000)) }) : t('setup.keys.cooldown_remaining_min', { minutes: Math.max(1, Math.ceil(cooldownRemainingMs / 60000)) })}</span>}
            {minutesAgo != null && <span>{key.label || key.lastUsedAt || hasCooldown ? ' · ' : ''}{t('setup.keys.last_error', { minutes: minutesAgo })}</span>}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={() => handleTestKey(provider, key.id)}
              disabled={testing || testingAllProvider === provider}
              aria-label={testing ? t('setup.keys.testing') : t('setup.keys.test_btn')}
              title={testing ? t('setup.keys.testing') : t('setup.keys.test_btn')}
              className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground hover:brightness-110 disabled:pointer-events-none disabled:opacity-45"
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <TestTube2 className="h-3.5 w-3.5" />}
              <span className="sr-only">{testing ? t('setup.keys.testing') : t('setup.keys.test_btn')}</span>
            </button>
            <button
              type="button"
              onClick={() => handleTogglePaused(provider, key)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-border/70 hover:bg-secondary/60"
              title={key.status === 'paused' ? t('setup.keys.resume') : t('setup.keys.pause')}
              aria-label={key.status === 'paused' ? t('setup.keys.resume') : t('setup.keys.pause')}
            >
              {key.status === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>
            {!key.isPrimary && (
              <button
                onClick={() => handleSetPrimary(provider, key.id)}
                aria-label={t('setup.keys.set_primary')}
                title={t('setup.keys.set_primary')}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-border/70 hover:bg-secondary/60"
              >
                <Star className="h-3.5 w-3.5" />
                <span className="sr-only">{t('setup.keys.set_primary')}</span>
              </button>
            )}
            <button
              onClick={() => handleRemoveKey(provider, key.id)}
              aria-label={t('setup.keys.delete_btn')}
              title={t('setup.keys.delete_btn')}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-destructive/30 text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="sr-only">{t('setup.keys.delete_btn')}</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  const renderKeySection = (provider) => {
    const providerConfig = KEY_PROVIDERS.find(item => item.id === provider)
    const providerState = {
      gemini: [geminiKeys, newGeminiKey, setNewGeminiKey, showGeminiInput, setShowGeminiInput],
      tavily: [tavilyKeys, newTavilyKey, setNewTavilyKey, showTavilyInput, setShowTavilyInput],
      openrouter: [openRouterKeys, newOpenRouterKey, setNewOpenRouterKey, showOpenRouterInput, setShowOpenRouterInput],
    }[provider]
    const [keysList, inputValue, setInputValue, showInput, setShowInput] = providerState
    const testingAll = testingAllProvider === provider
    const readyCount = keysList.filter(key => computeStatus(key) === 'success').length

    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border/75 bg-background/35 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wide text-muted-foreground">
            {t('setup.keys.new_key_title')}
          </span>
          <a
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            href={providerConfig.keyUrl}
            target="_blank"
            rel="noreferrer"
          >
            {t(`setup.keys.${provider}_key_link`)}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <input
          type="text"
          value={newKeyLabels[provider]}
          onChange={(event) => setNewKeyLabels(current => ({ ...current, [provider]: event.target.value }))}
          maxLength={60}
          placeholder={t('setup.keys.name_placeholder')}
          aria-label={t('setup.keys.name_label')}
          className="h-8 w-full rounded-lg border border-border/75 bg-background/50 px-3 text-xs text-foreground outline-none focus:border-primary/40 focus:ring-2 focus:ring-primary/20"
        />
        <div className="flex items-stretch gap-0 overflow-hidden rounded-lg border border-primary/30 focus-within:ring-2 focus-within:ring-primary/30">
          <div className="relative min-w-0 flex-1">
            <input
              type={showInput ? 'text' : 'password'}
              className="flex h-9 w-full border-0 bg-background/50 pl-3 pr-9 text-sm font-mono focus:outline-none"
              placeholder={t('setup.keys.add_placeholder')}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddKey(provider)}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              onClick={() => setShowInput(prev => !prev)}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground transition-colors"
              aria-label={showInput ? t('setup.keys.hide_key') : t('setup.keys.show_key')}
              title={showInput ? t('setup.keys.hide_key') : t('setup.keys.show_key')}
            >
              {showInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <button
            onClick={() => handleAddKey(provider)}
            className="shrink-0 bg-gradient-to-r from-primary to-violet-500 px-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 flex items-center gap-1.5"
          >
            {t('setup.keys.add_btn')}
          </button>
        </div>
        {keysList.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('setup.keys.no_keys')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t('setup.keys.summary', { total: keysList.length, ready: readyCount })}
              </span>
              <button
                onClick={() => handleTestAll(provider)}
                disabled={testingAll}
                className="h-7 px-2 bg-secondary/80 text-secondary-foreground rounded text-xs font-medium hover:bg-secondary flex items-center gap-1 disabled:opacity-50"
              >
                {testingAll ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                {testingAll ? t('setup.keys.testing') : t('setup.keys.test_all_btn')}
              </button>
            </div>
            <div
              data-testid={`${provider}-key-list`}
              className="flex max-h-64 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
            >
              {keysList.map((key) => renderKeyRow(provider, key))}
            </div>
          </div>
        )}
      </div>
    )
  }

  const renderProviderCard = (provider) => {
    const keysList = {
      gemini: geminiKeys,
      tavily: tavilyKeys,
      openrouter: openRouterKeys,
    }[provider] || []
    const isExpanded = expandedProviders.includes(provider)
    const headingId = `provider-heading-${provider}`
    const panelId = `provider-panel-${provider}`

    return (
      <section key={provider} className={`overflow-hidden rounded-xl border bg-background/35 transition-colors ${isExpanded ? 'border-primary/30 shadow-sm shadow-primary/10' : 'border-border/75'}`}>
        <button
          id={headingId}
          type="button"
          onClick={() => setExpandedProviders(current => current.includes(provider) ? current.filter(item => item !== provider) : [...current, provider])}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-secondary/45"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Key className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate text-xs font-semibold text-foreground">
              {t(`setup.keys.${provider}_section`)}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {keysList.length}
            </span>
            <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
          </span>
        </button>
        {isExpanded && (
          <div
            id={panelId}
            role="region"
            aria-labelledby={headingId}
            className="border-t border-border/70 p-3"
          >
            {renderKeySection(provider)}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="hera-panel flex h-full min-h-screen w-full flex-col bg-background text-foreground">
      <header className="hera-panel-header">
        <div className="flex min-w-0 items-center gap-2.5">
          {onClose ? (
            <button type="button" onClick={onClose} className="hera-icon-button -ml-1" aria-label={t('common.back')}>
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : (
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Settings className="h-4 w-4" />
            </span>
          )}
          <h1 className="hera-panel-title truncate">{t('setup.title')}</h1>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col gap-3 overflow-y-auto p-3 pb-8">
        <div className="flex shrink-0 rounded-xl border border-border/60 bg-secondary/55 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${activeTab === 'api' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Key className="h-3.5 w-3.5" /> {t('setup.tabs.api')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${activeTab === 'settings' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Sparkles className="h-3.5 w-3.5" /> {t('setup.tabs.general')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sync')}
            className={`flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors ${activeTab === 'sync' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Cloud className="h-3.5 w-3.5" /> {t('setup.tabs.sync')}
          </button>
        </div>

        <div className="hera-section-card min-h-[300px] shrink-0 p-3.5">
          {activeTab === 'api' && (
            <div className="hera-fade-in flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                {KEY_PROVIDERS.map(({ id }) => renderProviderCard(id))}
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="hera-fade-in flex flex-col gap-5">
              <div className="rounded-xl border border-primary/20 bg-primary/[0.05] p-3">
                <p className="text-xs font-semibold text-foreground">{t('setup.keys.usage_mode_title')}</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {[
                    ['primary', t('setup.keys.usage_mode_primary')],
                    ['balanced_rotation', t('setup.keys.usage_mode_balanced')],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setApiKeyUsageMode(value)}
                      aria-pressed={apiKeyUsageMode === value}
                      className={`min-h-10 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                        apiKeyUsageMode === value
                          ? 'border-primary/40 bg-primary/10 text-primary'
                          : 'border-border/70 bg-background/50 text-muted-foreground hover:bg-secondary/60'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  {t('setup.general.theme_title')}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'system', label: t('setup.general.theme_system') },
                    { id: 'light', label: t('setup.general.theme_light') },
                    { id: 'dark', label: t('setup.general.theme_dark') }
                  ].map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      className={`min-h-9 rounded-lg border px-1.5 text-[11px] font-medium transition-all ${theme === opt.id ? 'border-primary/35 bg-primary/10 text-primary' : 'border-border/80 hover:bg-secondary'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between rounded-xl border border-border/70 bg-secondary/35 p-2.5">
                  <span className="text-[11px] font-medium text-muted-foreground">{t('setup.general.accent_color')}</span>
                  <div className="flex items-center gap-1.5">
                    {['#7c5cff', '#2563eb', '#0f9f8f', '#e35d8f'].map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setCustomPrimaryColor(color)}
                        aria-label={`${t('setup.general.accent_color')} ${color}`}
                        className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-105 ${
                          customPrimaryColor === color ? 'border-foreground' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                    <input
                      type="color"
                      value={customPrimaryColor}
                      onChange={(event) => setCustomPrimaryColor(event.target.value)}
                      aria-label={t('setup.general.custom_accent_color')}
                      className="h-6 w-6 cursor-pointer overflow-hidden rounded-full border-0 bg-transparent p-0"
                    />
                  </div>
                </div>
              </div>

              <LanguagePicker
                value={selectedLanguage}
                onChange={handleLanguageChange}
              />

              <div className="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-secondary/35 p-3">
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-foreground">
                    {t('setup.general.sources_title')}
                  </span>
                  <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                    {t('setup.general.sources_description')}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showSources}
                  aria-label={t('setup.general.sources_title')}
                  onClick={() => setShowSources(value => !value)}
                  className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                    showSources
                      ? 'border-primary bg-primary'
                      : 'border-border bg-muted/80'
                  }`}
                >
                  <span
                    className={`pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200 ${
                      showSources ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-secondary/35 p-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <span className="block text-xs font-semibold text-foreground">
                      {t('setup.general.auto_clean_title')}
                    </span>
                    <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                      {t('setup.general.auto_clean_description')}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    data-testid="settings-auto-clean-switch"
                    aria-checked={autoCleanHistoryDays > 0}
                    aria-label={t('setup.general.auto_clean_title')}
                    onClick={() => setAutoCleanHistoryDays(current => current > 0 ? 0 : 30)}
                    className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                      autoCleanHistoryDays > 0
                        ? 'border-primary bg-primary'
                        : 'border-border bg-muted/80'
                    }`}
                  >
                    <span
                      className={`pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200 ${
                        autoCleanHistoryDays > 0 ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
                {autoCleanHistoryDays > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {HISTORY_RETENTION_OPTIONS.filter(days => days > 0).map(days => {
                      const isActive = autoCleanHistoryDays === days
                      return (
                        <button
                          key={days}
                          type="button"
                          data-testid={`settings-auto-clean-${days}`}
                          aria-pressed={isActive}
                          onClick={() => setAutoCleanHistoryDays(days)}
                          className={`min-h-8 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                            isActive
                              ? 'border-primary/40 bg-primary/15 text-primary'
                              : 'border-border/80 bg-background/50 text-muted-foreground hover:bg-secondary hover:text-foreground'
                          }`}
                        >
                          {t('chat.auto_clean.days', { count: days })}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  {t('setup.ai.system_prompt_title')}
                </label>
                <div data-testid="role-presets" className="flex flex-wrap gap-1.5">
                  {ROLE_PRESETS.map(preset => {
                    const presetPrompt = t(preset.promptKey)
                    const isActive = systemInstruction.trim() === presetPrompt.trim()
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`role-preset-${preset.id}`}
                        aria-pressed={isActive}
                        onClick={() => setSystemInstruction(presetPrompt)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          isActive
                            ? 'border-primary/40 bg-primary/15 text-primary'
                            : 'border-border/75 bg-background/60 text-muted-foreground hover:bg-secondary hover:text-foreground'
                        }`}
                      >
                        {t(preset.labelKey)}
                      </button>
                    )
                  })}
                </div>
                <textarea
                  data-testid="system-instruction-input"
                  value={systemInstruction}
                  onChange={(e) => setSystemInstruction(e.target.value)}
                  placeholder={t('setup.ai.system_prompt_placeholder')}
                  className="min-h-[90px] w-full resize-y rounded-xl border border-input bg-background/60 px-3 py-2.5 text-xs leading-relaxed"
                />
              </div>
              <QuickCommandSettings commands={quickCommands} onChange={onQuickCommandsChange} />
            </div>
          )}
          {activeTab === 'sync' && <SyncPanel />}
        </div>

        {activeTab !== 'sync' && <button
          type="button"
          onClick={handleSave}
          className="inline-flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-md shadow-primary/15 transition-all hover:brightness-105 active:scale-[0.99]"
        >
          <Save className="h-4 w-4" />
          {t('setup.api.save_btn')}
        </button>}
      </div>
    </div>
  )
}

export default SettingsPanel
