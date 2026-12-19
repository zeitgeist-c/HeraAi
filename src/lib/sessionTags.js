export const MAX_TAG_LENGTH = 24
export const MAX_TAGS_PER_SESSION = 3
export const PRESET_SESSION_TAGS = Object.freeze([
  'work',
  'code',
  'finance',
  'research',
  'personal',
])

export function tagKey(tag) {
  return String(tag || '').toLocaleLowerCase('tr').replace(/ı/g, 'i')
}

export function normalizeSessionTag(tag) {
  if (typeof tag !== 'string') return ''
  const collapsed = tag.trim().replace(/\s+/g, ' ')
  if (!collapsed) return ''
  return collapsed.slice(0, MAX_TAG_LENGTH)
}

export function normalizeSessionTags(tags) {
  if (!Array.isArray(tags)) return []
  const seen = new Set()
  const normalized = []
  for (const raw of tags) {
    const clean = normalizeSessionTag(raw)
    if (!clean) continue
    const key = tagKey(clean)
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push(clean)
    if (normalized.length >= MAX_TAGS_PER_SESSION) break
  }
  return normalized
}

export function sessionHasTag(session, tag) {
  const target = normalizeSessionTag(tag)
  if (!target) return false
  const targetKey = tagKey(target)
  const tags = normalizeSessionTags(session?.tags)
  return tags.some(item => tagKey(item) === targetKey)
}

export function collectTagCounts(sessions) {
  const counts = new Map()
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const hasUser = Array.isArray(session?.messages) && session.messages.some(message => message?.role === 'user')
    if (!hasUser) continue
    for (const tag of normalizeSessionTags(session?.tags)) {
      const key = tagKey(tag)
      const entry = counts.get(key)
      if (entry) entry.count += 1
      else counts.set(key, { tag, count: 1 })
    }
  }
  return Array.from(counts.values()).sort((a, b) => (
    b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag, 'tr')
  ))
}
