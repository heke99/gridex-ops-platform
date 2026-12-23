/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for Supabase/PostgREST ports */
// masterplan: AVT-094
// Ägarbeslut 2026-12-20: samtycket till kvartspris står alltid i avtalen. Den
// signerade avtals-PDF:en, sammanfattningen, det fullständiga paketet och
// bekräftelsen visar riskinformationens version och tidpunkten för samtycket.
// Ett redan arkiverat original byggs aldrig om: det läses tillbaka och
// verifieras mot sin lagrade hash, även när ett samtycke finns. Två bolag delar
// avtals-id: bara det signerande bolagets samtycke räknas.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  archived: [] as Row[],
  mail: [] as Row[],
  verifiedReads: [] as Row[],
  original: null as Buffer | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/frozenContractTerms', async (original) => (await import('./helpers/contractTermsMock')).contractTermsMock(original))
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
  downloadAndVerifyCustomerContractDocument: async (row: Row) => {
    io.verifiedReads.push(row)
    if (!io.original || createHash('sha256').update(io.original).digest('hex') !== row.document_sha256) throw new Error('archived_pdf_hash_mismatch')
    return io.original
  },
  archiveSignedCustomerContractPdf: async (input: Row) => { io.archived.push(input); return {} },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async () => { throw new Error('no fullmakt in these tests') } }))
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
      not: (key: string, _op: string, value: unknown) => { filters.push((row) => (row[key] ?? null) !== value); return q },
      update: (value: Row) => { patch = value; return q },
      maybeSingle: () => { single = true; return q },
      single: () => { single = true; return q },
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  return { supabaseService: { from: (table: string) => query(table), rpc: async (name: string) => { throw new Error(`unexpected RPC ${name}`) } } }
})

import { buildAgreementPdfBuffer, buildAgreementPdfLines, type AgreementPdfInput } from '@/lib/customer-contracts/agreementPdf'
import { quarterHourPriceConsentSummary, quarterHourPriceConsentText, swedishDateTime } from '@/lib/customer-contracts/contractDocumentTerms'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { deliverSignedContractReceipt, type OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { legalVersionsSummaryWithPriceConsent } from '@/lib/email/emailTemplates'

const COMPANY = 'company-a'
const OTHER = 'company-b'
const SIGNATURE_SHA = 'c'.repeat(64)
const SIGNED = '2026-12-20T10:15:00Z'
const CONSENTED = '2026-12-20T10:14:30Z'
const LEGAL_VERSIONS = [
  { id: 'doc-terms', module_key: 'general_consumer_terms', title: 'Allmänna villkor', version: '3' },
  { id: 'doc-privacy', module_key: 'privacy_policy', title: 'Integritetspolicy', version: '1' },
]

function receipt(): OnlineSignatureReceipt {
  return {
    request_id: 'request-a', company_id: COMPANY, customer_id: 'customer-a', contract_id: 'contract-a',
    contract_number: 'AVT-2001', contract_name: 'Mixavtal', contract_type: 'mixed', status: 'signed',
    signed_at: SIGNED, used_at: SIGNED, expires_at: '2027-01-01T00:00:00Z', channel: 'internal',
    customer_name: 'Anna Andersson', customer_email: 'kund@example.invalid', customer_number: 'KUND-77',
    company_name: 'Exempel Energi', offer_reference: 'offer-a', starts_at: null, ends_at: null, price_area: 'SE3',
    pricing_snapshot: { monthly_fee_sek: 49, interval_resolution: 'quarterly' }, pricing_snapshot_sha256: 'b'.repeat(64),
    legal_versions: LEGAL_VERSIONS, legal_bundle_version_id: 'bundle-a', contract_publication_version_id: 'publication-a',
    price_plan_version_id: 'price-a', signature_snapshot_sha256: SIGNATURE_SHA,
  }
}

function consentRecord(company: string, extra: Row = {}): Row {
  return {
    id: `consent-${company}`, company_id: company, customer_id: 'customer-a', contract_id: 'contract-a', kind: 'dynamic_price_consent',
    details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', attemptId: 'request-a' },
    closed_at: null, created_at: CONSENTED, ...extra,
  }
}

function seed(input: { consents: Row[]; documentSha256?: string | null }) {
  io.tables = {
    customers: [{ id: 'customer-a', company_id: COMPANY, customer_type: 'business', org_number: '556677-8899' }],
    customer_contracts: [{
      id: 'contract-a', company_id: COMPANY, customer_id: 'customer-a', signed_at: SIGNED,
      signature_snapshot_sha256: SIGNATURE_SHA, document_sha256: input.documentSha256 ?? null, withdrawal_deadline_at: null,
      tenant_communication_snapshot_sha256: 'a'.repeat(64),
      signature_snapshot: {
        schema: 'gridex_online_contract_signature_v2', signature_request_id: 'request-a', recipient_email: 'kund@example.invalid',
        customer_identity_snapshot: { full_name: 'Anna Andersson' }, power_of_attorney_snapshot: {},
      },
    }],
    customer_contract_documents: input.documentSha256 ? [{
      id: 'document-a', company_id: COMPANY, customer_contract_id: 'contract-a', document_type: 'signed_contract_pdf',
      document_sha256: input.documentSha256, storage_bucket: 'customer-contract-documents', mime_type: 'application/pdf',
      archived_at: '2026-12-01T10:00:00Z', verified_at: '2026-12-01T10:00:00Z',
    }] : [],
    customer_legal_records: input.consents,
    powers_of_attorney: [],
  }
}

function pdfLines(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/^\((.*)\) Tj$/gm)].map(([, text]) =>
    text.replace(/\\([0-7]{3}|[()\\])/g, (_, escaped: string) => (escaped.length === 3 ? String.fromCharCode(parseInt(escaped, 8)) : escaped)))
}

