/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for Supabase/PostgREST ports */
// Owner decisions 2026-12-19: the signed agreement PDF and e-mails print the
// withdrawal right for the customer type (consumer, sole trader, AB), how the
// contract's billing ends and the given fullmakt's stored period. Two
// companies share the customer id: only the signing company's row counts.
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

import { deliverSignedContractReceipt, loadSigningContractTerms, type OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'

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

function seed(input: { signedAt: string; withdrawalDeadlineAt: string | null; poaGiven: boolean; customer: Row; otherCompanyCustomer?: Row }) {
  io.tables = {
    customers: [
      // Listed first: the same customer id in another company never decides this contract's right.
      { id: 'customer-a', company_id: 'company-b', ...(input.otherCompanyCustomer ?? { customer_type: 'private', org_number: null }) },
      { id: 'customer-a', company_id: COMPANY, ...input.customer },
    ],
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
      valid_from: '2026-12-05', valid_to: '2027-06-04',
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

function section(lines: string[], heading: string): string {
  const start = lines.indexOf(heading)
  if (start < 0) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => HEADINGS.includes(line))
  return (end < 0 ? rest : rest.slice(0, end)).filter(Boolean).join(' ')
}

function generatedPdfLines(): string[] {
  expect(io.archived).toHaveLength(1)
  return pdfLines(io.archived[0].pdfBuffer as Buffer)
}

const mailFor = (eventKey: string) => io.mail.filter((mail) => mail.eventKey === eventKey)
const SIGNED = '2026-12-05T10:00:00Z'

beforeEach(() => {
  io.archived = []; io.mail = []; io.completions = []
})

describe('withdrawal right per customer type in the signed documents', () => {
  it('a consumer reads 14 days with the last day and gets the withdrawal e-mail', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: false,
      customer: { customer_type: 'private', org_number: null },
      otherCompanyCustomer: { customer_type: 'business', org_number: '556677-8899' } })
    await deliverSignedContractReceipt(receiptFor(SIGNED))
    const withdrawal = section(generatedPdfLines(), 'ÅNGERRÄTT')
    expect(withdrawal).toContain('inom 14 dagar')
    expect(withdrawal).toContain('till och med 21 december 2026')
    expect(withdrawal).toContain('tidigast dagen efter')
    expect(mailFor('contract.cooling_off_sent')).toHaveLength(1)
    expect(io.archived[0].generationSnapshot.withdrawal_right).toBe('consumer')
  })

  it('a sole trader (personnummer as org no.) has the right without a stored deadline', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: null, poaGiven: false,
      customer: { customer_type: 'business', org_number: '19811218-9876' } })
    await deliverSignedContractReceipt(receiptFor(SIGNED))
    const withdrawal = section(generatedPdfLines(), 'ÅNGERRÄTT')
    expect(withdrawal).toContain('inom 14 dagar')
    expect(withdrawal).toContain('till och med 21 december 2026')
    expect(withdrawal).toContain('enskild firma')
    const cooling = mailFor('contract.cooling_off_sent')
    expect(cooling).toHaveLength(1)
    expect(cooling[0].variables.cancellation_deadline).toBe('2026-12-21')
    expect(io.archived[0].generationSnapshot.withdrawal_right).toBe('sole_trader')
  })

  it('an AB has no withdrawal right and gets no withdrawal e-mail, even when another company has the id as a consumer', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: null, poaGiven: false,
      customer: { customer_type: 'business', org_number: '556677-8899' },
      otherCompanyCustomer: { customer_type: 'private', org_number: null } })
    await deliverSignedContractReceipt(receiptFor(SIGNED))
    const withdrawal = section(generatedPdfLines(), 'ÅNGERRÄTT')
    expect(withdrawal).toContain('inte är en enskild firma')
    expect(withdrawal).not.toContain('inom 14 dagar')
    expect(mailFor('contract.cooling_off_sent')).toHaveLength(0)
    expect(mailFor('contract.confirmation_sent')).toHaveLength(1)
    expect(io.archived[0].generationSnapshot.early_start_requested).toBeNull()
  })
})

describe('contract period, billing end and fullmakt period in the signed PDF', () => {
  it('an open-ended contract prints how its billing ends; the given fullmakt prints its stored period', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: true,
      customer: { customer_type: 'private', org_number: null } })
    await deliverSignedContractReceipt({ ...receiptFor(SIGNED), pricing_snapshot: { monthly_fee_sek: 49, notice_months: 1, binding_months: 0 } })
    const lines = generatedPdfLines()
    const contract = section(lines, 'DITT AVTAL')
    expect(contract).toContain('tills vidare')
    expect(contract).toContain('uppsägningstiden på 1 månad')
    expect(contract).toContain('flyttdagen')
    expect(section(lines, 'FULLMAKT')).toContain('Fullmakten gäller från och med 5 december 2026 till och med 4 juni 2027.')
    expect(section(lines, 'PRIS')).not.toMatch(/faktura/i)
  })

  it('a fixed-term contract is billed never after its last day', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: null, poaGiven: false,
      customer: { customer_type: 'business', org_number: '556677-8899' } })
    await deliverSignedContractReceipt({ ...receiptFor(SIGNED), ends_at: '2027-12-31', pricing_snapshot: { monthly_fee_sek: 49, binding_months: 12 } })
    const contract = section(generatedPdfLines(), 'DITT AVTAL')
    expect(contract).toContain('till och med 31 december 2027')
    expect(contract).toContain('aldrig efter avtalets sista dag')
  })
})

describe('signing page terms (loadSigningContractTerms)', () => {
  it('before signing: the period, the billing end and the right for the signing company only', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: null, poaGiven: false,
      customer: { customer_type: 'business', org_number: '556677-8899' },
      otherCompanyCustomer: { customer_type: 'private', org_number: null } })
    const terms = await loadSigningContractTerms({ ...receiptFor(SIGNED), signed_at: null, pricing_snapshot: { notice_months: 3 } })
    expect(terms.contractPeriod.join(' ')).toContain('uppsägningstiden på 3 månader')
    expect(terms.withdrawal?.join(' ')).toContain('inte är en enskild firma')
  })

  it('after signing a consumer sees the last day and the early-start choice', async () => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: '2026-12-19T22:59:59.999999+00:00', poaGiven: false,
      customer: { customer_type: 'private', org_number: null } })
    const terms = await loadSigningContractTerms(receiptFor(SIGNED))
    const text = terms.withdrawal?.join(' ') ?? ''
    expect(text).toContain('till och med 21 december 2026')
    expect(text).toContain('Du begärde inte')
  })
})

describe('N36: the mails and the PDF show the price of the signing page', () => {
  it.each([['private', '61,25 kr/mån inkl. moms'], ['business', '49 kr/mån exkl. moms']])('a %s customer reads %s', async (customerType, price) => {
    seed({ signedAt: SIGNED, withdrawalDeadlineAt: null, poaGiven: false, customer: { customer_type: customerType, org_number: null },
      // The other company's row never decides the VAT.
      otherCompanyCustomer: { customer_type: customerType === 'private' ? 'business' : 'private', org_number: null } })
    await deliverSignedContractReceipt(receiptFor(SIGNED))
    expect(mailFor('contract.confirmation_sent')[0].variables.price_summary).toBe(price)
    expect(section(generatedPdfLines(), 'PRIS')).toContain(price)
  })
})
