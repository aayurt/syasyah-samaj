import { describe, expect, it } from 'vitest'
import { capabilitiesFor } from './capabilities'

describe('COA capabilities', () => {
  it('gives super-admin and admin full central rights', () => {
    for (const role of ['super-admin', 'admin']) {
      const caps = capabilitiesFor(role)
      expect(caps.scope).toBe('central')
      expect(caps.canView && caps.canCreate && caps.canEdit && caps.canDelete).toBe(true)
      expect(caps.canManageTemplates).toBe(true)
      expect(caps.canCreateSharedHeadings).toBe(true)
    }
  })

  it('lets central executives manage accounts but not shared headings or templates', () => {
    for (const role of ['central-exec', 'central-treasurer']) {
      const caps = capabilitiesFor(role)
      expect(caps.scope).toBe('central')
      expect(caps.canCreate).toBe(true)
      expect(caps.canSeeTemplates).toBe(true)
      expect(caps.canManageTemplates).toBe(false)
      expect(caps.canCreateSharedHeadings).toBe(false)
    }
  })

  it('keeps central auditors read-only', () => {
    const caps = capabilitiesFor('central-auditor')
    expect(caps.canView).toBe(true)
    expect(caps.canCreate).toBe(false)
    expect(caps.canEdit).toBe(false)
    expect(caps.canDelete).toBe(false)
    expect(caps.canInitializeChart).toBe(false)
  })

  it('keeps viewers read-only', () => {
    const caps = capabilitiesFor('viewer')
    expect(caps.canView).toBe(true)
    expect(caps.canCreate).toBe(false)
    expect(caps.canSeeTemplates).toBe(false)
    expect(caps.canSeeMappings).toBe(false)
  })

  it('gives branch writers own-scope rights without central tabs', () => {
    for (const role of ['illaka-chair', 'illaka-treasurer', 'illaka-accountant']) {
      const caps = capabilitiesFor(role)
      expect(caps.scope).toBe('illaka')
      expect(caps.canCreate).toBe(true)
      expect(caps.canSeeTemplates).toBe(false)
      expect(caps.canSeeMappings).toBe(false)
      expect(caps.canCreateSharedHeadings).toBe(false)
    }
  })

  it('makes remaining branch roles read-only', () => {
    for (const role of ['illaka-secretary', 'illaka-member-officer']) {
      const caps = capabilitiesFor(role)
      expect(caps.scope).toBe('illaka')
      expect(caps.canView).toBe(true)
      expect(caps.canCreate).toBe(false)
    }
  })

  it('denies unknown roles', () => {
    expect(capabilitiesFor('user').canView).toBe(false)
    expect(capabilitiesFor(undefined).canView).toBe(false)
  })
})
