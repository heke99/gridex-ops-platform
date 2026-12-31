// ediel-defect: G2-KUNDBESKED-ANNULLERING
// ediel-rule: EU-III2-2.10, EU-III2-2.3, V46-EU-R44, V46-EU-R51, V46-EU-R48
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
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, trigger: vi.fn(), tenantMail: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => io.db.client.from(table),
  rpc: async () => { throw new Error('undeclared_rpc') },
} }))
vi.mock('@/lib/tenant/emailTemplates', () => ({ queueTenantTemplateEmail: io.tenantMail }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: io.trigger }))

import { createCustomerCase, syncCustomerCaseCancellationAck } from '@/lib/customer-cases/db'
import { cancellationValidationFailedReason, customerReasonForNegativeAck, customerWithdrawalNextAction, extractAckReasonCodes } from '@/lib/customer-cases/customerCancellationNotice'
import { notifyCustomerForLifecycleEvent } from '@/lib/customer-notifications/notificationOrchestrator'
import { getCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'
import type { EdielMessageRow } from '@/lib/ediel/types'

// A negative PRODAT APERAK: ERC 42 with field pointer 209 (anläggnings-id).
const APERAK_209 = "UNA:+.? 'UNB+UNOC:3+7350000000001:14+7359999000017:14+261220:1200+REF1++23-DDQ-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+Z03+ACK1+34'RFF+ACW:Z03CREF'ERC+42'FTX+AAO++209::260+Felaktigt anl'UNT+6+1'UNZ+1+REF1'"
const REASON = 'Anläggnings-id saknades eller stämde inte med nätägarens uppgifter.'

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

function sync(outcome: 'positive' | 'negative', patch: Row = {}, ack: Row = { message_family: 'APERAK', raw_payload: APERAK_209, parsed_payload: {} }) {
  return syncCustomerCaseCancellationAck({ actorUserId: 'actor', sourceMessage: z03c(patch),
    ackMessage: { id: ACK, company_id: CO, ...ack } as unknown as EdielMessageRow,
    outcome, finalAckReached: true })
}

function jobs() { return io.db.tables.customer_operation_jobs }

beforeEach(() => {
  vi.clearAllMocks(); seed()
  io.trigger.mockResolvedValue([{ ok: true, status: 'queued' }])
  io.tenantMail.mockImplementation(async () => { throw new Error('unexpected_tenant_template_mail') })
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

  it('gives a general reason when the acknowledgement carries no known code', async () => {
    await sync('negative', {}, { message_family: 'APERAK', raw_payload: null, parsed_payload: { errorCodes: ['99'] } })
    expect((jobs()[0].payload as { payload: Row }).payload.case_message)
      .toBe('Nätägaren kunde inte godkänna annulleringen. Kontakta oss så hjälper vi dig vidare.')
  })

  it('never puts the raw ERC or field code in the customer text', async () => {
    await sync('negative')
    const text = String((jobs()[0].payload as { payload: Row }).payload.case_message)
    expect(text).not.toMatch(/\b(?:42|209|ERC|A90\d)\b/)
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
      case_message: REASON, support_email: 'kundservice@example.invalid' },
    { eventKey: 'switch.cancellation_failed' })
    expect(rendered.subject).toBe('Annulleringen av ditt leverantörsbyte kunde inte genomföras')
    expect(rendered.html).toContain(REASON)
    expect(rendered.html).toContain('Din begäran om annullering är därmed avslutad')
    expect(rendered.text).toContain('Din begäran om annullering är därmed avslutad')
  })
})

