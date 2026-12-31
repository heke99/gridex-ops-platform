import type { GridOwnerDataRequestRow, OutboundRequestRow } from '@/lib/cis/types'
import type { AuditLogRow, CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type {
  CustomerAuthorizationDocumentRow,
  PowerOfAttorneyRow,
  SupplierSwitchRequestRow,
} from '@/lib/operations/types'

export type CustomerAuthorizationDocumentsCardProps = {
  customerId: string
  contracts?: { id: string; name: string; start: string | null; siteId: string | null }[]
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  documents: CustomerAuthorizationDocumentRow[]
  powersOfAttorney: PowerOfAttorneyRow[]
}

export type RelationsResponse = {
  gridOwnerDataRequests: GridOwnerDataRequestRow[]
  outboundRequests: OutboundRequestRow[]
  switchRequests: SupplierSwitchRequestRow[]
  documentAuditLogs: AuditLogRow[]
  documentAuditLogsHasMore?: boolean
  manualMailings?: ManualMailing[]
}

/** Ett manuellt mejl med fullmakten som bilaga. */
export type ManualMailing = {
  id: string
  power_of_attorney_id: string
  to_email: string
  case_reference: string | null
  status: string
  delivery_status: string | null
  queued_at: string
  sent_at: string | null
}

export type DocumentFlowStep = {
  label: string
  value: string
  href?: string
  tone: string
}

export type TimelineLink = {
  label: string
  href: string
}

export type TimelineItem = {
  id: string
  occurredAt: string
  title: string
  description: string
  tone: string
  links: TimelineLink[]
}

export type DocumentRelationsBundle = {
  matchingGridOwnerRequests: GridOwnerDataRequestRow[]
  matchingSwitchRequests: SupplierSwitchRequestRow[]
  matchingOutbounds: OutboundRequestRow[]
  matchingAuditLogs: AuditLogRow[]
}
