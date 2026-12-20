// lib/customer-operations/manualGridOwnerFollowUps.ts
//
// SLA watchdog for manual grid-owner information requests waiting for an
// answer (status waiting_manual_response). After 5 Swedish business days
// (Europe/Stockholm calendar, market calendar holidays) a reminder is queued;
// after 10 business days an escalation. Each follow-up gets its own outbox
// idempotency key (request id + kind + count) and is only queued while the
// power of attorney is still valid and a verified grid-owner contact exists.
// The outbox worker re-checks POA and recipient again right before sending.
//
// Owner decision 2026-12-20: a reminder or escalation to the grid owner carries
// exactly what the first send carried: the whole archived fullmakt of the first
// send (same fullmakt, same archived bytes, hash-checked), its signing evidence
// in the text and HTML body, and an attachment event. When that fullmakt has
// since been revoked, replaced or has expired, or its archive no longer matches
// the first send, the reminder is not queued and the case goes to needs_review
// with the reason for staff. Reminders to the current supplier stay without
// attachment.

import { supabaseService } from '@/lib/supabase/service'
import { poaMailEvidence } from '@/lib/email/poaMailEvidence'
import { ensurePoaVerificationReference } from '@/lib/customers/poaEvidenceCompletion'
import { addBusinessDays } from '@/lib/ediel/calendar/marketCalendar'
import { renderManualEmailTemplate, type ManualEmailTemplateVariables } from '@/lib/email/manualGridOwnerTemplates'
import {
  resolveManualOperationsMailbox,
  resolveManualMailboxEnvironment,
  manualSenderBinding,
  type ManualMailboxChannelType,
} from '@/lib/email/manualOperationsMailbox'
import {
  MANUAL_CONTACT_CHANNEL_TYPES,
  MANUAL_POA_ATTACHMENT_KIND,
  findGridOwnerManualContact,
  manualPoaIsCurrentlyValid,
  readPowerOfAttorneyForSend,
  isManualSupplierInformationRequest,
  readManualSupplierSendContext,
  isPartialManualSupplierReply,
} from '@/lib/customer-operations/manualGridOwnerSendGuards'
import {
  archivedPoaAttachment,
  gridOwnerMailBody,
  gridOwnerSigningEvidence,
  recordPoaAttachedToEmail,
  resolveManualRecipient,
  type ManualEmailAttachment,
} from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { powerOfAttorneyEndedState } from '@/lib/customers/poaReadiness'
import { readPoaOriginal } from '@/lib/customers/poaDocuments'
import { PoaSigningEvidenceError, type PoaSigningEvidence } from '@/lib/customers/poaSigningEvidence'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

type JsonRecord = Record<string, unknown>

export const REMINDER_AFTER_BUSINESS_DAYS = 5
export const ESCALATION_AFTER_BUSINESS_DAYS = 10
const MAX_FOLLOW_UPS = 2
const STOCKHOLM = 'Europe/Stockholm'

export type ManualFollowUpResult = {
  scanned: number
  scheduled: number
  reminders: number
  escalations: number
  needsReview: number
  skipped: number
  errors: string[]
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function jsonObject(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : String(error)
}

function stockholmParts(instant: Date): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: STOCKHOLM, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const out: Record<string, number> = {}
  for (const part of parts) if (part.type !== 'literal') out[part.type] = Number(part.value)
  return out
}

export function stockholmDate(instant: Date): string {
  const p = stockholmParts(instant)
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

// 08:00 Stockholm local time on the given calendar date, as a UTC instant.
export function stockholmMorning(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 8, 0, 0)
  const p = stockholmParts(new Date(guess))
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return new Date(guess - (asUtc - guess))
}

// The follow-up becomes due on the morning of the N:th Swedish business day
// after the Stockholm calendar date the request was sent.
export async function followUpDueAt(sentAt: Date, businessDays: number): Promise<Date> {
  const start = new Date(`${stockholmDate(sentAt)}T00:00:00Z`)
  const due = await addBusinessDays(start, businessDays)
  return stockholmMorning(due.toISOString().slice(0, 10))
}

function customerName(customer: JsonRecord | null): string | null {
  if (!customer) return null
  for (const key of ['company_name', 'full_name', 'name', 'display_name']) {
    const value = clean(customer[key])
    if (value) return value
  }
  const joined = [clean(customer.first_name), clean(customer.last_name)].filter(Boolean).join(' ').trim()
  return joined || clean(customer.customer_number)
}

