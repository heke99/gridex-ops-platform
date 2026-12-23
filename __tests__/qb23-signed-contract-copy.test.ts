// QB23 (avtalsmallar-plan avsnitt 7): staff send the customer a copy of the
// archived signed contract. The copy is exactly the archived bytes, verified
// against the archive row and customer_contracts.document_sha256, mailed with
// the company's sender (contract.copy_sent) and recorded in communication_logs
// and the audit log. A double click is one mail; a later deliberate resend is a
// new one. Another company's contract is never found; a missing archive or a
// wrong hash is refused in Swedish and nothing is sent. Two companies.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fake } from './helpers/signedContractFakeSupabase'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  outbox: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/signedContractFakeSupabase')).fakeSupabaseClient() }))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: async (companyId: string) => ({
    mode: 'verified_domain', from: `Bolag ${companyId.slice(-1)} <kund@bolag-${companyId.slice(-1)}.test>`,
    senderEmail: `kund@bolag-${companyId.slice(-1)}.test`, replyTo: null, fromName: `Bolag ${companyId.slice(-1)}`, domainVerifiedAt: '2026-12-01T00:00:00Z',
  }),
}))
vi.mock('@/lib/email/emailOutbox', async () => {
  const { fake: state } = await import('./helpers/signedContractFakeSupabase')
  return {
    enqueueTenantEmail: async (input: Record<string, unknown>) => {
      io.outbox.push(input)
      state.tables.tenant_email_outbox.push({ id: `outbox-${io.outbox.length}`, communication_log_id: input.communicationLogId, status: 'queued' })
      return { id: `outbox-${io.outbox.length}` }
    },
  }
})
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async (companyId: string) => ({
    name: `Elbolaget ${companyId.slice(-1)}`, legalName: `Elbolaget ${companyId.slice(-1)} AB`, supportEmail: `support@bolag-${companyId.slice(-1)}.test`,
    replyTo: null, portalUrl: `https://portal.bolag-${companyId.slice(-1)}.test/`,
  }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async (input: Record<string, unknown>) => { io.audits.push(input) } }))

import { readVerifiedSignedContractArchive, signedContractFilename, SignedContractArchiveError } from '@/lib/customer-contracts/signedContractArchive'
import { sendSignedContractCopy } from '@/lib/customer-contracts/signedContractCopy'
import { acceptances, legalVersion } from './helpers/contractTermsFixture'
import { embeddedPdfText } from './helpers/pdfText'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2)
const customerA = uuid(11), customerB = uuid(21)
const contractA = uuid(101), contractB = uuid(201), contractNoArchive = uuid(102), contractTampered = uuid(103), contractOtherHash = uuid(104), contractNoEmail = uuid(105)
const staffA = uuid(901)
const docId = (contractId: string) => contractId.replace(/^00000000/, 'd0000000')
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const pdf = (label: string) => Buffer.from(`%PDF-1.4\n% signerat avtal ${label}\n%%EOF\n`, 'latin1')
const BUCKET = 'customer-contract-documents'

function contract(id: string, companyId: string, customerId: string, number: string, bytes: Buffer | null, extra: Row = {}): Row {
  return {
    id, company_id: companyId, customer_id: customerId, contract_number: number, customer_number: `K-${number}`, contract_name: `Fastpris ${number}`,
    status: 'terminated', signed_at: '2026-11-02T09:00:00Z', document_sha256: bytes ? sha(bytes) : null,
    signature_snapshot: { recipient_email: `signerad-${number.toLowerCase()}@example.test` }, ...extra,
  }
}

function archive(contractId: string, companyId: string, bytes: Buffer, extra: Row = {}): Row {
  const digest = sha(bytes)
  return {
    id: docId(contractId), company_id: companyId, customer_contract_id: contractId, document_type: 'signed_contract_pdf', storage_bucket: BUCKET,
    storage_path: `${companyId}/${contractId}/signed-contract-${digest}.pdf`, mime_type: 'application/pdf', document_sha256: digest,
    generated_at: '2026-11-02T09:00:00Z', generation_snapshot: {}, archived_at: '2026-11-02T09:00:01Z', verified_at: '2026-11-02T09:00:01Z', created_at: '2026-11-02T09:00:01Z',
    ...extra,
  }
}

