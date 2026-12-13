import { getProviderForModel } from './models'
import { normalizeBranchOrigin } from './chatBranch'
import { getMessageDisplayContent } from './messageDisplay'
import { normalizeResearchSources } from './researchSources'
import { sanitizeRetiredModelMessages, sanitizeRetiredModelSessions } from './modelMigration'

export const exportSessions = (sessions) => {
  const sanitizedSessions = sanitizeRetiredModelSessions(sessions).sessions
  const exportData = {
    version: '2.3',
    exportedAt: new Date().toISOString(),
    sessions: sanitizedSessions.map(s => ({
      id: s.id,
      title: s.title,
      isTitleCustom: s.isTitleCustom === true,
      isStarred: s.isStarred === true,
      syncPolicy: s.syncPolicy === 'local_only' ? 'local_only' : 'synced',
      updatedAt: s.updatedAt,
      ...(Number.isFinite(s.createdAt) ? { createdAt: s.createdAt } : {}),
      ...(normalizeBranchOrigin(s.branchFrom) ? { branchFrom: normalizeBranchOrigin(s.branchFrom) } : {}),
      activeAttachmentIds: s.activeAttachmentIds || [],
      activeWebUrls: s.activeWebUrls || [],
      messages: s.messages.map(m => ({
        ...(typeof m.id === 'string' && m.id ? { id: m.id } : {}),
        role: m.role,
        content: m.content,
        ...(m.userMessageId != null ? { userMessageId: m.userMessageId } : {}),
        ...(m.retryOfMessageId != null ? { retryOfMessageId: m.retryOfMessageId } : {}),
        ...(m.requestId != null ? { requestId: m.requestId } : {}),
        ...(['done', 'completed', 'cancelled', 'cancelled_empty', 'error', 'interrupted'].includes(m.status) ? { status: m.status } : {}),
        ...(typeof m.displayContent === 'string' ? { displayContent: m.displayContent } : {}),
        ...(typeof m.model === 'string' && m.model ? { model: m.model } : {}),
        ...(typeof m.provider === 'string' && m.provider ? { provider: m.provider } : {}),
        ...(typeof m.resolvedModel === 'string' && m.resolvedModel ? { resolvedModel: m.resolvedModel } : {}),
        ...(typeof m.mode === 'string' ? { mode: m.mode } : {}),
        ...(Array.isArray(m.webUrls) ? { webUrls: m.webUrls } : {}),
        ...(m.contextHistoryIncluded === false ? { contextHistoryIncluded: false } : {}),
        ...(Array.isArray(m.displayWebUrls) ? { displayWebUrls: m.displayWebUrls } : {}),
        ...(Array.isArray(m.sources) ? { sources: normalizeResearchSources(m.sources) } : {}),
        ...(Array.isArray(m.displayAttachmentIds) ? { displayAttachmentIds: m.displayAttachmentIds } : {}),
        attachments: m.attachments ? m.attachments.map(a => ({
          id: a.id,
          name: a.name,
          mimeType: a.mimeType,
          size: a.size || 0,
          kind: a.kind,
          availability: 'omitted'
        })) : []
      }))
    }))
  }

  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `heraai-export-${localDateStamp()}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function localDateStamp() {
  const d = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function sessionToMarkdown(session) {
  const lines = [`# ${session?.title || 'HeraAi'}`, '']
  for (const message of session?.messages || []) {
    if (message?.role !== 'user' && message?.role !== 'model') continue
    const text = getMessageDisplayContent(message)
    const attachments = Array.isArray(message.attachments) ? message.attachments : []
    if (!text && attachments.length === 0) continue
    lines.push(message.role === 'user' ? '## Kullanıcı' : '## Asistan', '', text || '', '')
    for (const attachment of attachments) {
      if (attachment?.name) lines.push(`- Ek: ${attachment.name}`)
    }
    const sources = normalizeResearchSources(message.sources)
    if (sources.length) {
      if (lines[lines.length - 1] !== '') lines.push('')
      for (const source of sources) {
        const marker = source.index ? `\\[${source.index}\\] ` : ''
        const title = source.title.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()<>]/g, '\\$&')
        lines.push(`- ${marker}${title} — <${source.url}>`)
      }
    }
    if (lines[lines.length - 1] !== '') lines.push('')
  }
  return `${lines.join('\n').trim()}\n`
}

export function exportSessionMarkdown(session) {
  const markdown = sessionToMarkdown(session)
  const blob = new Blob([markdown], { type: 'text/markdown' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `heraai-${localDateStamp()}.md`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export const importSessions = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result)
        
        if (!data.sessions || !Array.isArray(data.sessions)) {
          reject(new Error('Invalid file format'))
          return
        }

        const sessions = data.sessions.map((s, sessionIndex) => ({
          id: s.id || Date.now().toString() + Math.random().toString(36).substr(2, 9),
          title: s.title || 'Imported Chat',
          isTitleCustom: s.isTitleCustom === true,
          isStarred: s.isStarred === true,
          syncPolicy: s.syncPolicy === 'local_only' ? 'local_only' : 'synced',
          updatedAt: s.updatedAt || Date.now(),
          ...(Number.isFinite(s.createdAt) ? { createdAt: s.createdAt } : {}),
          ...(normalizeBranchOrigin(s.branchFrom) ? { branchFrom: normalizeBranchOrigin(s.branchFrom) } : {}),
          activeAttachmentIds: Array.isArray(s.activeAttachmentIds) ? s.activeAttachmentIds : [],
          activeWebUrls: Array.isArray(s.activeWebUrls) ? s.activeWebUrls : [],
          messages: sanitizeRetiredModelMessages(s.messages || []).messages.map((message, messageIndex) => ({
            ...message,
            id: typeof message?.id === 'string' && message.id
              ? message.id
              : `imported-${Date.now().toString(36)}-${sessionIndex}-${messageIndex}`,
            content: typeof message?.content === 'string' ? message.content : '',
            ...(Array.isArray(message.sources) ? { sources: normalizeResearchSources(message.sources) } : {}),
            ...(message.model && !message.provider
              ? { provider: getProviderForModel(message.model) }
              : {}),
            attachments: (message.attachments || []).map(attachment => (
              attachment?.data
                ? attachment
                : { ...attachment, availability: attachment.availability || 'missing' }
            )),
          })),
        }))

        resolve(sessions)
      } catch (_err) {
        reject(new Error('Failed to parse file'))
      }
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsText(file)
  })
}