async function markNeedsReview(request: JsonRecord, code: string, message: string) {
  const metadata = jsonObject(request.metadata)
  const now = new Date().toISOString()
  const result = await supabaseService
    .from('grid_owner_information_requests')
    .update({
      status: 'needs_review',
      last_error_code: code,
      last_error_message: message.slice(0, 500),
      next_follow_up_at: null,
      metadata: { ...metadata, follow_up_blocked_reason: code, follow_up_blocked_at: now },
      updated_at: now,
    })
    .eq('company_id', String(request.company_id))
    .eq('id', String(request.id))
    .eq('status', String(request.status))
    .eq('metadata', JSON.stringify(metadata))
    .select('id')
  if (result.error) throw result.error
}

async function readOne(table: string, select: string, companyId: string, id: string | null): Promise<JsonRecord | null> {
  if (!id) return null
  const { data, error } = await supabaseService.from(table).select(select).eq('company_id', companyId).eq('id', id).maybeSingle()
  if (error) throw error
  return (data as JsonRecord | null) ?? null
}

async function tenantCompanyIdentity(companyId: string): Promise<{ name: string; organizationNumber: string | null }> {
  const { data, error } = await supabaseService.from('companies').select('*').eq('id', companyId).maybeSingle()
  if (error) throw error
  const row = (data as JsonRecord | null) ?? {}
  for (const key of ['legal_name', 'company_name', 'display_name', 'name']) {
    const value = clean(row[key])
    if (value) return { name: value, organizationNumber: clean(row.org_number) }
  }
  return { name: 'Elhandelsbolaget', organizationNumber: clean(row.org_number) }
}

type FollowUpOutcome = 'scheduled' | 'reminder' | 'escalation' | 'needs_review' | 'skipped'

type Refusal = { code: string; message: string }

const ENDED_POA_MESSAGES: Record<string, string> = {
  revoked: 'Fullmakten från första utskicket har återkallats. Påminnelse till nätägaren skickades inte; en ny fullmakt krävs.',
  expired: 'Fullmakten från första utskicket har gått ut. Påminnelse till nätägaren skickades inte; en ny fullmakt krävs.',
  replaced: 'Fullmakten från första utskicket har ersatts. Påminnelse till nätägaren skickades inte; granska ärendet och skicka med den nya fullmakten.',
  rejected: 'Fullmakten från första utskicket har avvisats. Påminnelse till nätägaren skickades inte.',
}

/** Why the fullmakt may not be used for a follow-up now, in words for staff. */
function poaFollowUpRefusal(poa: JsonRecord | null, now: Date): Refusal | null {
  if (poa && manualPoaIsCurrentlyValid(poa, now)) return null
  const ended = poa ? powerOfAttorneyEndedState(poa, { now }) : null
  if (ended) return { code: `poa_${ended}`, message: ENDED_POA_MESSAGES[ended] }
  return { code: 'poa_not_valid', message: 'Fullmakten är inte längre giltig. Påminnelse till nätägaren skickades inte.' }
}

/** The fullmakt attachment of the latest sent first send of the case (content purged, hash kept). */
async function readFirstSendFullmakt(companyId: string, requestId: string): Promise<JsonRecord | null> {
  const { data, error } = await tenantSelect(companyId, 'manual_email_outbox', 'id,status,sent_at,attachments,recipient_resolution')
    .eq('request_id', requestId)
    .eq('status', 'sent')
  if (error) throw error
  const firstSends = ((data ?? []) as JsonRecord[])
    .filter((row) => !clean(jsonObject(row.recipient_resolution).follow_up_kind))
    .sort((a, b) => String(b.sent_at ?? '').localeCompare(String(a.sent_at ?? '')))
  const attachments = Array.isArray(firstSends[0]?.attachments) ? firstSends[0].attachments as unknown[] : []
  const archived = attachments.map(jsonObject).filter((entry) => entry.kind === MANUAL_POA_ATTACHMENT_KIND)
  return archived.length === 1 ? archived[0] : null
}

/**
 * The same whole fullmakt the first send attached, read back from the archive
 * now and required to be the first send's file (same fullmakt, path and
 * checksum), with its signing evidence rebuilt from the stored records.
 */
