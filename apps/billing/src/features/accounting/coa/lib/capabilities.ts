import type { CoaCapabilities } from './types'

const NONE: CoaCapabilities = {
  scope: 'none',
  canView: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canDeactivate: false,
  canInitializeChart: false,
  canSeeTemplates: false,
  canManageTemplates: false,
  canSeeMappings: false,
  canManageMappings: false,
  canCreateSharedHeadings: false,
}

const FULL_CENTRAL: CoaCapabilities = {
  scope: 'central',
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
  canDeactivate: true,
  canInitializeChart: true,
  canSeeTemplates: true,
  canManageTemplates: true,
  canSeeMappings: true,
  canManageMappings: true,
  canCreateSharedHeadings: true,
}

/** Central roles that may manage the chart (but not templates/mappings writes). */
const CENTRAL_EDITOR = {
  ...FULL_CENTRAL,
  canManageTemplates: false,
  canManageMappings: false,
  canCreateSharedHeadings: false,
}

/** Central roles that may only read. */
const CENTRAL_READER: CoaCapabilities = {
  ...CENTRAL_EDITOR,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canDeactivate: false,
  canInitializeChart: false,
}

/** Illaka (branch) roles: own-scope writes. */
const ILLAKA_EDITOR: CoaCapabilities = {
  ...NONE,
  scope: 'illaka',
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
  canDeactivate: true,
  canInitializeChart: true,
}

const ILLAKA_READER: CoaCapabilities = {
  ...ILLAKA_EDITOR,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canDeactivate: false,
  canInitializeChart: false,
}

const VIEWER: CoaCapabilities = {
  ...NONE,
  canView: true,
}

/** Illaka roles allowed to change the chart; the other branch roles are read-only. */
export const ILLAKA_WRITER_ROLES = ['illaka-chair', 'illaka-treasurer', 'illaka-accountant']

export const CENTRAL_ROLES = [
  'super-admin',
  'admin',
  'central-exec',
  'central-treasurer',
  'central-auditor',
]

/** Derive UI capabilities from the session role. Never a substitute for server access. */
export function capabilitiesFor(role?: string | null): CoaCapabilities {
  switch (role) {
    case 'super-admin':
    case 'admin':
      return FULL_CENTRAL
    case 'central-exec':
    case 'central-treasurer':
      return CENTRAL_EDITOR
    case 'central-auditor':
      return CENTRAL_READER
    case 'viewer':
      return VIEWER
    default:
      if (role && ILLAKA_WRITER_ROLES.includes(role)) return ILLAKA_EDITOR
      if (role && role.startsWith('illaka-')) return ILLAKA_READER
      return NONE
  }
}
