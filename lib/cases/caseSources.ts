import 'server-only'
import { getAdminPageRequirement, hasPermissionRequirement, type AdminPageKey } from '@/lib/admin/accessModel'
import { processDecisionCases, supplyEndCases } from './builtInCaseSources'
import type { CaseActor, CaseTab, CaseType } from './caseTypes'

/** Vems ärenden som läses. companyId är null bara för superadmin som läser alla bolag. */
export type CaseSourceScope = {
  companyId: string | null
  customerId: string | null
  actorUserId: string
  isPlatformAdmin: boolean
  permissions: readonly string[]
}

/** En rad från en ärendekälla utanför arbetsköns egna tabeller. */
export type CaseSourceRow = {
  id: string
  type: CaseType
  customerId: string | null
  companyId: string
  gridOwnerId: string | null
  /** Nätägarens namn när källan bara har namnet. */
  gridOwnerName?: string | null
  title: string
  tab: CaseTab
  /** Läget och nästa steg i vanliga ord, utan tekniska koder. */
  status: string
  step: string
  who: CaseActor
  priority?: 'low' | 'normal' | 'high' | 'critical'
  /** Teknisk orsak. Visas bara för superadmin. */
  reason: string | null
  createdAt: string
  updatedAt: string
  /** Bara den tid som finns sparad. null visas som att tid saknas. */
  resolvedAt: string | null
  resolvedBy?: string | null
  href: string | null
  /** "<tabell>:<id>" när raden visar samma ärende som en rad i arbetskön. */
  replaces?: string
}

export type CaseSource = {
  key: string
  /** Behörighet som krävs, utöver att sidan själv är öppen. */
  allowed: (scope: CaseSourceScope) => boolean
  read: (scope: CaseSourceScope) => Promise<CaseSourceRow[]>
}

const mayOpen = (key: AdminPageKey) => (scope: CaseSourceScope) => scope.isPlatformAdmin
  || hasPermissionRequirement([...scope.permissions], getAdminPageRequirement(key))
const readsInfoRequests = mayOpen('customer.info_requests')

/**
 * Registreringspunkten för ärendekällor. Lägg till en rad här för att visa en ny källa på sidan
 * Ärenden och på kundkortet. Källan läser bara det bolag och den kund som scope anger.
 */
export const CASE_SOURCES: CaseSource[] = [
  { key: 'processbeslut', allowed: scope => readsInfoRequests(scope) && (scope.isPlatformAdmin || scope.permissions.includes('communication.read')), read: processDecisionCases },
  { key: 'slutfaktura', allowed: mayOpen('operations.tasks'), read: supplyEndCases },
]
