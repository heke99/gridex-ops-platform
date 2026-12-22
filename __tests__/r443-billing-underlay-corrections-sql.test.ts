// r443: rättad mätuppgift för en period som redan har ett fakturaunderlag
// SQL-funktionerna är de verkliga: hela supabase/schema.sql plus 20261222050000 (spärren) och
// 20261223820000 i PGlite. Utbytta gränser, som har egna prov: läsningen av originalmeddelandets
// bindning (stored_contract_v1), källans och leveransens kvalificering (bases_v1,
// billing_supply_basis_v1) och intaget av blandade E66 (mixed_billing_admission_v2).
// Verklig samtidighet mellan två sessioner prövas i scripts/ediel-utilts-err-gateway-native.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, ACTOR, RUN, LIMIT, NIGHT, NOVEMBER, billed, calculate, consume, day, daily, db, deliver, foreign, live, manual, month, next, one, own, receive, rows, seed, service, supplyTo, tasks, underlay, uuid, whole, bootUnderlayDatabase, closeUnderlayDatabase, resetUnderlays, type Row,
} from './helpers/billingUnderlayFixture'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

beforeAll(bootUnderlayDatabase, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(resetUnderlays)

describe('rättelse innan underlaget är fakturerat, exporterat eller låst', () => {
  it('det nya mottagna underlaget är det enda levande, det gamla finns kvar med orsak, och en omkörning ändrar inget', async () => {
    const first = await deliver(whole(500))
    const { message, underlay: corrected } = await deliver(whole(11))
    expect(await live()).toEqual([{ id: corrected.id, kwh: 11, source: 'ediel_utilts' }])
    expect(await underlay(first.underlay.id)).toMatchObject({ status: 'failed', total_kwh: 500, readiness_status: 'blocked', billing_block_reason: 'billing_underlay_replaced',
      metadata: { billing_replacement: { state: 'replaced', byUnderlayId: corrected.id, reason: 'newer_metering_values', previousStatus: 'received', totalKwh: 500 } } })
    expect(await rows('select event_type, metadata->>\'by_underlay_id\' by, created_by from public.billing_underlay_events')).toEqual([{ event_type: 'underlay_replaced', by: corrected.id, created_by: ACTOR }])
    expect(await tasks()).toEqual([])
    const before = await rows('select * from public.billing_underlays order by id')
    expect((await consume(message)).id).toBe(corrected.id)
    expect((await consume(first.message)).id).toBe(first.underlay.id)
    expect(await rows('select * from public.billing_underlays order by id')).toEqual(before)
    // Och en andra rättelse ersätter den första.
    await deliver(whole(12))
    expect(await billed()).toBe(12)
    expect(await live()).toHaveLength(1)
  }, LIMIT)

  it('ett färdigt månadsunderlag ersätts, och omräkningen fakturerar den nya mängden en gång', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    expect(await live()).toEqual([{ id: ready, kwh: 500, source: 'normalized_metering_values' }])
    const { underlay: corrected } = await deliver(whole(11))
    expect(await live()).toEqual([{ id: corrected.id, kwh: 11, source: 'ediel_utilts' }])
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'recalculate', existing: ready, corrected: corrected.id, was: 500, now: 11 }])
    const [recalculated] = await calculate([month])
    expect(recalculated).not.toBe(ready)
    expect(await live()).toEqual([{ id: recalculated, kwh: 11, source: 'normalized_metering_values' }])
    expect((await underlay(corrected.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: recalculated })
    expect(await tasks()).toMatchObject([{ status: 'done' }])
    // Månadskörningen går var sjätte timme: samma värden ger samma rad.
    expect(await calculate([month])).toEqual([recalculated])
    expect(await billed()).toBe(11)
    // Det gamla underlagets rader och källbindning är orörda.
    expect(await one('select count(*)::int n from public.billing_underlay_items where billing_underlay_id = $1', [ready])).toEqual({ n: 1 })
    expect(await one('select exact_total_kwh::float8 kwh from gridex_billing_source.underlay_bindings where underlay_id = $1', [ready])).toEqual({ kwh: 500 })
  }, LIMIT)

  it('ett ofärdigt månadsunderlag stoppar inte meddelandet', async () => {
    const [blocked] = await calculate([{ ...month, ready: false }])
    const { underlay: received } = await deliver(whole(500))
    expect(await live()).toEqual([{ id: received.id, kwh: 500, source: 'ediel_utilts' }])
    expect((await underlay(blocked)).billing_block_reason).toBe('billing_underlay_replaced')
    await calculate([month])
    expect(await live()).toMatchObject([{ kwh: 500, source: 'normalized_metering_values' }])
    expect(await tasks()).toEqual([])
  }, LIMIT)

  it('samma mängd en gång till ändrar inte ett färdigt månadsunderlag', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    const before = await underlay(ready)
    const { underlay: again } = await deliver(whole(500))
    expect(await underlay(ready)).toEqual(before)
    expect((await underlay(again.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: ready, reason: 'already_included' })
    expect(await billed()).toBe(500)
    expect(await tasks()).toEqual([])
  }, LIMIT)
})

