// r443: ändrade mätvärden på ett underlag som redan är fakturerat, personens beslut och energiriktning
// SQL-funktionerna är de verkliga i PGlite, se helpers/billingUnderlayFixture.ts för utbytta gränser.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { evaluateBillingUnderlayReadiness, isUnderlayCorrectionBlock } from '@/lib/cis/billingReadiness'
import {
  RUN, A, ACTOR, B, LIMIT, NIGHT, billed, bootUnderlayDatabase, calculate, closeUnderlayDatabase, consume, daily, db, day, deliver, live, manual, month, one, own,
  receive, resetUnderlays, rows, seed, service, tasks, underlay, uuid, whole, type Reading, type Row,
} from './helpers/billingUnderlayFixture'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const OUTSIDER = uuid(8), PERMISSION = uuid(9)
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db,'20270120587001_single_credit_completion')
  await applyForwardMigration(db,'20270120679285_correction_full_credit')
  await seed(`insert into auth.users(id, email) values ($1, 'other@example.test')`, [OUTSIDER])
  await seed(`insert into public.permissions(id, key, name, is_active) values ($1, 'billing_underlay.write', 'x', true)`, [PERMISSION])
  await seed('update auth.users set email_confirmed_at = now()')
  for (const [user, company] of [[ACTOR, A], [OUTSIDER, B]]) {
    await seed(`insert into public.user_profiles(id, email, user_status) values ($1::uuid, $1::uuid::text, 'active') on conflict (id) do update set user_status = 'active'`, [user])
    await seed(`insert into public.company_memberships(company_id, user_id, membership_role, role, role_key, status, is_active) values ($1, $2, 'operations', 'member', 'operations', 'active', true) on conflict (company_id, user_id) do update set membership_role = excluded.membership_role, role = excluded.role, role_key = excluded.role_key`, [company, user])
    await seed(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) values ($1, $2, $3, 'billing_underlay.write', 'allow', 'active', true)`, [user, company, PERMISSION])
  }
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(async () => { await resetUnderlays(); await seed('delete from public.audit_logs'); await seed(`update public.metering_points set product_direction = null, measurement_type = 'consumption' where id = $1`, [own.point]) })

const invoice = (id: string, status = 'issued') => seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3::uuid, $3::uuid::text, $3::uuid::text, $4)`, [A, own.id, id, status])
/** Kör med enbart spärren mot ersatta underlag påslagen, så att det är den som svarar. */
const onlyGuard = async (table: string, run: () => Promise<unknown>) => {
  await db.exec(`alter table public.${table} disable trigger user; alter table public.${table} enable trigger billing_underlay_replaced_guard`)
  try { await run() } finally { await db.exec(`alter table public.${table} enable trigger user`) }
}
const journal = (id: string) => one<{ n: number }>('select count(*)::int n from gridex_billing_source.correction_journal where underlay_id = $1', [id]).then((row) => row.n)
const moved = (): Reading[] => daily(1, 30, 10).map((reading, i) => ({ ...reading, kwh: i === 0 ? 15 : i === 1 ? 5 : 10 }))

// Mängderna är granskningens: samma innehåll får aldrig avgöras av summan, perioden eller journalen.
const changes: [string, Reading[], Reading[], number, number][] = [
  ['månadsvärde 500, sedan dygnsvärden 300', whole(500), daily(1, 30, 10), 500, 300],
  ['dygnsvärden 300, sedan månadsvärde 200', daily(1, 30, 10), whole(200), 300, 200],
  ['samma summa flyttad mellan dagar', daily(1, 30, 10), moved(), 300, 300],
  ['ett nytt nattregister med 150', daily(1, 30, 10), daily(1, 30, 5, NIGHT), 300, 150],
]
describe('ändrade värden på ett fakturerat underlag', () => {
  it.each(changes)('%s: fakturan är orörd, rättelsen är journalförd och en person får uppgiften', async (_name, first, second, was, now) => {
    await deliver(first)
    const [ready] = await calculate([month])
    await invoice(ready)
    const before = await underlay(ready)
    const { underlay: changed } = await deliver(second)
    expect(changed).toMatchObject({ status: 'failed', total_kwh: now, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'invoiced', existing: ready, corrected: changed.id, was, now }])
    expect(await journal(ready)).toBeGreaterThan(0)
    expect(await underlay(ready)).toEqual(before)
    expect(await billed()).toBe(was)
  }, LIMIT)

  it('en omsändning med exakt samma värden är fortfarande ingen ändring, även när bara en del sänds om', async () => {
    await deliver(daily(1, 30, 10))
    const [ready] = await calculate([month])
    await invoice(ready)
    for (const again of [daily(1, 30, 10), daily(5, 9, 10)]) {
      expect((await deliver(again)).underlay).toMatchObject({ status: 'failed', billing_block_reason: 'billing_underlay_replaced', metadata: { billing_replacement: { reason: 'already_included', byUnderlayId: ready } } })
    }
    expect(await tasks()).toEqual([])
    expect(await journal(ready)).toBe(0)
    expect(await billed()).toBe(300)
  }, LIMIT)

  it('en leverans som bara är mätvärden, utan underlagsbegäran, journalförs och kan inte faktureras obemärkt', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await receive(daily(1, 30, 10))
    expect(await journal(ready)).toBe(30)
    await expect(rows('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2)', [A, [ready]])).rejects.toThrow('billing_source_correction_required')
    expect((await service<Row[]>('select public.gridex_read_billing_underlay_source_basis_v1($1, $2) r', [A, [ready]]))[0]).toMatchObject({ correctionRequired: true })
    const [recalculated] = await calculate([month])
    expect(await live()).toMatchObject([{ id: recalculated, kwh: 300 }])
  }, LIMIT)
})

