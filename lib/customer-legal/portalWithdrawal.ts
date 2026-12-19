// G2-ANGERFUNKTION i kundportalen (steg 13; lag 2005:59 2 kap. 10 a §).
// Kunden ångrar avtalet i portalen och får ett kvitto direkt, på sidan och per
// e-post. Avtalsgranskningen 2026-12-17:
// * AVT-031: fristens sista dag är withdrawalLastDay/withdrawalLastDayForDisplay
//   (lib/time/withdrawalDeadline.ts, helgförskjutning enligt lag 1930:173), samma
//   dag som PDF, e-post och kundärendemotorn använder.
// * AVT-045: leveransstart är ingen uttrycklig begäran om tidig start.
// * AVT-046: kvittot anger tidpunkten; e-posten köas efter att ångern sparats.
// * AVT-047: gridex_register_portal_withdrawal_v1 sparar ångern och ett ångerärende
//   för avtalet i samma transaktion; personalen fattar beslutet i det ärendet.
// Ägarbeslut 2026-12-19 (samlad åtgärdsplan 8.1):
// * Ångerrätten gäller alltid 14 dagar från tecknandet, för konsumenter och för
//   enskild firma (organisationsnumret är ägarens personnummer). Ingen
//   förlängning; aktiebolag och andra juridiska personer har ingen ångerrätt.
// * Sen ånger: ett försök efter sista dagen nekas, och kunden får bolagets mejl
//   withdrawal.portal_late_notice med bolagets kundtjänstuppgifter
//   (lib/email/withdrawalLateNotice.ts), högst ett per avtal och försöksdag.
// * Tidig start: kundens uttryckliga begäran vid signeringen sparas som bevis
//   (gridex_record_signing_early_start_choice_v1, 20261219170000) och är det enda
//   som gör earlyStartRequested sann.
import { createHash, randomUUID } from 'node:crypto'
import { scopedSelect } from '@/lib/customer-legal/db'
import { CUSTOMER_LEGAL_BASIS } from '@/lib/customer-legal/records'
import { getEffectiveSender } from '@/lib/email/companyEmailSettings'
import {
  createCommunicationLog,
  findCommunicationLogByIdempotencyKey,
  markCommunicationFailed,
  replaceCommunicationLog,
  type CommunicationLog,
} from '@/lib/email/communicationLogs'
import { enqueueTenantEmail } from '@/lib/email/emailOutbox'
import { queueWithdrawalLateNotice, type WithdrawalLateNoticeState } from '@/lib/email/withdrawalLateNotice'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { getTenantEmailBranding, renderTenantEmailLayout } from '@/lib/tenant/emailBranding'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { withdrawalLastDay, withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

/** The receipt e-mail's outbox type; not the staff flow's 'withdrawal_received'. */
export const PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE = 'withdrawal.portal_receipt'
const RECEIPT_REFERENCE = /^ANGER-[0-9A-F]{8}$/
const OPEN_INDEXES = /customer_legal_records_open_withdrawal_uidx|customer_legal_records_identity_uidx|customer_legal_records_identity_v2_uidx/
const CONTRACT_COLUMNS = 'id,customer_id,company_id,status,contract_name,contract_number,site_id,customer_site_id,signed_at,withdrawal_deadline_at,'
  + 'actual_start_at,actual_start_date,is_distance_agreement,agreement_channel,metadata'
/** Evidence type of the customer's early-start choice at signing (20261219170000). */
export const EARLY_START_EVIDENCE_TYPE = 'signing_early_start_choice_v1'

const STOCKHOLM_TIME = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'long', timeStyle: 'short' })

export type PortalWithdrawalContract = {
  id: string
  customer_id: string
  company_id?: string | null
  status?: string | null
  contract_name?: string | null
  contract_number?: string | null
  site_id?: string | null
  customer_site_id?: string | null
  signed_at?: string | null
  withdrawal_deadline_at?: string | null
  actual_start_at?: string | null
  actual_start_date?: string | null
  is_distance_agreement?: boolean | null
  agreement_channel?: string | null
  metadata?: Record<string, unknown> | null
}

type PortalWithdrawalCustomer = {
  customer_type?: string | null
  org_number?: string | null
  full_name?: string | null
  first_name?: string | null
  last_name?: string | null
  company_name?: string | null
  email?: string | null
  customer_number?: string | null
}

/** Who holds the withdrawal right: a consumer or a sole trader (enskild firma). */
export type WithdrawalRightHolder = 'consumer' | 'sole_trader'

