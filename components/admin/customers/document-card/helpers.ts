import type { GridOwnerDataRequestRow, OutboundRequestRow } from '@/lib/cis/types'
import type { AuditLogRow } from '@/lib/masterdata/types'
import type {
  CustomerAuthorizationDocumentRow,
  PowerOfAttorneyRow,
  SupplierSwitchRequestRow,
} from '@/lib/operations/types'
import { derivePowerOfAttorneyLifecycleStatus } from '@/lib/customers/poaReadiness'
import type {
  DocumentFlowStep,
  DocumentRelationsBundle,
  ManualMailAttachment,
  ManualMailAttempt,
  RelationsResponse,
  TimelineItem,
  TimelineLink,
} from './types'

export const RELATIONS_LOAD_ERROR = 'Kedjan kunde inte hämtas. Ladda om sidan för att försöka igen.'

/** The card's relations state from one relations response, chain included
 * (manual e-mail and audit paging), so the history list needs no request of its
 * own. A failed load is shown as an incomplete chain, never as an empty one. */
export function relationsFromResponse(json: Partial<RelationsResponse> | null): RelationsResponse {
  if (!json) {
    return { gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [],
      manualMail: { visible: true, complete: false, attempts: [], error: RELATIONS_LOAD_ERROR } }
  }
  return {
    gridOwnerDataRequests: json.gridOwnerDataRequests ?? [],
    outboundRequests: json.outboundRequests ?? [],
    switchRequests: json.switchRequests ?? [],
    documentAuditLogs: json.documentAuditLogs ?? [],
    ...(json.documentAuditPage ? { documentAuditPage: json.documentAuditPage } : {}),
    ...(json.manualMail ? { manualMail: json.manualMail } : {}),
  }
}

export function formatDateTime(value: string | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('sv-SE')
}

export function documentTypeLabel(value: CustomerAuthorizationDocumentRow['document_type']) {
  return value === 'power_of_attorney' ? 'Fullmakt' : 'Komplett avtal'
}

export function getPowerOfAttorneyForDocument(
  documentRow: CustomerAuthorizationDocumentRow,
  powersOfAttorney: PowerOfAttorneyRow[]
): PowerOfAttorneyRow | null {
  if (!documentRow.power_of_attorney_id) return null
  return powersOfAttorney.find((row) => row.id === documentRow.power_of_attorney_id) ?? null
}

export function getRecordValue(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return (value as Record<string, unknown>)[key]
}

export function getString(value: unknown, key: string): string | null {
  const raw = getRecordValue(value, key)
  return typeof raw === 'string' ? raw : null
}

export function getStringArray(value: unknown, key: string): string[] {
  const raw = getRecordValue(value, key)
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string') : []
}

export function statusBadgeClass(status: string) {
  switch (status) {
    case 'active':
    case 'signed':
    case 'received':
    case 'completed':
    case 'acknowledged':
      return 'bg-emerald-100 text-emerald-700'
    case 'archived':
    case 'revoked':
    case 'cancelled':
      return 'bg-slate-200 text-slate-700'
    case 'failed':
    case 'rejected':
      return 'bg-red-100 text-red-700'
    default:
      return 'bg-amber-100 text-amber-700'
  }
}

export function uploadResultClass(status: 'idle' | 'success' | 'duplicate' | 'error') {
  switch (status) {
    case 'success':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800'
    case 'duplicate':
      return 'border-amber-200 bg-amber-50 text-amber-800'
    case 'error':
      return 'border-red-200 bg-red-50 text-red-800'
    default:
      return 'border-slate-200 bg-slate-50 text-slate-700'
  }
}

export function documentFlowBadge(
  documentRow: CustomerAuthorizationDocumentRow,
  allDocuments: CustomerAuthorizationDocumentRow[]
): { label: string; className: string } {
  const replacesAnotherDocument = allDocuments.some(
    (row) => row.replaced_document_id === documentRow.id
  )

  if (replacesAnotherDocument) {
    return {
      label: 'Ersättningsdokument',
      className: 'bg-emerald-100 text-emerald-700',
    }
  }

  if (documentRow.status === 'archived' && documentRow.replaced_document_id) {
    return {
      label: 'Ersatt',
      className: 'bg-slate-200 text-slate-700',
    }
  }

  return {
    label: 'Nytt dokument',
    className: 'bg-emerald-100 text-emerald-700',
  }
}

export function buildGridOwnerRequestHref(customerId: string, requestId?: string | null) {
  if (requestId) return `/admin/operations/grid-owner-requests/${requestId}`
  return `/admin/customers/${customerId}#billing-metering`
}

export function buildOutboundHref(outbound: OutboundRequestRow) {
  return outbound.channel_type === 'unresolved'
    ? '/admin/outbound/unresolved'
    : '/admin/outbound'
}

