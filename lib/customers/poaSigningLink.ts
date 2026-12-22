import 'server-only'
import { numberText } from '@/lib/customer-contracts/numberText'
import { createHash, randomBytes } from 'node:crypto'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { evidenceIpHash } from '@/lib/customer-contracts/onlineSigning'
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { poaMailEvidenceFingerprint, poaPrintedValidityText } from '@/lib/email/poaMailEvidence'
import { supabaseService } from '@/lib/supabase/service'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { companyEmailContext } from '@/lib/website/customerApplicationCommunication'
import { poaArchiveFailureIssue, type ManualSendIssue } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { ensurePoaPdfArchive } from './poaDocuments'
import { PoaValidityInputError, normalizePoaValidityChoice, type PoaValidityInput } from './poaValidity'
import { unblockWorkWaitingForPoaSigningLink } from './poaSigningLinkUnblock'
import { customerFacingSupportEmail, customerSupportContactText } from '@/lib/tenant/customerFacingSupport'
import {
  POA_SIGNING_LINK_TOKEN_PATTERN,
  PoaSigningLinkInputError,
  normalizePoaSigningLinkRepresentative,
  poaConfirmationPurposeNote,
  poaSigningLinkErrorMessage,
  type PoaSigningLinkRepresentativeInput,
  type PoaSigningLinkTerms,
} from './poaSigningLinkModel'

export * from './poaSigningLinkModel'

/** The link e-mail reuses the existing fullmakt request event and template. */
export const POA_SIGNING_LINK_REQUEST_TEMPLATE_KEY = 'contract.power_of_attorney_required'
export const POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY = 'poa.signing_link_confirmation'

type Row = Record<string, unknown>
type RpcResult = { data: unknown; error: { message?: string; code?: string } | null }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>

const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

function rpc(): Rpc {
  return supabaseService.rpc.bind(supabaseService) as unknown as Rpc
}

/** SHA-256 of a link token. Only the hash is stored or sent to the database. */
export function hashPoaSigningLinkToken(token: string): string {
  const normalized = token.trim().toLowerCase()
  if (!POA_SIGNING_LINK_TOKEN_PATTERN.test(normalized)) throw new Error('poa_signing_link_token_invalid')
  return createHash('sha256').update(normalized, 'utf8').digest('hex')
}

export function poaSigningLinkUrl(token: string): string {
  return `${getBaseAppUrl('signing')}/sign/fullmakt/${token}`
}

/** A database refusal as a staff-safe message; raw database text never reaches the UI. */
function failure(error: { message?: string } | null, fallback: string): Error {
  return new PoaSigningLinkInputError(poaSigningLinkErrorMessage(error?.message ?? fallback))
}

export type PoaSigningLinkCreated = {
  linkId: string
  companyId: string
  customerId: string
  contractId: string
  recipientEmail: string
  signerKind: 'customer' | 'authorized_representative'
  expiresAt: string
  supersededLinkId: string | null
  delivery: 'sent' | 'send_failed'
}

/**
 * Creates a new link (superseding the pending one) and queues the e-mail to
 * the customer, or to the authorised representative of a business customer.
 * The caller has authorised the actor (poa.write and customers.read) for
 * companyId; the database binds the customer and contract to that company.
 */
