import { describe, expect, it } from 'vitest'

import { getQuickCommandInputTypes, normalizeQuickCommands, saveQuickCommand } from './quickCommands.js'

describe('custom quick commands', () => {
  it('creates and edits a command without rewriting the prompt text', () => {
    const [initial] = saveQuickCommand([], { title: ' Review ', prompt: '  Check the tone\n', inputTypes: ['text'] })
    expect(initial).toMatchObject({ title: 'Review', prompt: '  Check the tone\n', inputTypes: ['text'] })
    expect(saveQuickCommand([initial], { ...initial, title: 'Review file', inputTypes: ['file'] }))
      .toEqual([{ ...initial, title: 'Review file', inputTypes: ['file'] }])
  })

  it('rejects incomplete commands and filters invalid stored values', () => {
    expect(() => saveQuickCommand([], { title: 'Name', prompt: '  ', inputTypes: ['text'] })).toThrow('quick_command_invalid')
    expect(normalizeQuickCommands([{ id: 'bad', title: 'Name', prompt: 'Check', inputTypes: 'text' }])).toEqual([])
  })

  it('distinguishes text, image and other attachments', () => {
    expect([...getQuickCommandInputTypes('Context', [{ mimeType: 'image/png' }, { mimeType: 'application/pdf' }])])
      .toEqual(['text', 'image', 'file'])
  })
})
