import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createFakeDb } from './helpers/poaMailFakeDb'
type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof createFakeDb>,
  notifyFacts: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => false),
  apply: vi.fn(),
  continuation: vi.fn(),
  facility: vi.fn(),
  multiSite: vi.fn(),
  continueMultiSite: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/inbound-mail/manualMultiSiteReply', () => ({
  applyManualMultiSiteReply: (...args: unknown[]) => io.multiSite(...args),
  continueManualMultiSiteReply: (...args: unknown[]) => io.continueMultiSite(...args),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => io.db.client.from(table),
    rpc: async (name: string, args: Row) =>
      name === 'gridex_manual_inbound_source_retired_v1' ? { data: false, error: null }
        : name === 'gridex_manual_mail_original_part_v1'
          ? { data: (io.db.tables.manual_inbound_messages.find((mail) => mail.id === args.p_message_id && mail.company_id === args.p_company_id)?.attachments as Row[] | undefined)
            ?.filter((part) => part.mimePart === args.p_mime_part) ?? null, error: null }
          : io.apply(name, args),
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/customer-operations/supplierSwitchOrchestration', () => ({
  reconcileSupplierSwitchAfterCustomerDataChange: (...args: unknown[]) => io.continuation(...args),
  notifyCustomerOfCurrentSupplierFacts: (...args: unknown[]) => io.notifyFacts(...args),
}))
vi.mock('@/lib/customer-operations/manualFacilityResponseParser', async (original) => ({
  ...(await original<typeof import('@/lib/customer-operations/manualFacilityResponseParser')>()),
  applyManualFacilityResponse: (...args: unknown[]) => io.facility(...args),
}))

import { parseMimeSource } from '@/lib/inbound-mail/manualMailboxPoller'
import { ingestManualInboundEmail } from '@/lib/inbound-mail/manualInboundIngestion'
const fromEmail = 'service@network.example'
const facilityA = '735999100000000001',
  facilityB = '735999100000000002'
const personalA = '196001010001',
  personalB = '197001010002'
