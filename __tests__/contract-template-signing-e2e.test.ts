// masterplan-free: plan 20261219 avtalsmallar step C, end to end in TypeScript.
// Kvartspris and Fastpris, private and business: send (the company's template frozen on the
// queue command v3) → the customer ticks the boxes → finalize v3 → the signed PDF is rendered
// once from the frozen document with the actual ticks, archived as signed_contract_pdf, bound
// by compare-and-set and attached once to contract.package_sent next to the separate fullmakt.
// The archived PDF is read back with pdftotext. The database functions are ports here; their
// SQL runs in contract-document-signing-sql.test.ts. Synthetic companies and people only.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  facts: null as unknown,
  templates: {} as Record<string, unknown>,
  archived: [] as Array<{ pdfBuffer: Buffer; generationSnapshot: Row; documentSha256: string; companyId: string }>,
  mails: [] as Row[],
  finalizeCalls: [] as Row[],
  agreementPdfCalls: 0,
  consents: [] as Row[],
  earlyStarts: [] as Row[],
  packageHeld: false,
}))

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let patch: Row | null = null
  let single = false
  const rows = () => (h.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q,
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] !== undefined && row[key] !== null && String(row[key]) === String(value)); return q },
    is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return q },
    not: (key: string, op: string, value: unknown) => { filters.push((row) => op === 'is' && value === null ? row[key] !== null && row[key] !== undefined : true); return q },
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
    lte: (key: string, value: string) => { filters.push((row) => String(row[key] ?? '') <= value); return q },
    update: (value: Row) => { patch = value; return q },
    maybeSingle: () => { single = true; return q },
    single: () => { single = true; return q },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => {
      const hit = rows()
      if (patch) hit.forEach((row) => Object.assign(row, patch))
      const data = single ? (hit[0] ? { ...hit[0] } : null) : hit.map((row) => ({ ...row }))
      return Promise.resolve({ data, error: null }).then(resolve, reject)
    },
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/withdrawalLinks', () => ({ withdrawalInformationMail: async () => ({
  withdrawalUrl: 'https://sign.example.test/sign/anger/link', attachments: [{ filename: 'angerratt-och-angerblankett.pdf', content: 'JVBERg==', contentType: 'application/pdf' }] }),
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/customer-contracts/documentFacts', async (original) => ({
  ...(await original<typeof import('@/lib/customer-contracts/documentFacts')>()),
  loadContractDocumentFacts: async (input: { companyId: string; contractId: string }) => {
    const facts = h.facts as { companyId: string; contractId: string }
    return facts.companyId === input.companyId && facts.contractId === input.contractId ? facts : null
  },
}))
vi.mock('@/lib/contract-documents/db', () => ({
  getPublishedContractDocumentTemplate: async (companyId: string, productKey: string, kind: string) => h.templates[`${companyId}:${productKey}:${kind}`] ?? null,
}))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({ name: 'Testkraft', legalName: 'Testkraft Norr AB', supportEmail: 'kundservice@testkraft.example', snapshotSha256: 'c'.repeat(64) }),
}))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: async () => ({ from: 'Testkraft <avtal@testkraft.example>', senderEmail: 'avtal@testkraft.example', mode: 'verified_domain', domainVerifiedAt: '2026-12-01T00:00:00Z' }),
}))
vi.mock('@/lib/email/emailTemplates', async (original) => ({
  ...(await original<typeof import('@/lib/email/emailTemplates')>()),
  getCompanyEmailTemplate: async () => ({
    id: 'mail-template-1', template_key: 'contract.signature_requested', name: 'Signering', subject: 'Signera ditt avtal',
    body_html: '<p><a href="{{portal_url}}">Signera</a></p>', body_text: null, language: 'sv', updated_at: '2026-12-01T00:00:00Z',
  }),
}))
vi.mock('@/lib/email/emailOutbox', () => ({ sendContractSignatureEmailNow: async () => ({ status: 'sent' }) }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({
  sendCompanyEmail: async (input: Row) => {
    h.mails.push(input)
    // The verified-sender owner's held result: not thrown, not sent.
    if (h.packageHeld && input.eventKey === 'contract.package_sent') return { ok: false, held: true, error: 'verified_sender_required' }
    return { ok: true, log: { id: `log-${h.mails.length}` } }
  },
}))
vi.mock('@/lib/customer-contracts/documents', () => ({
  CUSTOMER_CONTRACT_DOCUMENT_BUCKET: 'customer-contract-documents',
  archiveSignedCustomerContractPdf: async (input: { companyId: string; customerContractId: string; pdfBuffer: Buffer; documentSha256: string; generationSnapshot: Row }) => {
    h.archived.push({ pdfBuffer: input.pdfBuffer, generationSnapshot: input.generationSnapshot, documentSha256: input.documentSha256, companyId: input.companyId })
    h.tables.customer_contract_documents.push({
      company_id: input.companyId, customer_contract_id: input.customerContractId, document_type: 'signed_contract_pdf', document_sha256: input.documentSha256,
      storage_bucket: 'customer-contract-documents', mime_type: 'application/pdf', archived_at: '2027-02-03T13:06:00Z', verified_at: '2027-02-03T13:06:00Z',
      pdf: input.pdfBuffer,
    })
  },
  downloadAndVerifyCustomerContractDocument: async (row: Row) => row.pdf as Buffer,
}))
vi.mock('@/lib/customer-contracts/agreementPdf', async (original) => ({
  ...(await original<typeof import('@/lib/customer-contracts/agreementPdf')>()),
  renderAgreementPdfAttachment: async () => { h.agreementPdfCalls += 1; throw new Error('the old agreement confirmation must not be rendered') },
}))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', async (original) => ({
  ...(await original<typeof import('@/lib/customer-legal/dynamicPriceConsent')>()),
  ensureDynamicPriceConsentForSigning: async (input: Row) => { h.consents.push(input); return input.accepted ? 'recorded' : 'not_required' },
  readQuarterHourPriceConsentEvidence: async () => null,
}))
vi.mock('@/lib/customer-legal/portalWithdrawal', async (original) => ({
  ...(await original<typeof import('@/lib/customer-legal/portalWithdrawal')>()),
  readEarlyStartChoice: async () => (h.earlyStarts[0] ? { requested: h.earlyStarts[0].p_requested === true } : null),
}))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async () => ({ pdf: Buffer.from('%PDF-1.7 synthetic fullmakt'), path: 'poa/fullmakt-1.pdf' }) }))
vi.mock('@/lib/email/poaMailEvidence', () => ({ poaMailEvidenceIssues: () => [], poaMailEvidenceFingerprint: () => 'e'.repeat(64) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table), rpc: async (name: string, args: Row) => rpc(name, args) } }))

