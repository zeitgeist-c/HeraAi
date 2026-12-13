import { render, screen } from '@testing-library/react'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { normalizeResearchSources, remarkResearchCitations } from './researchSources.js'

const schema = {
  ...defaultSchema,
  attributes: { ...defaultSchema.attributes, span: [...(defaultSchema.attributes.span || []), 'dataCitationIndex'] },
}

function renderCitations(markdown, sources) {
  return render(<ReactMarkdown
    remarkPlugins={[remarkGfm, [remarkResearchCitations, sources]]}
    rehypePlugins={[[rehypeSanitize, schema]]}
  >{markdown}</ReactMarkdown>)
}

describe('saved research sources', () => {
  it('preserves source fragments and excerpts while rejecting invalid and private URLs', () => {
    const filtered = normalizeResearchSources([
      { index: 1, title: 'Public article', url: 'https://example.com/a#part', excerpt: 'a'.repeat(1100) },
      { index: 2, url: 'file:///tmp/document' },
      { index: 3, url: 'http://localhost/page' },
      { index: 4, url: 'https://user@example.com/' },
    ])
    expect(filtered).toEqual([{ index: 1, title: 'Public article', url: 'https://example.com/a#part', excerpt: 'a'.repeat(1000) }])
  })

  it('maps repeated citation markers to one known source without rewriting links or code', () => {
    const { container } = renderCitations(
      'First [1]. **Second [1]**. Missing [8]. `[1]` [1](https://example.org/)\n\n```text\n[1]\n```',
      [{ index: 1, url: 'https://example.com/article' }],
    )
    expect(container.querySelectorAll('span[data-citation-index="1"]')).toHaveLength(2)
    expect(container).toHaveTextContent('Missing [8].')
    expect(screen.getByRole('link', { name: '1' })).toHaveAttribute('href', 'https://example.org/')
    expect(container.querySelector('code [data-citation-index]')).toBeNull()
    expect(container.querySelectorAll('code')).toHaveLength(2)
  })

  it('keeps ambiguous and unindexed sources as literal citations', () => {
    const { container } = renderCitations('Research [1] and [2].', [
      { index: 1, url: 'https://example.com/' },
      { index: 1, url: 'https://example.org/' },
      { url: 'https://example.net/' },
    ])
    expect(container).toHaveTextContent('Research [1] and [2].')
    expect(container.querySelector('[data-citation-index]')).toBeNull()
  })
})
