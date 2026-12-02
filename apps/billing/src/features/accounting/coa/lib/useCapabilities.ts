import { useMemo } from 'react'
import { useTenant } from '../../../../lib/tenant'
import { capabilitiesFor } from './capabilities'
import type { CoaCapabilities } from './types'

/** UI capabilities for the active session role (server access still wins). */
export function useCapabilities(): CoaCapabilities {
  const { role } = useTenant()
  return useMemo(() => capabilitiesFor(role), [role])
}
