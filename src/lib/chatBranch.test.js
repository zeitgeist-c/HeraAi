import { describe, expect, it } from 'vitest'

import { canBranchFromMessage, createChatBranch, normalizeBranchOrigin } from './chatBranch.js'
import { normalizeSessionAttachmentMetadata } from './attachmentSyncPolicy.js'
import { attachmentIdsFromSessions } from './attachmentStore.js'

function options() {
  let nextId = 0
  return { title: 'Branch of Research', now: 42, createId: () => `branch-${++nextId}` }
}

const messages = [
  { id: 'welcome', role: 'model', content: 'Welcome' },
  {
    id: 'user', role: 'user', content: 'First question', mode: 'web',
    attachments: [{ id: 'first-file', name: 'notes.txt', mimeType: 'text/plain' }],
    displayAttachmentIds: ['first-file'], webUrls: ['https://example.org/first'],
  },
  {
    id: 'model', role: 'model', userMessageId: 'user', requestId: 'original-request', status: 'done',
    content: 'First answer', provider: 'gemini', sources: [{ url: 'https://example.org/evidence' }],
  },
  { id: 'retry', role: 'user', retryOfMessageId: 'user', content: 'Follow-up' },
  { id: 'progress', role: 'model', status: 'streaming', content: 'Pending' },
  { id: 'later', role: 'user', content: 'Later question', attachments: [{ id: 'later-file' }], webUrls: ['https://example.org/later'] },
]

describe('chat branches', () => {
  it('copies the frozen history, changes message ids and preserves links and privacy', () => {
    const original = {
      id: 'parent', title: 'Research', isStarred: true, syncPolicy: 'local_only', messages,
      activeAttachmentIds: ['later-file'], activeWebUrls: ['https://example.org/later'],
      activeGeneration: { jobId: 'live-job' },
    }
    const branch = createChatBranch(original, 'retry', options())
    expect(branch).toMatchObject({
      id: 'branch-1', title: 'Branch of Research', isTitleCustom: true, isStarred: false,
      syncPolicy: 'local_only', createdAt: 42, updatedAt: 42,
      branchFrom: { sessionId: 'parent', messageId: 'retry', sourceTitle: 'Research' },
      branchOriginCount: 4,
      activeAttachmentIds: ['first-file'], activeWebUrls: ['https://example.org/first'],
    })
    const [welcome, question, answer, retry] = branch.messages
    expect(branch.messages).toHaveLength(4)
    expect(new Set([welcome.id, question.id, answer.id, retry.id]).size).toBe(4)
    expect(question).toMatchObject({ content: 'First question', displayAttachmentIds: ['first-file'] })
    expect(answer).toMatchObject({ content: 'First answer', provider: 'gemini', userMessageId: question.id, sources: messages[2].sources })
    expect(answer.requestId).not.toBe(messages[2].requestId)
    expect(retry.retryOfMessageId).toBe(question.id)
    expect(branch).not.toHaveProperty('activeGeneration')
    question.attachments[0].name = 'edited.txt'
    expect(original.messages[1].attachments[0].name).toBe('notes.txt')
  })

  it('allows a finished assistant reply but excludes pending messages from the copy', () => {
    const original = { id: 'parent', messages: [...messages, { id: 'done', role: 'model', status: 'done', content: 'Done' }] }
    expect(canBranchFromMessage(messages[4])).toBe(false)
    expect(createChatBranch(original, 'progress', options())).toBeNull()
    expect(createChatBranch(original, 'welcome', options())).toBeNull()
    expect(createChatBranch(original, 'missing', options())).toBeNull()
    expect(createChatBranch(original, 'done', options()).messages.map(message => message.content)).not.toContain('Pending')
  })

  it('keeps shared attachments referenced and preserves lineage through backup and sync preparation', async () => {
    const branch = createChatBranch({ id: 'parent', messages }, 'model', options())
    expect(attachmentIdsFromSessions([branch])).toEqual(new Set(['first-file']))
    const remote = await normalizeSessionAttachmentMetadata(branch, async () => false)
    expect(remote.branchFrom).toEqual({ sessionId: 'parent', messageId: 'model' })
    expect(remote.messages[1].attachments[0]).toMatchObject({ id: 'first-file', availability: 'missing' })
    expect(normalizeBranchOrigin({ sessionId: 42, messageId: 'legacy-message', extra: 'bad' })).toEqual({ sessionId: '42', messageId: 'legacy-message' })
    expect(normalizeBranchOrigin({ sessionId: 'parent' })).toBeNull()
  })
})
