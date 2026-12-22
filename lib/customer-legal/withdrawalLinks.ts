// Länken till ångerfunktionen (lag 2005:59 2 kap. 10 a §): 256 slumpade bitar,
// av vilka bara sha256 sparas. Länken gäller under hela ångerrätten och ger
// aldrig mer än ångersidan för just det avtalet.
import { createHash, randomBytes } from 'node:crypto'
import { getBaseAppUrl } from '@/lib/auth/urls'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { renderWithdrawalInformationAttachment } from './withdrawalInformationPdf'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** sha256 of a well-formed link token (signing or withdrawal link), otherwise null. */
export function withdrawalTokenHash(token: string): string | null {
  const normalized = token.trim().toLowerCase()
  return /^[0-9a-f]{64}$/.test(normalized) ? createHash('sha256').update(normalized, 'utf8').digest('hex') : null
}

export function withdrawalPagePath(token: string): string {
  return `/sign/anger/${encodeURIComponent(token)}`
}

export async function issueWithdrawalLink(input: {
  companyId: string
  customerId: string
  contractId: string
  /** The name and address given when the contract was made; shown (address masked) on the page. */
  recipientName: string | null
  recipientEmail: string | null
}): Promise<string> {
  const token = randomBytes(32).toString('hex')
  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'gridex_issue_contract_withdrawal_link_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId,
    p_token_hash: withdrawalTokenHash(token), p_recipient_name: input.recipientName, p_recipient_email: input.recipientEmail,
  })
  if (error || typeof data !== 'string') throw new Error(error?.message ?? 'withdrawal_link_not_issued')
  return `${getBaseAppUrl('signing')}${withdrawalPagePath(token)}`
}

/**
 * What the e-mail with the withdrawal information carries besides its text: the
 * customer's link to the function, and the information with the form as a PDF.
 */
export async function withdrawalInformationMail(input: {
  companyId: string
  customerId: string
  contractId: string
  company: { legalName: string; postalAddress: string | null; supportEmail: string | null }
  customerName: string
  recipientEmail: string
  contractName: string
  contractNumber: string
  signedAt: string
  lastDay: string
}): Promise<{ withdrawalUrl: string; attachments: EmailAttachment[] }> {
  const withdrawalUrl = await issueWithdrawalLink({
    companyId: input.companyId, customerId: input.customerId, contractId: input.contractId,
    recipientName: input.customerName, recipientEmail: input.recipientEmail,
  })
  const attachment = await renderWithdrawalInformationAttachment({
    company: { legalName: input.company.legalName, postalAddress: input.company.postalAddress, email: input.company.supportEmail },
    customerName: input.customerName, contractName: input.contractName, contractNumber: input.contractNumber,
    signedOn: stockholmDateForInstant(input.signedAt), lastDay: input.lastDay, withdrawalUrl,
  })
  return { withdrawalUrl, attachments: [attachment] }
}
