import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { buildLinesPdfBuffer, wrapPdfLines, type PdfLine } from '@/lib/customer-contracts/agreementPdf'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { queueAndTrySendTenantEmail } from '@/lib/tenant/emailBranding'
import { digitsOnly, isValidSwedishOrganizationNumber, isValidSwedishPersonalNumber } from '@/lib/validation/customerFields'

/**
 * Tenantservice F12: personal / organization number changes are a high-risk flow, separate from
 * the ordinary profile form.
 *
 * - Every change is a request with an append-only, masked history (customer_identity_change_events)
 *   and an audit_logs row written in the same transaction as the change.
 * - A customer without contracts is changed at once by staff who confirm the same party (still audited).
 *   A staff API request without that confirmation is never applied at once: the customer approves.
 * - A customer with contracts must approve: the customer receives an e-mail with a single-use link
 *   that expires (only the SHA-256 of the token is stored). Nothing changes until the customer
 *   approves; declining or letting the link expire leaves the number untouched.
 *
 * The flow only corrects a wrongly registered number of the SAME person or company. It never moves
 * a contract to another party: a new party becomes a new customer with a new contract, with its own
 * identity check, price information and right of withdrawal. The staff member and, when there are
 * contracts, the customer confirm that; the database refuses anything recorded as a takeover.
 *
 * Contracts reference the customer row, so an approved correction applies to all of the customer's
 * contracts. Already signed contract documents are historical evidence and are never rewritten.
 */

export type IdentityField = 'personal_number' | 'org_number'
export const IDENTITY_APPROVAL_TTL_HOURS = 72
// Any contract the customer has or had: the number on it changes, so the customer approves.
const CONTRACT_STATUSES_REQUIRING_APPROVAL = ['pending_signature', 'signed', 'active', 'terminated', 'expired']

export class IdentityChangeError extends Error {
  constructor(readonly code: string, message: string, readonly status = 422) {
    super(message)
    this.name = 'IdentityChangeError'
  }
}

export function maskIdentityNumber(value: string | null | undefined): string | null {
  const digits = digitsOnly(value)
  return digits ? `••••${digits.slice(-4)}` : null
}

/** Free text that is mailed must not carry a full personal or organization number either. */
export function maskIdentityNumbersInText(value: string): string {
  return value.replace(/(?<!\d)(?:\d{8}|\d{6})[\s\u2010-\u2015+-]*\d{4}(?!\d)/g, (match) => maskIdentityNumber(match) ?? match)
}

export const IDENTITY_CHANGE_NEW_PARTY_MESSAGE =
  'Ändringen får bara rätta ett felregistrerat nummer för samma person eller företag. Ska någon annan stå för avtalet: registrera en ny kund och teckna ett nytt avtal.'

export function hashIdentityApprovalToken(token: string): string {
  const normalized = token.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(normalized)) throw new IdentityChangeError('identity_change_link_invalid', 'Länken är ogiltig.', 404)
  return createHash('sha256').update(normalized, 'utf8').digest('hex')
}

/** Canonical stored form: personnummer YYYYMMDD-XXXX, organisationsnummer NNNNNN-NNNN. */
export function normalizeIdentityNumber(field: IdentityField, raw: string): string {
  const digits = digitsOnly(raw)
  if (field === 'personal_number') {
    if (!digits || !isValidSwedishPersonalNumber(raw)) {
      throw new IdentityChangeError('personal_number_invalid', 'Personnumret är inte giltigt (kontrollsiffran stämmer inte).')
    }
    const ten = digits.length === 12 ? digits.slice(2) : digits
    const century = digits.length === 12 ? digits.slice(0, 2) : (Number(ten.slice(0, 2)) > new Date().getFullYear() % 100 ? '19' : '20')
    return `${century}${ten.slice(0, 6)}-${ten.slice(6)}`
  }
  if (!digits || !isValidSwedishOrganizationNumber(raw)) {
    throw new IdentityChangeError('org_number_invalid', 'Organisationsnumret är inte giltigt (kontrollsiffran stämmer inte).')
  }
  const ten = digits.length === 12 ? digits.slice(2) : digits
  return `${ten.slice(0, 6)}-${ten.slice(6)}`
}

