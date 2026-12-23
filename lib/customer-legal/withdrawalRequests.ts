// Ångern från kunden, från kundportalen och från ångersidan utan inloggning
// (lag 2005:59 2 kap. 10 a § och 12 §; samlad åtgärdsplan F1a).
//
// Ångerrätten är 14 dagar från tecknandet. En senare ånger nekas automatiskt
// bara när databasen kan visa att kunden fick FULLSTÄNDIG ångerinformation
// (gridex_withdrawal_information_proof_v1), eller när ett år har gått efter den
// ordinarie fristen. Annars registreras den, kvitteras och prövas av personal.
// Registreringen avgörs av databasen (20261231873000); prövningen här väljer
// text och undviker ett anrop som ändå nekas.
import { randomUUID } from 'node:crypto'
import { scopedSelect } from '@/lib/customer-legal/db'
import {
  customerWithdrawalRight,
  portalCustomerName,
  PortalWithdrawalPeriodPassedError,
  portalWithdrawalPeriodPassed,
  portalWithdrawalWindow,
  readEarlyStartChoice,
  type PortalWithdrawalContract,
  type PortalWithdrawalReceipt,
} from '@/lib/customer-legal/portalWithdrawal'
import { CUSTOMER_LEGAL_BASIS } from '@/lib/customer-legal/records'
import { queueWithdrawalReceiptEmail, type WithdrawalChannel, type WithdrawalReceiptEmailState } from '@/lib/customer-legal/withdrawalReceiptEmail'
import { queueWithdrawalLateNotice } from '@/lib/email/withdrawalLateNotice'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (name, args) => (supabaseService.rpc as unknown as Rpc)(name, args)

const CONTRACT_COLUMNS = 'id,customer_id,company_id,status,contract_name,contract_number,site_id,customer_site_id,signed_at,withdrawal_deadline_at,'
  + 'actual_start_at,actual_start_date,is_distance_agreement,agreement_channel,metadata'
const CUSTOMER_COLUMNS = 'customer_type,org_number,full_name,first_name,last_name,company_name,email,customer_number'
const REFERENCE = /^ANGER-[0-9A-F]{8}$/

export type WithdrawalCustomer = {
  customer_type?: string | null
  org_number?: string | null
  full_name?: string | null
  first_name?: string | null
  last_name?: string | null
  company_name?: string | null
  email?: string | null
  customer_number?: string | null
}

type RightContract = Pick<PortalWithdrawalContract, 'signed_at' | 'withdrawal_deadline_at'> & { status?: string | null }

/**
 * in_time: within the 14 days. review: after them, or with an unknown signing
 * day, and nothing shows that the right has ended: staff decide. ended: the
 * right is shown to have ended after endedOn. none: the customer has no right.
 */
export type WithdrawalAssessment =
  | { kind: 'in_time'; lastDay: string }
  | { kind: 'review'; lastDay: string | null }
  | { kind: 'ended'; lastDay: string; endedOn: string; reason: 'informed' | 'one_year' }
  | { kind: 'none' }

/** One year after the ordinary last day (12 §); 29 February becomes 28 February, as in Postgres. */
export function withdrawalOuterDay(lastDay: string): string {
  const [year, rest] = [Number(lastDay.slice(0, 4)) + 1, lastDay.slice(4)]
  return rest === '-02-29' ? `${year}-02-28` : `${year}${rest}`
}

export function assessWithdrawalRight(
  contract: RightContract,
  customer: Pick<WithdrawalCustomer, 'customer_type' | 'org_number'> | null,
  today: string,
  informationProven: boolean,
): WithdrawalAssessment {
  if (contract.status === 'cancelled') return { kind: 'none' }
  const window = portalWithdrawalWindow(contract, customer, today)
  if (window) return { kind: 'in_time', lastDay: window.lastDay }
  const lastDay = portalWithdrawalPeriodPassed(contract, customer, today)
  if (!lastDay) {
    // The holder has the right but no day is registered (an imported contract).
    const holder = customerWithdrawalRight(customer, new Date(`${today}T12:00:00Z`))
    return holder && (contract.status === 'signed' || contract.status === 'active') ? { kind: 'review', lastDay: null } : { kind: 'none' }
  }
  if (informationProven) return { kind: 'ended', lastDay, endedOn: lastDay, reason: 'informed' }
  const outer = withdrawalOuterDay(lastDay)
  if (today > outer) return { kind: 'ended', lastDay, endedOn: outer, reason: 'one_year' }
  return { kind: 'review', lastDay }
}

