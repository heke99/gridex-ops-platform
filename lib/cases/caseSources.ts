import 'server-only'
import { getAdminPageRequirement, hasPermissionRequirement, type AdminPageKey } from '@/lib/admin/accessModel'
import { canReadSignatureCases, signatureCases } from './signatureCases'
import { customerBlockerCases } from './blockerCases'
import { processDecisionCases, supplyEndCases } from './builtInCaseSources'
import { invoiceDraftCases } from './invoiceDraftCases'
import { meteringImportCases } from './meteringImportCases'
import { meteringMailCases } from './meteringMailCases'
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
  /** Källans egen typ. Visas bara för superadmin. */
  kind?: string | null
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
  dueAt?: string | null
  /** Bara den tid som finns sparad. null visas som att tid saknas. */
  resolvedAt: string | null
  resolvedBy?: string | null
  href: string | null
  /** "<tabell>:<id>" för de rader i arbetskön som är samma ärende och därför inte ska visas en gång till. */
  replaces?: string[]
}

export type CaseSource = {
  key: string
  /** Namnet som visas när källan inte går att läsa. */
  label: string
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
  { key: 'signering', label: 'avtal för underskrift', allowed: canReadSignatureCases, read: signatureCases },
  { key: 'fakturautkast', label: 'fakturautkast', allowed: mayOpen('billing.workspace'), read: invoiceDraftCases },
  { key: 'processbeslut', label: 'svar på uppgiftsbegäran', allowed: scope => readsInfoRequests(scope) && (scope.isPlatformAdmin || scope.permissions.includes('communication.read')), read: processDecisionCases },
  { key: 'slutfaktura', label: 'kontroll av slutfakturor', allowed: mayOpen('operations.tasks'), read: supplyEndCases },
  { key: 'matvarden_mejl', label: 'mätvärden via mejl', allowed: scope => scope.isPlatformAdmin || hasPermissionRequirement([...scope.permissions], { anyOf: ['metering.read', 'metering.write'] }), read: meteringMailCases },
  { key: 'matvarden_inlasning', label: 'inläsning av mätvärden', allowed: scope => scope.isPlatformAdmin || hasPermissionRequirement([...scope.permissions], { anyOf: ['metering.read', 'switching.read', 'billing_underlay.read'] }), read: meteringImportCases },
  // Samma nyckel som tabellen, så att databasens kvitto på vem som löste ärendet hittas.
  { key: 'customer_blockers', label: 'saknade uppgifter', allowed: mayOpen('operations.tasks'), read: customerBlockerCases },
]
