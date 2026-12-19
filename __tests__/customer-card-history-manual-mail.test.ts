// masterplan: AVT-085
// Kundkortets dokumenthistorik visar den direkta kedjan för manuella e-postutskick
// (båda begärandetyperna): kö, mottagare, tid, kanal, syfte, exakt bilaga,
// leveransstatus och svar via stabila id:n, per avtal med låst original,
// fullmakt och giltighet. Större historik bläddras och visas som ofullständig.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerAuthorizationDocumentRow, PowerOfAttorneyRow } from '@/lib/operations/types'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  queries: [] as Array<{ table: string; columns: string; filters: string[] }>,
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  tenantRead: vi.fn(),
  gridOwner: vi.fn(),
  outbound: vi.fn(),
  switches: vi.fn(),
}))

function from(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  const labels: string[] = []
  const orders: Array<[string, boolean]> = []
  let columns = '*'
  let limit = Infinity
  let single = false
  const run = async () => {
    io.queries.push({ table, columns, filters: labels })
    let data = (io.tables[table] ?? []).filter(row => filters.every(f => f(row)))
    for (const [column, ascending] of [...orders].reverse()) {
      data = [...data].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1))
    }
    data = data.slice(0, limit)
    return { data: single ? data[0] ?? null : data, error: null }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    eq: (column: string, value: unknown) => { labels.push(`${column}=${String(value)}`); filters.push(row => String(row[column]) === String(value)); return q },
    in: (column: string, values: unknown[]) => { labels.push(`${column} in`); filters.push(row => values.map(String).includes(String(row[column]))); return q },
    or: (expression: string) => {
      labels.push(`or ${expression}`)
      const match = /^created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)$/.exec(expression)
      if (!match) throw new Error(`unsupported or ${expression}`)
      filters.push(row => String(row.created_at) < match[1] || (String(row.created_at) === match[2] && String(row.id) < match[3]))
      return q
    },
    order: (column: string, options?: { ascending?: boolean }) => { orders.push([column, options?.ascending !== false]); return q },
    limit: (n: number) => { limit = n; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard, response: null }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  assertTenantUserCanReadCompany: io.tenantRead,
}))
vi.mock('@/lib/cis/db', () => ({ listGridOwnerDataRequestsByCustomerId: io.gridOwner, listOutboundRequestsByCustomerId: io.outbound }))
vi.mock('@/lib/operations/db', () => ({ listSupplierSwitchRequestsByCustomerId: io.switches }))

import DocumentHistoryList from '@/components/admin/customers/document-card/DocumentHistoryList'
import { buildContractEvidenceSummary, manualMailAttemptsForDocument, normalizeManualMailChain } from '@/components/admin/customers/document-card/helpers'
import type { ManualMailAttempt, RelationsResponse } from '@/components/admin/customers/document-card/types'