describe('underlaget är redan fakturerat, exporterat eller låst', () => {
  const cases: [string, string, (id: string) => Promise<unknown>][] = [
    ['fakturautkast', 'invoiced', (id) => seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, 'r', 'r', 'draft')`, [A, own.id, id])],
    ['fakturarad', 'invoiced', (id) => seed(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id) values ($1, $2, $3)`, [A, RUN, id])],
    ['export till partner', 'exported', (id) => seed(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system, adapter_key, payload_version) values ($1, $2, $3, 'partner', 'partner', 'v1')`, [A, own.id, id])],
    ['klar rad i en exportkörning', 'exported', (id) => seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'ready')`, [A, RUN, id])],
    ['låst underlag', 'locked', (id) => seed('update public.billing_underlays set invoice_export_locked_at = now() where id = $1', [id])],
    ['låst pris', 'locked', (id) => seed(`insert into public.pricing_runs(company_id, billing_underlay_id, status) values ($1, $2, 'locked')`, [A, id])],
    ['låst fakturaperiod', 'locked', () => seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])],
  ]
  it.each(cases)('%s: underlaget är orört, uppgiften sparas och en person får båda mängderna', async (_name, reason, bind) => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await bind(ready)
    const before = await underlay(ready)
    const { message, underlay: corrected } = await deliver(whole(11))
    expect(corrected).toMatchObject({ status: 'failed', total_kwh: 11, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await underlay(ready)).toEqual(before)
    expect(await live()).toMatchObject([{ id: ready, kwh: 500 }])
    const [task, ...others] = await tasks()
    expect(others).toEqual([])
    expect(task).toMatchObject({ status: 'open', reason, existing: ready, corrected: corrected.id, was: 500, now: 11 })
    expect(task.description).toContain('500 kWh för 2026-11-01 00:00 till 2026-12-01 00:00')
    expect(task.description).toContain('11 kWh')
    // Omsändning och en ännu nyare rättelse: fortfarande en uppgift, nu med den senaste mängden.
    expect((await consume(message)).id).toBe(corrected.id)
    expect(await tasks()).toHaveLength(1)
    const { underlay: latest } = await deliver(whole(12))
    expect(await tasks()).toMatchObject([{ status: 'open', reason, corrected: latest.id, was: 500, now: 12 }])
    expect(await underlay(ready)).toEqual(before)
    // Omräkningen rör inte heller det fakturerade underlaget.
    await expect(calculate([month])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
    expect(await billed()).toBe(500)
  }, LIMIT)

  it('en blockerad rad i en exportkörning och ett avbrutet utkast räknas inte som fakturering', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'blocked')`, [A, RUN, ready])
    await seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, 'r', 'r', 'cancelled')`, [A, own.id, ready])
    await deliver(whole(11))
    expect(await billed()).toBe(11)
  }, LIMIT)

  it('ett exporterat importunderlag har inga bundna värden att jämföra med: en person får uppgiften även vid samma summa', async () => {
    const imported = await manual({ status: 'received', exported_at: new Date().toISOString() })
    await deliver(whole(500))
    expect(await tasks()).toMatchObject([{ reason: 'exported', existing: imported, was: 500, now: 500 }])
    expect(await billed()).toBe(500)
  }, LIMIT)
})