const bytesA = pdf('A'), bytesB = pdf('B'), bytesTampered = pdf('T'), bytesOther = pdf('O'), bytesNoEmail = pdf('N')

beforeEach(() => {
  io.outbox = []
  io.audits = []
  const documents = [
    archive(contractA, companyA, bytesA), archive(contractB, companyB, bytesB), archive(contractTampered, companyA, bytesTampered),
    // The archive row is intact but binds other bytes than the contract does.
    archive(contractOtherHash, companyA, bytesOther), archive(contractNoEmail, companyA, bytesNoEmail),
  ]
  fake.reset({
    customer_contracts: [
      contract(contractA, companyA, customerA, 'AVT-A1', bytesA), contract(contractB, companyB, customerB, 'AVT-B1', bytesB),
      contract(contractNoArchive, companyA, customerA, 'AVT-A2', pdf('missing')), contract(contractTampered, companyA, customerA, 'AVT-A3', bytesTampered),
      contract(contractOtherHash, companyA, customerA, 'AVT-A4', pdf('bound')), contract(contractNoEmail, companyA, customerA, 'AVT-A5', bytesNoEmail, { signature_snapshot: {} }),
    ],
    customer_contract_documents: documents,
    customers: [
      { id: customerA, company_id: companyA, full_name: 'Kund A', first_name: 'Kund', last_name: 'A', email: 'kund-a@example.test', customer_number: 'K-A' },
      { id: customerB, company_id: companyB, full_name: 'Kund B', first_name: 'Kund', last_name: 'B', email: 'kund-b@example.test', customer_number: 'K-B' },
    ],
    communication_logs: [], tenant_email_outbox: [], email_event_rules: [], company_email_templates: [],
  })
  for (const row of documents) fake.objects.set(`${row.storage_bucket}/${row.storage_path}`, row.id === docId(contractTampered) ? Buffer.from('%PDF-1.4 ändrad') : ({
    [contractA]: bytesA, [contractB]: bytesB, [contractOtherHash]: bytesOther, [contractNoEmail]: bytesNoEmail,
  } as Record<string, Buffer>)[String(row.customer_contract_id)])
})

const resend = (overrides: Partial<Parameters<typeof sendSignedContractCopy>[0]> = {}) => sendSignedContractCopy({
  companyId: companyA, contractId: contractA, customerId: customerA, source: 'staff_resend', requestKey: uuid(5001), actorUserId: staffA, ...overrides,
})

describe('the verified archive reader', () => {
  it('returns the archived bytes of an ended contract, checked against the row and the contract', async () => {
    const result = await readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractA, customerIds: [customerA] })
    expect(result.bytes.equals(bytesA)).toBe(true)
    expect(result.sha256).toBe(sha(bytesA))
    expect(result.document.id).toBe(docId(contractA))
    expect(result.contract).toMatchObject({ id: contractA, company_id: companyA, status: 'terminated' })
  })

  it('never finds another company\'s contract, and reads no bytes for it', async () => {
    await expect(readVerifiedSignedContractArchive({ companyId: companyB, contractId: contractA })).rejects.toMatchObject({ code: 'contract_not_found' })
    await expect(readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractA, customerIds: [customerB] })).rejects.toMatchObject({ code: 'contract_not_found' })
    expect(fake.storageReads).toEqual([])
    for (const read of fake.reads.filter((entry) => entry.table === 'customer_contracts')) expect(read.query).toContain('company_id=eq.')
  })

  it('refuses a missing archive, tampered bytes and an archive bound to other bytes', async () => {
    await expect(readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractNoArchive })).rejects.toMatchObject({ code: 'archive_missing' })
    await expect(readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractTampered })).rejects.toMatchObject({ code: 'hash_mismatch' })
    await expect(readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractOtherHash })).rejects.toMatchObject({ code: 'hash_mismatch' })
    const error = await readVerifiedSignedContractArchive({ companyId: companyA, contractId: contractTampered }).catch((caught) => caught)
    expect(error).toBeInstanceOf(SignedContractArchiveError)
    expect(error.message).toMatch(/kontrollsumma/)
  })

  it('treats a malformed id as not found', async () => {
    await expect(readVerifiedSignedContractArchive({ companyId: companyA, contractId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'contract_not_found' })
  })
})