describe('ERC and A9xx codes map to plain Swedish reasons', () => {
  const reason = (ercCodes: string[], ftxCodes: string[] = [], family = 'APERAK') => customerReasonForNegativeAck({ family, ercCodes, ftxCodes })
  it.each([
    [['40'], ['107'], 'Hos nätägaren är vi inte kopplade till din anläggning, så annulleringen kunde inte registreras.'],
    [['40'], ['109'], 'Begäran saknade, eller hade fel, tidpunkt för start eller slut. Felet låg i hur begäran byggdes och inte i dina uppgifter.'],
    [['40'], ['105'], 'Nätägaren kunde inte identifiera din anläggning.'],
    [['40'], ['103'], 'Nätägaren har redan tagit emot samma begäran.'],
    [['42'], ['227'], 'Person- eller organisationsnumret stämde inte med nätägarens uppgifter.'],
    [['41'], ['209'], 'Anläggnings-id saknades eller stämde inte med nätägarens uppgifter.'],
    [['42'], ['226'], 'Referensen till det ursprungliga leverantörsbytet stämde inte med nätägarens uppgifter.'],
    [['41'], ['999'], 'En obligatorisk uppgift saknades i begäran.'],
    [['42'], [], 'En uppgift i begäran hade fel värde eller format.'],
  ])('ERC %j with %j', (erc, ftx, expected) => {
    expect(reason(erc, ftx)).toBe(expected)
  })

  it.each([[['40'], ['199']], [['77'], []], [[], []]])('unknown codes %j %j give the general text', (erc, ftx) => {
    expect(reason(erc, ftx)).toBe('Nätägaren kunde inte godkänna annulleringen. Kontakta oss så hjälper vi dig vidare.')
  })

  it('a negative CONTRL gives a technical reason', () => {
    expect(reason(['4'], [], 'CONTRL')).toBe('Begäran kunde inte tas emot av nätägaren av tekniska skäl.')
  })

  it('reads ERC and the FTX field pointer from the received APERAK', () => {
    expect(extractAckReasonCodes({ message_family: 'APERAK', raw_payload: APERAK_209, parsed_payload: {} } as unknown as EdielMessageRow))
      .toEqual({ family: 'APERAK', ercCodes: ['42'], ftxCodes: ['209'] })
  })
})