export function sortOutboundByLatestActivity(
  rows: OutboundRequestRow[]
): OutboundRequestRow[] {
  return [...rows].sort((a, b) => {
    const aTime = new Date(
      a.acknowledged_at ?? a.failed_at ?? a.sent_at ?? a.prepared_at ?? a.queued_at ?? a.created_at
    ).getTime()
    const bTime = new Date(
      b.acknowledged_at ?? b.failed_at ?? b.sent_at ?? b.prepared_at ?? b.queued_at ?? b.created_at
    ).getTime()
    return bTime - aTime
  })
}

export function buildDocumentFlowSteps(params: {
  customerId: string
  documentRow: CustomerAuthorizationDocumentRow
  linkedPowerOfAttorney: PowerOfAttorneyRow | null
  matchingGridOwnerRequests: GridOwnerDataRequestRow[]
  matchingSwitchRequests: SupplierSwitchRequestRow[]
  matchingOutbounds: OutboundRequestRow[]
}): DocumentFlowStep[] {
  const latestGridOwnerRequest =
    [...params.matchingGridOwnerRequests].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )[0] ?? null

  const latestSwitchRequest =
    [...params.matchingSwitchRequests].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )[0] ?? null

  const latestOutbound = sortOutboundByLatestActivity(params.matchingOutbounds)[0] ?? null

  const responseValue = latestOutbound
    ? latestOutbound.status === 'acknowledged'
      ? 'Kvittens mottagen'
      : latestOutbound.status === 'sent'
        ? 'Skickad, inväntar svar'
        : latestOutbound.status === 'failed'
          ? 'Svar/försök felade'
          : latestOutbound.status === 'cancelled'
            ? 'Stoppad efter arkivering'
            : 'Ingen slutrespons ännu'
    : latestGridOwnerRequest?.status === 'received'
      ? 'Underlag mottaget'
      : latestSwitchRequest?.status === 'completed'
        ? 'Switch slutförd'
        : 'Ingen respons ännu'

  return [
    {
      label: 'Dokument',
      value: params.documentRow.status,
      tone: statusBadgeClass(params.documentRow.status),
    },
    {
      label: 'Fullmakt',
      value: params.linkedPowerOfAttorney?.status ?? 'saknas',
      tone: statusBadgeClass(params.linkedPowerOfAttorney?.status ?? 'pending'),
    },
    latestSwitchRequest
      ? {
          label: 'Request',
          value: `${latestSwitchRequest.request_type} · ${latestSwitchRequest.status}`,
          href: `/admin/operations/switches/${latestSwitchRequest.id}`,
          tone: statusBadgeClass(latestSwitchRequest.status),
        }
      : latestGridOwnerRequest
        ? {
            label: 'Request',
            value: `${latestGridOwnerRequest.request_scope} · ${latestGridOwnerRequest.status}`,
            href: buildGridOwnerRequestHref(params.customerId, latestGridOwnerRequest.id),
            tone: statusBadgeClass(latestGridOwnerRequest.status),
          }
        : {
            label: 'Request',
            value: 'ingen',
            tone: statusBadgeClass('pending'),
          },
    latestOutbound
      ? {
          label: 'Outbound',
          value: `${latestOutbound.request_type} · ${latestOutbound.status}`,
          href: buildOutboundHref(latestOutbound),
          tone:
            latestOutbound.channel_type === 'unresolved'
              ? 'bg-amber-100 text-amber-700'
              : statusBadgeClass(latestOutbound.status),
        }
      : {
          label: 'Outbound',
          value: 'ingen',
          tone: statusBadgeClass('pending'),
        },
    {
      label: 'Response',
      value: responseValue,
      href: latestSwitchRequest?.id
        ? `/admin/operations/switches/${latestSwitchRequest.id}`
        : latestOutbound
          ? buildOutboundHref(latestOutbound)
          : latestGridOwnerRequest
            ? buildGridOwnerRequestHref(params.customerId, latestGridOwnerRequest.id)
            : undefined,
      tone:
        responseValue === 'Kvittens mottagen' ||
        responseValue === 'Underlag mottaget' ||
        responseValue === 'Switch slutförd'
          ? 'bg-emerald-100 text-emerald-700'
          : responseValue.includes('fel') || responseValue.includes('Stoppad')
            ? 'bg-red-100 text-red-700'
            : 'bg-slate-100 text-slate-700',
    },
  ]
}