describe('sending a copy of the signed contract', () => {
  it('mails exactly the archived bytes to the signing address with the company\'s sender, logged and audited', async () => {
    const result = await resend()
    expect(result).toMatchObject({ ok: true, status: 'queued', recipient: 'signerad-avt-a1@example.test', documentSha256: sha(bytesA) })
    expect(io.outbox).toHaveLength(1)
    const mail = io.outbox[0] as { to: string; from: string; emailType: string; attachments: Array<{ filename: string; content: string; contentType: string }>; subject: string; text: string }
    expect(mail).toMatchObject({ to: 'signerad-avt-a1@example.test', from: 'Bolag 1 <kund@bolag-1.test>', emailType: 'contract.copy_sent' })
    expect(mail.subject).toBe('Kopia av ditt signerade avtal Fastpris AVT-A1 (AVT-A1)')
    expect(mail.text).toContain('Ditt signerade avtal bifogas som PDF.')
    expect(mail.attachments).toHaveLength(1)
    expect(mail.attachments[0]).toMatchObject({ filename: 'avtal-AVT-A1.pdf', contentType: 'application/pdf' })
    expect(Buffer.from(mail.attachments[0].content, 'base64').equals(bytesA)).toBe(true)

    const [log] = fake.tables.communication_logs
    expect(log).toMatchObject({ company_id: companyA, customer_id: customerA, event_key: 'contract.copy_sent', contract_id: contractA, created_by: staffA, status: 'queued' })
    expect(log.metadata).toMatchObject({ document_sha256: sha(bytesA), document_id: docId(contractA), source: 'staff_resend' })
    expect(io.audits).toEqual([expect.objectContaining({
      companyId: companyA, actorUserId: staffA, customerId: customerA, entityType: 'customer_contract', entityId: contractA,
      action: 'customer_contract.signed_copy_sent', metadata: expect.objectContaining({ document_sha256: sha(bytesA), communication_log_id: log.id, outcome: 'queued' }),
    })])
  })

  it('a double click with the same request key sends one mail; a later deliberate resend sends another', async () => {
    const [first, second] = [await resend(), await resend()]
    expect(first).toMatchObject({ ok: true, status: 'queued' })
    expect(second).toMatchObject({ ok: true, status: 'duplicate' })
    expect(io.outbox).toHaveLength(1)
    expect(fake.tables.communication_logs).toHaveLength(1)
    expect(await resend({ requestKey: uuid(5002) })).toMatchObject({ ok: true, status: 'queued' })
    expect(io.outbox).toHaveLength(2)
  })

  it('two clicks at the same moment still give one mail', async () => {
    const results = await Promise.all([resend(), resend()])
    expect(results.map((result) => result.ok)).toEqual([true, true])
    expect(results.map((result) => result.ok && result.status).sort()).toEqual(['duplicate', 'queued'])
    expect(io.outbox).toHaveLength(1)
  })

  it('refuses another company\'s contract without reading or sending anything', async () => {
    const result = await resend({ companyId: companyB })
    expect(result).toMatchObject({ ok: false, code: 'contract_not_found', message: 'Avtalet hittades inte för kunden i det här bolaget.' })
    expect(fake.storageReads).toEqual([])
    expect(io.outbox).toEqual([])
    expect(fake.tables.communication_logs).toEqual([])
  })

  it('refuses a wrong hash and a missing archive in Swedish; nothing is sent, the refusal is audited', async () => {
    const tampered = await resend({ contractId: contractTampered })
    expect(tampered).toMatchObject({ ok: false, code: 'hash_mismatch' })
    expect(tampered.ok === false && tampered.message).toMatch(/stämmer inte med avtalets kontrollsumma.*Ingen kopia har skickats/)
    const missing = await resend({ contractId: contractNoArchive })
    expect(missing).toMatchObject({ ok: false, code: 'archive_missing' })
    expect(missing.ok === false && missing.message).toMatch(/arkiverad signerad avtals-PDF saknas.*Ingen kopia har skickats/i)
    expect(io.outbox).toEqual([])
    expect(io.audits.map((entry) => [entry.action, (entry.metadata as Row).outcome])).toEqual([
      ['customer_contract.signed_copy_refused', 'hash_mismatch'], ['customer_contract.signed_copy_refused', 'archive_missing'],
    ])
  })

  it('a staff resend needs a well-formed request key', async () => {
    expect(await resend({ requestKey: null })).toMatchObject({ ok: false, code: 'request_invalid' })
    expect(await resend({ requestKey: 'abc' })).toMatchObject({ ok: false, code: 'request_invalid' })
    expect(io.outbox).toEqual([])
  })

  it('uses the customer\'s own address in the same company when the signing address is not recorded', async () => {
    expect(await resend({ contractId: contractNoEmail })).toMatchObject({ ok: true, recipient: 'kund-a@example.test' })
    expect(fake.reads.filter((read) => read.table === 'customers').every((read) => read.query.includes(`company_id=eq.${companyA}`))).toBe(true)
  })

  it('the copy after an uploaded signed PDF is keyed on the contract and its document hash: never sent twice', async () => {
    const auto = () => sendSignedContractCopy({ companyId: companyA, contractId: contractA, customerId: customerA, source: 'signed_upload', actorUserId: staffA })
    expect(await auto()).toMatchObject({ ok: true, status: 'queued' })
    expect(await auto()).toMatchObject({ ok: true, status: 'duplicate' })
    expect(io.outbox).toHaveLength(1)
    expect(String(fake.tables.communication_logs[0].idempotency_key)).toContain(`signed_contract_copy_${contractA}_${sha(bytesA)}`)
  })
})