/** The contracts whose complete withdrawal information before signing can be shown. */
export async function readWithdrawalInformationProof(companyId: string, contractIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (contractIds.length === 0) return new Set()
  const { data, error } = await rpc('gridex_withdrawal_information_proof_v1', { p_company_id: companyId, p_contract_ids: [...contractIds] })
  if (error) throw new Error(error.message ?? 'withdrawal_information_proof_failed')
  const proven = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  return new Set(contractIds.filter((id) => typeof proven[id] === 'string'))
}

export async function readWithdrawalContract(companyId: string, contractId: string): Promise<PortalWithdrawalContract | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_contracts', CONTRACT_COLUMNS).eq('id', contractId).maybeSingle()
  if (error) throw error
  return data as unknown as PortalWithdrawalContract | null
}

export async function readWithdrawalCustomer(companyId: string, customerId: string): Promise<WithdrawalCustomer | null> {
  const { data, error } = await scopedSelect(companyId, 'customers', CUSTOMER_COLUMNS).eq('id', customerId).maybeSingle()
  if (error) throw error
  return data as unknown as WithdrawalCustomer | null
}

export type WithdrawalReceipt = Omit<PortalWithdrawalReceipt, 'receiptEmail'> & { receiptEmail: WithdrawalReceiptEmailState | null }

export type StoredWithdrawal = { occurred_on: string; details: Record<string, unknown> | null }

export function receiptFromStored(contractId: string, row: StoredWithdrawal): WithdrawalReceipt {
  const details = row.details ?? {}
  const text = (key: string) => typeof details[key] === 'string' ? details[key] as string : null
  return {
    reference: String(details.receiptReference), contractId, receivedAt: text('receivedAt'),
    receivedOn: text('receivedOn') ?? String(row.occurred_on).slice(0, 10), lastWithdrawalDay: text('lastWithdrawalDay'),
    withinDeadline: typeof details.withinDeadline === 'boolean' ? details.withinDeadline : null, receiptEmail: null,
  }
}

/** The contract's open withdrawal. One registered by staff has no receipt: a withdrawal is already in progress. */
export async function readOpenWithdrawal(companyId: string, contract: Pick<PortalWithdrawalContract, 'id' | 'customer_id'>): Promise<StoredWithdrawal | null> {
  const { data, error } = await scopedSelect(companyId, 'customer_legal_records', 'occurred_on,details')
    .eq('kind', 'withdrawal_request').eq('contract_id', contract.id).eq('customer_id', contract.customer_id).is('closed_at', null).limit(1)
  if (error) throw error
  const open = ((data ?? []) as unknown as StoredWithdrawal[])[0]
  if (!open) return null
  if (typeof open.details?.receiptReference !== 'string' || !REFERENCE.test(open.details.receiptReference)) {
    throw new Error('portal_withdrawal_already_registered')
  }
  return open
}

export type WithdrawalSubmission = {
  companyId: string
  contract: PortalWithdrawalContract
  customer: WithdrawalCustomer | null
  /** The name and address shown to the customer in the confirmation step. */
  customerName: string | null
  recipientEmail: string | null
  now?: Date
} & ({ channel: 'portal'; actorUserId: string } | { channel: 'signing_page'; actorUserId: null; tokenHash: string }
  /** now is the day the customer gave or sent the message (10 §), not the day staff registered it. */
  | { channel: 'staff'; actorUserId: string; receivedChannel: StaffWithdrawalChannel; note: string | null })

export type StaffWithdrawalChannel = 'phone' | 'letter' | 'email' | 'other'

/** Staff entered a day after the right is shown to have ended. Nothing is registered and no e-mail is sent. */
export class StaffWithdrawalPeriodPassedError extends Error {
  constructor(readonly endedOn: string, readonly reason: 'informed' | 'one_year') {
    super('staff_withdrawal_period_passed')
    this.name = 'StaffWithdrawalPeriodPassedError'
  }
}

/**
 * Registers the withdrawal once and sends its receipt. A second press answers
 * with the first receipt. Throws PortalWithdrawalPeriodPassedError only when the
 * right is shown to have ended.
 */
