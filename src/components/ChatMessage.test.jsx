import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import ReactMarkdown from 'react-markdown'

import i18n from '../i18n'
import ChatMessage from './ChatMessage'

vi.mock('react-markdown', { spy: true })

const retryModels = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'openrouter/free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'gpt-oss:120b',
  'nemotron-3-ultra',
]

const modelLabels = {
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3.7-flash': 'Gemini 3.7 Flash',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'openrouter/free': 'Free',
  'nvidia/nemotron-3-super-120b-a12b:free': 'Nemotron 3 Super',
  'gpt-oss:120b': 'GPT-OSS 120B',
  'nemotron-3-ultra': 'Nemotron 3 Ultra',
}

describe('ChatMessage branch action', () => {
  it.each(['user', 'model'])('opens a new branch at the selected %s message', (role) => {
    const message = { id: `${role}-message`, role, status: 'done', content: 'Branch here' }
    const onBranch = vi.fn()
    render(<ChatMessage message={message} onBranch={onBranch} />)

    fireEvent.click(screen.getByRole('button', { name: /Open a new branch|Yeni dal aç/i }))
    expect(onBranch).toHaveBeenCalledOnce()
    expect(onBranch).toHaveBeenCalledWith(message)
  })

  it('updates the disabled action and hides it on unfinished replies', () => {
    const message = { id: 'assistant-message', role: 'model', status: 'done', content: 'Complete answer' }
    const onBranch = vi.fn()
    const { rerender } = render(<ChatMessage message={message} onBranch={onBranch} branchDisabled />)
    const findAction = () => screen.queryByRole('button', { name: /Open a new branch|Yeni dal aç/i })
    expect(findAction()).toBeDisabled()

    rerender(<ChatMessage message={message} onBranch={onBranch} />)
    expect(findAction()).toBeEnabled()

    rerender(<ChatMessage message={{ ...message, status: 'streaming' }} onBranch={onBranch} />)
    expect(findAction()).not.toBeInTheDocument()
    expect(onBranch).not.toHaveBeenCalled()
  })
})