/** True when both values denote the same number (ignores separators and the century prefix). */
export function identityNumbersEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = digitsOnly(a)
  const right = digitsOnly(b)
  return (left.length === 12 ? left.slice(2) : left) === (right.length === 12 ? right.slice(2) : right)
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string)
}

async function appendEvent(input: {
  companyId: string
  customerId: string
  requestId: string
  eventType: 'requested' | 'approval_sent'
  actorUserId: string | null
  field: IdentityField
  previousValue: string | null
  newValue: string
  detail?: Record<string, unknown>
}) {
  const { error } = await tenantInsert(input.companyId, 'customer_identity_change_events', {
    customer_id: input.customerId,
    request_id: input.requestId,
    event_type: input.eventType,
    actor_kind: input.actorUserId ? 'staff' : 'system',
    actor_user_id: input.actorUserId,
    field: input.field,
    previous_value_masked: maskIdentityNumber(input.previousValue),
    new_value_masked: maskIdentityNumber(input.newValue),
    detail: input.detail ?? {},
  })
  if (error) throw error
}

async function decide(companyId: string, requestId: string, outcome: 'applied' | 'rejected' | 'expired' | 'cancelled', decidedBy: 'customer' | 'staff' | 'system', actorUserId: string | null, acceptance: Record<string, unknown> | null = null) {
  const { data, error } = await supabaseService.rpc('gridex_decide_customer_identity_change_v1', {
    p_company_id: companyId,
    p_request_id: requestId,
    p_outcome: outcome,
    p_decided_by: decidedBy,
    p_actor_user_id: actorUserId,
    p_acceptance: acceptance,
  })
  if (error) {
    const message = String(error.message ?? '')
    if (message.includes('identity_change_stale')) {
      throw new IdentityChangeError('identity_change_stale', 'Numret har ändrats på annat sätt sedan begäran skapades. Skapa en ny begäran.', 409)
    }
    if (message.includes('identity_change_takeover')) {
      throw new IdentityChangeError('identity_change_takeover_not_allowed', IDENTITY_CHANGE_NEW_PARTY_MESSAGE, 409)
    }
    if (message.includes('identity_change_same_party_confirmation_required')) {
      throw new IdentityChangeError('identity_change_same_party_confirmation_required', 'Bekräfta att numret tillhör samma person eller företag som tidigare.', 422)
    }
    if (message.includes('identity_change_not_pending')) {
      throw new IdentityChangeError('identity_change_not_pending', 'Begäran är redan avgjord.', 409)
    }
    throw error
  }
  return data as { status: string; request_id: string }
}

export type IdentityChangeResult =
  | { status: 'applied'; requestId: string }
  | { status: 'pending_customer_approval'; requestId: string; recipientMasked: string; expiresAt: string; contractCount: number; /** Always false: the flow never moves a contract to another party. */ takeoverRequired: false }

