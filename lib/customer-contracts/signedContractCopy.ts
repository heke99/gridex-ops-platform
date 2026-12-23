import 'server-only'

import { numberText } from '@/lib/customer-contracts/numberText'
import { customerFacingSupportEmail, customerSupportContactText } from '@/lib/tenant/customerFacingSupport'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { companyEmailContext } from '@/lib/website/customerApplicationCommunication'
import { CONTRACT_TERMS_MESSAGES, ContractTermsError, signedContractTermsAttachment, termsAttachmentNote } from './frozenContractTerms'
import {
  readVerifiedSignedContractArchive,
  SignedContractArchiveError,
  signedContractFilename,
  type SignedContractArchiveErrorCode,
  type VerifiedSignedContractArchive,
} from './signedContractArchive'

// QB23 (avtalsmallar-plan avsnitt 7): a copy of the archived signed contract,
// mailed to the customer as exactly the archived bytes (contract.copy_sent,
// company sender and branding through sendCompanyEmail, which writes the
// communication log and queues the outbox; a failed send is retried by the
// outbox worker).
//
//   * staff_resend: the "Skicka kopia till kunden" button. The key is the
//     contract, its document hash and the request key rendered with the button,
//     so a double click is one mail and a later deliberate click a new one.
//   * signed_upload: once after staff upload a signed PDF. The key is the
//     contract and its document hash only, so the same signing is never mailed
//     twice.
//
// A contract with a locked legal version also carries villkor.pdf, the full text of its
// terms (lag 2005:59 2 kap. 4 §). If those texts cannot be proven the copy is refused
// with the reason, and can be sent again. A contract without a version gets the PDF only.
//
// Customer mail goes only from the company's verified domain (owner decision
// 2026-12-20). While the sender is unverified sendCompanyEmail holds the mail
// ({ ok: false, held: true, error: 'verified_sender_required' }); the copy is
// then reported and audited as waiting, never as sent.

export const SIGNED_CONTRACT_COPY_EVENT = 'contract.copy_sent'
export const SIGNED_CONTRACT_COPY_PDF_NOTE = 'Ditt signerade avtal bifogas som PDF.'

export type SignedContractCopySource = 'staff_resend' | 'signed_upload'

export type SignedContractCopyRefusal = SignedContractArchiveErrorCode | 'request_invalid' | 'recipient_missing' | 'event_disabled' | 'delivery_uncertain' | 'sender_unverified' | 'terms_unavailable' | 'send_failed'

export type SignedContractCopyResult =
  | { ok: true; status: 'queued' | 'duplicate'; recipient: string; documentSha256: string; communicationLogId: string | null }
  | { ok: false; code: SignedContractCopyRefusal; message: string }

const REFUSAL_MESSAGES: Record<Exclude<SignedContractCopyRefusal, SignedContractArchiveErrorCode | 'terms_unavailable' | 'send_failed'>, string> = {
  request_invalid: 'Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.',
  recipient_missing: 'Kunden saknar e-postadress för avtalet. Lägg till en e-postadress på kundkortet och försök igen. Ingen kopia har skickats.',
  event_disabled: 'Utskick av avtalskopior är avstängt i bolagets e-postinställningar. Ingen kopia har skickats.',
  delivery_uncertain: 'Ett tidigare utskick av samma kopia väntar på avstämning. Kontrollera kommunikationsloggen innan du försöker igen.',
  sender_unverified: 'Kopian väntar tills bolagets avsändardomän är verifierad. Den har inte skickats till kunden än.',
}

