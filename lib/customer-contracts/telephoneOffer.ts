import 'server-only'

import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import type { RenderedContractBlock, RenderedContractDocument } from '@/lib/contract-documents/render'
import { legalTextBlocks } from '@/lib/customer-legal/withdrawalInformationPdf'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { AGREEMENT_SUMMARY_HEADING, FIXED_PRICE_INFORMATION_HEADING, type AgreementSummaryItem } from './agreementSummary'
import { loadAgreementSummary } from './agreementSummaryData'
import { SalesChannelError, telephoneSalesNotice, type SigningSalesChannel } from './salesChannel'

/**
 * Lag 2005:59 2 kap. 3 a §: after a call the company confirms the offer in a document or another
 * readable and durable form. The invitation mail carries the whole offer as PDFs: the summary with
 * the price, the contract the customer is asked to sign, every term and the withdrawal information
 * with its form. The texts are the ones the signing page shows for this contract.
 */

type LegalDocument = { module_key: string; title: string; rendered_body: string }
const WITHDRAWAL_MODULES = ['withdrawal_right', 'withdrawal_form']

const inline = (text: string, bold = false) => [{ text, bold }]
const heading = (text: string): RenderedContractBlock => ({ type: 'heading', level: 1, content: inline(text) })
const paragraph = (lines: string[]): RenderedContractBlock => ({ type: 'paragraph', lines: lines.map((line) => inline(line)) })
const item = (entry: AgreementSummaryItem): RenderedContractBlock =>
  ({ type: 'paragraph', lines: [inline(entry.label, true), ...entry.lines.map((line) => inline(line))] })

/** The terms of the contract, as published for it. Throws when one of them is not complete. */
async function loadContractTerms(companyId: string, customerId: string, contractId: string): Promise<LegalDocument[]> {
  const contract = await tenantSelect(companyId, 'customer_contracts', 'legal_bundle_version_id')
    .eq('id', contractId).eq('customer_id', customerId).maybeSingle()
  if (contract.error) throw contract.error
  const bundleId = (contract.data as { legal_bundle_version_id?: string | null } | null)?.legal_bundle_version_id
  if (!bundleId) throw new Error('telephone_offer_terms_missing')
  const bundle = await tenantSelect(companyId, 'legal_bundle_versions', 'id').eq('id', bundleId).maybeSingle()
  if (bundle.error) throw bundle.error
  if (!bundle.data) throw new Error('telephone_offer_terms_missing')
  // The documents have no company column; the version above is read in the contract's company.
  const { data, error } = await tenantDb(companyId).unscoped().from('legal_bundle_version_documents')
    .select('module_key,title,rendered_body,unresolved_variables,sort_order')
    .eq('legal_bundle_version_id', bundleId).order('sort_order', { ascending: true }).order('module_key', { ascending: true })
  if (error) throw error
  const rows = (data ?? []) as Array<LegalDocument & { unresolved_variables: unknown[] | null }>
  if (rows.some((row) => (row.unresolved_variables ?? []).length > 0 || !row.rendered_body?.trim())) throw new Error('telephone_offer_terms_incomplete')
  if (WITHDRAWAL_MODULES.some((module) => !rows.some((row) => row.module_key === module))) throw new SalesChannelError('withdrawal_information_incomplete')
  return rows
}

function document(title: string, input: TelephoneOfferInput, blocks: RenderedContractBlock[]): RenderedContractDocument {
  return { title, companyName: input.companyName, contractNumber: input.contractNumber, customerName: input.customerName, blocks, checkboxes: [] } as unknown as RenderedContractDocument
}

const attachment = (filename: string, pdf: Buffer): EmailAttachment => ({ filename, content: pdf.toString('base64'), contentType: 'application/pdf' })

export type TelephoneOfferInput = {
  companyId: string
  customerId: string
  contractId: string
  companyName: string
  customerName: string
  contractName: string
  contractNumber: string
  /** The company's contract template frozen on the link; null when the company has none. */
  contractDocument: RenderedContractDocument | null
  salesChannel: SigningSalesChannel | null | undefined
}

/** The attachments of the invitation mail; null when 3 a § does not apply. Any failure is a staff text and no offer is sent. */
export async function telephoneOfferAttachments(input: TelephoneOfferInput): Promise<EmailAttachment[] | null> {
  const notice = input.salesChannel ? telephoneSalesNotice(input.salesChannel) : null
  if (!notice) return null
  try {
    const [loaded, terms] = await Promise.all([
      loadAgreementSummary({ companyId: input.companyId, contractId: input.contractId, customerIds: [input.customerId] }),
      loadContractTerms(input.companyId, input.customerId, input.contractId),
    ])
    if (!loaded) throw new Error('telephone_offer_summary_missing')
    const { summary } = loaded
    const offer = document('Anbud om elavtal', input, [
      heading(notice.heading), paragraph(notice.lines),
      heading('Anbudet gäller'),
      paragraph([`Avtal: ${input.contractName}`, `Avtalsnummer: ${input.contractNumber}`, `Kund: ${input.customerName}`]),
      heading(AGREEMENT_SUMMARY_HEADING), ...summary.items.map(item),
      ...summary.rights.map((line) => paragraph([line])),
      ...(summary.fixedPriceInformation ? [heading(FIXED_PRICE_INFORMATION_HEADING), ...summary.fixedPriceInformation.map((line) => paragraph([line]))] : []),
      ...terms.filter((term) => !WITHDRAWAL_MODULES.includes(term.module_key)).flatMap((term) => legalTextBlocks(term.title, term.rendered_body)),
    ])
    const withdrawal = document('Ångerrätt och ångerblankett', input,
      WITHDRAWAL_MODULES.flatMap((module) => terms.filter((term) => term.module_key === module)).flatMap((term) => legalTextBlocks(term.title, term.rendered_body)))
    return [
      attachment('anbud-elavtal.pdf', await renderContractDocumentPdf(offer, { checkboxes: {} })),
      // Unsigned, nothing ticked. The personal number is masked: a mail is not an identified channel.
      ...(input.contractDocument
        ? [attachment('avtal-att-signera.pdf', await renderContractDocumentPdf(input.contractDocument, { checkboxes: {} }, { maskIdentities: true }))]
        : []),
      attachment('angerratt-och-angerblankett.pdf', await renderContractDocumentPdf(withdrawal, { checkboxes: {} })),
    ]
  } catch (error) {
    if (error instanceof SalesChannelError) throw error
    console.error('[contracts] telephone offer attachments failed', {
      companyId: input.companyId, contractId: input.contractId, error: error instanceof Error ? error.message : String(error),
    })
    throw new SalesChannelError('offer_document_failed')
  }
}
