import { normalizePublicUrl } from './urlContext.js'

export const PAGE_CAPTURE_STORAGE_KEY = 'pendingPageCaptures'
export const MAX_CAPTURE_TEXT_LENGTH = 20_000
const CAPTURE_LIFETIME_MS = 10 * 60 * 1000
const MAX_CAPTURE_COUNT = 20

export function createPageCapture(info, tab, now = Date.now()) {
  if (!Number.isInteger(tab?.windowId)) return null
  const selection = info?.menuItemId === 'heraai-send'
  if (!selection && info?.menuItemId !== 'heraai-page') return null
  const text = selection && typeof info.selectionText === 'string' ? info.selectionText.trim() : ''
  const capturedUrl = info.frameUrl || info.pageUrl || tab.url || ''
  let url = ''
  try { url = normalizePublicUrl(capturedUrl) } catch { /* Selection still works without a public URL. */ }
  if ((selection && !text) || (!selection && !capturedUrl)) return null
  return {
    id: crypto.randomUUID(),
    windowId: tab.windowId,
    capturedAt: now,
    kind: selection ? 'selection' : 'page',
    title: typeof tab.title === 'string' ? tab.title.slice(0, 300) : '',
    url,
    text: text.slice(0, MAX_CAPTURE_TEXT_LENGTH),
    truncated: text.length > MAX_CAPTURE_TEXT_LENGTH,
  }
}

export function recentPageCaptures(captures, now = Date.now()) {
  return (Array.isArray(captures) ? captures : [])
    .filter(capture => capture?.id && Number.isInteger(capture.windowId)
      && capture.capturedAt > now - CAPTURE_LIFETIME_MS && capture.capturedAt <= now)
    .slice(-MAX_CAPTURE_COUNT)
}

export function captureMatchesPanel(capture, windowId, captureId) {
  return captureId ? capture?.id === captureId : Number.isInteger(windowId) && capture?.windowId === windowId
}