/** The PDF sent to the customer: what is requested, from the customer card. */
export function buildIdentityChangePdf(input: {
  companyName: string
  customerName: string
  customerNumber: string | null
  field: IdentityField
  previousValue: string | null
  newValue: string
  reason: string
  requestedAt: string
  expiresAt: string
  approvalUrl: string
  requestId: string
}): Buffer {
  const label = input.field === 'personal_number' ? 'personnummer' : 'organisationsnummer'
  const date = (iso: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(iso))
  const lines: PdfLine[] = [
    { text: `Begäran om ändring av ${label}`, style: 'title' },
    { text: input.companyName, style: 'small' },
    { text: `Skapad ${date(input.requestedAt)} · Referens ${input.requestId}`, style: 'small' },
    { text: 'Kund', style: 'heading' },
    { text: `Namn: ${input.customerName || '—'}` },
    { text: `Kundnummer: ${input.customerNumber ?? '—'}` },
    { text: 'Begärd ändring', style: 'heading' },
    { text: `Nuvarande ${label}: ${maskIdentityNumber(input.previousValue) ?? 'saknas'}` },
    { text: `Nytt ${label}: ${maskIdentityNumber(input.newValue)}` },
    ...wrapPdfLines(`Orsak: ${maskIdentityNumbersInText(input.reason)}`),
    ...wrapPdfLines('Bara de fyra sista siffrorna visas här. Hela det nya numret ser du på sidan där du godkänner ändringen.', 'small', 95),
  ]
  lines.push({ text: 'Vad ändringen gäller', style: 'heading' })
  lines.push(...wrapPdfLines(input.field === 'personal_number'
    ? 'Ändringen rättar ett felregistrerat personnummer. Du är fortfarande avtalspart och dina avtal gäller som förut. Avtalen kan inte föras över till en annan person på det här sättet; en ny person behöver ett eget avtal.'
    : 'Ändringen rättar ett felregistrerat organisationsnummer. Samma företag är fortfarande avtalspart och avtalen gäller som förut. Avtalen kan inte föras över till ett annat företag på det här sättet; ett nytt företag behöver ett eget avtal.'))
  lines.push({ text: 'Så godkänner du', style: 'heading' })
  lines.push(...wrapPdfLines(`Ändringen görs bara om du godkänner den via länken i mejlet. Länken gäller till ${date(input.expiresAt)} och kan bara användas en gång. Känner du inte igen ändringen, neka den via länken eller kontakta ${input.companyName}.`))
  lines.push(...wrapPdfLines(input.approvalUrl, 'small', 95))
  return buildLinesPdfBuffer(lines)
}

