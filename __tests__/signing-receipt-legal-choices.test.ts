/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for Supabase/PostgREST ports */
// Contract review 2026-12-17: AVT-031 (one last withdrawal day in every
// document), AVT-044 (a declined optional fullmakt is never shown as given) and
// AVT-023 (the contract number once in the confirmation PDF).
// Real receipt delivery and the real agreement PDF; the PDF text is read back.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  archived: [] as Row[],
  mail: [] as Row[],
  completions: [] as Row[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/frozenContractTerms', async (original) => (await import('./helpers/contractTermsMock')).contractTermsMock(original))
vi.mock('@/lib/customer-legal/withdrawalLinks', () => ({ withdrawalInformationMail: async () => ({
  withdrawalUrl: 'https://sign.example.test/sign/anger/link', attachments: [{ filename: 'angerratt-och-angerblankett.pdf', content: 'JVBERg==', contentType: 'application/pdf' }] }),
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({
    legalName: 'Exempel Energi AB', name: 'Exempel Energi', organizationNumber: '559999-9999',
    postalAddress: 'Exempelvägen 1, 111 11 Stockholm', supportEmail: 'kundservice@example.invalid',
    snapshotSha256: 'a'.repeat(64),
  }),
}))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: async (input: Row) => { io.mail.push(input); return { ok: true } } }))
vi.mock('@/lib/customer-contracts/documents', () => ({
  CUSTOMER_CONTRACT_DOCUMENT_BUCKET: 'customer-contract-documents',
  downloadAndVerifyCustomerContractDocument: async () => { throw new Error('unexpected_archived_pdf_read') },
  archiveSignedCustomerContractPdf: async (input: Row) => { io.archived.push(input); return {} },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async () => ({ path: 'synthetic/fullmakt.pdf', pdf: Buffer.from('%PDF-1.7 synthetic fullmakt') }),
}))
vi.mock('@/lib/supabase/service', () => {
  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let patch: Row | null = null
    let single = false
    const run = () => {
      const rows = (io.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
      if (patch) rows.forEach((row) => Object.assign(row, patch))
      return { data: single ? (rows[0] ? { ...rows[0] } : null) : rows.map((row) => ({ ...row })), error: null }
    }
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return q },
      update: (value: Row) => { patch = value; return q },
      maybeSingle: () => { single = true; return q },
      single: () => { single = true; return q },
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  return {
    supabaseService: {
      from: (table: string) => query(table),
      rpc: async (name: string, args: Row) => {
        if (name !== 'gridex_complete_online_signature_poa_archive_v1') throw new Error(`unexpected RPC ${name}`)
        io.completions.push(args)
        return { data: { power_of_attorney_id: args.p_poa_id }, error: null }
      },
    },
  }
})