/**
 * Owner decision 2026-12-19: consumers and sole traders have the 14-day right;
 * other companies (AB, HB, föreningar) do not. A sole trader's organisation
 * number is the owner's personnummer, so it normalises to a person identity
 * (normalizeSwedishIdentityNumber; SQL twin gridex_customer_withdrawal_right_v1).
 * A business customer without a readable organisation number gets no right.
 */
export function customerWithdrawalRight(
  customer: Pick<PortalWithdrawalCustomer, 'customer_type' | 'org_number'> | null | undefined,
  today: Date = new Date(),
): WithdrawalRightHolder | null {
  if (!customer) return null
  if (customer.customer_type === 'private') return 'consumer'
  if (customer.customer_type !== 'business') return null
  const identity = normalizeSwedishIdentityNumber(customer.org_number ?? null, 'organization', today)
  return identity && identity.kind !== 'organization_number' ? 'sole_trader' : null
}

export type PortalWithdrawalWindow = {
  /** signing_time: 14 days from signed_at; stored_deadline: only the stored deadline was known. */
  basis: 'signing_time' | 'stored_deadline'
  /** Day 14 after signing, moved to the next weekday (lag 1930:173). */
  lastDay: string
  holder: WithdrawalRightHolder
}

export type ReceiptEmailState = 'queued' | 'failed' | 'no_email'

export type PortalWithdrawalReceipt = {
  reference: string
  contractId: string
  /** Exact receipt instant (ISO, UTC); null for a request stored before it was recorded. */
  receivedAt: string | null
  /** Swedish calendar day of the receipt. */
  receivedOn: string
  lastWithdrawalDay: string | null
  /** null only for a request stored before the deadline was always known. */
  withinDeadline: boolean | null
  receiptEmail: ReceiptEmailState | null
}

/**
 * The withdrawal right a portal owner can use for the contract today, or null.
 * The right is always 14 days from signing; there is no extension, so the
 * portal offers nothing after the last day.
 */
export function portalWithdrawalWindow(
  contract: Pick<PortalWithdrawalContract, 'withdrawal_deadline_at' | 'signed_at'>,
  customer: Pick<PortalWithdrawalCustomer, 'customer_type' | 'org_number'> | null,
  today: string,
): PortalWithdrawalWindow | null {
  const right = withdrawalRightPeriod(contract, customer, today)
  // Both are strict ISO calendar days, so the text order is the day order.
  if (!right || today > right.lastDay) return null
  return right
}

function withdrawalRightPeriod(
  contract: Pick<PortalWithdrawalContract, 'withdrawal_deadline_at' | 'signed_at'>,
  customer: Pick<PortalWithdrawalCustomer, 'customer_type' | 'org_number'> | null,
  today: string,
): PortalWithdrawalWindow | null {
  const holder = customerWithdrawalRight(customer, new Date(`${today}T12:00:00Z`))
  if (!holder) return null
  const fromSigning = contract.signed_at ? withdrawalLastDay({ acceptedAt: contract.signed_at }) : null
  const lastDay = fromSigning ?? (withdrawalLastDayForDisplay(contract.withdrawal_deadline_at ?? null) || null)
  if (!lastDay) return null
  return { basis: fromSigning ? 'signing_time' : 'stored_deadline', lastDay, holder }
}

/**
 * The last withdrawal day when a customer with the right asks after it, or
 * null. A customer without the right (AB, förening) or a contract without a
 * known period never counts as late: those are refused as having no right.
 */
export function portalWithdrawalPeriodPassed(
  contract: Pick<PortalWithdrawalContract, 'withdrawal_deadline_at' | 'signed_at'>,
  customer: Pick<PortalWithdrawalCustomer, 'customer_type' | 'org_number'> | null,
  today: string,
): string | null {
  const right = withdrawalRightPeriod(contract, customer, today)
  return right && today > right.lastDay ? right.lastDay : null
}

/** A refused late attempt; the notice says what happened to the e-mail. */
export class PortalWithdrawalPeriodPassedError extends Error {
  constructor(readonly lastWithdrawalDay: string, readonly attemptDay: string, readonly notice: WithdrawalLateNoticeState) {
    super('portal_withdrawal_period_passed')
    this.name = 'PortalWithdrawalPeriodPassedError'
  }
}

/** Whether a request received on this Swedish day is in time. */
export function portalWithdrawalInTime(window: PortalWithdrawalWindow, receivedOn: string): boolean {
  return receivedOn <= window.lastDay
}

// --- Early start (lag 2005:59 2 kap. 15 §) ------------------------------------

