// ediel-defect: G2-KUNDBESKED-ANNULLERING
// ediel-rule: EU-III2-2.10, EU-III2-2.3, V46-EU-R44, V46-EU-R51
//
// EU 2026/855 bilaga tabell III.2 steg 2.10 (EU-III2-2.10): "Om valideringen
// misslyckas informerar den nya leverantören slutkunden och anger tydligt
// skälen/lämnar en förklaring till detta." Steg 2.3 (V46-EU-R44): "samt att
// begäran om annullering har avslutats".
//
// The real case sync, durable notification enqueue, notification worker and
// template renderer run against a synthetic in-memory database. The mail
// pipeline (triggerEmailEvent) is replaced, so nothing is sent.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from '@/__tests__/helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const CU = '22222222-2222-4222-8222-222222222222'
const SI = '33333333-3333-4333-8333-333333333333'
const CASE = '44444444-4444-4444-8444-444444444444'
const Z03C = '55555555-5555-4555-8555-555555555555'
const ACK = '66666666-6666-4666-8666-666666666666'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, trigger: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => io.db.client.from(table),
  rpc: async () => { throw new Error('undeclared_rpc') },
} }))
vi.mock('@/lib/tenant/emailTemplates', () => ({ queueTenantTemplateEmail: async () => { throw new Error('unexpected_tenant_template_mail') } }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: io.trigger }))

import { syncCustomerCaseCancellationAck } from '@/lib/customer-cases/db'
import { notifyCustomerForLifecycleEvent } from '@/lib/customer-notifications/notificationOrchestrator'
import { getCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'
import type { EdielMessageRow } from '@/lib/ediel/types'

const REASON = 'APERAK ERC 42: anläggningen saknar pågående leverantörsbyte'

function caseRow(patch: Row = {}): Row {
  return { id: CASE, company_id: CO, customer_id: CU, site_id: SI, metering_point_id: null, customer_contract_id: null,
    case_type: 'withdrawal', status: 'awaiting_external_response', cancellation_status: 'sent', cancellation_ediel_message_id: Z03C,
    metadata: {}, resolved_at: null, ...patch }
}

function seed(cases: Row[] = [caseRow()]) {
  io.db = createFakeDb({ customer_cases: cases, customer_case_events: [], audit_logs: [], customer_operation_jobs: [],
    customers: [{ id: CU, company_id: CO, email: 'kund@example.invalid', full_name: 'Testa Testsson', company_name: null, customer_number: 'K-1' }],
    companies: [{ id: CO, name: 'Syntetiska Elbolaget AB', support_email: 'kundservice@example.invalid', primary_contact_email: null,
      customer_portal_url: 'https://portal.example.invalid', branding: {} }],
    customer_sites: [], metering_points: [], customer_contracts: [], customer_supply_periods: [], company_email_templates: [] })
}

function z03c(patch: Row = {}) {
  return { id: Z03C, company_id: CO, direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', ...patch } as unknown as EdielMessageRow
}

function sync(outcome: 'positive' | 'negative', patch: Row = {}, failureReason: string | null = REASON) {
  return syncCustomerCaseCancellationAck({ actorUserId: 'actor', sourceMessage: z03c(patch),
    ackMessage: { id: ACK, company_id: CO, message_family: 'APERAK' } as unknown as EdielMessageRow,
    outcome, finalAckReached: true, failureReason })
}

function jobs() { return io.db.tables.customer_operation_jobs }

beforeEach(() => {
  vi.clearAllMocks(); seed()
  io.trigger.mockResolvedValue([{ ok: true, status: 'queued' }])
})

describe('EU 2026/855 III.2 2.10: customer notice when the Z03C does not go through', () => {
  it('queues one customer notice with the reason for a negative acknowledgement', async () => {
    await sync('negative')
    expect(jobs()).toHaveLength(1)
    expect(jobs()[0]).toMatchObject({ company_id: CO, customer_id: CU, customer_site_id: SI, job_type: 'dispatch_lifecycle_notification',
      status: 'queued', idempotency_key: `lifecycle_notification:z03c_rejected:${Z03C}:switch.cancellation_failed`,
      payload: { event_type: 'supplier_switch.cancellation_failed', source_event_id: `z03c_rejected:${Z03C}`,
        payload: { customer_case_id: CASE, cancellation_ediel_message_id: Z03C } } })
    expect(String((jobs()[0].payload as { payload: Row }).payload.case_message)).toContain(REASON)
  })

  it('is idempotent per Z03C: a repeated or second negative acknowledgement queues nothing more', async () => {
    await sync('negative')
    await sync('negative')
    expect(jobs()).toHaveLength(1)
  })

  it('gives a plain reason when the counterparty stated none', async () => {
    await sync('negative', {}, null)
    expect((jobs()[0].payload as { payload: Row }).payload.case_message).toBe('Nätägaren godkände inte annulleringen.')
  })

  it('sends nothing for a positive acknowledgement', async () => {
    await sync('positive')
    expect(jobs()).toHaveLength(0)
  })

  it('does not notify across tenants: a Z03C of another company finds no case', async () => {
    await sync('negative', { company_id: OTHER_CO })
    expect(jobs()).toHaveLength(0)
  })

  it('keeps the same Z03C id in two companies as two separate notices', async () => {
    seed([caseRow(), caseRow({ id: '77777777-7777-4777-8777-777777777777', company_id: OTHER_CO })])
    await sync('negative')
    await sync('negative', { company_id: OTHER_CO })
    expect(jobs().map(job => job.company_id).sort()).toEqual([CO, OTHER_CO].sort())
  })
})

describe('the notification worker uses the tenant mail pipeline with the new template', () => {
  it('dispatches switch.cancellation_failed once per Z03C with the reason', async () => {
    await sync('negative')
    const job = jobs()[0] as { payload: { event_type: string; source_event_id: string; payload: Row } }
    const result = await notifyCustomerForLifecycleEvent({ companyId: CO, customerId: CU, eventType: job.payload.event_type,
      sourceEventId: job.payload.source_event_id, siteId: SI, payload: job.payload.payload })
    expect(result).toMatchObject({ queued: true, eventKey: 'switch.cancellation_failed' })
    expect(io.trigger).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: CO, customerId: CU,
      eventKey: 'switch.cancellation_failed', to: 'kund@example.invalid',
      idempotencyKey: `customer_lifecycle:z03c_rejected:${Z03C}:switch.cancellation_failed`,
      variables: expect.objectContaining({ case_message: expect.stringContaining(REASON), company_name: 'Syntetiska Elbolaget AB' }) }))
  })

  it('renders a Swedish notice with the reason and that the cancellation request is closed', async () => {
    const template = await getCompanyEmailTemplate(CO, 'switch.cancellation_failed')
    expect(template).not.toBeNull()
    const rendered = renderEmailTemplate(template!, { customer_name: 'Testa Testsson', company_name: 'Syntetiska Elbolaget AB',
      case_message: `Nätägaren godkände inte annulleringen. Nätägarens besked: ${REASON}`, support_email: 'kundservice@example.invalid' },
    { eventKey: 'switch.cancellation_failed' })
    expect(rendered.subject).toBe('Annulleringen av ditt leverantörsbyte kunde inte genomföras')
    expect(rendered.html).toContain(REASON)
    expect(rendered.html).toContain('Din begäran om annullering är därmed avslutad')
    expect(rendered.text).toContain('Din begäran om annullering är därmed avslutad')
  })
})
