// AVT-021 (samlad åtgärdsplan 2026-12-19, 4.4): the summary, the full package
// and the confirmation of a signed contract are three separate deliveries.
// AVT-088: each names the assignment (contract name and number) in its subject,
// first heading and communication-log metadata. Real delivery, PDF hashing and
// archive download logic; the e-mail queue and Storage are finite stand-ins.
// Two companies prove that each delivery stays in its own company.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, blobs: new Map<string, Uint8Array>(), mail: [] as Row[], fail: new Set<string>(), information: [] as Row[], informationFails: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/withdrawalLinks', () => ({ withdrawalInformationMail: async (input: Record<string, unknown>) => { io.information.push(input); if (io.informationFails) throw new Error('withdrawal_link_issue_failed'); return ({
  withdrawalUrl: 'https://sign.example.test/sign/anger/link', attachments: [{ filename: 'angerratt-och-angerblankett.pdf', content: 'JVBERg==', contentType: 'application/pdf' }] }) },
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn().mockResolvedValue(undefined), requireCustomerRecordAvailable: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async (companyId: string) => ({ legalName: `${companyId} AB`, name: companyId === 'company-a' ? 'Elbolaget A' : 'Elbolaget B',
    organizationNumber: null, postalAddress: null, supportEmail: `kundservice@${companyId}.test`, snapshotSha256: 'a'.repeat(64) }),
}))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: async (input: Row) => { io.mail.push(input); return { ok: !io.fail.has(String(input.eventKey)) } } }))
vi.mock('@/lib/supabase/service', () => {
  class Query {
    filters: Record<string, unknown> = {}
    constructor(readonly table: string) {}
    select() { return this }
    eq(key: string, value: unknown) { this.filters[key] = value; return this }
    is(key: string, value: unknown) { this.filters[key] = value; return this }
    in(key: string, values: unknown[]) { this.filters[`in:${key}`] = values; return this }
    not(key: string, _comparison: string, value: unknown) { this.filters[`not:${key}`] = value; return this }
    async run(single = false) {
      const rows = (io.rows[this.table] ?? []).filter(row => Object.entries(this.filters).every(([key, value]) =>
        key.startsWith('in:') ? (value as unknown[]).includes(row[key.slice(3)]) : key.startsWith('not:') ? (row[key.slice(4)] ?? null) !== value : (row[key] ?? null) === value))
      return { data: single ? rows[0] ?? null : rows, error: null }
    }
    single() { return this.run(true) }
    maybeSingle() { return this.run(true) }
    then(resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) { return this.run().then(resolve, reject) }
  }
  return { supabaseService: {
    from: (table: string) => new Query(table),
    storage: { from: () => ({ download: async (path: string) => ({ data: new Blob([Uint8Array.from(io.blobs.get(path) ?? new Uint8Array())]), error: null }) }) },
  } }
})

