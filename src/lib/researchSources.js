import { normalizePublicUrl } from './urlContext.js'

const MAX_TITLE_CHARS = 300
const MAX_EXCERPT_CHARS = 1000
const MAX_URL_CHARS = 4096
const MAX_SOURCES = 16
const EXCLUDED_MARKDOWN_NODES = new Set(['link', 'linkReference', 'definition', 'footnoteReference', 'code', 'inlineCode', 'html'])

function safePublicUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) return null
  try {
    const parsed = new URL(value)
    normalizePublicUrl(parsed.href)
    return parsed.href
  } catch {
    return null
  }
}

export function normalizeResearchSources(records) {
  if (!Array.isArray(records)) return []
  const normalized = []
  for (const source of records) {
    const url = safePublicUrl(source?.url)
    if (!url) continue
    const requestedUrl = safePublicUrl(source.requestedUrl)
    const resolvedUrl = safePublicUrl(source.resolvedUrl)
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, MAX_TITLE_CHARS) : ''
    const excerpt = typeof source.excerpt === 'string' ? source.excerpt.trim().slice(0, MAX_EXCERPT_CHARS) : ''
    const indexed = Number.isSafeInteger(source.index) && source.index > 0
    normalized.push({
      ...(indexed ? { index: source.index } : {}),
      title: title || url,
      url,
      ...(requestedUrl ? { requestedUrl } : {}),
      ...(resolvedUrl ? { resolvedUrl } : {}),
      ...(source.kind === 'url' ? { kind: 'url' } : {}),
      ...(source.status === 'retrieved' ? { status: 'retrieved' } : {}),
      ...(typeof source.truncated === 'boolean' ? { truncated: source.truncated } : {}),
      ...(excerpt ? { excerpt } : {}),
    })
    if (normalized.length === MAX_SOURCES) break
  }
  return normalized
}

function citationIndices(sources) {
  const indices = new Set()
  const ambiguous = new Set()
  for (const { index } of normalizeResearchSources(sources)) {
    if (!index) continue
    if (indices.has(index)) ambiguous.add(index)
    indices.add(index)
  }
  for (const index of ambiguous) indices.delete(index)
  return indices
}

/** Remark plugin. The generated span's dataCitationIndex must be allowed by the sanitizer. */
export function remarkResearchCitations(sources) {
  const indices = citationIndices(sources)
  const replace = node => {
    if (EXCLUDED_MARKDOWN_NODES.has(node.type) || !Array.isArray(node.children)) return
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text') {
        replace(child)
        return [child]
      }
      const parts = []
      let cursor = 0
      for (const match of child.value.matchAll(/\[([1-9]\d*)\]/g)) {
        const index = Number(match[1])
        if (!indices.has(index)) continue
        if (match.index > cursor) parts.push({ type: 'text', value: child.value.slice(cursor, match.index) })
        parts.push({
          type: 'emphasis',
          data: { hName: 'span', hProperties: { dataCitationIndex: index } },
          children: [{ type: 'text', value: match[0] }],
        })
        cursor = match.index + match[0].length
      }
      if (parts.length === 0) return [child]
      if (cursor < child.value.length) parts.push({ type: 'text', value: child.value.slice(cursor) })
      return parts
    })
  }
  return tree => { if (indices.size > 0) replace(tree) }
}
