export const DEFAULT_CONTEXT_TOKEN_LIMIT = 250_000
export const CHARS_PER_TOKEN = 3.5

export function estimateTextTokens(text) {
  if (typeof text !== 'string' || !text) return 0
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

export function estimateContextUsage({
  messages = [],
  draftText = '',
  systemInstruction = '',
  limitTokens = DEFAULT_CONTEXT_TOKEN_LIMIT,
} = {}) {
  const safeLimit = Number.isFinite(Number(limitTokens)) && Number(limitTokens) > 0
    ? Number(limitTokens)
    : DEFAULT_CONTEXT_TOKEN_LIMIT

  let totalTokens = estimateTextTokens(systemInstruction) + estimateTextTokens(draftText)
  const list = Array.isArray(messages) ? messages : []
  const hasUserTurn = list.some(message => message?.role === 'user')

  if (hasUserTurn) {
    for (const message of list) {
      if (!message || (message.role !== 'user' && message.role !== 'model')) continue
      if (message.role === 'model' && message.contextExcluded === true) continue
      const body = typeof message.content === 'string' ? message.content : ''
      totalTokens += estimateTextTokens(body)
    }
  }

  const ratio = totalTokens / safeLimit
  const percent = Math.min(999, Math.round(ratio * 100))
  const level = ratio >= 0.9 ? 'danger' : ratio >= 0.75 ? 'warning' : 'normal'
  return {
    usedTokens: totalTokens,
    limitTokens: safeLimit,
    ratio,
    percent,
    level,
  }
}

export function formatTokenCount(count) {
  const value = Math.max(0, Math.round(Number(count) || 0))
  if (value < 1000) return String(value)
  if (value < 10_000) return `${(value / 1000).toFixed(1)}K`
  return `${Math.round(value / 1000)}K`
}