import { deliverSignedContractReceipt, SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE, type OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { DEFAULT_EMAIL_TEMPLATES, SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

import { acceptances, legalVersion, recordedVersions, termSha } from './helpers/contractTermsFixture'
import { embeddedPdfText } from './helpers/pdfText'

const pdf = (company: string) => Buffer.from(`%PDF-1.4\nSigned agreement of ${company}\n%%EOF`)
const hash = (company: string) => createHash('sha256').update(pdf(company)).digest('hex')

function receipt(company: 'company-a' | 'company-b'): OnlineSignatureReceipt {
  const letter = company.slice(-1).toUpperCase()
  return { request_id: `request-${letter}`, company_id: company, customer_id: `customer-${letter}`, contract_id: `contract-${letter}`,
    contract_number: `AVT-${letter}1`, contract_name: `Rörligt elpris ${letter}`, contract_type: 'variable_monthly', status: 'signed',
    signed_at: '2026-12-05T10:00:00Z', used_at: '2026-12-05T10:00:00Z', expires_at: '2026-12-08T10:00:00Z', channel: 'internal',
    customer_name: `Kund ${letter}`, customer_email: `kund-${letter}@example.test`, customer_number: `K-${letter}`, company_name: company,
    offer_reference: `offer-${letter}`, starts_at: '2027-01-01', ends_at: null, price_area: 'SE3', pricing_snapshot: { monthly_fee_sek: 49 },
    pricing_snapshot_sha256: 'b'.repeat(64), legal_versions: [{ id: `terms-${letter}`, module_key: 'terms', title: `Allmänna villkor ${letter}`, version: '3', body: 'Villkor' }],
    legal_bundle_version_id: `bundle-${letter}`, contract_publication_version_id: `publication-${letter}`, price_plan_version_id: `plan-${letter}`,
    signature_snapshot_sha256: 'c'.repeat(64) }
}

beforeEach(() => {
  io.mail = []
  io.fail = new Set()
  io.information = []
  io.informationFails = false
  io.rows = { customer_contracts: [], customer_contract_evidence: [], customer_contract_documents: [], customers: [], legal_bundle_versions: [], legal_bundle_version_documents: [], customer_legal_acceptances: [] }
  for (const company of ['company-a', 'company-b'] as const) {
    const r = receipt(company)
    const locked = legalVersion(r.legal_bundle_version_id!, company, company.slice(-1).toUpperCase())
    io.rows.customers.push({ id: r.customer_id, company_id: company, customer_type: null, org_number: null })
    io.rows.legal_bundle_versions.push(locked.bundle)
    io.rows.legal_bundle_version_documents.push(...locked.documents)
    io.rows.customer_legal_acceptances.push(...acceptances(company, r.customer_id, r.contract_id, locked.documents))
    const path = `${company}/${r.contract_id}/signed-contract-${hash(company)}.pdf`
    io.blobs.set(path, pdf(company))
    io.rows.customer_contracts.push({ id: r.contract_id, company_id: company, customer_id: r.customer_id, contract_number: r.contract_number, contract_name: r.contract_name, signed_at: r.signed_at,
      legal_bundle_version_id: r.legal_bundle_version_id, withdrawal_deadline_at: null, document_sha256: hash(company),
      tenant_communication_snapshot_sha256: 'a'.repeat(64), signature_snapshot: { schema: 'gridex_online_contract_signature_v2', legal_versions: recordedVersions(locked.documents), recipient_email: r.customer_email, customer_identity_snapshot: { full_name: r.customer_name } } })
    io.rows.customer_contract_documents.push({ id: `document-${company}`, company_id: company, customer_contract_id: r.contract_id, document_type: 'signed_contract_pdf',
      document_sha256: hash(company), storage_bucket: 'customer-contract-documents', storage_path: path, mime_type: 'application/pdf',
      archived_at: '2026-12-05T10:00:01Z', verified_at: '2026-12-05T10:00:01Z' })
  }
})

const defaultTemplate = (key: string) => {
  const row = DEFAULT_EMAIL_TEMPLATES.find((template) => template.template_key === key)!
  return { id: `default:${key}`, company_id: 'x', language: 'sv', is_active: true, created_at: '', updated_at: '', ...row } as CompanyEmailTemplate
}
const render = (mail: Row) => renderEmailTemplate(defaultTemplate(String(mail.templateKey)), mail.variables as Row as Record<string, string>, { eventKey: String(mail.eventKey) })

describe('saknat avtalsnummer', () => {
  it('skriver aldrig ut internt avtals-id eller kund-id till kunden', async () => {
    await deliverSignedContractReceipt({ ...receipt('company-a'), contract_number: null, customer_number: null })
    expect(io.mail).toHaveLength(3)
    for (const mail of io.mail) {
      expect(mail.variables).toMatchObject({ contract_number: 'saknas', customer_number: 'saknas' })
      expect(JSON.stringify([render(mail), (mail.attachments as Row[] | undefined)?.map((file) => file.filename)])).not.toMatch(/contract-A|customer-A/)
    }
  })
})

describe('AVT-021: a signed contract reaches the customer as three separate deliveries', () => {
  it('queues summary, package and confirmation in that order, each with its own key; only the package carries the files', async () => {
    await expect(deliverSignedContractReceipt(receipt('company-a'))).resolves.toMatchObject({ documentSha256: hash('company-a'), confirmationQueued: true })
    expect(io.mail.map((mail) => [mail.eventKey, mail.templateKey, mail.idempotencyKey])).toEqual([
      ['contract.summary_sent', 'contract.summary_sent', 'online_signature:request-A:summary'],
      ['contract.package_sent', 'contract.package_sent', 'online_signature:request-A:package'],
      ['contract.confirmation_sent', 'contract.confirmation_sent', 'online_signature:request-A:confirmation'],
    ])
    const [summary, pkg, confirmation] = io.mail
    expect(summary.attachments).toBeUndefined()
    expect(confirmation.attachments).toBeUndefined()
    const files = pkg.attachments as Array<{ filename: string; content: string }>
    expect(files.map((file) => file.filename)).toEqual(['avtalsbekraftelse-AVT-A1.pdf', 'villkor.pdf'])
    expect(Buffer.from(files[0].content, 'base64')).toEqual(pdf('company-a'))
    for (const mail of io.mail) expect(mail).toMatchObject({ legalOrCritical: true, to: 'kund-A@example.test', companyId: 'company-a', customerId: 'customer-A' })
    expect(Object.values(SIGNED_CONTRACT_DELIVERY_TEMPLATE_KEYS)).toEqual(['contract.summary_sent', 'contract.package_sent', 'contract.confirmation_sent'])
  })

  it('the package names the attached file; the confirmation points to the package instead of promising a file', async () => {
    await deliverSignedContractReceipt(receipt('company-a'))
    const [, pkg, confirmation] = io.mail
    expect((pkg.variables as Row).agreement_pdf_note).toBe('Din avtalsbekräftelse bifogas som PDF. Villkoren i sin helhet finns i villkor.pdf. Bifogade filer: avtalsbekraftelse-AVT-A1.pdf och villkor.pdf.')
    expect((confirmation.variables as Row).agreement_pdf_note).toBe(SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE)
    expect(render(confirmation).text).toContain('separat mejl med rubriken "Ditt avtal och dina villkor"')
    expect(render(confirmation).text).not.toContain('bifogas')
  })

  it('the default texts: a short summary of the key terms, the full package and the confirmation', async () => {
    await deliverSignedContractReceipt(receipt('company-a'))
    const [summary, pkg, confirmation] = io.mail.map(render)
    expect(summary.subject).toBe('Sammanfattning av ditt avtal Rörligt elpris A (AVT-A1)')
    expect(summary.text).toContain('Pris: 61,25 kr/mån inkl. moms')
    expect(summary.text).toContain('Önskat startdatum: 2027-01-01')
    expect(summary.text).toContain('Villkor och information: Godkända villkor: Allmänna villkor A v3')
    expect(pkg.subject).toBe('Ditt avtal och dina villkor: Rörligt elpris A (AVT-A1)')
    expect(pkg.text).toContain('Din avtalsbekräftelse bifogas som PDF.')
    expect(confirmation.subject).toBe('Din avtalsbekräftelse från Elbolaget A')
    expect(confirmation.text).toContain('Avtalsnummer: AVT-A1')
  })

  it('a failed summary or package keeps the delivery pending and names the failed mails; the confirmation still goes', async () => {
    io.fail = new Set(['contract.summary_sent', 'contract.package_sent'])
    await expect(deliverSignedContractReceipt(receipt('company-a'))).rejects.toThrow('signed_contract_summary_and_package_queue_failed')
    expect(io.mail.map((mail) => mail.eventKey)).toEqual(['contract.summary_sent', 'contract.package_sent', 'contract.confirmation_sent'])
  })
})

// Lag 2005:59 2 kap. 4 §: the full terms, from the version the contract was signed on.
describe('the package carries the full text of the signed terms', () => {
  const termsText = () => {
    const pkg = io.mail.filter((mail) => mail.eventKey === 'contract.package_sent').at(-1)!
    return embeddedPdfText(Buffer.from((pkg.attachments as Array<{ content: string }>).at(-1)!.content, 'base64')).join(' ')
  }

  it('the customer gets every text; a newer version and a retry change nothing', async () => {
    await deliverSignedContractReceipt(receipt('company-a'))
    const first = (io.mail[1].attachments as Array<{ content: string }>)[1].content
    for (const part of ['Villkorstext A rad ett.', 'Fullmaktstext A.', 'inom fjorton dagar A']) expect(termsText()).toContain(part)
    const newer = legalVersion('bundle-NY', 'company-a', 'NY')
    io.rows.legal_bundle_versions.push(newer.bundle)
    io.rows.legal_bundle_version_documents.push(...newer.documents)
    await deliverSignedContractReceipt(receipt('company-a'))
    expect((io.mail[4].attachments as Array<{ content: string }>)[1].content).toBe(first)
  })

  it('an AB gets the terms without withdrawal texts', async () => {
    Object.assign(io.rows.customers[0], { customer_type: 'business', org_number: '556016-0680' })
    await deliverSignedContractReceipt(receipt('company-a'))
    expect(termsText()).toContain('Villkorstext A rad ett.')
    expect(termsText()).not.toMatch(/ånger|ångra/i)
  })

  it('a sole trader has the right of withdrawal: the terms, with the form in its own mail', async () => {
    Object.assign(io.rows.customers[0], { customer_type: 'business', org_number: '19811218-9876' })
    io.rows.customer_contracts[0].withdrawal_deadline_at = '2026-12-21T22:59:59Z'
    await deliverSignedContractReceipt(receipt('company-a'))
    for (const part of ['Villkorstext A rad ett.', 'inom fjorton dagar A', 'Ångerblanketten finns i filen angerratt-och-angerblankett.pdf']) expect(termsText()).toContain(part)
    expect(termsText()).not.toContain('Fyll i och skicka in blanketten A')
    expect(io.mail.map((mail) => mail.eventKey)).toContain('contract.cooling_off_sent')
  })

  it('an AB\'s own confirmation text comes with the terms, without the right of withdrawal', async () => {
    const [body] = readFileSync('supabase/migrations/20260716223000_legal_defaults_readiness_and_profile_repair.sql', 'utf8').match(/Avtalsbekräftelsen ska minst innehålla:[\s\S]*?(?=\$gridex\$)/)!
    const [, phrase] = readFileSync('supabase/migrations/20261224999997_agreement_confirmation_text_without_withdrawal.sql', 'utf8').match(/v_phrase constant text := '([^']+)'/)!
    const text = body.replace(phrase, '').replace(/\{\{\w+\}\}/g, 'Elbolaget A')
    Object.assign(io.rows.customers[0], { customer_type: 'business', org_number: '556016-0680' })
    io.rows.legal_bundle_version_documents.push({ ...io.rows.legal_bundle_version_documents[0], id: 'confirmation-text', legal_bundle_version_id: 'bundle-A', module_key: 'agreement_confirmation',
      title: 'Avtalsbekräftelse', rendered_body: text, content_sha256: termSha('Avtalsbekräftelse', text) })
    await deliverSignedContractReceipt(receipt('company-a'))
    expect(termsText()).toContain('dokument-ID, versioner och hash.')
    expect(termsText()).not.toMatch(/ånger|ångra/i)
    expect(io.mail.map((mail) => mail.eventKey)).not.toContain('contract.cooling_off_sent')
  })

  it('a text that fails its check stops only the package; the reason is recorded and a later try sends it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.rows.customer_contracts[0].withdrawal_deadline_at = '2026-12-21T22:59:59Z'
    const [terms] = io.rows.legal_bundle_version_documents
    const body = terms.rendered_body
    terms.rendered_body = 'Ändrad text'
    await expect(deliverSignedContractReceipt(receipt('company-a'))).rejects.toThrow('signed_contract_package_queue_failed: contract_terms_hash_mismatch')
    expect(io.mail.map((mail) => mail.eventKey)).toEqual(['contract.summary_sent', 'contract.confirmation_sent', 'contract.cooling_off_sent'])
    terms.rendered_body = body
    await deliverSignedContractReceipt(receipt('company-a'))
    expect(termsText()).toContain('Villkorstext A rad ett.')
    log.mockRestore()
  })
})