// EU 2026/855 III.2 steg 2.3: our own validation fails when the switch cannot
// be stopped. The customer gets the explicit cancellation-closed notice with a
// plain reason, never the internal staff instruction.
describe('EU 2026/855 III.2 2.3: own validation failed', () => {
  function caseInput(patch: Row = {}) {
    return { companyId: CO, customerId: CU, siteId: SI, caseType: 'withdrawal' as const, title: 'Ånger',
      agreementChannel: 'web', isDistanceAgreement: true, agreementCreatedAt: '2026-11-01T10:00:00Z',
      withdrawalRequestedAt: '2026-12-20T10:00:00Z', prodatSentAt: '2026-11-02T10:00:00Z',
      deliveryStartAt: '2027-01-15T00:00:00Z', ...patch }
  }

  it('queues the cancellation-closed notice with a plain reason when the withdrawal period has passed', async () => {
    seed([])
    await createCustomerCase(caseInput())
    const queued = jobs().filter(job => (job.payload as Row).event_type === 'supplier_switch.cancellation_failed')
    expect(queued).toHaveLength(1)
    const payload = (queued[0].payload as { payload: Row }).payload
    // Dag 14 (2026-11-15) är en söndag; fristen flyttas till måndag enligt lag (1930:173).
    expect(payload.case_message).toBe('Ångerfristen på 14 dagar gick ut 2026-11-16, och ångerrätten kan därför inte längre användas.')
    expect(String(payload.case_message)).not.toMatch(/manuell uppföljning|brytkostnad|fakturering/i)
    expect(queued[0].company_id).toBe(CO)
    // The withdrawal receipt with the internal next action is not sent instead.
    expect(io.db.tables.customer_case_events.map(event => event.event_type)).not.toContain('tenant_email_failed')
  })

  it('explains a switch too close to the start', () => {
    expect(cancellationValidationFailedReason({ withdrawal_possible: true, switch_can_be_stopped: false, withdrawal_deadline_at: '2026-12-31T00:00:00Z' }))
      .toBe('Leveransen startar så snart att leverantörsbytet inte längre kan annulleras hos nätägaren.')
  })

  it('explains a missing agreement or information date for a distance agreement', () => {
    expect(cancellationValidationFailedReason({ withdrawal_possible: false, switch_can_be_stopped: true, withdrawal_deadline_at: null,
      is_distance_agreement: false, agreement_channel: 'web' }))
      .toBe('Vi saknar uppgift om när avtalet ingicks eller när du fick information om ångerrätten, så ångerfristen kunde inte bekräftas. Kontakta oss om du har underlag, så prövar vi din ånger igen.')
  })

  it('queues the missing-date reason from a real case without agreement dates', async () => {
    seed([])
    await createCustomerCase(caseInput({ agreementCreatedAt: null }))
    const queued = jobs().filter(job => (job.payload as Row).event_type === 'supplier_switch.cancellation_failed')
    expect(String(((queued[0].payload as { payload: Row }).payload).case_message)).toContain('Vi saknar uppgift om när avtalet ingicks')
  })

  it('explains an agreement outside the withdrawal right', () => {
    expect(cancellationValidationFailedReason({ withdrawal_possible: false, switch_can_be_stopped: true, withdrawal_deadline_at: null,
      is_distance_agreement: false, agreement_channel: 'store' }))
      .toBe('Avtalet ingicks inte på distans och omfattas därför inte av ångerrätten.')
  })

  it('stays neutral when the agreement channel is unknown', () => {
    expect(cancellationValidationFailedReason({ withdrawal_possible: false, switch_can_be_stopped: true, withdrawal_deadline_at: null,
      is_distance_agreement: false, agreement_channel: null }))
      .toBe('Vi kunde inte fastställa att avtalet omfattas av ångerrätten. Kontakta oss om du har underlag, så prövar vi din ånger igen.')
  })

  it('gives customers a plain next step for every withdrawal scenario', () => {
    for (const scenario of ['before_prodat_sent', 'after_prodat_before_start', 'cannot_stop_switch', 'not_withdrawal'] as const) {
      expect(customerWithdrawalNextAction({ withdrawal_scenario: scenario })).not.toMatch(/Ediel|CONTRL|APERAK|fakturering|manuell/i)
    }
    const before = { withdrawal_scenario: 'before_prodat_sent' as const }
    expect(customerWithdrawalNextAction({ ...before, withdrawal_possible: true, metadata: { switchStop: { stopped: 1 } } })).toContain('Vi har stoppat leverantörsbytet')
    const examined = customerWithdrawalNextAction({ ...before, withdrawal_possible: false, metadata: { switchStop: { stopped: 1 } } })
    expect(examined).toContain('prövar om ångerrätten gäller')
    expect(examined).not.toContain('Du behöver inte göra något mer')
    expect(customerWithdrawalNextAction({ ...before, withdrawal_possible: true, metadata: { switchStop: { stopped: 0 } } })).not.toContain('Vi har stoppat')
    expect(customerWithdrawalNextAction({ withdrawal_scenario: 'cannot_stop_switch' })).toContain('Din begäran om annullering är avslutad')
  })
})

describe('tenant case mail never carries the internal next action', () => {
  it('sends no customer next step for a supplier_switch_aborted case', async () => {
    seed([])
    io.tenantMail.mockResolvedValue({ ok: true })
    await createCustomerCase({ companyId: CO, customerId: CU, siteId: SI, caseType: 'supplier_switch_aborted', title: 'Avbrutet byte',
      nextAction: 'Intern: kontrollera feltext och kontakta nätägare' })
    expect(io.tenantMail).toHaveBeenCalledWith('cancellation_sent', expect.objectContaining({ companyId: CO, nextAction: null }))
  })

  it('sends the plain customer step for a withdrawal before the Z03 is sent', async () => {
    seed([])
    io.tenantMail.mockResolvedValue({ ok: true })
    await createCustomerCase({ companyId: CO, customerId: CU, siteId: SI, caseType: 'withdrawal', title: 'Ånger', agreementChannel: 'web',
      isDistanceAgreement: true, agreementCreatedAt: '2026-12-10T10:00:00Z', withdrawalRequestedAt: '2026-12-12T10:00:00Z' })
    expect(io.tenantMail).toHaveBeenCalledWith('withdrawal_received', expect.objectContaining({
      nextAction: 'Vi har stoppat leverantörsbytet innan det anmäldes till nätägaren. Du behöver inte göra något mer.' }))
  })
})