const A = '41000000-0000-4000-8000-00000000000a'
const B = '41000000-0000-4000-8000-00000000000b'
const customerA = '41000000-0000-4000-8000-0000000000a1'
const contractA = '41000000-0000-4000-8000-0000000000c1'
const poaA = '41000000-0000-4000-8000-0000000000f1'
const docAgreement = '41000000-0000-4000-8000-0000000000d1'
const docPoa = '41000000-0000-4000-8000-0000000000d2'
const docOtherCompany = '41000000-0000-4000-8000-0000000000d9'
const reqGrid = '41000000-0000-4000-8000-000000000e01'
const reqSupplier = '41000000-0000-4000-8000-000000000e02'
const reqOther = '41000000-0000-4000-8000-000000000e09'
const out1 = '41000000-0000-4000-8000-000000000b01'
const out2 = '41000000-0000-4000-8000-000000000b02'
const out3 = '41000000-0000-4000-8000-000000000b03'
const outOther = '41000000-0000-4000-8000-000000000b09'
const uuid = (n: number) => `41000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function actAs(companyId: string, permissions = ['customers.read', 'communication.read']) {
  io.guard = { userId: `staff-of-${companyId.slice(-1)}`, companyId, roles: ['admin'], permissions, isPlatformAdmin: false }
}

function seed(auditCount = 3) {
  const attachment = { filename: 'fullmakt-GX-1.pdf', kind: 'power_of_attorney_archived_pdf', poa_id: poaA, sha256: 'a'.repeat(64), size_bytes: 1234, content_purged_at: '2026-12-10T10:00:00Z' }
  io.tables = {
    customers: [{ id: customerA, company_id: A, status: 'active' }],
    customer_authorization_documents: [
      { id: docAgreement, company_id: A, customer_id: customerA },
      { id: docPoa, company_id: A, customer_id: customerA },
      // Same customer id under another company must never be read.
      { id: docOtherCompany, company_id: B, customer_id: customerA },
    ],
    audit_logs: [
      ...Array.from({ length: auditCount }, (_, i) => ({
        id: uuid(1000 + i), company_id: A, entity_type: 'customer_authorization_document', entity_id: i % 2 ? docPoa : docAgreement,
        action: 'customer_document.preview_link_issued', metadata: {}, actor_user_id: null,
        // Two events share each timestamp to prove the cursor keeps ties.
        created_at: new Date(Date.UTC(2026, 11, 1) + Math.floor(i / 2) * 60_000).toISOString(),
      })),
      { id: uuid(9999), company_id: B, entity_type: 'customer_authorization_document', entity_id: docOtherCompany, action: 'x', created_at: '2026-12-31T00:00:00.000Z' },
    ],
    grid_owner_information_requests: [
      { id: reqGrid, company_id: A, customer_id: customerA, request_type: 'facility_lookup', case_reference: 'GX-1', poa_id: poaA, customer_contract_id: contractA, created_at: '2026-12-10T09:00:00Z' },
      { id: reqSupplier, company_id: A, customer_id: customerA, request_type: 'current_supplier_contract_information_request', case_reference: 'GX-2', poa_id: poaA, customer_contract_id: null, created_at: '2026-12-11T09:00:00Z' },
      { id: reqOther, company_id: B, customer_id: customerA, request_type: 'facility_lookup', case_reference: 'GX-9', poa_id: poaA, created_at: '2026-12-11T09:00:00Z' },
    ],
    manual_email_outbox: [
      { id: out1, company_id: A, request_id: reqGrid, status: 'sent', delivery_status: 'delivered', to_email: 'natagare@example.test', actual_recipient_email: 'kundtjanst@natagare.example.test',
        attachments: [attachment], queued_at: '2026-12-10T09:01:00Z', sent_at: '2026-12-10T09:02:00Z', delivered_at: '2026-12-10T09:03:00Z', provider_message_id: 'msg-1', created_at: '2026-12-10T09:01:00Z' },
      { id: out2, company_id: A, request_id: reqSupplier, status: 'sent', delivery_status: 'bounced', to_email: 'avtal@elhandlare.example.test',
        attachments: [{ ...attachment, filename: 'fullmakt-GX-2.pdf', sha256: 'b'.repeat(64) }], queued_at: '2026-12-11T09:01:00Z', sent_at: '2026-12-11T09:02:00Z', bounced_at: '2026-12-11T09:05:00Z',
        last_error_code: 'delivery_failed', provider_message_id: 'msg-2', created_at: '2026-12-11T09:01:00Z' },
      // Still queued: base64 content must never reach the browser.
      { id: out3, company_id: A, request_id: reqSupplier, status: 'queued', delivery_status: 'queued', to_email: 'avtal@elhandlare.example.test',
        attachments: [{ filename: 'fullmakt-GX-2.pdf', kind: 'power_of_attorney_archived_pdf', poa_id: poaA, content: 'JVBERi0xLjcgc2VjcmV0' }], queued_at: '2026-12-12T09:01:00Z', created_at: '2026-12-12T09:01:00Z' },
      { id: outOther, company_id: B, request_id: reqOther, status: 'sent', to_email: 'x@example.test', attachments: [], provider_message_id: 'msg-9', created_at: '2026-12-12T09:01:00Z' },
    ],
    communication_log_events: [
      { id: uuid(501), company_id: A, provider_message_id: 'msg-1', event_type: 'email.delivered', occurred_at: '2026-12-10T09:03:00Z' },
      { id: uuid(502), company_id: A, provider_message_id: 'msg-1', event_type: 'email.sent', occurred_at: '2026-12-10T09:02:00Z' },
      { id: uuid(503), company_id: A, provider_message_id: 'msg-2', event_type: 'email.bounced', occurred_at: '2026-12-11T09:05:00Z' },
      { id: uuid(509), company_id: B, provider_message_id: 'msg-1', event_type: 'email.complained', occurred_at: '2026-12-10T09:04:00Z' },
    ],
    manual_inbound_messages: [
      { id: uuid(601), company_id: A, request_id: reqGrid, received_at: '2026-12-10T12:00:00Z', resolution_status: 'matched', processing_state: 'parsed', body_text: 'Anläggnings-id 735...' },
      { id: uuid(609), company_id: B, request_id: reqGrid, received_at: '2026-12-10T13:00:00Z', resolution_status: 'matched' },
    ],
  }
}

async function relations(query = '') {
  const { GET } = await import('@/app/api/admin/customer-documents/relations/route')
  const response = await GET(new NextRequest(`https://ops.example.test/api/admin/customer-documents/relations?customerId=${customerA}${query}`))
  return { status: response.status, body: await response.json() as RelationsResponse & Row }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.tenantRead.mockResolvedValue(undefined)
  io.gridOwner.mockResolvedValue([])
  io.outbound.mockResolvedValue([])
  io.switches.mockResolvedValue([])
  io.queries = []
  seed()
})

