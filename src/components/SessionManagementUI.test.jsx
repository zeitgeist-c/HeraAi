import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '../i18n'
import { LATEST_VERSION } from '../data/changelog'
import AppHeader from './AppHeader'
import HistoryOverlay from './HistoryOverlay'

const headerProps = {
  onNewChat: vi.fn(),
  onHistory: vi.fn(),
  onClear: vi.fn(),
  onExport: vi.fn(),
  onImport: vi.fn(),
  onSettings: vi.fn(),
  onStats: vi.fn(),
}

// Geçmişte yalnız başlamış sohbetler listelenir; kurgu verisi de en az bir
// kullanıcı mesajı taşımalı.
const startedMessage = (id) => [{ id, role: 'user', content: `Question ${id}` }]
const sessions = [
  { id: 'other-old', title: 'Other old', updatedAt: 100, isStarred: false, messages: startedMessage('m1') },
  { id: 'star-old', title: 'Star old', updatedAt: 200, isStarred: true, messages: startedMessage('m2') },
  { id: 'other-new', title: 'Other new', updatedAt: 400, isStarred: false, messages: startedMessage('m3') },
  { id: 'star-new', title: 'Star new', updatedAt: 300, isStarred: true, messages: startedMessage('m4') },
]

describe('session management UI', () => {
  it('stops at the first matching message and refreshes search after session updates', () => {
    const readLaterMessage = vi.fn(() => 'unrelated')
    const session = {
      ...sessions[0],
      messages: [...sessions[0].messages, { id: 'later', role: 'model', get content() { return readLaterMessage() } }],
    }
    const { rerender } = render(<HistoryOverlay sessions={[session]} />)
    fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'question' } })
    expect(screen.getByText(session.title)).toBeInTheDocument()
    expect(readLaterMessage).not.toHaveBeenCalled()
    rerender(<HistoryOverlay sessions={[{ ...session, messages: [{ id: 'm1', role: 'user', content: 'changed' }] }]} />)
    expect(screen.queryByText(session.title)).toBeNull()
  })

  it('requires explicit starred inclusion and counts all chats despite search', () => {
    const confirm = vi.fn()
    render(<HistoryOverlay sessions={sessions} activeSessionId="star-new" onSelect={vi.fn()} onDelete={vi.fn()} onRename={vi.fn()} onToggleStar={vi.fn()} onRequestBulkDelete={vi.fn()} bulkDeleteOpen onCancelBulkDelete={vi.fn()} onConfirmBulkDelete={confirm} onClose={vi.fn()} />)
    fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'Other old' } })
    expect(screen.getByRole('button', { name: 'Delete 2' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Delete all chats, including starred chats' }))
    expect(screen.getByRole('dialog', { name: 'Delete all chats, including starred chats?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete all 4 chats' }))
    expect(confirm).toHaveBeenCalledWith(true)
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    await i18n.changeLanguage('en')
  })

  it('shows and renames the active session from the header', async () => {
    const onRenameSession = vi.fn()
    render(
      <AppHeader
        {...headerProps}
        activeSessionTitle="Current chat"
        onRenameSession={onRenameSession}
      />
    )

    expect(screen.getByText('Current chat')).toBeInTheDocument()
    expect(screen.getByText(`HeraAi ${LATEST_VERSION}`)).toBeInTheDocument()
    expect(screen.queryByText(/AI assistant/i)).toBeNull()

    const renameButton = screen.getByRole('button', { name: 'Rename chat' })
    fireEvent.click(renameButton)
    const input = screen.getByRole('textbox', { name: 'Chat name' })
    fireEvent.change(input, { target: { value: '  Renamed chat  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onRenameSession).toHaveBeenCalledWith('Renamed chat')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename chat' })).toHaveFocus())
  })

  it('rejects an empty header title and returns focus after cancelling with Escape', async () => {
    const onRenameSession = vi.fn()
    render(
      <AppHeader
        {...headerProps}
        activeSessionTitle="Current chat"
        onRenameSession={onRenameSession}
      />
    )

    const renameButton = screen.getByRole('button', { name: 'Rename chat' })
    fireEvent.click(renameButton)
    const input = screen.getByRole('textbox', { name: 'Chat name' })
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(onRenameSession).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Chat name' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename chat' })).toHaveFocus())
  })

  it('keeps focus on the next control when header renaming is saved by blur', async () => {
    const onRenameSession = vi.fn()
    render(
      <AppHeader
        {...headerProps}
        activeSessionTitle="Current chat"
        onRenameSession={onRenameSession}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Rename chat' }))
    const input = screen.getByRole('textbox', { name: 'Chat name' })
    const newChatButton = screen.getByRole('button', { name: 'Start New Chat' })
    fireEvent.change(input, { target: { value: 'Blurred header title' } })

    act(() => newChatButton.focus())

    expect(onRenameSession).toHaveBeenCalledWith('Blurred header title')
    await waitFor(() => expect(newChatButton).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Rename chat' })).not.toHaveFocus()
  })

  it('shows Import immediately above Export in the header menu', () => {
    render(<AppHeader {...headerProps} activeSessionTitle="Current chat" />)

    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    const menuItems = screen.getAllByRole('menuitem').map(item => item.textContent)
    const importIndex = menuItems.indexOf('Import')
    const exportIndex = menuItems.indexOf('Export')

    expect(importIndex).toBeGreaterThanOrEqual(0)
    expect(exportIndex).toBe(importIndex + 1)
  })

  it('exposes markdown export and chat copy as header buttons', () => {
    const onExportMarkdown = vi.fn()
    const onCopyChat = vi.fn()
    render(
      <AppHeader
        {...headerProps}
        activeSessionTitle="Current chat"
        onExportMarkdown={onExportMarkdown}
        onCopyChat={onCopyChat}
      />
    )

    fireEvent.click(screen.getByTestId('header-export-markdown'))
    fireEvent.click(screen.getByTestId('header-copy-chat'))
    expect(onExportMarkdown).toHaveBeenCalledTimes(1)
    expect(onCopyChat).toHaveBeenCalledTimes(1)
  })

  it('exposes a full-page open button in the header', () => {
    const onOpenFullPage = vi.fn()
    render(
      <AppHeader
        {...headerProps}
        activeSessionTitle="Current chat"
        onOpenFullPage={onOpenFullPage}
      />
    )

    fireEvent.click(screen.getByTestId('header-open-full-page'))
    expect(onOpenFullPage).toHaveBeenCalledTimes(1)
  })

  it('groups sessions, orders them by recency, and exposes sibling row actions', async () => {
    const onRename = vi.fn()
    const onToggleStar = vi.fn()
    const onDelete = vi.fn()
    const { container } = render(
      <HistoryOverlay
        sessions={sessions}
        activeSessionId="star-new"
        onSelect={vi.fn()}
        onDelete={onDelete}
        onRename={onRename}
        onToggleStar={onToggleStar}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'Starred',
      'Other chats',
    ])
    expect(screen.getByText('Star new').compareDocumentPosition(screen.getByText('Star old')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('Other new').compareDocumentPosition(screen.getByText('Other old')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.querySelector('button button')).toBeNull()

    const renameButton = screen.getAllByRole('button', { name: 'Rename chat' })[0]
    fireEvent.click(renameButton)
    const input = screen.getByRole('textbox', { name: 'Chat name' })
    fireEvent.change(input, { target: { value: 'Renamed starred chat' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledWith('star-new', 'Renamed starred chat')
    await waitFor(() => expect(renameButton).toHaveFocus())

    fireEvent.click(renameButton)
    const reopenedInput = screen.getByRole('textbox', { name: 'Chat name' })
    fireEvent.keyDown(reopenedInput, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Chat name' })).not.toBeInTheDocument()
    await waitFor(() => expect(renameButton).toHaveFocus())

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove star' })[0])
    expect(onToggleStar).toHaveBeenCalledWith('star-new')
  })

  it('hides chats that never started from the history list', () => {
    render(
      <HistoryOverlay
        sessions={[
          ...sessions,
          {
            id: 'never-started',
            title: 'New Chat',
            updatedAt: 500,
            isStarred: false,
            messages: [{ id: 'welcome', role: 'model', content: 'Welcome' }],
          },
        ]}
        activeSessionId="star-new"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.queryByText('New Chat')).toBeNull()
    expect(screen.getByText('Other new')).toBeInTheDocument()
  })

  it('shows the empty state when every stored chat never started', () => {
    render(
      <HistoryOverlay
        sessions={[
          {
            id: 'never-started',
            title: 'New Chat',
            updatedAt: 500,
            isStarred: false,
            messages: [{ id: 'welcome', role: 'model', content: 'Welcome' }],
          },
        ]}
        activeSessionId="never-started"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('No chat history found.')).toBeInTheDocument()
    expect(screen.queryByText('New Chat')).toBeNull()
  })

  it('filters sessions by title through the history search box', () => {
    render(
      <HistoryOverlay
        sessions={sessions}
        activeSessionId="star-new"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Other old')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'star' } })
    expect(screen.queryByText('Other old')).not.toBeInTheDocument()
    expect(screen.queryByText('Other new')).not.toBeInTheDocument()
    expect(screen.getByText('Star old')).toBeInTheDocument()
    expect(screen.getByText('Star new')).toBeInTheDocument()
  })

  it('finds sessions by message content as well as title', () => {
    const contentSessions = [
      { id: 's1', title: 'Tatil', updatedAt: 100, isStarred: false },
      {
        id: 's2',
        title: 'Alışveriş',
        updatedAt: 200,
        isStarred: false,
        messages: [{ id: 'm1', role: 'user', content: 'Ankara gezi planı yap' }],
      },
    ]
    render(
      <HistoryOverlay
        sessions={contentSessions}
        activeSessionId="s1"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'ankara' } })
    expect(screen.queryByText('Tatil')).not.toBeInTheDocument()
    expect(screen.getByText('Alışveriş')).toBeInTheDocument()
  })

  it('keeps focus on the next row control when history renaming is saved by blur', async () => {
    const onRename = vi.fn()
    render(
      <HistoryOverlay
        sessions={sessions}
        activeSessionId="star-new"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={onRename}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(screen.getAllByRole('button', { name: 'Rename chat' })[0])
    const input = screen.getByRole('textbox', { name: 'Chat name' })
    const starButton = screen.getAllByRole('button', { name: 'Remove star' })[0]
    fireEvent.change(input, { target: { value: 'Blurred history title' } })

    act(() => starButton.focus())

    expect(onRename).toHaveBeenCalledWith('star-new', 'Blurred history title')
    await waitFor(() => expect(starButton).toHaveFocus())
    expect(screen.getAllByRole('button', { name: 'Rename chat' })[0]).not.toHaveFocus()
  })

  it('shows a controlled bulk-delete dialog, focuses cancel, and reports counts', async () => {
    const onCancelBulkDelete = vi.fn()
    const onConfirmBulkDelete = vi.fn()
    render(
      <HistoryOverlay
        sessions={sessions}
        activeSessionId="star-new"
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        bulkDeleteOpen
        onCancelBulkDelete={onCancelBulkDelete}
        onConfirmBulkDelete={onConfirmBulkDelete}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByRole('dialog', { name: 'Delete unstarred chats?' })).toBeInTheDocument()
    expect(screen.getByText('Unstarred chats to be permanently deleted: 2.')).toBeInTheDocument()
    expect(screen.getByText('Starred chats that will be kept: 2.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())

    fireEvent.click(screen.getByRole('button', { name: 'Delete 2' }))
    expect(onConfirmBulkDelete).toHaveBeenCalledOnce()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onCancelBulkDelete).toHaveBeenCalledOnce()
  })

  it('preserves dialog focus when the open bulk-delete overlay rerenders', async () => {
    const initialCancel = vi.fn()
    const commonProps = {
      sessions,
      activeSessionId: 'star-new',
      onSelect: vi.fn(),
      onDelete: vi.fn(),
      onRename: vi.fn(),
      onToggleStar: vi.fn(),
      onRequestBulkDelete: vi.fn(),
      bulkDeleteOpen: true,
      onConfirmBulkDelete: vi.fn(),
      onClose: vi.fn(),
    }
    const { rerender } = render(
      <HistoryOverlay
        {...commonProps}
        onCancelBulkDelete={initialCancel}
      />
    )

    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())
    const confirmButton = screen.getByRole('button', { name: 'Delete 2' })
    act(() => confirmButton.focus())
    expect(confirmButton).toHaveFocus()

    rerender(
      <HistoryOverlay
        {...commonProps}
        sessions={[...sessions]}
        onCancelBulkDelete={vi.fn()}
      />
    )

    await waitFor(() => expect(confirmButton).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveFocus()
  })

  it('shows auto-clean retention controls and branch icon in HistoryOverlay', () => {
    const onChangeAutoCleanHistoryDays = vi.fn()
    render(
      <HistoryOverlay
        sessions={[
          {
            id: 'branched-1',
            title: 'Branch chat',
            updatedAt: 900,
            isStarred: false,
            branchFrom: { sessionId: 'star-new', messageId: 'm1', sourceTitle: 'Star new' },
            messages: [{ id: 'u1', role: 'user', content: 'hi' }],
          },
        ]}
        activeSessionId="branched-1"
        autoCleanHistoryDays={30}
        onChangeAutoCleanHistoryDays={onChangeAutoCleanHistoryDays}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByTestId('history-branch-icon')).toBeInTheDocument()
    expect(screen.getByTestId('auto-clean-bar')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('auto-clean-toggle'))
    expect(screen.getByTestId('auto-clean-option-30')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('auto-clean-option-7'))
    expect(onChangeAutoCleanHistoryDays).toHaveBeenCalledWith(7)
  })

  it('filters sessions by tag and lets the user toggle preset or custom tags', () => {
    const onUpdateTags = vi.fn()
    render(
      <HistoryOverlay
        sessions={[
          {
            id: 't1',
            title: 'Budget Q4',
            updatedAt: 900,
            isStarred: false,
            tags: ['finance'],
            messages: [{ id: 'u1', role: 'user', content: 'hi' }],
          },
          {
            id: 't2',
            title: 'Refactor notes',
            updatedAt: 800,
            isStarred: false,
            tags: ['code'],
            messages: [{ id: 'u2', role: 'user', content: 'hello' }],
          },
        ]}
        activeSessionId="t1"
        onUpdateTags={onUpdateTags}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onRename={vi.fn()}
        onToggleStar={vi.fn()}
        onRequestBulkDelete={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByTestId('history-tag-filters')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('history-tag-filter-finance'))
    expect(screen.getByText('Budget Q4')).toBeInTheDocument()
    expect(screen.queryByText('Refactor notes')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('session-tag-button'))
    expect(screen.getByTestId('session-tag-editor')).toBeInTheDocument()
    const input = screen.getByTestId('session-custom-tag-input')
    fireEvent.change(input, { target: { value: 'Q4' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onUpdateTags).toHaveBeenCalledWith('t1', ['finance', 'Q4'])
  })
})