/** The checkbox text on the signing page, exactly as the customer sees it. */
export const EARLY_START_REQUEST_TEXT = 'Jag vill att elleveransen ska kunna börja innan ångerfristen på 14 dagar har gått ut. '
  + 'Jag förstår att jag fortfarande kan ångra avtalet, men att jag då betalar för den el som har levererats fram till att jag ångrar mig '
  + '(2 kap. 15 § lagen om distansavtal och avtal utanför affärslokaler).'
export const EARLY_START_TEXT_LABEL = 'tidig-start-2026-12'
/** Label plus the checksum of the text, so a changed text is a new version. */
export const EARLY_START_TEXT_VERSION = `${EARLY_START_TEXT_LABEL}+sha256:${createHash('sha256').update(EARLY_START_REQUEST_TEXT, 'utf8').digest('hex')}`

export type EarlyStartChoice = {
  requested: boolean
  capturedAt: string
  textVersion: string
  signatureRequestId: string
}

function evidenceRows(data: unknown) {
  return ((data ?? []) as unknown as Array<{ evidence_snapshot?: Record<string, unknown> | null; captured_at?: string | null }>)
}

/**
 * The customer's early-start choice for the attempt that was signed: the last
 * choice of that signature request stored no later than the signing. A choice
 * from another attempt, or stored after the signing, never counts. null when
 * no choice was stored (then no early start was requested).
 */
export async function readEarlyStartChoice(input: {
  companyId: string
  contractId: string
  signatureRequestId: string | null | undefined
  signedAt: string | null | undefined
}): Promise<EarlyStartChoice | null> {
  const attempt = input.signatureRequestId?.trim()
  const signedAt = input.signedAt ? Date.parse(input.signedAt) : Number.NaN
  if (!attempt || Number.isNaN(signedAt)) return null
  const { data, error } = await scopedSelect(input.companyId, 'customer_contract_evidence', 'evidence_snapshot,captured_at')
    .eq('customer_contract_id', input.contractId).eq('evidence_type', EARLY_START_EVIDENCE_TYPE)
  if (error) throw error
  let latest: EarlyStartChoice | null = null
  for (const row of evidenceRows(data)) {
    const snapshot = row.evidence_snapshot ?? {}
    const capturedAt = typeof row.captured_at === 'string' ? row.captured_at : null
    if (!capturedAt || snapshot.signature_request_id !== attempt || snapshot.contract_id !== input.contractId
      || snapshot.company_id !== input.companyId || typeof snapshot.requested !== 'boolean') continue
    const at = Date.parse(capturedAt)
    if (Number.isNaN(at) || at > signedAt) continue
    if (latest && Date.parse(latest.capturedAt) > at) continue
    latest = { requested: snapshot.requested, capturedAt, textVersion: String(snapshot.text_version ?? ''), signatureRequestId: attempt }
  }
  return latest
}

/**
 * Stores the customer's choice on the signing page before the signature, bound
 * to the signature request (attempt) of the token. A ticked box with any other
 * text version than the one shown now is refused.
 */
export async function recordSigningEarlyStartChoice(input: { tokenHash: string; requested: boolean; textVersion: string | null }) {
  if (input.textVersion !== EARLY_START_TEXT_VERSION) {
    if (input.requested) throw new Error('early_start_text_version_invalid')
    return null
  }
  const { data, error } = await rpc('gridex_record_signing_early_start_choice_v1', {
    p_token_hash: input.tokenHash, p_requested: input.requested, p_text_version: input.textVersion,
  })
  if (error) throw new Error(error.message ?? 'early_start_choice_failed')
  const stored = data as { requested?: unknown; signature_request_id?: unknown } | null
  if (stored?.requested !== input.requested || typeof stored.signature_request_id !== 'string') throw new Error('early_start_choice_unverified')
  return stored
}

/**
 * The first day supply may start: without an explicit early-start request not
 * before the day after the withdrawal period's last day; with one (or without
 * a withdrawal right) there is no such limit (null).
 */