describe('relations: manuella utskick i kedjan', () => {
  it('hämtar kö, leveranshändelser, svar och exakta bilagor för båda begärandetyperna i rätt bolag', async () => {
    actAs(A)
    const { status, body } = await relations()
    expect(status).toBe(200)
    const chain = body.manualMail!
    expect(chain.visible).toBe(true)
    if (!chain.visible) throw new Error('hidden')
    expect(chain.complete).toBe(true)
    expect(chain.attempts.map(a => [a.id, a.requestType, a.recipient, a.deliveryStatus])).toEqual([
      [out3, 'current_supplier_contract_information_request', 'avtal@elhandlare.example.test', 'queued'],
      [out2, 'current_supplier_contract_information_request', 'avtal@elhandlare.example.test', 'bounced'],
      [out1, 'facility_lookup', 'kundtjanst@natagare.example.test', 'delivered'],
    ])
    const delivered = chain.attempts.find(a => a.id === out1)!
    expect(delivered).toMatchObject({ channel: 'email', caseReference: 'GX-1', poaId: poaA, contractId: contractA, sentAt: '2026-12-10T09:02:00Z' })
    expect(delivered.attachments).toEqual([{ filename: 'fullmakt-GX-1.pdf', kind: 'power_of_attorney_archived_pdf', sha256: 'a'.repeat(64), sizeBytes: 1234, poaId: poaA }])
    expect(delivered.deliveryEvents.map(e => e.type)).toEqual(['email.sent', 'email.delivered'])
    expect(delivered.replies).toEqual([{ id: uuid(601), receivedAt: '2026-12-10T12:00:00Z', resolutionStatus: 'matched', processingState: 'parsed' }])
    // Minsta data och bolagsisolering.
    const json = JSON.stringify(body)
    expect(json).not.toContain('JVBERi0xLjcgc2VjcmV0')
    expect(json).not.toContain('Anläggnings-id')
    expect(json).not.toContain('email.complained')
    expect(json).not.toContain(outOther)
    expect(json).not.toContain(docOtherCompany)
    for (const q of io.queries.filter(q => q.table !== 'customers')) expect(q.filters).toContain(`company_id=${A}`)
    expect(io.gridOwner).toHaveBeenCalledWith(customerA, { companyId: A })
    expect(io.outbound).toHaveBeenCalledWith(customerA, { companyId: A })
  })

  it('utan kommunikationsbehörighet visas inga mottagare eller leveranser', async () => {
    actAs(A, ['customers.read'])
    const { body } = await relations()
    expect(body.manualMail).toEqual({ visible: false, reason: 'missing_permission' })
    expect(io.queries.map(q => q.table)).not.toContain('manual_email_outbox')
  })

  it('ett annat bolag nekas', async () => {
    actAs(B)
    const { status } = await relations()
    expect(status).toBe(403)
    expect(io.queries.map(q => q.table)).toEqual(['customers'])
  })
})

describe('relations: större historik bläddras och visas som ofullständig', () => {
  it('fler än 200 logghändelser: första sidan säger att mer finns och markören hämtar resten utan dubbletter', async () => {
    actAs(A)
    seed(205)
    const first = await relations()
    expect(first.body.documentAuditLogs).toHaveLength(200)
    expect(first.body.documentAuditPage).toMatchObject({ limit: 200, returned: 200, hasMore: true })
    const cursor = first.body.documentAuditPage!.nextCursor!
    expect(cursor).toBeTruthy()
    const second = await relations(`&view=chain&auditCursor=${encodeURIComponent(cursor)}`)
    expect(second.body.documentAuditLogs).toHaveLength(5)
    expect(second.body.documentAuditPage).toMatchObject({ returned: 5, hasMore: false, nextCursor: null })
    const ids = [...first.body.documentAuditLogs, ...second.body.documentAuditLogs].map(row => row.id)
    expect(new Set(ids).size).toBe(205)
    expect(ids).not.toContain(uuid(9999))
    // view=chain hämtar inte om de övriga relationerna.
    expect(io.gridOwner).toHaveBeenCalledTimes(1)
  })

  it('en ogiltig markör avvisas', async () => {
    actAs(A)
    expect((await relations('&auditCursor=not-a-cursor')).status).toBe(400)
  })
})

