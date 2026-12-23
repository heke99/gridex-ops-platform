// Lag 2005:59 2 kap. 3 a §: after a sales call the invitation carries the whole offer as PDFs.
// The real builder and PDF renderer over a two-company in-memory Data API. Synthetic data only.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRead, Row } from './helpers/twoTenantTableFake'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, log: [] as FakeRead[], summaryCalls: [] as Row[], summary: 'ok' as 'ok' | 'missing' | 'failed' }))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return { supabaseService: { from: twoTenantFrom(() => io.tables, io.log) } }
})
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => {
  const fixture = (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock()
  return { loadAgreementSummary: async (input: Row) => {
    io.summaryCalls.push(input)
    if (io.summary === 'failed') throw new Error('snapshot missing')
    return io.summary === 'missing' ? null : fixture.loadAgreementSummary()
  } }
})

import { SalesChannelError } from '@/lib/customer-contracts/salesChannel'
import { telephoneOfferAttachments, type TelephoneOfferInput } from '@/lib/customer-contracts/telephoneOffer'
import { renderSignedContractTerms } from '@/lib/customer-contracts/frozenContractTerms'
import { recordedVersions, termSha } from './helpers/contractTermsFixture'
import { embeddedPdfText } from './helpers/pdfText'

const input: TelephoneOfferInput = {
  companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', companyName: 'Bolag A AB', customerName: 'Anna Exempel',
  contractName: 'Rörligt elavtal', contractNumber: 'AV-1', contractDocument: null,
  salesChannel: { sales_channel: 'telephone_company_initiative', customer_kind: 'consumer', call_at: '2026-12-01T09:00:00Z' },
}
const term = (bundle: string, module_key: string, title: string, rendered_body: string, sort_order: number) =>
  ({ id: `${bundle}-${module_key}`, legal_bundle_version_id: bundle, module_key, title, rendered_body, unresolved_variables: [], sort_order, content_sha256: termSha(title, rendered_body) })

beforeEach(() => {
  io.log.length = 0; io.summaryCalls = []; io.summary = 'ok'
  io.tables = {
    customer_contracts: [{ id: 'contract-a', company_id: 'company-a', customer_id: 'customer-a', legal_bundle_version_id: 'bundle-a' },
      { id: 'contract-b', company_id: 'company-a', customer_id: 'customer-a', legal_bundle_version_id: 'bundle-b' }],
    legal_bundle_versions: [{ id: 'bundle-a', company_id: 'company-a', rendered_snapshot: { schema: 'gridex_legal_bundle_v5' } },
      { id: 'bundle-b', company_id: 'company-b', rendered_snapshot: { schema: 'gridex_legal_bundle_v5' } }],
    legal_bundle_version_documents: [
      term('bundle-a', 'terms', 'Allmänna villkor', 'Villkorstext A', 1), term('bundle-a', 'withdrawal_right', 'Information om ångerrätt', 'Du kan ångra avtalet inom fjorton dagar.', 2),
      term('bundle-a', 'withdrawal_form', 'Ångerblankett', 'Fyll i formuläret.', 3), term('bundle-b', 'terms', 'Allmänna villkor', 'Villkorstext B', 1),
      term('bundle-b', 'withdrawal_right', 'x', 'y', 2), term('bundle-b', 'withdrawal_form', 'x', 'y', 3)],
  }
})
const text = (content: string) => embeddedPdfText(Buffer.from(content, 'base64')).join(' ').replace(/\s+/g, ' ')

