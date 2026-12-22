// A website or partner contract that must be signed by the customer on the ordinary signing link,
// because nothing shows that the customer saw the pre-contract information and pressed the binding
// button (lib/customer-contracts/preContractInformation.ts).
//
// The link is sent without a staff member (20261222990000) and uses the company's published
// contract template when there is one. Sending is idempotent per contract.
import { SalesChannelError } from '@/lib/customer-contracts/salesChannel'

/** The customer has 14 days to sign, the longest a signing link is valid. */
const SIGNING_LINK_HOURS = 14 * 24

export type ContractSignatureLinkResult =
  | { status: 'sent' | 'held'; expires_at: string }
  /** Staff must complete something first; the text says what, in Swedish. */
  | { status: 'blocked'; message: string }

export async function sendContractSignatureLink(input: {
  companyId: string
  customerId: string
  contractId: string
  apiClientId: string
  recipientEmail: string
  channel: 'website' | 'partner_api'
}): Promise<ContractSignatureLinkResult> {
  // Loaded when a link is sent: most application and partner requests never send one.
  const { ContractTemplateSendBlockedError, SIGNATURE_SENDER_HELD_MESSAGE, sendOnlineContractSignatureRequest } =
    await import('@/lib/customer-contracts/onlineSigning')
  try {
    const sent = await sendOnlineContractSignatureRequest({ ...input, expiresInHours: SIGNING_LINK_HOURS })
    return { status: sent.held ? 'held' : 'sent', expires_at: sent.request.expires_at }
  } catch (error) {
    if (error instanceof ContractTemplateSendBlockedError) return { status: 'blocked', message: error.message }
    // The contract's terms lack the withdrawal information the customer must get before signing.
    if (error instanceof SalesChannelError) return { status: 'blocked', message: error.message }
    if (error instanceof Error && error.message === SIGNATURE_SENDER_HELD_MESSAGE) return { status: 'blocked', message: error.message }
    throw error
  }
}