export function buildDocumentTimelineItems(params: {
  customerId: string
  documentRow: CustomerAuthorizationDocumentRow
  matchingAuditLogs: AuditLogRow[]
  matchingGridOwnerRequests: GridOwnerDataRequestRow[]
  matchingSwitchRequests: SupplierSwitchRequestRow[]
  matchingOutbounds: OutboundRequestRow[]
}): TimelineItem[] {
  const items: TimelineItem[] = []
  const sortedLogs = [...params.matchingAuditLogs].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )

  const hasUploadAudit = sortedLogs.some(
    (log) => log.action === 'customer_authorization_document_uploaded_v2'
  )

  if (!hasUploadAudit) {
    items.push({
      id: `${params.documentRow.id}:uploaded_fallback`,
      occurredAt: params.documentRow.uploaded_at,
      title: 'Dokument uppladdat',
      description: `${documentTypeLabel(params.documentRow.document_type)} registrerat som ${params.documentRow.status}.`,
      tone: 'bg-emerald-100 text-emerald-700',
      links: [],
    })
  }

  for (const log of sortedLogs) {
    if (log.action === 'customer_authorization_document_uploaded_v2') {
      const createdGridOwnerRequestIds = getStringArray(log.metadata, 'createdGridOwnerRequestIds')
      const createdGridOwnerOutboundIds = getStringArray(log.metadata, 'createdGridOwnerOutboundIds')
      const linkedPowerOfAttorneyId = getString(log.metadata, 'linkedPowerOfAttorneyId')
      const switchRequestId = getString(log.metadata, 'switchRequestId')
      const switchOutboundId = getString(log.metadata, 'switchOutboundId')
      const archivedDocumentIds = getStringArray(log.metadata, 'archivedDocumentIds')
      const blockedReasons = getStringArray(log.metadata, 'automationBlockedReasons')
      const warnings = getStringArray(log.metadata, 'automationWarnings')

      const links: TimelineLink[] = []
      if (linkedPowerOfAttorneyId) {
        links.push({
          label: `Fullmakt ${linkedPowerOfAttorneyId}`,
          href: buildGridOwnerRequestHref(params.customerId),
        })
      }
      createdGridOwnerRequestIds.forEach((id) => {
        links.push({
          label: `Request ${id}`,
          href: buildGridOwnerRequestHref(params.customerId, id),
        })
      })
      createdGridOwnerOutboundIds.forEach((id) => {
        const outbound = params.matchingOutbounds.find((row) => row.id === id)
        links.push({
          label: `Outbound ${id}`,
          href: outbound ? buildOutboundHref(outbound) : '/admin/outbound',
        })
      })
      if (switchRequestId) {
        links.push({
          label: `Switch ${switchRequestId}`,
          href: `/admin/operations/switches/${switchRequestId}`,
        })
      }
      if (switchOutboundId) {
        const outbound = params.matchingOutbounds.find((row) => row.id === switchOutboundId)
        links.push({
          label: `Switch outbound ${switchOutboundId}`,
          href: outbound ? buildOutboundHref(outbound) : '/admin/outbound',
        })
      }

      const descriptionParts = [
        'Upload registrerades och dokumentet sparades.',
        createdGridOwnerRequestIds.length
          ? `Skapade nätägarrequester: ${createdGridOwnerRequestIds.join(', ')}.`
          : null,
        createdGridOwnerOutboundIds.length
          ? `Skapade outbounds: ${createdGridOwnerOutboundIds.join(', ')}.`
          : null,
        switchRequestId ? `Skapade/återanvände switch ${switchRequestId}.` : null,
        switchOutboundId ? `Skapade/återanvände switch-outbound ${switchOutboundId}.` : null,
        archivedDocumentIds.length
          ? `Ersatte/arkiverade äldre dokument: ${archivedDocumentIds.join(', ')}.`
          : null,
        warnings.length ? `Begränsningar: ${warnings.join(' ')}` : null,
        blockedReasons.length ? `Blockeringar: ${blockedReasons.join(' ')}` : null,
      ].filter((value): value is string => Boolean(value))

      items.push({
        id: log.id,
        occurredAt: log.created_at,
        title: 'Upload registrerad',
        description: descriptionParts.join(' '),
        tone: 'bg-emerald-100 text-emerald-700',
        links: links.filter(
          (link, index, array) =>
            array.findIndex(
              (item) => item.label === link.label && item.href === link.href
            ) === index
        ),
      })
      continue
    }


    if (log.action === 'customer_authorization_document_verified_automation') {
      const createdGridOwnerRequestIds = getStringArray(log.metadata, 'createdGridOwnerRequestIds')
      const createdGridOwnerOutboundIds = getStringArray(log.metadata, 'createdGridOwnerOutboundIds')
      const linkedPowerOfAttorneyId = getString(log.metadata, 'linkedPowerOfAttorneyId')
      const switchRequestId = getString(log.metadata, 'switchRequestId')
      const switchOutboundId = getString(log.metadata, 'switchOutboundId')
      const switchEdielMessageId = getString(log.metadata, 'switchEdielMessageId')
      const blockedReasons = getStringArray(log.metadata, 'automationBlockedReasons')
      const warnings = getStringArray(log.metadata, 'automationWarnings')

      const links: TimelineLink[] = []
      if (linkedPowerOfAttorneyId) {
        links.push({
          label: `Fullmakt ${linkedPowerOfAttorneyId}`,
          href: buildGridOwnerRequestHref(params.customerId),
        })
      }
      createdGridOwnerRequestIds.forEach((id) => {
        links.push({
          label: `Request ${id}`,
          href: buildGridOwnerRequestHref(params.customerId, id),
        })
      })
      createdGridOwnerOutboundIds.forEach((id) => {
        const outbound = params.matchingOutbounds.find((row) => row.id === id)
        links.push({
          label: `Outbound ${id}`,
          href: outbound ? buildOutboundHref(outbound) : '/admin/outbound',
        })
      })
      if (switchRequestId) {
        links.push({
          label: `Switch ${switchRequestId}`,
          href: `/admin/operations/switches/${switchRequestId}`,
        })
      }
      if (switchOutboundId) {
        const outbound = params.matchingOutbounds.find((row) => row.id === switchOutboundId)
        links.push({
          label: `Switch outbound ${switchOutboundId}`,
          href: outbound ? buildOutboundHref(outbound) : '/admin/outbound',
        })
      }
      if (switchEdielMessageId) {
        // Tenant-accessible business message view (never the platform-only
        // Ediel workspace).
        links.push({
          label: 'Meddelande till nätägaren',
          href: '/admin/messages',
        })
      }

      items.push({
        id: log.id,
        occurredAt: log.created_at,
        title: 'Fullmakt verifierad och begäran startad',
        description: [
          'Fullmakten verifierades och användes som operations-trigger.',
          createdGridOwnerRequestIds.length
            ? `Skapade eller återanvände nätägarbegäran: ${createdGridOwnerRequestIds.join(', ')}.`
            : null,
          createdGridOwnerOutboundIds.length
            ? `Köade outbound för uppgiftsbegäran: ${createdGridOwnerOutboundIds.join(', ')}.`
            : null,
          switchRequestId ? `Kopplade switchärende ${switchRequestId}.` : null,
          switchEdielMessageId ? `Marknadsmeddelande skapades: ${switchEdielMessageId}.` : null,
          warnings.length ? `Begränsningar: ${warnings.join(' ')}` : null,
          blockedReasons.length ? `Blockeringar: ${blockedReasons.join(' ')}` : null,
        ]
          .filter((value): value is string => Boolean(value))
          .join(' '),
        tone: blockedReasons.length
          ? 'bg-amber-100 text-amber-700'
          : 'bg-emerald-100 text-emerald-700',
        links: links.filter(
          (link, index, array) =>
            array.findIndex(
              (item) => item.label === link.label && item.href === link.href
            ) === index
        ),
      })
      continue
    }

    if (log.action === 'customer_authorization_document_set_active') {
      const archivedConflictIds = getStringArray(log.metadata, 'archivedConflictIds')
      const restoredPowerOfAttorneyId = getString(log.metadata, 'restoredPowerOfAttorneyId')
      const links: TimelineLink[] = archivedConflictIds.map((id) => ({
        label: `Tidigare aktivt dokument ${id}`,
        href: '#',
      }))

      if (restoredPowerOfAttorneyId) {
        links.push({
          label: `Återställd fullmakt ${restoredPowerOfAttorneyId}`,
          href: buildGridOwnerRequestHref(params.customerId),
        })
      }

      items.push({
        id: log.id,
        occurredAt: log.created_at,
        title: 'Satt som aktivt dokument',
        description: [
          'Dokumentet sattes som standarddokument för sitt scope.',
          archivedConflictIds.length
            ? `Arkiverade tidigare aktiva dokument: ${archivedConflictIds.join(', ')}.`
            : null,
          restoredPowerOfAttorneyId
            ? `Återställde fullmakt ${restoredPowerOfAttorneyId}.`
            : null,
        ]
          .filter((value): value is string => Boolean(value))
          .join(' '),
        tone: 'bg-emerald-100 text-emerald-700',
        links,
      })
      continue
    }

    if (log.action === 'customer_authorization_document_archived') {
      const revokedPowerOfAttorneyId = getString(log.metadata, 'revokedPowerOfAttorneyId')
      const archiveImpact = getRecordValue(log.metadata, 'archiveImpact')
      const cancelledGridOwnerRequestIds = getStringArray(
        archiveImpact,
        'cancelledGridOwnerRequestIds'
      )
      const flaggedGridOwnerRequestIds = getStringArray(
        archiveImpact,
        'flaggedGridOwnerRequestIds'
      )
      const cancelledOutboundIds = getStringArray(archiveImpact, 'cancelledOutboundIds')
      const flaggedOutboundIds = getStringArray(archiveImpact, 'flaggedOutboundIds')
      const failedSwitchRequestIds = getStringArray(archiveImpact, 'failedSwitchRequestIds')
      const flaggedSwitchRequestIds = getStringArray(archiveImpact, 'flaggedSwitchRequestIds')

      const links: TimelineLink[] = []
      ;[...cancelledGridOwnerRequestIds, ...flaggedGridOwnerRequestIds].forEach((id) => {
        links.push({
          label: `Request ${id}`,
          href: buildGridOwnerRequestHref(params.customerId, id),
        })
      })
      ;[...cancelledOutboundIds, ...flaggedOutboundIds].forEach((id) => {
        const outbound = params.matchingOutbounds.find((row) => row.id === id)
        links.push({
          label: `Outbound ${id}`,
          href: outbound ? buildOutboundHref(outbound) : '/admin/outbound',
        })
      })
      ;[...failedSwitchRequestIds, ...flaggedSwitchRequestIds].forEach((id) => {
        links.push({
          label: `Switch ${id}`,
          href: `/admin/operations/switches/${id}`,
        })
      })
      if (revokedPowerOfAttorneyId) {
        links.push({
          label: `Revokerad fullmakt ${revokedPowerOfAttorneyId}`,
          href: buildGridOwnerRequestHref(params.customerId),
        })
      }

      const reason =
        getString(log.new_values, 'archived_reason') ??
        getString(log.old_values, 'archived_reason') ??
        params.documentRow.archived_reason

      items.push({
        id: log.id,
        occurredAt: log.created_at,
        title: 'Dokument arkiverat',
        description: [
          reason ? `Orsak: ${reason}.` : 'Dokumentet arkiverades.',
          cancelledGridOwnerRequestIds.length
            ? `Stoppade requester: ${cancelledGridOwnerRequestIds.join(', ')}.`
            : null,
          flaggedGridOwnerRequestIds.length
            ? `Flaggade requester: ${flaggedGridOwnerRequestIds.join(', ')}.`
            : null,
          cancelledOutboundIds.length
            ? `Stoppade outbounds: ${cancelledOutboundIds.join(', ')}.`
            : null,
          flaggedOutboundIds.length
            ? `Flaggade outbounds: ${flaggedOutboundIds.join(', ')}.`
            : null,
          failedSwitchRequestIds.length
            ? `Stoppade switchar: ${failedSwitchRequestIds.join(', ')}.`
            : null,
          flaggedSwitchRequestIds.length
            ? `Flaggade switchar: ${flaggedSwitchRequestIds.join(', ')}.`
            : null,
          revokedPowerOfAttorneyId
            ? `Revokerade fullmakt ${revokedPowerOfAttorneyId}.`
            : null,
        ]
          .filter((value): value is string => Boolean(value))
          .join(' '),
        tone: 'bg-red-100 text-red-700',
        links,
      })
      continue
    }

    const accessItem = documentAccessTimelineItem(log)
    if (accessItem) {
      items.push(accessItem)
      continue
    }

    items.push({
      id: log.id,
      occurredAt: log.created_at,
      title: log.action,
      description: 'Audit-händelse registrerad för dokumentet.',
      tone: 'bg-slate-100 text-slate-700',
      links: [],
    })
  }

  if (params.documentRow.replaced_document_id) {
    items.push({
      id: `${params.documentRow.id}:replaced_by`,
      occurredAt: params.documentRow.updated_at,
      title: 'Dokument ersatt',
      description: `Dokumentet ersattes av dokument ${params.documentRow.replaced_document_id}.`,
      tone: 'bg-slate-100 text-slate-700',
      links: [],
    })
  }

  return items.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  )
}