describe('AVT-088: each delivery names its assignment', () => {
  it('subject and first heading carry the contract name and number; the log metadata carries the assignment', async () => {
    await deliverSignedContractReceipt(receipt('company-a'))
    const [summary, pkg] = io.mail.map(render)
    expect(summary.html.startsWith('<h2>Sammanfattning: Rörligt elpris A (AVT-A1)</h2>')).toBe(true)
    expect(pkg.html.startsWith('<h2>Avtal: Rörligt elpris A (AVT-A1)</h2>')).toBe(true)
    expect(pkg.html).toContain('<h2>Villkor och information</h2>')
    expect(io.mail.map((mail) => (mail.metadata as Row).delivery)).toEqual(['summary', 'package', 'confirmation'])
    for (const mail of io.mail) {
      expect(mail.metadata).toMatchObject({ assignment_type: 'contract', assignment_id: 'contract-A', assignment_heading: 'Rörligt elpris A (AVT-A1)', contract_id: 'contract-A' })
    }
  })

  it('the withdrawal information names the same assignment', async () => {
    io.rows.customer_contracts[0].withdrawal_deadline_at = '2026-12-21T22:59:59Z'
    await deliverSignedContractReceipt(receipt('company-a'))
    const coolingOff = io.mail.find((mail) => mail.eventKey === 'contract.cooling_off_sent')!
    expect(coolingOff.metadata).toMatchObject({ delivery: 'withdrawal_information', assignment_id: 'contract-A', assignment_heading: 'Rörligt elpris A (AVT-A1)' })
  })

  // Lag 2005:59 2 kap. 4 och 10 a §§: varaktig ångerinformation med blankett och kundens länk.
  it('the withdrawal information carries the PDF and the link made for this contract', async () => {
    io.rows.customer_contracts[0].withdrawal_deadline_at = '2026-12-21T22:59:59Z'
    await deliverSignedContractReceipt(receipt('company-a'))
    const coolingOff = io.mail.find((mail) => mail.eventKey === 'contract.cooling_off_sent')!
    expect(coolingOff.variables).toMatchObject({ withdrawal_url: 'https://sign.example.test/sign/anger/link' })
    expect((coolingOff.attachments as Array<{ filename: string }>).map((file) => file.filename)).toEqual(['angerratt-och-angerblankett.pdf'])
    expect(io.information).toMatchObject([{ companyId: 'company-a', contractId: 'contract-A', contractNumber: 'AVT-A1' }])
  })

  it('without the information no incomplete e-mail is sent and the delivery is retried', async () => {
    io.informationFails = true
    io.rows.customer_contracts[0].withdrawal_deadline_at = '2026-12-21T22:59:59Z'
    await expect(deliverSignedContractReceipt(receipt('company-a'))).rejects.toThrow('signed_contract_cooling_off_queue_failed')
    expect(io.mail.some((mail) => mail.eventKey === 'contract.cooling_off_sent')).toBe(false)
  })
})