describe('ändrade värden innan underlaget är fakturerat', () => {
  it.each(changes.slice(0, 3))('%s: underlaget ersätts och månaden får den nya mängden en gång', async (_name, first, second, _was, now) => {
    await deliver(first)
    const [ready] = await calculate([month])
    const { underlay: changed } = await deliver(second)
    expect(await live()).toMatchObject([{ id: changed.id, kwh: now }])
    expect((await underlay(ready)).billing_block_reason).toBe('billing_underlay_replaced')
    const [recalculated] = await calculate([month])
    expect(await live()).toMatchObject([{ id: recalculated, kwh: now, source: 'normalized_metering_values' }])
    expect(await calculate([month])).toEqual([recalculated])
    expect(await billed()).toBe(now)
    expect(await tasks()).toMatchObject([{ status: 'done' }])
    // Mängden per dag är den nya, inte bara summan.
    const items = await rows<{ q: number }>('select quantity_kwh::float8 q from public.billing_underlay_items where billing_underlay_id = $1 order by period_start', [recalculated])
    expect(items.map((item) => item.q)).toEqual(second.map((reading) => reading.kwh))
  }, LIMIT)

  it('ett nytt register: det gamla underlaget spärras och ligger kvar tills en person har avgjort summan', async () => {
    await deliver(daily(1, 30, 10))
    const [ready] = await calculate([month])
    await deliver(daily(1, 30, 5, NIGHT))
    expect(await live()).toMatchObject([{ id: ready, kwh: 300 }])
    expect(await journal(ready)).toBeGreaterThan(0)
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'partial', was: 300, now: 150 }])
    await expect(rows('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2)', [A, [ready]])).rejects.toThrow('billing_source_correction_required')
  }, LIMIT)

  it('ett äldre månadsvärde som kommer sent ändrar varken dygnsvärden eller summa', async () => {
    const old = await receive(whole(500), { meter: false })
    await deliver(daily(1, 30, 10))
    const [ready] = await calculate([month])
    const { storeValues } = await import('./helpers/billingUnderlayFixture')
    await storeValues(old)
    await consume(old)
    const [again] = await calculate([month])
    expect(await live()).toMatchObject([{ id: again, kwh: 300 }])
    expect(again).not.toBe(ready)
    expect(await journal(again)).toBe(0)
    expect((await tasks()).every((task) => task.status === 'done')).toBe(true)
  }, LIMIT)
})