export async function createAndSendPoaSigningLink(input: {
  companyId: string
  customerId: string
  contractId: string
  actorUserId: string
  recipientEmail?: string | null
  representative?: PoaSigningLinkRepresentativeInput | null
  /** Staff choice of fullmakt validity; none = signing day and 12 months. Frozen in the link terms. */
  validity?: PoaValidityInput | null
}): Promise<PoaSigningLinkCreated> {
  await requireContractRecordsAvailable({ companyId: input.companyId, contractId: input.contractId })
  const representative = input.representative ? normalizePoaSigningLinkRepresentative(input.representative) : null
  let validity
  try {
    validity = normalizePoaValidityChoice(input.validity)
  } catch (error) {
    if (error instanceof PoaValidityInputError) throw new PoaSigningLinkInputError(error.message)
    throw error
  }
  const token = randomBytes(32).toString('hex')
  // The database validates the choice again and always gives the link 7 days.
  const { data, error } = await rpc()('gridex_create_poa_signing_link_v2', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_contract_id: input.contractId,
    p_actor_user_id: input.actorUserId,
    p_token_hash: hashPoaSigningLinkToken(token),
    p_recipient_email: clean(input.recipientEmail)?.toLowerCase() ?? null,
    p_representative: representative,
    p_validity: validity,
  })
  if (error) throw failure(error, 'poa_signing_link_create_failed')
  const created = record(data)
  const terms = record(created.terms) as unknown as PoaSigningLinkTerms
  if (created.company_id !== input.companyId || created.customer_id !== input.customerId
    || created.customer_contract_id !== input.contractId || !clean(created.link_id) || !clean(created.recipient_email)) {
    throw new Error('poa_signing_link_receipt_invalid')
  }
  const linkId = String(created.link_id)
  const recipientEmail = String(created.recipient_email)

  let delivery: 'sent' | 'send_failed' = 'send_failed'
  let communicationLogId: string | null = null
  let errorCode: string | null = null
  try {
    const company = await companyEmailContext(input.companyId, input.contractId)
    const sent = await sendCompanyEmail({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: clean(created.customer_site_id),
      meteringPointId: clean(created.metering_point_id),
      eventKey: POA_SIGNING_LINK_REQUEST_TEMPLATE_KEY,
      templateKey: POA_SIGNING_LINK_REQUEST_TEMPLATE_KEY,
      to: recipientEmail,
      legalOrCritical: true,
      createdBy: input.actorUserId,
      idempotencyKey: `poa_signing_link:${linkId}:request`,
      variables: {
        customer_name: terms.signer?.name ?? terms.customer?.name ?? recipientEmail,
        company_name: company.name,
        contract_name: terms.contract_name ?? 'Elavtal',
        contract_number: numberText(terms.contract_number),
        power_of_attorney_url: poaSigningLinkUrl(token),
        support_email: customerSupportContactText(customerFacingSupportEmail({
          companyContacts: [company.supportEmail, company.replyTo], recipientEmails: [recipientEmail],
        }), company.name),
      },
      metadata: { contract_id: input.contractId, poa_signing_link_id: linkId, signer_kind: created.signer_kind,
        source: 'poa_signing_link' },
    })
    communicationLogId = clean(record(sent.log).id)
    delivery = sent.ok ? 'sent' : 'send_failed'
    if (!sent.ok) errorCode = 'email_not_queued'
  } catch {
    errorCode = 'email_queue_failed'
  }
  const recorded = await rpc()('gridex_record_poa_signing_link_delivery_v1', {
    p_company_id: input.companyId, p_link_id: linkId, p_actor_user_id: input.actorUserId, p_outcome: delivery,
    p_communication_log_id: communicationLogId, p_error_code: errorCode,
  })
  if (recorded.error) throw failure(recorded.error, 'poa_signing_link_delivery_record_failed')

  return {
    linkId, companyId: input.companyId, customerId: input.customerId, contractId: input.contractId, recipientEmail,
    signerKind: created.signer_kind === 'authorized_representative' ? 'authorized_representative' : 'customer',
    expiresAt: String(created.expires_at), supersededLinkId: clean(created.superseded_link_id), delivery,
  }
}

export async function revokePoaSigningLink(input: { companyId: string; linkId: string; actorUserId: string; reason: string }) {
  const { data, error } = await rpc()('gridex_revoke_poa_signing_link_v1', {
    p_company_id: input.companyId, p_link_id: input.linkId, p_actor_user_id: input.actorUserId, p_reason: input.reason,
  })
  if (error) throw failure(error, 'poa_signing_link_revoke_failed')
  return record(data)
}

export type PoaSigningLinkView = {
  linkId: string
  companyId: string
  customerId: string
  contractId: string
  status: 'pending' | 'accepted'
  signerKind: 'customer' | 'authorized_representative'
  expiresAt: string
  acceptedAt: string | null
  powerOfAttorneyId: string | null
  terms: PoaSigningLinkTerms
  termsSha256: string
}

export type PoaSigningLinkRefusal = 'not_found' | 'expired' | 'revoked' | 'superseded' | 'terms_mismatch' | 'terms_changed'
  | 'tenant_not_operational' | 'contract_not_signed' | 'valid_poa_exists' | 'signer_ip_required' | 'validity_elapsed'

export type PoaSigningLinkRead =
  | { ok: true; view: PoaSigningLinkView; alreadyAccepted: boolean }
  | { ok: false; code: PoaSigningLinkRefusal }