// Lag 2005:59 2 kap. 4 §: an uploaded agreement with a locked legal version also carries its full terms.
describe('the copy carries the full terms of the contract', () => {
  const withTerms = () => {
    const [a, b] = [legalVersion(uuid(301), companyA, 'A'), legalVersion(uuid(302), companyB, 'B')]
    Object.assign(fake.tables, { legal_bundle_versions: [a.bundle, b.bundle], legal_bundle_version_documents: [...a.documents, ...b.documents], customer_legal_acceptances: acceptances(companyA, customerA, contractA, a.documents) })
    Object.assign(fake.tables.customer_contracts[0], { legal_bundle_version_id: uuid(301) })
    Object.assign(fake.tables.customers[0], { customer_type: 'private', org_number: null })
  }
  const upload = () => sendSignedContractCopy({ companyId: companyA, contractId: contractA, customerId: customerA, source: 'signed_upload', actorUserId: staffA })
  type Mail = { text: string; attachments: Array<{ filename: string; content: string }> }

  it('attaches villkor.pdf, names both files and gives the same file when sent again', async () => {
    withTerms()
    expect(await upload()).toMatchObject({ ok: true, status: 'queued' })
    expect(await resend()).toMatchObject({ ok: true, status: 'queued' })
    const [first, again] = io.outbox as unknown as Mail[]
    expect(first.attachments.map((file) => file.filename)).toEqual(['avtal-AVT-A1.pdf', 'villkor.pdf'])
    expect(first.text).toContain('Bifogade filer: avtal-AVT-A1.pdf och villkor.pdf.')
    const text = embeddedPdfText(Buffer.from(first.attachments[1].content, 'base64')).join(' ')
    // No mail of its own about withdrawal goes with an uploaded agreement: the form is here.
    for (const part of ['Villkorstext A rad ett.', 'Fyll i och skicka in blanketten A.']) expect(text).toContain(part)
    expect(again.attachments[1].content).toBe(first.attachments[1].content)
  })

  it('terms that fail the check stop the copy with the reason; it can be sent when they are right', async () => {
    withTerms()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const [terms] = fake.tables.legal_bundle_version_documents
    const body = terms.rendered_body
    terms.rendered_body = 'Ändrad text'
    expect(await upload()).toMatchObject({ ok: false, code: 'terms_unavailable', message: expect.stringMatching(/kontrollsumma.*Ingen kopia har skickats/) })
    expect(io.outbox).toEqual([])
    expect(io.audits.at(-1)).toMatchObject({ action: 'customer_contract.signed_copy_refused', metadata: { outcome: 'terms_unavailable', reason: 'terms_hash_mismatch' } })
    terms.rendered_body = body
    expect(await upload()).toMatchObject({ ok: true, status: 'queued' })
    log.mockRestore()
  })
})

it('filnamnet innehåller aldrig avtalets interna id', () => {
  expect(signedContractFilename({ id: contractA, contract_number: null } as never)).toBe('avtal-signerat.pdf')
})