export function resolveDocumentRelations(params: {
  documentRow: CustomerAuthorizationDocumentRow
  relations: {
    gridOwnerDataRequests: GridOwnerDataRequestRow[]
    outboundRequests: OutboundRequestRow[]
    switchRequests: SupplierSwitchRequestRow[]
    documentAuditLogs: AuditLogRow[]
  }
}): DocumentRelationsBundle {
  const { documentRow, relations } = params

  const matchingGridOwnerRequests = relations.gridOwnerDataRequests.filter((row) => {
    const directMatch = row.authorization_document_id === documentRow.id
    const responseMatch =
      getString(row.response_payload, 'authorizationDocumentId') === documentRow.id
    const requestMatch =
      getString(row.request_payload, 'authorizationDocumentId') === documentRow.id
    return directMatch || responseMatch || requestMatch
  })

  const matchingSwitchRequests = relations.switchRequests.filter((row) => {
    const directMatch = row.authorization_document_id === documentRow.id
    const snapshotMatch =
      getString(row.validation_snapshot, 'authorizationDocumentId') === documentRow.id ||
      getString(row.validation_snapshot, 'sourceDocumentId') === documentRow.id

    const poaMatch =
      Boolean(documentRow.power_of_attorney_id) &&
      row.power_of_attorney_id === documentRow.power_of_attorney_id

    return directMatch || snapshotMatch || poaMatch
  })

  const matchingGridOwnerRequestIds = new Set(
    matchingGridOwnerRequests.map((row) => row.id)
  )
  const matchingSwitchRequestIds = new Set(
    matchingSwitchRequests.map((row) => row.id)
  )

  const matchingOutbounds = relations.outboundRequests.filter((row) => {
    const directMatch = row.authorization_document_id === documentRow.id
    const payloadMatch =
      getString(row.payload, 'authorizationDocumentId') === documentRow.id ||
      getString(row.response_payload, 'authorizationDocumentId') === documentRow.id

    const switchSourceMatch =
      row.source_type === 'supplier_switch_request' &&
      typeof row.source_id === 'string' &&
      matchingSwitchRequestIds.has(row.source_id)

    const gridOwnerSourceMatch =
      row.source_type === 'grid_owner_data_request' &&
      typeof row.source_id === 'string' &&
      matchingGridOwnerRequestIds.has(row.source_id)

    return directMatch || payloadMatch || switchSourceMatch || gridOwnerSourceMatch
  })

  const matchingAuditLogs = relations.documentAuditLogs.filter(
    (log) => log.entity_id === documentRow.id
  )

  return {
    matchingGridOwnerRequests,
    matchingSwitchRequests,
    matchingOutbounds,
    matchingAuditLogs,
  }
}

