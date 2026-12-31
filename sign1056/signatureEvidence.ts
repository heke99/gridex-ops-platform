import 'server-only'
import { getCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { requireSignatureContact } from './signatureContact'
import { originMatches, serverPolicy } from './signingOrigin'

type Log = {id:string; company_id:string; customer_id:string; contract_id:string|null;
  subject:string; recipient_email:string; metadata:Record<string,unknown>|null; template_version:string; template_key:string}
type Mail = {id:string; company_id:string; customer_id?:string|null; communication_log_id?:string|null;
  to_email:string; subject:string; html_body:string; text_body:string|null; attachments?:unknown[]|null}
type Request = {id:string; token_hash:string; metadata:unknown}
function requireValue(value: unknown): asserts value {
  if (!value) throw new Error('signature_origin_unconfirmed')
}
function object(value:unknown): Record<string, unknown> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}

// Additional hold only. The existing tenant, request, first mail and lock
// checks remain mandatory. Never derive authority from the snapshot itself.
export async function requireSignatureEvidence(mail:Mail, log:Log, request:Request) {
  const purpose = 'contract.signature_requested'
  const snapshot = object(log.metadata?.template_snapshot)
  const proof = object(snapshot.signing_origin)
  const command = object(request.metadata)
  requireValue(mail.customer_id && mail.company_id === log.company_id && mail.customer_id === log.customer_id &&
    mail.id === command.signature_command_outbox_id && mail.communication_log_id === log.id &&
    command.signature_command_log_id === log.id && log.contract_id && log.metadata?.contract_id === log.contract_id &&
    log.metadata.signature_request_id === request.id && mail.to_email === log.recipient_email &&
    log.template_key === purpose && mail.subject === log.subject && mail.text_body && !mail.attachments?.length)
  const key = { companyId: mail.company_id, customerId: mail.customer_id, contractId: log.contract_id }
  const contact = await requireSignatureContact({...key,recipientEmail:mail.to_email})
  requireValue(mail.to_email === contact)
  const current = await getCompanyEmailTemplate(key.companyId,purpose)
  requireValue(current && current.company_id === key.companyId && current.is_active === true &&
    log.template_version?.trim() && log.template_version === (current.updated_at || current.created_at) &&
    snapshot.template_id === current.id && snapshot.template_key === current.template_key &&
    snapshot.language === current.language && snapshot.updated_at === current.updated_at &&
    snapshot.subject === current.subject && snapshot.body_html === current.body_html &&
    (snapshot.body_text ?? null) === (current.body_text ?? null))
  const policy = serverPolicy(key.companyId,{ ...current, template_id:current.id }, log.template_version)
  requireValue(typeof proof.origin === 'string' && typeof proof.revision === 'string' && typeof proof.digest === 'string')
  requireValue(originMatches(key,policy,{origin:proof.origin,revision:proof.revision,digest:proof.digest},
    {subject:mail.subject,html:mail.html_body,text:mail.text_body},request.token_hash))
}
