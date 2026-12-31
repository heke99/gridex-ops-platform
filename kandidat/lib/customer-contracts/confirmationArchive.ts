import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'
import { instantMicros } from '@/lib/time/instantMicros'
import { readConfirmationPoaPdf } from '@/lib/customers/poaDocuments'
import { poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { confirmationFilename } from './agreementPdf'
import { CUSTOMER_CONTRACT_DOCUMENT_BUCKET, downloadAndVerifyCustomerContractDocument, signedContractPath, type CustomerContractDocumentRow } from './documents'

type Row = Record<string, unknown>
type Scope = {
  companyId: string; customerId: string; contractId: string; requestId: string; outboxId: string
  logId: string; recipient: string; documentSha256: string; signatureSha256: string
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('confirmation_archive_unverified')
}
function text(value: unknown): string {
  check(typeof value === 'string' && value !== '' && value === value.trim())
  return value
}
function digest(value: unknown): string {
  check(/^[a-f0-9]{64}$/.test(text(value)))
  return value as string
}
function row(value: unknown): Row {
  check(value && typeof value === 'object' && !Array.isArray(value))
  return value as Row
}
function timestamp(value: unknown) {
    const ts = text(value)
    check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(ts))
    const result = instantMicros(ts)
    check(result !== null)
    return result
}
function sameTime(when: unknown, original: unknown) {
  check(timestamp(when) === timestamp(original))
}
function file(item: unknown, filename: string, hash: string): Buffer {
  const attachment = row(item)
  check(attachment.filename === filename && !/[/\\\u0000-\u001f\u007f]/.test(filename) &&
    attachment.contentType === 'application/pdf' &&
    Object.keys(attachment).every(key => ['filename','contentType','content'].includes(key)))
  const content = text(attachment.content)
  check(content.length <= 13981016)
  const bytes = Buffer.from(content, 'base64')
  check(bytes.length <= 10485760 && bytes.toString('base64') === content &&
    createHash('sha256').update(bytes).digest('hex') === hash && inspectPdfStructure(bytes).ok)
  return bytes
}