export async function submitWithdrawal(input: WithdrawalSubmission): Promise<WithdrawalReceipt> {
  const { companyId, contract, customer } = input
  const receiptMail = (receipt: WithdrawalReceipt, caseId: string | null) => queueWithdrawalReceiptEmail({
    companyId, contract, customerName: input.customerName, to: input.recipientEmail, receipt, caseId, actorUserId: input.actorUserId, channel: input.channel,
  })
  const answer = async (stored: StoredWithdrawal) => {
    const receipt = receiptFromStored(contract.id, stored)
    receipt.receiptEmail = await receiptMail(receipt, typeof stored.details?.customerCaseId === 'string' ? stored.details.customerCaseId : null)
    return receipt
  }
  const existing = await readOpenWithdrawal(companyId, contract)
  if (existing) return answer(existing)

  const now = input.now ?? new Date()
  const receivedOn = stockholmDateForInstant(now)
  let assessment = assessWithdrawalRight(contract, customer, receivedOn, false)
  if (assessment.kind === 'review' && assessment.lastDay) {
    assessment = assessWithdrawalRight(contract, customer, receivedOn, (await readWithdrawalInformationProof(companyId, [contract.id])).has(contract.id))
  }
  if (assessment.kind === 'none') throw new Error('portal_withdrawal_no_withdrawal_right')
  if (assessment.kind === 'ended') {
    if (input.channel === 'staff') throw new StaffWithdrawalPeriodPassedError(assessment.endedOn, assessment.reason)
    const notice = await queueWithdrawalLateNotice({
      companyId, contract, customer: { ...customer, email: input.recipientEmail }, customerName: input.customerName,
      lastWithdrawalDay: assessment.endedOn, attemptDay: receivedOn, actorUserId: input.actorUserId, channel: input.channel,
    })
    throw new PortalWithdrawalPeriodPassedError(assessment.endedOn, receivedOn, notice)
  }

  const reference = `ANGER-${randomUUID().slice(0, 8).toUpperCase()}`
  const attempt = typeof contract.metadata?.signature_request_id === 'string' ? contract.metadata.signature_request_id : null
  const earlyStart = await readEarlyStartChoice({ companyId, contractId: contract.id, signatureRequestId: attempt, signedAt: contract.signed_at })
  const details = {
    receiptReference: reference, channel: input.channel, receivedOn,
    // Staff know the day, not the time of day.
    ...(input.channel === 'staff' ? {} : { receivedAt: now.toISOString() }),
    ...(assessment.lastDay ? { lastWithdrawalDay: assessment.lastDay, deadlineBasis: contract.signed_at ? 'signing_time' : 'stored_deadline' } : {}),
    earlyStartRequested: earlyStart?.requested === true,
    actualSupplyStarted: Boolean(contract.actual_start_at || contract.actual_start_date),
  }
  const common = { p_received_at: now.toISOString(), p_details: details, p_legal_basis: CUSTOMER_LEGAL_BASIS.withdrawal_request }
  const { data, error } = input.channel === 'portal'
    ? await rpc('gridex_register_portal_withdrawal_v2', {
        p_company_id: companyId, p_customer_id: contract.customer_id, p_contract_id: contract.id, p_actor_user_id: input.actorUserId, ...common,
      })
    : input.channel === 'staff'
    ? await rpc('gridex_register_staff_withdrawal_v1', {
        p_company_id: companyId, p_customer_id: contract.customer_id, p_contract_id: contract.id, p_actor_user_id: input.actorUserId,
        p_received_channel: input.receivedChannel, p_note: input.note, ...common,
      })
    : await rpc('gridex_register_signing_page_withdrawal_v1', { p_token_hash: input.tokenHash, ...common })
  if (error) {
    // Two presses at the same moment: the unique index stops the second insert.
    if (!/duplicate key/.test(error.message ?? '')) throw new Error(error.message ?? 'portal_withdrawal_failed')
    const raced = await readOpenWithdrawal(companyId, contract)
    if (raced) return answer(raced)
    throw new Error('portal_withdrawal_already_registered')
  }
  const result = data as { existing?: boolean; occurredOn?: string; details?: Record<string, unknown> } | null
  if (result?.existing === true) {
    if (typeof result.details?.receiptReference !== 'string') throw new Error('portal_withdrawal_already_registered')
  } else if (result?.existing !== false || result.details?.receiptReference !== reference) {
    throw new Error('portal_withdrawal_receipt_unverified')
  }
  return answer({ occurred_on: String(result.occurredOn), details: result.details ?? null })
}

