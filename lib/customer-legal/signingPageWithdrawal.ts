// Ångerfunktionen utan inloggning (lag 2005:59 2 kap. 10 a §). Bolag, kund och
// avtal kommer bara från en använd signeringslänk eller en ångerlänk; sidan
// skickar aldrig med dem. Alla fel på länken ger samma svar.
import 'server-only'
import { portalCustomerName, PortalWithdrawalPeriodPassedError } from '@/lib/customer-legal/portalWithdrawal'
import {
  assessWithdrawalRight,
  readOpenWithdrawal,
  readWithdrawalContract,
  readWithdrawalCustomer,
  readWithdrawalInformationProof,
  receiptFromStored,
  submitWithdrawal,
  type WithdrawalAssessment,
  type WithdrawalCustomer,
  type WithdrawalReceipt,
} from '@/lib/customer-legal/withdrawalRequests'
import { withdrawalTokenHash } from '@/lib/customer-legal/withdrawalLinks'
import { scopedSelect } from '@/lib/customer-legal/db'
import type { PortalWithdrawalContract } from '@/lib/customer-legal/portalWithdrawal'
import { maskEmailAddress } from '@/lib/email/verifiedSenderHold'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

type Subject = {
  tokenHash: string
  companyId: string
  contract: PortalWithdrawalContract
  customer: WithdrawalCustomer
  customerName: string | null
  recipientEmail: string | null
  source: 'signing_link' | 'withdrawal_link'
}

async function subjectOf(token: string): Promise<Subject | null> {
  const tokenHash = withdrawalTokenHash(token)
  if (!tokenHash) return null
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'gridex_resolve_withdrawal_link_v1', { p_token_hash: tokenHash })
  if (error) throw new Error(error.message ?? 'withdrawal_link_unreadable')
  const link = data as { companyId?: string; customerId?: string; contractId?: string; source?: string; recipientName?: string | null; recipientEmail?: string | null } | null
  if (!link?.companyId || !link.customerId || !link.contractId) return null
  const [contract, customer] = await Promise.all([
    readWithdrawalContract(link.companyId, link.contractId), readWithdrawalCustomer(link.companyId, link.customerId),
  ])
  if (!contract || !customer || contract.customer_id !== link.customerId) return null
  const text = (value: string | null | undefined) => value?.trim() || null
  return {
    tokenHash, companyId: link.companyId, contract, customer, source: link.source === 'signing_link' ? 'signing_link' : 'withdrawal_link',
    // The details given with the contract come first: a link never shows other stored details of the customer.
    customerName: text(link.recipientName) ?? portalCustomerName(customer),
    recipientEmail: text(link.recipientEmail) ?? text(customer.email),
  }
}

export type SigningPageWithdrawalView = {
  companyName: string
  customerName: string | null
  contractName: string
  /** Only for the signing link, whose page already shows the number. */
  contractNumber: string | null
  signedOn: string | null
  maskedEmail: string | null
  assessment: WithdrawalAssessment
  receipt: WithdrawalReceipt | null
  /** A withdrawal that staff registered is already in progress. */
  staffRegistered: boolean
}

/** The page's facts, or null for a link that is not a valid one. */
export async function loadSigningPageWithdrawalView(token: string, now: Date = new Date()): Promise<SigningPageWithdrawalView | null> {
  const subject = await subjectOf(token)
  if (!subject) return null
  const { companyId, contract, customer } = subject
  const company = await supabaseService.from('companies').select('name').eq('id', companyId).maybeSingle()
  if (company.error) throw company.error
  let receipt: WithdrawalReceipt | null = null
  let staffRegistered = false
  try {
    const open = await readOpenWithdrawal(companyId, contract)
    if (open) {
      receipt = receiptFromStored(contract.id, open)
      receipt.receiptEmail = await receiptEmailState(companyId, contract.customer_id, receipt.reference)
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'portal_withdrawal_already_registered') throw error
    staffRegistered = true
  }
  const today = stockholmDateForInstant(now)
  let assessment = assessWithdrawalRight(contract, customer, today, false)
  if (assessment.kind === 'review' && assessment.lastDay) {
    // An unreadable proof keeps the function open; the submission decides.
    const proven = await readWithdrawalInformationProof(companyId, [contract.id]).then((set) => set.has(contract.id), () => false)
    assessment = assessWithdrawalRight(contract, customer, today, proven)
  }
  return {
    companyName: String((company.data as { name?: string } | null)?.name ?? ''),
    customerName: subject.customerName,
    contractName: contract.contract_name?.trim() || 'Elavtal',
    contractNumber: subject.source === 'signing_link' ? contract.contract_number ?? null : null,
    signedOn: contract.signed_at ? stockholmDateForInstant(contract.signed_at) : null,
    maskedEmail: subject.recipientEmail ? maskEmailAddress(subject.recipientEmail) : null,
    assessment, receipt, staffRegistered,
  }
}

async function receiptEmailState(companyId: string, customerId: string, reference: string): Promise<WithdrawalReceipt['receiptEmail']> {
  const { data, error } = await scopedSelect(companyId, 'communication_logs', 'status')
    .eq('idempotency_key', `portal-withdrawal-receipt:${reference}`).in('customer_id', [customerId]).limit(1)
  const status = error ? null : ((data ?? []) as unknown as Array<{ status?: string }>)[0]?.status
  if (!status) return null
  if (status === 'blocked') return 'held'
  return status === 'failed' || status === 'cancelled' || status === 'bounced' ? 'failed' : 'queued'
}

export type SigningPageWithdrawalOutcome = 'mottagen' | 'forsent' | 'finns' | 'saknas' | 'ogiltig' | 'fel'

/** The explicit confirmation from the page; the token alone names the contract. */
export async function submitSigningPageWithdrawal(token: string, now?: Date): Promise<SigningPageWithdrawalOutcome> {
  try {
    const subject = await subjectOf(token)
    if (!subject) return 'ogiltig'
    await submitWithdrawal({
      companyId: subject.companyId, contract: subject.contract, customer: subject.customer, customerName: subject.customerName,
      recipientEmail: subject.recipientEmail, channel: 'signing_page', actorUserId: null, tokenHash: subject.tokenHash, now,
    })
    return 'mottagen'
  } catch (error) {
    if (error instanceof PortalWithdrawalPeriodPassedError) return 'forsent'
    const message = error instanceof Error ? error.message : ''
    if (message === 'portal_withdrawal_already_registered') return 'finns'
    if (message === 'portal_withdrawal_no_withdrawal_right') return 'saknas'
    console.error('[signing-page-withdrawal] not registered', message || error)
    return 'fel'
  }
}