// ---------------------------------------------------------------------------
// AVT-085: manual e-mail chain on the customer card. Pure functions shared by
// the relations route (normalisation, minimal data) and the card (rendering).
// ---------------------------------------------------------------------------

type LooseRow = Record<string, unknown>

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export const MANUAL_SUPPLIER_REQUEST_TYPE = 'current_supplier_contract_information_request'

/** Plain Swedish purpose of a manual request (both request types). */
export function manualMailPurposeLabel(requestType: string | null, targetParty?: string | null): string {
  if (requestType === MANUAL_SUPPLIER_REQUEST_TYPE || targetParty === 'current_supplier') return 'Avtalsuppgifter från nuvarande elhandlare'
  return 'Anläggningsuppgifter från nätägaren'
}

/** Attachment metadata only; base64 content that is still queued is never passed on. */
export function manualMailAttachmentsFrom(value: unknown): ManualMailAttachment[] {
  if (!Array.isArray(value)) return []
  return value.map((entry) => {
    const row = (entry && typeof entry === 'object' ? entry : {}) as LooseRow
    return {
      filename: text(row.filename),
      kind: text(row.kind),
      sha256: text(row.sha256),
      sizeBytes: count(row.size_bytes),
      poaId: text(row.poa_id),
    }
  })
}

