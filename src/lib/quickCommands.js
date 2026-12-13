export const QUICK_COMMANDS_KEY = 'quickCommands'
export const QUICK_COMMAND_INPUT_TYPES = ['text', 'image', 'file']
export const QUICK_COMMAND_LIMIT = 30
export const QUICK_COMMAND_TITLE_LIMIT = 60
export const QUICK_COMMAND_PROMPT_LIMIT = 4000

function commandFields(command) {
  const inputTypes = Array.isArray(command?.inputTypes) ? command.inputTypes : []
  return {
    title: typeof command?.title === 'string' ? command.title.trim() : '',
    prompt: typeof command?.prompt === 'string' ? command.prompt : '',
    inputTypes: QUICK_COMMAND_INPUT_TYPES.filter(type => inputTypes.includes(type)),
  }
}

function fieldsValid({ title, prompt, inputTypes }) {
  return title.length > 0 && title.length <= QUICK_COMMAND_TITLE_LIMIT
    && prompt.trim().length > 0 && prompt.length <= QUICK_COMMAND_PROMPT_LIMIT && inputTypes.length > 0
}

export function normalizeQuickCommands(value) {
  if (!Array.isArray(value)) return []
  const commands = new Map()
  for (const command of value) {
    const fields = commandFields(command)
    if (typeof command?.id === 'string' && command.id && !commands.has(command.id) && fieldsValid(fields)) {
      commands.set(command.id, { id: command.id, ...fields })
      if (commands.size === QUICK_COMMAND_LIMIT) break
    }
  }
  return [...commands.values()]
}

export function saveQuickCommand(commands, draft) {
  const fields = commandFields(draft)
  if (!fieldsValid(fields)) throw new Error('quick_command_invalid')
  const current = normalizeQuickCommands(commands)
  if (draft.id) {
    if (!current.some(command => command.id === draft.id)) throw new Error('quick_command_missing')
    return current.map(command => command.id === draft.id ? { id: command.id, ...fields } : command)
  }
  if (current.length >= QUICK_COMMAND_LIMIT) throw new Error('quick_command_limit')
  return [...current, { id: crypto.randomUUID(), ...fields }]
}

export function getQuickCommandInputTypes(text, attachments = []) {
  const present = new Set()
  if (String(text || '').trim()) present.add('text')
  for (const attachment of attachments) {
    present.add(attachment?.mimeType?.startsWith('image/') ? 'image' : 'file')
  }
  return present
}
