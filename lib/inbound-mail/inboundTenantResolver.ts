import type { ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'
import {
  inboundLegalReceiverEdielId,
  resolveInboundTenantFromIdentifiers,
  type InboundTenantEvidence,
  type InboundTenantResolution as SharedInboundTenantResolution,
} from '@/lib/ediel/tenant/resolveInboundTenant'
import {
  isReferenceRoutableAckFamily,
  resolveAckTenantFromOriginalReferences,
  tenantResolutionFromReferenceChoice,
} from '@/lib/ediel/core/tenantResolver'

export type InboundTenantResolution = {
  status: 'resolved' | 'unassigned' | 'ambiguous'
  companyId: string | null
  reasons: string[]
  candidates: string[]
  transportEdielId: string | null
  marketActorEdielId: string | null
  receiverEdielId: string | null
  receiverSubaddress: string | null
  source: string | null
  confidence: number
  evidence: InboundTenantEvidence[]
  warnings: string[]
  shared: SharedInboundTenantResolution
}

type ResolveTenantForInboundEdielInput = {
  existingCompanyId?: string | null
  mailboxCompanyId?: string | null
  mailboxId?: string | null
  mailbox?: string | null
  environment?: string | null
  parsed: ParsedEdifactEnvelope
}

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function adaptResolution(resolution: SharedInboundTenantResolution): InboundTenantResolution {
  return {
    status: resolution.status === 'unresolved' ? 'unassigned' : resolution.status,
    companyId: resolution.companyId,
    reasons: resolution.reasons,
    candidates: resolution.candidateCompanyIds,
    transportEdielId: resolution.transportEdielId,
    marketActorEdielId: resolution.marketActorEdielId,
    receiverEdielId: resolution.receiverEdielId,
    receiverSubaddress: resolution.receiverSubaddress,
    source: resolution.source,
    confidence: resolution.confidence,
    evidence: resolution.evidence,
    warnings: resolution.warnings,
    shared: resolution,
  }
}

function asSharedEvidence(evidence: Array<{ companyId: string; source: string; score: number; details: Record<string, unknown> }>): InboundTenantEvidence[] {
  return evidence.map(item => ({ ...item, source: item.source === 'ediel_business_references' ? 'ediel_business_references' : 'manual' }))
}

/** G2-D-TENANT-ACK-OMBUD / TEN-06: CONTRL, APERAK and UTILTS-ERR are bound to
 * the company of the qualified sent original, through the same rule as
 * resolveInboundTenantForMessage. The UNB receiver is an ombud transport id
 * (21660 is also Gridex EL AB's legal id) and never selects a tenant. */
async function resolveAckTenantForInboundEdiel(input: ResolveTenantForInboundEdielInput): Promise<InboundTenantResolution> {
  const { parsed } = input
  const environment = clean(input.environment)
  const receiver = clean(parsed.receiverEdielId)
  const receiverSubaddress = clean(parsed.receiverSubAddress)
  // APERAK (NAD+DO/MR) and UTILTS-ERR (NAD+MR) name the represented legal
  // receiver; CONTRL names none. No UNB fallback is supplied here.
  const legalReceiver = inboundLegalReceiverEdielId(parsed.rawPayload, null)
  const held = (status: 'unresolved' | 'ambiguous', reason: string, extra: Partial<SharedInboundTenantResolution> = {}) =>
    adaptResolution({ status, companyId: null, transportEdielId: receiver, marketActorEdielId: legalReceiver,
      receiverEdielId: receiver, receiverSubaddress, source: null, confidence: 0, evidence: [], reasons: [reason],
      candidateCompanyIds: [], warnings: [], ...extra })

  if (environment !== 'test' && environment !== 'production') {
    return held('unresolved', 'Miljö saknas. Tenant-routing utan test/production blockeras.')
  }
  const reference = await resolveAckTenantFromOriginalReferences({ id: 'inbound-mail-ack', company_id: clean(input.existingCompanyId),
    environment, direction: 'inbound', raw_payload: parsed.rawPayload ?? null })
  const evidence = asSharedEvidence(reference.evidence)
  if (reference.status !== 'tenant_resolved' || !reference.companyId) {
    return held(reference.status === 'tenant_ambiguous' || reference.qualification === 'ambiguous' ? 'ambiguous' : 'unresolved',
      'Kvittensen kunde inte bindas till exakt ett kvalificerat skickat original. UNB-mottagaren väljer aldrig bolag.', { evidence })
  }
  const companyId = reference.companyId
  const originalLegalSender = reference.evidence[0]?.details.legalEdielId
  // The ACK's own legal receiver must mirror the original's legal sender.
  if (parsed.messageFamily !== 'CONTRL' && legalReceiver !== originalLegalSender) {
    return held('unresolved', 'Kvittensens juridiska mottagare (NAD+DO/MR) speglar inte originalets juridiska avsändare.', { evidence })
  }
  const mailboxCompanyId = clean(input.mailboxCompanyId)
  if (mailboxCompanyId && mailboxCompanyId !== companyId) {
    return held('ambiguous', `Mailboxen är kopplad till ${mailboxCompanyId}, men kvittensens original tillhör ${companyId}. Mailboxen får inte override:a EDIFACT-tenant.`,
      { evidence, candidateCompanyIds: [mailboxCompanyId, companyId] })
  }
  return adaptResolution(tenantResolutionFromReferenceChoice({ rawPayload: parsed.rawPayload, receiver,
    receiverSubAddress: receiverSubaddress, companyId, evidence: reference.evidence }))
}

export async function resolveTenantForInboundEdiel(input: ResolveTenantForInboundEdielInput): Promise<InboundTenantResolution> {
  if (isReferenceRoutableAckFamily(input.parsed.messageFamily, input.parsed.messageCode)) return resolveAckTenantForInboundEdiel(input)
  // Only the family's legal receiver NAD (PRODAT DO, UTILTS MR) names the market actor; never the sender MS.
  const marketActorEdielId = inboundLegalReceiverEdielId(input.parsed.rawPayload, input.parsed.receiverEdielId)
  const resolution = await resolveInboundTenantFromIdentifiers({
    existingCompanyId: input.existingCompanyId,
    mailboxCompanyId: input.mailboxCompanyId,
    mailboxId: input.mailboxId,
    mailbox: input.mailbox,
    environment: input.environment,
    senderEdielId: input.parsed.senderEdielId,
    senderSubaddress: input.parsed.senderSubAddress,
    receiverEdielId: input.parsed.receiverEdielId,
    receiverSubaddress: input.parsed.receiverSubAddress,
    marketActorEdielId,
    applicationReference: input.parsed.applicationReference,
    messageFamily: input.parsed.messageFamily,
    messageCode: input.parsed.messageCode,
  })

  return adaptResolution(resolution)
}