/** The verified-sender hold: a result, not an exception, and never a sent mail. */
function heldForVerifiedSender(sent: unknown): boolean {
  if (!sent || typeof sent !== 'object') return false
  const result = sent as { ok?: unknown; held?: unknown; error?: unknown }
  return result.ok === false && (result.held === true || result.error === 'verified_sender_required')
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/

function cleanEmail(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && text.length <= 254 && EMAIL.test(text) ? text : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

type CustomerRow = { id: string; company_id: string; email: string | null; full_name: string | null; first_name: string | null; last_name: string | null; customer_number: string | null }

async function readCustomer(companyId: string, customerId: string): Promise<CustomerRow | null> {
  const { data, error } = await tenantSelect(companyId, 'customers', 'id,company_id,email,full_name,first_name,last_name,customer_number')
    .eq('id', customerId).limit(1).maybeSingle()
  if (error) throw error
  const row = data as CustomerRow | null
  return row && row.company_id === companyId && row.id === customerId ? row : null
}

function idempotencyKey(archive: VerifiedSignedContractArchive, source: SignedContractCopySource, requestKey: string | null): string {
  const base = `signed_contract_copy:${archive.contract.id}:${archive.sha256}`
  return source === 'staff_resend' ? `${base}:resend:${requestKey}` : base
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '23505')
}

async function audit(input: {
  companyId: string
  actorUserId: string | null | undefined
  customerId: string | null
  contractId: string
  source: SignedContractCopySource
  action: 'customer_contract.signed_copy_sent' | 'customer_contract.signed_copy_held' | 'customer_contract.signed_copy_refused'
  metadata: Record<string, unknown>
}) {
  if (!input.actorUserId) return
  await logAdminActionAndUsage({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    customerId: input.customerId,
    entityType: 'customer_contract',
    entityId: input.contractId,
    action: input.action,
    label: input.action === 'customer_contract.signed_copy_sent' ? 'Kopia av signerat avtal skickad till kunden'
      : input.action === 'customer_contract.signed_copy_held' ? 'Kopia av signerat avtal väntar på verifierad avsändardomän'
        : 'Kopia av signerat avtal skickades inte',
    metadata: { ...input.metadata, source: input.source },
    source: 'admin_ui',
  })
}

export async function sendSignedContractCopy(input: {
  companyId: string
  contractId: string
  /** When given, the contract must belong to this customer. */
  customerId?: string | null
  source: SignedContractCopySource
  /** Required for staff_resend: rendered with the button, one per deliberate click. */
  requestKey?: string | null
  actorUserId?: string | null
}): Promise<SignedContractCopyResult> {
  const requestKey = input.requestKey?.trim().toLowerCase() || null
  if (input.source === 'staff_resend' && (!requestKey || !isUuid(requestKey))) {
    return { ok: false, code: 'request_invalid', message: REFUSAL_MESSAGES.request_invalid }
  }

  let archive: VerifiedSignedContractArchive
  try {
    archive = await readVerifiedSignedContractArchive({
      companyId: input.companyId,
      contractId: input.contractId,
      customerIds: input.customerId ? [input.customerId] : undefined,
    })
  } catch (error) {
    if (!(error instanceof SignedContractArchiveError)) throw error
    // A contract outside the company is never named in its audit trail.
    if (error.code !== 'contract_not_found') {
      await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: input.customerId ?? null, contractId: input.contractId,
        source: input.source, action: 'customer_contract.signed_copy_refused', metadata: { outcome: error.code } })
    }
    return { ok: false, code: error.code, message: error.message }
  }

  const { contract } = archive
  const customer = await readCustomer(input.companyId, contract.customer_id)
  const recipient = cleanEmail(contract.signature_snapshot?.recipient_email) ?? cleanEmail(customer?.email)
  if (!recipient) {
    await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: contract.customer_id, contractId: contract.id,
      source: input.source, action: 'customer_contract.signed_copy_refused', metadata: { outcome: 'recipient_missing', document_sha256: archive.sha256 } })
    return { ok: false, code: 'recipient_missing', message: REFUSAL_MESSAGES.recipient_missing }
  }

  const attachments: EmailAttachment[] = [{ filename: signedContractFilename(contract), content: archive.bytes.toString('base64'), contentType: 'application/pdf' }]
  if (contract.legal_bundle_version_id) {
    try {
      attachments.push(await signedContractTermsAttachment({ companyId: input.companyId, contractId: contract.id, customerIds: [contract.customer_id] }))
    } catch (error) {
      const reason = error instanceof ContractTermsError ? error.code : 'terms_unavailable'
      console.error('[signed-contract-copy] contract terms not attached', { companyId: input.companyId, contractId: contract.id, reason, error: error instanceof Error ? error.message : String(error) })
      await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: contract.customer_id, contractId: contract.id,
        source: input.source, action: 'customer_contract.signed_copy_refused', metadata: { outcome: 'terms_unavailable', reason, document_sha256: archive.sha256 } })
      const explanation = error instanceof ContractTermsError ? CONTRACT_TERMS_MESSAGES[error.code] : 'Avtalets villkorstexter kunde inte läsas just nu. Försök igen om en stund.'
      return { ok: false, code: 'terms_unavailable', message: `${explanation} Ingen kopia har skickats.` }
    }
  }

  const company = await companyEmailContext(input.companyId, contract.id)
  const contractNumber = numberText(text(contract.contract_number))
  const customerName = text(customer?.full_name) ?? [text(customer?.first_name), text(customer?.last_name)].filter(Boolean).join(' ')
  const metadata = {
    contract_id: contract.id,
    customer_number: text(contract.customer_number) ?? text(customer?.customer_number),
    document_id: archive.document.id,
    document_sha256: archive.sha256,
    source: input.source,
    ...(requestKey && input.source === 'staff_resend' ? { copy_request_key: requestKey } : {}),
  }

  let sent: Awaited<ReturnType<typeof sendCompanyEmail>>
  try {
    sent = await sendCompanyEmail({
      companyId: input.companyId,
      customerId: contract.customer_id,
      eventKey: SIGNED_CONTRACT_COPY_EVENT,
      templateKey: SIGNED_CONTRACT_COPY_EVENT,
      to: recipient,
      createdBy: input.actorUserId ?? null,
      idempotencyKey: idempotencyKey(archive, input.source, requestKey),
      legalOrCritical: true,
      metadata,
      variables: {
        customer_name: customerName || recipient,
        first_name: text(customer?.first_name),
        last_name: text(customer?.last_name),
        customer_number: metadata.customer_number,
        company_name: company.name,
        contract_name: text(contract.contract_name) ?? 'Elavtal',
        contract_number: contractNumber,
        signed_at: contract.signed_at,
        agreement_pdf_note: attachments.length > 1 ? termsAttachmentNote(SIGNED_CONTRACT_COPY_PDF_NOTE, attachments) : SIGNED_CONTRACT_COPY_PDF_NOTE,
        support_email: customerSupportContactText(customerFacingSupportEmail({
          companyContacts: [company.supportEmail, company.replyTo], recipientEmails: [recipient],
        }), company.name),
        portal_url: company.portalUrl,
      },
      attachments,
    })
  } catch (error) {
    // Two clicks at the same moment: the other request holds the log row.
    if (!isUniqueViolation(error)) throw error
    return { ok: true, status: 'duplicate', recipient, documentSha256: archive.sha256, communicationLogId: null }
  }

  const logId = sent.log?.id ?? null
  if (sent.ok) {
    const status = 'duplicate' in sent && sent.duplicate ? 'duplicate' : 'queued'
    if (status === 'queued') {
      await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: contract.customer_id, contractId: contract.id, source: input.source,
        action: 'customer_contract.signed_copy_sent', metadata: { outcome: status, document_id: archive.document.id, document_sha256: archive.sha256, communication_log_id: logId } })
    }
    return { ok: true, status, recipient, documentSha256: archive.sha256, communicationLogId: logId }
  }

  if (heldForVerifiedSender(sent)) {
    await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: contract.customer_id, contractId: contract.id, source: input.source,
      action: 'customer_contract.signed_copy_held', metadata: { outcome: 'sender_unverified', document_id: archive.document.id, document_sha256: archive.sha256, communication_log_id: logId } })
    return { ok: false, code: 'sender_unverified', message: REFUSAL_MESSAGES.sender_unverified }
  }

  const code: SignedContractCopyRefusal = 'skipped' in sent && sent.skipped ? 'event_disabled'
    : 'error' in sent && sent.error === 'email_delivery_uncertain_requires_reconciliation' ? 'delivery_uncertain' : 'send_failed'
  await audit({ companyId: input.companyId, actorUserId: input.actorUserId, customerId: contract.customer_id, contractId: contract.id, source: input.source,
    action: 'customer_contract.signed_copy_refused', metadata: { outcome: code, document_id: archive.document.id, document_sha256: archive.sha256, communication_log_id: logId } })
  const message = code === 'send_failed'
    ? `Kopian kunde inte skickas: ${'error' in sent && sent.error ? sent.error : 'okänt fel'}. Försök igen eller kontrollera bolagets e-postinställningar.`
    : REFUSAL_MESSAGES[code]
  return { ok: false, code, message }
}