/** Staff starts a change. Applies at once without contracts when staff confirm the same party; otherwise e-mails the customer for approval. */
export async function requestCustomerIdentityChange(input: {
  companyId: string
  customerId: string
  field: IdentityField
  newValue: string
  reason: string
  actorUserId: string
  /** The staff member confirms that the number belongs to the same person or company. */
  samePartyConfirmed?: boolean
  channel?: 'ops' | 'staff_api'
  apiClientId?: string
}): Promise<IdentityChangeResult> {
  const reason = input.reason.trim()
  if (reason.length < 3 || reason.length > 500) {
    throw new IdentityChangeError('identity_change_reason_required', 'Ange varför numret ändras (3–500 tecken).')
  }
  // Published staff API clients may leave the confirmation out; then the customer confirms instead.
  // An explicit "no" is a new party and is refused everywhere.
  if (input.samePartyConfirmed === false || (input.channel !== 'staff_api' && input.samePartyConfirmed !== true)) {
    throw new IdentityChangeError('identity_change_same_party_required', IDENTITY_CHANGE_NEW_PARTY_MESSAGE)
  }
  const newValue = normalizeIdentityNumber(input.field, input.newValue)

  const customerQuery = await tenantSelect(input.companyId, 'customers', 'id,customer_type,customer_number,personal_number,org_number,email,full_name,first_name,last_name,company_name,status')
    .eq('id', input.customerId)
    .maybeSingle()
  if (customerQuery.error) throw customerQuery.error
  const customer = customerQuery.data as Record<string, string | null> | null
  if (!customer) throw new IdentityChangeError('customer_not_found', 'Kunden hittades inte.', 404)
  if (customer.status === 'archived') throw new IdentityChangeError('customer_archived', 'Arkiverad kund kan inte ändras.', 409)
  const expectedField: IdentityField = customer.customer_type === 'private' ? 'personal_number' : 'org_number'
  if (input.field !== expectedField) {
    throw new IdentityChangeError('identity_field_mismatch', input.field === 'personal_number'
      ? 'Företagskunder har organisationsnummer, inte personnummer.'
      : 'Privatkunder har personnummer, inte organisationsnummer.')
  }
  const previousValue = customer[input.field] ?? null
  if (identityNumbersEqual(previousValue, newValue)) {
    throw new IdentityChangeError('identity_change_unchanged', 'Det nya numret är samma som det nuvarande.')
  }

  const contractsQuery = await tenantSelect(input.companyId, 'customer_contracts', 'id')
    .eq('customer_id', input.customerId)
    .in('status', CONTRACT_STATUSES_REQUIRING_APPROVAL)
  if (contractsQuery.error) throw contractsQuery.error
  const contractCount = (contractsQuery.data ?? []).length
  const approvalRequired = contractCount > 0 || input.samePartyConfirmed !== true
  // The approval e-mail only ever goes to the e-mail address on the customer card.
  const recipient = customer.email?.trim().toLowerCase() || null
  if (approvalRequired && !recipient) {
    throw new IdentityChangeError('identity_change_email_missing', contractCount > 0
      ? 'Kunden har avtal men ingen e-postadress på kundkortet. Lägg till kundens e-post innan numret kan ändras.'
      : 'Kunden behöver godkänna ändringen men har ingen e-postadress på kundkortet. Lägg till kundens e-post, eller intyga att numret tillhör samma person eller företag.')
  }

  const token = approvalRequired ? randomBytes(32).toString('hex') : null
  const requestedAt = new Date().toISOString()
  const expiresAt = approvalRequired ? new Date(Date.now() + IDENTITY_APPROVAL_TTL_HOURS * 3600_000).toISOString() : null
  const company = approvalRequired
    ? await tenantDb(input.companyId).unscoped().from('companies').select('name').eq('id', input.companyId).maybeSingle()
    : null
  const companyName = String((company?.data as { name?: string } | null)?.name ?? 'Din elhandlare')
  const customerName = customer.full_name || [customer.first_name, customer.last_name].filter(Boolean).join(' ') || customer.company_name || ''
  const approvalUrl = token ? `${getBaseAppUrl()}/confirm/identity/${token}` : ''
  const requestId = randomUUID()
  const pdf = approvalRequired
    ? buildIdentityChangePdf({
        companyName, customerName, customerNumber: customer.customer_number ?? null, field: input.field,
        previousValue, newValue, reason, requestedAt, expiresAt: expiresAt as string, approvalUrl, requestId,
      })
    : null

  const inserted = await tenantInsert(input.companyId, 'customer_identity_change_requests', {
    id: requestId,
    customer_id: input.customerId,
    field: input.field,
    previous_value: previousValue,
    new_value: newValue,
    reason,
    requested_by: input.actorUserId,
    // Existing OPS requests retain their default schema path until the additive migration is deployed.
    ...(input.channel === 'staff_api' ? { source_channel: 'staff_api', api_client_id: input.apiClientId ?? null } : {}),
    requested_at: requestedAt,
    approval_required: approvalRequired,
    affected_contract_count: contractCount,
    recipient_email: approvalRequired ? recipient : null,
    token_hash: token ? hashIdentityApprovalToken(token) : null,
    expires_at: expiresAt,
    takeover_required: false,
    document_sha256: pdf ? createHash('sha256').update(pdf).digest('hex') : null,
    status: 'pending_customer_approval',
  }).select('id').single()
  if (inserted.error) {
    if (String((inserted.error as { code?: string }).code) === '23505') {
      throw new IdentityChangeError('identity_change_already_pending', 'Det finns redan en begäran som väntar på kundens godkännande. Avbryt den först.', 409)
    }
    throw inserted.error
  }
  await appendEvent({ companyId: input.companyId, customerId: input.customerId, requestId, eventType: 'requested', actorUserId: input.actorUserId, field: input.field, previousValue, newValue, detail: { reason, approval_required: approvalRequired, affected_contract_count: contractCount, same_party_confirmed: input.samePartyConfirmed === true, ...(input.channel === 'staff_api' ? { channel: 'staff_api', api_client_id: input.apiClientId ?? null } : {}) } })

  if (!approvalRequired) {
    await decide(input.companyId, requestId, 'applied', 'staff', input.actorUserId)
    return { status: 'applied', requestId }
  }

  try {
    const label = input.field === 'personal_number' ? 'personnummer' : 'organisationsnummer'
    const party = input.field === 'personal_number' ? 'person' : 'företag'
    const html = `<p>Hej${customerName ? ` ${escapeHtml(customerName)}` : ''},</p>
<p>${escapeHtml(companyName)} har fått en begäran om att ändra ${label} på ditt kundkonto${contractCount > 0 ? ' och dina avtal' : ''}. Vad som ska ändras står i bifogad PDF.</p>
<p>Ändringen rättar ett felregistrerat nummer för samma ${party}. Avtalen kan inte föras över till ${party === 'person' ? 'en annan person' : 'ett annat företag'} på det här sättet.</p>
<p>Ändringen görs bara om du godkänner den:</p>
<p><a href="${approvalUrl}">Granska och godkänn ändringen</a></p>
<p>Länken gäller i ${IDENTITY_APPROVAL_TTL_HOURS} timmar och kan bara användas en gång. Om du inte känner igen ändringen kan du neka den via länken eller kontakta ${escapeHtml(companyName)}.</p>`
    const text = `${companyName} har fått en begäran om att ändra ${label} på ditt kundkonto${contractCount > 0 ? ' och dina avtal' : ''} (se bifogad PDF). Ändringen rättar ett felregistrerat nummer för samma ${party}; avtalen förs inte över till någon annan. Ändringen görs bara om du godkänner den: ${approvalUrl} (gäller i ${IDENTITY_APPROVAL_TTL_HOURS} timmar).`
    await queueAndTrySendTenantEmail({
      companyId: input.companyId,
      customerId: input.customerId,
      emailType: 'customer_identity_change_approval',
      toEmail: recipient as string,
      subject: `Godkänn ändring av ${label}`,
      htmlBody: html,
      textBody: text,
      actorUserId: input.actorUserId,
      attachments: [{ filename: `andring-${label}-${requestId.slice(0, 8)}.pdf`, content: (pdf as Buffer).toString('base64'), contentType: 'application/pdf' }],
    })
  } catch (error) {
    // Without a delivered approval request the change must not stay open.
    await decide(input.companyId, requestId, 'cancelled', 'system', null).catch(() => undefined)
    throw new IdentityChangeError('identity_change_email_failed', `Godkännandemejlet kunde inte skickas: ${error instanceof Error ? error.message : 'okänt fel'}`, 503)
  }
  await appendEvent({ companyId: input.companyId, customerId: input.customerId, requestId, eventType: 'approval_sent', actorUserId: null, field: input.field, previousValue, newValue, detail: { recipient: maskEmail(recipient as string), expires_at: expiresAt, ...(input.channel === 'staff_api' ? { channel: 'staff_api', api_client_id: input.apiClientId ?? null } : {}) } })
  return { status: 'pending_customer_approval', requestId, recipientMasked: maskEmail(recipient as string), expiresAt: expiresAt as string, contractCount, takeoverRequired: false }
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!domain) return '•••'
  return `${local.slice(0, 1)}•••@${domain}`
}