export function earliestSupplyStartDay(input: { lastWithdrawalDay: string | null; earlyStartRequested: boolean }): string | null {
  if (input.earlyStartRequested || !input.lastWithdrawalDay) return null
  const [year, month, day] = input.lastWithdrawalDay.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

export function portalCustomerName(customer: PortalWithdrawalCustomer | null | undefined): string | null {
  if (!customer) return null
  const person = [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim()
  return customer.full_name?.trim() || person || customer.company_name?.trim() || null
}

export function formatStockholmTime(instant: string): string {
  return STOCKHOLM_TIME.format(new Date(instant))
}

async function readContract(companyId: string, contractId: string): Promise<PortalWithdrawalContract | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_contracts', CONTRACT_COLUMNS).eq('id', contractId).maybeSingle()
  if (error) throw error
  return data as unknown as PortalWithdrawalContract | null
}

async function readCustomer(companyId: string, customerId: string): Promise<PortalWithdrawalCustomer | null> {
  const { data, error } = await scopedSelect(companyId, 'customers', 'customer_type,org_number,full_name,first_name,last_name,company_name,email,customer_number')
    .eq('id', customerId).maybeSingle()
  if (error) throw error
  return data as unknown as PortalWithdrawalCustomer | null
}

async function readSiteAddress(companyId: string, contract: PortalWithdrawalContract): Promise<string | null> {
  const siteId = contract.site_id ?? contract.customer_site_id
  if (!siteId) return null
  const { data, error } = await scopedSelect(companyId, 'customer_sites', 'street,postal_code,city,site_name,facility_id')
    .eq('id', siteId).eq('customer_id', contract.customer_id).maybeSingle()
  if (error) return null
  const site = data as unknown as { street?: string | null; postal_code?: string | null; city?: string | null; site_name?: string | null; facility_id?: string | null } | null
  if (!site) return null
  return [site.street, site.postal_code, site.city].filter(Boolean).join(', ') || site.site_name || site.facility_id || null
}

type StoredRequest = { occurred_on: string; details: Record<string, unknown> | null }

function receiptFromRecord(contractId: string, row: StoredRequest): PortalWithdrawalReceipt {
  const details = row.details ?? {}
  const receivedAt = typeof details.receivedAt === 'string' ? details.receivedAt : null
  return {
    reference: String(details.receiptReference),
    contractId,
    receivedAt,
    receivedOn: typeof details.receivedOn === 'string' ? details.receivedOn : String(row.occurred_on).slice(0, 10),
    lastWithdrawalDay: typeof details.lastWithdrawalDay === 'string' ? details.lastWithdrawalDay : null,
    withinDeadline: typeof details.withinDeadline === 'boolean' ? details.withinDeadline : null,
    receiptEmail: null,
  }
}

/**
 * The contract's open withdrawal request. One without a portal receipt
 * (registered by staff) means a withdrawal is already in progress, so the
 * portal must not register another one.
 */
async function openWithdrawalRequest(companyId: string, contract: PortalWithdrawalContract): Promise<StoredRequest | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'occurred_on,details')
    .eq('kind', 'withdrawal_request').eq('contract_id', contract.id).eq('customer_id', contract.customer_id).is('closed_at', null)
    .limit(1)
  if (error) throw error
  const open = ((data ?? []) as unknown as StoredRequest[])[0]
  if (!open) return null
  if (typeof open.details?.receiptReference !== 'string') throw new Error('portal_withdrawal_already_registered')
  return open
}