describe('samtidighet och ordning', () => {
  it('ett äldre svar som blir klart sent ersätter inte det nyare', async () => {
    const older = await receive(whole(500))
    const { underlay: newer } = await deliver(whole(11))
    const late = await consume(older)
    expect(late).toMatchObject({ status: 'failed', billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await live()).toMatchObject([{ id: newer.id, kwh: 11 }])
    await calculate([month])
    expect(await billed()).toBe(11)
    expect((await underlay(late.id)).billing_block_reason).toBe('billing_underlay_replaced')
  }, LIMIT)

  it('en export som hann läsa det gamla underlaget nekas när rättelsen är sparad', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await deliver(whole(11))
    const refused = { code: '23514', message: 'billing_underlay_replaced' }
    const as = async (sql: string, params: unknown[]) => {
      // Tabellens övriga skrivspärrar har egna prov; här gäller bara den nya.
      const table = /into ([a-z_.]+)/.exec(sql)![1]
      await db.exec(`alter table ${table} disable trigger user; alter table ${table} enable trigger billing_underlay_replaced_guard`)
      try { return await db.query(sql, params) } finally { await db.exec(`alter table ${table} enable trigger user`) }
    }
    await expect(as(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system, adapter_key, payload_version) values ($1, $2, $3, 'partner', 'partner', 'v1')`, [A, own.id, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'ready')`, [A, RUN, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference) values ($1, $2, $3, 'r')`, [A, own.id, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id) values ($1, $2, $3)`, [A, RUN, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.pricing_runs(company_id, billing_underlay_id, status) values ($1, $2, 'locked')`, [A, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values ($1, $2, gen_random_uuid(), '{}')`, [A, ready])).rejects.toMatchObject(refused)
    // Den blockerade raden i en exportrapport är tillåten, och underlaget kan inte väckas igen.
    await as(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'blocked')`, [A, RUN, ready])
    await expect(db.query(`update public.billing_underlays set status = 'validated' where id = $1`, [ready])).rejects.toMatchObject(refused)
    expect(await billed()).toBe(11)
  }, LIMIT)
})

describe('delar av månaden', () => {
  it('en rättad dag i en månad tappar inga andra dagar', async () => {
    await deliver(daily(1, 30, 10))
    const [ready] = await calculate([month])
    const { underlay: oneDay } = await deliver(daily(28, 28, 4))
    // Månadsunderlaget ligger kvar med alla dagar men stoppas av rättelsejournalen tills det räknats om.
    expect(await live()).toMatchObject([{ id: ready, kwh: 300 }])
    expect(await one('select count(*)::int n from gridex_billing_source.correction_journal where underlay_id = $1', [ready])).toEqual({ n: 1 })
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'partial', existing: ready, was: 300, now: 4 }])
    const [recalculated] = await calculate([month])
    expect(await live()).toMatchObject([{ id: recalculated, kwh: 294 }])
    expect((await underlay(ready)).metadata.billing_replacement).toMatchObject({ byUnderlayId: recalculated, reason: 'corrected_metering_values' })
    expect((await underlay(oneDay.id)).billing_block_reason).toBe('billing_underlay_replaced')
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('två svar för var sin del av månaden: inga dagar tappas och månaden faktureras en gång', async () => {
    const { underlay: first } = await deliver(daily(1, 14, 10))
    const { underlay: second } = await deliver(daily(15, 30, 20))
    expect(second).toMatchObject({ status: 'failed', total_kwh: 320, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await live()).toMatchObject([{ id: first.id, kwh: 140 }])
    expect(await tasks()).toEqual([])
    const [ready] = await calculate([month])
    expect(await live()).toMatchObject([{ id: ready, kwh: 460 }])
    for (const id of [first.id, second.id]) expect((await underlay(id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: ready })
  }, LIMIT)

  it('en rättelse av bara ett register ersätter inte summan av båda', async () => {
    const both = await deliver([...daily(1, 30, 10), ...daily(1, 30, 5, NIGHT)])
    expect(both.underlay.total_kwh).toBe(450)
    const { underlay: night } = await deliver(daily(1, 30, 1, NIGHT))
    expect(await live()).toMatchObject([{ id: both.underlay.id, kwh: 450 }])
    expect(night).toMatchObject({ status: 'failed', total_kwh: 30 })
  }, LIMIT)

  it('ett nytt prisår delar månaden: två underlag ersätter ett, även när det redan var färdigt', async () => {
    await deliver(daily(1, 30, 10))
    const [before] = await calculate([month])
    const halves = await calculate([{ from: day(1), until: day(15) }, { from: day(15), until: day(1, 12) }])
    expect((await live()).map((row) => [row.id, row.kwh])).toEqual([[halves[0], 140], [halves[1], 160]])
    expect((await underlay(before)).billing_block_reason).toBe('billing_underlay_replaced')
    // Bara ena halvan är klar: det gamla ligger kvar och mätpunkten hålls, i stället för att dagar tappas.
    await expect(calculate([month, { from: day(1), until: day(15), ready: false }])).rejects.toMatchObject({ code: '23P01' })
    expect(await billed()).toBe(300)
  }, LIMIT)

  it('leverantörsbyte mitt i månaden: den nya kundens uppgift rör inte den tidigare kundens underlag', async () => {
    await deliver(daily(1, 14, 10))
    const [previous] = await calculate([{ from: day(1), until: day(15) }])
    const before = await underlay(previous)
    await supplyTo(next, own)
    const { underlay: received } = await deliver(daily(15, 30, 20), { who: next })
    expect(received).toMatchObject({ customer_id: next.id, status: 'failed', billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await underlay(previous)).toEqual(before)
    expect(await tasks()).toEqual([])
    await calculate([{ from: day(15), until: day(1, 12), who: next }])
    expect((await live()).map((row) => row.kwh)).toEqual([140, 320])
    expect((await underlay(received.id)).billing_block_reason).toBe('billing_underlay_replaced')
  }, LIMIT)

  it('ett ofullständigt månadsunderlag ersätter inte mottagna värden', async () => {
    const { underlay: received } = await deliver(whole(500))
    await expect(calculate([{ ...month, ready: false }])).rejects.toMatchObject({ code: '23P01' })
    expect(await live()).toMatchObject([{ id: received.id, kwh: 500 }])
  }, LIMIT)
})

describe('importerade och manuella underlag', () => {
  it('en hel nyare månad ersätter importen, och en person får veta att månaden ska räknas om', async () => {
    const imported = await manual()
    const { underlay: received } = await deliver(whole(11))
    expect(await live()).toMatchObject([{ id: received.id, kwh: 11 }])
    expect(await tasks()).toMatchObject([{ reason: 'recalculate', existing: imported, was: 500, now: 11 }])
    await calculate([month])
    expect(await billed()).toBe(11)
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('en delvis nyare månad stoppar importen från export men behåller dess dagar', async () => {
    const imported = await manual()
    await deliver(daily(1, 10, 4))
    expect(await underlay(imported)).toMatchObject({ status: 'pending', total_kwh: 500, billing_block_reason: 'billing_underlay_correction_review_required', metadata: { billing_correction_review: { previousStatus: 'validated' } } })
    expect(await tasks()).toMatchObject([{ reason: 'partial', existing: imported, was: 500, now: 40 }])
    await expect(db.query(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system, adapter_key, payload_version) values ($1, $2, $3, 'partner', 'partner', 'v1')`, [A, own.id, imported])).rejects.toThrow('billing_underlay_correction_review_required')
    // När hela månaden finns som kvalificerade mätvärden ersätter månadsunderlaget den inaktuella importen.
    await deliver(daily(11, 30, 4))
    const [ready] = await calculate([month])
    expect(await live()).toEqual([{ id: ready, kwh: 120, source: 'normalized_metering_values' }])
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('månadskörningen gissar inte att en persons import är inaktuell', async () => {
    const imported = await manual()
    await receive(whole(11))
    await expect(calculate([month])).rejects.toMatchObject({ code: '23P01' })
    expect(await live()).toMatchObject([{ id: imported, kwh: 500 }])
  }, LIMIT)

  it('en ny import ovanpå ett levande underlag avvisas rad för rad och ändrar inget', async () => {
    const { underlay: received } = await deliver(whole(500))
    const before = await underlay(received.id)
    const row = (n: number, m: number) => ({ row_number: n, underlay: { customer_id: own.id, metering_point_id: own.point, underlay_year: 2026, underlay_month: m, status: 'received', total_kwh: 9 } })
    expect(await service('select public.gridex_import_billing_underlays_v1($1, $2, $3, $4) r', [A, ACTOR, '{}', JSON.stringify([row(1, 11), row(2, 12)])])).toMatchObject({ imported: 1, failed: 1 })
    expect(await underlay(received.id)).toEqual(before)
    await expect(manual({ total_kwh: 9 })).rejects.toMatchObject({ code: '23P01', constraint: 'billing_underlays_live_period_excl' })
  }, LIMIT)
})

