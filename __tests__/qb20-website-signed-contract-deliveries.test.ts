/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for PostgREST ports */
// AVT-021/AVT-088 in the website flow: a contract signed through the website
// gets the same three deliveries as online signing (summary, package with the
// signed agreement PDF, confirmation without files), each naming its
// assignment. The real dispatchInitialWebsiteApplicationEmails runs; the
// e-mail trigger, the PDF renderer and Storage are finite stand-ins. Two
// companies prove that every delivery stays in its own company.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const io = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, triggered: [] as Row[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/withdrawalLinks', () => ({ withdrawalInformationMail: async () => ({
  withdrawalUrl: 'https://sign.example.test/sign/anger/link', attachments: [{ filename: 'angerratt-och-angerblankett.pdf', content: 'JVBERg==', contentType: 'application/pdf' }] }),
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn().mockResolvedValue(undefined), requireCustomerRecordAvailable: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: async (input: Row) => { io.triggered.push(input); return [{ ok: true, log: { status: 'queued' } }] } }))
vi.mock('@/lib/customer-contracts/agreementPdf', () => ({
  renderAgreementPdfAttachment: async (input: Row) => ({ filename: `avtalsbekraftelse-${input.contractNumber}.pdf`, content: '', contentType: 'application/pdf' }),
}))
vi.mock('@/lib/customer-contracts/documents', () => ({
  archiveSignedCustomerContractPdf: vi.fn(),
  downloadAndVerifyCustomerContractDocument: async (row: Row) => Buffer.from(`pdf-of-${row.company_id}`),
}))
vi.mock('@/lib/supabase/service', () => {
  function from(table: string) {
    const filters: Array<[string, unknown]> = []
    const run = () => {
      const rows = (io.rows[table] ?? []).filter((row) => filters.every(([key, value]) => row[key] === value))
      return { data: rows, error: null }
    }
    const query: any = {
      select: () => query, not: () => query, is: () => query, order: () => query, limit: () => query,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return query },
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      single: async () => { const rows = run().data; return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { message: `single ${table}` } } },
    }
    return query
  }
  return { supabaseService: { from } }
})

import { dispatchInitialWebsiteApplicationEmails } from '@/lib/website/customerApplicationCommunication'
import { SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE } from '@/lib/email/emailTemplates'

const companies = { A: '00000000-0000-4000-8000-0000000000a1', B: '00000000-0000-4000-8000-0000000000b2' } as const
const hash = (letter: string) => createHash('sha256').update(letter).digest('hex')

function seed() {
  io.rows = { companies: [], company_email_settings: [], tenant_legal_profiles: [], customer_contracts: [], contract_price_snapshots: [], customer_contract_documents: [], customer_legal_records: [] }
  for (const [letter, companyId] of Object.entries(companies)) {
    io.rows.companies.push({ id: companyId, name: `Elbolaget ${letter}`, support_email: `kundservice@${letter.toLowerCase()}.test` })
    io.rows.customer_contracts.push({ id: `contract-${letter}`, company_id: companyId, customer_id: `customer-${letter}`, contract_price_snapshot_id: `snapshot-${letter}`, document_sha256: hash(letter) })
    io.rows.contract_price_snapshots.push({ id: `snapshot-${letter}`, company_id: companyId, contract_id: `contract-${letter}`, snapshot_hash: hash(`price-${letter}`),
      snapshot_json: { monthly_fee_sek: 49 }, base_price_components_snapshot: [], price_components_snapshot: [] })
    io.rows.customer_contract_documents.push({ company_id: companyId, customer_contract_id: `contract-${letter}`, document_type: 'signed_contract_pdf', document_sha256: hash(letter), mime_type: 'application/pdf' })
  }
}

function dispatch(letter: 'A' | 'B') {
  const companyId = companies[letter]
  return dispatchInitialWebsiteApplicationEmails({
    companyId, applicationId: `application-${letter}`,
    customer: { id: `customer-${letter}`, email: `kund-${letter}@example.test`, full_name: `Kund ${letter}` } as any,
    rawCustomer: { email: `kund-${letter}@example.test`, first_name: 'Kund', last_name: letter, customer_type: 'private' } as any,
    customerNumber: `K-${letter}`, externalCustomerId: `ext-${letter}`,
    contract: { id: `contract-${letter}`, contract_name: `Rörligt elpris ${letter}`, contract_number: `AVT-${letter}1`, starts_at: '2027-01-01', status: 'signed',
      signed_at: '2026-12-05T10:00:00Z', withdrawal_deadline_at: '2026-12-21T22:59:59Z', price_plan_id: null, price_plan_version_id: null } as any,
    publicOffer: { id: `offer-${letter}`, public_name: `Rörligt elpris ${letter}`, contract_type: 'variable_monthly', price_plan_version_id: `plan-${letter}` } as any,
    offerReference: `offer-ref-${letter}`,
    legalVersions: [{ id: `terms-${letter}`, type: 'terms', version: '3', title: `Allmänna villkor ${letter}`, body: 'Villkor', published_at: null }],
    legalAcceptanceIds: { [`terms-${letter}`]: `acceptance-${letter}` },
  })
}