/**
 * Joins requests, outbox attempts, provider delivery events and inbound replies
 * into attempts keyed by stable ids. Rows of other requests are ignored.
 */
export function normalizeManualMailChain(input: {
  requests: LooseRow[]
  outbox: LooseRow[]
  events: LooseRow[]
  replies: LooseRow[]
}): ManualMailAttempt[] {
  const requests = new Map(input.requests.map((row) => [String(row.id), row]))
  return input.outbox
    .filter((row) => typeof row.request_id === 'string' && requests.has(row.request_id))
    .map((row) => {
      const request = requests.get(String(row.request_id)) ?? {}
      const providerMessageId = text(row.provider_message_id)
      return {
        id: String(row.id),
        requestId: text(row.request_id),
        requestType: text(request.request_type) ?? (text(request.target_party) === 'current_supplier' ? MANUAL_SUPPLIER_REQUEST_TYPE : null),
        caseReference: text(request.case_reference),
        poaId: text(request.poa_id),
        contractId: text(request.customer_contract_id),
        recipient: text(row.actual_recipient_email) ?? text(row.to_email),
        channel: 'email' as const,
        status: text(row.status),
        deliveryStatus: text(row.delivery_status),
        queuedAt: text(row.queued_at) ?? text(row.created_at),
        sentAt: text(row.sent_at),
        deliveredAt: text(row.delivered_at),
        bouncedAt: text(row.bounced_at),
        complainedAt: text(row.complained_at),
        failedAt: text(row.failed_at),
        deliveryUncertainAt: text(row.delivery_uncertain_at),
        lastErrorCode: text(row.last_error_code),
        attachments: manualMailAttachmentsFrom(row.attachments),
        deliveryEvents: providerMessageId
          ? input.events
            .filter((event) => event.provider_message_id === providerMessageId)
            .map((event) => ({ id: String(event.id), type: String(event.event_type ?? ''), occurredAt: text(event.occurred_at) }))
            .sort((a, b) => String(a.occurredAt ?? '').localeCompare(String(b.occurredAt ?? '')))
          : [],
        replies: input.replies
          .filter((reply) => reply.request_id === row.request_id)
          .map((reply) => ({ id: String(reply.id), receivedAt: text(reply.received_at), resolutionStatus: text(reply.resolution_status), processingState: text(reply.processing_state) }))
          .sort((a, b) => String(a.receivedAt ?? '').localeCompare(String(b.receivedAt ?? ''))),
      }
    })
    .sort((a, b) => String(b.queuedAt ?? '').localeCompare(String(a.queuedAt ?? '')))
}

