import { describe, expect, it } from 'vitest'

import {
  MAX_TAGS_PER_SESSION,
  MAX_TAG_LENGTH,
  collectTagCounts,
  normalizeSessionTag,
  normalizeSessionTags,
  sessionHasTag,
} from './sessionTags'

describe('sessionTags', () => {
  it('normalizes tags with trimming, collapsing whitespace, and length limit', () => {
    expect(normalizeSessionTag('  Finans   Analizi  ')).toBe('Finans Analizi')
    expect(normalizeSessionTag('   ')).toBe('')
    expect(normalizeSessionTag(null)).toBe('')
    expect(normalizeSessionTag('a'.repeat(MAX_TAG_LENGTH + 10))).toHaveLength(MAX_TAG_LENGTH)
  })

  it('deduplicates case-insensitively with Turkish locale folding and caps count', () => {
    expect(normalizeSessionTags(['İşim', 'işim', 'finance', 'code', 'research'])).toEqual([
      'İşim',
      'finance',
      'code',
    ])
    expect(normalizeSessionTags(['a', 'b', 'c', 'd'])).toHaveLength(MAX_TAGS_PER_SESSION)
    expect(normalizeSessionTags('not-an-array')).toEqual([])
  })

  it('matches tags case-insensitively and counts only started sessions', () => {
    const sessions = [
      { id: '1', tags: ['finance', 'code'], messages: [{ role: 'user', content: 'hi' }] },
      { id: '2', tags: ['FINANCE'], messages: [{ role: 'user', content: 'hello' }] },
      { id: '3', tags: ['finance'], messages: [{ role: 'model', content: 'welcome' }] },
    ]
    expect(sessionHasTag(sessions[0], 'Finance')).toBe(true)
    expect(sessionHasTag(sessions[0], 'personal')).toBe(false)
    expect(collectTagCounts(sessions)).toEqual([
      { tag: 'finance', count: 2 },
      { tag: 'code', count: 1 },
    ])
  })
})
