import { OPENROUTER_MODEL_IDS, getOpenRouterCandidates, getOpenRouterFallbackModel, modelAllowsKey } from './models'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
// Every OpenRouter request targets a model from the shared catalog. The
// provider's own `openrouter/free` router is deliberately NOT used: it picks
// a model on its own and the UI then showed ids this system never offered.
export const OPENROUTER_MODEL = OPENROUTER_MODEL_IDS[0] || 'nvidia/nemotron-3.5-lightning:free'

const REQUEST_TIMEOUT_MS = 180_000
const STREAM_IDLE_TIMEOUT_MS = 180_000

// A catalog OpenRouter model falls back to the next catalog model when it
// fails before producing content, so transient failures never duplicate a
// partial answer and the fallback can never leave the system.
const OPENROUTER_MODEL_FALLBACKABLE = new Set([
  'model_unavailable',
  'rate_limited',
  'quota_exceeded',
  'service_unavailable',
  'network_error',
  'timeout',
  'empty_response',
  'generation_failed',
])

function createAbortError() {
  const error = new Error('Request aborted')
  error.name = 'AbortError'
  return error
}

function createProviderError(code, message, status = 0) {
  const error = new Error(message || code)
  error.code = code
  error.status = status
  return error
}

function validKeys(keys) {
  return (keys || []).filter(entry => entry?.key?.trim())
}

function providerErrorCode(status, message = '') {
  const normalized = String(message).toLowerCase()
  if (status === 401 || normalized.includes('invalid api key') || normalized.includes('unauthorized')) return 'api_key_invalid'
  if (status === 403 || normalized.includes('permission')) return 'permission_denied'
  if (status === 404 || normalized.includes('model') && normalized.includes('not found')) return 'model_unavailable'
  if (status === 429 || normalized.includes('rate limit') || normalized.includes('too many requests')) return 'rate_limited'
  if (status === 402 || normalized.includes('quota') || normalized.includes('usage limit') || normalized.includes('insufficient')) return 'quota_exceeded'
  if (status === 408 || status === 504 || normalized.includes('timeout')) return 'timeout'
  if (status === 400 || status === 422) return 'invalid_request'
  if (status >= 500) return 'service_unavailable'
  return 'generation_failed'
}

function keyStatusForCode(code) {
  if (code === 'rate_limited') return 'cooldown'
  if (code === 'quota_exceeded') return 'quota_exceeded'
  if (code === 'api_key_invalid') return 'error'
  if (code === 'network_error') return 'network'
  return null
}

function normalizeOpenRouterModelId(id) {
  return String(id || '')
    .trim()
    .toLowerCase()
    .replace(/:free$/, '')
    .replace(/-\d{8}$/, '')
}

function isSameOpenRouterModel(requested, resolved) {
  const left = normalizeOpenRouterModelId(requested)
  const right = normalizeOpenRouterModelId(resolved)
  return Boolean(left && right && left === right)
}

async function errorFromResponse(response) {
  let message = ''
  try {
    const body = await response.json()
    const baseMessage = body?.error?.message || body?.error || body?.message || ''
    const metadata = body?.error?.metadata
    const rawDetail = typeof metadata?.raw === 'string' ? metadata.raw.trim() : ''
    const providerName = typeof metadata?.provider_name === 'string' ? metadata.provider_name.trim() : ''
    const extra = [providerName && `provider=${providerName}`, rawDetail && `raw=${rawDetail}`].filter(Boolean).join(', ')
    message = [typeof baseMessage === 'string' ? baseMessage.trim() : String(baseMessage || ''), extra]
      .filter(Boolean)
      .join(' | ')
  } catch (_error) {
    try {
      message = await response.text()
    } catch (_readError) {
      message = ''
    }
  }
  const code = providerErrorCode(response.status, message)
  return createProviderError(code, message || `HTTP ${response.status}`, response.status)
}