describe('personens beslut', () => {
  const decide = (task: unknown, decision: string, options: { actor?: string; company?: string; reason?: string; reference?: string | null } = {}) => service<Row>(
    'select public.gridex_decide_billing_underlay_correction_v1($1, $2, $3, $4, $5, $6) r', [options.company ?? A, task, options.actor ?? ACTOR, decision, options.reason ?? 'Kunden är informerad', options.reference ?? null])
  const held = async (status = 'issued') => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await invoice(ready, status)
    const { underlay: changed } = await deliver(whole(11))
    return { ready, changed, task: (await one<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review'`)).id }
  }
  // The replacement tests start with a fully credited original. Real
  // issuance, including partial credits, is tested in r4456-invoice-correction-chain.
  const creditFixture = async (basis: string, reference: string) => {
    await seed(`update customer_invoices set status='credited', invoice_number='TEST-100', amount_inc_vat=125
      where company_id=$1 and billing_underlay_id=$2`,[A,basis])
    await seed(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,
      credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
      select company_id,id,invoice_number,$3,'full',$3,repeat('a',64),'Test','SEK',-100,-25,-125,$4
      from customer_invoices where company_id=$1 and billing_underlay_id=$2`,[A,basis,reference,ACTOR])
  }
  const audit = () => rows(`select actor_user_id actor, company_id company, action, entity_id entity, new_values->>'reason' reason, new_values->>'creditReference' reference from public.audit_logs where action like 'billing_underlay_correction.%'`)

  it('fakturan står fast: den väntande raden är avgjord, månadskörningen nöjer sig och underlaget är orört', async () => {
    const { ready, changed, task } = await held()
    const before = await underlay(ready)
    await expect(calculate([month])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
    expect(await decide(task, 'invoice_stands')).toMatchObject({ kind: 'invoice_stands', existingKwh: 500, correctedKwh: 11, replayed: false })
    expect(await underlay(ready)).toEqual(before)
    expect((await underlay(changed.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: ready, reason: 'invoice_stands' })
    expect(await rows(`select 1 from public.billing_underlays where company_id = $1 and status is distinct from 'validated' and billing_block_reason is distinct from 'billing_underlay_replaced'`, [A])).toEqual([])
    expect(await tasks()).toMatchObject([{ status: 'done' }])
    expect(await audit()).toEqual([{ actor: ACTOR, company: A, action: 'billing_underlay_correction.invoice_stands', entity: ready, reason: 'Kunden är informerad', reference: null }])
    expect(await calculate([month])).toEqual([ready])
    expect(await calculate([{ ...month, ready: false }])).toEqual([ready])
    expect(await billed()).toBe(500)
    // Samma beslut igen är samma beslut; ett annat beslut nekas; en ännu nyare uppgift ger en ny uppgift.
    expect(await decide(task, 'invoice_stands')).toMatchObject({ replayed: true })
    await expect(decide(task, 'credited', { reference: 'K-1' })).rejects.toThrow('billing_correction_already_decided')
    expect(await audit()).toHaveLength(1)
    await deliver(whole(12))
    expect(await tasks()).toMatchObject([{ status: 'done' }, { status: 'open', was: 500, now: 12 }])
    await expect(calculate([month])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
  }, LIMIT)

  it.each([
    ['fakturan står fast, men sedan makuleras den', () => seed(`update public.customer_invoices set status = 'cancelled' where company_id = $1`, [A])],
    ['en låst månad utan faktura kan inte stå fast, men sedan hävs låsningen', () => seed(`delete from public.billing_period_locks where company_id = $1`, [A])],
  ])('%s: månaden får den rätta mängden en gång', async (name, release) => {
    const locked = name.includes('låsning')
    await deliver(whole(500))
    const [ready] = await calculate([month])
    if (locked) await seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])
    else await invoice(ready)
    await deliver(whole(11))
    const { id: task } = await one<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review'`)
    // Utan en utfärdad faktura finns inget som kan stå fast.
    if (locked) await expect(decide(task, 'invoice_stands')).rejects.toThrow('billing_correction_invoice_not_issued')
    else {
      await decide(task, 'invoice_stands')
      expect(await calculate([month])).toEqual([ready])
    }
    await release()
    const [fresh] = await calculate([month])
    expect(fresh).not.toBe(ready)
    expect(await live()).toEqual([{ id: fresh, kwh: 11, source: 'normalized_metering_values' }])
    expect(await calculate([month])).toEqual([fresh])
    expect(await billed()).toBe(11)
    await rows('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1, $2)', [A, [fresh]])
    // Den makulerade fakturan på det ersatta underlaget kan inte bli levande igen.
    if (!locked) await onlyGuard('customer_invoices', () => expect(rows(`update public.customer_invoices set status = 'issued' where billing_underlay_id = $1`, [ready])).rejects.toThrow('billing_underlay_replaced'))
  }, LIMIT)

  it('fakturan är krediterad: ett nytt underlag skapas med den nya mängden, det gamla är historik', async () => {
    const { ready, changed, task } = await held('credited')
    await expect(calculate([month])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
    await creditFixture(ready, 'KR-001007')
    await decide(task, 'credited', { reference: 'KR-001007' })
    expect(await underlay(ready)).toMatchObject({ status: 'failed', total_kwh: 500, metadata: { billing_replacement: { reason: 'invoice_credited' } } })
    expect(await live()).toMatchObject([{ id: changed.id, kwh: 11 }])
    const [fresh] = await calculate([month])
    expect(await live()).toEqual([{ id: fresh, kwh: 11, source: 'normalized_metering_values' }])
    expect(await audit()).toMatchObject([{ action: 'billing_underlay_correction.credited', reference: 'KR-001007' }])
    // Fakturapartnerns senare status på den krediterade fakturan går fortfarande att spara.
    await onlyGuard('customer_invoices', () => rows(`update public.customer_invoices set status = 'credited' where billing_underlay_id = $1`, [ready]))
    // En misslyckad export av det krediterade underlaget kan inte köas om.
    await seed(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, export_kind, target_system, status, adapter_key, payload_version) values ($1, $2, $3, 'billing_underlay', 'partner', 'failed', 'partner', 'v1')`, [A, own.id, ready])
    await onlyGuard('partner_exports', async () => {
      await expect(rows(`update public.partner_exports set status = 'queued' where billing_underlay_id = $1`, [ready])).rejects.toThrow('billing_underlay_replaced')
      await rows(`update public.partner_exports set status = 'cancelled' where billing_underlay_id = $1`, [ready])
    })
  }, LIMIT)

  it('ett beslut som skrivs direkt i uppgiften gäller inte, och inloggade når inte det riktiga beslutet', async () => {
    const { ready, task } = await held()
    const table = 'gridex_billing_source.correction_decisions'
    const forged = { kind: 'invoice_stands', actorUserId: ACTOR, decidedAt: '2099-01-01T00:00:00Z', billingUnderlayId: ready }
    await rows(`update public.customer_operation_tasks set metadata = metadata || jsonb_build_object('decision', $2::jsonb) where id = $1`, [task, JSON.stringify(forged)])
    for (const state of [month, { ...month, ready: false }]) await expect(calculate([state])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
    for (const role of ['anon', 'authenticated', 'service_role']) for (const privilege of ['select', 'insert', 'update', 'delete', 'truncate']) {
      expect(await one('select has_table_privilege($1, $2, $3) allowed', [role, table, privilege])).toEqual({ allowed: false })
    }
    await db.exec('set role authenticated')
    try {
      await expect(rows(`insert into ${table} values ($1, $2, $3, 'invoice_stands', $4, now())`, [task, A, ready, ACTOR])).rejects.toThrow('permission denied')
    } finally { await db.exec('reset role') }
    // Den behöriga personens beslut gäller ändå, och kan sedan varken ändras eller tas bort.
    expect(await decide(task, 'invoice_stands')).toMatchObject({ replayed: false })
    expect(await calculate([month])).toEqual([ready])
    expect(await rows(`select decision, actor_user_id actor, underlay_id underlay from ${table} where task_id = $1`, [task])).toEqual([{ decision: 'invoice_stands', actor: ACTOR, underlay: ready }])
    for (const change of [`update ${table} set decided_at = now()`, `delete from ${table}`, `truncate ${table}`]) await expect(db.exec(change)).rejects.toThrow('received_source_evidence_is_append_only')
  }, LIMIT)

  it('fakturapartnerns status når den krediterade fakturan, men en ny faktura på det ersatta underlaget nekas', async () => {
    const { ready, task } = await held()
    const item = '50000000-0000-4000-8000-000000000001', run = '50000000-0000-4000-8000-000000000002'
    await seed(`insert into public.invoice_export_items(id, company_id, export_run_id, billing_underlay_id, customer_id, customer_contract_id, status, status_payload) values ($1, $2, $3, $4, $5, $6, 'sent', '{"last_provider_event_id":"E1"}')`, [item, A, run, ready, own.id, own.contract])
    await seed(`update public.customer_invoices set invoice_export_item_id = $1, partner_invoice_reference = 'P-1' where billing_underlay_id = $2`, [item, ready])
    // Raden läggs in av 20261001071000 och läses av fakturans filspärr.
    await seed(`insert into gridex_ediel_retention.invoice_file_catalog values ('customer_invoice_pdf_bytes', 'customer_invoices', 'pdf_path') on conflict do nothing`)
    const mirror = (status: string) => rows<{ r: string }>(`select public.gridex_mirror_invoice_provider_portal_status($1, $2, 'E1', $3::jsonb) r`,
      [A, item, JSON.stringify({ customer_id: own.id, billing_underlay_id: ready, partner_invoice_reference: 'P-1', status })]).then(([row]) => row.r)
    // Appens egen uppdatering: samma upsert på partnerns fakturareferens som upsertPartnerCustomerInvoice.
    const upsert = (reference: string, status: string) => rows<{ status: string }>(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status)
      values ($1, $2, $3::uuid, $4, $4, $5) on conflict (company_id, partner_invoice_reference) do update set status = excluded.status returning status`, [A, own.id, ready, reference, status])
    const status = () => rows<{ status: string }>('select status from public.customer_invoices where billing_underlay_id = $1', [ready])
    // Alla triggrar är på: det är hela kedjan som ska släppa igenom partnerns status.
    expect(await mirror('overdue')).toBe('applied')
    await creditFixture(ready, 'KR-001008')
    await decide(task, 'credited', { reference: 'KR-001008' })
    expect((await underlay(ready)).billing_block_reason).toBe('billing_underlay_replaced')
    expect(await upsert('P-1', 'paid')).toEqual([{ status: 'paid' }])
    expect(await mirror('credited')).toBe('applied')
    expect(await status()).toEqual([{ status: 'credited' }])
    await expect(upsert('P-2', 'issued')).rejects.toThrow('billing_underlay_replaced')
    await rows(`update public.customer_invoices set status = 'cancelled' where billing_underlay_id = $1`, [ready])
    expect(await mirror('overdue')).toBe('superseded')
    await expect(upsert('P-1', 'issued')).rejects.toThrow('billing_underlay_replaced')
    expect(await status()).toEqual([{ status: 'cancelled' }])
  }, LIMIT)

  it.each([
    ['ett annat bolags personal', { actor: OUTSIDER }, 'billing_correction_decision_forbidden'],
    ['uppgiften under ett annat bolag', { actor: OUTSIDER, company: B }, 'billing_correction_task_not_found'],
    ['motivering saknas', { reason: ' ' }, 'billing_correction_decision_invalid'],
    ['kreditfakturans nummer saknas', {}, 'billing_correction_decision_invalid'],
  ])('nekar när %s, och ändrar inget', async (_name, options, message) => {
    const { task } = await held()
    const before = await rows('select * from public.billing_underlays order by id')
    await expect(decide(task, 'credited', { reference: message === 'billing_correction_decision_invalid' && !('reason' in options) ? null : 'K-1', ...options })).rejects.toThrow(message)
    expect(await rows('select * from public.billing_underlays order by id')).toEqual(before)
    expect(await tasks()).toMatchObject([{ status: 'open' }])
    expect(await audit()).toEqual([])
  }, LIMIT)

  it('ett utkast som inte är utfärdat kan varken stå fast eller krediteras', async () => {
    const { task } = await held('draft')
    for (const decision of ['invoice_stands', 'credited']) await expect(decide(task, decision, { reference: 'K-1' })).rejects.toThrow('billing_correction_invoice_not_issued')
    expect(await billed()).toBe(500)
  }, LIMIT)

  it('är bara anropbart av tjänsten, och de inre funktionerna inte ens av den', async () => {
    const inner = (await rows<{ f: string; open: string[] }>(`select p.oid::regprocedure::text f, array(select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r, p.oid, 'execute')) open
      from pg_proc p where p.pronamespace = 'gridex_billing_source'::regnamespace and p.proname ~ 'underlay_|value_versions|energy_direction|invoice_stands|refuse_finalized|replace_before_batch|name_replacements|correction_task'`))
    expect(inner.length).toBeGreaterThanOrEqual(21)
    expect(inner.filter((row) => row.open.length && !row.f.includes('assert_'))).toEqual([])
    expect(await rows(`select r.name, p.proname from pg_proc p, unnest(array['anon','authenticated']) r(name) where p.proname in ('gridex_decide_billing_underlay_correction_v1','gridex_read_metering_value_versions_v1') and has_function_privilege(r.name, p.oid, 'execute')`)).toEqual([])
  }, LIMIT)
})