export async function submitPortalWithdrawal(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  /** The signed-in portal user who asked; stored as the record's actor. */
  actorUserId: string
  now?: Date
}): Promise<PortalWithdrawalReceipt> {
  if (!input.companyId) throw new Error('portal_withdrawal_company_required')
  if (!input.actorUserId) throw new Error('portal_withdrawal_actor_required')
  const companyId = input.companyId
  const contract = await readContract(companyId, input.contractId)
  if (!contract || !input.customerIds.includes(contract.customer_id)) throw new Error('portal_withdrawal_contract_not_found')
  const customer = await readCustomer(companyId, contract.customer_id)
  const now = input.now ?? new Date()
  const receivedOn = stockholmDateForInstant(now)
  // A second press (or a reload of the form) answers with the open request's
  // receipt and retries its e-mail if that failed; it never registers again.
  const existing = await openWithdrawalRequest(companyId, contract)
  if (existing) return retryReceipt(companyId, contract, customer, existing, input.actorUserId)
  const window = portalWithdrawalWindow(contract, customer, receivedOn)
  if (!window) {
    const lastDay = portalWithdrawalPeriodPassed(contract, customer, receivedOn)
    if (!lastDay) throw new Error('portal_withdrawal_no_withdrawal_right')
    // Owner decision 2026-12-19: refused, and the customer is told by e-mail
    // to contact the company's customer service. Nothing is registered.
    const notice = await queueWithdrawalLateNotice({
      companyId, contract, customer, customerName: portalCustomerName(customer), lastWithdrawalDay: lastDay, attemptDay: receivedOn,
      actorUserId: input.actorUserId,
    })
    throw new PortalWithdrawalPeriodPassedError(lastDay, receivedOn, notice)
  }

  const reference = `ANGER-${randomUUID().slice(0, 8).toUpperCase()}`
  const withinDeadline = portalWithdrawalInTime(window, receivedOn)
  // AVT-045: only the explicit request stored for the signed attempt counts;
  // actual delivery start is evidence of something else and is kept apart.
  const signedAttempt = typeof contract.metadata?.signature_request_id === 'string' ? contract.metadata.signature_request_id : null
  const earlyStart = await readEarlyStartChoice({ companyId, contractId: contract.id, signatureRequestId: signedAttempt, signedAt: contract.signed_at })
  const details = {
    receiptReference: reference, channel: 'portal', receivedAt: now.toISOString(), receivedOn,
    lastWithdrawalDay: window.lastDay, deadlineBasis: window.basis, withinDeadline,
    earlyStartRequested: earlyStart?.requested === true,
    actualSupplyStarted: Boolean(contract.actual_start_at || contract.actual_start_date),
  }
  const { data, error } = await rpc('gridex_register_portal_withdrawal_v1', {
    p_company_id: companyId, p_customer_id: contract.customer_id, p_contract_id: contract.id, p_actor_user_id: input.actorUserId,
    p_received_at: details.receivedAt, p_details: details, p_legal_basis: CUSTOMER_LEGAL_BASIS.withdrawal_request,
  })
  if (error) {
    // Two presses at the same moment: the unique index stops the second
    // insert, and the first press's receipt is the answer.
    if (!/duplicate key/.test(error.message ?? '') && !OPEN_INDEXES.test(error.message ?? '')) throw new Error(error.message ?? 'portal_withdrawal_failed')
    const raced = await openWithdrawalRequest(companyId, contract)
    if (raced) return retryReceipt(companyId, contract, customer, raced, input.actorUserId)
    throw new Error('portal_withdrawal_already_registered')
  }
  const result = data as { existing?: boolean; caseId?: string; occurredOn?: string; details?: Record<string, unknown> } | null
  if (result?.existing === true) {
    // Registered between our read and the locked write, by a press or by staff.
    if (typeof result.details?.receiptReference !== 'string') throw new Error('portal_withdrawal_already_registered')
    return retryReceipt(companyId, contract, customer, { occurred_on: String(result.occurredOn), details: result.details }, input.actorUserId)
  }
  if (result?.existing !== false || result.details?.receiptReference !== reference) throw new Error('portal_withdrawal_receipt_unverified')
  const receipt = receiptFromRecord(contract.id, { occurred_on: String(result.occurredOn), details: result.details })
  // The request is stored; the e-mail can only fail on its own from here.
  receipt.receiptEmail = await queueReceiptEmail({
    companyId, contract, customer, receipt, caseId: typeof result.caseId === 'string' ? result.caseId : null, actorUserId: input.actorUserId,
  })
  return receipt
}

async function retryReceipt(
  companyId: string,
  contract: PortalWithdrawalContract,
  customer: PortalWithdrawalCustomer | null,
  stored: StoredRequest,
  actorUserId: string,
): Promise<PortalWithdrawalReceipt> {
  const receipt = receiptFromRecord(contract.id, stored)
  const caseId = typeof stored.details?.customerCaseId === 'string' ? stored.details.customerCaseId : null
  receipt.receiptEmail = await queueReceiptEmail({ companyId, contract, customer, receipt, caseId, actorUserId })
  return receipt
}

/**
 * Sends the receipt again for the contract's open portal withdrawal. It never
 * registers a withdrawal, so a resend cannot stand in for the confirmation.
 */