const request = (suffix: string, company: string, customer: string, site: string) => ({
  id: `request-${suffix}`,
  company_id: company,
  customer_id: customer,
  customer_site_id: site,
  grid_owner_id: 'grid-a',
  case_reference: `GX-FIR-${suffix === 'a' ? 'AAAAAAAA' : 'BBBBBBBB'}`,
  recipient_email: fromEmail,
  request_type: 'facility_identifier_lookup',
  channel: 'manual_email',
  status: 'waiting_manual_response',
  metadata: {},
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-19T10:00:00Z'))
  io.db = createFakeDb({
    customers: [
      {
        id: 'customer-a',
        company_id: 'company-a',
        personal_number: personalA,
        normalized_personal_number: personalA,
        customer_number: 'K0000001',
        status: 'active',
      },
      {
        id: 'customer-b',
        company_id: 'company-b',
        personal_number: personalB,
        normalized_personal_number: personalB,
        org_number: '5560000001',
        normalized_org_number: '5560000001',
        customer_number: 'K0000002',
        status: 'active',
      },
    ],
    customer_sites: [
      {
        id: 'site-a',
        company_id: 'company-a',
        customer_id: 'customer-a',
        facility_id: facilityA,
        normalized_facility_id: facilityA,
        grid_owner_id: 'grid-a',
        is_active: true,
        status: 'active',
      },
      {
        id: 'site-b',
        company_id: 'company-b',
        customer_id: 'customer-b',
        facility_id: facilityB,
        normalized_facility_id: facilityB,
        grid_owner_id: 'grid-a',
        is_active: true,
        status: 'active',
        current_supplier_id: 'supplier-b',
      },
    ],
    grid_owner_information_requests: [
      request('a', 'company-a', 'customer-a', 'site-a'),
      request('b', 'company-b', 'customer-b', 'site-b'),
    ],
    grid_owner_contact_channels: [
      {
        id: 'grid-contact',
        company_id: null,
        grid_owner_id: 'grid-a',
        channel_type: 'facility_information_request',
        email: fromEmail,
        is_enabled: true,
        is_verified: true,
        verified_at: '2026-01-01T00:00:00Z',
      },
    ],
    grid_owners: [{ id: 'grid-a', is_active: true, platform_market_actor_id: 'actor-grid' }],
    platform_market_actors: [
      { id: 'actor-grid', status: 'active', match_status: 'verified' },
      { id: 'actor-supplier', status: 'active', match_status: 'verified' },
    ],
    platform_actor_roles: [
      { actor_id: 'actor-grid', actor_role: 'grid_owner', is_active: true },
      { actor_id: 'actor-supplier', actor_role: 'electricity_supplier', is_active: true },
    ],
    platform_actor_contacts: [
      {
        id: 'supplier-contact',
        actor_id: 'actor-supplier',
        contact_type: 'poa',
        channel: 'email',
        email: 'poa@supplier.example',
        is_verified: true,
        verified_at: '2026-01-01T00:00:00Z',
        valid_from: null,
        valid_to: null,
      },
    ],
    electricity_suppliers: [
      { id: 'supplier-b', company_id: null, platform_market_actor_id: 'actor-supplier', is_active: true },
    ],
    manual_email_outbox: [
      {
        id: 'outbox-a',
        company_id: 'company-a',
        request_id: 'request-a',
        provider_message_id: '<thread-a@example.test>',
      },
    ],
    communication_log_events: [],
    metering_points: [],
  })
})
afterEach(() => vi.useRealTimers())
it.each([false, true])(
  'A05 ingests two conflicting parts without assigning the physical mail or altering a tenant, reversed=%s',
  async (reverse) => {
    const docs = [
      'Personnummer: ' + personalA + '\nAnläggnings-ID: ' + facilityA,
      'Personnummer: ' + personalB + '\nAnläggnings-ID: ' + facilityB,
    ]
    if (reverse) docs.reverse()
    const raw = Buffer.from(
      [
        'From: ' + fromEmail,
        'Subject: Re: GX-FIR-AAAAAAAA',
        'Content-Type: multipart/mixed; boundary="m"',
        '',
        '--m',
        'Content-Type: text/plain',
        '',
        'Se bilagor.',
        ...docs.flatMap((doc) => [
          '--m',
          'Content-Type: text/plain; charset=utf-8',
          'Content-Disposition: attachment; filename="mandat.txt"',
          'Content-Transfer-Encoding: base64',
          '',
          Buffer.from(doc).toString('base64'),
        ]),
        '--m--',
        '',
      ].join('\r\n'),
    )
    const { attachments } = parseMimeSource(raw)
    expect(attachments).toHaveLength(2)
    const result = await ingestManualInboundEmail({
      mailbox: 'leverantorsbyte@gridex.se',
      fromEmail,
      subject: 'Re: GX-FIR-AAAAAAAA',
      bodyText: 'Se bilagor.',
      attachments,
      providerMessageId: '<mixed@example.invalid>',
      senderVerification: {
        version: 1,
        status: 'verified',
        method: 'dkim',
        raw_sha256: createHash('sha256').update(raw).digest('hex'),
        from_email: fromEmail,
        signing_domain: 'network.example',
        signed_headers: ['from', 'subject'],
        verified_at: new Date().toISOString(),
      },
    })
    expect(result).toMatchObject({
      resolutionStatus: 'ambiguous',
      companyId: null,
      customerId: null,
      processingState: 'needs_review',
    })
    expect(io.db.tables.manual_inbound_messages).toHaveLength(1)
    expect(io.db.tables.manual_inbound_messages[0]).toMatchObject({
      company_id: null,
      customer_id: null,
      request_id: null,
      attachments,
    })
    expect(io.apply).not.toHaveBeenCalled()
    expect(io.multiSite).not.toHaveBeenCalled()
    expect(io.facility).not.toHaveBeenCalled()
    expect(io.continuation).not.toHaveBeenCalled()
    expect(io.notifyFacts).not.toHaveBeenCalled()
    const row = io.db.tables.manual_inbound_messages[0]
    expect(row.tenant_resolution_method).toBe('canonical_document_identity')
    expect(row.correlation_evidence).toMatchObject({
      document_review_reasons: expect.arrayContaining(['document_customer_conflict']),
    })
    const id = '11111111-1111-4111-8111-111111111111'
    row.id = id // supply a UUID for the storage double
    const get = (part: number) =>
      GET(new Request('https://example.invalid'), { params: Promise.resolve({ id, part: String(part) }) })
    for (const companyId of ['company-a', 'company-b']) {
      access.mockResolvedValue({ guard: { companyId, userId: '22222222-2222-4222-8222-222222222222', isPlatformAdmin: false } })
      for (const part of [2, 3]) expect((await get(part)).status).toBe(403)
    }
    access.mockResolvedValue({ guard: { isPlatformAdmin: true, userId: id } })
    for (const i of [0, 1]) expect(await (await get(i + 2)).text()).toEqual(docs[i])
    expect((await get(4)).status).toBe(404)
    const logged = (action: string) => io.db.tables.audit_logs.filter((r) => r.action === action)
    expect(logged('mail_review_attachment_access_authorized').map((r) => r.metadata)).toEqual([2, 3].map((mimePart) => ({ mimePart })))
    // IN.16: bolagens fyra nekanden loggas med det egna bolaget och objektet, utan innehåll.
    expect(logged('access_denied').map((r) => [r.company_id, r.entity_id, r.metadata])).toEqual(
      Array.from({ length: 4 }, () => [null, id, { operation: 'read', reason: 'platform_admin_required' }]))
    expect(io.db.tables.audit_logs).toHaveLength(6)
  },
)
const access = vi.hoisted(() => vi.fn())
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: access,
  jsonError: (error: string, status: number) => Response.json({ error }, { status }),
}))
import { GET } from '@/app/api/admin/mail-review/[id]/attachments/[part]/route'