const mailFor = (eventKey: string) => io.mail.filter((mail) => mail.eventKey === eventKey)

beforeEach(() => { io.archived = []; io.mail = []; io.verifiedReads = []; io.original = null })

describe('texten för samtycket', () => {
  it('visar version och tid i svensk tid', () => {
    expect(swedishDateTime(CONSENTED)).toBe('20 december 2026 kl. 11:14')
    expect(quarterHourPriceConsentText({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, consentedAt: CONSENTED })).toEqual([
      expect.stringContaining('samtyckte särskilt till avtalet med kvartspris'),
      'Samtycket lämnades 20 december 2026 kl. 11:14 (svensk tid).',
      `Riskinformationens version: ${DYNAMIC_PRICE_RISK_VERSION}`,
    ])
    expect(quarterHourPriceConsentSummary({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, consentedAt: CONSENTED }))
      .toBe(`Samtycke till kvartspris (dynamiskt elpris): lämnat 20 december 2026 kl. 11:14 efter riskinformation version ${DYNAMIC_PRICE_RISK_VERSION}`)
    expect(quarterHourPriceConsentText(null)).toBeNull()
    expect(legalVersionsSummaryWithPriceConsent('Godkända villkor: Allmänna villkor v3', null)).toBe('Godkända villkor: Allmänna villkor v3')
    expect(legalVersionsSummaryWithPriceConsent('', { riskInformationVersion: 'v', consentedAt: CONSENTED }))
      .toBe('Samtycke till kvartspris (dynamiskt elpris): lämnat 20 december 2026 kl. 11:14 efter riskinformation version v')
  })
})

describe('avtals-PDF:en', () => {
  const base: AgreementPdfInput = {
    companyName: 'Exempel Energi AB', customerName: 'Anna Andersson', customerNumber: 'KUND-77', contractNumber: 'AVT-2001',
    contractName: 'Mixavtal', contractType: 'mixed', signedAt: SIGNED, offerReference: 'offer-a', legalVersions: [],
    priceLines: ['49 kr/mån'], includeBillingEnd: true,
  }

  it('har ett eget avsnitt efter priset när samtycket finns', () => {
    const lines = buildAgreementPdfLines({ ...base, quarterHourPriceConsent: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, consentedAt: CONSENTED } })
      .map((line) => line.text)
    const heading = lines.indexOf('SAMTYCKE TILL KVARTSPRIS')
    expect(heading).toBeGreaterThan(lines.indexOf('PRIS'))
    expect(lines.slice(heading).join(' ')).toContain('Samtycket lämnades 20 december 2026 kl. 11:14 (svensk tid).')
    expect(lines.slice(heading).join(' ')).toContain(DYNAMIC_PRICE_RISK_VERSION)
  })

  it('utan samtycke är dokumentet byte för byte detsamma som före ändringen', () => {
    const without = buildAgreementPdfBuffer(base)
    expect(buildAgreementPdfBuffer({ ...base, quarterHourPriceConsent: null })).toEqual(without)
    expect(createHash('sha256').update(without).digest('hex')).toBe(PDF_WITHOUT_CONSENT_SHA256)
  })
})