/** Attempts that concern this document: its fullmakt was attached or requested, or its contract. */
export function manualMailAttemptsForDocument(documentRow: CustomerAuthorizationDocumentRow, attempts: ManualMailAttempt[]): ManualMailAttempt[] {
  const poaId = documentRow.power_of_attorney_id
  const contractId = documentRow.customer_contract_id
  return attempts.filter((attempt) =>
    (poaId && (attempt.poaId === poaId || attempt.attachments.some((attachment) => attachment.poaId === poaId)))
    || (contractId && attempt.contractId === contractId))
}

export type ManualMailDeliveryView = { label: string; tone: string }

/** Delivery status in plain Swedish; a sent mail is not delivered until the provider says so. */
export function manualMailDeliveryView(attempt: ManualMailAttempt): ManualMailDeliveryView {
  const status = attempt.deliveryStatus ?? attempt.status
  switch (status) {
    case 'delivered': return { label: 'Levererat till mottagaren', tone: 'bg-emerald-100 text-emerald-700' }
    case 'bounced': return { label: 'Studsade', tone: 'bg-red-100 text-red-700' }
    case 'complained': return { label: 'Markerat som skräppost', tone: 'bg-red-100 text-red-700' }
    case 'failed':
    case 'suppressed': return { label: 'Kunde inte levereras', tone: 'bg-red-100 text-red-700' }
    case 'delivery_uncertain': return { label: 'Osäkert om det skickades', tone: 'bg-amber-100 text-amber-700' }
    case 'delivery_delayed': return { label: 'Leveransen är försenad', tone: 'bg-amber-100 text-amber-700' }
    case 'sent': return { label: 'Skickat, leverans ej bekräftad', tone: 'bg-sky-100 text-sky-700' }
    case 'queued':
    case 'sending': return { label: 'Väntar på att skickas', tone: 'bg-slate-100 text-slate-700' }
    case 'blocked_tenant_state': return { label: 'Stoppat (bolagets status)', tone: 'bg-amber-100 text-amber-700' }
    default: return { label: status ?? 'Okänd status', tone: 'bg-slate-100 text-slate-700' }
  }
}

export type ContractEvidenceSummary = {
  contractId: string | null
  lockedOriginal: CustomerAuthorizationDocumentRow | null
  powerOfAttorney: PowerOfAttorneyRow | null
  validity: { label: string; tone: string }
  /** The exact fullmakt extract that was sent most recently (attachment metadata). */
  latestExtract: (ManualMailAttachment & { attemptId: string; sentAt: string | null }) | null
  attempts: ManualMailAttempt[]
}