const REFUSALS = new Set<PoaSigningLinkRefusal>(['not_found', 'expired', 'revoked', 'superseded', 'terms_mismatch', 'terms_changed',
  'tenant_not_operational', 'contract_not_signed', 'valid_poa_exists', 'signer_ip_required', 'validity_elapsed'])

function parseRead(data: unknown): PoaSigningLinkRead {
  const row = record(data)
  if (row.ok !== true) {
    const code = clean(row.code) as PoaSigningLinkRefusal | null
    return { ok: false, code: code && REFUSALS.has(code) ? code : 'not_found' }
  }
  const status = row.status === 'accepted' ? 'accepted' : row.status === 'pending' ? 'pending' : null
  if (!status || !clean(row.link_id) || !clean(row.company_id) || !clean(row.terms_sha256)) throw new Error('poa_signing_link_view_invalid')
  return {
    ok: true,
    alreadyAccepted: row.already_accepted === true,
    view: {
      linkId: String(row.link_id), companyId: String(row.company_id), customerId: String(row.customer_id),
      contractId: String(row.customer_contract_id), status,
      signerKind: row.signer_kind === 'authorized_representative' ? 'authorized_representative' : 'customer',
      expiresAt: String(row.expires_at), acceptedAt: clean(row.accepted_at), powerOfAttorneyId: clean(row.power_of_attorney_id),
      terms: record(row.terms) as unknown as PoaSigningLinkTerms, termsSha256: String(row.terms_sha256),
    },
  }
}

/** The token page read. A token that is not a well-formed link is not_found. */
export async function openPoaSigningLink(token: string): Promise<PoaSigningLinkRead> {
  let tokenHash: string
  try { tokenHash = hashPoaSigningLinkToken(token) } catch { return { ok: false, code: 'not_found' } }
  const { data, error } = await rpc()('gridex_open_poa_signing_link_v1', { p_token_hash: tokenHash })
  if (error) throw failure(error, 'poa_signing_link_read_failed')
  return parseRead(data)
}

export type PoaSigningLinkFollowUp = {
  archive: 'archived' | 'pending'
  confirmation: 'queued' | 'pending'
  /** Why the archive is pending when the cause is known (uncertain signer identity, characters no font can draw). */
  archiveIssue?: ManualSendIssue
}

/**
 * Accepts the link. The fullmakt is created atomically by the database; the
 * private PDF archive and the confirmation e-mail follow and are retried on
 * the next read of the accepted link. A failure there never undoes the
 * acceptance or creates a second fullmakt.
 */
export async function acceptPoaSigningLink(input: {
  token: string
  termsSha256: string
  ipAddress?: string | null
  userAgent?: string | null
}): Promise<{ read: PoaSigningLinkRead; followUp: PoaSigningLinkFollowUp | null }> {
  let tokenHash: string
  try { tokenHash = hashPoaSigningLinkToken(input.token) } catch { return { read: { ok: false, code: 'not_found' }, followUp: null } }
  const ip = clean(input.ipAddress)
  const { data, error } = await rpc()('gridex_accept_poa_signing_link_v1', {
    p_token_hash: tokenHash,
    p_terms_sha256: clean(input.termsSha256)?.toLowerCase() ?? null,
    p_signer_ip: ip,
    p_signer_ip_hash: evidenceIpHash(ip),
    p_user_agent: input.userAgent?.slice(0, 1000) ?? null,
  })
  if (error) throw failure(error, 'poa_signing_link_accept_failed')
  const read = parseRead(data)
  if (!read.ok) return { read, followUp: null }
  const followUp = await completePoaSigningLinkFollowUp(read.view)
  return { read, followUp }
}

async function ensureConfirmationTemplate(companyId: string) {
  const existing = await tenantSelect(companyId, 'company_email_templates', 'id')
    .eq('template_key', POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY).eq('language', 'sv').maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data) return
  const { error } = await tenantInsert(companyId, 'company_email_templates', {
    template_key: POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY,
    name: 'Bekräftelse på signerad fullmakt',
    subject: 'Din fullmakt till {{company_name}} är mottagen',
    body_html: '<p>Hej {{customer_name}},</p><p>Vi har tagit emot fullmakten för avtalet {{contract_name}} ({{contract_number}}). '
      + 'Den godkändes {{signed_at}}. {{poa_validity_text}}</p><p>{{agreement_pdf_note}}</p>'
      + '<p>Fullmakten kan återkallas när som helst genom att kontakta oss på {{support_email}}.</p>',
    body_text: 'Hej {{customer_name}}, vi har tagit emot fullmakten för avtalet {{contract_name}} ({{contract_number}}). '
      + 'Den godkändes {{signed_at}}. {{poa_validity_text}} {{agreement_pdf_note}} '
      + 'Fullmakten kan återkallas när som helst via {{support_email}}.',
    language: 'sv',
    is_active: true,
    updated_at: new Date().toISOString(),
  })
  if (error && error.code !== '23505') throw error
}

function stockholmDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(date)
}

/** The stored validity of the signed fullmakt, in the same words as its PDF. */
export function poaValidityConfirmationText(poa: Row | null): string {
  return poa ? poaPrintedValidityText(poa) : ''
}

/** Confirmation statuses that mean the e-mail is on its way; the follow-up does not queue it again. */
export const POA_SIGNING_LINK_CONFIRMATION_DELIVERED_STATUSES = ['queued', 'sent', 'delivered'] as const

/** The archive of a link fullmakt is not completed yet. */
export function poaSigningLinkArchivePending(poa: Row): boolean {
  return !clean(poa.document_id) || record(poa.metadata).poa_signing_link_archive_pending === true
}

/**
 * The state of the follow-up of an accepted link, read without doing it: the
 * token page shows it instead of re-running the archive and confirmation on
 * every view (samlad åtgärdsplan 3v). Two tenant-scoped reads.
 */
export async function readPoaSigningLinkFollowUp(view: PoaSigningLinkView): Promise<PoaSigningLinkFollowUp | null> {
  if (view.status !== 'accepted' || !view.powerOfAttorneyId) return null
  const [poa, confirmation] = await Promise.all([
    tenantSelect(view.companyId, 'powers_of_attorney', 'id,document_id,metadata').eq('customer_id', view.customerId)
      .eq('id', view.powerOfAttorneyId).eq('source', 'ops_poa_signing_link').maybeSingle(),
    tenantSelect(view.companyId, 'communication_logs', 'id').eq('template_key', POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY)
      .eq('metadata->>poa_signing_link_id', view.linkId).in('status', [...POA_SIGNING_LINK_CONFIRMATION_DELIVERED_STATUSES]).limit(1),
  ])
  if (poa.error) throw poa.error
  if (confirmation.error) throw confirmation.error
  if (!poa.data) return null
  return {
    archive: poaSigningLinkArchivePending(poa.data as Row) ? 'pending' : 'archived',
    confirmation: (confirmation.data ?? []).length > 0 ? 'queued' : 'pending',
  }
}

/** Never undoes or fails the follow-up: a failure is retried by the scheduled follow-up. */
export async function unblockAfterArchive(view: PoaSigningLinkView, poa: Row | null): Promise<boolean> {
  const siteId = clean(poa?.customer_site_id) ?? clean(poa?.site_id)
  if (!view.powerOfAttorneyId || !view.acceptedAt || !siteId) return false
  try {
    await unblockWorkWaitingForPoaSigningLink({ companyId: view.companyId, customerId: view.customerId, siteId,
      contractId: view.contractId, powerOfAttorneyId: view.powerOfAttorneyId, acceptedAt: view.acceptedAt })
    return true
  } catch {
    console.error('[poa-signing-link] unblock_pending', { linkId: view.linkId })
    return false
  }
}

/**
 * Archives the private PDF of the accepted fullmakt, registers its
 * authorization document, then queues the confirmation e-mail with the PDF.
 * Every step is idempotent (stable keys, archive replay), so it may run again.
 */