describe('rättad mängd för en redan påbörjad import', () => {
  const taskId = () => one<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review'`).then((row) => row.id)
  const decide = (task: unknown, decision: string, reference: string | null = null) => service<Row>(
    'select public.gridex_decide_billing_underlay_correction_v1($1, $2, $3, $4, $5, $6) r', [A, task, ACTOR, decision, 'Kunden är informerad', reference])
  const exported = (id: string, status = 'queued') => rows(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system, status, adapter_key, payload_version) values ($1, $2, $3, 'partner', $4, 'partner', 'v1')`, [A, own.id, id, status])
  const imported = () => manual({ billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', readiness_status: 'ready' })

  it.each([
    ['fakturautkastet makuleras', (id: string) => invoice(id, 'draft'), `update public.customer_invoices set status = 'cancelled'`],
    ['partnerexporten avbryts', (id: string) => exported(id), `update public.partner_exports set status = 'cancelled'`],
  ])('%s: den gamla mängden kan inte exporteras igen, och månaden och uppgiften löser sig', async (_name, start, cancel) => {
    const id = await imported()
    await start(id)
    await deliver(whole(11))
    expect(await underlay(id)).toMatchObject({ status: 'validated', total_kwh: 500, readiness_status: 'blocked', billing_block_reason: 'billing_underlay_correction_review_required', metadata: { billing_correction_review: { previousReadiness: 'ready' } } })
    await seed(cancel)
    await onlyGuard('partner_exports', () => expect(exported(id)).rejects.toThrow('billing_underlay_correction_review_required'))
    await onlyGuard('customer_invoices', () => expect(rows(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, status) values ($1, $2, $3, 'NY', 'draft')`, [A, own.id, id])).rejects.toThrow('billing_underlay_correction_review_required'))
    // Exportkörningen läser den här vyn rad för rad, så en stoppad rad fäller inte resten av körningen.
    expect((await one<{ v: Row }>('select to_jsonb(r) v from public.billing_export_readiness_v r where billing_underlay_id = $1', [id])).v).toMatchObject({ is_exportable: false, blockers: expect.arrayContaining(['underlay_not_ready']) })
    const [ready] = await calculate([month])
    expect(await live()).toMatchObject([{ id: ready, kwh: 11 }])
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('ett utkast på ett beräknat underlag makuleras: månaden rättas och uppgiften avslutas', async () => {
    await deliver(whole(500))
    const [old] = await calculate([month])
    await invoice(old, 'draft')
    await deliver(whole(11))
    await expect(decide(await taskId(), 'credited', 'K-1')).rejects.toThrow('billing_correction_invoice_not_issued')
    await seed(`update public.customer_invoices set status = 'cancelled'`)
    const [ready] = await calculate([month])
    expect(await live()).toMatchObject([{ id: ready, kwh: 11 }])
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('fakturan står fast för importen, men en ny rättelse öppnar frågan igen', async () => {
    const id = await imported()
    await invoice(id)
    await deliver(whole(11))
    const stands = () => one('select gridex_billing_source.invoice_stands_v1($1, $2) v', [A, id])
    expect(await stands()).toEqual({ v: false })
    await decide(await taskId(), 'invoice_stands')
    expect(await stands()).toEqual({ v: true })
    expect(await underlay(id)).toMatchObject({ status: 'validated', readiness_status: 'ready', total_kwh: 500 })
    await deliver(whole(12))
    expect(await stands()).toEqual({ v: false })
    expect(await underlay(id)).toMatchObject({ readiness_status: 'blocked', metadata: { billing_correction_review: { previousReadiness: 'ready' } } })
    expect((await tasks()).map((task) => task.status).sort()).toEqual(['done', 'open'])
    // Avbryts fakturan ersätts importen av den rättade månaden.
    await seed(`update public.customer_invoices set status = 'cancelled'`)
    await calculate([month])
    expect(await billed()).toBe(12)
    expect((await tasks()).map((task) => task.status)).toEqual(['done', 'done'])
  }, LIMIT)

  it('en låst period: beslutet att mängden står fast kräver en utfärdad faktura och släpper då fram den', async () => {
    const id = await imported()
    await seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])
    try {
      await deliver(whole(11))
      expect(await tasks()).toMatchObject([{ reason: 'locked', existing: id }])
      await onlyGuard('partner_exports', () => expect(exported(id)).rejects.toThrow('billing_underlay_correction_review_required'))
      await expect(decide(await taskId(), 'invoice_stands')).rejects.toThrow('billing_correction_invoice_not_issued')
      await invoice(id)
      await decide(await taskId(), 'invoice_stands')
      await onlyGuard('partner_exports', () => exported(id))
    } finally { await seed('delete from public.billing_period_locks') }
  }, LIMIT)

  const exportItem = async (id: string, exportStatus = 'not_queued') => {
    await seed(`insert into public.pricing_runs(company_id, billing_underlay_id, customer_id, status) values ($1, $2, $3, 'locked')`, [A, id, own.id])
    await seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status, export_status) values ($1, $2, $3, $4, $5, 'ready', 'ready', $6)`, [A, RUN, id, own.contract, own.id, exportStatus])
  }
  const queue = () => service<Row>('select public.gridex_queue_billing_export_run($1, $2, $3) r', [A, RUN, ACTOR])
  const item = (id: string) => one<{ status: string; export_status: string; codes: string[] }>(`select status, export_status, array(select x ->> 'code' from jsonb_array_elements(coalesce(blocker_reasons, '[]')) x) codes from public.billing_export_run_items where billing_underlay_id = $1`, [id])
  const priced = (columns: Row = {}) => manual({ billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', readiness_status: 'ready', contract_id: own.contract, contract_price_snapshot_id: own.price, ...columns })
  const other = () => priced({ metering_point_id: null, total_kwh: 70 })

  it.each([
    ['importen', () => priced(), 'billing_underlay_correction_review_required'],
    ['det beräknade underlaget', async () => { await deliver(whole(500)); return (await calculate([month]))[0] }, 'billing_source_correction_required'],
  ])('exportkörningen: %s med rättad mängd stoppas ensam, resten köas', async (_name, create, code) => {
    const id = await create()
    const healthy = await other()
    for (const each of [id, healthy]) await exportItem(each)
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 1, blocked: 1 })
    expect(await item(id)).toEqual({ status: 'blocked', export_status: 'blocked', codes: [code] })
    expect(await item(healthy)).toMatchObject({ export_status: 'queued' })
    expect(await rows('select billing_underlay_id id from public.partner_exports')).toEqual([{ id: healthy }])
    // En ny manuell export av samma mängd nekas också, med en kod som massköningen känner igen.
    const refused = await exported(id).then(() => null, (error: unknown) => error)
    expect([(refused as Error).message, isUnderlayCorrectionBlock(refused)]).toEqual([code, true])
  }, LIMIT)

  it('exportkörningen: en rad som redan är skickad behåller sin status när mängden rättas', async () => {
    const id = await priced()
    await exportItem(id, 'sent')
    await deliver(whole(11))
    expect(await queue()).toMatchObject({ queued: 0, skipped: 1, blocked: 0 })
    expect(await item(id)).toMatchObject({ status: 'ready', export_status: 'sent' })
  }, LIMIT)

  it('exportkörningen: partnerns svar sparas även för en rad vars mängd rättats efter köningen, och den köas inte om', async () => {
    const id = await priced()
    const [accepted, refused] = [await other(), await priced({ metering_point_id: null, total_kwh: 80, billing_period_start: '2026-11-02' })]
    for (const each of [id, accepted, refused]) await exportItem(each)
    expect(await queue()).toMatchObject({ queued: 3 })
    await deliver(whole(11))
    const ids = Object.fromEntries((await rows<{ id: string; u: string }>('select id, billing_underlay_id u from public.billing_export_run_items')).map((row) => [row.u, row.id]))
    await service('select public.gridex_apply_billing_export_partner_result($1, $2, $3, $4, $5, $6) r', [A, RUN, [ids[accepted]], JSON.stringify([id, refused].map((each) => ({ id: ids[each], error: 'nej' }))), '{}', ACTOR])
    expect(await item(accepted)).toMatchObject({ export_status: 'sent' })
    await service('select public.gridex_prepare_billing_export_retry($1, $2, $3) r', [A, RUN, ACTOR])
    // Partnerns avslag väntar på en persons beslut. Den rättade raden stoppas ensam.
    expect(await queue()).toMatchObject({ queued: 0, skipped: 2, blocked: 1 })
    expect([(await item(refused)).export_status, (await item(id)).export_status]).toEqual(['failed', 'blocked'])
    expect((await item(id)).codes).toContain('billing_underlay_correction_review_required')
  }, LIMIT)

  it('en rättelse som rör två fakturerade importer kan avgöras för båda', async () => {
    const parts = [await priced({ billing_period_end: '2026-11-15', total_kwh: 250 }), await priced({ billing_period_start: '2026-11-16', total_kwh: 250 })]
    for (const part of parts) await invoice(part)
    await deliver(whole(11))
    const open = await rows<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review' order by created_at, id`)
    expect(open).toHaveLength(2)
    for (const { id } of open) await decide(id, 'invoice_stands')
    expect((await tasks()).map((task) => task.status)).toEqual(['done', 'done'])
    expect(await billed()).toBe(500)
  }, LIMIT)

  it('listan visar en öppen rättelse som ett hinder, tills fakturan står fast', async () => {
    const id = await imported()
    await invoice(id)
    await deliver(whole(11))
    const evaluate = async () => evaluateBillingUnderlayReadiness({ underlay: await underlay(id) as never, meterValues: [], existingExport: null }).issues.map((issue) => issue.code)
    expect(await evaluate()).toContain('underlay_correction_open')
    await decide(await taskId(), 'invoice_stands')
    expect(await evaluate()).not.toContain('underlay_correction_open')
    await deliver(whole(12))
    expect(await evaluate()).toContain('underlay_correction_open')
  }, LIMIT)

  it('en uppgift som pekats om till ett underlag utan rättelse kan inte avgöra det', async () => {
    await invoice(await imported())
    await deliver(whole(11))
    const other = await manual({ metering_point_id: null, billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', readiness_status: 'ready', total_kwh: 777 })
    await invoice(other)
    const task = await taskId()
    await rows(`update public.customer_operation_tasks set metadata = metadata || jsonb_build_object('billingUnderlayId', $2::text) where id = $1`, [task, other])
    for (const [decision, reference] of [['credited', 'K-1'], ['invoice_stands', null]] as const) await expect(decide(task, decision, reference)).rejects.toThrow('billing_correction_decision_not_applicable')
    expect(await underlay(other)).toMatchObject({ status: 'validated', total_kwh: 777 })
  }, LIMIT)
})