export async function resendPortalWithdrawalReceipt(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  actorUserId: string
}): Promise<PortalWithdrawalReceipt> {
  if (!input.companyId) throw new Error('portal_withdrawal_company_required')
  if (!input.actorUserId) throw new Error('portal_withdrawal_actor_required')
  const contract = await readContract(input.companyId, input.contractId)
  if (!contract || !input.customerIds.includes(contract.customer_id)) throw new Error('portal_withdrawal_contract_not_found')
  const open = await openWithdrawalRequest(input.companyId, contract)
  if (!open) throw new Error('portal_withdrawal_not_registered')
  return retryReceipt(input.companyId, contract, await readCustomer(input.companyId, contract.customer_id), open, input.actorUserId)
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function receiptEmailContent(input: {
  receipt: PortalWithdrawalReceipt
  customerName: string | null
  product: string
  address: string | null
  signedOn: string | null
}) {
  const { receipt } = input
  const time = receipt.receivedAt ? `${formatStockholmTime(receipt.receivedAt)} (svensk tid)` : receipt.receivedOn
  const outcome = receipt.withinDeadline === true
    ? `Meddelandet kom in inom ångerfristen på 14 dagar från att avtalet tecknades, som gäller till och med ${receipt.lastWithdrawalDay}.`
    : receipt.withinDeadline === false
      ? `Meddelandet kom in efter sista dagen för att ångra avtalet (${receipt.lastWithdrawalDay}). Vi går igenom det och kontaktar dig om vad som gäller.`
      : 'Vi går igenom ditt meddelande och kontaktar dig om vad som gäller.'
  const facts: Array<[string, string]> = [
    ['Ditt meddelande', 'Jag vill ångra avtalet.'],
    ['Mottaget', time],
    ['Kvittonummer', receipt.reference],
    ['Namn', input.customerName ?? '–'],
    ['Avtal', input.product],
    ...(input.address ? [['Anläggning', input.address] as [string, string]] : []),
    ...(input.signedOn ? [['Tecknat', input.signedOn] as [string, string]] : []),
  ]
  const subject = `Kvitto: vi har tagit emot att du ångrar avtalet (${receipt.reference})`
  const intro = `Hej${input.customerName ? ` ${input.customerName}` : ''}, vi har tagit emot ditt meddelande om att du ångrar avtalet.`
  const closing = 'Spara det här mejlet. Det är ditt kvitto på att vi har tagit emot meddelandet.'
  const body = `<table style="border-collapse:collapse;margin:0 0 16px;">${facts.map(([label, value]) =>
    `<tr><td style="padding:4px 16px 4px 0;color:#64748b;">${escapeHtml(label)}</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(value)}</td></tr>`).join('')}</table>`
    + `<p>${escapeHtml(outcome)}</p><p>${escapeHtml(closing)}</p>`
  const text = [intro, '', ...facts.map(([label, value]) => `${label}: ${value}`), '', outcome, '', closing].join('\n')
  return { subject, intro, body, text }
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return 'Kvittot kunde inte köas.'
}

async function recordReceiptEmailEvent(companyId: string, customerId: string, caseId: string | null, state: ReceiptEmailState, reference: string, actorUserId: string, error?: string) {
  if (!caseId) return
  try {
    const { error: insertError } = await (tenantDb(companyId).from('customer_case_events').insert({
      customer_case_id: caseId, customer_id: customerId, event_type: 'portal_withdrawal_receipt_email',
      event_status: state === 'queued' ? 'success' : 'warning',
      message: state === 'queued' ? 'Kvittot på ångern köades till kundens e-post.'
        : state === 'no_email' ? 'Kunden saknar e-postadress. Kvittot visades bara i kundportalen.'
          : 'Kvittot på ångern kunde inte köas. Kunden ser kvittot i portalen; skicka det igen.',
      payload: { receiptReference: reference, state, error: error ?? null }, created_by: actorUserId,
    }) as unknown as PromiseLike<{ error: unknown }>)
    if (insertError) console.warn('[portal-withdrawal] receipt e-mail event not recorded', errorText(insertError))
  } catch (eventError) {
    console.warn('[portal-withdrawal] receipt e-mail event not recorded', errorText(eventError))
  }
}

/**
 * Queues the durable receipt e-mail (legal sender, idempotency key per
 * receipt). It never throws: a failure is stored on the communication log and
 * the case, the page still shows the receipt, and a new press or the resend
 * retries it without sending twice.
 */
