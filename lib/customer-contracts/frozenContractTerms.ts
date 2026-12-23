import 'server-only'

import { createHash } from 'node:crypto'
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import type { RenderedContractBlock, RenderedContractDocument } from '@/lib/contract-documents/render'
import { customerWithdrawalRight } from '@/lib/customer-legal/portalWithdrawal'
import { legalTextBlocks } from '@/lib/customer-legal/withdrawalInformationPdf'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { numberText } from './numberText'

/**
 * Lag 2005:59 2 kap. 4 §: after the contract is made the customer gets every term in a readable and
 * durable form. This is the one reader of a contract's terms: the exact texts of the locked legal
 * version the contract is bound to, in the contract's own company. Each text is checked against its
 * stored checksum and against what the signing recorded. A missing, incomplete or changed text is an
 * error, never a shorter document.
 */

export const CONTRACT_TERMS_FILENAME = 'villkor.pdf'
export const WITHDRAWAL_TERM_MODULES: readonly string[] = ['withdrawal', 'withdrawal_right', 'withdrawal_form']

export type ContractTermsErrorCode = 'contract_not_found' | 'terms_missing' | 'terms_incomplete' | 'terms_hash_mismatch'

export const CONTRACT_TERMS_MESSAGES: Record<ContractTermsErrorCode, string> = {
  contract_not_found: 'Avtalet hittades inte för kunden i det här bolaget. Kontakta support så att avtalet kan kontrolleras.',
  terms_missing: 'Avtalet är inte kopplat till några låsta villkorstexter. Kontakta support så att avtalet kan kopplas till rätt villkor.',
  terms_incomplete: 'En eller flera av avtalets villkorstexter saknas eller är inte ifyllda. Kontrollera avtalets villkorsversion under bolagets juridiska texter.',
  terms_hash_mismatch: 'Avtalets villkorstexter stämmer inte med den kontrollsumma som sparades när avtalet tecknades. Kontakta support så att texterna kan kontrolleras.',
}

export class ContractTermsError extends Error {
  /** The text types that are not there, when the version lacks documents. */
  constructor(readonly code: ContractTermsErrorCode, readonly missingModules: readonly string[] = []) {
    super(`contract_${code}`)
    this.name = 'ContractTermsError'
  }
}

type Row = Record<string, unknown>
export type ContractTerm = { id: string; module_key: string; title: string; rendered_body: string; version: string | null }
type TermsContract = {
  id: string
  customer_id: string
  contract_number: string | null
  contract_name: string | null
  signed_at: string | null
  withdrawal_deadline_at: string | null
  legal_bundle_version_id: string | null
  signature_snapshot: Row | null
}
export type ContractTerms = { contract: TermsContract; companyLegalName: string | null; terms: ContractTerm[] }

const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const digest = (value: unknown): string | null => text(value)?.toLowerCase() ?? null
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * The checksum formats of the producers of legal versions, chosen by the version's own schema
 * (the same rule as gridex_finalize_customer_contract_signature_v2). Never "either one that fits".
 */
function termChecksum(schema: unknown, title: string, body: string): string | null {
  if (schema === 'gridex_legal_bundle_v5') return sha256(`${title}\n${body}`)
  if (schema === 'gridex_legal_bundle_v4' || schema === undefined || schema === null) return sha256(body)
  return null
}

