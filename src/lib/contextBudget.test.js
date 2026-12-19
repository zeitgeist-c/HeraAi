import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CONTEXT_TOKEN_LIMIT,
  estimateContextUsage,
  estimateTextTokens,
  formatTokenCount,
} from './contextBudget'

describe('contextBudget', () => {
  it('uses 250,000 as the default context token ceiling', () => {
    expect(DEFAULT_CONTEXT_TOKEN_LIMIT).toBe(250_000)
  })

  it('estimates tokens conservatively for empty and non-empty text', () => {
    expect(estimateTextTokens('')).toBe(0)
    expect(estimateTextTokens(null)).toBe(0)
    expect(estimateTextTokens('abcdefg')).toBe(2)
  })

  it('skips welcome-only and context-excluded assistant messages and classifies levels', () => {
    const welcomeOnly = estimateContextUsage({
      messages: [{ role: 'model', content: 'Welcome message text that should be skipped' }],
    })
    expect(welcomeOnly.usedTokens).toBe(0)

    const withHistory = estimateContextUsage({
      messages: [
        { role: 'user', content: 'a'.repeat(350) },
        { role: 'model', content: 'b'.repeat(350), contextExcluded: true },
        { role: 'model', content: 'c'.repeat(350) },
      ],
      draftText: 'd'.repeat(35),
      systemInstruction: 's'.repeat(35),
      limitTokens: 1000,
    })
    expect(withHistory.usedTokens).toBe(220)
    expect(withHistory.percent).toBe(22)
    expect(withHistory.level).toBe('normal')

    expect(estimateContextUsage({
      draftText: 'x'.repeat(2700),
      limitTokens: 1000,
    }).level).toBe('warning')

    expect(estimateContextUsage({
      draftText: 'x'.repeat(3200),
      limitTokens: 1000,
    }).level).toBe('danger')
  })

  it('formats token counts compactly', () => {
    expect(formatTokenCount(0)).toBe('0')
    expect(formatTokenCount(420)).toBe('420')
    expect(formatTokenCount(1250)).toBe('1.3K')
    expect(formatTokenCount(250_000)).toBe('250K')
  })
})
