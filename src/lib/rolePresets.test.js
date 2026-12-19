import { describe, expect, it } from 'vitest'

import { ROLE_PRESETS } from './rolePresets'

describe('ROLE_PRESETS', () => {
  it('defines five distinct role presets with label and prompt i18n keys', () => {
    expect(ROLE_PRESETS).toHaveLength(5)
    expect(new Set(ROLE_PRESETS.map(p => p.id)).size).toBe(5)
    for (const preset of ROLE_PRESETS) {
      expect(preset.labelKey).toMatch(/^setup\.ai\.presets\./)
      expect(preset.promptKey).toMatch(/^setup\.ai\.presets\./)
    }
  })
})