import { buildAgreementPdfBuffer, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { deliverSignedContractReceipt, type OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'

const COMPANY = 'company-a'
const SIGNATURE_SHA = 'c'.repeat(64)
const LEGAL_VERSIONS = [
  { id: 'doc-terms', module_key: 'general_consumer_terms', title: 'Allmänna villkor', version: '3' },
  { id: 'doc-price', module_key: 'variable_price_terms', title: 'Prisvillkor', version: '2' },
  { id: 'doc-privacy', module_key: 'privacy_policy', title: 'Integritetspolicy', version: '1' },
  { id: 'doc-withdrawal', module_key: 'withdrawal_right', title: 'Ångerrätt', version: '1' },
  { id: 'doc-poa', module_key: 'power_of_attorney', title: 'Fullmakt', version: '1' },
]

function receiptFor(signedAt: string): OnlineSignatureReceipt {
  return {
    request_id: 'request-a', company_id: COMPANY, customer_id: 'customer-a', contract_id: 'contract-a',
    contract_number: 'AVT-1001', contract_name: 'Rörligt elpris', contract_type: 'variable_monthly', status: 'signed',
    signed_at: signedAt, used_at: signedAt, expires_at: '2027-01-01T00:00:00Z', channel: 'internal',
    customer_name: 'Anna Andersson', customer_email: 'kund@example.invalid', customer_number: 'KUND-77',
    company_name: 'Exempel Energi', offer_reference: 'offer-a', starts_at: null, ends_at: null, price_area: 'SE3',
    pricing_snapshot: { monthly_fee_sek: 49 }, pricing_snapshot_sha256: 'b'.repeat(64), legal_versions: LEGAL_VERSIONS,
    legal_bundle_version_id: 'bundle-a', contract_publication_version_id: 'publication-a', price_plan_version_id: 'price-a',
    signature_snapshot_sha256: SIGNATURE_SHA,
  }
}

function seed(input: { signedAt: string; withdrawalDeadlineAt: string | null; poaGiven: boolean }) {
  io.tables = {
    customer_contracts: [{
      id: 'contract-a', company_id: COMPANY, customer_id: 'customer-a', signed_at: input.signedAt,
      signature_snapshot_sha256: SIGNATURE_SHA, document_sha256: null, withdrawal_deadline_at: input.withdrawalDeadlineAt,
      tenant_communication_snapshot_sha256: 'a'.repeat(64),
      signature_snapshot: {
        schema: 'gridex_online_contract_signature_v2', signature_request_id: 'request-a', recipient_email: 'kund@example.invalid',
        customer_identity_snapshot: { full_name: 'Anna Andersson' },
        // The signing RPC writes an empty snapshot when the optional box is unticked.
        power_of_attorney_snapshot: input.poaGiven ? { power_of_attorney_id: 'poa-a', legal_bundle_version_document_id: 'doc-poa' } : {},
      },
    }],
    powers_of_attorney: input.poaGiven ? [{
      id: 'poa-a', company_id: COMPANY, customer_id: 'customer-a', customer_contract_id: 'contract-a', source: 'ops_online_signature',
      status: 'signed', accepted_at: input.signedAt, signed_at: input.signedAt, signer_name: 'Anna Andersson',
      signer_identity_number: 'synthetic-identity', method: 'secure_link_click', reference: 'FM-1',
      signed_scope_snapshot: ['supplier_switch'], fullmakt_snapshot: { legal_text: { body: 'Synthetic fullmakt text' } },
      evidence_payload: {
        signature_request_id: 'request-a', signature_snapshot_sha256: SIGNATURE_SHA, capture_type: 'structured_complete',
        capture_source: 'actual_signing_request', ip_address: '192.0.2.8', ip_address_source: 'signer_reported',
        verification_reference: 'verifier-a',
      },
      metadata: { online_signature_archive_pending: true, signature_request_id: 'request-a' },
    }] : [],
  }
}

/** Reads the text lines back out of the generated PDF content streams. */
function pdfLines(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped))
}

const HEADINGS = ['DITT AVTAL', 'PRIS', 'ÅNGERRÄTT', 'ACCEPTERADE VILLKOR OCH DOKUMENT', 'FULLMAKT', 'INFORMATION DU HAR FÅTT', 'AVTALSPART OCH KONTAKT']

/** The text under one PDF heading, up to the next heading. */
function section(lines: string[], heading: string): string {
  const start = lines.indexOf(heading)
  if (start < 0) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => HEADINGS.includes(line))
  return (end < 0 ? rest : rest.slice(0, end)).filter(Boolean).join(' ')
}

function generatedPdf(): Buffer {
  expect(io.archived).toHaveLength(1)
  return io.archived[0].pdfBuffer as Buffer
}

const mailFor = (eventKey: string) => io.mail.filter((mail) => mail.eventKey === eventKey)

beforeEach(() => {
  io.archived = []; io.mail = []; io.completions = []
})

describe('AVT-031: one customer-facing last withdrawal day', () => {
  it.each([
    // Signed Saturday 5 December: raw day 14 is Saturday 19 December -> Monday 21 December.
    { signedAt: '2026-12-05T10:00:00Z', stored: '2026-12-19T22:59:59.999999+00:00', iso: '2026-12-21', text: '21 december 2026', raw: '19 december' },
    // Signed 10 December: day 14 is julafton, then juldagen, annandag jul and a Sunday -> Monday 28 December.
    { signedAt: '2026-12-10T09:00:00Z', stored: '2026-12-24T22:59:59.999999+00:00', iso: '2026-12-28', text: '28 december 2026', raw: '24 december' },
  ])('the PDF and both e-mails show $iso for a contract signed $signedAt', async ({ signedAt, stored, iso, text, raw }) => {
    seed({ signedAt, withdrawalDeadlineAt: stored, poaGiven: false })

    await deliverSignedContractReceipt(receiptFor(signedAt))

    const withdrawal = section(pdfLines(generatedPdf()), 'ÅNGERRÄTT')
    expect(withdrawal).toContain(`till och med ${text}`)
    expect(withdrawal).not.toContain(raw)
    expect(mailFor('contract.confirmation_sent')).toHaveLength(1)
    expect(mailFor('contract.cooling_off_sent')).toHaveLength(1)
    for (const mail of io.mail) expect(mail.variables.cancellation_deadline).toBe(iso)
  })

  it('a legacy deadline stored as signing time + 14 days is shifted the same way in the PDF', () => {
    const lines = pdfLines(buildAgreementPdfBuffer(pdfInput({ withdrawalDeadline: '2026-12-19T10:00:00Z' })))
    expect(section(lines, 'ÅNGERRÄTT')).toContain('till och med 21 december 2026')
  })
})

