import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, it } from 'vitest'

import i18n from '../i18n'
import QuickCommandSettings from './QuickCommandSettings'

let stored

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stored = {}
  chrome.storage.local.get.mockImplementation(async () => stored)
  chrome.storage.local.set.mockImplementation(async changes => { stored = { ...stored, ...changes } })
})

function SettingsHarness() {
  const [commands, setCommands] = useState(stored.quickCommands)
  return <QuickCommandSettings commands={commands} onChange={setCommands} />
}

async function add(name, prompt) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Command name' }), { target: { value: name } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Command prompt' }), { target: { value: prompt } })
  fireEvent.click(screen.getByRole('button', { name: 'Add command' }))
  await screen.findByText(name, { exact: true })
}

it('validates, saves, reorders, edits and deletes persisted commands', async () => {
  const view = render(<SettingsHarness />)
  fireEvent.click(screen.getByRole('button', { name: 'Add command' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a name, a prompt, and at least one input type.')
  await add('Summarize the page', 'Use three bullets')
  await add('Review the text', 'Check clarity')
  fireEvent.click(within(screen.getByText('Review the text').closest('li')).getByRole('button', { name: 'Move up' }))
  await waitFor(() => expect(stored.quickCommands.map(command => command.title)).toEqual(['Review the text', 'Summarize the page']))

  view.unmount()
  render(<SettingsHarness />)
  const first = screen.getByText('Review the text').closest('li')
  fireEvent.click(within(first).getByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Command name' }), { target: { value: 'Review notes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  const updated = await screen.findByText('Review notes')
  fireEvent.click(within(updated.closest('li')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(stored.quickCommands.map(command => command.title)).toEqual(['Summarize the page']))
})
