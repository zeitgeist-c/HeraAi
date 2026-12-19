export const DAY_MS = 24 * 60 * 60 * 1000
export const HISTORY_RETENTION_OPTIONS = Object.freeze([0, 7, 30, 90])

export function normalizeHistoryRetentionDays(value) {
  const numeric = Number(value)
  return HISTORY_RETENTION_OPTIONS.includes(numeric) ? numeric : 0
}

export function isSessionStarted(session) {
  return Array.isArray(session?.messages) && session.messages.some(message => message?.role === 'user')
}

export function partitionExpiredSessions(
  sessions,
  retentionDays,
  { now = Date.now(), activeSessionId = null, activeGenerationSessionId = null } = {},
) {
  const list = Array.isArray(sessions) ? sessions : []
  const days = normalizeHistoryRetentionDays(retentionDays)
  if (days === 0) return { keptSessions: list, removedSessions: [] }

  const cutoffMs = days * DAY_MS
  const keptSessions = []
  const removedSessions = []

  for (const session of list) {
    if (!session) continue
    const isProtected = (
      session.isStarred === true
      || (activeSessionId != null && session.id === activeSessionId)
      || (activeGenerationSessionId != null && session.id === activeGenerationSessionId)
      || !isSessionStarted(session)
    )
    if (isProtected) {
      keptSessions.push(session)
      continue
    }

    const lastActivity = Number(session.updatedAt ?? session.createdAt ?? 0)
    const isExpired = Number.isFinite(lastActivity) && lastActivity > 0 && (now - lastActivity > cutoffMs)
    if (isExpired) removedSessions.push(session)
    else keptSessions.push(session)
  }

  return { keptSessions, removedSessions }
}
