// r443: prodspärrar
// De verkliga skrivvägarna mot produktionens spärrar i PGlite: varje väg faller före
// migreringen 20261222050000 och fungerar efter den.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALIGNMENT, CONTRL_HOLD, bootConstraintDatabase, pgliteSupabase, seedCustomerSite } from './helpers/r443ProductionForm'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => (holder.client as ReturnType<typeof pgliteSupabase>).from(table),
  rpc: (name: string, args: Record<string, unknown>) => (holder.client as ReturnType<typeof pgliteSupabase>).rpc(name, args),
} }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))

import { createOutboundDispatchEvent, updateOutboundRequestStatus } from '@/lib/cis/db-outbound'
import type { OutboundRequestStatus } from '@/lib/cis/types'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import type { InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'

const LIMIT = 30_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), customer = id(2), actor = id(3), request = id(10), original = id(11), switchId = id(12), site = id(13), point = id(14)
const missing: InboundEntityMatch = { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] }

let production: PGlite, aligned: PGlite, db: PGlite
const use = (target: PGlite) => { db = target; holder.client = pgliteSupabase(() => target) }
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
const attempt = async (work: () => Promise<unknown>) => {
  try { return { ok: true as const, value: await work() } } catch (error) {
    const failure = error as { code?: string; cause?: { code?: string; message?: string }; message?: string }
    return { ok: false as const, code: failure.code ?? failure.cause?.code, message: failure.cause?.message ?? failure.message }
  }
}

// Kundkopian är den som createOutboundRequest lägger i payload; produktionens guard granskar den.
const customerPayload = { customer: { id: customer, full_name: 'Test Kund', email: 'kund@example.invalid', personal_number: '190001010000' },
  site: { id: site, facility_id: '735999000000000001' }, metering_point: { id: point } }

async function seed() {
  await db.exec('truncate public.ediel_messages, public.ediel_message_events, public.outbound_requests, public.outbound_dispatch_events, public.supplier_switch_requests, public.customer_operation_tasks cascade')
  const client = pgliteSupabase(() => db)
  const write = async (table: string, row: Record<string, unknown>) => {
    const result = await (client.from(table).insert as (row: unknown) => PromiseLike<{ error: unknown }>)(row)
    expect(result.error).toBeNull()
  }
  await write('supplier_switch_requests', { id: switchId, company_id: company, customer_id: customer, site_id: site, metering_point_id: point, request_type: 'switch', status: 'queued',
    incoming_supplier_name: 'Syntetisk Elhandel AB' })
  await write('outbound_requests', { id: request, company_id: company, customer_id: customer, site_id: site, metering_point_id: point, request_type: 'supplier_switch',
    source_type: 'supplier_switch_request', source_id: switchId, status: 'sent', sent_at: '2026-12-01T08:00:00Z', channel_type: 'ediel_partner', payload: customerPayload })
  await write('ediel_messages', { id: original, company_id: company, environment: 'test', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z03',
    status: 'sent', sender_ediel_id: '12345', receiver_ediel_id: '54321', interchange_reference: 'ORIG', outbound_request_id: request, requires_contrl: true, requires_aperak: true,
    contrl_status: 'pending', aperak_status: 'pending', utilts_err_status: 'not_required', ack_due_at: '2026-12-01T08:30:00Z', message_sent_at: '2026-12-01T08:00:00Z' })
}

const contrl = (action: '1' | '4') => parseEdifactPayload(EdifactEnvelopeCodec.encode({ sender: '54321', receiver: '12345', senderQualifier: '14', receiverQualifier: '14',
  interchangeReference: `C${action}`, environment: 'test', acknowledgementRequest: false,
  messages: [{ messageReference: '1', messageTypeToken: 'CONTRL:2:2:UN:EDIEL2', businessSegments: [`UCI+ORIG+12345:14+54321:14+${action}`] }] }))