async function portalSubject(input: { companyId: string | null; customerIds: readonly string[]; contractId: string; actorUserId: string }) {
  if (!input.companyId) throw new Error('portal_withdrawal_company_required')
  if (!input.actorUserId) throw new Error('portal_withdrawal_actor_required')
  const contract = await readWithdrawalContract(input.companyId, input.contractId)
  if (!contract || !input.customerIds.includes(contract.customer_id)) throw new Error('portal_withdrawal_contract_not_found')
  const customer = await readWithdrawalCustomer(input.companyId, contract.customer_id)
  return { companyId: input.companyId, contract, customer }
}

/** The signed-in owner's withdrawal in the customer portal. */
export async function submitPortalWithdrawalRequest(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  actorUserId: string
  now?: Date
}): Promise<WithdrawalReceipt> {
  const subject = await portalSubject(input)
  return submitWithdrawal({
    ...subject, customerName: portalCustomerName(subject.customer), recipientEmail: subject.customer?.email ?? null,
    channel: 'portal', actorUserId: input.actorUserId, now: input.now,
  })
}

/** Sends the receipt again; it never registers a withdrawal. */
export async function resendPortalWithdrawalRequestReceipt(input: {
  companyId: string | null
  customerIds: readonly string[]
  contractId: string
  actorUserId: string
}): Promise<WithdrawalReceipt> {
  const { companyId, contract, customer } = await portalSubject(input)
  const open = await readOpenWithdrawal(companyId, contract)
  if (!open) throw new Error('portal_withdrawal_not_registered')
  const receipt = receiptFromStored(contract.id, open)
  const channel: WithdrawalChannel = open.details?.channel === 'signing_page' ? 'signing_page' : 'portal'
  receipt.receiptEmail = await queueWithdrawalReceiptEmail({
    companyId, contract, customerName: portalCustomerName(customer), to: customer?.email ?? null, receipt,
    caseId: typeof open.details?.customerCaseId === 'string' ? open.details.customerCaseId : null, actorUserId: input.actorUserId, channel,
  })
  return receipt
}

/** What the portal offers per contract: the ordinary right, or a late withdrawal that staff assess. */
export type PortalWithdrawalOffer = { lastDay: string | null; review: boolean }

export async function listPortalWithdrawalOffers(input: {
  companyId: string | null
  customerIds: readonly string[]
  knownCustomers: ReadonlyArray<{ id: string; customer_type?: string | null }>
  contracts: ReadonlyArray<RightContract & { id: string; customer_id: string }>
  today: string
}): Promise<Map<string, PortalWithdrawalOffer>> {
  const offers = new Map<string, PortalWithdrawalOffer>()
  const { companyId } = input
  const own = input.contracts.filter((contract) => input.customerIds.includes(contract.customer_id))
  if (!companyId || own.length === 0) return offers
  const customers = new Map<string, Pick<WithdrawalCustomer, 'customer_type' | 'org_number'>>()
  const businessIds: string[] = []
  for (const customer of input.knownCustomers) {
    if (!own.some((contract) => contract.customer_id === customer.id)) continue
    if (customer.customer_type === 'business') businessIds.push(customer.id)
    else customers.set(customer.id, { customer_type: customer.customer_type ?? null })
  }
  if (businessIds.length) {
    const { data, error } = await scopedSelect(companyId, 'customers', 'id,customer_type,org_number').in('id', businessIds)
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_type?: string | null; org_number?: string | null }>) {
      if (businessIds.includes(row.id)) customers.set(row.id, row)
    }
  }
  const late: Array<{ id: string; lastDay: string }> = []
  for (const contract of own) {
    const assessment = assessWithdrawalRight(contract, customers.get(contract.customer_id) ?? null, input.today, false)
    if (assessment.kind === 'in_time') offers.set(contract.id, { lastDay: assessment.lastDay, review: false })
    else if (assessment.kind === 'review' && assessment.lastDay) late.push({ id: contract.id, lastDay: assessment.lastDay })
    else if (assessment.kind === 'review') offers.set(contract.id, { lastDay: null, review: true })
  }
  if (late.length) {
    // An unreadable proof shows the function: the submission decides.
    const proven = await readWithdrawalInformationProof(companyId, late.map((contract) => contract.id)).catch(() => new Set<string>())
    for (const { id, lastDay } of late) if (!proven.has(id)) offers.set(id, { lastDay, review: true })
  }
  return offers
}