it('ett blandat E66 som ersätter ett tidigare underlag lämnar ett levande', async () => {
  const { underlay: predecessor } = await deliver(whole(500))
  const message = await receive(whole(11))
  const skipped = { ...message.contract, billing: { ...(message.contract.billing as Row), capability: 'skip' } }
  await seed('update gridex_utilts_binding.contracts set contract = $1 where source_message_id = $2', [JSON.stringify(skipped), message.id])
  await seed(`insert into gridex_e66_intake.work(source_id, reception_id, company_id, environment, mailbox_id, mail_id, payload_sha256, phase) values ($1, gen_random_uuid(), $2, 'test', gen_random_uuid(), gen_random_uuid(), repeat('a', 64), 'mixed_qualified')`, [message.id, A])
  const admission = { contracts: [message.contract], context: message.contract.billing, requestedFrom: NOVEMBER[0], requestedUntil: NOVEMBER[1], basisHashes: [] }
  await db.exec('begin')
  try {
    await db.exec(`create or replace function gridex_e66_intake.mixed_billing_admission_v2(p_company uuid, p_source uuid, p_actor uuid, p_previous uuid) returns jsonb language sql as $f$ select '${JSON.stringify(admission)}'::jsonb $f$`)
    const fresh = (await one<{ r: Row }>('select to_jsonb(gridex_e66_intake.consume_owned_utilts_billing_v2($1, $2, $3, $4, $5)) r', [A, message.id, ACTOR, JSON.stringify([skipped]), predecessor.id])).r
    expect(await live()).toEqual([{ id: fresh.id, kwh: 11, source: 'ediel_utilts' }])
    expect((await underlay(predecessor.id)).metadata.billing_replacement).toMatchObject({ byUnderlayId: fresh.id })
  } finally { await db.exec('rollback') }
}, LIMIT)

