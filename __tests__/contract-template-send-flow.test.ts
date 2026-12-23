// masterplan-free: plan 20261219 avtalsmallar step C (send), §11.1 and the §11 seam.
// The real send (sendOnlineContractSignatureRequest) and template preparation run against a
// two-company in-memory Data API; the queue command v3, the facts loader, the template store and
// the mail transport are ports. Synthetic companies and people only.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { termSha } from './helpers/contractTermsFixture'
import type { FakeRead, Row } from './helpers/twoTenantTableFake'

vi.mock('server-only', () => ({}))

const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  log: [] as FakeRead[],
  commands: [] as Row[],
  commandNames: [] as string[],
  commandError: null as string | null,
  facts: null as unknown,
  templates: {} as Record<string, unknown>,
  senderHeld: false,
  delivery: { status: 'sent' } as Row,
  emails: 0,
}))

vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return {
    supabaseService: {
      from: twoTenantFrom(() => io.tables, io.log),
      rpc: async (name: string, args: Row) => {
        if (!/^gridex_queue_customer_contract_signature_command_v[34]$/.test(name)) throw new Error(`unexpected RPC ${name}`)
        io.commandNames.push(name)
        io.commands.push(args)
        if (io.commandError && args.p_mail) return { data: null, error: { message: io.commandError } }
        const mail = args.p_mail as Row | null
        if (!mail) return { data: null, error: null }
        const document = args.p_contract_document as { documentSha256: string; templateVersionId: string } | null
        return {
          data: {
            request: {
              ok: true, request_id: 'request-1', company_id: args.p_company_id, customer_id: args.p_customer_id, contract_id: args.p_contract_id,
              recipient_email: args.p_recipient_email, channel: args.p_channel, status: 'pending_signature', expires_at: '2035-01-01T00:00:00Z',
              contract_number: 'K-1001', contract_name: 'Kvartspris', offer_reference: 'offer-1', contract_publication_version_id: 'publication-1',
              price_plan_version_id: 'price-1', legal_bundle_version_id: 'legal-1', contract_price_snapshot_id: 'snapshot-1',
            },
            communication_log_id: 'log-1', replayed: false, delivery_status: 'queued', sender_mode: 'verified_domain',
            contract_document_sha256: document?.documentSha256 ?? null, contract_template_version_id: document?.templateVersionId ?? null,
          },
          error: null,
        }
      },
    },
  }
})
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/customer-contracts/documentFacts', async (original) => ({
  ...(await original<typeof import('@/lib/customer-contracts/documentFacts')>()),
  loadContractDocumentFacts: async (input: { companyId: string; contractId: string }) => {
    const facts = io.facts as { companyId: string; contractId: string } | null
    return facts && facts.companyId === input.companyId && facts.contractId === input.contractId ? facts : null
  },
}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/contract-documents/db', () => ({
  getPublishedContractDocumentTemplate: async (companyId: string, productKey: string, kind: string) => io.templates[`${companyId}:${productKey}:${kind}`] ?? null,
}))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({ companyEmailContext: async () => ({ name: 'Testkraft Norr AB', supportEmail: 'kundservice@testkraft.example', phone: '010-123 45 67', website: 'www.testkraft.example' }) }))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: async () => {
    // The verified-sender owner's contract: an unverified sender refuses with verified_sender_required.
    if (io.senderHeld) throw Object.assign(new Error('verified_sender_required'), { code: 'verified_sender_required' })
    return { from: 'Testkraft <avtal@testkraft.example>', senderEmail: 'avtal@testkraft.example', mode: 'verified_domain', domainVerifiedAt: '2026-12-01T00:00:00Z' }
  },
}))
vi.mock('@/lib/email/emailTemplates', async (original) => ({
  ...(await original<typeof import('@/lib/email/emailTemplates')>()),
  getCompanyEmailTemplate: async () => ({
    id: 'mail-template-1', template_key: 'contract.signature_requested', name: 'Signering', subject: 'Signera ditt avtal',
    body_html: '<p><a href="{{portal_url}}">Signera</a></p>', body_text: null, language: 'sv', updated_at: '2026-12-01T00:00:00Z',
  }),
}))
vi.mock('@/lib/email/emailOutbox', () => ({
  sendContractSignatureEmailNow: async () => {
    io.emails += 1
    return io.delivery
  },
}))

import { CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT } from '@/lib/contract-documents/fields'
import { plainText, type RenderedContractDocument } from '@/lib/contract-documents/render'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { ContractTemplateSendBlockedError, prepareContractTemplateDocument } from '@/lib/customer-contracts/contractTemplateSigning'
import { contractSendFacilityStaffNotice } from '@/lib/customer-contracts/contractTemplateStaff'
import { isVerifiedSenderHeld, SIGNATURE_SENDER_HELD_MESSAGE, sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'
import { starterSource } from './helpers/contractDocumentFixtures'
import { FACTS_COMPANY_A as A, FACTS_COMPANY_B as B, syntheticFacts } from './helpers/contractTemplateFacts'

const CONTRACT = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000d1'
const UPDATED_AT = '2027-01-10T08:00:00.000Z'

function published(companyId: string, productKey: 'kvartspris' | 'fastpris', kind: 'private' | 'business') {
  const sourceText = starterSource(productKey, kind)
  return {
    templateId: `template-${companyId}`, companyId, versionId: companyId === A ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222',
    productKey, customerKind: kind, sourceText, bodySha256: sha256Hex(sourceText), title: `Startmall ${productKey}`, versionNumber: 3,
    fieldKeys: [...sourceText.matchAll(/\{\{([a-z_]+\.[a-z_]+)\}\}/g)].map((match) => match[1]),
    checkboxKeys: [], validationSha256: 'f'.repeat(64), publishedBy: null, publishedAt: '2027-01-01T00:00:00Z',
  }
}

function documentText(doc: RenderedContractDocument): string {
  return doc.blocks.map((block) => block.type === 'table'
    ? [block.header, ...block.rows].filter(Boolean).map((row) => row!.map(plainText).join(' | ')).join('\n')
    : block.type === 'paragraph' ? block.lines.map(plainText).join('\n') : '').join('\n')
}

const send = (facility?: Parameters<typeof sendOnlineContractSignatureRequest>[0]['facility']) => sendOnlineContractSignatureRequest({
  companyId: A, customerId: CUSTOMER, contractId: CONTRACT, recipientEmail: 'Kund@Exempel.example', actorUserId: 'staff-1',
  command: { id: '33333333-3333-4333-8333-333333333333', expectedRequestId: null }, facility,
})

beforeEach(() => {
  io.log.length = 0
  io.commands = []
  io.commandNames = []
  io.commandError = null
  io.emails = 0
  io.senderHeld = false
  io.delivery = { status: 'sent' }
  const facts = syntheticFacts('kvartspris', 'private')
  io.facts = { ...facts, site: { ...facts.site, facilityId: null, gridAreaId: null, priceArea: null } }
  io.templates = {
    [`${A}:kvartspris:private`]: published(A, 'kvartspris', 'private'),
    // Company B has the same product published; it must never be used for company A.
    [`${B}:kvartspris:private`]: published(B, 'kvartspris', 'private'),
  }
  io.tables = {
    customer_contracts: [
      { id: CONTRACT, company_id: A, customer_id: CUSTOMER, contract_name: 'Kvartspris', contract_number: 'K-1001', updated_at: UPDATED_AT },
      { id: CONTRACT, company_id: B, customer_id: CUSTOMER, contract_name: 'Fel bolag', contract_number: 'B-1', updated_at: '2020-01-01T00:00:00.000Z' },
    ],
    customers: [
      { id: CUSTOMER, company_id: A, full_name: 'Cecilia Exempel', company_name: null, first_name: null, last_name: null, customer_number: 'A-1' },
      { id: CUSTOMER, company_id: B, full_name: 'Fel Kund', company_name: null, first_name: null, last_name: null, customer_number: 'B-1' },
    ],
    company_email_templates: [{ id: 'mail-template-1', company_id: A, template_key: 'contract.signature_requested', language: 'sv' }],
  }
})

describe('template send flow (staff signing link)', () => {
  it('freezes the company’s own filled template on v3 without facility id, area id and price area (owner decision §11.1)', async () => {
    const result = await send()
    const frozen = io.commands[1]
    const document = frozen.p_contract_document as RenderedContractDocument
    expect(io.commands[0]).toMatchObject({ p_mail: null, p_contract_document: null, p_expected_contract_updated_at: null })
    expect(frozen.p_expected_contract_updated_at).toBe(UPDATED_AT)
    expect(document.templateVersionId).toBe('11111111-1111-4111-8111-111111111111')
    expect(document.customerName).toBe('Cecilia Exempel')
    const text = documentText(document)
    expect(text.split(CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT)).toHaveLength(4)
    expect(text).toContain('Kundvägen 2, 234 56 Provby')
    expect(result).toMatchObject({
      held: false, deliveryStatus: 'sent',
      contractDocument: { documentSha256: document.documentSha256, templateVersionId: document.templateVersionId },
      facility: { siteId: '00000000-0000-4000-8000-0000000000e1', changes: [] },
    })
    expect(io.emails).toBe(1)
    // Every contract read is company A's.
    expect(io.log.filter((read) => read.table === 'customer_contracts').every((read) =>
      read.filters.some(([op, column, value]) => op === 'eq' && column === 'company_id' && value === A))).toBe(true)
  })

  it('prints the facility values staff entered and exposes them, with the changes, for the §11 write-back', async () => {
    const result = await send({
      facilityId: '735999000000000024', gridAreaId: 'STH', priceArea: 'SE3', address: { street: null, postalCode: null, city: null },
    })
    const text = documentText(io.commands[1].p_contract_document as RenderedContractDocument)
    expect(text).toContain('735999000000000024')
    expect(text).not.toContain(CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT)
    expect(result.facility).toEqual({
      siteId: '00000000-0000-4000-8000-0000000000e1',
      values: { facilityId: '735999000000000024', gridAreaId: 'STH', priceArea: 'SE3', address: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby' } },
      changes: [
        { field: 'facilityId', stored: null, entered: '735999000000000024' },
        { field: 'gridAreaId', stored: null, entered: 'STH' },
        { field: 'priceArea', stored: null, entered: 'SE3' },
      ],
    })
    expect(contractSendFacilityStaffNotice(result.facility)).toContain('sparas inte automatiskt på anläggningen ännu')
    expect(contractSendFacilityStaffNotice({ ...result.facility!, changes: [] })).toBeNull()
  })

  it('stops the send without a link or mail when the facility postnummer is missing, with a clear message', async () => {
    const facts = io.facts as ReturnType<typeof syntheticFacts>
    io.facts = { ...facts, site: { ...facts.site, address: null, addressParts: { street: 'Kundvägen 2', postalCode: null, city: 'Provby' } } }
    const attempt = send()
    await expect(attempt).rejects.toBeInstanceOf(ContractTemplateSendBlockedError)
    await expect(send()).rejects.toThrow(/Komplettera: Anläggningsadress\. Anläggningens adress saknar postnummer\. .*hitta rätt nätägare/)
    expect(io.commands.every((command) => command.p_mail === null)).toBe(true)
    expect(io.emails).toBe(0)
  })

  it('staff can complete the missing postnummer in the send form: the send then goes through', async () => {
    const facts = io.facts as ReturnType<typeof syntheticFacts>
    io.facts = { ...facts, site: { ...facts.site, address: null, addressParts: { street: 'Kundvägen 2', postalCode: null, city: 'Provby' } } }
    const result = await send({ facilityId: null, gridAreaId: null, priceArea: null, address: { street: null, postalCode: '234 56', city: null } })
    expect(documentText(io.commands[1].p_contract_document as RenderedContractDocument)).toContain('Kundvägen 2, 234 56 Provby')
    expect(result.facility?.changes).toEqual([{ field: 'postalCode', stored: null, entered: '234 56' }])
  })

  it('reports a held invitation as held, never as sent (verified sender required)', async () => {
    io.delivery = { ok: false, held: true, error: 'verified_sender_required', status: 'held' }
    const result = await send()
    expect(result).toMatchObject({ held: true, deliveryStatus: 'held' })
    expect(isVerifiedSenderHeld({ ok: false, held: true, error: 'verified_sender_required' })).toBe(true)
    expect(isVerifiedSenderHeld({ ok: true, status: 'sent' })).toBe(false)
  })

  it('creates nothing when the company sender is not verified at send time', async () => {
    io.senderHeld = true
    await expect(send()).rejects.toThrow(SIGNATURE_SENDER_HELD_MESSAGE)
    expect(io.commands.filter((command) => command.p_mail !== null)).toHaveLength(0)
    expect(io.emails).toBe(0)
  })

  it('without a published template the existing flow is unchanged: no document is frozen', async () => {
    io.templates = { [`${B}:kvartspris:private`]: published(B, 'kvartspris', 'private') }
    const result = await send()
    expect(io.commands[1]).toMatchObject({ p_contract_document: null, p_expected_contract_updated_at: null })
    expect(result).toMatchObject({ contractDocument: null, facility: null })
  })

  it('refuses a template row of another company even if the store returned one', async () => {
    io.templates = { [`${A}:kvartspris:private`]: published(B, 'kvartspris', 'private') }
    await expect(prepareContractTemplateDocument({ companyId: A, contractId: CONTRACT })).rejects.toThrow('contract_template_company_mismatch')
    await expect(send()).rejects.toThrow('contract_template_company_mismatch')
    expect(io.commands.filter((command) => command.p_mail !== null)).toHaveLength(0)
  })

  it('business fastpris: prices excluding VAT, representative printed, ids optional', async () => {
    const facts = syntheticFacts('fastpris', 'business', { representativePersonalNumber: '198112189876' })
    io.facts = { ...facts, site: { ...facts.site, facilityId: null } }
    io.templates = { [`${A}:fastpris:business`]: published(A, 'fastpris', 'business') }
    const prepared = await prepareContractTemplateDocument({ companyId: A, contractId: CONTRACT, issuedAt: '2027-02-03T13:05:00.000Z' })
    expect(prepared.status === 'missing_values' ? prepared.missing : []).toEqual([])
    expect(prepared.status).toBe('ready')
    if (prepared.status !== 'ready') return
    const text = documentText(prepared.document)
    expect(text).toContain(CONTRACT_FACILITY_FROM_GRID_OWNER_TEXT)
    expect(text).toContain('Bertil Exempel')
    expect(text).toContain('exklusive mervärdesskatt')
    expect(prepared.expectedContractUpdatedAt).toBe(UPDATED_AT)
  })
})

describe('a sales call to a consumer: the mail carries the whole offer (lag 2005:59 2 kap. 3 a §)', () => {
  const phone = { sales_channel: 'telephone_company_initiative', customer_kind: 'consumer', call_at: '2027-01-10T09:00:00Z' } as const
  const sendAfterCall = (customer_kind: 'consumer' | 'business' = 'consumer') => sendOnlineContractSignatureRequest({
    companyId: A, customerId: CUSTOMER, contractId: CONTRACT, recipientEmail: 'kund@exempel.example', actorUserId: 'staff-1',
    command: { id: '33333333-3333-4333-8333-333333333333', expectedRequestId: null }, salesChannel: { ...phone, customer_kind },
  })
  beforeEach(() => {
    io.tables.customer_contracts[0].legal_bundle_version_id = 'bundle-a'
    io.tables.legal_bundle_versions = [{ id: 'bundle-a', company_id: A, rendered_snapshot: { schema: 'gridex_legal_bundle_v5' } }]
    io.tables.legal_bundle_version_documents = ['terms', 'withdrawal_right', 'withdrawal_form'].map((module_key, sort_order) =>
      ({ id: module_key, legal_bundle_version_id: 'bundle-a', module_key, title: module_key, rendered_body: 'Text.', unresolved_variables: [], sort_order, content_sha256: termSha(module_key, 'Text.') }))
  })

  it('sends the offer, the contract to sign and the withdrawal information in one command', async () => {
    await sendAfterCall()
    expect(io.commandNames).toEqual(['gridex_queue_customer_contract_signature_command_v3', 'gridex_queue_customer_contract_signature_command_v4'])
    const files = io.commands[1].p_offer_attachments as Array<{ filename: string; content: string; contentType: string }>
    expect(files.map((file) => file.filename)).toEqual(['anbud-elavtal.pdf', 'avtal-att-signera.pdf', 'angerratt-och-angerblankett.pdf'])
    for (const file of files) expect(Buffer.from(file.content, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    expect(String((io.commands[1].p_mail as Row).html)).toContain('bifogade PDF-filerna')
    expect(io.emails).toBe(1)
  })

  it('no offer is sent when the attachment cannot be made; staff get the reason', async () => {
    io.tables.legal_bundle_version_documents = []
    await expect(sendAfterCall()).rejects.toMatchObject({ name: 'SalesChannelError', key: 'withdrawal_information_incomplete' })
    expect(io.commands.filter((command) => command.p_mail !== null)).toEqual([])
    expect(io.emails).toBe(0)
  })

  it('a company customer gets the ordinary invitation, and a database refusal is told in plain text', async () => {
    await sendAfterCall('business')
    expect(new Set(io.commandNames)).toEqual(new Set(['gridex_queue_customer_contract_signature_command_v3']))
    io.commandError = 'sales_channel_withdrawal_information_incomplete'
    await expect(sendAfterCall('business')).rejects.toThrow(/ångerblanketten/)
  })
})