describe('two companies: each delivery stays in its own company', () => {
  it('company B gets its own three mails, its own file and its own keys; nothing of company A', async () => {
    await deliverSignedContractReceipt(receipt('company-a'))
    await deliverSignedContractReceipt(receipt('company-b'))
    const b = io.mail.filter((mail) => mail.companyId === 'company-b')
    expect(b.map((mail) => mail.idempotencyKey)).toEqual(['online_signature:request-B:summary', 'online_signature:request-B:package', 'online_signature:request-B:confirmation'])
    for (const mail of b) {
      expect(mail).toMatchObject({ customerId: 'customer-B', to: 'kund-B@example.test' })
      expect(JSON.stringify(mail)).not.toMatch(/contract-A|AVT-A1|kund-A@|Elbolaget A|request-A/)
    }
    const file = (b[1].attachments as Array<{ content: string }>)[0]
    expect(Buffer.from(file.content, 'base64')).toEqual(pdf('company-b'))
    expect(io.mail.filter((mail) => mail.companyId === 'company-a')).toHaveLength(3)
  })

  it('an archive row of the other company is never used for the package', async () => {
    io.rows.customer_contract_documents[1].company_id = 'company-a'
    await expect(deliverSignedContractReceipt(receipt('company-b'))).rejects.toThrow('signed_contract_document_binding_missing')
    expect(io.mail).toEqual([])
  })
})

describe('company templates are kept as they are', () => {
  it('a saved confirmation template that uses the note still renders, now pointing to the package', async () => {
    await deliverSignedContractReceipt(receipt('company-b'))
    const confirmation = io.mail.find((mail) => mail.eventKey === 'contract.confirmation_sent')!
    const saved = { ...defaultTemplate('contract.confirmation_sent'), company_id: 'company-b', subject: 'B: bekräftelse {{contract_number}}',
      body_html: '<p>B-TEXT {{customer_name}}. {{agreement_pdf_note}}</p>', body_text: 'B-TEXT {{customer_name}}. {{agreement_pdf_note}}' }
    const rendered = renderEmailTemplate(saved, confirmation.variables as Record<string, string>, { eventKey: 'contract.confirmation_sent' })
    expect(rendered.subject).toBe('B: bekräftelse AVT-B1')
    expect(rendered.text).toBe(`B-TEXT Kund B. ${SIGNED_CONTRACT_CONFIRMATION_DOCUMENT_NOTE}`)
  })
})