async function fetchWithTimeout(url, options, parentSignal, { readJson = false } = {}) {
  if (parentSignal?.aborted) throw createAbortError()
  const controller = new AbortController()
  let timedOut = false
  const handleAbort = () => controller.abort()
  parentSignal?.addEventListener('abort', handleAbort, { once: true })
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    // Only a successful SSE response hands timing over to the per-read timer.
    if (!response.ok) throw await errorFromResponse(response)
    const data = readJson ? await response.json() : undefined
    return {
      response,
      data,
      abort: () => controller.abort(),
      cleanup: () => parentSignal?.removeEventListener('abort', handleAbort),
    }
  } catch (error) {
    parentSignal?.removeEventListener('abort', handleAbort)
    if (parentSignal?.aborted) throw createAbortError()
    if (timedOut || error?.name === 'AbortError') throw createProviderError('timeout', 'Request timeout')
    if (error?.status && error?.code) throw error
    throw createProviderError('network_error', error?.message || 'Network error')
  } finally {
    clearTimeout(timeoutId)
  }
}

function readStreamChunk(reader, signal, abort) {
  if (signal?.aborted) return Promise.reject(createAbortError())
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      clearTimeout(timeoutId)
      signal?.removeEventListener('abort', handleAbort)
      callback(value)
    }
    const handleAbort = () => finish(reject, createAbortError())
    const timeoutId = setTimeout(() => {
      abort?.()
      finish(reject, createProviderError('timeout', 'Response stream timed out'))
    }, STREAM_IDLE_TIMEOUT_MS)
    signal?.addEventListener('abort', handleAbort, { once: true })
    reader.read().then(
      value => finish(resolve, value),
      error => finish(reject, error),
    )
  })
}

function attachmentText(attachment) {
  if (typeof attachment?.modelText !== 'string' || !attachment.modelText.trim()) return ''
  const name = String(attachment.name || 'attachment')
  return `--- BEGIN FILE: ${name} ---\n${attachment.modelText.trim()}\n--- END FILE: ${name} ---`
}

// Date-history refs (without data) must not block the request; only the
// payload that is really sent (data/modelText) triggers the provider
// restriction.
function attachmentCarriesPayload(attachment) {
  return Boolean(attachment?.data || attachment?.modelText)
}

function assertNoPdf(attachments) {
  if ((attachments || []).some(attachment => attachment?.mimeType === 'application/pdf' && attachmentCarriesPayload(attachment))) {
    throw createProviderError('pdf_requires_gemini', 'PDF attachments require Gemini')
  }
}

// Ic rol ('user' | 'model') -> OpenAI uyumlu sohbet rolu. Gemini donusturucu
// 'model' rolunu korur; yalniz OpenRouter donusturucu kullanir.
function toExternalChatRole(role) {
  return role === 'model' ? 'assistant' : 'user'
}