async function gridOwnerFollowUpFullmakt(input: { companyId: string; request: JsonRecord; poaId: string }):
  Promise<{ ok: true; poa: JsonRecord; attachment: ManualEmailAttachment; evidence: PoaSigningEvidence } | ({ ok: false } & Refusal)> {
  const first = await readFirstSendFullmakt(input.companyId, String(input.request.id))
  const firstSha = clean(first?.expected_sha256) ?? clean(first?.sha256)
  if (!first || !clean(first.poa_id) || !firstSha) {
    return { ok: false, code: 'first_send_fullmakt_unknown', message: 'Det går inte att fastställa vilken fullmakt första utskicket bifogade. Påminnelse till nätägaren skickades inte; granska ärendet.' }
  }
  if (clean(first.poa_id) !== input.poaId) {
    return { ok: false, code: 'poa_changed_since_first_send', message: 'Ärendets fullmakt är inte samma fullmakt som första utskicket bifogade. Påminnelse till nätägaren skickades inte; granska ärendet.' }
  }
  const poa = await readPowerOfAttorneyForSend({ companyId: input.companyId, poaId: input.poaId })
  if (!poa || clean(poa.customer_id) !== clean(input.request.customer_id)) {
    return { ok: false, code: 'poa_not_valid', message: 'Fullmakten från första utskicket kunde inte läsas för ärendets kund. Påminnelse till nätägaren skickades inte.' }
  }
  const original = await readPoaOriginal({ companyId: input.companyId, customerId: String(poa.customer_id), powerOfAttorneyId: input.poaId })
  if (original.status !== 'verified') {
    return { ok: false, code: 'poa_archive_bytes_mismatch', message: 'Fullmaktens arkiverade original kunde inte läsas eller matchar inte sin kontrollsumma. Påminnelse till nätägaren skickades inte; kontrollera fullmaktens arkiv.' }
  }
  if (original.sha256 !== firstSha || original.path !== clean(first.poa_document_path)) {
    return { ok: false, code: 'poa_archive_bytes_mismatch', message: 'Fullmaktens arkiverade fil är inte samma fil som första utskicket bifogade. Påminnelse till nätägaren skickades inte; granska fullmaktens arkiv.' }
  }
  const attachment = archivedPoaAttachment(poa, clean(input.request.case_reference) ?? String(input.request.id), { path: original.path, pdf: original.pdf })
  try {
    return { ok: true, poa, attachment, evidence: gridOwnerSigningEvidence(poa, attachment) }
  } catch (error) {
    if (!(error instanceof PoaSigningEvidenceError)) throw error
    return { ok: false, code: error.code, message: 'Fullmaktens signeringsbevis kunde inte läsas ur arkivet eller matchar inte den arkiverade filen. Påminnelse till nätägaren skickades inte.' }
  }
}