/** Every term of the contract, as locked for it. Works before signing (an offer) and after. */
export async function readContractTerms(input: { companyId: string; contractId: string; customerIds: readonly string[] }): Promise<ContractTerms> {
  if (input.customerIds.length === 0) throw new ContractTermsError('contract_not_found')
  const contractRead = await tenantSelect(input.companyId, 'customer_contracts',
    'id,customer_id,contract_number,contract_name,signed_at,withdrawal_deadline_at,legal_bundle_version_id,signature_snapshot')
    .eq('id', input.contractId).in('customer_id', [...input.customerIds]).maybeSingle()
  if (contractRead.error) throw contractRead.error
  const contract = contractRead.data as unknown as TermsContract | null
  if (!contract) throw new ContractTermsError('contract_not_found')
  const bundleId = contract.legal_bundle_version_id
  if (!bundleId) throw new ContractTermsError('terms_missing')
  const signature = object(contract.signature_snapshot)
  // The version the customer signed. A contract that points at another one is not explained away.
  const signedBundleId = text(signature.legal_bundle_version_id)
  if (signedBundleId && signedBundleId !== bundleId) throw new ContractTermsError('terms_hash_mismatch')

  const bundleRead = await tenantSelect(input.companyId, 'legal_bundle_versions', 'id,rendered_snapshot,tenant_legal_profile_snapshot').eq('id', bundleId).maybeSingle()
  if (bundleRead.error) throw bundleRead.error
  const bundle = bundleRead.data as unknown as { rendered_snapshot?: unknown; tenant_legal_profile_snapshot?: unknown } | null
  if (!bundle) throw new ContractTermsError('terms_missing')

  // The documents have no company column; the version above is read in the contract's company.
  const [documentsRead, acceptancesRead] = await Promise.all([
    tenantDb(input.companyId).unscoped().from('legal_bundle_version_documents')
      .select('id,module_key,title,rendered_body,unresolved_variables,sort_order,content_sha256,template_version,legacy_legal_text_version_id')
      .eq('legal_bundle_version_id', bundleId),
    tenantSelect(input.companyId, 'customer_legal_acceptances', 'legal_bundle_version_document_id,legal_document_sha256')
      .eq('contract_id', contract.id).eq('customer_id', contract.customer_id),
  ])
  if (documentsRead.error) throw documentsRead.error
  if (acceptancesRead.error) throw acceptancesRead.error
  const rows = ([...(documentsRead.data ?? [])] as Row[]).sort((left, right) =>
    Number(left.sort_order ?? 0) - Number(right.sort_order ?? 0) || String(left.module_key).localeCompare(String(right.module_key)))
  const snapshot = object(bundle.rendered_snapshot)
  const required = Array.isArray(snapshot.required_modules) ? snapshot.required_modules.map(String) : []
  const missing = required.filter((module) => !rows.some((row) => row.module_key === module))
  if (rows.length === 0) throw new ContractTermsError('terms_missing', [...missing, ...WITHDRAWAL_TERM_MODULES])
  if (missing.length > 0) throw new ContractTermsError('terms_incomplete', missing)
  const terms = rows.map((row): ContractTerm => {
    const title = typeof row.title === 'string' ? row.title : ''
    const body = typeof row.rendered_body === 'string' ? row.rendered_body : ''
    if (!title.trim() || !body.trim() || (Array.isArray(row.unresolved_variables) && row.unresolved_variables.length > 0)) throw new ContractTermsError('terms_incomplete')
    const checksum = termChecksum(snapshot.schema, title, body)
    if (!checksum || checksum !== digest(row.content_sha256)) throw new ContractTermsError('terms_hash_mismatch')
    return { id: String(row.id), module_key: String(row.module_key).trim().toLowerCase(), title, rendered_body: body, version: text(row.template_version) }
  })

  // What the signing recorded: every text named there must be here, unchanged.
  const recorded = [
    ...(Array.isArray(signature.legal_versions) ? signature.legal_versions : []).map(object)
      .map((item) => ({ id: text(item.legal_bundle_version_document_id) ?? text(item.id), sha: digest(item.document_sha256) ?? digest(item.body_sha256) })),
    ...((acceptancesRead.data ?? []) as unknown as Row[])
      .map((item) => ({ id: text(item.legal_bundle_version_document_id), sha: digest(item.legal_document_sha256) })),
  ]
  for (const item of recorded) {
    // Older receipts name only the text type, without the exact document.
    if (!item.id || !item.sha) continue
    const row = rows.find((candidate) => candidate.id === item.id || candidate.legacy_legal_text_version_id === item.id)
    if (!row || digest(row.content_sha256) !== item.sha) throw new ContractTermsError('terms_hash_mismatch')
  }
  return { contract, companyLegalName: text(object(bundle.tenant_legal_profile_snapshot).legal_name), terms }
}

const inline = (value: string) => [{ text: value, bold: false }]
const paragraph = (...lines: string[]): RenderedContractBlock => ({ type: 'paragraph', lines: lines.map(inline) })

/** Signed by link or on the website: the withdrawal form goes in the mail about the right of withdrawal. */
const withdrawalFormSentSeparately = (contract: TermsContract) =>
  /^gridex_(online|website)_contract_signature_/.test(text(object(contract.signature_snapshot).schema) ?? '')

/** The optional fullmakt was shown but not given: only the newer signing records that. */
const powerOfAttorneyNotGiven = (contract: TermsContract) => {
  const signature = object(contract.signature_snapshot)
  return signature.schema === 'gridex_online_contract_signature_v2' && !text(object(signature.power_of_attorney_snapshot).power_of_attorney_id)
}

export type SignedContractTermsPdf = { filename: string; bytes: Buffer }

/**
 * villkor.pdf for a signed contract: the full text of every document. The same contract always gives
 * the same file. A company without the right of withdrawal gets no withdrawal texts (owner decision
 * 2026-12-19), and the form is not repeated when it goes in its own mail.
 */