describe('energiriktning', () => {
  const direction = (id: unknown) => one('select energy_direction d, settlement_type s, status from public.billing_underlays where id = $1', [id])
  it('fält 513 E18 ger ett produktionsunderlag som aldrig ersätter en manuell förbrukning', async () => {
    const imported = await manual()
    const { underlay: produced } = await deliver(whole(700), { code: 'E18' })
    expect(await direction(produced.id)).toEqual({ d: 'production', s: 'credit_invoice', status: 'received' })
    expect(await direction(imported)).toEqual({ d: 'consumption', s: 'invoice', status: 'validated' })
    expect(await tasks()).toEqual([])
    const [ready] = await calculate([{ ...month, direction: 'production' }])
    expect(await direction(ready)).toMatchObject({ d: 'production', status: 'validated' })
    expect((await live()).map((row) => row.kwh).sort()).toEqual([500, 700])
  }, LIMIT)

  it('saknas fältet gäller mätpunktens riktning', async () => {
    expect(await direction((await deliver(whole(5), { code: null })).underlay.id)).toMatchObject({ d: 'consumption', status: 'received' })
    await seed(`update public.metering_points set measurement_type = 'production' where id = $1`, [own.point])
    expect(await direction((await deliver(whole(6), { code: null, stored: 'production' })).underlay.id)).toMatchObject({ d: 'production', status: 'received' })
  }, LIMIT)

  it.each([
    ['kombination (E19)', { code: 'E19' }, null],
    ['utbyte (E20)', { code: 'E20' }, null],
    ['fältet saknas och mätpunkten har båda', { code: null }, `measurement_type = 'mixed'`],
    ['mätpunktens fastställda riktning säger emot', { code: 'E18' }, `product_direction = 'consumption'`],
    ['mätvärdena är sparade med en annan riktning', { code: 'E18', stored: 'consumption' as const }, null],
  ])('%s: mängden hålls, meddelandet går igenom och månaden faktureras inte på en gissning', async (_name, options, point) => {
    if (point) await seed(`update public.metering_points set ${point} where id = $1`, [own.point])
    const { message, underlay: unknown } = await deliver(whole(500), options)
    expect(unknown).toMatchObject({ status: 'failed', total_kwh: 500, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'direction_unknown', corrected: unknown.id, now: 500 }])
    expect((await consume(message)).id).toBe(unknown.id)
    await expect(calculate([month])).rejects.toMatchObject({ message: 'billing_underlay_direction_unknown', detail: expect.stringContaining(own.point) })
    expect(await billed()).toBe(0)
  }, LIMIT)

  it('när mätpunktens riktning är rättad går månaden igenom och uppgiften avslutas', async () => {
    await seed(`update public.metering_points set measurement_type = 'mixed' where id = $1`, [own.point])
    await deliver(whole(500), { code: null })
    await expect(calculate([month])).rejects.toThrow('billing_underlay_direction_unknown')
    await seed(`update public.metering_points set measurement_type = 'consumption' where id = $1`, [own.point])
    await calculate([month])
    expect(await billed()).toBe(500)
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)
})

it('dagens gräns: fakturans dagar och resten av månaden kan ha olika underlag', async () => {
  await deliver(daily(1, 14, 10))
  const [first] = await calculate([{ from: day(1), until: day(15) }])
  await invoice(first)
  const { underlay: rest } = await deliver(daily(15, 30, 20))
  expect(rest.billing_block_reason).toBe('billing_underlay_awaiting_month')
  expect(await tasks()).toEqual([])
  await calculate([{ from: day(15), until: day(1, 12) }])
  expect(await billed()).toBe(140 + 320)
}, LIMIT)
