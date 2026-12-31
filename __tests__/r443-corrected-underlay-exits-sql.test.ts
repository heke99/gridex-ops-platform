// r4456: E37, IN.17, SYS-30, GS7-06
// r443: ett underlag vars mätvärden har rättats, och där rättelsen inte är avgjord, får inte lämna
// systemet med den gamla mängden. Alla vägar ut: den köade partnerraden, statusändring direkt i
// tabellen, exportcentrets fil, fakturafilen och Capway. SQL-funktionerna, sändningen och
// nedladdningen är de verkliga; bara nätanropet, låset, behörigheten och bolagsvalet är utbytta.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, ACTOR, B, LIMIT, RUN, bootUnderlayDatabase, calculate, closeUnderlayDatabase, db, deliver, live, manual, month, next, one, own, resetUnderlays, rows, seed, service,
  tasks, underlay, uuid, whole, type Row,
} from './helpers/billingUnderlayFixture'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const scope = vi.hoisted(() => ({
  company: '', client: null as null | { from(table: string): unknown; rpc(name: string, args: Record<string, unknown>): unknown },
  /** Något som händer i en annan session precis innan appen har läst tabellen. */
  late: null as null | { table: string; run: () => Promise<unknown> },
  fault: null as null | ((target: string) => void),
}))
/** Samma fråga, men svaret väntar tills det sena har hänt. */
function delayed(query: object, run: () => Promise<unknown>): unknown {
  const proxy: unknown = new Proxy(query, { get(target, key) {
    if (key === 'then') return (ok: (value: unknown) => unknown, fail: (reason: unknown) => unknown) => run().then(() => target).then(ok, fail)
    const value = Reflect.get(target, key) as unknown
    return typeof value === 'function' ? (...args: unknown[]) => { value.apply(target, args); return proxy } : value
  } })
  return proxy
}
vi.mock('server-only', () => ({}))
// Fixturen importerar själv tjänstklienten. Klienten sätts därför först när databasen finns.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const late = scope.late
    if (late?.table !== table) return scope.client!.from(table)
    scope.late = null
    return delayed(scope.client!.from(table) as object, late.run)
  },
  rpc: (name: string, args: Record<string, unknown>) => scope.client!.rpc(name, args),
} }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/automation/locks', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/locks')>()
  return { withAutomationLock: (input: Parameters<typeof actual.withAutomationLock>[0]) =>
    input.lockKey.startsWith('billing-monthly-prepare:') ? actual.withAutomationLock(input) : (input.run as () => unknown)() }
})
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ userId: '82000000-0000-4000-8000-000000000003', permissions: ['billing_underlay.export'] }) }))
// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async (original) => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', logProtectedExportHandover: async () => undefined }))
// API-nyckeln prövas i partner-api-surface.test.ts.
vi.mock('@/lib/integrations/apiAuth', () => ({ requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'x', company_id: scope.company } }), logIntegrationApiRequest: async () => undefined }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: scope.company }) }))

const SERVICE_CLAIMS = `select set_config('request.jwt.claims', '{"role":"service_role"}', false)`
const EXITS = '20261226500000_corrected_underlay_exits'
const PERMISSIONS = [uuid(20), uuid(21), uuid(24)]
const INVOICE_RUN = uuid(22)
const REVIEW = 'billing_underlay_correction_review_required', JOURNAL = 'billing_source_correction_required'

beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120000001_billing_month_preparation_guard')
  scope.client = pgliteServiceClient(() => db, { fault: ({ target }) => scope.fault?.(target) })
  await db.exec(SERVICE_CLAIMS)
  await db.exec('grant usage on schema auth to authenticated')
  await db.exec(readMigration('20261001071000_ediel_invoice_file_copy_class_retention.sql').match(/^\s*INSERT INTO gridex_ediel_retention\.invoice_file_catalog[\s\S]*?;/m)![0])
  await applyForwardMigration(db, EXITS)
  await applyForwardMigration(db,'20270120587001_single_credit_completion')
  await applyForwardMigration(db,'20270120679285_correction_full_credit')
  await applyForwardMigration(db, '20270120657001_production_invoice_offset')
  await applyForwardMigration(db, '20270120676301_void_any_unsent_invoice_draft')
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(db, '20270120680000_estimated_consumption_billing')
  await seed('update auth.users set email_confirmed_at = now()')
  await seed(`insert into public.user_profiles(id, email, user_status) values ($1::uuid, 'staff@example.test', 'active') on conflict (id) do update set user_status = 'active'`, [ACTOR])
  await seed(`insert into public.company_memberships(company_id, user_id, membership_role, role, role_key, status, is_active) values ($1, $2, 'operations', 'member', 'operations', 'active', true) on conflict (company_id, user_id) do update set membership_role = excluded.membership_role, role = excluded.role, role_key = excluded.role_key`, [A, ACTOR])
  for (const [i, key] of ['billing_underlay.export', 'billing_underlay.write', 'partner_exports.write'].entries()) {
    await seed(`insert into public.permissions(id, key, name, is_active) values ($1, $2, 'x', true)`, [PERMISSIONS[i], key])
    await seed(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) values ($1, $2, $3, $4, 'allow', 'active', true)`, [ACTOR, A, PERMISSIONS[i], key])
  }
  await seed(`update public.companies set invoice_export_target_system = 'file_export', billing_provider_environment = 'test', invoice_export_enabled = true where id = $1`, [A])
  await seed(`insert into public.invoice_export_runs(id, company_id, provider, environment, billing_month) values ($1, $2, 'file_export', 'test', '2026-11')`, [INVOICE_RUN, A])
  await seed(`insert into public.communication_routes(company_id, route_name, route_scope, route_type, target_system, endpoint, is_active, auth_config)
    values ($1, 'Partner', 'billing_underlay', 'partner_api', 'billing_partner', 'https://partner.example.test/run', true, '{"type":"bearer","token":"synthetic"}')`, [A])
  await seed(`update public.billing_export_runs set target_system = 'billing_partner', export_format = 'json' where id = $1`, [RUN])
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(async () => {
  scope.company = A
  scope.late = scope.fault = null
  await resetUnderlays()
  await seed('delete from public.audit_logs')
  await seed('delete from public.invoice_export_files')
  await seed(`update public.billing_export_runs set rows_total = 0, status = 'draft' where id = $1`, [RUN])
})

/** Ett importerat underlag med pris. Den andra kundraden saknar mätpunkt och berörs inte av rättelsen. */
const priced = (columns: Row = {}) => manual({ billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', readiness_status: 'ready', contract_id: own.contract, contract_price_snapshot_id: own.price, ...columns })
const other = (kwh = 70) => priced({ metering_point_id: null, total_kwh: kwh })
const calculated = async () => { await deliver(whole(500)); return (await calculate([month]))[0] }
const sources: [string, () => Promise<string>, string][] = [['importen', () => priced(), REVIEW], ['det beräknade underlaget', calculated, JOURNAL]]

/** Radnyckeln som exportbyggaren sätter (lib/billing/exportCenter.ts): samma underlag och månad ger samma nyckel. */
const rowKey = (id: string) => `billing:${A}:${id}:2026-11`
const exportItem = async (id: string, exportStatus = 'not_queued', status = 'ready') => {
  await seed(`insert into public.pricing_runs(company_id, billing_underlay_id, customer_id, status) values ($1, $2, $3, 'locked')`, [A, id, own.id])
  await seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status, idempotency_key, payload_snapshot)
    select $1, $2, u.id, $4, $5, $7, $7, $6, $8, jsonb_build_object('underlay', jsonb_build_object('total_kwh', u.total_kwh)) from public.billing_underlays u where u.id = $3`, [A, RUN, id, own.contract, own.id, exportStatus, status, rowKey(id)])
  await seed('update public.billing_export_runs set rows_total = (select count(*) from public.billing_export_run_items where billing_export_run_id = $1) where id = $1', [RUN])
}
const queue = () => service<Row>('select public.gridex_queue_billing_export_run($1, $2, $3) r', [A, RUN, ACTOR])
const item = (id: string) => one<{ id: string; status: string; export_status: string; codes: string[]; last_error: string | null }>(`select id, status, export_status, last_error, array(select x ->> 'code' from jsonb_array_elements(coalesce(blocker_reasons, '[]')) x) codes from public.billing_export_run_items where billing_underlay_id = $1`, [id])
const partner = (id: string) => one<{ id: string; status: string }>('select id, status from public.partner_exports where billing_underlay_id = $1', [id])
/** Avtalet avslutas eller blir aktivt igen. Ett avslutat avtal gör att köfunktionen stoppar raden. */
const contract = (status: 'active' | 'terminated') => seed('update public.customer_contracts set status = $2 where id = $1', [own.contract, status])
/** Kör köningen medan avtalet är avslutat. Därefter är avtalet aktivt igen. */
const queueWithoutContract = async () => { await contract('terminated'); try { return await queue() } finally { await contract('active') } }
/** Kör köningen medan kundens uppgifter är begränsade (GDPR art. 18). */
const queueRestricted = async () => {
  const name = 'gridex_customer_processing_restricted_v1', args = '(uuid,uuid,text,text[])'
  await db.exec(`alter function public.${name}${args} rename to restricted_real;
    create function public.${name}(uuid,uuid,text,text[] default null) returns boolean language sql as 'select true'; grant execute on function public.${name}${args} to public`)
  try { return await queue() } finally { await db.exec(`drop function public.${name}${args}; alter function public.restricted_real${args} rename to ${name}`) }
}
/** Samma underlag i en ny körning. Med exportbyggarens nyckel går raden inte att lägga in; utan nyckel prövar köfunktionen den. */
const NEXT_RUN = uuid(0x5100)
const nextItem = async (id: string, key: string | null) => {
  await seed(`insert into public.billing_export_runs(id, company_id, period_month, target_system, rows_total) values ($1, $2, '2026-11', 'billing_partner', 1) on conflict do nothing`, [NEXT_RUN, A])
  await seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, idempotency_key) values ($1, $2, $3, $4, $5, 'ready', 'ready', $6)`, [A, NEXT_RUN, id, own.contract, own.id, key])
}
const secondRun = async (id: string) => {
  await expect(nextItem(id, rowKey(id))).rejects.toThrow('billing_export_run_items_company_idempotency_uidx')
  await nextItem(id, null)
  const result = await service<Row>('select public.gridex_queue_billing_export_run($1, $2, $3) r', [A, NEXT_RUN, ACTOR])
  return { result, item: await one<{ export_status: string; codes: string[] }>(`select export_status, array(select x ->> 'code' from jsonb_array_elements(blocker_reasons) x) codes from public.billing_export_run_items where billing_export_run_id = $1`, [NEXT_RUN]) }
}
/** Den andra körningen köar underlaget först. */
const secondRunFirst = async (id: string) => { await nextItem(id, null); return service<Row>('select public.gridex_queue_billing_export_run($1, $2, $3) r', [A, NEXT_RUN, ACTOR]) }
const ALREADY_ACTIVE = { result: expect.objectContaining({ queued: 0, blocked: 1 }), item: { export_status: 'blocked', codes: ['billing_export_already_active'] } }
afterEach(async () => { for (const [table, column] of [['billing_export_run_items', 'billing_export_run_id'], ['billing_export_runs', 'id']]) await seed(`delete from public.${table} where ${column} = $1`, [NEXT_RUN]) })
/** Samma åtkomst som en inloggad användare har genom PostgREST. */
const signedIn = async (sql: string, params: unknown[] = []) => {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'authenticated', sub: ACTOR })])
  await db.exec('begin; set local row_security = on; set local role authenticated')
  try { const result = await db.query(sql, params); await db.exec('commit'); return result.affectedRows } catch (error) { await db.exec('rollback'); throw error }
  finally { await db.exec(SERVICE_CLAIMS) }
}

let keys: (string | undefined)[] = []
/** Kör den verkliga sändningen till fakturapartnern; bara nätanropet är utbytt. */
const send = async (respond: (sent: string[]) => Response | Promise<Response>) => {
  const bodies: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init: { body: string; headers: HeadersInit }) => { bodies.push(init.body); keys.push(new Headers(init.headers).get('idempotency-key') ?? undefined); return respond((JSON.parse(init.body).rows as Row[]).map((row) => String(row.exportRunItemId))) })
  try {
    const { sendBillingExportRunToPartnerApi } = await import('@/lib/billing/exportCenter')
    return { result: await sendBillingExportRunToPartnerApi({ companyId: A, actorUserId: ACTOR, exportRunId: RUN }).catch((error: Error) => error), bodies }
  } finally { vi.unstubAllGlobals() }
}
const acceptAll = (sent: string[]) => Response.json({ accepted_ids: sent })
const timeout = () => { throw Error('timeout') }
/** Partnern avvisar en rad och tar emot de andra. */
const rejecting = (id: string) => async (sent: string[]) => {
  const refused = (await item(id)).id
  return Response.json({ accepted_ids: sent.filter((each) => each !== refused), rejected: [{ id: refused, error: 'Kunden är okänd' }] })
}
const sentRows = (body: string) => (JSON.parse(body).rows as Row[]).map((row) => row.exportRunItemId)
const retry = (actor: string | null = ACTOR) => service<{ reopened: number; heldRejected: number }>('select public.gridex_prepare_billing_export_retry($1, $2, $3) r', [A, RUN, actor])

/** En behörig persons beslut om en rad som partnern har avvisat. */
const settle = async (id: string, action: 'release' | 'cancel', checked = false, { company = A, actor = ACTOR, reason = 'Partnern har fått kunden' } = {}) =>
  service<Row>('select public.gridex_settle_rejected_partner_export_v1($1, $2, $3, $4, $5, $6) r', [company, (await partner(id)).id, actor, action, reason, checked])
type Release = { count: number; uncertainExports: number; releasedPricingRuns: number; remainingHold: string | null }
/** Åtgärden hör till underlagets uppgift. Utan uppgift skickas ett okänt id. */
const taskOf = async (id: string) => (await rows<{ id: string }>(`select id from public.customer_operation_tasks where metadata ->> 'billingUnderlayId' = $1 order by created_at desc limit 1`, [id]))[0]?.id ?? uuid(0x9998)
const release = async (id: string, action: 'void_draft' | 'cancel_export' | 'release_price', checked = false, company = A, actor = ACTOR, task?: string) =>
  service<Release>('select public.gridex_release_corrected_underlay_v1($1, $2, $3, $4, $5, $6, $7) r', [company, task ?? await taskOf(id), id, actor, action, 'Mätvärdena är rättade', checked])
const hold = (id: string) => one<{ v: string | null }>('select gridex_billing_source.underlay_finance_hold_v1($1, $2) v', [A, id]).then((row) => row.v)
const exitsFor = (id: string, company = A) => service<Row>('select public.gridex_corrected_underlay_exits_v1($1, $2) r', [company, [id]])
const audit = (action: string) => rows<{ actor: string; old: Row; new: Row; metadata: Row }>(`select actor_user_id actor, old_values old, new_values new, metadata from public.audit_logs where action = $1`, [`billing_underlay_correction.${action}`])
/** Månaden räknas om och bara den rättade mängden är kvar. */
const recalculated = async (old: string, kwh: number) => {
  const [ready] = await calculate([month])
  expect((await live()).filter((row) => row.id === ready)).toMatchObject([{ kwh }])
  expect(await underlay(old)).toMatchObject({ status: 'failed', billing_block_reason: 'billing_underlay_replaced' })
  expect(await tasks()).toMatchObject([{ status: 'done' }])
  return ready
}

describe('1. en rad som köats före rättelsen skickas inte', () => {
  it.each(sources)('%s stoppas ensam och den friska raden skickas', async (_name, create, code) => {
    const id = await create()
    const healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    expect(await queue()).toMatchObject({ queued: 2 })
    await deliver(whole(11))
    const { result, bodies } = await send(acceptAll)
    expect(result).toMatchObject({ sent: true })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toContain((await item(healthy)).id)
    expect(bodies[0]).not.toContain((await item(id)).id)
    expect(await item(healthy)).toMatchObject({ export_status: 'sent' })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: [code] })
    // Partnerraden blir inte kvar i kön, men räknas som export tills en person har avbrutit den:
    // ett tidigare försök kan ha nått partnern utan att svaret sparades.
    expect(await partner(id)).toMatchObject({ status: 'failed' })
  }, LIMIT)

  it('stoppet före sändningen gäller bara det egna bolagets körning och kan inte anropas av en inloggad', async () => {
    const call = (company: string) => service('select public.gridex_hold_corrected_billing_export_items_v1($1, $2, $3) r', [company, RUN, ACTOR])
    await expect(call(B)).rejects.toThrow('billing_export_run_not_found')
    expect(await call(A)).toEqual({ heldItemIds: [], correctedItemIds: [], cancelledItemIds: [], duplicateItemIds: [] })
    await expect(signedIn('select public.gridex_hold_corrected_billing_export_items_v1($1, $2, $3)', [A, RUN, ACTOR])).rejects.toThrow('permission denied')
  }, LIMIT)

  it('en körning med enbart rättade rader skickar ingenting', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await deliver(whole(11))
    const { result, bodies } = await send(acceptAll)
    expect(result).toBeInstanceOf(Error)
    expect(bodies).toEqual([])
    expect(await item(id)).toMatchObject({ export_status: 'blocked' })
  }, LIMIT)

  it('en rad som är stoppad av ett annat skäl stoppar fortfarande hela körningen', async () => {
    const healthy = await other(), broken = await other(80)
    await exportItem(healthy)
    await exportItem(broken, 'blocked', 'blocked')
    const { result, bodies } = await send(acceptAll)
    expect(String(result)).toContain('blockerade eller inkonsekventa')
    expect(bodies).toEqual([])
  }, LIMIT)

  it.each(sources)('%s: den stoppade exporten avbryts, månaden räknas om och en ny export bär den rättade mängden', async (_name, create, code) => {
    const id = await create(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    await queue()
    await deliver(whole(11))
    await send(acceptAll)
    expect(await hold(id)).toBe('exported')
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 1, uncertainExports: 1, lockedPrices: 0 } })
    const stopped = await item(id)
    // Tvekan om ett tidigare försök nått partnern måste intygas av personen.
    await expect(release(id, 'cancel_export')).rejects.toThrow('corrected_export_confirmation_required')
    expect(await partner(id)).toMatchObject({ status: 'failed' })
    expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, uncertainExports: 1, releasedPricingRuns: 1, remainingHold: null })
    expect(await one(`select status, metadata -> 'correctedCancellation' ->> 'deliveryUncertain' uncertain, metadata -> 'correctedCancellation' ->> 'partnerCheckedBy' checked, failure_reason is not null kept from public.partner_exports where billing_underlay_id = $1`, [id]))
      .toEqual({ status: 'cancelled', uncertain: 'true', checked: ACTOR, kept: true })
    expect(await audit('export_cancelled')).toMatchObject([{ actor: ACTOR, new: { reason: 'Mätvärdena är rättade' }, metadata: { billingUnderlayId: id, correction: code, deliveryUncertain: true, partnerCheckConfirmed: true } }])
    expect((await tasks())[0].description).toContain('Beräkna månadens underlag på nytt')
    // Den gamla raden kan varken skickas, släppas eller avbrytas igen.
    await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_release_not_applicable')
    await expect(signedIn(`update public.billing_export_run_items set status = 'ready', export_status = 'not_queued' where id = $1`, [stopped.id])).rejects.toThrow('corrected_export_cancelled')
    expect(await exitsFor(id)).toEqual({})

    const ready = await recalculated(id, 11)
    await exportItem(ready)
    await queue()
    const again = await send(acceptAll)
    expect(again.result).toMatchObject({ sent: true })
    expect(again.bodies).toHaveLength(1)
    expect((JSON.parse(again.bodies[0]).rows as Row[]).map((row) => row.exportRunItemId)).toEqual([(await item(ready)).id])
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked' })
    expect(await rows(`select billing_underlay_id id from public.billing_export_run_items where export_status in ('sent', 'acknowledged') and billing_underlay_id in ($1, $2)`, [id, ready])).toEqual([{ id: ready }])
  }, LIMIT)

  it('en rad som partnern har avvisat och som sedan rättas kan också avbrytas', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await service('select public.gridex_apply_billing_export_partner_result($1, $2, $3, $4) r', [A, RUN, [], JSON.stringify([{ id: (await item(id)).id, reason: 'Avvisad' }])])
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 0 })
    expect(await item(id)).toMatchObject({ status: 'blocked', codes: [REVIEW] })
    expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, remainingHold: null })
    await recalculated(id, 11)
  }, LIMIT)

  it('en rad som stoppats i kön utan partnerrad avbryts utan intyg', async () => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 0 })
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 1, uncertainExports: 0, lockedPrices: 0 } })
    expect(await release(id, 'cancel_export')).toMatchObject({ count: 1, uncertainExports: 0, remainingHold: null })
    expect(await audit('export_cancelled')).toMatchObject([{ metadata: { deliveryUncertain: false, partnerCheckConfirmed: false } }])
    await recalculated(id, 11)
  }, LIMIT)

  it.each(['queued_at = now()', 'retry_count = 1', 'last_partner_response_at = now()'])('intyget krävs för en stoppad rad utan partnerrad när %s visar ett försök', async (trace) => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    await queue()
    await seed(`update public.billing_export_run_items set ${trace} where billing_underlay_id = $1`, [id])
    expect(await exitsFor(id)).toMatchObject({ [id]: { exports: 1, uncertainExports: 1 } })
    await expect(release(id, 'cancel_export')).rejects.toThrow('corrected_export_confirmation_required')
    expect(await release(id, 'cancel_export', true)).toMatchObject({ uncertainExports: 1 })
  }, LIMIT)

  it.each([
    ['kvitterad partnerrad', `update public.partner_exports set status = 'acknowledged', acknowledged_at = now() where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['partnerrad med sändningstid', `update public.partner_exports set sent_at = now() where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['kvitterad exportrad', `update public.billing_export_run_items set acknowledged_at = now() where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['exportrad som partnern har godtagit', `update public.billing_export_run_items set partner_result_type = 'accepted' where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['exportrad med sändningstid', `update public.billing_export_run_items set sent_at = now() where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['exportrad vars partnerrad saknas', `delete from public.partner_exports where billing_underlay_id = $1`, 'corrected_export_delivered'],
    ['partnerrad som fortfarande är köad', `update public.partner_exports set status = 'queued' where billing_underlay_id = $1`, 'corrected_export_in_progress'],
    ['aldrig köad rad som är stoppad av ett annat skäl', `update public.billing_export_run_items set partner_export_id = null, blocker_reasons = '[{"code":"other"}]' where billing_underlay_id = $1`, 'corrected_release_not_applicable'],
  ])('%s kan inte avbrytas', async (_name, change, error) => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await deliver(whole(11))
    await send(acceptAll)
    await seed(change, [id])
    await expect(release(id, 'cancel_export', true)).rejects.toThrow(error)
    expect(await audit('export_cancelled')).toEqual([])
    expect(await one(`select status from public.pricing_runs where billing_underlay_id = $1`, [id])).toEqual({ status: 'locked' })
  }, LIMIT)

  it.each<[string, () => Promise<unknown>, Row, string]>([
    ['stoppats för att avtalet avslutats', queueWithoutContract, { status: 'blocked', export_status: 'blocked', codes: ['canonical_export_readiness_failed'] }, 'failed'],
    ['hålls av kundens begränsning (GDPR)', queueRestricted, { status: 'ready', export_status: 'restricted_review' }, 'restricted_review'],
    ['hållits av kundens begränsning (GDPR) och sedan stoppats', async () => { await queueRestricted(); await queueWithoutContract() }, { status: 'blocked', export_status: 'blocked' }, 'failed'],
  ])('en köad rad som sedan %s kan avbrytas med intyg när mängden rättas', async (_name, stop, expected, partnerStatus) => {
    const id = await priced()
    await exportItem(id)
    expect(await queue()).toMatchObject({ queued: 1 })
    await stop()
    expect(await item(id)).toMatchObject(expected)
    expect(await partner(id)).toMatchObject({ status: partnerStatus })
    await deliver(whole(11))
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 1, uncertainExports: 1, lockedPrices: 0 } })
    await expect(release(id, 'cancel_export')).rejects.toThrow('corrected_export_confirmation_required')
    expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, uncertainExports: 1, remainingHold: null })
    expect(await partner(id)).toMatchObject({ status: 'cancelled' })
    await recalculated(id, 11)
  }, LIMIT)

  it('en rad som hålls av kundens begränsning (GDPR) och sedan stoppas av rättelsen kan också avbrytas', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await queueRestricted()
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 0, blocked: 1 })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: [REVIEW] })
    expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, remainingHold: null })
  }, LIMIT)

  it('exporten kan inte avbrytas när fakturan är registrerad för Capway', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await deliver(whole(11))
    await send(acceptAll)
    await seed(`update public.pricing_runs set status = 'superseded' where billing_underlay_id = $1`, [id])
    await capwayEntry(await invoiceItem(id, { provider: 'capway_aptic' }))
    try {
      await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_export_capway')
      expect(await partner(id)).toMatchObject({ status: 'failed' })
    } finally { await seed('delete from gridex_capway_dispatch.entries') }
  }, LIMIT)

  it('avbrottet kräver behörighet, rätt bolag och en öppen rättelse', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_release_not_found')
    await deliver(whole(11))
    await send(acceptAll)
    await expect(release(id, 'cancel_export', true, B)).rejects.toThrow('billing_correction_decision_forbidden')
    await expect(release(id, 'cancel_export', true, A, uuid(0x9999))).rejects.toThrow('billing_correction_decision_forbidden')
    await expect(signedIn('select public.gridex_release_corrected_underlay_v1($1, $2, $2, $3, $4, $5, true)', [A, id, ACTOR, 'cancel_export', 'Mätvärdena är rättade'])).rejects.toThrow('permission denied')
    expect(await exitsFor(id, B)).toEqual({})
    await expect(signedIn('select public.gridex_corrected_underlay_exits_v1($1, $2)', [A, [id]])).rejects.toThrow('permission denied')
    expect(await partner(id)).toMatchObject({ status: 'failed' })
  }, LIMIT)

  it('sändningens nyckel följer innehållet: samma rader och samma innehåll ger samma nyckel, nytt innehåll en ny', async () => {
    const [first, second] = [await priced(), await other()]
    const again = async (respond: Parameters<typeof send>[0]) => { await retry(null); await queue(); return send(respond) }
    keys = []
    for (const each of [first, second]) await exportItem(each)
    const { bodies } = await send(timeout)
    expect((await again(timeout)).bodies).toEqual(bodies)
    expect(keys[0]).toMatch(/^billing-export:/)
    expect(keys[1]).toBe(keys[0])
    // Ordningen bland raderna är inget nytt innehåll.
    await seed(`update public.billing_export_run_items set created_at = created_at + interval '1 minute' where billing_underlay_id = $1`, [first])
    await again(timeout)
    expect(keys[2]).toBe(keys[0])
    // Samma rad med en annan mängd är ett nytt innehåll, och färre rader också.
    await seed(`update public.billing_export_run_items set payload_snapshot = jsonb_set(payload_snapshot, '{underlay,total_kwh}', '71') where billing_underlay_id = $1`, [second])
    await again(rejecting(second))
    await settle(second, 'release')
    await queue()
    await send(acceptAll)
    expect(keys).toHaveLength(5)
    expect(new Set(keys).size).toBe(3)
    expect(keys[3]).not.toBe(keys[0])
  }, LIMIT)
})