// Server-only observation after the locked owner preview. Its inputs must come
// from that verified server context, never a form. No grant, repair or delivery.
export async function inspectOnlineConfirmationArchive(scope: Scope) {
  try {
    const {companyId, customerId, contractId, requestId, outboxId, recipient} = scope
    for (const id of [companyId,customerId,contractId,requestId,outboxId]) check(/^[a-zA-Z0-9_-]+$/.test(text(id)))
    const documentSha256 = digest(scope.documentSha256), signatureSha256 = digest(scope.signatureSha256)
    async function read(table: string, where: Record<string,string>) {
      const match = { company_id:companyId, ...where }
      let lookup = tenantSelect(companyId, table)
      for (const [k,v] of Object.entries(match)) lookup = lookup.eq(k,v)
      const found = await lookup.maybeSingle()
      check(!found.error)
      const data = row(found.data)
      check(Object.entries(match).every(([k,v]) => data[k] === v))
      return data
    }
    const contract = await read('customer_contracts', {id:contractId, customer_id:customerId, energy_direction:'consumption',
      signature_snapshot_sha256:signatureSha256, document_sha256:documentSha256})
    check(['signed','active'].includes(text(contract.status)) && text(contract.signed_version) === contract.contract_version)
    const signed = row(contract.signature_snapshot)
    check(signed.schema === 'gridex_online_contract_signature_v2' && signed.company_id === companyId &&
      signed.contract_id === contractId && signed.customer_id === customerId && signed.signature_request_id === requestId &&
      signed.recipient_email === text(recipient) && signed.contract_number === contract.contract_number &&
      signed.offer_reference === text(contract.offer_reference) && signed.pricing_snapshot_sha256 === digest(contract.snapshot_hash) &&
      signed.tenant_communication_snapshot_sha256 === digest(contract.tenant_communication_snapshot_sha256))
    sameTime(signed.accepted_at, contract.signed_at)
    const ids = ['contract_publication_version_id','price_plan_version_id','legal_bundle_version_id',
      'contract_product_version_id','contract_price_snapshot_id']
    for (const k of ids) check(text(contract[k]) === signed[k])
    const outbox = await read('tenant_email_outbox', {id:outboxId, customer_id:customerId, status:'queued', communication_log_id:text(scope.logId), email_type:'contract.confirmation_sent',
      to_email:recipient, provider_idempotency_key:`tenant-email:${companyId}:${outboxId}`})
    check(outbox.attempts === 0 && outbox.dead_letter_at === null)
    const log = await read('communication_logs',{id:scope.logId,customer_id:customerId,contract_id:contractId,
      event_key:'contract.confirmation_sent',template_key:'contract.confirmation_sent',recipient_email:recipient,status:'queued'})
    const message = row(log.metadata)
    check(message.company_email_revision === outboxId && message.source === 'canonical_online_signature' &&
      message.signature_request_id === requestId && message.contract_id === contractId &&
      message.signature_snapshot_sha256 === signatureSha256 && message.document_sha256 === documentSha256 &&
      message.pricing_snapshot_sha256 === contract.snapshot_hash && log.sent_at === null && log.delivered_at === null &&
      log.failed_at === null && log.bounced_at === null && log.complained_at === null && log.provider_message_id === null)
    const link = {customer_id:customerId, customer_contract_id:contractId}
    const doc = await read('customer_contract_documents', {customer_contract_id:contractId,
      document_type:'signed_contract_pdf', document_sha256:documentSha256,
      storage_bucket:CUSTOMER_CONTRACT_DOCUMENT_BUCKET, mime_type:'application/pdf',
      storage_path:signedContractPath({companyId, customerContractId:contractId, documentSha256})})
    text(doc.id)
    check(timestamp(doc.verified_at) >= timestamp(doc.archived_at) && timestamp(doc.archived_at) >= timestamp(contract.signed_at))
    sameTime(doc.generated_at, contract.signed_at)
    const gen = row(doc.generation_snapshot), number = text(contract.contract_number ?? contractId)
    check(gen.schema === 'gridex_signed_contract_document_v1' && gen.signature_request_id === requestId &&
      gen.contract_id === contractId && gen.contract_number === number && gen.signature_snapshot_sha256 === signatureSha256)
    sameTime(gen.signed_at,contract.signed_at)
    for (const k of ['contract_publication_version_id','price_plan_version_id','legal_bundle_version_id',
      'offer_reference','pricing_snapshot_sha256','tenant_communication_snapshot_sha256']) check(gen[k] === signed[k])
    check(Array.isArray(signed.legal_versions) && signed.legal_versions.length > 0)
    const legal = signed.legal_versions.map(value => text(row(value).id ?? row(value).legal_bundle_version_document_id))
    check(new Set(legal).size === legal.length && isDeepStrictEqual(gen.legal_document_ids,legal))

    const mandate = row(signed.power_of_attorney_snapshot)
    const attachments = outbox.attachments, hasPoa = Object.keys(mandate).length !== 0
    check(Array.isArray(attachments) && attachments.length === (hasPoa ? 2 : 1))
    const agreement = file(attachments[0],confirmationFilename(number),documentSha256)
    const original = await downloadAndVerifyCustomerContractDocument(doc as CustomerContractDocumentRow)
    check(original.equals(agreement))
    if (hasPoa) {
      const id = text(mandate.power_of_attorney_id)
      check(mandate.schema === 'ops_online_poa_v1' && mandate.company_id === companyId && mandate.customer_id === customerId &&
        mandate.customer_contract_id === contractId && mandate.signature_request_id === requestId &&
        mandate.legal_bundle_version_id === signed.legal_bundle_version_id && legal.includes(text(mandate.legal_bundle_version_document_id)))
      sameTime(mandate.accepted_at,contract.signed_at)
      const poa = await read('powers_of_attorney', {...link, id, status:'signed', source:'ops_online_signature'})
      check(poa.revoked_at === null && isDeepStrictEqual(poa.fullmakt_snapshot,mandate) && !poaMailEvidenceIssues(poa).length)
      sameTime(poa.accepted_at,contract.signed_at)
      const meta = row(poa.metadata), archive = row(meta.document_archive), path = text(poa.document_path)
      const sha = digest(archive.sha256)
      check(sha !== documentSha256 && !archive.original_upload && !meta.pending_pdf_archive)
      const filename = `fullmakt-${text(poa.reference)}.pdf`
      const proof = await read('customer_authorization_documents', {...link, id:text(poa.document_id), status:'active',
        power_of_attorney_id:id, file_name:filename, reference:text(poa.reference), upload_idempotency_key:'online-poa:'+id,
        document_type:'power_of_attorney', storage_bucket:'customer-documents', file_path:path,
        mime_type:'application/pdf', file_checksum:sha})
      for (const evidence of [row(poa.evidence_payload),row(proof.metadata)]) {
        check(evidence.signature_request_id === requestId && evidence.signature_snapshot_sha256 === signatureSha256)
      }
      check(row(proof.metadata).source === 'ops_online_signature' && row(proof.metadata).evidence_sha256 === archive.evidence_sha256)
      const copy = file(attachments[1],filename,sha)
      check(proof.file_size_bytes === copy.length)
      check(copy.length + agreement.length <= 10485760)
      const saved = await readConfirmationPoaPdf({companyId,customerId,powerOfAttorneyId:id},path,sha)
      check(saved.equals(copy))
    }
    return {status:'observed', count:attachments.length, sendAuthorized:false} as const
  } catch {
    return {status:'held', count:0, sendAuthorized:false} as const
  }
}