const docRow = (patch: Partial<CustomerAuthorizationDocumentRow>) => ({
  id: docPoa, company_id: A, customer_id: customerA, site_id: null, metering_point_id: null, customer_contract_id: contractA, power_of_attorney_id: poaA,
  replaced_document_id: null, document_type: 'power_of_attorney', status: 'active', title: 'Fullmakt', file_name: 'fullmakt.pdf', file_path: 'x',
  file_checksum: 'c'.repeat(64), metadata: {}, uploaded_at: '2026-12-09T10:00:00Z', created_at: '2026-12-09T10:00:00Z', updated_at: '2026-12-09T10:00:00Z', ...patch,
}) as unknown as CustomerAuthorizationDocumentRow
const poaRow = { id: poaA, customer_id: customerA, site_id: null, scope: 'supplier_switch', status: 'signed', signed_at: '2026-12-01T10:00:00Z',
  valid_from: '2026-12-01', valid_to: '2099-12-31', document_path: 'p', reference: 'FM-1', notes: null, created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z', created_by: null, updated_by: null } as unknown as PowerOfAttorneyRow

function attempts(): ManualMailAttempt[] {
  return normalizeManualMailChain({
    requests: io.tables.grid_owner_information_requests.filter(r => r.company_id === A),
    outbox: io.tables.manual_email_outbox.filter(r => r.company_id === A),
    events: io.tables.communication_log_events.filter(r => r.company_id === A),
    replies: io.tables.manual_inbound_messages.filter(r => r.company_id === A),
  })
}

describe('per avtal: låst original, fullmakt, giltighet, utdrag och försök', () => {
  it('kopplar försök till dokumentet via fullmakt eller avtal och visar senast skickade utdrag', () => {
    const agreement = docRow({ id: docAgreement, document_type: 'complete_agreement', power_of_attorney_id: null })
    const poaDoc = docRow({})
    const summary = buildContractEvidenceSummary({ documentRow: poaDoc, documents: [poaDoc, agreement], powerOfAttorney: poaRow, attempts: attempts(), now: new Date('2026-12-15T00:00:00Z') })
    expect(summary.lockedOriginal?.id).toBe(docAgreement)
    expect(summary.validity.label).toBe('Fullmakten är giltig')
    expect(summary.attempts.map(a => a.id)).toEqual([out3, out2, out1])
    expect(summary.latestExtract).toMatchObject({ attemptId: out2, filename: 'fullmakt-GX-2.pdf', sha256: 'b'.repeat(64) })
    // Ett avtalsdokument utan fullmakt får bara försöken för sitt avtal.
    expect(manualMailAttemptsForDocument(agreement, attempts()).map(a => a.id)).toEqual([out1])
  })

  it('kortet visar kedjan med mottagare, syfte, bilaga, leverans och svar, och att historiken är ofullständig', () => {
    const poaDoc = docRow({})
    const html = renderToStaticMarkup(React.createElement(DocumentHistoryList, {
      customerId: customerA, sites: [], documentsForRender: [poaDoc], powersOfAttorney: [poaRow],
      relations: {
        gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [],
        documentAuditPage: { limit: 200, returned: 200, hasMore: true, nextCursor: '2026-12-01T00:00:00.000Z|' + uuid(1) },
        manualMail: { visible: true, complete: true, attempts: attempts() },
      },
    }))
    expect(html).toContain('Avtalskedja och manuella utskick')
    expect(html).toContain('Anläggningsuppgifter från nätägaren')
    expect(html).toContain('Avtalsuppgifter från nuvarande elhandlare')
    expect(html).toContain('kundtjanst@natagare.example.test')
    expect(html).toContain('fullmakt-GX-1.pdf')
    expect(html).toContain('a'.repeat(16))
    expect(html).toContain('Levererat till mottagaren')
    expect(html).toContain('Studsade')
    expect(html).toContain('Svar mottaget')
    expect(html).toContain('Fullmakten är giltig')
    expect(html).toContain(out1)
    expect(html).toContain('Historiken är ofullständig')
    expect(html).toContain('Hämta äldre händelser')
  })

  it('utan behörighet säger kortet att utskicken inte visas', () => {
    const html = renderToStaticMarkup(React.createElement(DocumentHistoryList, {
      customerId: customerA, sites: [], documentsForRender: [docRow({})], powersOfAttorney: [poaRow],
      relations: { gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [], manualMail: { visible: false, reason: 'missing_permission' } },
    }))
    expect(html).toContain('Din roll får inte se manuella utskick')
    expect(html).not.toContain('kundtjanst@natagare.example.test')
  })
})
