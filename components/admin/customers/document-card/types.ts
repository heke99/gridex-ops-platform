import type { GridOwnerDataRequestRow, OutboundRequestRow } from '@/lib/cis/types'
import type { AuditLogRow, CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type {
  CustomerAuthorizationDocumentRow,
  PowerOfAttorneyRow,
  SupplierSwitchRequestRow,
} from '@/lib/operations/types'

export type CustomerAuthorizationDocumentsCardProps = {
  customerId: string
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  documents: CustomerAuthorizationDocumentRow[]
  powersOfAttorney: PowerOfAttorneyRow[]
  /** Plan §11 decision 4: company staff get the fullmakt-only upload form. */
  companyStaff?: boolean
  /** Plan §11 decision 3: contracts a fullmakt can be bound to (same customer). */
  contracts?: Array<{ id: string; siteId: string | null; label: string }>
}

export type RelationsResponse = {
  gridOwnerDataRequests: GridOwnerDataRequestRow[]
  outboundRequests: OutboundRequestRow[]
  switchRequests: SupplierSwitchRequestRow[]
  documentAuditLogs: AuditLogRow[]
  /** AVT-085: paging of the document audit history; absent from older callers. */
  documentAuditPage?: DocumentAuditPage
  /** AVT-085: manual e-mail chain (role-gated); absent from older callers. */
  manualMail?: ManualMailChain
}

export type DocumentAuditPage = {
  limit: number
  returned: number
  hasMore: boolean
  /** Opaque cursor for the next (older) page; null when complete. */
  nextCursor: string | null
}

export type ManualMailAttachment = {
  filename: string | null
  kind: string | null
  sha256: string | null
  sizeBytes: number | null
  poaId: string | null
}

export type ManualMailDeliveryEvent = {
  id: string
  type: string
  occurredAt: string | null
}

export type ManualMailReply = {
  id: string
  receivedAt: string | null
  resolutionStatus: string | null
  processingState: string | null
}

/** One send attempt (manual_email_outbox row) with its request, delivery and replies. */
export type ManualMailAttempt = {
  id: string
  requestId: string | null
  requestType: string | null
  caseReference: string | null
  poaId: string | null
  contractId: string | null
  recipient: string | null
  channel: 'email'
  status: string | null
  deliveryStatus: string | null
  queuedAt: string | null
  sentAt: string | null
  deliveredAt: string | null
  bouncedAt: string | null
  complainedAt: string | null
  failedAt: string | null
  deliveryUncertainAt: string | null
  lastErrorCode: string | null
  attachments: ManualMailAttachment[]
  deliveryEvents: ManualMailDeliveryEvent[]
  replies: ManualMailReply[]
}

export type ManualMailChain =
  | { visible: false; reason: 'missing_permission' }
  | { visible: true; complete: boolean; attempts: ManualMailAttempt[]; error?: string }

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