import { createHash } from 'node:crypto'
import type { RenderedContractDocument } from '@/lib/contract-documents/render'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { loadOnlineSignatureContractDocument } from '@/lib/customer-contracts/contractTemplateSigning'
import { finalizeOnlineContractSignature, hashOnlineSignatureToken, loadOnlineSignatureReceipt, sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'
import { loadSigningPageContractDocument } from '@/lib/customer-contracts/signingPageContractDocument'
import { legalVersion } from './helpers/contractTermsFixture'
import { starterSource } from './helpers/contractDocumentFixtures'
import { FACTS_COMPANY_A as A, FACTS_COMPANY_B as B, syntheticFacts } from './helpers/contractTemplateFacts'

const CONTRACT = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000d1'
const REQUEST = '00000000-0000-4000-8000-0000000000b1'
const SIGNED_AT = '2027-02-03T13:05:00.000Z'
/** Rendering and embedding the fonts of a ten-page PDF takes seconds on a loaded runner. */
const PDF_TIMEOUT = 60_000

function sha(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function receiptRow(signed: boolean): Row {
  const facts = h.facts as ReturnType<typeof syntheticFacts>
  const request = h.tables.customer_contract_signature_requests[0] ?? {}
  return {
    request_id: REQUEST, company_id: A, customer_id: CUSTOMER, contract_id: CONTRACT, contract_number: 'AVT-2027-0001',
    contract_name: facts.contract.product.key, contract_type: facts.contract.contractType, status: signed ? 'signed' : 'pending_signature',
    signed_at: signed ? SIGNED_AT : null, used_at: signed ? SIGNED_AT : null, expires_at: '2035-01-01T00:00:00Z', channel: 'internal',
    customer_name: facts.customer.name, customer_email: 'kund@exempel.example', customer_number: 'K-1', company_name: 'Testkraft',
    offer_reference: 'offer-1', starts_at: '2027-03-01', ends_at: null, price_area: null, pricing_snapshot: { contract_type: facts.contract.contractType },
    pricing_snapshot_sha256: 'a'.repeat(64), legal_versions: [{ id: 'legal-poa', module_key: 'power_of_attorney', title: 'Fullmakt', version: '1' }],
    legal_bundle_version_id: 'bundle-1', contract_publication_version_id: 'publication-1', price_plan_version_id: 'price-1',
    signature_snapshot_sha256: signed ? String((h.tables.customer_contracts[0] as Row).signature_snapshot_sha256) : null,
    withdrawal_deadline_at: null, already_signed: false, token_hash: request.token_hash,
  }
}

function rpc(name: string, args: Row): { data: unknown; error: { message: string } | null } {
  const request = h.tables.customer_contract_signature_requests[0]
  switch (name) {
    case 'gridex_queue_customer_contract_signature_command_v3': {
      const mail = args.p_mail as Row | null
      if (!mail) return { data: null, error: null }
      const token = String(mail.signing_url).split('/').pop()!
      // A contract without a published template is queued without a document (null columns).
      const document = (args.p_contract_document ?? null) as RenderedContractDocument | null
      h.tables.customer_contract_signature_requests.push({
        id: REQUEST, company_id: A, customer_contract_id: CONTRACT, token_hash: hashOnlineSignatureToken(token), token,
        contract_document: document, contract_document_sha256: document?.documentSha256 ?? null,
        contract_template_version_id: document?.templateVersionId ?? null, contract_template_body_sha256: document?.bodySha256 ?? null, used_at: null,
      })
      return { data: {
        request: { ok: true, request_id: REQUEST, company_id: A, customer_id: CUSTOMER, contract_id: CONTRACT, contract_number: 'AVT-2027-0001',
          contract_name: 'Avtal', status: 'pending_signature', recipient_email: args.p_recipient_email, expires_at: '2035-01-01T00:00:00Z', channel: 'internal',
          offer_reference: 'offer-1', contract_publication_version_id: 'publication-1', price_plan_version_id: 'price-1', legal_bundle_version_id: 'bundle-1',
          contract_price_snapshot_id: 'snapshot-1' },
        communication_log_id: 'log-invite', replayed: false, delivery_status: 'queued', sender_mode: 'verified_domain',
        contract_document_sha256: document?.documentSha256 ?? null, contract_template_version_id: document?.templateVersionId ?? null,
      }, error: null }
    }
    case 'gridex_get_customer_contract_signature_receipt_v1':
      return { data: request && request.token_hash === args.p_token_hash ? receiptRow(Boolean(request.used_at)) : null, error: null }
    case 'gridex_signature_request_contract_document_v1':
      // Mirrors 20261231770000: null for a request without a document.
      return { data: request && request.token_hash === args.p_token_hash && request.contract_document ? {
        request_id: REQUEST, company_id: A, contract_id: CONTRACT, document: request.contract_document,
        document_sha256: request.contract_document_sha256, template_version_id: request.contract_template_version_id,
        template_body_sha256: request.contract_template_body_sha256,
      } : null, error: null }
    case 'gridex_record_signing_early_start_choice_v1':
      h.earlyStarts.push(args)
      return { data: { requested: args.p_requested, text_version: args.p_text_version, signature_request_id: REQUEST }, error: null }
    case 'gridex_finalize_customer_contract_signature_v3': {
      // Mirrors 20261231771000: the ticked keys and the document hash go into the signature snapshot.
      h.finalizeCalls.push(args)
      const document = request.contract_document as RenderedContractDocument
      const ticked = new Set(args.p_contract_checkboxes as string[])
      const facts = h.facts as ReturnType<typeof syntheticFacts>
      const snapshot = {
        schema: 'gridex_online_contract_signature_v2', legal_bundle_version_id: 'bundle-1', signature_request_id: REQUEST, recipient_email: 'kund@exempel.example',
        customer_identity_snapshot: { full_name: facts.customer.name, personal_number: facts.customer.personalNumber },
        power_of_attorney_snapshot: args.p_poa_accepted ? { power_of_attorney_id: 'poa-1', scopes: args.p_poa_scopes } : null,
        contract_document: {
          schema: document.schema, template_version_id: document.templateVersionId, template_body_sha256: document.bodySha256,
          document_sha256: document.documentSha256,
          checkboxes: document.checkboxes.map((checkbox) => ({ key: checkbox.key, evidence: checkbox.evidence, required: checkbox.required, checked: ticked.has(checkbox.key) })),
        },
      }
      Object.assign(h.tables.customer_contracts[0], { signature_snapshot: snapshot, signature_snapshot_sha256: sha(snapshot), signed_at: SIGNED_AT, status: 'signed' })
      request.used_at = SIGNED_AT
      if (args.p_poa_accepted) {
        h.tables.powers_of_attorney.push({
          id: 'poa-1', company_id: A, customer_id: CUSTOMER, customer_contract_id: CONTRACT, source: 'ops_online_signature', status: 'signed', revoked_at: null,
          signer_name: facts.customer.kind === 'business' ? facts.representative.name : facts.customer.name,
          signer_identity_number: facts.customer.personalNumber ?? facts.customer.organizationNumber, accepted_at: SIGNED_AT, reference: 'FM-1',
          scopes: args.p_poa_scopes, valid_from: '2027-02-03', valid_to: '2028-02-03',
          evidence_payload: { signature_request_id: REQUEST, signature_snapshot_sha256: sha(snapshot), capture_source: 'actual_signing_request' },
        })
      }
      h.tables.customer_contract_confirmation_deliveries.push({ company_id: A, customer_contract_id: CONTRACT, signature_request_id: REQUEST, state: 'pending', attempts: 0, next_attempt_at: '1970-01-01T00:00:00.000Z' })
      return { data: receiptRow(true), error: null }
    }
    case 'gridex_advance_contract_confirmation_v2': {
      const row = h.tables.customer_contract_confirmation_deliveries.find((item) => item.signature_request_id === args.p_request_id)!
      if (args.p_action === 'claim') {
        row.next_attempt_at = '2999-01-01T00:00:00.000000Z'
        return { data: { claimed: true, state: 'pending', attempts: row.attempts, lease_until: row.next_attempt_at }, error: null }
      }
      row.attempts = Number(row.attempts) + 1
      Object.assign(row, args.p_action === 'queued' ? { state: 'queued', document_sha256: args.p_document_sha256 } : { state: 'pending', last_error: args.p_error })
      return { data: { advanced: true, state: row.state, attempts: row.attempts }, error: null }
    }
    case 'gridex_complete_online_signature_poa_archive_v1':
      return { data: { power_of_attorney_id: args.p_poa_id }, error: null }
    default:
      throw new Error(`unexpected rpc ${name}`)
  }
}

function published(productKey: 'kvartspris' | 'fastpris', kind: 'private' | 'business') {
  const sourceText = starterSource(productKey, kind)
  return {
    templateId: `template-${productKey}-${kind}`, companyId: A, versionId: '11111111-1111-4111-8111-111111111111', productKey, customerKind: kind,
    sourceText, bodySha256: sha256Hex(sourceText), title: `Startmall ${productKey}`, versionNumber: 1,
    fieldKeys: [...sourceText.matchAll(/\{\{([a-z_]+\.[a-z_]+)\}\}/g)].map((match) => match[1]), checkboxKeys: [],
    validationSha256: 'f'.repeat(64), publishedBy: null, publishedAt: '2027-01-01T00:00:00Z',
  }
}

function pdfText(pdf: Buffer): string {
  const file = join(mkdtempSync(join(tmpdir(), 'avtal-e2e-')), 'avtal.pdf')
  writeFileSync(file, pdf)
  return execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ')
}

function setup(productKey: 'kvartspris' | 'fastpris', kind: 'private' | 'business') {
  const facts = syntheticFacts(productKey, kind)
  // Owner decision 2026-12-20 (plan §11.1): sent and signed without the facility ids.
  h.facts = { ...facts, site: { ...facts.site, facilityId: null, gridAreaId: null, priceArea: null } }
  h.templates = { [`${A}:${productKey}:${kind}`]: published(productKey, kind) }
  const locked = legalVersion('bundle-1', A, 'A')
  h.tables = {
    legal_bundle_versions: [locked.bundle], legal_bundle_version_documents: locked.documents, customer_legal_acceptances: [],
    customer_contracts: [
      { id: CONTRACT, company_id: A, customer_id: CUSTOMER, contract_name: 'Avtal', contract_number: 'AVT-2027-0001', updated_at: '2027-01-10T08:00:00.000Z',
        legal_bundle_version_id: 'bundle-1', contract_product_version_id: 'product-1', customer_site_id: facts.site.siteId, site_id: null, contract_publication_version_id: 'publication-1',
        document_sha256: null, withdrawal_deadline_at: null, tenant_communication_snapshot_sha256: 'c'.repeat(64), signature_snapshot: {}, signed_at: null },
      { id: CONTRACT, company_id: B, customer_id: CUSTOMER, contract_name: 'Fel bolag', document_sha256: null, signature_snapshot: {} },
    ],
    customers: [
      { id: CUSTOMER, company_id: A, full_name: facts.customer.name, company_name: null, first_name: null, last_name: null, customer_number: 'K-1',
        customer_type: kind === 'business' ? 'business' : 'private', org_number: facts.customer.organizationNumber },
    ],
    company_email_templates: [{ id: 'mail-template-1', company_id: A, template_key: 'contract.signature_requested', language: 'sv' }],
    contract_product_versions: [{ id: 'product-1', power_of_attorney_required: true }],
    customer_sites: [{ id: facts.site.siteId, company_id: A, customer_id: CUSTOMER, street: 'Kundvägen 2', postal_code: '234 56', city: 'Provby', facility_id: null }],
    customer_contract_signature_requests: [],
    customer_contract_documents: [],
    customer_contract_confirmation_deliveries: [],
    powers_of_attorney: [],
  }
}

beforeEach(() => {
  h.archived = []; h.mails = []; h.finalizeCalls = []; h.agreementPdfCalls = 0; h.consents = []; h.earlyStarts = []; h.packageHeld = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

async function sendAndSign(ticks: (doc: RenderedContractDocument) => string[]) {
  const sent = await sendOnlineContractSignatureRequest({
    companyId: A, customerId: CUSTOMER, contractId: CONTRACT, recipientEmail: 'kund@exempel.example', actorUserId: 'staff-1',
    command: { id: '33333333-3333-4333-8333-333333333333', expectedRequestId: null },
  })
  const request = h.tables.customer_contract_signature_requests[0]
  // The signing page reads the frozen document behind the link.
  const shown = await loadOnlineSignatureContractDocument(String(request.token_hash))
  if (shown.status !== 'frozen') throw new Error('no frozen document')
  const signed = await finalizeOnlineContractSignature({
    token: String(request.token), contractCheckboxes: ticks(shown.document), contractDocumentSha256: shown.document.documentSha256,
  })
  return { sent, document: shown.document, signed }
}

const CASES = [
  { productKey: 'kvartspris', kind: 'private', name: 'Cecilia Exempel', prices: ['3,10 öre/kWh', '49 kr/månad'], vat: 'inkluderar mervärdesskatt', consent: true },
  { productKey: 'kvartspris', kind: 'business', name: 'Exempelbolaget AB', prices: ['2,48 öre/kWh', '39,20 kr/månad'], vat: 'exklusive mervärdesskatt', consent: true },
  { productKey: 'fastpris', kind: 'private', name: 'Cecilia Exempel', prices: ['105,50 öre/kWh', '49 kr/månad'], vat: 'inkluderar mervärdesskatt', consent: false },
  { productKey: 'fastpris', kind: 'business', name: 'Exempelbolaget AB', prices: ['84,40 öre/kWh', '39,20 kr/månad'], vat: 'exklusive mervärdesskatt', consent: false },
] as const

describe.each(CASES)('$productKey / $kind: send → sign → archived PDF', ({ productKey, kind, name, prices, vat, consent }) => {
  it('archives one signed PDF with the actual ticks, binds it and attaches it once', { timeout: PDF_TIMEOUT }, async () => {
    setup(productKey, kind)
    // Every box except the early start: the PDF must show it as not ticked.
    const { sent, document, signed } = await sendAndSign((doc) => doc.checkboxes.filter((box) => box.evidence !== 'early_start_request').map((box) => box.key))
    expect(sent.contractDocument?.documentSha256).toBe(document.documentSha256)
    expect(signed.confirmationState).toBe('queued')

    // Finalize v3 got the ticked keys and the fullmakt from the boxes; the consent went to dynamicPriceConsent.
    const finalize = h.finalizeCalls[0]
    expect(finalize.p_contract_checkboxes).toEqual(expect.arrayContaining(['villkor.accept', 'fullmakt.byte', 'fullmakt.information']))
    expect(finalize.p_contract_checkboxes).not.toContain('anger.tidig_start')
    expect(finalize).toMatchObject({ p_poa_accepted: true, p_poa_scopes: ['supplier_switch', 'facility_information_lookup'] })
    expect(h.consents[0]).toMatchObject({ accepted: consent, signatureRequestId: REQUEST, companyId: A })
    const snapshot = (h.tables.customer_contracts[0] as Row).signature_snapshot as Row
    expect(snapshot.contract_document).toMatchObject({ template_version_id: document.templateVersionId, document_sha256: document.documentSha256 })

    // One archive, its hash bound on company A's contract only, with the template in the generation snapshot.
    expect(h.archived).toHaveLength(1)
    const [archive] = h.archived
    expect(archive.companyId).toBe(A)
    expect(archive.documentSha256).toBe(createHash('sha256').update(archive.pdfBuffer).digest('hex'))
    expect(h.tables.customer_contracts[0].document_sha256).toBe(archive.documentSha256)
    expect(h.tables.customer_contracts[1].document_sha256).toBeNull()
    expect(archive.generationSnapshot).toMatchObject({
      schema: 'gridex_signed_template_contract_document_v1', template_version_id: document.templateVersionId,
      template_body_sha256: document.bodySha256, contract_document_sha256: document.documentSha256,
    })
    expect(h.agreementPdfCalls).toBe(0)

    // The package mail carries the signed contract PDF once and the separate fullmakt PDF.
    const packageMail = h.mails.find((mail) => mail.eventKey === 'contract.package_sent')!
    const attachments = packageMail.attachments as Array<{ filename: string; content: string }>
    expect(attachments.map((file) => file.filename)).toEqual(['avtal-AVT-2027-0001.pdf', 'fullmakt-FM-1.pdf', 'villkor.pdf'])
    // Lag 2005:59 2 kap. 4 §: the full text of the terms; no withdrawal texts for an AB.
    const terms = pdfText(Buffer.from(attachments[2].content, 'base64'))
    expect(terms).toContain('Villkorstext A rad ett.')
    if (kind === 'business') expect(terms).not.toMatch(/ångra|ångerrätt/i)
    else expect(terms).toContain('Du kan ångra avtalet inom fjorton dagar A.')
    expect((packageMail.variables as Row).agreement_pdf_note).toContain('Bifogade filer: avtal-AVT-2027-0001.pdf, fullmakt-FM-1.pdf och villkor.pdf.')
    expect(Buffer.from(attachments[0].content, 'base64').equals(archive.pdfBuffer)).toBe(true)
    // The withdrawal information has only its own PDF, never the agreement.
    expect(h.mails.filter((mail) => mail.attachments).map((mail) => mail.eventKey).sort()).toEqual(
      [...h.mails.some((mail) => mail.eventKey === 'contract.cooling_off_sent') ? ['contract.cooling_off_sent'] : [], 'contract.package_sent'])
    expect((packageMail.variables as Row).agreement_pdf_note).toContain('Ditt signerade avtal och din fullmakt bifogas som PDF-filer.')

    // pdftotext: the customer, the prices with or without VAT, the facility fallback and the ticks.
    const text = pdfText(archive.pdfBuffer)
    expect(text).toContain(name)
    for (const price of prices) expect(text).toContain(price)
    expect(text).toContain(vat)
    expect(text).toContain('Uppgiften hämtas från nätägaren med stöd av fullmakten.')
    expect(text).toMatch(/Kryssruta Val/)
    const early = document.checkboxes.find((box) => box.evidence === 'early_start_request')
    const ticked = (text.match(/(?<!Inte )Ikryssad/g) ?? []).length
    if (early) {
      // Private customers (and sole traders) see the early-start box; it was left unticked.
      expect(kind).toBe('private')
      expect((text.match(/Inte ikryssad/g) ?? []).length).toBe(1)
      expect(ticked).toBe(document.checkboxes.length - 1)
      expect(h.earlyStarts[0]).toMatchObject({ p_requested: false })
    } else {
      // A company (AB) has no withdrawal right and no early-start box: every box was ticked.
      expect(text).not.toContain('Inte ikryssad')
      expect(ticked).toBe(document.checkboxes.length)
      expect(h.earlyStarts).toEqual([])
    }
    if (kind === 'business') expect(text).toContain('Bertil Exempel')
  })
})

describe('after signing', () => {
  it('never renders an archived PDF again: a retry reads the bound original back', { timeout: PDF_TIMEOUT }, async () => {
    setup('kvartspris', 'private')
    await sendAndSign((doc) => doc.checkboxes.map((box) => box.key))
    const first = h.archived[0].pdfBuffer
    const delivery = h.tables.customer_contract_confirmation_deliveries[0]
    Object.assign(delivery, { state: 'pending', next_attempt_at: '1970-01-01T00:00:00.000Z' })
    const { processPendingContractConfirmations } = await import('@/lib/customer-contracts/onlineSigning')
    const terms = (h.mails.find((mail) => mail.eventKey === 'contract.package_sent')!.attachments as Array<{ content: string }>)[2]
    h.mails = []
    await processPendingContractConfirmations(5)
    expect(h.archived).toHaveLength(1)
    const resent = (h.mails.find((mail) => mail.eventKey === 'contract.package_sent')!.attachments as Array<{ content: string }>)[0]
    expect(Buffer.from(resent.content, 'base64').equals(first)).toBe(true)
    expect((h.mails.find((mail) => mail.eventKey === 'contract.package_sent')!.attachments as Array<{ content: string }>)[2].content).toBe(terms.content)
  })

  it('a held package mail (unverified sender) is not counted as sent: the delivery stays pending for retry', { timeout: PDF_TIMEOUT }, async () => {
    setup('fastpris', 'business')
    h.packageHeld = true
    const { signed } = await sendAndSign((doc) => doc.checkboxes.map((box) => box.key))
    expect(signed.confirmationState).toBe('pending')
    expect(h.tables.customer_contract_confirmation_deliveries[0]).toMatchObject({ state: 'pending', last_error: expect.stringContaining('package') })
    // The signed PDF is archived and bound once all the same; the retry sends the same file.
    expect(h.archived).toHaveLength(1)
  })
})

describe('signing refusals before anything is stored', () => {
  async function sendOnly() {
    await sendOnlineContractSignatureRequest({
      companyId: A, customerId: CUSTOMER, contractId: CONTRACT, recipientEmail: 'kund@exempel.example', actorUserId: 'staff-1',
      command: { id: '33333333-3333-4333-8333-333333333333', expectedRequestId: null },
    })
    const request = h.tables.customer_contract_signature_requests[0]
    return { token: String(request.token), document: request.contract_document as RenderedContractDocument }
  }

  it('an unticked required box refuses the signing: no consent, early start or signature is stored', async () => {
    setup('kvartspris', 'private')
    const { token, document } = await sendOnly()
    const ticks = document.checkboxes.filter((box) => box.key !== 'villkor.accept').map((box) => box.key)
    await expect(finalizeOnlineContractSignature({ token, contractCheckboxes: ticks, contractDocumentSha256: document.documentSha256 }))
      .rejects.toMatchObject({ name: 'TemplateSigningChoiceError', code: 'contract_checkbox_required', checkboxKey: 'villkor.accept' })
    expect(h.consents).toEqual([])
    expect(h.earlyStarts).toEqual([])
    expect(h.finalizeCalls).toEqual([])
  })

  it('a page showing another document version refuses the signing', async () => {
    setup('fastpris', 'business')
    const { token, document } = await sendOnly()
    await expect(finalizeOnlineContractSignature({ token, contractCheckboxes: document.checkboxes.map((box) => box.key), contractDocumentSha256: 'd'.repeat(64) }))
      .rejects.toMatchObject({ code: 'contract_document_changed' })
    expect(h.finalizeCalls).toEqual([])
  })

  it('a product requiring a fullmakt refuses a signing without the fullmakt box', async () => {
    setup('fastpris', 'business')
    const { token, document } = await sendOnly()
    const ticks = document.checkboxes.filter((box) => box.evidence !== 'poa_switch' && box.evidence !== 'poa_information').map((box) => box.key)
    await expect(finalizeOnlineContractSignature({ token, contractCheckboxes: ticks, contractDocumentSha256: document.documentSha256 }))
      .rejects.toMatchObject({ name: 'TemplateSigningChoiceError' })
    expect(h.finalizeCalls).toEqual([])
  })
})

describe('the signing page document (app/sign/contract/[token], patch 31)', () => {
  async function sendOnly() {
    await sendOnlineContractSignatureRequest({
      companyId: A, customerId: CUSTOMER, contractId: CONTRACT, recipientEmail: 'kund@exempel.example', actorUserId: 'staff-1',
      command: { id: '33333333-3333-4333-8333-333333333333', expectedRequestId: null },
    })
    const request = h.tables.customer_contract_signature_requests[0]
    return { token: String(request.token), request, document: request.contract_document as RenderedContractDocument }
  }

  async function page(token: string) {
    return loadSigningPageContractDocument(token, await loadOnlineSignatureReceipt(token))
  }

  it('before signing: the frozen document with enabled checkbox inputs, its hash and the risk list for the consent box', async () => {
    setup('kvartspris', 'private')
    const { token, document } = await sendOnly()
    const shown = await page(token)
    if (shown.status !== 'unsigned') throw new Error(`expected unsigned, got ${shown.status}`)
    expect(shown.documentSha256).toBe(document.documentSha256)
    expect(shown.dynamicPriceConsent).toBe(true)
    expect(shown.html).toContain(`data-document-sha256="${document.documentSha256}"`)
    expect(shown.html.match(/name="contract_checkbox"/g)).toHaveLength(document.checkboxes.length)
    expect(shown.html).not.toContain('disabled')
    expect(shown.html).not.toMatch(/<input[^>]* checked/)
    expect(shown.html).toMatch(/value="villkor\.accept"[^>]* required/)
    // The optional early-start box is never pre-ticked or required.
    expect(shown.html).not.toMatch(/value="anger\.tidig_start"[^>]* required/)
    // Personnummer are masked on the signing page.
    expect(shown.html).not.toContain('198112189876')
  })

  it('a fixed-price document has no consent box: no risk list', async () => {
    setup('fastpris', 'private')
    const { token } = await sendOnly()
    const shown = await page(token)
    expect(shown).toMatchObject({ status: 'unsigned', dynamicPriceConsent: false })
  })

  it('after signing: the boxes exactly as signed and the signing evidence, nothing to submit', { timeout: PDF_TIMEOUT }, async () => {
    setup('kvartspris', 'private')
    const { document } = await sendAndSign((doc) => doc.checkboxes.filter((box) => box.evidence !== 'early_start_request').map((box) => box.key))
    const shown = await page(String(h.tables.customer_contract_signature_requests[0].token))
    if (shown.status !== 'signed') throw new Error(`expected signed, got ${shown.status}`)
    for (const box of document.checkboxes) {
      const input = shown.html.match(new RegExp(`<input[^>]*value="${box.key.replace('.', '\\.')}"[^>]*>`))![0]
      expect(input).toContain('disabled')
      expect(input.includes(' checked')).toBe(box.evidence !== 'early_start_request')
    }
    expect(shown.html).toContain('Signerat elektroniskt av Cecilia Exempel')
    expect(shown.html).toContain('Elektronisk signering via personlig länk')
    expect(shown.html).not.toContain('Underskrift: ____')
  })

  it('a business contract shows the frozen representative as the signer', { timeout: PDF_TIMEOUT }, async () => {
    setup('fastpris', 'business')
    await sendAndSign((doc) => doc.checkboxes.map((box) => box.key))
    const shown = await page(String(h.tables.customer_contract_signature_requests[0].token))
    expect(shown.status).toBe('signed')
    expect(shown.status === 'signed' && shown.html).toContain('Signerat elektroniskt av Bertil Exempel')
  })

  it('a signature snapshot of another signing request shows no box states rather than wrong ones', { timeout: PDF_TIMEOUT }, async () => {
    setup('kvartspris', 'private')
    await sendAndSign((doc) => doc.checkboxes.map((box) => box.key))
    const contract = h.tables.customer_contracts[0] as Row
    contract.signature_snapshot = { ...(contract.signature_snapshot as Row), signature_request_id: '00000000-0000-4000-8000-0000000000b9' }
    expect(await page(String(h.tables.customer_contract_signature_requests[0].token))).toEqual({ status: 'signed_unavailable' })
  })

  it('a stored document that fails its hash check is never shown or offered for signing', async () => {
    setup('kvartspris', 'private')
    const { token, request } = await sendOnly()
    request.contract_document_sha256 = 'd'.repeat(64)
    expect(await page(token)).toEqual({ status: 'unverifiable' })
  })

  it('a document that belongs to another company or contract than the link is never shown', async () => {
    setup('kvartspris', 'private')
    const { token } = await sendOnly()
    const receipt = await loadOnlineSignatureReceipt(token)
    expect(await loadSigningPageContractDocument(token, { ...receipt, company_id: B })).toEqual({ status: 'unverifiable' })
    expect(await loadSigningPageContractDocument(token, { ...receipt, contract_id: '00000000-0000-4000-8000-0000000000c9' })).toEqual({ status: 'unverifiable' })
  })

  it('a link without a frozen document leaves the page as it is', async () => {
    setup('kvartspris', 'private')
    h.templates = {}
    const { token } = await sendOnly()
    expect(await page(token)).toEqual({ status: 'none' })
  })
})