/** Per contract: locked original, fullmakt, its validity, the sent extract and every attempt. */
export function buildContractEvidenceSummary(params: {
  documentRow: CustomerAuthorizationDocumentRow
  documents: CustomerAuthorizationDocumentRow[]
  powerOfAttorney: PowerOfAttorneyRow | null
  attempts: ManualMailAttempt[]
  now?: Date
}): ContractEvidenceSummary {
  const contractId = params.documentRow.customer_contract_id
  const lockedOriginal = contractId
    ? params.documents
      .filter((row) => row.customer_contract_id === contractId && row.document_type === 'complete_agreement' && row.status !== 'archived')
      .sort((a, b) => String(a.uploaded_at ?? '').localeCompare(String(b.uploaded_at ?? '')))[0] ?? null
    : params.documentRow.document_type === 'complete_agreement' ? params.documentRow : null
  const lifecycle = params.powerOfAttorney
    ? derivePowerOfAttorneyLifecycleStatus(params.powerOfAttorney as unknown as Parameters<typeof derivePowerOfAttorneyLifecycleStatus>[0], { now: params.now })
    : 'missing'
  const validity = lifecycle === 'valid'
    ? { label: 'Fullmakten är giltig', tone: 'bg-emerald-100 text-emerald-700' }
    : lifecycle === 'missing'
      ? { label: 'Ingen fullmakt kopplad', tone: 'bg-slate-100 text-slate-700' }
      : lifecycle === 'expired'
        ? { label: 'Fullmakten har gått ut', tone: 'bg-red-100 text-red-700' }
        : lifecycle === 'revoked'
          ? { label: 'Fullmakten är återkallad', tone: 'bg-red-100 text-red-700' }
          : lifecycle === 'replaced'
            ? { label: 'Fullmakten är ersatt', tone: 'bg-amber-100 text-amber-700' }
            : { label: 'Fullmakten är inte giltig ännu', tone: 'bg-amber-100 text-amber-700' }
  const attempts = manualMailAttemptsForDocument(params.documentRow, params.attempts)
  let latestExtract: ContractEvidenceSummary['latestExtract'] = null
  for (const attempt of attempts) {
    if (!attempt.sentAt) continue
    const extract = attempt.attachments.find((attachment) => String(attachment.kind ?? '').startsWith('power_of_attorney'))
    if (extract && (!latestExtract || String(attempt.sentAt) > String(latestExtract.sentAt ?? ''))) {
      latestExtract = { ...extract, attemptId: attempt.id, sentAt: attempt.sentAt }
    }
  }
  return { contractId, lockedOriginal, powerOfAttorney: params.powerOfAttorney, validity, latestExtract, attempts }
}

const DOCUMENT_ACCESS_TITLES: Record<string, string> = {
  'customer_document.preview_link_issued': 'Förhandsvisning öppnad',
  'customer_document.download_link_issued': 'Nedladdningslänk utfärdad (inte utlämnad)',
  'customer_document.verified_download_started': 'Verifierad nedladdning påbörjad',
  'customer_document.verified_download_completed': 'Verifierad nedladdning genomförd',
  'customer_document.verified_download_aborted': 'Verifierad nedladdning avbruten',
  'customer_document.verified_download_rejected': 'Nedladdning stoppad: filen stämmer inte',
  'customer_document.copy_handout_started': 'Utlämnande av kopia påbörjat',
  'customer_document.copy_handout_completed': 'Kopia utlämnad',
  'customer_document.copy_handout_aborted': 'Utlämnande avbrutet (inte utlämnad)',
  'customer_document.copy_handout_rejected': 'Utlämnande stoppat: filen stämmer inte',
}

export const DOCUMENT_HANDOUT_PURPOSE_LABELS: Record<string, string> = {
  customer_request: 'Kundens begäran',
  authority_request: 'Begäran från myndighet',
  dispute: 'Tvist eller reklamation',
  grid_owner: 'Till nätägaren',
  current_supplier: 'Till nuvarande elhandlare',
  internal_review: 'Intern granskning',
}

export const DOCUMENT_HANDOUT_CHANNEL_LABELS: Record<string, string> = {
  email: 'E-post',
  postal: 'Post',
  portal: 'Kundportalen',
  in_person: 'Personligen',
  secure_link: 'Säker länk',
}

/** Timeline entry for a traced document access (AVT-086), or null for other audit actions. */
export function documentAccessTimelineItem(log: AuditLogRow): TimelineItem | null {
  const title = DOCUMENT_ACCESS_TITLES[log.action]
  if (!title) return null
  const metadata = log.metadata ?? {}
  const purpose = getString(metadata, 'purpose')
  const channel = getString(metadata, 'channel')
  const sha = getString(metadata, 'fileSha256')
  const parts = [
    purpose ? `Syfte: ${DOCUMENT_HANDOUT_PURPOSE_LABELS[purpose] ?? purpose}.` : null,
    channel ? `Kanal: ${DOCUMENT_HANDOUT_CHANNEL_LABELS[channel] ?? channel}.` : null,
    sha ? `Filversion (kontrollsumma): ${sha.slice(0, 16)}…` : null,
    log.actor_user_id ? `Utfört av användare ${log.actor_user_id}.` : null,
  ].filter(Boolean)
  const completed = log.action.endsWith('_completed')
  const failed = log.action.endsWith('_aborted') || log.action.endsWith('_rejected')
  return {
    id: log.id,
    occurredAt: log.created_at,
    title,
    description: parts.join(' ') || 'Åtkomst till dokumentet loggad.',
    tone: completed ? 'bg-emerald-100 text-emerald-700' : failed ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700',
    links: [],
  }
}