describe('1b. rättelsen kommer medan sändningen pågår', () => {
  it.each(sources)('%s rättas efter att sändningen har läst raderna: bara den friska raden skickas', async (_name, create, code) => {
    const id = await create(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    scope.late = { table: 'communication_routes', run: () => deliver(whole(11)) }
    const { result, bodies } = await send(acceptAll)
    expect(result).toMatchObject({ sent: true })
    expect(bodies.map(sentRows)).toEqual([[(await item(healthy)).id]])
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: [code] })
  }, LIMIT)

  it('en rättelse som bara står i E66-hålet stoppar raden redan vid köningen', async () => {
    const id = await priced(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    await seed(`insert into gridex_e66_intake.mixed_billing_correction_holds(underlay_id, company_id, previous_normalized_value_id, new_normalized_value_id, prior_source_id, new_source_id, underlay_fingerprint)
      values ($1, $2, $1, $1, $1, $1, repeat('a', 64))`, [id, A])
    try {
      const { bodies } = await send(acceptAll)
      expect(bodies.map(sentRows)).toEqual([[(await item(healthy)).id]])
      expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: [JOURNAL] })
      expect(await rows('select id from public.partner_exports where billing_underlay_id = $1', [id])).toEqual([])
    } finally { await seed('delete from gridex_e66_intake.mixed_billing_correction_holds') }
  }, LIMIT)

  // Att en rättelse som ännu inte är sparad håller underlagets rad låst kräver två sessioner och prövas mot Postgres.
  it('går underlaget inte att låsa skickas inget, och raden skickas vid nästa försök', async () => {
    const id = await priced()
    await exportItem(id)
    scope.fault = (target) => { if (target === 'gridex_hold_corrected_billing_export_items_v1') throw Object.assign(Error('invoice_correction_source_busy'), { code: '55P03' }) }
    const refused = await send(acceptAll)
    expect([refused.bodies, (refused.result as unknown as Error).message]).toEqual([[], 'invoice_correction_source_busy'])
    expect(await item(id)).toMatchObject({ status: 'ready', export_status: 'queued' })
    scope.fault = null
    expect((await send(acceptAll)).result).toMatchObject({ sent: true })
  }, LIMIT)

  it('rättas mängden medan partnern svarar sparas det verkliga kvittot, och exporten kan inte avbrytas', async () => {
    const id = await priced()
    await exportItem(id)
    const { result } = await send(async (sent) => { await deliver(whole(11)); return acceptAll(sent) })
    expect(result).toMatchObject({ sent: true })
    expect(await item(id)).toMatchObject({ export_status: 'sent' })
    expect(await exitsFor(id)).toEqual({})
    await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_release_not_applicable')
  }, LIMIT)

  const lock = (ttl: string) => seed(`insert into public.automation_locks(lock_key, company_id, lock_token, expires_at) values ($1, $2, gen_random_uuid(), now() + $3::interval)`, [`billing-partner-export:${A}:${RUN}`, A, ttl])
  const states: [string, number, (id: string) => Promise<unknown>][] = [
    ['aldrig köad', 0, async () => undefined],
    ['köad, men sändningen gjordes aldrig', 1, () => queue()],
    ['avvisad av partnern', 1, (id) => send(rejecting(id))],
    ['avvisad och redan släppt för ett nytt försök', 1, async (id) => { await send(rejecting(id)); await settle(id, 'release') }],
    ['osäker efter timeout', 1, () => send(timeout)],
  ]
  it.each(states)('en rad som är %s när mängden rättas kan avbrytas, och bara den rättade mängden skickas sedan', async (_name, uncertain, reach) => {
    const id = await priced()
    await exportItem(id)
    await reach(id)
    await deliver(whole(11))
    expect(await hold(id)).toBe('exported')
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 1, uncertainExports: uncertain, lockedPrices: 0 } })
    if (uncertain) await expect(release(id, 'cancel_export')).rejects.toThrow('corrected_export_confirmation_required')
    expect(await release(id, 'cancel_export', uncertain === 1)).toMatchObject({ count: 1, uncertainExports: uncertain, remainingHold: null })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: [REVIEW] })
    expect((await rows<{ status: string }>('select status from public.partner_exports')).map((row) => row.status)).toEqual(uncertain ? ['cancelled'] : [])
    expect(await exitsFor(id)).toEqual({})
    const ready = await recalculated(id, 11)
    await exportItem(ready)
    const { bodies } = await send(acceptAll)
    expect(bodies.map(sentRows)).toEqual([[(await item(ready)).id]])
  }, LIMIT)

  it('en köad rad kan inte avbrytas medan en sändning arbetar med körningen', async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await deliver(whole(11))
    try {
      await lock('1 minute')
      await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_export_in_progress')
      expect(await item(id)).toMatchObject({ export_status: 'queued' })
      await seed('delete from public.automation_locks')
      await lock('-1 minute')
      expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, uncertainExports: 1 })
    } finally { await seed('delete from public.automation_locks') }
  }, LIMIT)

  it('fakturautkastets spegling avbryts inte som en export', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await seed(`insert into public.billing_export_run_items(id, company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status) values ($1, $2, $3, $4, $5, $6, 'ready', 'ready', 'not_queued')`, [invoice, A, RUN, id, own.contract, own.id])
    await deliver(whole(11))
    expect(await exitsFor(id)).toMatchObject({ [id]: { drafts: 1, exports: 0 } })
    await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_release_not_applicable')
    expect(await release(id, 'void_draft')).toMatchObject({ count: 1, remainingHold: null })
  }, LIMIT)
})

