import { describe, expect, it } from 'vitest'

import { captureMatchesPanel, createPageCapture, MAX_CAPTURE_TEXT_LENGTH, recentPageCaptures } from './pageCapture.js'

describe('browser page capture', () => {
  it('takes the selected frame context and limits long selections', () => {
    const capture = createPageCapture({
      menuItemId: 'heraai-send',
      selectionText: 'x'.repeat(MAX_CAPTURE_TEXT_LENGTH + 20),
      frameUrl: 'https://example.com/frame#selection',
    }, { windowId: 7, title: 'Example page' }, 5000)
    expect(capture).toMatchObject({
      windowId: 7, title: 'Example page', kind: 'selection', truncated: true,
      url: 'https://example.com/frame', capturedAt: 5000,
    })
    expect(capture.text).toHaveLength(MAX_CAPTURE_TEXT_LENGTH)
  })

  it('allows selected text from a nonpublic page without exposing its address', () => {
    const tab = { windowId: 7, url: 'chrome://settings/' }
    expect(createPageCapture({ menuItemId: 'heraai-send', selectionText: 'Visible words' }, tab))
      .toMatchObject({ text: 'Visible words', url: '' })
    expect(createPageCapture({ menuItemId: 'heraai-page' }, tab)).toMatchObject({ kind: 'page', url: '', text: '' })
  })

  it('expires stale captures and routes current captures by window or fallback tab identifier', () => {
    const latest = { id: 'current', windowId: 7, capturedAt: 600000 }
    expect(recentPageCaptures([{ id: 'old', windowId: 7, capturedAt: 0 }, latest], 600000)).toEqual([latest])
    expect(captureMatchesPanel(latest, 7)).toBe(true)
    expect(captureMatchesPanel(latest, 8)).toBe(false)
    expect(captureMatchesPanel(latest, 8, 'current')).toBe(true)
    expect(captureMatchesPanel(latest, 7, 'another')).toBe(false)
  })
})