async function queueReceiptEmail(input: {
  companyId: string
  contract: PortalWithdrawalContract
  customer: PortalWithdrawalCustomer | null
  receipt: PortalWithdrawalReceipt
  caseId: string | null
  actorUserId: string
}): Promise<ReceiptEmailState> {
  const { companyId, contract, receipt } = input
  const to = input.customer?.email?.trim().toLowerCase() || null
  if (!to) {
    await recordReceiptEmailEvent(companyId, contract.customer_id, input.caseId, 'no_email', receipt.reference, input.actorUserId)
    return 'no_email'
  }
  const idempotencyKey = `portal-withdrawal-receipt:${receipt.reference}`
  const common = {
    companyId, customerId: contract.customer_id, contractId: contract.id, eventKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE,
    templateKey: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, recipientEmail: to, provider: 'resend', createdBy: input.actorUserId, idempotencyKey,
  }
  let log: CommunicationLog | null = null
  try {
    const existing = await findCommunicationLogByIdempotencyKey(companyId, idempotencyKey)
    if (existing && existing.status !== 'failed') return existing.status === 'cancelled' || existing.status === 'bounced' ? 'failed' : 'queued'
    const [sender, branding, address] = await Promise.all([
      getEffectiveSender(companyId, { legalOrCritical: true, requireSendReady: true }),
      getTenantEmailBranding(companyId),
      readSiteAddress(companyId, contract),
    ])
    const content = receiptEmailContent({
      receipt, customerName: portalCustomerName(input.customer), product: contract.contract_name?.trim() || 'Elavtal', address,
      signedOn: contract.signed_at ? stockholmDateForInstant(contract.signed_at) : null,
    })
    const html = renderTenantEmailLayout({ branding, title: content.subject, intro: content.intro, body: content.body })
    const logInput = {
      ...common, senderEmail: sender.senderEmail, replyToEmail: sender.replyTo ?? branding.supportEmail ?? null, subject: content.subject,
      senderMode: sender.mode, fromName: sender.fromName ?? null, domainVerifiedAt: sender.domainVerifiedAt ?? null, status: 'queued' as const,
      metadata: { source: 'customer_portal_withdrawal', receipt_reference: receipt.reference, customer_case_id: input.caseId, contract_id: contract.id, idempotency_key: idempotencyKey },
    }
    log = existing ? await replaceCommunicationLog(existing.id, logInput) : await createCommunicationLog(logInput)
    await enqueueTenantEmail({
      companyId, customerId: contract.customer_id, customerCaseId: input.caseId, communicationLogId: log.id,
      emailType: PORTAL_WITHDRAWAL_RECEIPT_EMAIL_TYPE, to, from: sender.from, replyTo: sender.replyTo ?? branding.supportEmail,
      subject: content.subject, html, text: content.text,
      brandingSnapshot: { sender_mode: sender.mode, sender_email: sender.senderEmail, from_name: sender.fromName ?? null, domain_verified_at: sender.domainVerifiedAt ?? null },
    })
    await recordReceiptEmailEvent(companyId, contract.customer_id, input.caseId, 'queued', receipt.reference, input.actorUserId)
    return 'queued'
  } catch (error) {
    const message = errorText(error)
    // A parallel press created the same log first: that press queues the mail.
    if (!log && /duplicate key|communication_logs_company_idempotency_key_uidx/.test(message)) return 'queued'
    try {
      if (log) await markCommunicationFailed(log.id, message)
      else {
        const existing = await findCommunicationLogByIdempotencyKey(companyId, idempotencyKey)
        if (existing) await markCommunicationFailed(existing.id, message)
        else await createCommunicationLog({ ...common, status: 'failed', errorMessage: message, metadata: { source: 'customer_portal_withdrawal', receipt_reference: receipt.reference, customer_case_id: input.caseId } })
      }
    } catch (logError) {
      console.warn('[portal-withdrawal] receipt e-mail failure not logged', errorText(logError))
    }
    await recordReceiptEmailEvent(companyId, contract.customer_id, input.caseId, 'failed', receipt.reference, input.actorUserId, message)
    return 'failed'
  }
}

async function receiptEmailState(companyId: string, customerId: string, reference: string): Promise<ReceiptEmailState | null> {
  const { data, error } = await scopedSelect(companyId, 'communication_logs', 'status')
    .eq('idempotency_key', `portal-withdrawal-receipt:${reference}`).in('customer_id', [customerId]).limit(1)
  if (error) return null
  const status = ((data ?? []) as unknown as Array<{ status?: string }>)[0]?.status
  if (!status) return null
  return status === 'failed' || status === 'cancelled' || status === 'bounced' ? 'failed' : 'queued'
}

/**
 * Looks up a withdrawal receipt the portal shows after the redirect. Only a
 * receipt stored for one of the signed-in customer's own customers counts, so a
 * crafted link can never make the page claim a withdrawal was received.
 */