// The worker rechecks the exact switch and Gridex's own check right before
// sending the step 1.5 notice. Status values are the eleven of
// supplier_switch_requests_status_check / SupplierSwitchRequestStatus.
describe('step 1.5 worker recheck', () => {
  const SW = '88888888-8888-4888-8888-888888888888'
  function run() {
    return notifyCustomerForLifecycleEvent({ companyId: CO, customerId: CU, eventType: 'supplier_switch.current_supplier_information',
      sourceEventId: `current_supplier_information:${CO}:${SW}`, siteId: SI,
      payload: { supplier_switch_request_id: SW, case_message: 'Din nuvarande elleverantör uppger att ditt avtal har bindningstid.' } })
  }
  function switchWith(status: string, patch: Row = {}) {
    io.db.tables.supplier_switch_requests = [{ id: SW, company_id: CO, customer_id: CU, request_type: 'switch', status, prodat_variant: 'L', prodat_reason: 'Z22', ...patch }]
    io.db.tables.customer_sites = [{ id: SI, company_id: CO, customer_id: CU, protected_identity: false, is_active: true }]
  }

  it.each(['draft', 'queued', 'submitted', 'accepted'])('sends for an open switch (%s)', async status => {
    switchWith(status)
    expect(await run()).toMatchObject({ queued: true, eventKey: 'switch.current_supplier_information' })
    expect(io.trigger).toHaveBeenCalledOnce()
  })

  it.each(['cancelled_before_start', 'completed', 'rejected', 'failed'])('withholds for good when the switch is %s', async status => {
    switchWith(status)
    expect(await run()).toEqual({ queued: false, eventKey: 'switch.current_supplier_information', skippedReason: 'switch_no_longer_active' })
    expect(io.trigger).not.toHaveBeenCalled()
  })

  // A rejected cancellation or a released hold returns to an open status, so
  // these are rechecked later instead of being closed.
  it.each(['cancellation_requested', 'cancellation_sent', 'manual_followup_required', 'some_future_status'])('defers while the switch is %s', async status => {
    switchWith(status)
    expect(await run()).toEqual({ queued: false, eventKey: 'switch.current_supplier_information', skippedReason: 'switch_notice_deferred' })
    expect(io.trigger).not.toHaveBeenCalled()
  })

  it.each([{ prodat_variant: 'C', prodat_reason: 'Z24' }, { request_type: 'move_in', prodat_variant: 'LK', prodat_reason: 'Z23' }])
  ('withholds for a non-normal switch %j', async patch => {
    switchWith('queued', patch)
    expect(await run()).toMatchObject({ queued: false, skippedReason: 'switch_no_longer_active' })
  })

  it('withholds for a switch of another company', async () => {
    switchWith('queued', { company_id: OTHER_CO })
    expect(await run()).toMatchObject({ queued: false, skippedReason: 'switch_no_longer_active' })
    expect(io.trigger).not.toHaveBeenCalled()
  })

  it.each([
    ['protected identity', () => { io.db.tables.customer_sites[0].protected_identity = true }],
    ['inactive site', () => { io.db.tables.customer_sites[0].is_active = false }],
    ['terminated customer', () => { io.db.tables.customers[0].status = 'terminated' }],
    ['missing customer row', () => { io.db.tables.customers = [] }],
  ])('defers while Gridex own check holds (%s)', async (_label, mutate) => {
    switchWith('queued')
    mutate()
    expect(await run()).toMatchObject({ queued: false, skippedReason: 'switch_notice_deferred' })
    expect(io.trigger).not.toHaveBeenCalled()
  })
})