export async function completePoaSigningLinkFollowUp(view: PoaSigningLinkView): Promise<PoaSigningLinkFollowUp> {
  if (view.status !== 'accepted' || !view.powerOfAttorneyId) throw new Error('poa_signing_link_not_accepted')
  const scope = { companyId: view.companyId, customerId: view.customerId, powerOfAttorneyId: view.powerOfAttorneyId }
  let attachment: { filename: string; content: string; contentType: string } | null = null
  let poa: Row | null = null
  let firstArchive = false
  try {
    const found = await tenantSelect(view.companyId, 'powers_of_attorney', '*').eq('customer_id', view.customerId)
      .eq('id', view.powerOfAttorneyId).eq('source', 'ops_poa_signing_link').maybeSingle()
    if (found.error) throw found.error
    poa = found.data as Row | null
    if (!poa) throw new Error('poa_signing_link_poa_missing')
    const archived = await ensurePoaPdfArchive(scope)
    const sha256 = createHash('sha256').update(archived.pdf).digest('hex')
    const current = await tenantSelect(view.companyId, 'powers_of_attorney', '*').eq('customer_id', view.customerId)
      .eq('id', view.powerOfAttorneyId).maybeSingle()
    if (current.error) throw current.error
    poa = current.data as Row
    const completed = await rpc()('gridex_complete_poa_signing_link_archive_v1', {
      p_company_id: view.companyId, p_customer_id: view.customerId, p_poa_id: view.powerOfAttorneyId,
      p_path: archived.path, p_sha256: sha256, p_evidence_sha256: poaMailEvidenceFingerprint(poa), p_size_bytes: archived.pdf.byteLength,
    })
    if (completed.error) throw completed.error
    if (record(completed.data).power_of_attorney_id !== view.powerOfAttorneyId) throw new Error('poa_signing_link_archive_receipt_invalid')
    firstArchive = record(completed.data).replayed === false
    attachment = { filename: `fullmakt-${clean(poa.reference) ?? view.powerOfAttorneyId}.pdf`, content: archived.pdf.toString('base64'),
      contentType: 'application/pdf' }
  } catch (error) {
    // The signed fullmakt stays; its archive hold stays visible and is retried.
    // A known cause keeps its own status so staff see what to resolve.
    const issue = poaArchiveFailureIssue(error)
    console.error('[poa-signing-link] archive_pending', { linkId: view.linkId, code: issue?.code ?? 'poa_archive_retry_pending' })
    return { archive: 'pending', confirmation: 'pending', ...(issue ? { archiveIssue: issue } : {}) }
  }

  // Gap L4: the first time the archive completes, work for this customer,
  // facility and contract that waited only for a fullmakt continues. The
  // scheduled follow-up repeats this for links whose run failed here.
  if (firstArchive) await unblockAfterArchive(view, poa)

  const terms = view.terms
  try {
    const recipient = await tenantSelect(view.companyId, 'power_of_attorney_signing_links', 'recipient_email')
      .eq('id', view.linkId).eq('customer_id', view.customerId).maybeSingle()
    if (recipient.error) throw recipient.error
    const to = clean(record(recipient.data).recipient_email)
    if (!to) throw new Error('poa_signing_link_recipient_missing')
    const company = await companyEmailContext(view.companyId, view.contractId)
    await ensureConfirmationTemplate(view.companyId)
    const sent = await sendCompanyEmail({
      companyId: view.companyId,
      customerId: view.customerId,
      templateKey: POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY,
      eventKey: POA_SIGNING_LINK_CONFIRMATION_TEMPLATE_KEY,
      to,
      legalOrCritical: true,
      idempotencyKey: `poa_signing_link:${view.linkId}:confirmation`,
      variables: {
        customer_name: clean(record(record(poa?.fullmakt_snapshot).signer).name) ?? terms.signer?.name ?? terms.customer?.name ?? to,
        company_name: company.name,
        contract_name: terms.contract_name ?? 'Elavtal',
        contract_number: numberText(terms.contract_number),
        signed_at: stockholmDateTime(view.acceptedAt),
        poa_validity_text: poaValidityConfirmationText(poa),
        facility_id: terms.facility?.facility_id ?? '',
        metering_point_id: terms.metering_point?.metering_point_id ?? '',
        agreement_pdf_note: poaConfirmationPurposeNote(poa),
        support_email: customerSupportContactText(customerFacingSupportEmail({
          companyContacts: [company.supportEmail, company.replyTo], recipientEmails: [to],
        }), company.name),
      },
      attachments: attachment ? [attachment] : [],
      metadata: { contract_id: view.contractId, poa_signing_link_id: view.linkId, power_of_attorney_id: view.powerOfAttorneyId,
        source: 'poa_signing_link' },
    })
    return { archive: 'archived', confirmation: sent.ok ? 'queued' : 'pending' }
  } catch {
    console.error('[poa-signing-link] confirmation_pending', { linkId: view.linkId })
    return { archive: 'archived', confirmation: 'pending' }
  }
}