describe('AVT-044: the receipt is built from the customer\'s proven choices', () => {
  it('an unticked optional fullmakt is never listed or described as given', async () => {
    seed({ signedAt: '2026-12-05T10:00:00Z', withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: false })

    await deliverSignedContractReceipt(receiptFor('2026-12-05T10:00:00Z'))

    const lines = pdfLines(generatedPdf())
    const accepted = section(lines, 'ACCEPTERADE VILLKOR OCH DOKUMENT')
    expect(accepted).toContain('Allmänna villkor (version 3)')
    expect(accepted).toContain('Prisvillkor (version 2)')
    expect(accepted).not.toContain('Fullmakt')
    expect(section(lines, 'FULLMAKT')).toBe('Du lämnade ingen fullmakt när du tecknade avtalet.')
    expect(lines.join(' ')).not.toContain('Fullmakt (version')
    expect(lines.join(' ')).not.toMatch(/Du gav/)

    const [confirmation] = mailFor('contract.confirmation_sent')
    expect(confirmation.variables.legal_versions_summary).toBe(
      'Godkända villkor: Allmänna villkor v3, Prisvillkor v2. Information: Integritetspolicy v1, Ångerrätt v1. Ingen fullmakt lämnad')
    // AVT-021: the files travel in the package; the confirmation carries none.
    expect(confirmation.attachments).toBeUndefined()
    expect(mailFor('contract.package_sent')[0].attachments.map((attachment: Row) => attachment.filename)).toEqual(['avtalsbekraftelse-AVT-1001.pdf', 'villkor.pdf'])
    // The withdrawal information carries no document list at all.
    expect(mailFor('contract.cooling_off_sent')[0].variables).not.toHaveProperty('legal_versions_summary')
    expect(io.completions).toEqual([])

    expect(io.archived[0].generationSnapshot.receipt_legal_choices).toEqual({
      schema: 'gridex_signing_receipt_legal_choices_v1',
      shown_document_ids: ['doc-terms', 'doc-price', 'doc-privacy', 'doc-withdrawal', 'doc-poa'],
      accepted_document_ids: ['doc-terms', 'doc-price'],
      information_document_ids: ['doc-privacy', 'doc-withdrawal'],
      power_of_attorney: { choice: 'not_given', document_id: null, power_of_attorney_id: null },
    })
  })

  it('a ticked fullmakt whose mandate was created and verified is listed as given', async () => {
    seed({ signedAt: '2026-12-05T10:00:00Z', withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: true })

    await deliverSignedContractReceipt(receiptFor('2026-12-05T10:00:00Z'))

    const lines = pdfLines(generatedPdf())
    expect(section(lines, 'ACCEPTERADE VILLKOR OCH DOKUMENT')).not.toContain('Fullmakt')
    // AVT-026/AVT-067: the section also lists what the fullmakt covers. AVT-039: the fullmakt is given to the legal party, not the brand.
    expect(section(lines, 'FULLMAKT')).toMatch(/^Du gav Exempel Energi AB fullmakt enligt Fullmakt \(version 1\)\. Fullmakten omfattar: - Byta elleverantör/)
    expect(section(lines, 'FULLMAKT')).toContain('anläggnings-id')
    expect(section(lines, 'FULLMAKT')).toContain('nuvarande elavtal')
    // The stored scopes are supplier_switch only: no metering purpose is named.
    expect(section(lines, 'FULLMAKT')).not.toContain('mätvärden')

    const [confirmation] = mailFor('contract.confirmation_sent')
    expect(confirmation.variables.legal_versions_summary).toBe(
      'Godkända villkor: Allmänna villkor v3, Prisvillkor v2. Information: Integritetspolicy v1, Ångerrätt v1. Fullmakt lämnad: Fullmakt v1')
    expect(mailFor('contract.package_sent')[0].attachments.map((attachment: Row) => attachment.filename)).toEqual(['avtalsbekraftelse-AVT-1001.pdf', 'fullmakt-FM-1.pdf', 'villkor.pdf'])
    expect(confirmation.attachments).toBeUndefined()
    expect(io.completions).toHaveLength(1)
    expect(io.archived[0].generationSnapshot.receipt_legal_choices.power_of_attorney).toEqual({
      choice: 'given', document_id: 'doc-poa', power_of_attorney_id: 'poa-a',
    })
    expect(io.archived[0].generationSnapshot.receipt_legal_choices.accepted_document_ids).toEqual(['doc-terms', 'doc-price'])
  })

  it('information documents are labelled as information, not as accepted terms', async () => {
    seed({ signedAt: '2026-12-05T10:00:00Z', withdrawalDeadlineAt: null, poaGiven: false })

    await deliverSignedContractReceipt(receiptFor('2026-12-05T10:00:00Z'))

    const lines = pdfLines(generatedPdf())
    const information = section(lines, 'INFORMATION DU HAR FÅTT')
    expect(information).toContain('Integritetspolicy (version 1)')
    expect(information).toContain('Ångerrätt (version 1)')
    expect(information).not.toContain('Allmänna villkor')
    const accepted = section(lines, 'ACCEPTERADE VILLKOR OCH DOKUMENT')
    expect(accepted).not.toContain('Integritetspolicy')
    expect(accepted).not.toContain('Ångerrätt')
  })

  it('a fullmakt that was not offered gets no fullmakt section, and an unproven fullmakt row is not listed', () => {
    const lines = pdfLines(buildAgreementPdfBuffer(pdfInput({ powerOfAttorney: 'not_offered' })))
    expect(lines).not.toContain('FULLMAKT')
    expect(lines.join(' ')).not.toContain('Fullmakt')
  })
})