type RequestRow = {
  id: string
  company_id: string
  customer_id: string
  field: IdentityField
  previous_value: string | null
  new_value: string
  status: string
  expires_at: string | null
  affected_contract_count: number
  takeover_required: boolean
}

async function loadByToken(token: string): Promise<RequestRow> {
  const hash = hashIdentityApprovalToken(token)
  // A public approval link identifies the request (and its tenant) only by the token hash; the
  // lookup is a dedicated database function instead of cross-tenant table access.
  const { data, error } = await supabaseService.rpc('gridex_find_customer_identity_change_by_token_v1', { p_token_hash: hash })
  if (error) throw error
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as RequestRow[]
  if (rows.length !== 1) throw new IdentityChangeError('identity_change_link_invalid', 'Länken är ogiltig.', 404)
  return rows[0]
}

export type PublicIdentityChangeView = {
  field: IdentityField
  previousMasked: string | null
  newValue: string
  /** 'new_party': an older request that would have moved the contracts to another party. */
  status: 'pending' | 'applied' | 'rejected' | 'expired' | 'cancelled' | 'new_party'
  expiresAt: string | null
  contractCount: number
  companyName: string
}

/** What the token holder sees: the new number in full (so it can be checked), the current one masked. */
export async function loadIdentityChangeForApproval(token: string): Promise<PublicIdentityChangeView> {
  const row = await loadByToken(token)
  const company = await tenantDb(row.company_id).unscoped().from('companies').select('name').eq('id', row.company_id).maybeSingle()
  const expired = row.status === 'pending_customer_approval' && row.expires_at !== null && new Date(row.expires_at).getTime() <= Date.now()
  return {
    field: row.field,
    previousMasked: maskIdentityNumber(row.previous_value),
    newValue: row.new_value,
    status: expired ? 'expired' : row.status === 'pending_customer_approval' ? (row.takeover_required ? 'new_party' : 'pending') : (row.status as PublicIdentityChangeView['status']),
    expiresAt: row.expires_at,
    contractCount: row.affected_contract_count,
    companyName: String((company.data as { name?: string } | null)?.name ?? 'Din elhandlare'),
  }
}