async function processRequest(request: JsonRecord, now: Date): Promise<FollowUpOutcome> {
  const companyId = String(request.company_id)
  const requestId = String(request.id)
  const count = Number(request.follow_up_count ?? 0)
  const partialReply = isPartialManualSupplierReply(request)
  if (request.status !== 'waiting_manual_response' && !partialReply) return 'skipped'
  if (!Number.isFinite(count) || count >= MAX_FOLLOW_UPS) return 'skipped'
  const sentAtRaw = clean(request.sent_at) ?? clean(jsonObject(request.metadata).manual_email_sent_at)
  const sentAt = sentAtRaw ? new Date(sentAtRaw) : null
  if (!sentAt || Number.isNaN(sentAt.getTime())) return 'skipped'

  const nextFollowUpAt = clean(request.next_follow_up_at)
  if (!nextFollowUpAt) {
    const dueAt = await followUpDueAt(sentAt, count === 0 ? REMINDER_AFTER_BUSINESS_DAYS : ESCALATION_AFTER_BUSINESS_DAYS)
    const scheduled = await supabaseService
      .from('grid_owner_information_requests')
      .update({ next_follow_up_at: dueAt.toISOString(), updated_at: now.toISOString() })
      .eq('company_id', companyId)
      .eq('id', requestId)
      .eq('status', String(request.status))
      .eq('follow_up_count', count)
      .select('id')
    if (scheduled.error) throw scheduled.error
    if (dueAt.getTime() > now.getTime()) return 'scheduled'
  } else if (Date.parse(nextFollowUpAt) > now.getTime()) {
    return 'skipped'
  }

  const kind: 'reminder' | 'escalation' = count === 0 ? 'reminder' : 'escalation'
  const metadata = jsonObject(request.metadata)
  const requestChannel = clean(metadata.channel_type)
  const supplierInformation = isManualSupplierInformationRequest(request)
  const channelType = supplierInformation ? 'supplier_switch_manual' : requestChannel && MANUAL_CONTACT_CHANNEL_TYPES.has(requestChannel) ? requestChannel : 'facility_information_request'

  const poaId = clean(request.poa_id)
  let poa = poaId ? await readPowerOfAttorneyForSend({ companyId, poaId }) : null
  const poaRefusal = poaFollowUpRefusal(poa, now)
  if (!poa || poaRefusal) {
    const refusal = poaRefusal ?? { code: 'poa_not_valid', message: 'Fullmakten saknas. Påminnelse till nätägaren skickades inte.' }
    await markNeedsReview(request, refusal.code, refusal.message)
    return 'needs_review'
  }

  const gridOwnerId = clean(request.grid_owner_id)
  // An escalation goes to the grid owner's escalation contact when one exists.
  let contactChannelType = channelType
  let contact = null as Awaited<ReturnType<typeof findGridOwnerManualContact>>
  if (supplierInformation) {
    const context = await readManualSupplierSendContext({ companyId, request, now })
    if (!context) {
      await markNeedsReview(request, 'supplier_authority_or_route_changed', 'Handelsförfrågans fullmakt eller verifierade mottagare har ändrats. Uppföljningen stoppades.')
      return 'needs_review'
    }
    contact = context.contact
    poa = context.poa
  }
  if (!supplierInformation && gridOwnerId && kind === 'escalation') {
    contact = await findGridOwnerManualContact({ companyId, gridOwnerId, channelType: 'escalation' })
    if (contact) contactChannelType = 'escalation'
  }
  if (!supplierInformation && gridOwnerId && !contact) contact = await findGridOwnerManualContact({ companyId, gridOwnerId, channelType })
  if (!contact) {
    await markNeedsReview(request, 'grid_owner_contact_missing', 'Verifierad kontaktväg till nätägaren saknas. Påminnelse skickades inte.')
    return 'needs_review'
  }
  const recipient = resolveManualRecipient(contact)
  if (!recipient.selected_to_email || (recipient.environment === 'production' && !recipient.externally_sendable)) return 'skipped'

  const mailbox = await resolveManualOperationsMailbox({ companyId, channelType: channelType as ManualMailboxChannelType })
  if (!mailbox) {
    await markNeedsReview(request, 'manual_mailbox_required', 'Manuell avsändarbrevlåda saknas. Påminnelse skickades inte.')
    return 'needs_review'
  }

  const [customer, site, company] = await Promise.all([
    readOne('customers', '*', companyId, clean(request.customer_id)),
    readOne('customer_sites', 'id,street,postal_code,city', companyId, clean(request.customer_site_id)),
    tenantCompanyIdentity(companyId),
  ])
  if (!company.organizationNumber) {
    await markNeedsReview(request, 'tenant_organization_number_missing', 'Ombudets organisationsnummer saknas. Komplettera bolagsuppgifterna före påminnelse.')
    return 'needs_review'
  }
  poa = await ensurePoaVerificationReference({ companyId, customerId: String(request.customer_id), powerOfAttorneyId: String(poa.id) })
  // Owner decision 2026-12-20: the grid owner gets the first send's whole fullmakt again.
  let fullmakt: { attachment: ManualEmailAttachment; evidence: PoaSigningEvidence } | null = null
  if (!supplierInformation) {
    const prepared = await gridOwnerFollowUpFullmakt({ companyId, request, poaId: String(poa.id) })
    if (!prepared.ok) {
      await markNeedsReview(request, prepared.code, prepared.message)
      return 'needs_review'
    }
    poa = prepared.poa
    fullmakt = prepared
  }
  const parsed = jsonObject(request.parsed_payload)
  const knownTerms = jsonObject(parsed.terms)
  const allowedMissing = new Set(['earliest_supplier_start_date', 'termination_fee', 'notice_period', 'binding_period', 'cancellation_registered', 'cancellation_deadline'])
  const suppliedMissing = Array.isArray(parsed.missingFields) ? parsed.missingFields.filter((field): field is string => typeof field === 'string' && allowedMissing.has(field)) : []
  const missingFields = (suppliedMissing.length ? suppliedMissing : [
    ...(!clean(knownTerms.earliestStartDate) ? ['earliest_supplier_start_date'] : []),
    ...(!clean(knownTerms.terminationFee) ? ['termination_fee'] : []),
  ]) as ManualEmailTemplateVariables['missing_supplier_fields']
  const rendered = renderManualEmailTemplate(kind, {
    request_purpose: channelType === 'current_supplier_contract_information' || String(request.request_type).includes('supplier_contract') ? 'supplier_contract' : 'network',
    case_reference: clean(request.case_reference),
    customer_name: customerName(customer),
    site_address: clean(site?.street),
    postal_code: clean(site?.postal_code),
    city: clean(site?.city),
    ops_sender_name: clean(process.env.MANUAL_GRID_OWNER_SENDER_NAME) ?? 'Gridex Operations',
    tenant_company_name: company.name,
    tenant_organization_number: company.organizationNumber,
    poa_reference: clean(poa.reference) ?? clean(poa.id),
    poa_verification_number: poaMailEvidence(poa).verificationReference,
    reply_received_partial: partialReply,
    missing_supplier_fields: partialReply ? missingFields : undefined,
  })

  const followUpNumber = count + 1
  const idempotencyKey = `manual-facility-follow-up:${requestId}:${kind}:${followUpNumber}`
  const nowIso = now.toISOString()
  const inserted = await supabaseService
    .from('manual_email_outbox')
    .insert({
      company_id: companyId,
      request_id: requestId,
      to_email: recipient.selected_to_email,
      from_email: mailbox.fromEmail,
      reply_to: mailbox.replyToEmail ?? mailbox.fromEmail,
      subject: rendered.subject,
      ...(fullmakt ? gridOwnerMailBody(rendered.bodyText, fullmakt.evidence) : { body_html: rendered.bodyHtml, body_text: rendered.bodyText }),
      // AVT-077: exactly one attachment to the grid owner (the fullmakt); none to the current supplier.
      attachments: fullmakt ? [fullmakt.attachment] : [],
      status: 'queued',
      provider: 'resend',
      idempotency_key: idempotencyKey,
      provider_idempotency_key: idempotencyKey,
      actual_recipient_email: recipient.selected_to_email,
      external_delivery: true,
      next_attempt_at: nowIso,
      queued_at: nowIso,
      recipient_resolution: {
        ...recipient,
        ...(supplierInformation ? { resolution_mode: 'real_current_supplier_contact', contact_source_table: 'platform_actor_contacts',
          supplier_id: metadata.supplier_id, supplier_actor_id: metadata.supplier_actor_id, supplier_contact_id: metadata.supplier_contact_id,
          actual_supplier_contact_email: contact.email } : { recipient_contact_channel_id: contact.contactChannelId }),
        contact_channel_type: contactChannelType,
        follow_up_kind: kind,
        follow_up_number: followUpNumber,
        ...(partialReply ? { follow_up_reply_source_hash: parsed.sourceHash } : {}),
        template_key: rendered.templateKey,
        template_version: rendered.templateVersion,
        // Owner decision 2026-12-20: the worker rebuilds and compares this evidence.
        ...(fullmakt ? { poa_signing_evidence: fullmakt.evidence } : {}),
        // AVT-081: the worker re-checks this exact sender identity at handover.
        sender_binding: manualSenderBinding({ mailbox, channelType, environment: resolveManualMailboxEnvironment(), companyId, organizationNumber: company.organizationNumber }),
      },
    })
    .select('id')
    .maybeSingle()
  if (inserted.error) {
    const code = String((inserted.error as { code?: unknown }).code ?? '')
    if (code === '23514') {
      await markNeedsReview(request, 'outbox_guard_rejected', 'Nätägarens kontaktväg eller anläggningens nätägare är inte längre verifierad. Påminnelse skickades inte.')
      return 'needs_review'
    }
    // 23505: this exact follow-up was already queued by an earlier run.
    if (code !== '23505') throw inserted.error
  }
  const outboxId = clean(inserted.data?.id)
  // AVT-083: the attachment is recorded on the fullmakt like the first send's.
  // Without a verified event the fresh row is stopped before any send.
  if (fullmakt && outboxId) {
    const recorded = await recordPoaAttachedToEmail({ companyId, poaId: String(poa.id), payload: {
      case_reference: clean(request.case_reference), request_id: requestId, channel: 'manual_email', to_email: recipient.selected_to_email,
      email_outbox_id: outboxId, follow_up_kind: kind, follow_up_number: followUpNumber,
      attachment_kind: fullmakt.attachment.kind, attachment_sha256: fullmakt.attachment.expected_sha256, attachment_path: fullmakt.attachment.poa_document_path ?? null,
      signing_evidence_sha256: fullmakt.evidence.evidence_sha256,
    } })
    if (!recorded) {
      const stopped = await tenantUpdate(companyId, 'manual_email_outbox', {
        status: 'failed', last_error_code: 'poa_attachment_event_not_recorded', next_attempt_at: null,
        last_error: 'Fullmaktens bilagehändelse kunde inte sparas. Påminnelsen stoppades.',
        attachments: [(({ content: _content, ...audit }) => { void _content; return audit })(fullmakt.attachment)],
        updated_at: new Date().toISOString(),
      }).eq('request_id', requestId).eq('id', outboxId).eq('status', 'queued').select('id').maybeSingle()
      if (stopped.error) throw stopped.error
      await markNeedsReview(request, 'poa_attachment_event_not_recorded', 'Fullmaktens bilagehändelse kunde inte sparas och verifieras. Påminnelse till nätägaren stoppades.')
      return 'needs_review'
    }
  }

  const escalationAt = kind === 'reminder' ? await followUpDueAt(sentAt, ESCALATION_AFTER_BUSINESS_DAYS) : null
  const advanced = await supabaseService
    .from('grid_owner_information_requests')
    .update({
      follow_up_count: followUpNumber,
      next_follow_up_at: escalationAt ? escalationAt.toISOString() : null,
      metadata: {
        ...metadata,
        last_follow_up: { kind, number: followUpNumber, queued_at: nowIso, outbox_id: outboxId, idempotency_key: idempotencyKey },
      },
      updated_at: nowIso,
    })
    .eq('company_id', companyId)
    .eq('id', requestId)
    .eq('status', String(request.status))
    .eq('metadata', JSON.stringify(metadata))
    .eq('follow_up_count', count)
    .select('id')
  if (advanced.error) throw advanced.error
  return kind
}