describe('1c. en rad som partnern har avvisat får en väg vidare', () => {
  const settled = (action: string) => rows<Row>(`select actor_user_id actor, entity_id entity, new_values new, metadata from public.audit_logs where action = $1`, [`partner_export.${action}`])
  /** Partnern avvisar den ena raden och tar emot den andra. */
  const rejected = async () => {
    const id = await priced(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    const { bodies } = await send(rejecting(id))
    expect(await item(id)).toMatchObject({ status: 'ready_for_retry', export_status: 'failed' })
    expect(await item(healthy)).toMatchObject({ export_status: 'sent' })
    return { id, healthy, first: (JSON.parse(bodies[0]).rows as Row[]).find((row) => row.billingUnderlayId === id)! }
  }

  it('raden skickas inte igen förrän en behörig person har släppt den, och då som samma rad', async () => {
    const { id, first } = await rejected()
    expect(await queue()).toMatchObject({ queued: 0 })
    expect((await send(acceptAll)).bodies).toEqual([])
    expect(await settle(id, 'release')).toMatchObject({ action: 'release' })
    expect(await settled('rejection_released')).toMatchObject([{ actor: ACTOR, entity: (await item(id)).id, new: { reason: 'Partnern har fått kunden' }, metadata: { billingUnderlayId: id, rejection: 'Kunden är okänd' } }])
    await expect(settle(id, 'release')).rejects.toThrow('rejected_export_not_applicable')
    const { bodies } = await send(acceptAll)
    // Radens egen nyckel är densamma, så partnern kan känna igen den.
    expect(JSON.parse(bodies[0]).rows).toMatchObject([{ exportRunItemId: first.exportRunItemId, idempotencyKey: first.idempotencyKey }])
    expect(await item(id)).toMatchObject({ export_status: 'sent' })
    await expect(settle(id, 'cancel', true)).rejects.toThrow('rejected_export_delivered')
  }, LIMIT)

  it('en makulerad rad skickas aldrig igen och stoppar inte resten; radens nyckel är upptagen i en ny körning för månaden', async () => {
    const { id } = await rejected()
    expect(await settle(id, 'cancel')).toMatchObject({ action: 'cancel', deliveryUncertain: false })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: ['partner_rejection_cancelled'] })
    expect(await partner(id)).toMatchObject({ status: 'cancelled' })
    expect(await settled('rejection_cancelled')).toMatchObject([{ actor: ACTOR, metadata: { billingUnderlayId: id, deliveryUncertain: false } }])
    expect(await rows('select kind, delivery_uncertain from gridex_billing_source.corrected_exits where underlay_id = $1', [id])).toEqual([{ kind: 'export_cancelled', delivery_uncertain: false }])
    await expect(service(`update public.billing_export_run_items set status = 'ready', export_status = 'not_queued' where billing_underlay_id = $1 returning to_jsonb(id) r`, [id])).rejects.toThrow('corrected_export_cancelled')
    // Mängden är rätt, så priset ligger kvar låst.
    expect(await hold(id)).toBe('locked')
    // Resten av körningen kan fortfarande skickas.
    const late = await other(90)
    await exportItem(late)
    expect((await send(acceptAll)).bodies.map(sentRows)).toEqual([[(await item(late)).id]])
    // Exportbyggarens nyckel nekas; bara en rad utan den kan köas. Makuleringen i sig håller inte underlaget.
    expect(await secondRun(id)).toMatchObject({ result: { queued: 1 }, item: { export_status: 'queued' } })
  }, LIMIT)

  it.each<[string, (id: string) => Promise<unknown>]>([
    ['skickad', async () => undefined],
    ['släppt för ny sändning', async (id) => settle(id, 'release')],
    ['osäker efter timeout', async (id) => { await settle(id, 'release'); await send(timeout) }],
  ])('samma underlag kan inte skickas i en annan körning när en rad redan är %s', async (name, reach) => {
    const { id, healthy } = await rejected()
    await reach(id)
    expect(await secondRun(name === 'skickad' ? healthy : id)).toEqual(ALREADY_ACTIVE)
  }, LIMIT)

  it('en rad som kan ha nått partnern och sedan stoppats hindrar samma underlag i en annan körning tills den är makulerad med intyg', async () => {
    const id = await priced()
    await exportItem(id)
    expect((await send(timeout)).bodies).toHaveLength(1)
    await retry()
    expect(await queueWithoutContract()).toMatchObject({ queued: 0, blocked: 1 })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked', codes: ['canonical_export_readiness_failed'] })
    expect(await secondRun(id)).toEqual(ALREADY_ACTIVE)
    await expect(settle(id, 'release')).rejects.toThrow('rejected_export_not_applicable')
    await expect(settle(id, 'cancel')).rejects.toThrow('rejected_export_confirmation_required')
    expect(await settle(id, 'cancel', true)).toMatchObject({ deliveryUncertain: true })
    await expect(settle(id, 'cancel', true)).rejects.toThrow('rejected_export_not_applicable')
    await seed('delete from public.billing_export_run_items where billing_export_run_id = $1', [NEXT_RUN])
    expect(await secondRun(id)).toMatchObject({ result: { queued: 1 }, item: { export_status: 'queued' } })
  }, LIMIT)

  it('en export vars rad är borttagen hindrar samma underlag i en annan körning, men en handgjord som aldrig skickats gör det inte', async () => {
    const id = await priced()
    await exportItem(id)
    await send(timeout)
    for (const table of ['billing_export_run_items', 'pricing_runs']) await seed(`delete from public.${table} where billing_underlay_id = $1`, [id])
    await exportItem(id)
    expect(await queue()).toMatchObject({ queued: 0, blocked: 1 })
    expect(await item(id)).toMatchObject({ codes: ['billing_export_already_active'] })
    const manual = await other()
    await seed(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, export_kind, target_system, status, adapter_key, payload_version) values ($1, $2, $3, 'billing_underlay', 'x', 'queued', 'x', 'x')`, [A, own.id, manual])
    await exportItem(manual)
    expect(await queue()).toMatchObject({ queued: 1 })
  }, LIMIT)

  const loose = (id: string, status: string, payload = {}) => seed(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, export_kind, target_system, status, adapter_key, payload_version, payload)
    values ($1, $2, $3, 'billing_underlay', 'x', $4, 'x', 'x', $5)`, [A, own.id, id, status, JSON.stringify(payload)])
  const foreignRow = async (id: string, columns: string, exported = false) => {
    await nextItem(id, null)
    await seed(`update public.billing_export_run_items set ${columns} where billing_export_run_id = $1`, [NEXT_RUN])
    if (!exported) return
    await loose(id, 'failed')
    await seed(`update public.billing_export_run_items set partner_export_id = (select id from public.partner_exports where billing_underlay_id = $1) where billing_export_run_id = $2`, [id, NEXT_RUN])
  }
  it.each<[string, boolean, (id: string) => Promise<unknown>]>([
    ['en skickad partnerexport utan rad', true, (id) => loose(id, 'sent')],
    ['en kvitterad partnerexport utan rad', true, (id) => loose(id, 'acknowledged')],
    ['en misslyckad partnerexport från en annan rad', true, (id) => loose(id, 'failed', { exportRunItemId: uuid(0x5200) })],
    ['en makulerad partnerexport från en annan rad', false, (id) => loose(id, 'cancelled', { exportRunItemId: uuid(0x5200) })],
    ['en stoppad rad med en osäker partnerexport', true, (id) => foreignRow(id, `status = 'blocked', export_status = 'blocked'`, true)],
    ['en rad som partnern har godtagit', true, (id) => foreignRow(id, `partner_result_type = 'accepted'`)],
    ['en rad med läget skickad', true, (id) => foreignRow(id, `status = 'sent'`)],
    ['en förberedd rad som aldrig har köats', false, (id) => foreignRow(id, 'retry_count = 0')],
    ['en rad vars avbrott har kvitto', false, async (id) => {
      await foreignRow(id, `status = 'blocked', export_status = 'blocked'`, true)
      await seed(`insert into gridex_billing_source.corrected_exits(object_id, company_id, underlay_id, kind, delivery_uncertain, actor_user_id) select id, company_id, billing_underlay_id, 'export_cancelled', true, $2 from public.billing_export_run_items where billing_export_run_id = $1`, [NEXT_RUN, ACTOR])
    }],
  ])('%s hindrar samma underlag: %s', async (_name, stops, existing) => {
    const id = await priced()
    await existing(id)
    await exportItem(id)
    expect(await queue()).toMatchObject(stops ? { queued: 0, blocked: 1 } : { queued: 1 })
    expect(await one(`select array(select x ->> 'code' from jsonb_array_elements(blocker_reasons) x) codes from public.billing_export_run_items where billing_export_run_id = $1`, [RUN])).toEqual({ codes: stops ? ['billing_export_already_active'] : [] })
  }, LIMIT)

  it('en rad vars underlag redan är på väg ut i en annan körning utelämnas, och de friska raderna skickas', async () => {
    const id = await priced(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    expect(await secondRunFirst(id)).toMatchObject({ queued: 1 })
    const { result, bodies } = await send(acceptAll)
    expect(result).toMatchObject({ sent: true })
    const duplicate = await one<{ id: string; status: string; codes: string[] }>(`select id, status, array(select x ->> 'code' from jsonb_array_elements(blocker_reasons) x) codes from public.billing_export_run_items where billing_underlay_id = $1 and billing_export_run_id = $2`, [id, RUN])
    expect(duplicate).toMatchObject({ status: 'blocked', codes: ['billing_export_already_active'] })
    expect(bodies.map(sentRows)).toEqual([[(await item(healthy)).id]])
  }, LIMIT)

  it('en avvisad och släppt rad som sedan stoppas kan makuleras, och resten av körningen skickas', async () => {
    const { id } = await rejected()
    await settle(id, 'release')
    expect(await queueWithoutContract()).toMatchObject({ queued: 0, blocked: 1 })
    expect(await partner(id)).toMatchObject({ status: 'failed' })
    const late = await other(90)
    await exportItem(late)
    // En stoppad rad utan beslut stoppar körningen.
    expect((await send(acceptAll)).bodies).toEqual([])
    await expect(settle(id, 'release')).rejects.toThrow('rejected_export_not_applicable')
    await expect(settle(id, 'cancel')).rejects.toThrow('rejected_export_confirmation_required')
    expect(await settle(id, 'cancel', true)).toMatchObject({ deliveryUncertain: true })
    expect(await partner(id)).toMatchObject({ status: 'cancelled' })
    expect((await send(acceptAll)).bodies.map(sentRows)).toEqual([[(await item(late)).id]])
  }, LIMIT)

  it('en skickad rad förblir skickad när avtalet avslutas efteråt, och stoppar inte resten av körningen', async () => {
    const id = await priced()
    await exportItem(id)
    await send(acceptAll)
    expect(await queueWithoutContract()).toMatchObject({ queued: 0, skipped: 1, blocked: 0 })
    expect(await item(id)).toMatchObject({ export_status: 'sent', codes: [] })
    const late = await other(90)
    await exportItem(late)
    expect((await send(acceptAll)).bodies.map(sentRows)).toEqual([[(await item(late)).id]])
  }, LIMIT)

  it('en stoppad rad som aldrig har köats kan inte makuleras här', async () => {
    const id = await priced()
    await exportItem(id)
    await queueWithoutContract()
    expect(await rows('select id from public.partner_exports')).toEqual([])
    await expect(service('select public.gridex_settle_rejected_partner_export_v1($1, $2, $3, $4, $5, $6) r', [A, (await item(id)).id, ACTOR, 'cancel', 'Avtalet är avslutat', true])).rejects.toThrow('rejected_export_not_found')
  }, LIMIT)

  it('en rad som kan ha nått partnern makuleras bara med intyg', async () => {
    const id = await priced()
    await exportItem(id)
    await send(timeout)
    await expect(settle(id, 'cancel')).rejects.toThrow('rejected_export_confirmation_required')
    expect(await item(id)).toMatchObject({ export_status: 'failed' })
    expect(await settle(id, 'cancel', true)).toMatchObject({ deliveryUncertain: true })
    expect(await settled('rejection_cancelled')).toMatchObject([{ metadata: { deliveryUncertain: true, partnerCheckConfirmed: true } }])
  }, LIMIT)

  it.each<[string, boolean, (id: string) => Promise<unknown>]>([
    ['partnern avvisade det enda försöket', false, (id) => send(rejecting(id))],
    ['rutten saknades och inget sändes', false, async () => {
      await seed('update public.communication_routes set is_active = false')
      try { expect((await send(acceptAll)).bodies).toEqual([]) } finally { await seed('update public.communication_routes set is_active = true') }
    }],
    ['partnern avvisade det andra försöket', true, async (id) => { await send(rejecting(id)); await settle(id, 'release'); await send(rejecting(id)) }],
    ['raden har räknat ett tidigare försök', true, async (id) => { await send(rejecting(id)); await seed('update public.billing_export_run_items set retry_count = 1 where billing_underlay_id = $1', [id]) }],
    ['loggen har två svar', true, async (id) => { await send(rejecting(id)); await seed('update public.billing_export_run_items set partner_response_log = partner_response_log || partner_response_log where billing_underlay_id = $1', [id]) }],
    ['loggen är tom', true, async (id) => { await send(rejecting(id)); await seed(`update public.billing_export_run_items set partner_response_log = '[]' where billing_underlay_id = $1`, [id]) }],
    ['avslaget har ett tekniskt fel i loggen', true, async (id) => { await send(timeout); await seed(`update public.billing_export_run_items set partner_result_type = 'rejected' where billing_underlay_id = $1`, [id]) }],
    ['svaret inte är partnerns avslag', true, async (id) => { await send(rejecting(id)); await seed(`update public.billing_export_run_items set partner_result_type = 'transport_failed' where billing_underlay_id = $1`, [id]) }],
  ])('intyget när %s krävs: %s', async (_name, required, reach) => {
    const id = await priced()
    await exportItem(id)
    await reach(id)
    if (required) await expect(settle(id, 'cancel')).rejects.toThrow('rejected_export_confirmation_required')
    expect(await settle(id, 'cancel', required)).toMatchObject({ deliveryUncertain: required })
  }, LIMIT)

  it('ett tekniskt fel får ett nytt försök utan beslut och med samma nyckel', async () => {
    keys = []
    await exportItem(await priced())
    await send(timeout)
    expect(await retry()).toMatchObject({ reopened: 1, heldRejected: 0 })
    expect((await send(acceptAll)).result).toMatchObject({ sent: true })
    expect(keys[1]).toBe(keys[0])
  }, LIMIT)

  it.each(['failed', 'ready_for_retry', 'not_queued'])('köfunktionen hoppar över partnerns avslag även när raden står som %s, och beslutet går att fatta', async (exportStatus) => {
    const { id } = await rejected()
    await seed('update public.billing_export_run_items set export_status = $2 where billing_underlay_id = $1', [id, exportStatus])
    expect(await queue()).toMatchObject({ queued: 0 })
    expect((await send(acceptAll)).bodies).toEqual([])
    await settle(id, 'release')
    expect((await send(acceptAll)).bodies.map(sentRows)).toEqual([[(await item(id)).id]])
  }, LIMIT)

  it('beslutet kräver behörighet, rätt bolag, skäl och en avvisad rad', async () => {
    const { id, healthy } = await rejected()
    for (const options of [{ company: B }, { actor: uuid(0x9999) }]) for (const action of ['release', 'cancel'] as const) await expect(settle(id, action, true, options)).rejects.toThrow('rejected_export_forbidden')
    await seed(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) values ($1, $2, $3, 'partner_exports.write', 'allow', 'active', true)`, [ACTOR, B, PERMISSIONS[2]])
    await seed(`insert into public.company_memberships(company_id, user_id, membership_role, role, role_key, status, is_active) values ($1, $2, 'operations', 'member', 'operations', 'active', true) on conflict (company_id, user_id) do update set membership_role = excluded.membership_role, role = excluded.role, role_key = excluded.role_key`, [B, ACTOR])
    try { await expect(settle(id, 'release', true, { company: B })).rejects.toThrow('rejected_export_not_found') } finally { for (const table of ['user_permissions', 'company_memberships']) await seed(`delete from public.${table} where company_id = $1`, [B]) }
    await expect(settle(id, 'cancel', true, { reason: 'nej' })).rejects.toThrow('rejected_export_invalid')
    await expect(settle(healthy, 'cancel', true)).rejects.toThrow('rejected_export_delivered')
    await expect(signedIn('select public.gridex_settle_rejected_partner_export_v1($1, $2, $3, $4, $5, true)', [A, (await partner(id)).id, ACTOR, 'release', 'Partnern har fått kunden'])).rejects.toThrow('permission denied')
    expect(await item(id)).toMatchObject({ export_status: 'failed' })
    expect([...await settled('rejection_released'), ...await settled('rejection_cancelled')]).toEqual([])
    // En rättad mängd går inte denna väg; uppgiften avgör den.
    await deliver(whole(11))
    for (const action of ['release', 'cancel'] as const) await expect(settle(id, action, true)).rejects.toThrow('rejected_export_corrected')
  }, LIMIT)

  it('en omkörning av hela körningen gör bara om tekniska fel; avvisade rader väntar på sitt beslut', async () => {
    const { id } = await rejected()
    const technical = await other(90)
    await exportItem(technical)
    await send(timeout)
    for (const actor of [null, uuid(0x9999), ACTOR]) {
      expect(await retry(actor)).toMatchObject({ reopened: actor === null ? 1 : 0, heldRejected: 1 })
      expect(await item(id)).toMatchObject({ export_status: 'failed', last_error: 'Kunden är okänd' })
    }
    expect(await settled('rejection_released')).toEqual([])
    expect((await send(acceptAll)).bodies.map(sentRows)).toEqual([[(await item(technical)).id]])
  }, LIMIT)
})

describe('2. en stoppad exportrad kan inte släppas runt köfunktionen', () => {
  const set = (id: string, changes: string) => signedIn(`update public.billing_export_run_items set ${changes} where billing_underlay_id = $1`, [id])
  const stopped = async (create: () => Promise<string>) => {
    const id = await create()
    await exportItem(id)
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 0, blocked: 1 })
    return id
  }

  it.each(sources)('%s: en inloggad kan inte sätta raden till klar, köad eller skickad', async (_name, create, code) => {
    const id = await stopped(create)
    await expect(set(id, `status = 'ready', readiness_status = 'ready', export_status = 'not_queued'`)).rejects.toThrow(code)
    await expect(set(id, `status = 'ready', readiness_status = 'ready', export_status = 'queued'`)).rejects.toThrow(code)
    await expect(set(id, `export_status = 'queued'`)).rejects.toThrow(code)
    await expect(set(id, `export_status = 'sent'`)).rejects.toThrow(code)
    await expect(set(id, `partner_result_type = 'accepted'`)).rejects.toThrow(code)
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked' })
  }, LIMIT)

  it('raden kan inte släppas genom att pekas om till ett annat underlag', async () => {
    const id = await stopped(() => priced())
    const healthy = await other()
    await expect(set(id, `billing_underlay_id = '${healthy}', status = 'ready', export_status = 'not_queued'`)).rejects.toThrow(REVIEW)
  }, LIMIT)

  it('inte heller systemet kan peka om en rad från det rättade underlaget, köad eller inte', async () => {
    const id = await priced(), healthy = await other()
    await exportItem(id)
    await deliver(whole(11))
    const point = (target: string) => service('update public.billing_export_run_items set billing_underlay_id = $2 where billing_underlay_id = $1 returning to_jsonb(id) r', [id, target])
    await expect(point(healthy)).rejects.toThrow(REVIEW)
    await queue()
    await expect(point(healthy)).rejects.toThrow(REVIEW)
    expect(await item(id)).toMatchObject({ status: 'blocked' })
  }, LIMIT)

  it('en ny rad kan inte läggas in som redan köad eller skickad', async () => {
    const id = await stopped(calculated)
    const insert = (exportStatus: string) => signedIn(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status)
      values ($1, $2, $3, $4, $5, 'ready', 'ready', $6)`, [A, RUN, id, own.contract, own.id, exportStatus])
    for (const status of ['queued', 'sent']) await expect(insert(status)).rejects.toThrow(JOURNAL)
  }, LIMIT)

  it('systemet kan fortfarande skriva ett verkligt leveranskvitto på en rättad rad, men inte släppa den', async () => {
    const id = await stopped(() => priced())
    const system = (changes: string) => service(`update public.billing_export_run_items set ${changes} where billing_underlay_id = $1 returning to_jsonb(id) r`, [id])
    await expect(system(`status = 'ready', export_status = 'queued'`)).rejects.toThrow(REVIEW)
    await expect(system(`status = 'ready_for_retry', export_status = 'ready_for_retry'`)).rejects.toThrow(REVIEW)
    await system(`status = 'sent', export_status = 'sent'`)
    expect(await item(id)).toMatchObject({ status: 'sent', export_status: 'sent' })
  }, LIMIT)

  it('systemet kan göra en frisk stoppad rad klar, och en inloggad kan ändra radens övriga uppgifter', async () => {
    const id = await stopped(() => priced())
    const healthy = await other()
    await exportItem(healthy, 'blocked', 'blocked')
    for (const each of [id, healthy]) expect(await set(each, `metadata = '{"kontrollerad":true}'`)).toBe(1)
    await service(`update public.billing_export_run_items set status = 'ready', readiness_status = 'ready', export_status = 'not_queued' where billing_underlay_id = $1 returning to_jsonb(id) r`, [healthy])
    expect(await item(healthy)).toMatchObject({ status: 'ready', export_status: 'not_queued' })
  }, LIMIT)

  it('spärren hindrar inte att en ny körning bär raden som stoppad', async () => {
    const id = await stopped(() => priced())
    // Raden saknar exportbyggarens nyckel. Med den nekas samma underlag i en ny körning för månaden (se 1c).
    const copy = uuid(0x5000)
    await seed(`insert into public.billing_export_runs(id, company_id, period_month, target_system) values ($1, $2, '2026-11', 'billing_partner')`, [copy, A])
    await service(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status)
      values ($1, $2, $3, $4, $5, 'blocked', 'blocked', 'blocked') returning to_jsonb(id) r`, [A, copy, id, own.contract, own.id])
    expect(await rows('select status from public.billing_export_run_items where billing_export_run_id = $1', [copy])).toEqual([{ status: 'blocked' }])
    await seed('delete from public.billing_export_run_items where billing_export_run_id = $1', [copy])
    await seed('delete from public.billing_export_runs where id = $1', [copy])
  }, LIMIT)
})

describe('3. exportcentrets fil', () => {
  const download = async (format = 'json') => {
    const { GET } = await import('@/app/admin/billing/export-center/[id]/download/route')
    return GET(new NextRequest(`https://synthetic.example/admin/billing/export-center/${RUN}/download?format=${format}`), { params: Promise.resolve({ id: RUN }) })
  }
  const underlays = async (response: Response) => (JSON.parse(await response.text()).rows as Row[]).map((row) => row.billing_underlay_id)

  it.each(sources)('%s med rättad mängd utelämnas och användaren får veta hur många och varför', async (_name, create) => {
    const id = await create(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    expect(await underlays(await download())).toEqual([id, healthy])
    await deliver(whole(11))
    const response = await download()
    expect(response.status).toBe(200)
    expect(response.headers.get('x-gridex-exported-rows')).toBe('1')
    expect(response.headers.get('x-gridex-corrected-rows')).toBe('1')
    // Filen laddas ned utan någon sida emellan. Filnamnet är det som användaren säkert ser.
    expect(response.headers.get('content-disposition')).toContain('-UTAN-1-rad-med-rattade-matvarden.json"')
    expect(await underlays(response)).toEqual([healthy])
    expect((await download('csv')).headers.get('content-disposition')).toContain('-UTAN-1-rad-med-rattade-matvarden.csv"')
  }, LIMIT)

  it('en rad som redan är skickad finns kvar i filen', async () => {
    const id = await priced()
    await exportItem(id, 'sent')
    await deliver(whole(11))
    const response = await download()
    expect(response.headers.get('x-gridex-corrected-rows')).toBe('0')
    expect(response.headers.get('content-disposition')).not.toContain('UTAN')
    expect(await underlays(response)).toEqual([id])
  }, LIMIT)

  it('ingen fil när alla rader är rättade eller när kontrollen inte kan göras', async () => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    const refused = await download()
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain('Mätvärdena är rättade')
    expect(refused.headers.get('content-disposition')).toBeNull()
    await db.exec('alter function public.gridex_corrected_billing_underlays_v1(uuid, uuid[]) rename to unavailable_v1')
    try { expect((await download()).status).toBe(503) } finally { await db.exec('alter function public.unavailable_v1(uuid, uuid[]) rename to gridex_corrected_billing_underlays_v1') }
  }, LIMIT)

  it('kontrollen läser bara det egna bolagets underlag', async () => {
    const id = await priced(), healthy = await other()
    await deliver(whole(11))
    const read = (company: string) => service<Row>('select public.gridex_corrected_billing_underlays_v1($1, $2) r', [company, [id, healthy]])
    expect(await read(A)).toEqual({ [id]: 'billing_underlay_replaced' })
    // Ett okänt eller främmande underlag kan inte bekräftas, och då lämnas ingen fil ut.
    await expect(read(B)).rejects.toThrow('billing_underlay_unavailable')
    await expect(signedIn('select public.gridex_corrected_billing_underlays_v1($1, $2)', [A, [id]])).rejects.toThrow('permission denied')
  }, LIMIT)
})

const APPROVAL = { status: 'approved' }
let serialItem = 0x6000
/** En godkänd faktura, klar för fil. */
const invoiceItem = async (id: string, columns: Row = {}) => {
  const itemId = uuid(++serialItem)
  const pricing = uuid(++serialItem)
  await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, locked_at) values ($1, $2, $3, $4, 'locked', now())`, [pricing, A, id, own.id])
  const row: Row = { id: itemId, company_id: A, export_run_id: INVOICE_RUN, customer_id: own.id, customer_contract_id: own.contract, billing_underlay_id: id, pricing_run_id: pricing,
    provider: 'file_export', environment: 'test', status: 'pending', amount_inc_vat: 125, metadata: JSON.stringify({ approval: APPROVAL }), ...columns }
  await seed(`insert into public.invoice_export_items(${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
  await seed(`insert into public.customer_invoices(company_id, customer_id, customer_contract_id, billing_underlay_id, invoice_export_item_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, $4, $5::uuid, $5::uuid::text, 'pending:' || $5::uuid::text, 'draft')`,
    [A, own.id, own.contract, id, itemId])
  return itemId
}
const mirrorOf = (invoice: string) => one<{ id: string; status: string }>('select id, status from public.customer_invoices where invoice_export_item_id = $1', [invoice])
const select = () => service<{ itemId: string }[]>(`select public.gridex_preview_invoice_file_selection_v2($1, '2026-11', 'file_export', 'test') r`, [A]).then((list) => list.map((entry) => entry.itemId))
const heldOut = (company = A, actor = ACTOR) => service<{ invoiceExportItemId: string | null; groupInvoiceId: string | null }[]>(`select public.gridex_list_corrected_invoice_holds_v1($1, '2026-11', 'file_export', 'test', $2) r`, [company, actor])
const reviewTask = () => one<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review'`)
const stands = async () => service('select public.gridex_decide_billing_underlay_correction_v1($1, $2, $3, $4, $5, $6) r', [A, (await reviewTask()).id, ACTOR, 'invoice_stands', 'Kunden är informerad', null])
const createFile = async (ids: string[]) => (await one<{ id: string }>(`select gridex_invoice_file_archive.create_file($1, '2026-11', 'test', $2, $3, repeat('a', 64), null, null, null, null) id`,
  [A, ACTOR, JSON.stringify(ids.map((id) => ({ invoice_export_item_id: id, amount_inc_vat: 125, due_date: '2026-12-31' })))])).id

/** En registrerad sändning till Capway, som den ligger kvar efter ett försök. */
const capwayEntry = (invoice: string) => seed(`insert into gridex_capway_dispatch.entries(company_id, item_id, phase, lease_token, actor_id, request_hash, provider_key)
  values ($1, $2, 'create', gen_random_uuid(), $3, repeat('a', 64), 'x')`, [A, invoice, ACTOR])

describe('4. fakturafilen', () => {
  type Transfer = { status: string; heldItemIds: string[]; correctedItemIds?: string[]; releasedItemIds: string[] }
  const begin = (file: string) => service<Transfer>('select public.gridex_begin_invoice_file_transfer_v1($1, $2, $3) r', [A, file, ACTOR])

  it.each(sources)('en fil skapas inte med %s efter rättelsen', async (_name, create) => {
    const id = await create()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    await expect(createFile([invoice])).rejects.toThrow(JOURNAL)
    expect(await rows('select id from public.invoice_export_files')).toEqual([])
  }, LIMIT)

  it.each(sources)('en skapad fil med %s stoppas vid överlämningen; övriga fakturor släpps till en ny fil', async (_name, create) => {
    const corrected = await invoiceItem(await create()), healthy = await invoiceItem(await other())
    const file = await createFile([corrected, healthy])
    await deliver(whole(11))
    const stopped = await begin(file)
    expect(stopped).toMatchObject({ status: 'stopped', heldItemIds: [corrected], correctedItemIds: [corrected], releasedItemIds: [healthy] })
    expect(await one('select status, export_file_id, error_code from public.invoice_export_items where id = $1', [corrected])).toEqual({ status: 'pending', export_file_id: null, error_code: JOURNAL })
    // Rättelsen är ingen begränsning av behandling och får inget sådant hål.
    expect(await rows('select id from public.invoice_export_restriction_holds')).toEqual([])
    expect(await begin(file)).toMatchObject({ status: 'stopped', heldItemIds: [corrected], correctedItemIds: [corrected] })
    await expect(createFile([corrected])).rejects.toThrow(JOURNAL)
    const rebuilt = await createFile([healthy])
    expect(await begin(rebuilt)).toMatchObject({ status: 'allowed' })
  }, LIMIT)

  it('appen räknar de rättade fakturorna för sig', async () => {
    const corrected = await invoiceItem(await priced())
    const file = await createFile([corrected])
    await deliver(whole(11))
    const { checkInvoiceFileBeforeHandoff } = await import('@/lib/billing/invoiceFileRestriction')
    expect(await checkInvoiceFileBeforeHandoff({ companyId: A, fileId: file, actorUserId: ACTOR })).toMatchObject({ kind: 'stopped', heldForReview: 0, corrected: 1, rebuiltFileId: null })
  }, LIMIT)

  it('kundens begränsning (GDPR) går före rättelsen och behåller sitt eget hål', async () => {
    const free = async (kwh: number) => invoiceItem(await priced({ customer_id: next.id, site_id: null, metering_point_id: null, contract_id: next.contract, contract_price_snapshot_id: next.price, total_kwh: kwh }),
      { customer_id: next.id, customer_contract_id: next.contract })
    const both = await invoiceItem(await priced()), corrected = await free(30), healthy = await free(40)
    const file = await createFile([both, corrected, healthy])
    await deliver(whole(11))
    const second = await one<{ u: string }>('select billing_underlay_id u from public.invoice_export_items where id = $1', [corrected])
    await seed(`update public.billing_underlays set readiness_status = 'blocked', billing_block_reason = $2 where id = $1`, [second.u, REVIEW])
    await seed(`insert into public.customer_processing_restrictions(id, company_id, customer_id, reference, gridex_role, request_channel, reason_code, reason, categories, operations, effective_from, reassessment_responsible, reassessment_due, applied_by)
      values ($1, $2, $3, 'GDPR18-20261222-0000ABCD', 'controller', 'customer', 'accuracy_contested', 'Kunden bestrider uppgifterna.', '{accounting_records}', '{invoice_export}', now() - interval '1 hour', $4, '2027-01-31', $4)`, [uuid(0x7001), A, own.id, ACTOR])
    try {
      expect(await begin(file)).toMatchObject({ status: 'stopped', heldItemIds: [both, corrected], correctedItemIds: [corrected], releasedItemIds: [healthy] })
      expect(await rows('select invoice_export_item_id id from public.invoice_export_restriction_holds')).toEqual([{ id: both }])
      expect(await rows('select id, status, error_code from public.invoice_export_items order by id')).toEqual([
        { id: both, status: 'restricted_review', error_code: 'customer_processing_restricted' }, { id: corrected, status: 'pending', error_code: JOURNAL }, { id: healthy, status: 'pending', error_code: null }])
    } finally { for (const table of ['customer_processing_restrictions', 'invoice_export_restriction_holds']) await seed(`delete from public.${table}`) }
  }, LIMIT)

  it('en samlingsfaktura i en månadsfil hålls hel när ett av dess underlag är rättat, även när rättelsen bara står i E66-hålet', async () => {
    const [marked, mixed, clean, single] = [await priced(), await other(20), await other(30), await other(40)]
    const invoices = [uuid(0x7101), uuid(0x7102), uuid(0x7103)]
    for (const [i, id] of [marked, mixed, clean].entries()) await seed(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values ($1, $2, $3, '{}')`, [A, id, invoices[i]])
    const healthy = await invoiceItem(single), file = uuid(0x7110)
    await seed(`insert into public.invoice_export_files(id, company_id, billing_month, environment, provider, row_count, total_inc_vat, rows, rows_sha256, created_by, handoff_phase, artifact_archive_version, preparation_kind)
      values ($1, $2, '2026-11', 'test', 'file_export', 4, 500, '[]', repeat('a', 64), $3, 'created', 2, 'mixed_neutral_v1')`, [file, A, ACTOR])
    await seed('update public.invoice_export_items set export_file_id = $1 where id = $2', [file, healthy])
    for (const [i, group] of [...invoices, null].entries()) await seed('insert into gridex_invoice_file_archive.mixed_members(company_id, file_id, position, item_id, group_invoice_id) values ($1, $2, $3, $4, $5)', [A, file, i + 1, group ? null : healthy, group])
    await seed(`update public.billing_underlays set readiness_status = 'blocked', billing_block_reason = $2 where id = $1`, [marked, REVIEW])
    await seed(`insert into gridex_e66_intake.mixed_billing_correction_holds(underlay_id, company_id, previous_normalized_value_id, new_normalized_value_id, prior_source_id, new_source_id, underlay_fingerprint)
      values ($1, $2, $1, $1, $1, $1, repeat('a', 64))`, [mixed, A])
    try {
      expect(await begin(file)).toMatchObject({ status: 'stopped', heldGroupInvoiceIds: [invoices[0], invoices[1]], correctedGroupInvoiceIds: [invoices[0], invoices[1]], releasedGroupInvoiceIds: [invoices[2]], releasedItemIds: [healthy] })
    } finally { for (const table of ['gridex_invoice_groups.sources', 'gridex_invoice_file_archive.mixed_members', 'gridex_e66_intake.mixed_billing_correction_holds']) await seed(`delete from ${table}`) }
  }, LIMIT)

  it('en fil som redan är överlämnad kan hämtas igen efter en rättelse', async () => {
    const file = await createFile([await invoiceItem(await priced())])
    expect(await begin(file)).toMatchObject({ status: 'allowed' })
    await deliver(whole(11))
    expect(await begin(file)).toMatchObject({ status: 'allowed' })
  }, LIMIT)

  it.each(sources)('%s: den stoppade fakturan hålls utanför nästa fil, utkastet makuleras och månaden får en ny fil med rätt mängd', async (_name, create, code) => {
    const id = await create()
    const corrected = await invoiceItem(id), healthy = await invoiceItem(await other())
    // Den verkliga fakturan har en spegling i exportkörningen med samma id.
    await seed(`insert into public.billing_export_run_items(id, company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status) values ($1, $2, $3, $4, $5, $6, 'ready', 'ready', 'not_queued')`, [corrected, A, RUN, id, own.contract, own.id])
    const file = await createFile([corrected, healthy])
    expect(await heldOut()).toEqual([])
    await deliver(whole(11))
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_draft_in_file')
    await begin(file)
    expect(await select()).toEqual([healthy])
    expect(await heldOut()).toMatchObject([{ invoiceExportItemId: corrected, groupInvoiceId: null }])
    expect(await begin(await createFile(await select()))).toMatchObject({ status: 'allowed' })
    // Ett utkast kan varken stå fast eller krediteras. Det makuleras.
    await expect(stands()).rejects.toThrow('billing_correction_invoice_not_issued')
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 1, exports: 0, uncertainExports: 0, lockedPrices: 0 } })
    expect(await release(id, 'void_draft')).toMatchObject({ count: 1, releasedPricingRuns: 1, remainingHold: null })
    expect(await mirrorOf(corrected)).toMatchObject({ status: 'void' })
    expect(await one('select status from public.invoice_export_items where id = $1', [corrected])).toEqual({ status: 'cancelled' })
    expect(await item(id)).toMatchObject({ status: 'blocked', export_status: 'blocked' })
    expect(await audit('draft_voided')).toMatchObject([{ actor: ACTOR, old: { status: 'draft' }, new: { status: 'void', reason: 'Mätvärdena är rättade' }, metadata: { billingUnderlayId: id, invoiceExportItemId: corrected, correction: code } }])
    expect(await heldOut()).toEqual([])
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_release_not_applicable')
    await expect(createFile([corrected])).rejects.toThrow()

    const ready = await recalculated(id, 11)
    const replacement = await invoiceItem(ready)
    expect(await select()).toEqual([replacement])
    expect(await begin(await createFile([replacement]))).toMatchObject({ status: 'allowed' })
    expect(await rows(`select id from public.invoice_export_items where status <> 'cancelled' and billing_underlay_id in ($1, $2)`, [id, ready])).toEqual([{ id: replacement }])
  }, LIMIT)

  it.each([
    ['utfärdad faktura', `update public.customer_invoices set status = 'issued', issued_at = now() where invoice_export_item_id = $1`, 'corrected_release_not_applicable'],
    ['utkast med utfärdandedag', `update public.customer_invoices set issued_at = now() where invoice_export_item_id = $1`, 'corrected_draft_already_sent'],
    ['utkast med ett sändningsförsök', `update public.invoice_export_items set attempt_count = 1 where id = $1`, 'corrected_draft_already_sent'],
    ['utkast med osäker leverans', `update public.invoice_export_items set provider_delivery_uncertain = true where id = $1`, 'corrected_draft_already_sent'],
    ['utkast med leverantörens id', `update public.invoice_export_items set provider_invoice_guid = gen_random_uuid()::text where id = $1`, 'corrected_draft_already_sent'],
    ...['sent_at = now()', 'last_attempt_at = now()', 'provider_confirmed_at = now()', `provider_request_id = 'x'`, `provider_invoice_id = 'x'`, `provider_invoice_number = 'x'`]
      .map((change): [string, string, string] => [`utkast med ${change.split(' ')[0]}`, `update public.invoice_export_items set ${change} where id = $1`, 'corrected_draft_already_sent']),
    ['utkast som är betalt', `update public.customer_invoices set paid_at = now() where invoice_export_item_id = $1`, 'corrected_draft_already_sent'],
    ['utkast med partnerexport', `update public.customer_invoices set partner_export_id = gen_random_uuid() where invoice_export_item_id = $1`, 'corrected_draft_already_sent'],
    ['utkast i en äldre fil utan känd överlämning', `with file as (insert into public.invoice_export_files(company_id, billing_month, environment, provider, row_count, total_inc_vat, rows, rows_sha256, created_by, handoff_phase)
      select company_id, '2026-11', 'test', 'file_export', 1, 125, '[]', repeat('a', 64), '${ACTOR}', 'legacy_unverified' from public.invoice_export_items where id = $1 returning id) update public.invoice_export_items set export_file_id = file.id from file where invoice_export_items.id = $1`, 'corrected_draft_already_sent'],
    ['utkast som är registrerat för Capway', `insert into gridex_capway_dispatch.entries(company_id, item_id, phase, lease_token, actor_id, request_hash, provider_key) select company_id, id, 'create', gen_random_uuid(), gen_random_uuid(), repeat('a', 64), 'x' from public.invoice_export_items where id = $1`, 'corrected_draft_already_sent'],
    ...[`export_status = 'queued'`, `export_status = 'sent'`, `status = 'sent'`, `partner_result_type = 'accepted'`, 'sent_at = now()', 'acknowledged_at = now()'].map((change): [string, string, string] => [`utkast vars spegling har ${change}`,
      `with mirror as (insert into public.billing_export_run_items(id, company_id, billing_export_run_id, billing_underlay_id, customer_id) select id, company_id, '${RUN}', billing_underlay_id, customer_id from public.invoice_export_items where id = $1 returning id) select from mirror`, change]),
    ['utkast med GDPR-håll', `update public.invoice_export_items set status = 'restricted_review' where id = $1`, 'corrected_draft_restricted'],
    ['utkast med loggat försök', `insert into public.invoice_export_attempts(company_id, invoice_export_item_id, outcome) select company_id, id, 'failed' from public.invoice_export_items where id = $1`, 'corrected_draft_already_sent'],
  ])('%s kan inte makuleras', async (_name, change, error) => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    await seed(change, [invoice])
    if (error.includes('=')) await seed(`update public.billing_export_run_items set ${error} where id = $1`, [invoice])
    const before = await mirrorOf(invoice)
    try {
      await expect(release(id, 'void_draft')).rejects.toThrow(error.includes('=') ? 'corrected_draft_already_sent' : error)
      expect(await mirrorOf(invoice)).toEqual(before)
      expect(await audit('draft_voided')).toEqual([])
    } finally { for (const table of ['public.invoice_export_attempts', 'gridex_capway_dispatch.entries']) await seed(`delete from ${table}`) }
  }, LIMIT)

  it('ett utkast i en överlämnad fil kan inte makuleras', async () => {
    const id = await priced()
    const file = await createFile([await invoiceItem(id)])
    expect(await begin(file)).toMatchObject({ status: 'allowed' })
    await deliver(whole(11))
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_draft_already_sent')
  }, LIMIT)

  it('makuleringen kräver behörighet, rätt bolag, skäl och en öppen rättelse', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_release_not_found')
    await deliver(whole(11))
    await expect(release(id, 'void_draft', false, B)).rejects.toThrow('billing_correction_decision_forbidden')
    await expect(release(id, 'void_draft', false, A, uuid(0x9999))).rejects.toThrow('billing_correction_decision_forbidden')
    await expect(service(`select public.gridex_release_corrected_underlay_v1($1, $2, $2, $3, 'void_draft', 'nej') r`, [A, id, ACTOR])).rejects.toThrow('corrected_release_invalid')
    await expect(signedIn(`select public.gridex_release_corrected_underlay_v1($1, $2, $2, $3, 'void_draft', 'Mätvärdena är rättade')`, [A, id, ACTOR])).rejects.toThrow('permission denied')
    await expect(heldOut(B)).rejects.toThrow()
    await expect(heldOut(A, uuid(0x9999))).rejects.toThrow()
    expect(await mirrorOf(invoice)).toMatchObject({ status: 'draft' })
  }, LIMIT)

  it('en stängd uppgift ger ingen makulering', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    for (const status of ['done', 'cancelled']) {
      await seed('update public.customer_operation_tasks set status = $2 where id = $1', [await taskOf(id), status])
      await expect(release(id, 'void_draft')).rejects.toThrow('corrected_release_not_applicable')
    }
    expect(await mirrorOf(invoice)).toMatchObject({ status: 'draft' })
  }, LIMIT)

  it('en låst fakturaperiod förblir låst efter makuleringen', async () => {
    const id = await priced()
    await invoiceItem(id)
    await deliver(whole(11))
    await seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])
    expect(await release(id, 'void_draft')).toMatchObject({ count: 1, remainingHold: 'locked' })
    expect((await tasks())[0]).toMatchObject({ status: 'open', reason: 'locked', description: expect.stringContaining('Öppna perioden') })
    // Ingen faktura finns som kan stå fast. Uppgiften är kvar tills perioden är öppnad och månaden är beräknad.
    await expect(stands()).rejects.toThrow('billing_correction_invoice_not_issued')
    expect((await tasks())[0]).toMatchObject({ status: 'open' })
    await seed('delete from public.billing_period_locks')
    await recalculated(id, 11)
  }, LIMIT)

  it.each(sources)('%s med bara ett låst pris: inget kan stå fast, priset släpps och månaden räknas om', async (_name, create) => {
    const id = await create()
    await seed(`insert into public.pricing_runs(company_id, billing_underlay_id, customer_id, status) values ($1, $2, $3, 'locked')`, [A, id, own.id])
    await deliver(whole(11))
    await expect(stands()).rejects.toThrow('billing_correction_invoice_not_issued')
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 0, uncertainExports: 0, lockedPrices: 1 } })
    expect(await release(id, 'release_price')).toMatchObject({ count: 1, releasedPricingRuns: 1, remainingHold: null })
    expect(await audit('price_released')).toMatchObject([{ actor: ACTOR, metadata: { billingUnderlayId: id } }])
    await recalculated(id, 11)
  }, LIMIT)

  it('priset släpps inte när ett utkast finns', async () => {
    const id = await priced()
    await invoiceItem(id)
    await deliver(whole(11))
    await expect(release(id, 'release_price')).rejects.toThrow('corrected_release_not_applicable')
    expect(await one('select status from public.pricing_runs where billing_underlay_id = $1', [id])).toEqual({ status: 'locked' })
  }, LIMIT)

  it.each(sources)('beslutet att en utfärdad faktura står fast släpper filen med %s', async (_name, create) => {
    const id = await create()
    const file = await createFile([await invoiceItem(id)])
    await seed(`update public.customer_invoices set status = 'issued' where billing_underlay_id = $1`, [id])
    await deliver(whole(11))
    await stands()
    expect(await begin(file)).toMatchObject({ status: 'allowed' })
  }, LIMIT)

  it.each(sources)('ett beslut att mängden står fast gäller även när en ny fil skapas med %s', async (_name, create) => {
    const id = await create()
    const usable = () => db.query('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2)', [A, [id]])
    const invoice = await invoiceItem(id)
    await seed(`update public.customer_invoices set status = 'issued' where invoice_export_item_id = $1`, [invoice])
    await deliver(whole(11))
    await expect(usable()).rejects.toThrow(JOURNAL)
    expect(await select()).toEqual([])
    await stands()
    await usable()
    expect(await select()).toEqual([invoice])
    expect(await heldOut()).toEqual([])
    // En ny rättelse efter beslutet måste avgöras på nytt.
    await deliver(whole(12))
    await expect(usable()).rejects.toThrow(JOURNAL)
  }, LIMIT)

  it('ett underlag med rättelsen bara i E66-hålet stoppas tills fakturan får stå fast', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await seed(`insert into gridex_e66_intake.mixed_billing_correction_holds(underlay_id, company_id, previous_normalized_value_id, new_normalized_value_id, prior_source_id, new_source_id, underlay_fingerprint, recorded_at)
      values ($1, $2, $1, $1, $1, $1, repeat('a', 64), now() - interval '1 minute')`, [id, A])
    try {
      expect(await select()).toEqual([])
      await expect(createFile([invoice])).rejects.toThrow(JOURNAL)
      await seed(`insert into gridex_billing_source.correction_decisions(task_id, company_id, underlay_id, decision, actor_user_id, decided_at) values (gen_random_uuid(), $1, $2, 'invoice_stands', $3, now())`, [A, id, ACTOR])
      expect(await select()).toEqual([invoice])
      expect(await begin(await createFile([invoice]))).toMatchObject({ status: 'allowed' })
    } finally { await seed('delete from gridex_e66_intake.mixed_billing_correction_holds') }
  }, LIMIT)

  it('ett beslut släpper inte en senare rättelse i E66-hålet, och att fakturan är krediterad räcker inte', async () => {
    const id = await priced()
    const reason = () => one<{ v: string | null }>('select gridex_billing_source.open_correction_reason_v1($1, $2) v', [A, id]).then((row) => row.v)
    const decide = (decision: string, age: string) => seed(`insert into gridex_billing_source.correction_decisions(task_id, company_id, underlay_id, decision, actor_user_id, decided_at) values (gen_random_uuid(), $1, $2, $3, $4, now() - $5::interval)`, [A, id, decision, ACTOR, age])
    await seed(`insert into gridex_e66_intake.mixed_billing_correction_holds(underlay_id, company_id, previous_normalized_value_id, new_normalized_value_id, prior_source_id, new_source_id, underlay_fingerprint, recorded_at)
      values ($1, $2, $1, $1, $1, $1, repeat('a', 64), now() - interval '1 hour')`, [id, A])
    try {
      await decide('invoice_stands', '2 hours')
      expect(await reason()).toBe(JOURNAL)
      await decide('credited', '1 minute')
      expect(await reason()).toBe(JOURNAL)
      await decide('invoice_stands', '1 minute')
      expect(await reason()).toBeNull()
    } finally { await seed('delete from gridex_e66_intake.mixed_billing_correction_holds') }
  }, LIMIT)

  it('en utfärdad samlingsfaktura hålls hel utanför urvalet tills den får stå fast', async () => {
    const id = await priced(), clean = await other(30), invoice = uuid(0x7201), hash = createHash('sha256').update('{}').digest('hex')
    const groups = () => service<{ invoiceId: string }[]>(`select public.gridex_preview_mixed_invoice_group_selection_v1($1, '2026-11', 'test', $2) r`, [A, ACTOR]).then((list) => list.map((entry) => entry.invoiceId))
    const assertable = () => one('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2) v', [A, [id, clean]])
    await seed(`insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, status, source_system) values ($1, $2, $3, 'SAMLING-1', 'issued', 'invoice_group_v1')`, [invoice, A, own.id])
    await seed(`insert into gridex_invoice_groups.drafts(company_id, invoice_id, customer_id, billing_month, provider, environment, intent) values ($1, $2, $3, '2026-11', 'file_export', 'test', '{}')`, [A, invoice, own.id])
    for (const each of [id, clean]) await seed(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values ($1, $2, $3, '{}')`, [A, each, invoice])
    await seed(`insert into gridex_invoice_groups.issue_outcomes(company_id, invoice_id, review_hash, outcome, number, series_key, actor_user_id, effective_at, due_date, result) values ($1, $2, $3, 'issued', '1', 'x', $4, now(), current_date, '{}')`, [A, invoice, hash, ACTOR])
    await seed(`insert into gridex_invoice_groups.customer_documents(company_id, invoice_id, customer_id, body, body_sha256) values ($1, $2, $3, '{}', $4)`, [A, invoice, own.id, hash])
    try {
      expect(await groups()).toEqual([invoice])
      await deliver(whole(11))
      expect(await groups()).toEqual([])
      expect(await heldOut()).toMatchObject([{ invoiceExportItemId: null, groupInvoiceId: invoice }])
      await expect(assertable()).rejects.toThrow(JOURNAL)
      // En utfärdad samlingsfaktura är inget utkast och makuleras aldrig.
      await expect(release(id, 'void_draft')).rejects.toThrow('corrected_release_not_applicable')
      await stands()
      expect(await groups()).toEqual([invoice])
      expect(await heldOut()).toEqual([])
      await assertable()
    } finally { for (const table of ['customer_documents', 'issue_outcomes', 'sources', 'drafts']) await seed(`delete from gridex_invoice_groups.${table}`) }
  }, LIMIT)
})

describe('4b. äldre vägar ut', () => {
  it.each([
    ['lämnas ut igen när fakturan får stå fast', 'invoice_stands'],
    ['förblir spärrad när fakturan är krediterad', 'credited'],
  ])('samlingsfakturans egen fil lämnas inte ut efter en rättelse, och %s', async (_name, decision) => {
    const id = await priced(), clean = await other(30), invoice = uuid(0x7211), file = uuid(0x7212)
    const { GET } = await import('@/app/admin/billing/group-invoice-files/[id]/route')
    const download = () => GET(new Request(`https://synthetic.example/admin/billing/group-invoice-files/${file}`), { params: Promise.resolve({ id: file }) })
    await seed(`insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, invoice_number, amount_inc_vat, status, source_system) values ($1, $2, $3, 'SAMLING-2', '2', 1250, 'issued', 'invoice_group_v1')`, [invoice, A, own.id])
    await seed(`insert into gridex_invoice_groups.drafts(company_id, invoice_id, customer_id, billing_month, provider, environment, intent) values ($1, $2, $3, '2026-11', 'file_export', 'test', '{}')`, [A, invoice, own.id])
    for (const each of [id, clean]) await seed(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values ($1, $2, $3, '{"periodStart":"2026-11-01","periodEnd":"2026-11-30","calculation":{"total_kwh":"500","total_sek_inc_vat":"625"}}')`, [A, each, invoice])
    await seed(`insert into gridex_invoice_groups.issue_outcomes(company_id, invoice_id, review_hash, outcome, number, series_key, actor_user_id, effective_at, due_date, result) values ($1, $2, repeat('b', 64), 'issued', '2', 'x', $3, now(), current_date, '{}')`, [A, invoice, ACTOR])
    await seed(`insert into gridex_invoice_groups.customer_documents(company_id, invoice_id, customer_id, body, body_sha256) select $1, $2, $3, d.body, encode(sha256(d.body), 'hex') from (
      select convert_to(jsonb_build_object('format', 'gridex_customer_group_invoice_v1', 'invoiceNumber', '2', 'invoiceReference', 'SAMLING-2', 'currency', 'SEK', 'amountIncVat', '1250', 'sites', jsonb_agg(jsonb_build_object(
        'sourceReference', gridex_invoice_groups.public_source_reference($1, s.billing_underlay_id), 'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'quantityKwh', '500', 'amountIncVat', '625')))::text, 'UTF8') body
      from gridex_invoice_groups.sources s where s.invoice_id = $2) d`, [A, invoice, own.id])
    await seed(`insert into gridex_invoice_groups.neutral_files(company_id, invoice_id, file_id, issue_hash, body_sha256, created_by) select $1, $2, $3, repeat('b', 64), d.body_sha256, $4 from gridex_invoice_groups.customer_documents d where d.invoice_id = $2`, [A, invoice, file, ACTOR])
    try {
      expect((await download()).status).toBe(200)
      await deliver(whole(11))
      const refused = await download()
      expect(refused.status).toBe(409)
      expect(await refused.text()).toMatch(/rättade mätvärden.*bara om uppgiften avgörs med att fakturan står fast.*krediterad förblir filen spärrad/)
      expect(refused.headers.get('content-disposition')).toBeNull()
      if (decision === 'credited') {
        await seed("update public.customer_invoices set status='credited' where company_id=$1 and id=$2",[A,invoice])
        await seed(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,
          credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
          values($1,$2,'2','KR-000123','full','test-123',repeat('a',64),'Test','SEK',-1000,-250,-1250,$3)`,[A,invoice,ACTOR])
        await service('select public.gridex_decide_billing_underlay_correction_v1($1, $2, $3, $4, $5, $6) r', [A, (await reviewTask()).id, ACTOR, 'credited', 'Fakturan är krediterad', 'KR-000123'])
        expect((await download()).status).toBe(409)
        return
      }
      await stands()
      expect((await download()).status).toBe(200)
      scope.company = B
      expect((await download()).status).not.toBe(200)
    } finally { for (const table of ['neutral_files', 'customer_documents', 'issue_outcomes', 'sources', 'drafts']) await seed(`delete from gridex_invoice_groups.${table}`) }
  }, LIMIT)

  it('prisseriens fil går att hämta, stoppas av en rättelse och släpps när fakturan får stå fast', async () => {
    const id = await priced(), clean = await other(30), invoice = uuid(0x7221), file = uuid(0x7222), reservation = uuid(0x7223)
    const { GET } = await import('@/app/admin/billing/group-invoice-files/[id]/route')
    const download = () => GET(new Request(`https://synthetic.example/admin/billing/group-invoice-files/${file}`), { params: Promise.resolve({ id: file }) })
    const read = (company = A) => service<{ bodyBase64: string } | null>('select public.gridex_read_consolidated_invoice_neutral_file_v1($1, $2, $3) r', [company, file, ACTOR])
    const body = { format: 'gridex_customer_price_series_invoice_test_v1', environment: 'test', invoiceNumber: '3', periods: [{}, {}] }
    await seed(`insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, invoice_number, calculation_snapshot_sha256, amount_inc_vat, status, source_system) values ($1, $2, $3, 'PRISSERIE-1', '3', repeat('c', 64), 1250, 'issued', 'invoice_price_series_test_v1')`, [invoice, A, own.id])
    await seed(`insert into gridex_billing_source.price_series_reservations(id, company_id, customer_id, contract_id, site_id, metering_point_id, billing_month, basis, basis_sha256) values ($1, $2, $3, $4, $5, $6, '2026-11', '{}', encode(sha256('{}'), 'hex'))`, [reservation, A, own.id, own.contract, own.site, own.point])
    for (const [i, each] of [id, clean].entries()) await seed(`insert into gridex_billing_source.price_series_reservation_members(company_id, reservation_id, ordinal, billing_underlay_id, pricing_run_id) values ($1, $2, $3, $4, gen_random_uuid())`, [A, reservation, i + 1, each])
    await seed(`insert into gridex_billing_source.price_series_invoice_drafts(company_id, reservation_id, invoice_id, review_hash) values ($1, $2, $3, repeat('b', 64))`, [A, reservation, invoice])
    await seed(`insert into gridex_billing_source.price_series_invoice_issues(company_id, reservation_id, invoice_id, review_hash, calculation_sha256, series_key, invoice_number, actor_user_id, effective_at, due_date, payment_configuration_evidence, body, body_sha256)
      select $1, $2, $3, repeat('b', 64), repeat('c', 64), 'x', '3', $4, now(), current_date, '[{}, {}]', convert_to($5, 'UTF8'), encode(sha256(convert_to($5, 'UTF8')), 'hex')`, [A, reservation, invoice, ACTOR, JSON.stringify(body)])
    await seed(`insert into gridex_billing_source.price_series_invoice_neutral_files(company_id, invoice_id, file_id, body_sha256, created_by) select $1, $2, $3, body_sha256, $4 from gridex_billing_source.price_series_invoice_issues where invoice_id = $2`, [A, invoice, file, ACTOR])
    try {
      expect(JSON.parse(Buffer.from((await read())!.bodyBase64, 'base64').toString())).toEqual(body)
      expect((await download()).status).not.toBe(409)
      await deliver(whole(11))
      await expect(read()).rejects.toThrow(JOURNAL)
      expect((await download()).status).toBe(409)
      await expect(read(B)).rejects.toThrow('invoice_group_file_forbidden')
      await stands()
      expect(await read()).toMatchObject({ fileId: file, invoiceId: invoice })
      expect(await service('select public.gridex_read_consolidated_invoice_neutral_file_v1($1, $2, $3) r', [A, uuid(0x7229), ACTOR])).toBeNull()
    } finally { for (const table of ['price_series_invoice_neutral_files', 'price_series_invoice_issues', 'price_series_invoice_drafts', 'price_series_reservation_members', 'price_series_reservations']) await seed(`delete from gridex_billing_source.${table}`) }
  }, LIMIT)

  it('partner-API:t lämnar bara ut utfärdade fakturor per anläggning, aldrig ett utkast', async () => {
    const { handleCanonicalPartnerApi } = await import('@/lib/partner-api/canonical')
    const { customer_reference: customer } = await one<Row>('select customer_reference from public.customers where id = $1', [own.id])
    const { facility_reference: site } = await one<Row>('select facility_reference from public.customer_sites where id = $1', [own.site])
    const list = async () => {
      const response = await handleCanonicalPartnerApi(new NextRequest('https://synthetic.example/api/partner/v1'), 'GET', ['customer', String(customer), 'site', String(site), 'invoice'])
      expect(response?.status).toBe(200)
      return ((await response!.json()).data.invoices as Row[]).map((row) => row.status)
    }
    await seed('update public.customer_contracts set customer_site_id = $2 where id = $1', [own.contract, own.site])
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    expect(await list()).toEqual([])
    await seed(`update public.customer_invoices set status = 'issued', issued_at = now() where invoice_export_item_id = $1`, [invoice])
    expect(await list()).toEqual(['issued'])
  }, LIMIT)
})

describe('4c. ett makulerat utkast syns aldrig för kunden eller partnern', () => {
  const EVENTS = '20260816170000_partner_api_v1_canonical_surface_events.sql'
  const events = () => rows<{ type: string; status: string }>('select type, status from webhook_log order by n')
  // Schemafångsten bär inte schemat private. Den verkliga triggerfunktionen läses från sin migrering; bara utskicket är utbytt.
  beforeAll(async () => {
    await db.exec(readMigration(EVENTS).match(/create or replace function private\.gridex_partner_invoice_event_v2\(\)[\s\S]*?\$function\$;/)![0])
    await db.exec(`create table webhook_log(n serial, type text, status text); grant all on webhook_log to public; grant all on sequence webhook_log_n_seq to public;
      create or replace function private.gridex_emit_partner_resource_event_v2(uuid, uuid, text, text, text, jsonb, text) returns void language sql as $f$ insert into public.webhook_log(type, status) values ($3, $6 ->> 'status') $f$`)
    await seed(`update public.customers set metadata = '{"source_channel":"partner_api"}' where id = $1`, [own.id])
    await seed('update public.customer_contracts set customer_site_id = $2 where id = $1', [own.contract, own.site])
  })
  beforeEach(() => db.exec('truncate webhook_log'))

  /** Ett utkast med den referens som databasen ger en verklig faktura. */
  const invoiced = async (id: string) => {
    const { id: mirror } = await mirrorOf(await invoiceItem(id))
    const reference = `invoice_${mirror.replaceAll('-', '').split('').reverse().join('')}`
    await seed(`update public.customer_invoices set invoice_reference = $2, partner_invoice_reference = 'P-1', total_kwh = 500, amount_inc_vat = 625 where id = $1`, [mirror, reference])
    return { mirror, reference }
  }
  /** Varje väg där kunden eller partnern läser fakturor, genom den verkliga koden. */
  const visible = async (reference: string) => {
    const { handleCanonicalPartnerApi } = await import('@/lib/partner-api/canonical')
    const { handlePartnerApi } = await import('@/lib/partner-api/core')
    const { handleSimplePartnerApi } = await import('@/lib/partner-api/simple')
    const { listPortalInvoiceHistory } = await import('@/lib/customer-portal/invoiceHistory')
    const pages = await import('@/lib/customer-portal/db')
    const { getPortalInvoiceByReference, listPortalInvoices, listPortalInvoicesPage, portalContextFromResolved } = await import('@/lib/customer-portal/apiData')
    const { customer_reference: customer } = await one<Row>('select customer_reference from public.customers where id = $1', [own.id])
    const { facility_reference: site } = await one<Row>('select facility_reference from public.customer_sites where id = $1', [own.site])
    const { id } = await one<{ id: string }>('select id from public.customer_invoices where invoice_reference = $1', [reference])
    const portal = { companyId: A, customerIds: [own.id] } as unknown as Parameters<typeof listPortalInvoiceHistory>[0]
    const api = portalContextFromResolved({ companyId: A, customerId: own.id, externalCustomerId: null, customerNumber: null, provider: 'x' } as Parameters<typeof portalContextFromResolved>[0])
    const partner = async (handle: (request: NextRequest, method: 'GET', path: string[]) => Promise<Response | null>, segments: unknown[]) => {
      const response = await handle(new NextRequest('https://synthetic.example/api/partner/v1'), 'GET', segments.map(String))
      expect([200, 404]).toContain(response?.status)
      return response!.status === 200 && JSON.stringify(await response!.json()).includes(reference)
    }
    const listed = (list: unknown) => JSON.stringify(list).includes(reference) || JSON.stringify(list).includes(id)
    return {
      portalHistory: listed((await listPortalInvoiceHistory(portal)).invoices), portalList: listed(await pages.listPortalInvoices(portal)), portalInvoice: (await pages.getPortalInvoiceDetail(portal, id)).invoice !== null,
      apiList: listed(await listPortalInvoices(api)), apiPage: listed((await listPortalInvoicesPage(api, { limit: 50 } as Parameters<typeof listPortalInvoicesPage>[1])).items), apiInvoice: await getPortalInvoiceByReference(api, reference) !== null,
      siteList: await partner(handleCanonicalPartnerApi, ['customer', customer, 'site', site, 'invoice']), customerList: await partner(handlePartnerApi, ['customers', customer, 'invoices']),
      invoice: await partner(handleCanonicalPartnerApi, ['invoice', reference]), simpleInvoice: await partner(handleSimplePartnerApi, ['invoice', reference]), invoices: await partner(handlePartnerApi, ['invoices', reference]),
    }
  }
  const everywhere = (shown: boolean) => Object.fromEntries(['portalHistory', 'portalList', 'portalInvoice', 'apiList', 'apiPage', 'apiInvoice', 'siteList', 'customerList', 'invoice', 'simpleInvoice', 'invoices'].map((way) => [way, shown]))

  it('utkastet med den gamla mängden syns ingenstans efter makuleringen, ger ingen webhook och kan inte bli en faktura igen', async () => {
    const id = await priced()
    const { mirror, reference } = await invoiced(id)
    await deliver(whole(11))
    expect(await visible(reference)).toEqual(everywhere(false))
    await db.exec('truncate webhook_log')
    expect(await release(id, 'void_draft')).toMatchObject({ count: 1, remainingHold: null })
    expect(await visible(reference)).toEqual(everywhere(false))
    expect(await events()).toEqual([])
    expect(await underlay(id)).toMatchObject({ invoice_readiness_status: 'cancelled' })
    for (const status of ['draft', 'cancelled', 'issued']) await expect(db.query('update public.customer_invoices set status = $2 where id = $1', [mirror, status])).rejects.toThrow('void_invoice_is_final')
    // Kundens gallring räknar inte med ett makulerat utkast, varken som öppen eller sista faktura.
    expect(await one(`select 'invoice_open' = any(reason_codes) open, grace_anchor_at from public.gridex_portal_relationship_state_v1($1) where customer_id = $2`, [A, own.id])).toEqual({ open: false, grace_anchor_at: null })
  }, LIMIT)

  it.each(['resetInvoiceTestCustomerRun', 'archiveInvoiceTestCustomer'] as const)('testkunden med ett makulerat utkast: %s går igenom och utkastet förblir makulerat', async (command) => {
    const workspace = await import('@/lib/ediel/testing/invoiceTestCenterWorkspace')
    const corrected = await priced(), open = await other()
    const [voided, draft] = [await invoiceItem(corrected), await invoiceItem(open)]
    await deliver(whole(11))
    await release(corrected, 'void_draft')
    const stored = await one<{ row: Row }>('select to_jsonb(c) row from public.customers c where id = $1', [own.id])
    await seed(`update public.customers set is_test_data = true, source = 'invoice_test_center', metadata = metadata || '{"test_center":{"kind":"invoice_test_customer"}}' where id = $1`, [own.id])
    try {
      await workspace[command]({ companyId: A, customerId: own.id, actorUserId: ACTOR })
      expect(await mirrorOf(voided)).toMatchObject({ status: 'void' })
      expect(await mirrorOf(draft)).toMatchObject({ status: 'cancelled' })
      expect(await one('select archived_at is not null archived from public.customers where id = $1', [own.id])).toEqual({ archived: command === 'archiveInvoiceTestCustomer' })
    } finally {
      const { row } = stored
      await seed('update public.customers set is_test_data = $2, source = $3, metadata = $4, archived_at = null, archived_by = null, archive_reason = null where id = $1',
        [own.id, row.is_test_data, row.source, JSON.stringify(row.metadata)])
    }
  }, LIMIT)

  it('en utfärdad faktura som makuleras syns som förut och ger en webhook, och kan inte döljas som ett utkast', async () => {
    const { mirror, reference } = await invoiced(await priced())
    await db.query(`update public.customer_invoices set status = 'issued', issued_at = now() where id = $1`, [mirror])
    expect(await visible(reference)).toEqual(everywhere(true))
    await db.exec('truncate webhook_log')
    await expect(db.query(`update public.customer_invoices set status = 'void' where id = $1`, [mirror])).rejects.toThrow('customer_invoices_void_never_issued_check')
    await db.query(`update public.customer_invoices set status = 'cancelled' where id = $1`, [mirror])
    expect(await visible(reference)).toEqual(everywhere(true))
    expect(await events()).toEqual([{ type: 'invoice.updated', status: 'cancelled' }])
  }, LIMIT)
})

describe('5. Capway', () => {
  it('reservationen före sändningen nekar redan ett beräknat underlag som rättats efter godkännandet', async () => {
    const id = await calculated()
    const invoice = await invoiceItem(id, { provider: 'capway_aptic' })
    const mirror = await one<{ id: string }>('select id from public.customer_invoices where invoice_export_item_id = $1', [invoice])
    const reserve = () => service(`select to_jsonb(public.gridex_reserve_capway_dispatch_entry_v1($1, $2, $3, $4, $5, gen_random_uuid(), 'test', 'create', now(), repeat('a', 64), 'ref', 'key', repeat('b', 64))) r`,
      [A, invoice, mirror.id, INVOICE_RUN, ACTOR]).then(() => null, (error: Error) => error.message)
    // Utan rättelse kommer reservationen förbi underlagets prövning och stannar först vid prissättningens bevis.
    expect(await reserve()).toBe('proof_snapshot_scope_mismatch')
    await deliver(whole(11))
    expect(await reserve()).toBe('billing_finalized_source_basis_required')
  }, LIMIT)

  it('reservationen nekar också en import som rättats efter godkännandet', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id, { provider: 'capway_aptic' })
    const reserve = async () => service(`select to_jsonb(public.gridex_reserve_capway_dispatch_entry_v1($1, $2, $3, $4, $5, gen_random_uuid(), 'test', 'create', now(), repeat('a', 64), 'ref', 'key', repeat('b', 64))) r`,
      [A, invoice, (await mirrorOf(invoice)).id, INVOICE_RUN, ACTOR]).then(() => null, (error: Error) => error.message)
    await deliver(whole(11))
    expect(await underlay(id)).toMatchObject({ billing_block_reason: REVIEW })
    expect(await reserve()).toBe('billing_finalized_source_basis_required')
    expect(await rows('select item_id from gridex_capway_dispatch.entries')).toEqual([])
  }, LIMIT)
})


// Spärrar och kvitton får inte bygga på kolumner som en inloggad med skrivrätt kan ändra själv. Varje angrepp görs
// i en inloggad session, precis som genom PostgREST, och följs av det som angreppet skulle öppna.
describe('6. en inloggad med skrivrätt kan inte skriva om spåren', () => {
  const TRACE = 'billing_delivery_trace_protected'
  const attempt = (sql: string, params: unknown[]) => signedIn(sql, params).then((count) => `ändrade ${count}`, (error: Error) => error.message)
  const CLOSED = /^\s*(?:insert into|update|delete from) public\.(billing_underlays|customer_invoices)\b/i
  /**
   * Angreppet får försöka; svaret är antalet ändrade rader eller felet. Inloggade har ingen skrivrätt i underlag och
   * fakturor. Det prövas först. Sedan ges rätten tillbaka för stunden, så att spärren under den också prövas.
   */
  const attack = async (sql: string, params: unknown[] = []) => {
    const table = CLOSED.exec(sql)?.[1]
    if (!table) return attempt(sql, params)
    expect(await attempt(sql, params)).toBe(`permission denied for table ${table}`)
    await db.exec(`grant insert, update, delete on public.${table} to authenticated`)
    try { return await attempt(sql, params) } finally { await db.exec(`revoke insert, update, delete on public.${table} from authenticated`) }
  }
  /** En rad vars sändning fick timeout, sedan rättad och stoppad: partnern kan ha tagit emot den. */
  const stoppedAfterTimeout = async () => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await deliver(whole(11))
    await send(acceptAll)
    expect(await item(id)).toMatchObject({ status: 'blocked', codes: [REVIEW] })
    return id
  }
  const partnerCheckStillNeeded = async (id: string) => {
    expect(await hold(id)).toBe('exported')
    expect(await exitsFor(id)).toEqual({ [id]: { drafts: 0, exports: 1, uncertainExports: 1, lockedPrices: 0 } })
    await expect(release(id, 'cancel_export')).rejects.toThrow('corrected_export_confirmation_required')
    expect(await release(id, 'cancel_export', true)).toMatchObject({ count: 1, uncertainExports: 1, remainingHold: null })
    expect(await rows('select kind, delivery_uncertain from gridex_billing_source.corrected_exits where underlay_id = $1', [id])).toEqual([{ kind: 'export_cancelled', delivery_uncertain: true }])
    expect(await rows('select status from public.partner_exports')).toEqual([{ status: 'cancelled' }])
  }

  it.each([
    ['partnerradens pekare nollas', 'update public.billing_export_run_items set partner_export_id = null where billing_underlay_id = $1'],
    ['stoppskälet tas bort', `update public.billing_export_run_items set blocker_reasons = '[]' where billing_underlay_id = $1`],
    ['partnerraden pekas om', 'update public.partner_exports set billing_underlay_id = null where billing_underlay_id = $1'],
    ['partnerraden avbryts för hand', `update public.partner_exports set status = 'cancelled' where billing_underlay_id = $1`],
    ['partnerraden får nytt id', 'update public.partner_exports set id = gen_random_uuid() where billing_underlay_id = $1'],
    ['partnerraden tas bort', 'delete from public.partner_exports where billing_underlay_id = $1'],
    ['exportraden tas bort', 'delete from public.billing_export_run_items where billing_underlay_id = $1'],
  ])('%s: intyget krävs ändå och kvittot blir sant', async (_name, sql) => {
    const id = await stoppedAfterTimeout()
    expect.soft(await attack(sql, [id])).toBe(sql.startsWith('delete') ? 'ändrade 0' : TRACE)
    await partnerCheckStillNeeded(id)
  }, LIMIT)

  it.each<[string, string, string]>([
    ...(['payload', 'payload_snapshot', 'adapter_payload_snapshot', 'pricing_line_items'].map((column) => [`exportradens ${column}`, 'billing_export_run_items', `${column} = '{"underlay":{"total_kwh":1}}'`] as [string, string, string])),
    ['exportradens mottagare', 'billing_export_run_items', `invoice_email = 'annan@example.test'`],
    ['exportradens kvittotid', 'billing_export_run_items', 'failed_at = now()'],
    ['partnerexportens innehåll', 'partner_exports', `payload = '{}'`],
    ['partnerexportens svar', 'partner_exports', `response_payload = '{"ok":true}'`],
    ['partnerexportens referens', 'partner_exports', `external_reference = 'X'`],
    ['partnerexportens felorsak', 'partner_exports', `failure_reason = 'Mottagen'`],
  ])('%s kan inte skrivas om före eller efter en sändning', async (_name, table, change) => {
    const id = await priced()
    await exportItem(id)
    await queue()
    const read = () => one<Row>(`select to_jsonb(t) t from public.${table} t where billing_underlay_id = $1`, [id])
    const before = await read()
    expect(await attack(`update public.${table} set ${change} where billing_underlay_id = $1`, [id])).toBe(TRACE)
    expect(await read()).toEqual(before)
    const { bodies } = await send(acceptAll)
    expect(JSON.parse(bodies[0]).rows).toMatchObject([{ amounts: { kwh: 500 } }])
    expect(await attack(`update public.${table} set ${change} where billing_underlay_id = $1`, [id])).toBe(TRACE)
  }, LIMIT)

  const kinds: [string, (id: string) => Promise<unknown>][] = [
    ['oköad', async () => undefined], ['köad', () => queue()], ['osäker efter timeout', () => send(timeout)], ['avvisad av partnern', (id) => send(rejecting(id))],
    ['stoppad för att avtalet avslutats', async () => { await queue(); await queueWithoutContract() }],
  ]
  it.each(kinds)('läget, beredskapen och felorsaken på en rad som är %s skrivs bara av systemet', async (_name, reach) => {
    const id = await priced()
    await exportItem(id)
    await reach(id)
    const read = () => one<Row>('select to_jsonb(t) t from public.billing_export_run_items t where billing_underlay_id = $1', [id])
    const before = await read()
    for (const change of [`export_status = 'restricted_review'`, `export_status = 'not_queued', status = 'ready', last_error = 'x'`, `status = 'cancelled'`, `readiness_status = 'cancelled'`, `last_error = 'Partnern har godkänt raden'`]) {
      expect.soft(await attack(`update public.billing_export_run_items set ${change} where billing_underlay_id = $1`, [id])).toBe(TRACE)
    }
    expect(await read()).toEqual(before)
  }, LIMIT)

  it('en inloggad kan inte släppa en avvisad rad förbi beslutet, och beslutet loggar partnerns eget skäl', async () => {
    const id = await priced()
    await exportItem(id)
    await send(rejecting(id))
    for (const change of [`export_status = 'ready_for_retry'`, `export_status = 'not_queued'`, `last_error = 'Mottagen'`]) {
      expect.soft(await attack(`update public.billing_export_run_items set ${change} where billing_underlay_id = $1`, [id])).toBe(TRACE)
    }
    expect((await send(acceptAll)).bodies).toEqual([])
    await settle(id, 'release')
    expect(await rows(`select metadata ->> 'rejection' reason from public.audit_logs where action = 'partner_export.rejection_released'`)).toEqual([{ reason: 'Kunden är okänd' }])
  }, LIMIT)

  it('en inloggad kan inte stoppa en osäker rad för att få samma underlag skickat i en annan körning', async () => {
    const id = await priced()
    await exportItem(id)
    await send(timeout)
    expect.soft(await attack(`update public.billing_export_run_items set status = 'blocked', readiness_status = 'blocked', export_status = 'blocked' where billing_underlay_id = $1`, [id])).toBe(TRACE)
    expect(await secondRun(id)).toEqual(ALREADY_ACTIVE)
  }, LIMIT)

  it('en egen exportrad med påhittad mängd kan inte läggas in i en körning', async () => {
    const id = await priced()
    expect(await attack(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, payload_snapshot)
      values ($1, $2, $3, $4, $5, 'ready', 'ready', '{"underlay":{"total_kwh":1}}')`, [A, RUN, id, own.contract, own.id])).toBe(TRACE)
    expect(await queue()).toMatchObject({ queued: 0 })
  }, LIMIT)

  it.each([
    ['läget', `status = 'sent'`], ['antalet skickade', 'rows_sent = 9'], ['mottagaren', `target_system = 'annan'`], ['partnerns svar', `partner_response_log = '[{"ok":true}]'`], ['nyckeln', `idempotency_key = 'x'`],
  ])('exportkörningens spår kan inte skrivas om: %s', async (_name, change) => {
    // Tabellen kan inte läsas av en inloggad, men skrivas utan villkor.
    expect(await attack(`update public.billing_export_runs set ${change}`)).toBe(TRACE)
    expect(await attack(`insert into public.billing_export_runs(company_id, period_month, idempotency_key) values ($1, '2026-11', 'lånad')`, [A])).toBe(TRACE)
    expect(await attack(`update public.billing_export_runs set metadata = '{"not":"kontrollerad"}'`)).toBe('ändrade 1')
  }, LIMIT)

  it('en pekare som redan är nollad döljer inte partnerraden', async () => {
    const id = await stoppedAfterTimeout()
    await seed('update public.billing_export_run_items set partner_export_id = null where billing_underlay_id = $1', [id])
    await partnerCheckStillNeeded(id)
  }, LIMIT)

  it.each([
    ['sändningstiden', 'update public.partner_exports set sent_at = null, status = \'failed\' where billing_underlay_id = $1'],
    ['raden', `update public.billing_export_run_items set status = 'blocked', readiness_status = 'blocked', export_status = 'blocked', partner_result_type = 'none', sent_at = null where billing_underlay_id = $1`],
  ])('en skickad export kan inte göras oskickad genom %s', async (_name, sql) => {
    const id = await priced()
    await exportItem(id)
    await queue()
    await send(acceptAll)
    expect.soft(await attack(sql, [id])).toBe(TRACE)
    await deliver(whole(11))
    expect(await item(id)).toMatchObject({ export_status: 'sent' })
    expect(await partner(id)).toMatchObject({ status: 'sent' })
    await expect(release(id, 'cancel_export', true)).rejects.toThrow('corrected_release_not_applicable')
  }, LIMIT)

  it('en rad som bara har märkts som skickad före rättelsen räknas inte som historik', async () => {
    const id = await priced(), healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    expect.soft(await attack(`update public.billing_export_run_items set export_status = 'sent' where billing_underlay_id = $1`, [id])).toBe(TRACE)
    expect.soft(await attack(`update public.billing_export_run_items set billing_underlay_id = $2 where billing_underlay_id = $1`, [id, healthy])).toBe(TRACE)
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 1, blocked: 1 })
    expect(await item(id)).toMatchObject({ status: 'blocked', codes: [REVIEW] })
  }, LIMIT)

  it('en partnerexport för ett underlag kan inte läggas in, inte heller utan systemets nyckel', async () => {
    const id = await priced()
    const insert = (columns: string, values: string) => attack(`insert into public.partner_exports(company_id, customer_id, target_system, status, adapter_key, payload_version, ${columns}) values ($1, $2, 'x', 'sent', 'x', 'x', ${values})`, [A, own.id])
    expect.soft(await insert('billing_underlay_id, export_kind', `'${id}', 'customer_snapshot'`)).toBe(TRACE)
    expect.soft(await insert('export_kind', `'billing_underlay'`)).toBe(TRACE)
    expect(await insert('export_kind', `'customer_snapshot'`)).toBe('ändrade 1')
    expect(await hold(id)).toBeNull()
  }, LIMIT)

  it('ett kvitto kan inte ändras, tas bort eller tömmas, inte heller av systemets ägare', async () => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    await queue()
    await release(id, 'cancel_export')
    const read = () => rows('select * from gridex_billing_source.corrected_exits where underlay_id = $1', [id])
    const before = await read()
    expect(before).toHaveLength(1)
    for (const sql of ['update gridex_billing_source.corrected_exits set delivery_uncertain = true', 'delete from gridex_billing_source.corrected_exits', 'truncate gridex_billing_source.corrected_exits']) await expect(db.exec(sql)).rejects.toThrow()
    for (const run of [signedIn, service]) await expect(run('select to_jsonb(x) r from gridex_billing_source.corrected_exits x')).rejects.toThrow('permission denied')
    expect(await read()).toEqual(before)
  }, LIMIT)

  it.each([
    ['partnerrad', `insert into public.partner_exports(company_id, customer_id, export_kind, target_system, status, adapter_key, payload_version, idempotency_key)
      select company_id, customer_id, 'billing_underlay', 'billing_partner', 'failed', 'x', 'x', 'billing-export-run-item:' || id from public.billing_export_run_items where billing_underlay_id = $1`],
    ['exportrad', `insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, customer_id, idempotency_key)
      select company_id, billing_export_run_id, billing_underlay_id, customer_id, 'billing-export-run-item:' || id from public.billing_export_run_items where billing_underlay_id = $1`],
  ])('en %s med systemets nyckel kan inte läggas in i förväg', async (_name, sql) => {
    const id = await priced()
    await exportItem(id)
    expect.soft(await attack(sql, [id])).toBe(TRACE)
    await queue()
    await deliver(whole(11))
    await send(acceptAll)
    await partnerCheckStillNeeded(id)
  }, LIMIT)

  it('en avbruten rad kan inte byta id och köas igen när fakturan senare får stå fast', async () => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    await queue()
    await seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])
    const stopped = await item(id)
    expect(await release(id, 'cancel_export')).toMatchObject({ remainingHold: 'locked' })
    const tried = await attack('update public.billing_export_run_items set id = gen_random_uuid() where billing_underlay_id = $1', [id])
    // Inte ens ett beslut att mängden står fast släpper den avbrutna raden.
    await seed(`insert into gridex_billing_source.correction_decisions(task_id, company_id, underlay_id, decision, actor_user_id, decided_at) values (gen_random_uuid(), $1, $2, 'invoice_stands', $3, clock_timestamp())`, [A, id, ACTOR])
    expect.soft(await attack(`update public.billing_export_run_items set status = 'ready', readiness_status = 'ready', export_status = 'not_queued' where billing_underlay_id = $1`, [id])).toBe('corrected_export_cancelled')
    expect(await queue()).toMatchObject({ queued: 0 })
    expect(await item(id)).toMatchObject({ id: stopped.id, status: 'blocked' })
    expect(tried).toBe('billing_export_item_identity_fixed')
    // Inte heller systemet byter id på en exportrad: kvittot följer id.
    await expect(service('update public.billing_export_run_items set id = gen_random_uuid() where billing_underlay_id = $1 returning to_jsonb(id) r', [id])).rejects.toThrow('billing_export_item_identity_fixed')
  }, LIMIT)

  const attempted: [string, string, string][] = [
    ['ett sändningsförsök', 'update public.invoice_export_items set attempt_count = 1 where id = $1', 'corrected_draft_already_sent'],
    ['osäker leverans hos Capway', `update public.invoice_export_items set provider = 'capway_aptic', provider_delivery_uncertain = true where id = $1`, 'corrected_draft_already_sent'],
    ['ett GDPR-håll', `update public.invoice_export_items set status = 'restricted_review' where id = $1`, 'corrected_draft_restricted'],
  ]
  it.each(attempted)('utkastets koppling kan inte nollas för att dölja %s', async (_name, change, error) => {
    const id = await priced()
    const invoice = await invoiceItem(id), mirror = await mirrorOf(invoice)
    await deliver(whole(11))
    await seed(change, [invoice])
    for (const column of ['invoice_export_item_id', 'billing_underlay_id']) expect.soft(await attack(`update public.customer_invoices set ${column} = null where id = $1`, [mirror.id])).toBe(TRACE)
    await expect(release(id, 'void_draft')).rejects.toThrow(error)
    // Även när kopplingen redan är bruten nekas makuleringen.
    await seed('update public.customer_invoices set invoice_export_item_id = null where id = $1', [mirror.id])
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_draft_link_missing')
    expect(await one('select status from public.customer_invoices where id = $1', [mirror.id])).toEqual({ status: 'draft' })
    expect(await audit('draft_voided')).toEqual([])
  }, LIMIT)

  it('utkastets koppling kan inte nollas för att dölja en skapad fil', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await createFile([invoice])
    await deliver(whole(11))
    expect.soft(await attack('update public.customer_invoices set invoice_export_item_id = null where invoice_export_item_id = $1', [invoice])).toBe(TRACE)
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_draft_in_file')
  }, LIMIT)

  it('ett utkast bland två rader makuleras inte när den andra raden saknar koppling', async () => {
    const id = await priced()
    const first = await invoiceItem(id)
    await seed(`update public.pricing_runs set status = 'superseded' where billing_underlay_id = $1`, [id])
    const second = await invoiceItem(id)
    await deliver(whole(11))
    await seed('update public.customer_invoices set invoice_export_item_id = null where invoice_export_item_id = $1', [second])
    await seed(`update public.customer_invoices set status = 'cancelled' where billing_underlay_id = $1 and invoice_export_item_id is null`, [id])
    await expect(release(id, 'void_draft')).rejects.toThrow('corrected_draft_link_missing')
    expect(await mirrorOf(first)).toMatchObject({ status: 'draft' })
  }, LIMIT)

  it('ett utkast kan inte märkas som utfärdat för att få stå fast och gå till fil', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    expect.soft(await attack(`update public.customer_invoices set status = 'issued', issued_at = now() where invoice_export_item_id = $1`, [invoice])).toBe(TRACE)
    await expect(stands()).rejects.toThrow('billing_correction_invoice_not_issued')
    expect(await select()).toEqual([])
  }, LIMIT)

  it.each([
    ['märket', 'billing_block_reason = null'],
    ['märket och läget', `billing_block_reason = null, readiness_status = 'ready', status = 'validated'`],
    ['beslutet', `metadata = '{"billing_correction_review":{"decision":"invoice_stands"}}'`],
    ['id', 'id = gen_random_uuid()'],
    ['exportdagen', `exported_at = now()`],
  ])('ett rättat underlag kan inte släppas genom att %s ändras', async (_name, change) => {
    const id = await priced()
    await exportItem(id)
    await deliver(whole(11))
    expect(await underlay(id)).toMatchObject({ billing_block_reason: REVIEW })
    expect.soft(await attack(`update public.billing_underlays set ${change} where id = $1`, [id])).toBe('billing_corrected_underlay_protected')
    expect(await queue()).toMatchObject({ queued: 0, blocked: 1 })
    expect(await item(id)).toMatchObject({ status: 'blocked', codes: [REVIEW] })
  }, LIMIT)

  const invoiceColumns = 'company_id, customer_id, invoice_reference, partner_invoice_reference, status'
  it.each<[string, string, string?]>([
    ['en ny faktura på underlaget', `insert into public.customer_invoices(${invoiceColumns}, billing_underlay_id) select company_id, customer_id, 'PÅHITT', 'pending:PÅHITT', 'issued', id from public.billing_underlays where id = $1`],
    ['en lös faktura som kopplas', `update public.customer_invoices set status = 'issued', billing_underlay_id = $1 where invoice_reference = 'LÖS'`,
      `insert into public.customer_invoices(${invoiceColumns}) select company_id, customer_id, 'LÖS', 'pending:LÖS', 'draft' from public.billing_underlays where id = $1`],
    ['en ny exportrad med kvitto', `insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, customer_id, partner_result_type) select company_id, '${RUN}', id, customer_id, 'accepted' from public.billing_underlays where id = $1`],
    ['en lös partnerexport som kopplas', `update public.partner_exports set status = 'sent', export_kind = 'billing_underlay', billing_underlay_id = $1 where adapter_key = 'lös'`,
      `insert into public.partner_exports(company_id, customer_id, export_kind, target_system, status, adapter_key, payload_version) select company_id, customer_id, 'customer_snapshot', 'crm', 'failed', 'lös', 'x' from public.billing_underlays where id = $1`],
    ['underlagets exportdag', 'update public.billing_underlays set exported_at = now() where id = $1'],
    ['underlagets status', `update public.billing_underlays set status = 'exported' where id = $1`],
    ['underlagets fakturaläge', `update public.billing_underlays set invoice_readiness_status = 'invoiced', invoice_export_locked_at = now() where id = $1`],
  ])('%s före rättelsen låter inte en mängd utan faktura stå fast', async (_name, sql, prepare) => {
    const id = await priced()
    if (prepare) await seed(prepare, [id])
    expect.soft(await attack(sql, [id])).toBe(TRACE)
    await deliver(whole(11))
    expect(await hold(id)).toBe(null)
  }, LIMIT)

  it('ett underlag utan rättelse, och exporter utan underlag, ändras som förut', async () => {
    const id = await priced()
    expect.soft(await attack(`update public.billing_underlays set readiness_status = 'pending' where id = $1`, [id])).toBe('ändrade 1')
    const loose = uuid(0x7301)
    await seed(`insert into public.partner_exports(id, company_id, customer_id, export_kind, target_system, status, adapter_key, payload_version) values ($1, $2, $3, 'customer_snapshot', 'crm', 'queued', 'x', 'x')`, [loose, A, own.id])
    try { expect(await attack(`update public.partner_exports set status = 'failed' where id = $1`, [loose])).toBe('ändrade 1') } finally { await seed('delete from public.partner_exports where id = $1', [loose]) }
    const invoice = uuid(0x7302)
    await seed(`insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, 'FRI-1', 'pending:FRI-1', 'draft')`, [invoice, A, own.id])
    expect.soft(await attack(`update public.customer_invoices set status = 'cancelled' where id = $1`, [invoice])).toBe('ändrade 1')
    await seed('delete from public.customer_invoices where id = $1', [invoice])
  }, LIMIT)

  it('tabellerna som avgör en faktura och en rättelse kan inte skrivas av en inloggad', async () => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    for (const sql of [`update public.invoice_export_items set billing_underlay_id = null where id = $1`, `delete from public.invoice_export_items where id = $1`]) expect.soft(await attack(sql, [invoice])).toBe('ändrade 0')
    expect.soft(await attack('delete from public.customer_invoices where invoice_export_item_id = $1', [invoice])).toBe('ändrade 0')
    for (const table of ['corrected_exits', 'correction_decisions', 'correction_journal']) expect.soft(await attack(`delete from gridex_billing_source.${table}`)).toContain('permission denied')
  }, LIMIT)
})

describe('7. åtgärden hör till uppgiften och till den som får hantera kunden', () => {
  const HANDLER = uuid(23)
  const site = (change: string) => seed(`update public.customer_sites set ${change} where id = $1`, [own.site])
  const allow = () => seed(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) values ($1, $2, $3, 'customers.protected_identity.manage', 'allow', 'active', true)`, [ACTOR, A, HANDLER])
  beforeAll(() => seed(`insert into public.permissions(id, key, name, is_active) values ($1, 'customers.protected_identity.manage', 'x', true) on conflict do nothing`, [HANDLER]))

  it('uppgiften kan inte pekas om till en annan kunds eller en annan månads underlag', async () => {
    const id = await priced()
    await invoiceItem(id)
    const foreign = await priced({ customer_id: next.id, site_id: null, metering_point_id: null, contract_id: next.contract, contract_price_snapshot_id: next.price, readiness_status: 'blocked', billing_block_reason: REVIEW })
    const invoice = await invoiceItem(foreign, { customer_id: next.id, customer_contract_id: next.contract })
    await seed('update public.customer_invoices set customer_id = $1, customer_contract_id = $2 where invoice_export_item_id = $3', [next.id, next.contract, invoice])
    await deliver(whole(11))
    const task = await taskOf(id)
    // Personen ser ett underlag men uppgiften pekar på ett annat.
    await expect(release(foreign, 'void_draft', false, A, ACTOR, task)).rejects.toThrow('corrected_release_not_found')
    expect(await signedIn(`update public.customer_operation_tasks set metadata = metadata || jsonb_build_object('billingUnderlayId', $2::text) where id = $1`, [task, foreign])).toBe(1)
    await expect(release(foreign, 'void_draft', false, A, ACTOR, task)).rejects.toThrow('corrected_release_not_found')
    await expect(release(id, 'void_draft', false, A, ACTOR, task)).rejects.toThrow('corrected_release_not_found')
    expect(await rows('select status from public.customer_invoices group by status')).toEqual([{ status: 'draft' }])
  }, LIMIT)

  it.each([
    ['skyddad', () => seed(`insert into public.customer_protected_identities(id, company_id, customer_id) values ($1, $2, $3)`, [uuid(0x7401), A, own.id])],
    ['oavgjord', () => site('protected_identity = true')],
  ])('%s kund: bara den med behörigheten får makulera', async (name, mark) => {
    const id = await priced()
    const invoice = await invoiceItem(id)
    await deliver(whole(11))
    await mark()
    try {
      await expect(release(id, 'void_draft')).rejects.toThrow('protected_customer_handler_required')
      expect(await mirrorOf(invoice)).toMatchObject({ status: 'draft' })
      await allow()
      expect(await release(id, 'void_draft')).toMatchObject({ count: 1 })
      expect(await rows(`select actor_user_id actor from public.audit_logs where action = 'protected_identity.case_viewed'`)).toEqual(name === 'skyddad' ? [{ actor: ACTOR }] : [])
    } finally {
      await seed('delete from public.customer_protected_identities')
      await site('protected_identity = false')
      await seed('delete from public.user_permissions where permission_id = $1', [HANDLER])
    }
  }, LIMIT)

  it('en skyddad kunds avvisade rad avgörs bara av den med behörigheten', async () => {
    const id = await priced()
    await exportItem(id)
    await send(rejecting(id))
    await seed(`insert into public.customer_protected_identities(id, company_id, customer_id) values ($1, $2, $3)`, [uuid(0x7401), A, own.id])
    try {
      for (const action of ['release', 'cancel'] as const) await expect(settle(id, action, true)).rejects.toThrow('protected_customer_handler_required')
      expect(await item(id)).toMatchObject({ status: 'ready_for_retry', export_status: 'failed' })
      await allow()
      expect(await settle(id, 'cancel')).toMatchObject({ action: 'cancel' })
    } finally {
      await seed('delete from public.customer_protected_identities')
      await seed('delete from public.user_permissions where permission_id = $1', [HANDLER])
    }
  }, LIMIT)

  it('hållistan bär kundens id, så att den gemensamma masken döljer en skyddad kunds rad', async () => {
    const { maskProtectedCustomers, RESTRICTED_CUSTOMER_LABEL } = await import('@/lib/customers/protectedCustomerMask')
    await invoiceItem(await priced())
    await deliver(whole(11))
    const [entry] = await heldOut()
    expect(entry).toMatchObject({ customerId: own.id })
    expect(maskProtectedCustomers([{ ...entry, invoiceReference: 'Anna Exempel' }], new Set([own.id]), { page: true })).toMatchObject([{ invoiceReference: RESTRICTED_CUSTOMER_LABEL }])
  }, LIMIT)
})