describe('signerat avtal via länk: PDF och mejl', () => {
  it('PDF och alla tre mejl visar samtycket; ett annat bolags samtycke räknas inte', async () => {
    seed({ consents: [consentRecord(OTHER, { created_at: '2026-12-20T09:00:00Z' }), consentRecord(COMPANY)] })
    await deliverSignedContractReceipt(receipt())
    expect(io.archived).toHaveLength(1)
    const lines = pdfLines(io.archived[0].pdfBuffer as Buffer)
    const heading = lines.indexOf('SAMTYCKE TILL KVARTSPRIS')
    expect(heading).toBeGreaterThan(0)
    expect(lines.slice(heading, heading + 10).join(' ')).toContain('Samtycket lämnades 20 december 2026 kl. 11:14 (svensk tid).')
    expect(lines.slice(heading, heading + 10).join(' ')).toContain(DYNAMIC_PRICE_RISK_VERSION)
    for (const key of ['contract.summary_sent', 'contract.package_sent', 'contract.confirmation_sent']) {
      const [mail] = mailFor(key)
      expect(mail.variables.legal_versions_summary).toContain(
        `Samtycke till kvartspris (dynamiskt elpris): lämnat 20 december 2026 kl. 11:14 efter riskinformation version ${DYNAMIC_PRICE_RISK_VERSION}`)
    }
  })

  it('ett stängt (ersatt) samtycke eller ett utan kontrollsumma skrivs inte ut', async () => {
    seed({ consents: [consentRecord(COMPANY, { closed_at: '2026-12-20T10:14:40Z' }),
      consentRecord(COMPANY, { id: 'legacy', details: { riskInformationVersion: 'dynpris-risk-2026-12', channel: 'online_signing' } })] })
    await deliverSignedContractReceipt(receipt())
    expect(pdfLines(io.archived[0].pdfBuffer as Buffer)).not.toContain('SAMTYCKE TILL KVARTSPRIS')
    expect(mailFor('contract.confirmation_sent')[0].variables.legal_versions_summary).not.toContain('kvartspris')
  })

  it('ett redan arkiverat original byggs inte om: det läses tillbaka och verifieras mot sin hash', async () => {
    const original = buildAgreementPdfBuffer({
      companyName: 'Exempel Energi AB', customerName: 'Anna Andersson', customerNumber: 'KUND-77', contractNumber: 'AVT-2001',
      contractName: 'Mixavtal', signedAt: SIGNED, offerReference: 'offer-a', legalVersions: [],
    })
    io.original = original
    const sha = createHash('sha256').update(original).digest('hex')
    seed({ consents: [consentRecord(COMPANY)], documentSha256: sha })
    await deliverSignedContractReceipt(receipt())
    expect(io.archived).toHaveLength(0)
    expect(io.verifiedReads).toHaveLength(1)
    const [pkg] = mailFor('contract.package_sent')
    const attached = Buffer.from(pkg.attachments[0].content, 'base64')
    expect(attached.equals(original)).toBe(true)
    expect(pkg.metadata.document_sha256).toBe(sha)
    expect(pdfLines(attached)).not.toContain('SAMTYCKE TILL KVARTSPRIS')
    // Mejlen visar ändå samtycket.
    expect(pkg.variables.legal_versions_summary).toContain('Samtycke till kvartspris')
  })
})

// Samma hash under koden före ändringen (HEAD 9ad1df9108) och efter.
const PDF_WITHOUT_CONSENT_SHA256 = '3890b582a07cc73003f343018fdbcb0f823c67c9c257ed4ad268b0f5349eeee8'