beforeEach(() => { io.triggered = []; seed() })

describe('AVT-021: the website flow sends the three deliveries of a signed contract', () => {
  it('application received, then summary, package, confirmation and the withdrawal information, in order', async () => {
    const result = await dispatch('A')
    expect(result.events).toEqual(['contract.application_received', 'contract.summary_sent', 'contract.package_sent', 'contract.confirmation_sent', 'contract.cooling_off_sent'])
    expect(io.triggered.map((input) => input.idempotencyKey)).toEqual(result.events.map((event) => `website_application:application-A:${event}`))
  })

  it('only the package carries the signed agreement; the confirmation points to the package', async () => {
    await dispatch('A')
    const by = (event: string) => io.triggered.find((input) => input.eventKey === event)!
    expect(by('contract.package_sent').attachments.map((file: Row) => file.filename)).toEqual(['avtalsbekraftelse-AVT-A1.pdf'])
    expect(Buffer.from(by('contract.package_sent').attachments[0].content, 'base64').toString()).toBe(`pdf-of-${companies.A}`)
    for (const event of ['contract.application_received', 'contract.summary_sent', 'contract.confirmation_sent']) expect(by(event).attachments).toEqual([])
    // Lag 2005:59 2 kap. 4 och 10 a §§: the withdrawal information carries its own PDF and the customer's link.
    expect(by('contract.cooling_off_sent').attachments.map((file: Row) => file.filename)).toEqual(['angerratt-och-angerblankett.pdf'])
    expect(by('contract.cooling_off_sent').variables.withdrawal_url).toBe('https://sign.example.test/sign/anger/link')
    expect(by('contract.confirmation_sent').variables.agreement_pdf_note).toBe(SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE)
    expect(by('contract.package_sent').variables.agreement_pdf_note).toBe('Din avtalsbekräftelse bifogas som PDF.')
  })

  it('AVT-088: every contract delivery names its assignment in the log metadata', async () => {
    await dispatch('A')
    const contractMails = io.triggered.filter((input) => input.eventKey !== 'contract.application_received')
    expect(contractMails.map((input) => input.metadata.delivery)).toEqual(['summary', 'package', 'confirmation', 'withdrawal_information'])
    for (const input of contractMails) {
      expect(input.metadata).toMatchObject({ assignment_type: 'contract', assignment_id: 'contract-A', assignment_heading: 'Rörligt elpris A (AVT-A1)' })
    }
    expect(io.triggered[0].metadata).not.toHaveProperty('assignment_id')
  })

  it('without a signed contract only the application receipt goes', async () => {
    const companyId = companies.A
    const result = await dispatchInitialWebsiteApplicationEmails({
      companyId, applicationId: 'application-unsigned', customer: { id: 'customer-A', email: 'kund-A@example.test' } as any,
      rawCustomer: { email: 'kund-A@example.test', customer_type: 'private' } as any, customerNumber: 'K-A', externalCustomerId: 'ext-A',
      contract: null, publicOffer: null, offerReference: null, legalVersions: [], legalAcceptanceIds: {},
    })
    expect(result.events).toEqual(['contract.application_received'])
  })
})

describe('two companies: the website deliveries stay in their own company', () => {
  it('company B gets its own mails, file and keys, and nothing of company A', async () => {
    await dispatch('A')
    await dispatch('B')
    const b = io.triggered.filter((input) => input.companyId === companies.B)
    expect(b).toHaveLength(5)
    for (const input of b) {
      expect(input).toMatchObject({ customerId: 'customer-B', to: 'kund-b@example.test' })
      expect(JSON.stringify(input)).not.toMatch(/contract-A|AVT-A1|kund-a@|application-A|Elbolaget A/)
    }
    const pkg = b.find((input) => input.eventKey === 'contract.package_sent')!
    expect(Buffer.from(pkg.attachments[0].content, 'base64').toString()).toBe(`pdf-of-${companies.B}`)
  })
})