export async function renderSignedContractTerms(input: {
  companyId: string
  contractId: string
  customerIds: readonly string[]
  /** Shown instead of the contract number when the reader is not proven to be the customer. */
  contractNumber?: string | null
}): Promise<SignedContractTermsPdf> {
  const { contract, companyLegalName, terms } = await readContractTerms(input)
  if (!contract.signed_at) throw new ContractTermsError('contract_not_found')
  const [customerRead, companyRead] = await Promise.all([
    tenantSelect(input.companyId, 'customers', 'customer_type,org_number').eq('id', contract.customer_id).maybeSingle(),
    companyLegalName ? null : tenantDb(input.companyId).unscoped().from('companies').select('name').eq('id', input.companyId).maybeSingle(),
  ])
  if (customerRead.error) throw customerRead.error
  if (companyRead?.error) throw companyRead.error
  const customer = customerRead.data as unknown as { customer_type: string | null; org_number: string | null } | null
  const companyName = companyLegalName ?? text((companyRead?.data as { name?: unknown } | null)?.name)
  if (!customer || !companyName) throw new ContractTermsError('contract_not_found')

  const noWithdrawalRight = customer.customer_type === 'business' && !contract.withdrawal_deadline_at
    && !customerWithdrawalRight(customer as Parameters<typeof customerWithdrawalRight>[0])
  const formSeparate = !noWithdrawalRight && withdrawalFormSentSeparately(contract) && terms.some((term) => term.module_key === 'withdrawal_form')
  const included = terms.filter((term) => noWithdrawalRight
    ? !WITHDRAWAL_TERM_MODULES.includes(term.module_key)
    : !(formSeparate && term.module_key === 'withdrawal_form'))
  if (included.length === 0) throw new ContractTermsError('terms_missing')

  const contractNumber = numberText(input.contractNumber ?? contract.contract_number)
  const blocks: RenderedContractBlock[] = [
    paragraph(`Avtal: ${text(contract.contract_name) ?? 'Elavtal'}`, `Avtalsnummer: ${contractNumber}`, `Tecknat: ${stockholmDateForInstant(contract.signed_at)}`),
    paragraph('Här är den fullständiga texten i de villkor och den information som hör till avtalet, i den version som gällde när avtalet tecknades. Spara filen.'),
    ...included.flatMap((term) => {
      const [heading, ...body] = legalTextBlocks(term.title, term.rendered_body.replace(/\r\n?/g, '\n'))
      const notes = [
        ...(term.version ? [`Version: ${term.version}`] : []),
        ...(term.module_key === 'power_of_attorney' && powerOfAttorneyNotGiven(contract) ? ['Du lämnade inte den här fullmakten när du tecknade avtalet.'] : []),
      ]
      return [heading, ...(notes.length ? [paragraph(...notes)] : []), ...body]
    }),
    ...(formSeparate ? [paragraph('Ångerblanketten finns i filen angerratt-och-angerblankett.pdf i mejlet med information om din ångerrätt.')] : []),
  ]
  const document = { title: 'Avtalsvillkor', companyName, contractNumber, customerName: '', blocks, checkboxes: [] } as unknown as RenderedContractDocument
  return { filename: CONTRACT_TERMS_FILENAME, bytes: await renderContractDocumentPdf(document, { checkboxes: {} }) }
}

export async function signedContractTermsAttachment(input: Parameters<typeof renderSignedContractTerms>[0]): Promise<EmailAttachment> {
  const { filename, bytes } = await renderSignedContractTerms(input)
  return { filename, content: bytes.toString('base64'), contentType: 'application/pdf' }
}

/** The note of a mail that carries villkor.pdf: what the earlier text says, the terms and exactly the attached files. */
export function termsAttachmentNote(note: string, attachments: ReadonlyArray<Pick<EmailAttachment, 'filename'>>): string {
  const names = attachments.map((file) => file.filename)
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} och ${names.at(-1)}` : names.join('')
  return `${note} Villkoren i sin helhet finns i ${CONTRACT_TERMS_FILENAME}. Bifogade filer: ${list}.`
}

/** Which of the customer's signed contracts have locked terms to download. */
export async function listContractsWithTerms(companyId: string, customerIds: readonly string[], contractIds: readonly string[]): Promise<Set<string>> {
  if (customerIds.length === 0 || contractIds.length === 0) return new Set()
  const { data, error } = await tenantSelect(companyId, 'customer_contracts', 'id,signed_at,legal_bundle_version_id')
    .in('id', [...contractIds]).in('customer_id', [...customerIds])
  if (error) throw error
  return new Set((data as unknown as Array<{ id: string; signed_at: string | null; legal_bundle_version_id: string | null }> ?? [])
    .filter((row) => row.signed_at && row.legal_bundle_version_id).map((row) => row.id))
}
