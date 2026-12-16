import { getMessageDisplayContent } from './messageDisplay'

export function normalizeSearchText(value) {
  return String(value || '').trim().toLocaleLowerCase('tr')
}

function matchesMessage(message, normalizedQuery) {
  if (!message?.id || (message.role !== 'user' && message.role !== 'model')) return false
  return normalizeSearchText(getMessageDisplayContent(message)).includes(normalizedQuery)
}

export function hasChatMatch(messages, normalizedQuery) {
  return Boolean(normalizedQuery) && messages.some(message => matchesMessage(message, normalizedQuery))
}

export function findChatMatchIds(messages, query) {
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return []
  const matches = []
  for (const message of messages || []) {
    if (matchesMessage(message, normalizedQuery)) matches.push(message.id)
  }
  return matches
}