export async function readPortalWithdrawalReceipt(input: {
  companyId: string | null
  customerIds: readonly string[]
  reference: string
}): Promise<{ reference: string; withinDeadline: boolean | null; receivedAt: string | null; receiptEmail: ReceiptEmailState | null } | null> {
  if (!input.companyId || input.customerIds.length === 0 || !RECEIPT_REFERENCE.test(input.reference)) return null
  const { data, error } = await scopedSelect(input.companyId, 'customer_legal_records', 'customer_id,details')
    .eq('kind', 'withdrawal_request')
    .eq('details->>receiptReference', input.reference)
    .in('customer_id', [...input.customerIds])
    .limit(1)
  if (error) throw error
  const row = ((data ?? []) as unknown as Array<{ customer_id: string; details: Record<string, unknown> | null }>)[0]
  if (!row || !input.customerIds.includes(row.customer_id) || row.details?.receiptReference !== input.reference) return null
  const receivedAt = typeof row.details?.receivedAt === 'string' ? row.details.receivedAt : null
  return {
    reference: input.reference,
    withinDeadline: typeof row.details?.withinDeadline === 'boolean' ? row.details.withinDeadline : null,
    receivedAt,
    // Requests stored before the receipt e-mail existed have no log to read.
    receiptEmail: receivedAt ? await receiptEmailState(input.companyId, row.customer_id, input.reference) : null,
  }
}

export type PortalWithdrawalOpenRequest = { reference: string; receivedAt: string | null; receivedOn: string; receiptEmail: ReceiptEmailState | null }

/** Open portal withdrawals of the owner's contracts on the page, by contract. */
export async function listPortalOpenWithdrawals(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractIds: readonly string[]
}): Promise<Map<string, PortalWithdrawalOpenRequest>> {
  const open = new Map<string, PortalWithdrawalOpenRequest>()
  if (!input.companyId || input.customerIds.length === 0 || input.contractIds.length === 0) return open
  const { data, error } = await scopedSelect(input.companyId, 'customer_legal_records', 'customer_id,contract_id,occurred_on,details')
    .eq('kind', 'withdrawal_request').is('closed_at', null)
    .in('customer_id', [...input.customerIds]).in('contract_id', [...input.contractIds])
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<{ customer_id: string; contract_id: string | null; occurred_on: string; details: Record<string, unknown> | null }>
  for (const row of rows) {
    if (!row.contract_id || !input.customerIds.includes(row.customer_id) || !input.contractIds.includes(row.contract_id)) continue
    const reference = row.details?.receiptReference
    if (typeof reference !== 'string' || !RECEIPT_REFERENCE.test(reference)) continue
    const receipt = receiptFromRecord(row.contract_id, row)
    open.set(row.contract_id, {
      reference, receivedAt: receipt.receivedAt, receivedOn: receipt.receivedOn,
      receiptEmail: receipt.receivedAt ? await receiptEmailState(input.companyId, row.customer_id, reference) : null,
    })
  }
  return open
}

/**
 * The withdrawal window of each contract on the portal page. Only the signed-in
 * customer's own customers count; a contract of another customer gets none.
 * The portal context already knows each customer's type: a private customer is
 * a consumer and a förening has no right, so only business customers are read
 * in the company for their organisation number (enskild firma or not). A
 * customer the context does not know gets no window.
 */
export async function listPortalWithdrawalWindows(input: {
  companyId: string | null
  customerIds: readonly string[]
  knownCustomers: ReadonlyArray<{ id: string; customer_type?: string | null }>
  contracts: ReadonlyArray<Pick<PortalWithdrawalContract, 'id' | 'customer_id' | 'signed_at' | 'withdrawal_deadline_at'>>
  today: string
}): Promise<Map<string, PortalWithdrawalWindow>> {
  const windows = new Map<string, PortalWithdrawalWindow>()
  const own = new Set(input.contracts.map(contract => contract.customer_id).filter(id => input.customerIds.includes(id)))
  if (!input.companyId || own.size === 0) return windows
  const customers = new Map<string, { customer_type?: string | null; org_number?: string | null }>()
  for (const customer of input.knownCustomers) {
    if (own.has(customer.id) && customer.customer_type !== 'business') customers.set(customer.id, { customer_type: customer.customer_type ?? null })
  }
  const businessIds = input.knownCustomers.filter(customer => own.has(customer.id) && customer.customer_type === 'business').map(customer => customer.id)
  if (businessIds.length) {
    const { data, error } = await scopedSelect(input.companyId, 'customers', 'id,customer_type,org_number').in('id', businessIds)
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_type?: string | null; org_number?: string | null }>) {
      if (businessIds.includes(row.id)) customers.set(row.id, row)
    }
  }
  for (const contract of input.contracts) {
    const customer = customers.get(contract.customer_id)
    if (!customer || !own.has(contract.customer_id)) continue
    const window = portalWithdrawalWindow(contract, customer, input.today)
    if (window) windows.set(contract.id, window)
  }
  return windows
}