export async function runManualGridOwnerFollowUpWatchdog(input: { limit?: number; now?: Date } = {}): Promise<ManualFollowUpResult> {
  const result: ManualFollowUpResult = { scanned: 0, scheduled: 0, reminders: 0, escalations: 0, needsReview: 0, skipped: 0, errors: [] }
  // Fail closed outside production unless a safe recipient is configured: a
  // preview deployment sharing the database must not touch live requests.
  if (resolveManualMailboxEnvironment() !== 'production' && !clean(process.env.MANUAL_GRID_OWNER_SAFE_RECIPIENT)) {
    result.errors.push('manual_ops_environment_not_production')
    return result
  }
  const now = input.now ?? new Date()
  const limit = Math.min(Math.max(Number(input.limit ?? 25) || 25, 1), 100)
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,grid_owner_id,poa_id,request_type,status,channel,case_reference,sent_at,follow_up_count,next_follow_up_at,metadata,parsed_payload')
    .in('status', ['waiting_manual_response', 'manual_response_received'])
    .eq('channel', 'manual_email')
    .lt('follow_up_count', MAX_FOLLOW_UPS)
    .or(`next_follow_up_at.is.null,next_follow_up_at.lte.${now.toISOString()}`)
    .order('next_follow_up_at', { ascending: true, nullsFirst: true })
    .limit(limit)
  if (error) throw error
  const rows = (data ?? []) as JsonRecord[]
  result.scanned = rows.length
  for (const request of rows) {
    try {
      const outcome = await processRequest(request, now)
      if (outcome === 'scheduled') result.scheduled += 1
      else if (outcome === 'reminder') result.reminders += 1
      else if (outcome === 'escalation') result.escalations += 1
      else if (outcome === 'needs_review') result.needsReview += 1
      else result.skipped += 1
    } catch (requestError) {
      result.errors.push(`follow-up ${String(request.id)}: ${errorMessage(requestError)}`)
    }
  }
  return result
}