describe('ChatMessage copy actions', () => {
  const writeText = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
  })

  it('copies an assistant response and shows a completed state', async () => {
    writeText.mockResolvedValue()
    render(<ChatMessage message={{ id: 1, role: 'model', content: 'Copy this response' }} />)

    const copyButton = screen.getByRole('button', { name: /Copy|Kopyala/i })
    fireEvent.click(copyButton)

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Copy this response'))
    expect(copyButton.querySelector('svg.lucide-check')).toBeInTheDocument()
    expect(copyButton.querySelector('svg.lucide-copy')).not.toBeInTheDocument()
  })

  it('shows the persisted response model and rerenders when only the model changes', () => {
    const { rerender } = render(
      <ChatMessage
        message={{ id: 15, role: 'model', content: 'Model answer', model: 'gemini-3.7-flash' }}
        modelLabels={modelLabels}
      />
    )

    expect(screen.getByTestId('message-model')).toHaveTextContent('Gemini 3.7 Flash')

    rerender(
      <ChatMessage
        message={{ id: 15, role: 'model', content: 'Model answer', model: 'future-model-id' }}
        modelLabels={modelLabels}
      />
    )
    expect(screen.getByTestId('message-model')).toHaveTextContent('future-model-id')
  })

  it('keeps legacy assistant messages without model provenance unlabeled', () => {
    render(<ChatMessage message={{ id: 16, role: 'model', content: 'Legacy answer' }} modelLabels={modelLabels} />)

    expect(screen.queryByTestId('message-model')).not.toBeInTheDocument()
  })

  it('shows the actual routed model for OpenRouter answers', () => {
    render(<ChatMessage
      message={{
        id: 17,
        role: 'model',
        content: 'Routed answer',
        model: 'openrouter/free',
        provider: 'openrouter',
        resolvedModel: 'meta-llama/llama-4-scout:free',
      }}
      modelLabels={{ ...modelLabels, 'openrouter/free': 'Free' }}
    />)

    expect(screen.getByTestId('message-model')).toHaveTextContent(
      'Free → meta-llama/llama-4-scout:free',
    )
  })

  it('copies a user question from its action row', async () => {
    writeText.mockResolvedValue()
    render(<ChatMessage message={{ id: 4, role: 'user', content: 'Copy this question' }} />)

    fireEvent.click(screen.getByRole('button', { name: /Copy|Kopyala/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Copy this question'))
  })

  it('keeps an internal prompt hidden while preserving its attachment', () => {
    const onEdit = vi.fn()
    const onRetry = vi.fn()
    const message = {
      id: 10,
      role: 'user',
      content: 'Internal OCR instruction that must not be displayed',
      displayContent: '',
      attachments: [{ name: 'scan.png', mimeType: 'image/png', data: 'image-data' }],
    }

    render(<ChatMessage message={message} onEdit={onEdit} onRetry={onRetry} />)

    expect(screen.queryByText(message.content)).not.toBeInTheDocument()
    expect(screen.getByText('scan.png')).toBeInTheDocument()
    expect(document.querySelector('svg.lucide-copy')).not.toBeInTheDocument()
    expect(document.querySelector('svg.lucide-pencil')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Regenerate response|Retry|Yeniden dene/i })).not.toBeInTheDocument()
    expect(onRetry).not.toHaveBeenCalled()
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('opens a lightbox preview when a history image chip is clicked', async () => {
    render(<ChatMessage message={{
      id: 20,
      role: 'user',
      content: 'Look at these crops',
      attachments: [
        { id: 'crop-a', name: 'screenshot-a.png', mimeType: 'image/png', data: 'aW1hZ2UtMQ==' },
        { id: 'crop-b', name: 'screenshot-b.png', mimeType: 'image/png', data: 'aW1hZ2UtMg==' },
        { id: 'doc-1', name: 'notes.pdf', mimeType: 'application/pdf' },
      ],
    }} />)

    expect(screen.getByText('screenshot-a.png')).toBeInTheDocument()
    expect(screen.queryByTestId('image-lightbox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('screenshot-a.png'))
    expect(await screen.findByTestId('image-lightbox-img')).toBeInTheDocument()
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('1 / 2')

    fireEvent.click(screen.getByTestId('gallery-next'))
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('2 / 2')
    expect(screen.getByTestId('gallery-next')).toBeDisabled()

    fireEvent.click(screen.getByTestId('gallery-prev'))
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('1 / 2')
    expect(screen.getByTestId('gallery-prev')).toBeDisabled()
  })

  it('reports a missing history image instead of hanging in the lightbox', async () => {
    render(<ChatMessage message={{
      id: 21,
      role: 'user',
      content: 'Old crop',
      attachments: [{ id: 'gone-attachment-id', name: 'screenshot-old.png', mimeType: 'image/png' }],
    }} />)

    fireEvent.click(screen.getByTitle('screenshot-old.png'))
    expect(await screen.findByTestId('image-lightbox-missing')).toBeInTheDocument()
  })

  it('shows only newly introduced context chips without draft removal buttons', async () => {
    render(<ChatMessage message={{
      id: 11,
      role: 'user',
      content: 'Follow up with one new source',
      attachments: [
        { id: 'old-file', name: 'old.pdf', mimeType: 'application/pdf' },
        { id: 'new-file', name: 'new.pdf', mimeType: 'application/pdf' },
      ],
      displayAttachmentIds: ['new-file'],
      webUrls: ['https://example.com/old', 'https://example.com/new'],
      displayWebUrls: ['https://example.com/new'],
    }} />)

    expect(screen.queryByText('old.pdf')).not.toBeInTheDocument()
    expect(screen.getByText('new.pdf')).toBeInTheDocument()
    expect(screen.queryByText('https://example.com/old')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://example.com/new' })).toHaveAttribute(
      'href',
      'https://example.com/new',
    )
    expect(screen.queryByRole('button', { name: /Remove link|Bağlantıyı kaldır/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove attachment|Eki kaldır/i })).not.toBeInTheDocument()
  })

  it('shows no model retry on user questions', () => {
    const message = { id: 5, role: 'user', content: 'Compare this answer' }
    render(
      <ChatMessage
        message={message}
        onRetry={vi.fn()}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />
    )

    expect(screen.queryByRole('button', { name: /Try again with a model|Model ile yeniden dene/i }))
      .not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i }))
      .not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Copy|Kopyala/i })).toBeInTheDocument()
  })

  it('lists every retry model in the assistant retry menu', () => {
    const onRetry = vi.fn()
    const message = { id: 31, role: 'model', content: 'Compare this answer', status: 'done' }
    render(
      <ChatMessage
        message={message}
        onRetry={onRetry}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i }))

    const retryDialog = screen.getByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })
    expect(Array.from(retryDialog.querySelectorAll('[data-retry-model]')).map(button => button.dataset.retryModel)).toEqual(retryModels)

    fireEvent.click(screen.getByRole('button', { name: 'Gemini 3.5 Flash Lite' }))

    expect(onRetry).toHaveBeenCalledWith(message, 'gemini-3.5-flash-lite')
    expect(screen.queryByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })).not.toBeInTheDocument()
  })

  it('shows the provider on every retry row', () => {
    render(
      <ChatMessage
        message={{ id: 7, role: 'model', content: 'An answer' }}
        onRetry={vi.fn()}
        retryModels={[
          { key: 'openrouter:nemotron', modelId: 'nvidia/nemotron-3-super-120b-a12b:free', provider: 'openrouter', label: 'Nemotron 3 Super' },
          { key: 'gemini:nemotron', modelId: 'nemotron-3-ultra', provider: 'gemini', label: 'Nemotron 3 Ultra' },
          { key: 'openrouter:free', modelId: 'openrouter/free', provider: 'openrouter', label: 'Free' },
        ]}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i }))
    const retryDialog = screen.getByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })
    const nemotronRows = Array.from(retryDialog.querySelectorAll('[data-retry-model]'))
      .filter(button => button.dataset.retryModel.includes('nemotron'))
    expect(nemotronRows).toHaveLength(2)
    expect(nemotronRows[0]).toHaveTextContent('OpenRouter')
    expect(nemotronRows[1]).toHaveTextContent('Gemini')
    const freeRow = retryDialog.querySelector('[data-retry-model="openrouter/free"]')
    expect(freeRow).toHaveTextContent('OpenRouter')
  })

  it('closes the retry model menu with Escape and restores trigger focus', () => {
    render(
      <ChatMessage
        message={{ id: 6, role: 'model', content: 'An answer' }}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />
    )

    const retryButton = screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i })
    fireEvent.click(retryButton)
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })).not.toBeInTheDocument()
    expect(retryButton).toHaveFocus()
  })

  it('closes the retry model menu when focus moves to another message action', () => {
    render(
      <ChatMessage
        message={{ id: 9, role: 'model', content: 'Another answer' }}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i }))
    expect(screen.getByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })).toBeInTheDocument()

    fireEvent.focus(screen.getByRole('button', { name: /Copy|Kopyala/i }))

    expect(screen.queryByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })).not.toBeInTheDocument()
  })

  it('disables model retry while a response is being generated', () => {
    render(
      <ChatMessage
        message={{ id: 7, role: 'model', content: 'Wait for the active response', status: 'streaming' }}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
        retryDisabled
      />
    )

    const retryButton = screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i })
    expect(retryButton).toBeDisabled()
    fireEvent.click(retryButton)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('copies fenced code independently from the full message', async () => {
    writeText.mockResolvedValue()
    render(<ChatMessage message={{ id: 2, role: 'model', content: '```js\nconst answer = 42\n```' }} />)

    fireEvent.click(screen.getByRole('button', { name: /Copy code|Kodu kopyala/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const answer = 42'))
  })

  it('copies an unlabeled code fence without nesting preformatted blocks', async () => {
    writeText.mockResolvedValue()
    const { container } = render(<ChatMessage message={{ id: 2, role: 'model', content: '```\nconst answer = 42\n```' }} />)

    expect(container.querySelectorAll('pre')).toHaveLength(1)
    expect(container.querySelector('pre > code')).toHaveTextContent('const answer = 42')
    fireEvent.click(screen.getByRole('button', { name: /Copy code|Kodu kopyala/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const answer = 42'))
  })

  it('rerenders when only the generation error code changes', () => {
    const message = { id: 2, role: 'model', content: '', status: 'error' }
    const { rerender } = render(<ChatMessage message={message} />)

    rerender(<ChatMessage message={{ ...message, errorCode: 'timeout' }} />)

    expect(screen.getByText(i18n.t('chat.generation_errors.timeout'))).toBeInTheDocument()
  })

  it('reports clipboard failures without showing a false success state', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const toastError = vi.spyOn(toast, 'error')
    writeText.mockRejectedValue(new Error('permission denied'))
    render(<ChatMessage message={{ id: 3, role: 'model', content: 'Cannot copy this' }} />)

    fireEvent.click(screen.getByRole('button', { name: /Copy|Kopyala/i }))

    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(screen.queryByText(/Copied!|Kopyalandı!/i)).not.toBeInTheDocument()
    consoleError.mockRestore()
  })

  it('shows the automatic routing chain from router to resolved model', () => {
    render(<ChatMessage
      message={{
        id: 21,
        role: 'model',
        content: 'Auto answer',
        model: 'gemini-3.1-flash-lite',
        selectionMode: 'auto',
        routerModel: 'gemini-3.5-flash-lite',
        resolvedModel: 'gemini-3.5-flash-lite',
      }}
      modelLabels={modelLabels}
    />)

    expect(screen.getByTestId('auto-chain')).toHaveTextContent('Auto → Gemini 3.5 Flash Lite')
  })

  it('dims a message that is excluded from the request context', () => {
    render(<ChatMessage
      message={{
        id: 23,
        role: 'model',
        content: 'Excluded answer',
        status: 'done',
        contextExcluded: true,
      }}
      modelLabels={modelLabels}
    />)

    expect(screen.getByTestId('assistant-message')).toHaveAttribute('data-context-excluded', 'true')
  })

  it('renders response actions as icon-only buttons with intact accessible names', () => {
    const message = { id: 30, role: 'model', content: 'Compact actions', status: 'done' }
    render(
      <ChatMessage
        message={message}
        onRetry={vi.fn()}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />,
    )

    const copyButton = screen.getByRole('button', { name: /Copy|Kopyala/i })
    const retryButton = screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i })
    for (const button of [copyButton, retryButton]) {
      expect(button.className).toMatch(/hera-icon-button/)
      expect(button.textContent).toBe('')
    }
    fireEvent.click(copyButton)
    fireEvent.click(retryButton)
    expect(screen.getByRole('dialog', { name: /Try again with a model|Model ile yeniden dene/i })).toBeInTheDocument()
  })

  it('groups assistant actions and badges in a single pill bar', () => {
    const message = { id: 35, role: 'model', content: 'Pill actions', status: 'done', model: 'gemini-3.6-flash' }
    render(
      <ChatMessage
        message={message}
        onRetry={vi.fn()}
        retryModels={retryModels}
        modelLabels={modelLabels}
        currentModel="gemini-3.1-flash-lite"
      />,
    )

    const pill = screen.getByTestId('response-action-pill')
    expect(pill.className).toMatch(/rounded-full/)
    const copyButton = screen.getByRole('button', { name: /Copy|Kopyala/i })
    const retryButton = screen.getByRole('button', { name: /Try again with a model|Model ile yeniden dene/i })
    expect(pill.contains(copyButton)).toBe(true)
    expect(pill.contains(retryButton)).toBe(true)
    expect(pill.contains(screen.getByTestId('message-model'))).toBe(true)
    expect(screen.queryByTestId('response-action-rail')).not.toBeInTheDocument()
  })

  it('shows a frozen duration badge for completed responses with timing data', () => {
    render(<ChatMessage
      message={{
        id: 31,
        role: 'model',
        content: 'Timed answer',
        status: 'done',
        model: 'gemini-3.6-flash',
        startedAt: 1000,
        completedAt: 6400,
      }}
      modelLabels={modelLabels}
    />)

    expect(screen.getByTestId('response-duration')).toHaveTextContent('5.4 s')
    const modelBadge = screen.getByTestId('message-model')
    expect(modelBadge.className).toMatch(/border-primary/)
    expect(modelBadge).toHaveTextContent('Gemini 3.6 Flash')
  })

  it('hides the duration badge for legacy and failed responses', () => {
    const { rerender } = render(<ChatMessage
      message={{ id: 32, role: 'model', content: 'Legacy answer', status: 'done', model: 'gemini-3.6-flash' }}
      modelLabels={modelLabels}
    />)
    expect(screen.queryByTestId('response-duration')).not.toBeInTheDocument()
    expect(screen.getByTestId('message-model')).toBeInTheDocument()

    rerender(<ChatMessage
      message={{
        id: 33, role: 'model', content: 'Failed answer', status: 'error',
        startedAt: 1000, completedAt: 9000, errorCode: 'timeout',
      }}
      modelLabels={modelLabels}
    />)
    expect(screen.queryByTestId('response-duration')).not.toBeInTheDocument()
  })

  it('conceals only retry while keeping duration, model badge and copy', () => {
    render(<ChatMessage
      message={{
        id: 36, role: 'model', content: 'Hidden meta', status: 'done',
        model: 'gemini-3.6-flash', startedAt: 1000, completedAt: 6400,
      }}
      modelLabels={modelLabels}
      onRetry={vi.fn()}
      retryModels={retryModels}
      currentModel="gemini-3.1-flash-lite"
      concealMeta
    />)

    expect(screen.getByRole('button', { name: /Copy|Kopyala/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Try again with a model|Model ile yeniden dene/i })).not.toBeInTheDocument()
    expect(screen.getByTestId('response-duration')).toBeInTheDocument()
    expect(screen.getByTestId('message-model')).toBeInTheDocument()
  })

  it('shows a live duration badge while a response streams', () => {
    render(<ChatMessage
      message={{
        id: 34, role: 'model', content: 'Streaming answer', status: 'streaming',
        startedAt: Date.now() - 2500,
      }}
      modelLabels={modelLabels}
    />)

    expect(screen.getByTestId('response-duration')).toBeInTheDocument()
  })
})

describe('ChatMessage inline research citations', () => {
  it('only parses saved Markdown again when the rendered answer changes', () => {
    ReactMarkdown.mockClear()
    const message = { id: 'answer', role: 'model', status: 'completed', content: '**Answer**' }
    const { rerender } = render(<ChatMessage message={message} />)
    expect(ReactMarkdown).toHaveBeenCalledOnce()
    rerender(<ChatMessage message={message} searchCurrent retryDisabled />)
    expect(ReactMarkdown).toHaveBeenCalledOnce()
    rerender(<ChatMessage message={{ ...message, content: '**Updated**' }} />)
    expect(screen.getByText('Updated').tagName).toBe('STRONG')
  })

  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('opens the matching excerpt inline and returns focus to the exact citation when closed', () => {
    const url = 'https://example.com/report#results'
    render(<ChatMessage showSources message={{
      id: 'answer', role: 'model', status: 'completed', content: 'First finding [1]. Next finding [1]. Unknown [9].',
      sources: [{ index: 1, title: 'Market note', url, excerpt: 'Original source text.' }],
    }} />)

    const [first, second] = screen.getAllByRole('button', { name: 'Source 1' })
    expect(screen.queryByRole('button', { name: 'Source 9' })).not.toBeInTheDocument()
    expect(screen.getByText(/Unknown \[9\]/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Market note/ })).toHaveAttribute('href', url)

    fireEvent.click(second)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Source 1' })).toHaveTextContent('Original source text.')
    const article = screen.getByRole('link', { name: url })
    expect(article).toHaveFocus()
    expect(article).toHaveAttribute('href', url)

    fireEvent.keyDown(article, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Source 1' })).not.toBeInTheDocument()
    expect(second).toHaveFocus()
  })

  it('does not activate citations until text belongs to a saved response', () => {
    const message = { id: 'answer', role: 'model', status: 'streaming', content: 'Finding [1].' }
    const { rerender } = render(<ChatMessage message={message} />)
    expect(screen.queryByRole('button', { name: 'Source 1' })).not.toBeInTheDocument()
    rerender(<ChatMessage showSources message={{ ...message, status: 'cancelled', sources: [
      { index: 1, kind: 'url', title: 'Original page', url: 'https://example.com/page' },
    ] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Source 1' }))
    expect(within(screen.getByRole('region', { name: 'Source 1' })).getByText('Original page')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://example.com/page' })).toHaveAttribute('href', 'https://example.com/page')
    expect(screen.queryByText('Excerpt from retrieved text')).not.toBeInTheDocument()
  })
})

describe('ChatMessage malformed content', () => {
  it('renders a message whose content is not a string without crashing the panel', () => {
    render(<ChatMessage message={{ id: 'malformed-1', role: 'model', content: { unexpected: true } }} />)

    expect(screen.getByTestId('assistant-content')).toBeInTheDocument()
    expect(screen.getByTestId('assistant-content').textContent).toBe('')
  })
})

describe('ChatMessage long user message collapse', () => {
  const longText = Array.from({ length: 24 }, (_, index) => `Satır ${index + 1}: uzun sorunun parçası`).join('\n')
  const writeText = vi.fn()

  // jsdom yerleşim ölçmez (scrollHeight her zaman 0): taşma ölçümünü taklit ediyoruz.
  const setMeasuredLayout = (scrollHeight, clientHeight) => {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeight,
    })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => clientHeight,
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
  })

  afterEach(() => {
    delete HTMLElement.prototype.scrollHeight
    delete HTMLElement.prototype.clientHeight
  })

  it('collapses a long user message and expands it on demand', () => {
    setMeasuredLayout(620, 273)
    render(<ChatMessage message={{ id: 30, role: 'user', content: longText }} />)

    const toggle = screen.getByTestId('user-message-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle.textContent).toMatch(/Tümünü göster|Show more/i)
    expect(screen.getByTestId('user-message-body').className).toContain('max-h-[273px]')
    expect(screen.getByTestId('user-message-fade')).toBeInTheDocument()

    fireEvent.click(toggle)

    expect(screen.getByTestId('user-message-body').className).not.toContain('max-h-[273px]')
    expect(screen.queryByTestId('user-message-fade')).not.toBeInTheDocument()
    const collapseAgain = screen.getByTestId('user-message-toggle')
    expect(collapseAgain).toHaveAttribute('aria-expanded', 'true')
    expect(collapseAgain.textContent).toMatch(/Daha az göster|Show less/i)

    fireEvent.click(collapseAgain)

    expect(screen.getByTestId('user-message-body').className).toContain('max-h-[273px]')
    expect(screen.getByTestId('user-message-toggle')).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves a user message that fits without any toggle', () => {
    setMeasuredLayout(150, 150)
    render(<ChatMessage message={{ id: 31, role: 'user', content: 'Kısa soru' }} />)

    expect(screen.queryByTestId('user-message-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('user-message-fade')).not.toBeInTheDocument()
    expect(screen.getByTestId('user-message-body').textContent).toBe('Kısa soru')
  })

  it('never collapses assistant answers even when they overflow', () => {
    setMeasuredLayout(900, 273)
    render(<ChatMessage message={{ id: 32, role: 'model', content: longText }} />)

    expect(screen.queryByTestId('user-message-toggle')).not.toBeInTheDocument()
    expect(screen.getByTestId('assistant-content').textContent).toContain('Satır 24')
  })

  it('shows a search-opened message unclamped so the match is never hidden', () => {
    setMeasuredLayout(620, 273)
    render(<ChatMessage message={{ id: 33, role: 'user', content: longText }} searchCurrent />)

    const body = screen.getByTestId('user-message-body')
    expect(body.className).not.toContain('max-h-[273px]')
    expect(screen.queryByTestId('user-message-fade')).not.toBeInTheDocument()
    expect(body.textContent).toContain('Satır 24')
    expect(screen.getByTestId('user-message')).toHaveAttribute('data-search-current', 'true')
  })

  it('copies the full text of a collapsed message', async () => {
    writeText.mockResolvedValue()
    setMeasuredLayout(620, 273)
    render(<ChatMessage message={{ id: 34, role: 'user', content: longText }} />)

    fireEvent.click(screen.getByRole('button', { name: /Copy|Kopyala/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(longText))
  })

  it('renders markdown and hides the live timer for stale streaming messages when inactive', () => {
    render(
      <ChatMessage
        isActiveGeneration={false}
        message={{
          id: 99,
          role: 'model',
          status: 'streaming',
          startedAt: Date.now() - 3600_000,
          content: 'Finans dilinde **eskalasyon** artıştır.',
        }}
      />,
    )

    const bold = screen.getByText('eskalasyon')
    expect(bold.tagName).toBe('STRONG')
    expect(screen.queryByTestId('response-duration')).not.toBeInTheDocument()
  })
})