function toOpenRouterMessages(messages, systemInstruction, fallbackImage = null) {
  const result = []
  if (systemInstruction?.trim()) result.push({ role: 'system', content: systemInstruction.trim() })
  const conversation = Array.isArray(messages) ? messages : []
  const lastUserIndex = conversation.findLastIndex(message => message?.role === 'user')
  let hasUserContent = false
  for (const [index, message] of conversation.entries()) {
    if (!message || !['user', 'model'].includes(message.role)) continue
    if (message.role === 'model' && !hasUserContent) continue
    const attachments = Array.isArray(message.attachments) ? [...message.attachments] : []
    if (index === lastUserIndex && fallbackImage && !attachments.some(item => item?.mimeType?.startsWith('image/') && item.data)) {
      attachments.push({ name: 'image.png', mimeType: 'image/png', data: fallbackImage })
    }
    assertNoPdf(attachments)
    const parts = []
    const content = typeof message.content === 'string' ? message.content.trim() : ''
    if (content) parts.push({ type: 'text', text: content })
    for (const attachment of attachments) {
      const text = attachmentText(attachment)
      if (text) parts.push({ type: 'text', text })
      if (attachment?.mimeType?.startsWith('image/') && attachment.data) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${attachment.mimeType};base64,${attachment.data}` },
        })
      }
    }
    if (parts.length === 0) continue
    if (message.role === 'user') hasUserContent = true
    result.push({
      role: toExternalChatRole(message.role),
      content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts,
    })
  }
  return result
}

function parseSseEvent(rawEvent) {
  const dataLines = rawEvent.split(/\r?\n/)
    .filter(line => line.startsWith('data:'))
    .map(line => line.slice(5).trimStart())
  return dataLines.join('\n').trim()
}

async function* streamOpenRouterRequest(messages, options, key, signal, fallbackImage, modelId) {
  const requestModel = modelId || OPENROUTER_MODEL
  const request = await fetchWithTimeout(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://heraai.app',
      'X-Title': 'HeraAi',
      'X-OpenRouter-Title': 'HeraAi',
    },
    body: JSON.stringify({
      model: requestModel,
      messages: toOpenRouterMessages(messages, options.systemInstruction, fallbackImage),
      stream: true,
    }),
  }, signal)

  try {
    if (!request.response.body?.getReader) throw createProviderError('network_error', 'Streaming response is unavailable')
    const reader = request.response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let resolvedModel = null

    const consumeEvent = function* (payload) {
      if (!payload || payload === '[DONE]') return
      let data
      try {
        data = JSON.parse(payload)
      } catch (_error) {
        throw createProviderError('generation_failed', 'Invalid OpenRouter stream event')
      }
      if (data.error) {
        const message = data.error?.message || String(data.error)
        throw createProviderError(providerErrorCode(Number(data.error?.code || 0), message), message)
      }
      if (data.model) {
        const normalizedResolved = isSameOpenRouterModel(requestModel, data.model)
          ? requestModel
          : data.model
        if (normalizedResolved !== resolvedModel) {
          resolvedModel = normalizedResolved
          yield { event: 'model_resolved', data: { provider: 'openrouter', requestedModel: requestModel, resolvedModel } }
        }
      }
      const choice = data.choices?.[0]
      if (choice?.finish_reason === 'error') throw createProviderError('generation_failed', 'OpenRouter stream failed')
      const text = typeof choice?.delta?.content === 'string' ? choice.delta.content : ''
      if (text) yield { event: 'chunk', data: { text } }
    }

    while (true) {
      const { value, done } = await readStreamChunk(reader, signal, request.abort)
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop() || ''
      for (const rawEvent of events) {
        const payload = parseSseEvent(rawEvent)
        if (payload === '[DONE]') return
        yield* consumeEvent(payload)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) yield* consumeEvent(parseSseEvent(buffer))
  } finally {
    request.abort()
    request.cleanup()
  }
}

function requestCarriesImage(messages, fallbackImage) {
  if (fallbackImage) return true
  return (Array.isArray(messages) ? messages : []).some(message => (
    Array.isArray(message?.attachments)
    && message.attachments.some(attachment => attachment?.mimeType?.startsWith('image/') && attachment.data)
  ))
}

function buildOpenRouterModelAttempts(requestedModel, messages, fallbackImage) {
  const options = { hasImage: requestCarriesImage(messages, fallbackImage) }
  const candidates = getOpenRouterCandidates(options)
  if (!candidates.includes(requestedModel)) return candidates.slice(0, 2)
  const fallback = getOpenRouterFallbackModel(requestedModel, options)
  return fallback ? [requestedModel, fallback] : [requestedModel]
}

export async function* streamRemoteProvider(provider, messages, options = {}, keys = [], signal, fallbackImage = null, model = null) {
  const entries = validKeys(keys)
  if (entries.length === 0) {
    yield { event: 'error', data: { code: 'api_key_missing' } }
    return
  }

  const requestedModel = String(model || '').trim() || OPENROUTER_MODEL
  const modelAttempts = buildOpenRouterModelAttempts(requestedModel, messages, fallbackImage)
  if (!modelAttempts.length) {
    yield { event: 'error', data: { code: 'model_unavailable' } }
    return
  }
  let lastError = createProviderError('generation_failed', 'Generation failed')
  for (const [attemptIndex, attemptModel] of modelAttempts.entries()) {
    let attemptHadContent = false
    for (const entry of entries) {
    if (!modelAllowsKey(attemptModel, provider, entry.id)) continue
    let hasContent = false
    let pendingModelEvent = null
    try {
      const stream = streamOpenRouterRequest(messages, options, entry.key.trim(), signal, fallbackImage, attemptModel)
      for await (const event of stream) {
        if (signal?.aborted) throw createAbortError()
        if (event.event === 'model_resolved') {
          if (hasContent) yield event
          else pendingModelEvent = event
          continue
        }
        if (event.event === 'chunk' && event.data?.text) {
          if (!hasContent) {
            hasContent = true
            attemptHadContent = true
            if (pendingModelEvent) yield pendingModelEvent
            if (signal?.aborted) throw createAbortError()
            yield { event: 'key_status', data: { provider, keyId: entry.id, status: 'success' } }
            if (signal?.aborted) throw createAbortError()
          }
          yield event
        }
      }
      if (signal?.aborted) throw createAbortError()
      if (!hasContent) throw createProviderError('empty_response', 'Provider returned an empty response')
      return
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw createAbortError()
      lastError = error?.code ? error : createProviderError('network_error', error?.message || 'Network error')
      console.warn('OpenRouter request failed', {
        model: attemptModel,
        code: lastError.code,
        status: lastError.status || 0,
        message: lastError.message || '',
      })
      const status = keyStatusForCode(lastError.code)
      if (status) yield { event: 'key_status', data: { provider, keyId: entry.id, status } }
      const retryableKeyFailure = [
        'api_key_invalid',
        'permission_denied',
        'model_unavailable',
        'rate_limited',
        'quota_exceeded',
        'network_error',
        'timeout',
        'service_unavailable',
      ].includes(lastError.code)
      if (hasContent || !retryableKeyFailure) break
    }
  }
    const isLastAttempt = attemptIndex === modelAttempts.length - 1
    if (attemptHadContent || isLastAttempt || !OPENROUTER_MODEL_FALLBACKABLE.has(lastError.code)) break
    yield {
      event: 'model_resolved',
      data: { provider: 'openrouter', requestedModel, resolvedModel: modelAttempts[attemptIndex + 1] },
    }
  }

  yield { event: 'error', data: { code: lastError.code || 'generation_failed' } }
}

// Key validation must not spend quota or burn rate-limit budget: GET
// /auth/key only checks the key itself, unlike a chat completion.
export async function testOpenRouterKey(key) {
  try {
    const request = await fetchWithTimeout(`${OPENROUTER_BASE_URL}/auth/key`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${String(key || '').trim()}`,
        'HTTP-Referer': 'https://heraai.app',
        'X-Title': 'HeraAi',
        'X-OpenRouter-Title': 'HeraAi',
      },
    }, undefined, { readJson: true })
    try {
      const { data } = request
      // Unknown shapes must never mark a working key invalid or rate-limited.
      if (!data || typeof data !== 'object' || typeof data.data === 'undefined') {
        throw createProviderError('invalid_response', 'Invalid OpenRouter key check response')
      }
      return { success: true, provider: 'openrouter' }
    } finally {
      request.cleanup()
    }
  } catch (error) {
    return { success: false, provider: 'openrouter', errorType: testErrorType(error) }
  }
}

function testErrorType(error) {
  const code = error?.code || 'network_error'
  if (code === 'api_key_invalid') return 'invalid'
  if (code === 'rate_limited') return 'rate_limit'
  if (code === 'quota_exceeded') return 'quota'
  if (code === 'network_error') return 'network'
  return code
}