describe('the offer as attachments', () => {
  it('has the notice, the summary, the terms, the withdrawal information and the form', async () => {
    const files = await telephoneOfferAttachments(input)
    expect(files?.map((file) => [file.filename, file.contentType])).toEqual([
      ['anbud-elavtal.pdf', 'application/pdf'], ['angerratt-och-angerblankett.pdf', 'application/pdf']])
    const offer = text(files![0].content)
    for (const part of ['ogiltigt', 'AV-1', 'Anna Exempel', 'Sammanfattning av avtalet', 'Månadsavgift', 'Allmänna villkor', 'Villkorstext A']) expect(offer).toContain(part)
    const withdrawal = text(files![1].content)
    for (const part of ['Information om ångerrätt', 'inom fjorton dagar', 'Ångerblankett', 'Fyll i formuläret.']) expect(withdrawal).toContain(part)
    expect(io.summaryCalls).toEqual([{ companyId: 'company-a', contractId: 'contract-a', customerIds: ['customer-a'] }])
  })

  it('nothing is built for another channel or a company customer', async () => {
    expect(await telephoneOfferAttachments({ ...input, salesChannel: { sales_channel: 'off_premises', customer_kind: 'consumer', call_at: null } })).toBeNull()
    expect(await telephoneOfferAttachments({ ...input, salesChannel: { ...input.salesChannel!, customer_kind: 'business' } })).toBeNull()
    expect(await telephoneOfferAttachments({ ...input, salesChannel: undefined })).toBeNull()
    expect(io.log).toEqual([])
  })

  it.each([
    ['no summary', () => { io.summary = 'missing' }, 'offer_document_failed'],
    ['an unreadable price', () => { io.summary = 'failed' }, 'offer_document_failed'],
    ['a term with an unresolved value', () => { io.tables.legal_bundle_version_documents[0].unresolved_variables = ['x'] }, 'offer_document_failed'],
    ['an empty term', () => { io.tables.legal_bundle_version_documents[0].rendered_body = ' ' }, 'offer_document_failed'],
    ['a text that does not match its checksum', () => { io.tables.legal_bundle_version_documents[0].rendered_body = 'Ändrad text' }, 'offer_document_failed'],
    ['no terms on the contract', () => { io.tables.customer_contracts[0].legal_bundle_version_id = null }, 'offer_document_failed'],
    ['no withdrawal form', () => { io.tables.legal_bundle_version_documents[2].module_key = 'other' }, 'withdrawal_information_incomplete'],
  ])('refuses with a staff text: %s', async (_name, change, key) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    change()
    const refused = await telephoneOfferAttachments(input).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(SalesChannelError)
    expect(refused).toMatchObject({ key })
    log.mockRestore()
  })

  it('after the signing the customer gets the same terms as in the offer, from the same reader', async () => {
    const [offer] = (await telephoneOfferAttachments(input))!
    Object.assign(io.tables.customer_contracts[0], { contract_number: 'AV-1', contract_name: 'Rörligt elavtal', signed_at: '2026-12-02T09:00:00Z', withdrawal_deadline_at: '2026-12-16T22:59:59Z',
      signature_snapshot: { schema: 'gridex_online_contract_signature_v2', legal_bundle_version_id: 'bundle-a', legal_versions: recordedVersions(io.tables.legal_bundle_version_documents.slice(0, 3)) } })
    io.tables.customers = [{ id: 'customer-a', company_id: 'company-a', customer_type: 'private', org_number: null }]
    io.tables.companies = [{ id: 'company-a', name: 'Bolag A AB' }]
    const signed = text((await renderSignedContractTerms({ companyId: 'company-a', contractId: 'contract-a', customerIds: ['customer-a'] })).bytes.toString('base64'))
    for (const part of ['Allmänna villkor', 'Villkorstext A']) { expect(text(offer.content)).toContain(part); expect(signed).toContain(part) }
    expect(signed).toContain('inom fjorton dagar')
    expect(signed).toContain('angerratt-och-angerblankett.pdf')
    io.tables.legal_bundle_version_documents[0].rendered_body = 'Ändrad efter samtalet'
    await expect(renderSignedContractTerms({ companyId: 'company-a', contractId: 'contract-a', customerIds: ['customer-a'] })).rejects.toThrow('contract_terms_hash_mismatch')
  })

  it('never uses another company\'s terms', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(telephoneOfferAttachments({ ...input, contractId: 'contract-b' })).rejects.toMatchObject({ key: 'offer_document_failed' })
    expect(io.log.some((read) => read.table === 'legal_bundle_version_documents')).toBe(false)
    log.mockRestore()
  })
})