describe('AVT-023: the contract number appears once in the confirmation PDF', () => {
  it('shows the contract number only in the contract details', async () => {
    seed({ signedAt: '2026-12-05T10:00:00Z', withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: false })

    await deliverSignedContractReceipt(receiptFor('2026-12-05T10:00:00Z'))

    const lines = pdfLines(generatedPdf())
    expect(lines.filter((line) => line.includes('AVT-1001'))).toEqual(['Avtalsnummer: AVT-1001'])
    expect(section(lines, 'DITT AVTAL')).toContain('Avtalsnummer: AVT-1001')
  })
})

// Related fix: the e-mail's note on the attachments must match what is attached
// and must not promise evidence data that the customer PDF leaves out. AVT-021:
// the files are attached to the package e-mail, which carries that note.
describe('the package e-mail describes exactly the attached PDFs', () => {
  it.each([
    { poaGiven: false, note: 'Din avtalsbekräftelse bifogas som PDF. Villkoren i sin helhet finns i villkor.pdf. Bifogade filer: avtalsbekraftelse-AVT-1001.pdf och villkor.pdf.', files: 2 },
    // AVT-026/AVT-067: with the fullmakt attached the note also names what it covers.
    { poaGiven: true, note: 'Din avtalsbekräftelse och din fullmakt bifogas som PDF-filer. Fullmakten omfattar: 1) Byta elleverantör för din räkning (leverantörsbyte). '
      + '2) Hämta dina kunduppgifter och uppgifter om anläggningen från nätägaren, inklusive att begära anläggnings-id. '
      + '3) Hämta uppgifter om ditt nuvarande elavtal från din nuvarande elleverantör, inklusive när bindningstid och uppsägningstid slutar och när du tidigast kan byta elleverantör. '
      + 'Villkoren i sin helhet finns i villkor.pdf. Bifogade filer: avtalsbekraftelse-AVT-1001.pdf, fullmakt-FM-1.pdf och villkor.pdf.', files: 3 },
  ])('fullmakt given: $poaGiven', async ({ poaGiven, note, files }) => {
    seed({ signedAt: '2026-12-05T10:00:00Z', withdrawalDeadlineAt: null, poaGiven })

    await deliverSignedContractReceipt(receiptFor('2026-12-05T10:00:00Z'))

    const [pkg] = mailFor('contract.package_sent')
    expect(pkg.attachments).toHaveLength(files)
    expect(pkg.variables.agreement_pdf_note).toBe(note)
    expect(pdfLines(generatedPdf()).join(' ')).toContain('utan interna system- eller bevisuppgifter')
  })
})

function pdfInput(overrides: Partial<AgreementPdfInput>): AgreementPdfInput {
  return {
    companyName: 'Exempel Energi AB', brandName: 'Exempel Energi', customerName: 'Anna Andersson', customerNumber: 'KUND-77',
    contractNumber: 'AVT-1001', contractName: 'Rörligt elpris', signedAt: '2026-12-05T10:00:00Z', offerReference: 'offer-a',
    legalVersions: LEGAL_VERSIONS.map((version) => ({ id: version.id, type: version.module_key, title: version.title, version: version.version })),
    ...overrides,
  }
}