it('ett annat bolags underlag och uppgifter rörs aldrig', async () => {
  const { underlay: other } = await deliver(whole(700), { who: foreign })
  const before = await underlay(other.id)
  await deliver(whole(500))
  await deliver(whole(11))
  await calculate([month])
  expect(await underlay(other.id)).toEqual(before)
  expect(await billed()).toBe(11)
}, LIMIT)

it('en ersatt rad hindrar inte att månaden stängs, en ofärdig gör det', async () => {
  await deliver(whole(500))
  const [ready] = await calculate([month])
  const file = uuid(0x50000)
  await seed(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'sent')`, [A, RUN, ready])
  await seed(`insert into gridex_invoice_file_archive.period_reconciliations(company_id, file_id, billing_month, actor_id) values ($1, $2, '2026-11', $3)`, [A, file, ACTOR])
  const reconcile = async () => {
    await service('select public.gridex_reconcile_invoice_export_period_v1($1, $2) r', [A, file])
    return one('select status, reason from gridex_invoice_file_archive.period_reconciliations where file_id = $1', [file])
  }
  await deliver(whole(11))
  expect(await reconcile()).toEqual({ status: 'incomplete', reason: 'underlays_not_ready_or_exported' })
  await seed(`update public.billing_underlays set billing_block_reason = 'billing_underlay_replaced' where billing_block_reason = 'billing_underlay_awaiting_month'`)
  // Villkoret är uppfyllt; själva låset har egna prov.
  expect((await reconcile())?.reason).not.toBe('underlays_not_ready_or_exported')
}, LIMIT)

it('spärren är oförändrad och de nya funktionerna är inte anropbara utifrån', async () => {
  expect(await one(`select pg_get_constraintdef(oid) like 'EXCLUDE USING gist (metering_point_id WITH =, energy_direction WITH =,%' ok from pg_constraint where conname = 'billing_underlays_live_period_excl'`)).toEqual({ ok: true })
  expect(await rows(`select p.proname from pg_proc p, unnest(array['anon','authenticated','service_role']) r(name) where p.pronamespace = 'gridex_billing_source'::regnamespace
    and p.proname in ('settle_source_underlay_v1','replace_underlay_v1','open_correction_task_v1','replace_before_batch_v1','name_replacements_v1','underlay_finance_hold_v1','refuse_replaced_underlay_v1')
    and has_function_privilege(r.name, p.oid, 'execute')`)).toEqual([])
  expect(await rows(`select r.name from unnest(array['anon','authenticated']) r(name) where has_function_privilege(r.name, 'public.gridex_consume_utilts_billing_v1(uuid,uuid,uuid,jsonb)', 'execute')`)).toEqual([])
}, LIMIT)
