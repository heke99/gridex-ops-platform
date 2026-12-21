import type {ExpectedContext} from './prodatReportingPermissionContext'
import type { ProdatRegisterEvidence } from '@/lib/ediel/prodat/prodatRegisterEvidence'
import type { ProdatMeterRegisterInput } from '@/lib/ediel/prodat/prodatRegisterInput'
import type { ProdatDateInputs } from '@/lib/ediel/prodat/render/dateSegments'
// lib/ediel/prodat/types.ts

import type { EdielAckStatus } from '@/lib/ediel/types'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type { ProdatBusinessContext } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import type { EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'

export type ProdatEngineCode =
  | 'Z01'
  | 'Z02'
  | 'Z03'
  | 'Z04'
  | 'Z05'
  | 'Z06'
  | 'Z08'
  | 'Z09'
  | 'Z10'
  | 'Z13'
  | 'Z14'
  | 'Z15'
  | 'Z18'

export type ProdatEngineMode = 'test' | 'production'

export type ProdatEnginePortalSnapshot = Record<string, unknown> | null

export type ProdatEngineActorContext = {
  senderEdielId: string
  receiverEdielId: string
  senderName?: string | null
  receiverName?: string | null
}

export type ProdatEngineRouteContext = {
  senderSubAddress?: string | null
  receiverSubAddress?: string | null
  applicationReference?: string | null
  communicationRouteId?: string | null
  receiverEmail?: string | null
  mailbox?: string | null
  routeDecisionReason?: string | null
}

export type ProdatEngineVersionContext = {
  selectedVersion: string
  messageTypeToken: string
  acceptedVersions?: string[]
  selectedRuleId?: string | null
}

/** Explicit invoice recipient; never derived from the ultimate customer. */
export type ProdatEngineInvoiceeContext = {
  id?: string | null
  idCodeListQualifier?: string | null
  idAgency?: '89' | '260'
  name: string
  nameLines?: readonly string[]
  address?: string | null
  addressLines?: readonly string[]
  city?: string | null
  postalCode?: string | null
  country?: string | null
}

export type ProdatEngineProductionContext = ProdatDateInputs & Omit<ProdatMeterRegisterInput, 'registerIndex'> & {
  registers?: readonly ProdatMeterRegisterInput[]
  meterPointIdAgency?: '9' | '89'
  code: ProdatEngineCode
  bgmReference: string
  transactionReference: string
  senderEdielId: string
  receiverEdielId: string
  /** Legal counterparties may differ from the technical UNB routing actors.
   * NAD+FR (P26.A field 207) is always the legal sender: the UNB sender, which
   * is the ombud for a represented tenant, is never a substitute. */
  legalSenderId: string
  legalReceiverId?: string | null
  legalSenderCountry?: string | null
  legalReceiverCountry?: string | null
  customerName: string
  customerNameLines?: readonly string[]
  customerIdAgency?: '89' | '260'
  customerAddressLines?: readonly string[]
  siteAddressLines?: readonly string[]
  siteIdAgency?: '9' | '89'
  invoicee?: ProdatEngineInvoiceeContext | null
  customerId?: string | null
  customerIdCodeListQualifier?: string | null
  meterPointId: string
  gridAreaId?: string | null
  startDate?: string | null
  endDate?: string | null
  customerAddress?: string | null
  customerCity?: string | null
  customerPostalCode?: string | null
  customerCountry?: string | null
  siteAddress?: string | null
  siteCity?: string | null
  sitePostalCode?: string | null
  siteCountry?: string | null
  reasonForTransaction?: string | null
  contractClosureReason?: string | null
  meteringMethod?: string | null
  reportingFrequency?: string | null
  installationDirection?: string | null
  permissionStatus?: string | null
  permissionPurpose?: string | null
  permissionEndReason?: string | null
  permissionId?: string | null
  permissionTimestamp?: string | null
  permissionEndDate?: string | null
  energyProductId?: string | null
  powerOfAttorneyReference?: string | null
  balanceResponsibleId?: string | null
  /** Explicit business context; never inferred from free text. */
  businessContext?: ProdatBusinessContext | null
  /** Tenant/counterparty capability evidence for bilateral-only PRODAT variants. */
  bilateralCapabilityVerified?: boolean | null
  /** Energidelning (S19, P 27.A): bolagets eget aktiveringsbevis; utan det hålls förmågan. */
  requestedCapability?: 'energy_sharing' | null
  capabilityActivation?: EdielCapabilityActivation | null
  /**
   * Factual inputs for every official PRODAT D cell. Production rendering fails
   * closed when the central condition engine cannot determine a D condition.
   */
  reportingContext?:ExpectedContext
  dependentConditionFacts?: ProdatDependentConditionFacts | null
}

/** Context accepted only by the legacy renderProdat26A adapter; see engine.ts. */
export type ProdatLegacyAdapterContext = Omit<ProdatEngineProductionContext, 'legalSenderId'> & {
  legalSenderId?: string | null
}

export type ProdatEngineInput = {
  code: ProdatEngineCode
  variant?: string | null
  mode: ProdatEngineMode
  actor: ProdatEngineActorContext
  route: ProdatEngineRouteContext
  version: ProdatEngineVersionContext
  context: ProdatEngineProductionContext
  portalSnapshot?: ProdatEnginePortalSnapshot
  generatedAt?: Date
}

export type ProdatEngineValidationIssue = {
  severity: 'error' | 'warning'
  code: string
  title: string
  description: string
}

export type ProdatEngineAckExpectation = {
  requiresContrl: boolean
  requiresAperak: boolean
  contrlStatus: EdielAckStatus
  aperakStatus: EdielAckStatus
  utiltsErrStatus: EdielAckStatus
  ackDueAt: string | null
}

export type ProdatEngineDiagnostics = {
  reportingReadiness?:'unqualified'|'not_applicable'
  dateEventReadiness?:'unqualified'|'not_applicable'

  engine: 'prodat'
  registerCount?: number
  registerEvidence?: ProdatRegisterEvidence
  renderer: string
  code: ProdatEngineCode
  variant?: string | null
  mode?: ProdatEngineMode
  lineItemReference: string
  bgmReference: string
  reasonForTransaction: string | null
  meteringMethod: string | null
  objectIdentifierMissing?: boolean
  hasPortalSnapshot: boolean
  segmentCountBeforeEnvelope: number
  routeDecisionReason?: string | null
  selectedVersion?: string | null
  profileKey?: string | null
  acceptedVersions?: string[]
  rulebookProcessGroup?: string | null
  rulebookApplicationReference?: string | null
  rulebookIssues?: Array<Record<string, unknown>>
  canonicalPolicySourceTrace?: Array<Record<string, unknown>>
  dependentConditionStatuses?: Array<Record<string, unknown>>
}

export type ProdatEngineRenderResult = {
  segments: string[]
  diagnostics: ProdatEngineDiagnostics
  issues: ProdatEngineValidationIssue[]
  ackExpectation?: ProdatEngineAckExpectation
}

export type ProdatSnapshotAssertion = {
  name: string
  expected: string[]
  actual: string[]
  passed: boolean
  diff: string[]
}