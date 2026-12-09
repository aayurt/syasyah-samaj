import { describe, it, expect } from 'vitest'
import { MEMBER_FORM_LABELS } from './memberFormLabels'

describe('member form labels', () => {
  it('has an English label for every Nepali label', () => {
    const neKeys = Object.keys(MEMBER_FORM_LABELS.ne).sort()
    const enKeys = Object.keys(MEMBER_FORM_LABELS.en).sort()
    expect(enKeys).toEqual(neKeys)
    for (const key of neKeys) {
      expect(MEMBER_FORM_LABELS.en[key as keyof typeof MEMBER_FORM_LABELS.en]).toBeTruthy()
      expect(MEMBER_FORM_LABELS.ne[key as keyof typeof MEMBER_FORM_LABELS.ne]).toBeTruthy()
    }
  })
})