/**
 * The customer approves or declines via the e-mail link. Single use. An approval needs the
 * customer's own confirmation that the number belongs to the same party; it is stored as evidence.
 */
export async function decideIdentityChangeByToken(
  token: string,
  decision: 'approve' | 'reject',
  evidence: { samePartyConfirmed?: boolean; ipHash?: string | null; userAgent?: string | null } = {},
): Promise<'applied' | 'rejected' | 'expired'> {
  const row = await loadByToken(token)
  let acceptance: Record<string, unknown> | null = null
  if (decision === 'approve') {
    if (row.takeover_required) {
      throw new IdentityChangeError('identity_change_takeover_not_allowed', IDENTITY_CHANGE_NEW_PARTY_MESSAGE, 409)
    }
    if (evidence.samePartyConfirmed !== true) {
      throw new IdentityChangeError('identity_change_same_party_confirmation_required', 'Bekräfta att numret tillhör samma person eller företag som tidigare.', 422)
    }
    acceptance = {
      confirmations: { same_party: true },
      ip_hash: evidence.ipHash ?? null,
      user_agent: evidence.userAgent ? evidence.userAgent.slice(0, 500) : null,
    }
  }
  const result = await decide(row.company_id, row.id, decision === 'approve' ? 'applied' : 'rejected', 'customer', null, acceptance)
  return result.status as 'applied' | 'rejected' | 'expired'
}

/** Staff withdraws a pending request. */
export async function cancelCustomerIdentityChange(input: { companyId: string; requestId: string; actorUserId: string }) {
  await decide(input.companyId, input.requestId, 'cancelled', 'staff', input.actorUserId)
}

export type IdentityChangeHistoryEntry = {
  id: string
  request_id: string
  event_type: string
  actor_kind: string
  field: IdentityField
  previous_value_masked: string | null
  new_value_masked: string | null
  detail: Record<string, unknown>
  created_at: string
}

export async function listCustomerIdentityChanges(companyId: string, customerId: string) {
  const [events, pending] = await Promise.all([
    tenantSelect(companyId, 'customer_identity_change_events', 'id,request_id,event_type,actor_kind,field,previous_value_masked,new_value_masked,detail,created_at')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(100),
    tenantSelect(companyId, 'customer_identity_change_requests', 'id,field,new_value,expires_at,recipient_email,status')
      .eq('customer_id', customerId)
      .eq('status', 'pending_customer_approval')
      .limit(2),
  ])
  if (events.error) throw events.error
  if (pending.error) throw pending.error
  const open = ((pending.data ?? []) as Array<{ id: string; field: IdentityField; new_value: string; expires_at: string | null; recipient_email: string | null }>)
    .map((row) => ({ id: row.id, field: row.field, newMasked: maskIdentityNumber(row.new_value), expiresAt: row.expires_at, recipientMasked: row.recipient_email ? maskEmail(row.recipient_email) : null }))
  return { events: (events.data ?? []) as unknown as IdentityChangeHistoryEntry[], pending: open }
}
