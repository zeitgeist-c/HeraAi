const UNFINISHED_MESSAGE_STATUSES = new Set(['queued', 'running', 'thinking', 'streaming'])

function hasMessageBody(message) {
  return Boolean(
    (typeof message.content === 'string' && message.content.trim())
    || (typeof message.displayContent === 'string' && message.displayContent.trim())
    || (Array.isArray(message.attachments) && message.attachments.length)
  )
}

export function canBranchFromMessage(message) {
  if (message?.id == null || !hasMessageBody(message)) return false
  if (message.role === 'user') return true
  return message.role === 'model' && (message.status == null || message.status === 'done' || message.status === 'completed')
}

function isIdentifier(value) {
  return (typeof value === 'string' && value.length > 0) || (typeof value === 'number' && Number.isFinite(value))
}

export function normalizeBranchOrigin(value) {
  if (!isIdentifier(value?.sessionId) || !isIdentifier(value?.messageId)) return null
  const normalized = { sessionId: String(value.sessionId), messageId: String(value.messageId) }
  if (typeof value?.sourceTitle === 'string' && value.sourceTitle.trim()) {
    normalized.sourceTitle = value.sourceTitle.trim()
  }
  return normalized
}

function getBranchContext(messages) {
  let activeAttachmentIds = []
  let activeWebUrls = []
  for (const message of messages) {
    if (message.role !== 'user' || message.retryOfMessageId != null) continue
    const attachments = Array.isArray(message.attachments) ? message.attachments : []
    const attachmentIds = attachments.map(attachment => attachment?.id).filter(Boolean)
    if (attachmentIds.length > 0) activeAttachmentIds = [...new Set(attachmentIds)]
    if ((message.mode === 'web' || message.mode == null) && Array.isArray(message.webUrls) && message.webUrls.length > 0) {
      activeWebUrls = [...new Set(message.webUrls)]
    }
  }
  return { activeAttachmentIds, activeWebUrls }
}

export function createChatBranch(session, messageId, { title, createId = () => globalThis.crypto.randomUUID(), now = Date.now() } = {}) {
  const sourceTitle = typeof session?.title === 'string' ? session.title.trim() : ''
  const branchFrom = normalizeBranchOrigin({ sessionId: session?.id, messageId, sourceTitle })
  if (!branchFrom || !Array.isArray(session?.messages)) return null

  const branchPoint = session.messages.findIndex(message => String(message?.id) === branchFrom.messageId)
  if (branchPoint < 0 || !canBranchFromMessage(session.messages[branchPoint])) return null
  const history = session.messages.slice(0, branchPoint + 1).filter(message => (
    (message?.role === 'user' || message?.role === 'model') && !UNFINISHED_MESSAGE_STATUSES.has(message.status)
  ))
  // A welcome message alone is not a conversation and should not become a new chat.
  if (!history.some(message => message.role === 'user')) return null

  const branchId = createId()
  const messageIds = new Map()
  const requestIds = new Map()
  const messages = history.map(message => {
    const id = createId()
    if (message.id != null && !messageIds.has(String(message.id))) messageIds.set(String(message.id), id)
    return { ...structuredClone(message), id }
  })
  for (const message of messages) {
    for (const field of ['userMessageId', 'retryOfMessageId']) {
      if (message[field] == null) continue
      const linkedId = messageIds.get(String(message[field]))
      if (linkedId) message[field] = linkedId
      else delete message[field]
    }
    if (message.requestId != null) {
      const previousRequest = String(message.requestId)
      if (!requestIds.has(previousRequest)) requestIds.set(previousRequest, createId())
      message.requestId = requestIds.get(previousRequest)
    }
  }

  return {
    id: branchId,
    title: title || session.title,
    isTitleCustom: true,
    isStarred: false,
    syncPolicy: session.syncPolicy === 'local_only' ? 'local_only' : 'synced',
    createdAt: now,
    updatedAt: now,
    branchFrom,
    branchOriginCount: messages.length,
    messages,
    ...getBranchContext(history),
  }
}
