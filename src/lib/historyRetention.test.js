import { describe, expect, it } from 'vitest'

import {
  DAY_MS,
  HISTORY_RETENTION_OPTIONS,
  normalizeHistoryRetentionDays,
  partitionExpiredSessions,
} from './historyRetention'

const started = (id, updatedAt, extra = {}) => ({
  id,
  updatedAt,
  messages: [{ id: `u-${id}`, role: 'user', content: 'hi' }],
  ...extra,
})

describe('historyRetention', () => {
  it('normalizes valid and invalid retention values', () => {
    expect(HISTORY_RETENTION_OPTIONS).toEqual([0, 7, 30, 90])
    expect(normalizeHistoryRetentionDays(7)).toBe(7)
    expect(normalizeHistoryRetentionDays('30')).toBe(30)
    expect(normalizeHistoryRetentionDays(90)).toBe(90)
    expect(normalizeHistoryRetentionDays(0)).toBe(0)
    expect(normalizeHistoryRetentionDays(14)).toBe(0)
    expect(normalizeHistoryRetentionDays(null)).toBe(0)
    expect(normalizeHistoryRetentionDays('invalid')).toBe(0)
  })

  it('keeps everything when retention is disabled', () => {
    const now = 100 * DAY_MS
    const sessions = [started('old', 1 * DAY_MS)]
    expect(partitionExpiredSessions(sessions, 0, { now })).toEqual({
      keptSessions: sessions,
      removedSessions: [],
    })
  })

  it('removes expired unstarred sessions while protecting starred, active, generating, and empty ones', () => {
    const now = 100 * DAY_MS
    const sessions = [
      started('expired', now - 31 * DAY_MS),
      started('recent', now - 10 * DAY_MS),
      started('starred-old', now - 95 * DAY_MS, { isStarred: true }),
      started('active-old', now - 50 * DAY_MS),
      started('generating-old', now - 50 * DAY_MS),
      { id: 'welcome-only', updatedAt: now - 50 * DAY_MS, messages: [{ id: 'w', role: 'model', content: 'Welcome' }] },
    ]
    const result = partitionExpiredSessions(sessions, 30, {
      now,
      activeSessionId: 'active-old',
      activeGenerationSessionId: 'generating-old',
    })
    expect(result.removedSessions.map(s => s.id)).toEqual(['expired'])
    expect(result.keptSessions.map(s => s.id)).toEqual([
      'recent',
      'starred-old',
      'active-old',
      'generating-old',
      'welcome-only',
    ])
  })
})