describe('8. hela kedjan med den verkliga beredningen', () => {
  const MONTH = '2026-11'
  const settings = { payment_terms_due_days: 30, invoice_profile: { id: 'std', distribution_method: 'email', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' } }
  /** Fast pris: 1 kr per kWh, moms 25 procent. */
  const price = [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1, label: 'Fast pris' }]

  /** Bolaget, kunden och avtalet som den verkliga beredningen kräver. */
  beforeAll(async () => {
    // Registret som händelseloggens trigger slår upp i fylls av migreringarna, inte av schemafångsten.
    await db.exec(readMigration('20261001012305_ediel_customer_record_class_retention.sql').match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0])
    await seed('update public.companies set billing_settings = $2 where id = $1', [A, JSON.stringify(settings)])
    await seed(`update public.customers set full_name = 'Prov Kund', email = 'prov@example.test', invoice_email = 'prov@example.test', billing_street = 'Gatan 1', billing_postal_code = '11122', billing_city = 'Stockholm' where id = $1`, [own.id])
    await seed(`update public.customer_contracts set contract_type = 'fixed', fixed_price_ore_per_kwh = 100, invoice_email = 'prov@example.test', signed_at = '2026-01-01' where id = $1`, [own.contract])
    await seed(`update public.contract_price_snapshots set pricing_model = 'fixed', base_price_components_snapshot = $2 where id = $1`, [own.price, JSON.stringify(price)])
    await seed(`update public.companies set legal_name = 'Provbolaget AB', org_number = '556000-0001' where id = $1`, [A])
    await seed(`insert into public.billing_provider_connections(company_id, provider, environment, status) values ($1, 'file_export', 'test', 'active')`, [A])
  }, LIMIT)
  const flow = async () => {
    const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
    const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
    const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
    const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
    const path = { provider: 'file_export', environment: 'test' } as const
    // Bolagets villkor fryses bara på ett prisberäknat underlag. Priset räknas därför först, som i /api/internal/pricing/preview.
    const prepare = async () => {
      expect(await calculatePricingPreviewForBillingMonth({ companyId: A, billingMonth: MONTH, persist: true })).toMatchObject({ priced: 1, errors: [] })
      return prepareInvoiceDraftsForReview({ companyId: A, billingMonth: MONTH, ...path, actorUserId: ACTOR })
    }
    const approve = async () => {
      const { sha256 } = await readInvoiceApprovalSelection({ companyId: A, billingMonth: MONTH, ...path })
      return approveAndSendReadyInvoicesForMonth({ companyId: A, billingMonth: MONTH, actorUserId: ACTOR, reviewedSelectionSha256: sha256, expectedPath: path })
    }
    return { path, prepare, approve }
  }

  it('makulering, omräkning, beredning, godkännande, urval och fil bär bara den rättade mängden', async () => {
    const { createInvoiceFile, previewInvoiceFileSelection } = await import('@/lib/billing/invoiceFileExport')
    const { path, prepare, approve } = await flow()
    const drafts = () => rows<Row>(`select i.billing_underlay_id underlay, i.status item, c.status invoice, i.total_kwh::float8 kwh, i.amount_inc_vat::float8 amount
      from public.invoice_export_items i join public.customer_invoices c on c.invoice_export_item_id = i.id order by i.created_at`)

    const old = await calculated()
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(await drafts()).toEqual([{ underlay: old, item: 'pending', invoice: 'draft', kwh: 500, amount: 625 }])
    expect(await approve()).toMatchObject({ approved: 1, failed: 0, errors: [] })
    expect(await select()).toHaveLength(1)

    // Rättelsen stoppar utkastet. Personen makulerar det och månaden räknas om.
    await deliver(whole(11))
    expect(await select()).toEqual([])
    expect(await release(old, 'void_draft')).toMatchObject({ count: 1, releasedPricingRuns: 1, remainingHold: null })
    const ready = await recalculated(old, 11)
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(await drafts()).toEqual([
      { underlay: old, item: 'cancelled', invoice: 'void', kwh: 500, amount: 625 },
      { underlay: ready, item: 'pending', invoice: 'draft', kwh: 11, amount: 13.75 },
    ])
    expect(await select()).toEqual([])
    expect(await approve()).toMatchObject({ approved: 1, failed: 0, errors: [] })

    const selection = await previewInvoiceFileSelection({ companyId: A, billingMonth: MONTH, ...path })
    expect(selection).toHaveLength(1)
    const file = await createInvoiceFile({ companyId: A, billingMonth: MONTH, actorUserId: ACTOR, exportIntentId: uuid(0x8001), exportIntentScope: { ...path, selection } })
    expect(file).toMatchObject({ rowCount: 1, replayed: false })
    expect(await one('select row_count, total_inc_vat::float8 total from public.invoice_export_files where id = $1', [file.fileId])).toEqual({ row_count: 1, total: 13.75 })
    expect(await service('select public.gridex_begin_invoice_file_transfer_v1($1, $2, $3) r', [A, file.fileId, ACTOR])).toMatchObject({ status: 'allowed' })
  }, LIMIT)

  it('ett godkännande av en faktura vars import har rättats väntar på uppgiften och räknas för sig', async () => {
    const { approve } = await flow()
    const invoice = await invoiceItem(await priced(), { metadata: '{}' })
    await seed(`update public.customer_invoices set calculation_snapshot_sha256 = repeat('c', 64), amount_inc_vat = 625 where invoice_export_item_id = $1`, [invoice])
    await deliver(whole(11))
    expect(await approve()).toMatchObject({ approved: 0, failed: 0, approvalCorrectionReview: 1, errors: [] })
    expect(await one(`select metadata -> 'approval' ->> 'status' approval from public.invoice_export_items where id = $1`, [invoice])).toEqual({ approval: null })
  }, LIMIT)
})