const aperak = (positive: boolean) => parseEdifactPayload(`UNA:+.? 'UNB+UNOC:3+54321:14+12345:14+261201:0900+A${positive ? 1 : 4}++23-DDQ-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++${positive ? 34 : 27}'RFF+ACW:DOC'ERC+${positive ? 100 : 42}::260'UNT+5+1'UNZ+1+A${positive ? 1 : 4}'`)
const matched: InboundEntityMatch = { status: 'matched', entityType: 'outbound_request', entityId: request, confidence: 1, reasons: [], correlatedOutboundMessageId: original,
  candidates: [{ id: request, customer_id: customer, source_type: 'supplier_switch_request', source_id: switchId, message_family: 'PRODAT', message_code: 'Z03' }] }
const receive = (parsed: ReturnType<typeof contrl>, mail: number, outboundMatch: InboundEntityMatch = matched) => attempt(() => applyCanonicalInboundAckStatusUpdate({
  companyId: company, environment: 'test', parsed, outboundMatch, meteringPointMatch: missing, inboundEmailMessageId: id(mail), receivedAt: '2026-12-01T09:00:00.000Z' }))

describe('skrivvägar mot produktionens spärrar', () => {
  beforeAll(async () => {
    production = await bootConstraintDatabase('production')
    aligned = await bootConstraintDatabase('production')
    await aligned.exec(ALIGNMENT)
    for (const target of [production, aligned]) await target.exec(CONTRL_HOLD)
    for (const target of [production, aligned]) await target.exec(seedCustomerSite({ company, customer, places: [[site, point], [id(15), id(16)]] }))
  }, LIMIT * 2)
  afterAll(async () => { await production?.close(); await aligned?.close() })
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined) })

  it.each([
    ['positiv CONTRL', contrl('1'), { contrl_status: 'accepted', syntax_check_status: 'ok', ack_outcome: 'positive' }, 'syntax_accepted'],
    ['negativ CONTRL', contrl('4'), { contrl_status: 'rejected', syntax_check_status: 'failed', ack_outcome: 'negative' }, 'syntax_rejected'],
    ['positiv APERAK', aperak(true), { aperak_status: 'accepted', functional_check_status: 'ok', ack_outcome: 'positive' }, 'application_accepted'],
    ['negativ APERAK', aperak(false), { aperak_status: 'rejected', functional_check_status: 'failed', ack_outcome: 'negative' }, 'application_rejected'],
  ] as const)('inkommande %s kan inte sparas före migreringen men sparas och tillämpas efter', async (_name, parsed, columns, requestStatus) => {
    use(production); await seed()
    expect(await receive(parsed, 100)).toMatchObject({ ok: false, code: '23514' })
    expect(await one(`select count(*)::int n from public.ediel_messages where direction = 'inbound'`)).toEqual({ n: 0 })
    expect(await one('select status from public.outbound_requests')).toEqual({ status: 'sent' })

    use(aligned); await seed()
    const negative = columns.ack_outcome === 'negative'
    expect(await receive(parsed, 100)).toMatchObject({ ok: true, value: { status: negative ? 'manual_review' : 'processed' } })
    expect(await one(`select * from public.ediel_messages where direction = 'inbound'`)).toMatchObject({ ...columns, related_message_id: null, outbound_request_id: request })
    // Utfallet står kvar på originalet; produktionens trigger nollade det tidigare.
    expect(await one(`select * from public.ediel_messages where direction = 'outbound'`)).toMatchObject(columns)
    expect(await one('select status from public.outbound_requests')).toEqual({ status: requestStatus })
    expect(await one('select status from public.supplier_switch_requests')).toEqual({ status: negative ? 'rejected' : 'queued' })
    // Den brådskande uppgiften försvann tyst: insertfelet loggas bara.
    expect(await one('select count(*)::int n from public.customer_operation_tasks')).toEqual({ n: negative ? 1 : 0 })
    if (negative) expect(await one('select priority, status from public.customer_operation_tasks')).toEqual({ priority: 'urgent', status: 'open' })
  }, LIMIT)

  it('CONTRL och sedan APERAK på samma original går igenom med kvittensfristen kvar tills källkvittensen är bevisad', async () => {
    use(aligned); await seed()
    expect(await receive(contrl('1'), 101)).toMatchObject({ ok: true })
    expect(await receive(aperak(true), 102)).toMatchObject({ ok: true })
    expect(await one(`select contrl_status, aperak_status, ack_due_at is not null due from public.ediel_messages where id = $1`, [original]))
      .toEqual({ contrl_status: 'accepted', aperak_status: 'accepted', due: true })
    // Slutlägena kräver fortfarande att fristen rensas.
    await expect(db.query(`update public.ediel_messages set contrl_status = 'received', aperak_status = 'received' where id = $1`, [original])).rejects.toMatchObject({ code: '23514' })
    await db.query(`update public.ediel_messages set contrl_status = 'received', aperak_status = 'received', ack_due_at = null where id = $1`, [original])
  }, LIMIT)

  it('en sen positiv APERAK skriver inte över en avvisning', async () => {
    use(aligned); await seed()
    expect(await receive(aperak(false), 103)).toMatchObject({ ok: true })
    expect(await receive(aperak(true), 104)).toMatchObject({ ok: true, value: { matchStatus: 'ack_outcome_conflict' } })
    expect(await one('select status from public.outbound_requests')).toEqual({ status: 'application_rejected' })
  }, LIMIT)

  it('en okopplad kvittens sparas för granskning; en utgående kvittens kräver fortfarande sin källa', async () => {
    use(production); await seed()
    expect(await receive(contrl('1'), 105, missing)).toMatchObject({ ok: false, code: '23514' })
    use(aligned); await seed()
    expect(await receive(contrl('1'), 105, missing)).toMatchObject({ ok: true, value: { matchStatus: 'ack_unmatched' } })
    await expect(db.query(`insert into public.ediel_messages(company_id, environment, direction, message_standard, message_family, message_code, status)
      values ($1, 'test', 'outbound', 'edifact', 'APERAK', 'APERAK', 'draft')`, [company])).rejects.toMatchObject({ code: '23514' })
  }, LIMIT)

  it('alla statusar i OutboundRequestStatus kan skrivas, och dispatchhändelsen med dem', async () => {
    const statuses: Record<OutboundRequestStatus, boolean> = { queued: true, prepared: true, sent: true, acknowledged: true, failed: true, cancelled: true,
      waiting_attention: false, syntax_accepted: false, syntax_rejected: false, application_accepted: false, application_rejected: false,
      functional_rejected: false, confirmed: false, business_response_received: false }
    for (const [status, allowedBefore] of Object.entries(statuses) as [OutboundRequestStatus, boolean][]) {
      const write = () => attempt(() => updateOutboundRequestStatus({ actorUserId: actor, outboundRequestId: request, status }))
      use(production); await seed()
      const before = await write()
      if (allowedBefore) expect(before, status).toMatchObject({ ok: true })
      else expect(before, status).toMatchObject({ ok: false, code: '23514' })
      use(aligned); await seed()
      expect(await write(), status).toMatchObject({ ok: true, value: { status } })
      expect(await one('select event_status from public.outbound_dispatch_events')).toEqual({ event_status: status })
    }
    await expect(db.query(`update public.outbound_requests set status = 'nagot_annat'`)).rejects.toMatchObject({ code: '23514' })
  }, LIMIT)

  it('outbound_dispatch_events: varje händelsetyp går att skriva; "unresolved" är ingen händelsetyp', async () => {
    use(aligned); await seed()
    for (const eventType of ['queued', 'prepared', 'sent', 'acknowledged', 'failed', 'cancelled'] as const) {
      await createOutboundDispatchEvent({ actorUserId: actor, outboundRequestId: request, eventType, eventStatus: eventType === 'queued' ? 'missing_route' : eventType })
    }
    expect(await one('select count(*)::int n from public.outbound_dispatch_events')).toEqual({ n: 6 })
    await expect(db.query(`insert into public.outbound_dispatch_events(outbound_request_id, event_type, event_status) values ($1, 'unresolved', 'missing_route')`, [request]))
      .rejects.toMatchObject({ code: '23514' })
  }, LIMIT)

  it('ediel_message_events: varje händelsestatus och transporthändelse går att skriva', async () => {
    use(production); await seed()
    expect(await attempt(() => createEdielMessageEvent({ actorUserId: actor, edielMessageId: original, eventType: 'provider_accepted', eventStatus: 'info' }))).toMatchObject({ ok: false, code: '23514' })
    use(aligned); await seed()
    for (const eventStatus of ['info', 'success', 'warning', 'error'] as const) await createEdielMessageEvent({ actorUserId: actor, edielMessageId: original, eventType: 'manual_note', eventStatus })
    for (const eventType of ['dispatching', 'provider_accepted', 'delivered'] as const) await createEdielMessageEvent({ actorUserId: actor, edielMessageId: original, eventType, eventStatus: 'info' })
    expect(await one('select count(*)::int n from public.ediel_message_events')).toEqual({ n: 7 })
  }, LIMIT)

  it('supplier_switch_requests: bytet kan bindas till sitt Z03 (prepared) och nyckeln återanvändas efter ett avslutat byte', async () => {
    // Automationen byter en annan anläggning än seedens öppna byte; den bär sin anläggning och mätpunkt.
    const otherSite = id(15), otherPoint = id(16)
    const bind = () => db.query(`update public.supplier_switch_requests set status = 'prepared', outbound_z03_message_id = $1 where id = $2`, [original, switchId])
    const again = () => db.query(`insert into public.supplier_switch_requests(company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, request_type, status, automation_key, automation_origin)
      values ($1, $2, $4, $5, 'Syntetisk Elhandel AB', 'switch', 'queued', $3, 'customer_operation_job')`, [company, customer, `customer_site_${otherSite}_supplier_switch`, otherSite, otherPoint])
    const close = () => db.query(`update public.supplier_switch_requests set status = 'failed' where automation_key is not null`)
    use(production); await seed()
    await expect(bind()).rejects.toMatchObject({ code: '23514' })
    await again(); await close()
    await expect(again()).rejects.toMatchObject({ code: '23505' })
    use(aligned); await seed()
    await bind(); await again()
    await expect(again()).rejects.toMatchObject({ code: '23505' })
    await close(); await again()
  }, LIMIT)

  it('grid_owner_data_requests: skaparen kan begära alla omfattningar och göra om en månad som misslyckats', async () => {
    const create = (scope: string, key: string | null) => pgliteSupabase(() => db).rpc('gridex_create_grid_owner_data_request_v1', { p_company_id: company,
      p_request: { customer_id: customer, request_scope: scope, request_payload: {}, response_payload: {}, ...(key ? { automation_key: key, automation_origin: 'document_upload' } : {}) } })
    for (const target of [production, aligned]) {
      use(target); await db.exec('truncate public.grid_owner_data_requests cascade')
      await db.query(`insert into public.customers(id, company_id) values ($1, $2) on conflict do nothing`, [customer, company])
      const failing = target === production
      expect((await create('meter_values', null)).error).toBeNull()
      for (const scope of ['metering_access', 'supplier_switch', 'partner_export', 'ediel_ack']) expect((await create(scope, null)).error?.code ?? null, scope).toBe(failing ? '23514' : null)
      expect((await create('meter_values', 'dokument:2026-11')).error).toBeNull()
      await db.query(`update public.grid_owner_data_requests set status = 'failed' where automation_key is not null`)
      expect((await create('meter_values', 'dokument:2026-11')).error?.code ?? null).toBe(failing ? '23505' : null)
    }
  }, LIMIT)

  it('ediel_inbound_cases: kodens statusar går att skriva, standardvärdet är tillåtet och dubbletten försvinner', async () => {
    use(aligned); await db.exec('truncate public.ediel_inbound_cases cascade')
    for (const [n, status] of ['pending_review', 'approved', 'rejected', 'applied', 'failed'].entries()) {
      await db.query(`insert into public.ediel_inbound_cases(company_id, ediel_message_id, case_type, message_family, message_code, status) values ($1, $2, 'unresolved', 'PRODAT', 'Z04', $3)`, [company, id(200 + n), status])
    }
    await db.query(`insert into public.ediel_inbound_cases(company_id, ediel_message_id, case_type, message_family, message_code) values ($1, $2, 'unresolved', 'PRODAT', 'Z04')`, [company, id(210)])
    expect(await one('select status from public.ediel_inbound_cases where ediel_message_id = $1', [id(210)])).toEqual({ status: 'pending_review' })
    const duplicate = () => db.query(`insert into public.ediel_inbound_cases(company_id, ediel_message_id, case_type, message_family, message_code, status) values ($1, $2, 'unresolved', 'PRODAT', 'Z04', 'pending_review')`, [company, id(210)])
    // createOrUpdateInboundProdatCase känner igen mains indexnamn och fortsätter från vinnaren.
    await expect(duplicate()).rejects.toThrow(/"ux_ediel_inbound_cases_message"/)
    use(production); await duplicate()
    await expect(duplicate()).rejects.toThrow(/"uq_ediel_inbound_cases_message"/)
  }, LIMIT)

  it('lagkravsuppgifter och avtal: SQL-ägarnas värden går att skriva', async () => {
    const writes: [string, unknown[]][] = [
      [`insert into public.customer_operation_tasks(company_id, customer_id, task_type, title, status, priority) values ($1, $2, 'grid_termination_notice', 'Anmäl', 'open', 'urgent')`, [company, customer]],
      [`insert into public.customer_operation_tasks(company_id, customer_id, task_type, title, status) values ($1, $2, 'grid_agreement_missing', 'Nätavtal', 'action_required')`, [company, customer]],
      [`insert into public.customer_operation_tasks(company_id, customer_id, task_type, title, status) values ($1, $2, 'grid_termination_notice', 'Anmäld', 'completed')`, [company, customer]],
      [`insert into public.metering_points(company_id, customer_id, site_id, metering_point_id, status) values ($1, $2, $3, '735999000000000011', 'pending_verification')`, [company, customer, site]],
      [`insert into public.metering_points(company_id, customer_id, site_id, metering_point_id, status) values ($1, $2, $3, '735999000000000012', 'closed')`, [company, customer, site]],
      [`insert into public.powers_of_attorney(company_id, customer_id, scope, status) values ($1, $2, 'supplier_switch', 'pending_verification')`, [company, customer]],
      [`insert into public.powers_of_attorney(company_id, customer_id, scope, status) values ($1, $2, 'move_out', 'signed')`, [company, customer]],
      [`insert into public.customer_contacts(company_id, customer_id, type) values ($1, $2, 'operations')`, [company, customer]],
      [`insert into public.manual_email_outbox(company_id, to_email, subject, idempotency_key, status, delivery_status) values ($1, 'a@example.invalid', 'Ämne', 'nyckel', 'delivery_uncertain', 'delivery_uncertain')`, [company]],
    ]
    for (const [sql, params] of writes) {
      use(production); await expect(db.query(sql, params), sql).rejects.toMatchObject({ code: '23514' })
      use(aligned); await db.query(sql, params)
    }
  }, LIMIT)

  it('avtalshändelsen avslutar med ended_at: ånger, leveransslut och avbruten signering', async () => {
    const contract = (status: string, reason: string | null, ended: string | null) => db.query(`insert into public.customer_contracts(company_id, customer_id, contract_name, contract_type, status, termination_reason, ended_at)
      values ($1, $2, 'Avtal', 'variable', $3, $4, $5)`, [company, customer, status, reason, ended])
    for (const reason of ['supplier_switch', 'supply_end', 'customer_withdrawal', 'customer_request']) {
      use(production); await expect(contract('terminated', reason, '2026-12-01'), reason).rejects.toMatchObject({ code: '23514' })
      use(aligned); await contract('terminated', reason, '2026-12-01')
    }
    await expect(contract('cancelled', null, null)).rejects.toMatchObject({ code: '23514' })
    use(production); await expect(contract('cancelled', null, '2026-12-01')).rejects.toMatchObject({ code: '23514' })
  }, LIMIT)
})
