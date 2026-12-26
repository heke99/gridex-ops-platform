// r4456: NY.60, PB.01, PB.02, PB.03, PB.04, PB.10, PB.12, NY.67, NY.53
// The real functions and the real table run in PGlite on the captured schema plus the migration.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { callNative, seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `35000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ADMIN_A = id(3), ADMIN_B = id(4), PLATFORM = id(5)
const CUSTOMER = { [A]: id(10), [B]: id(20) }
type Json = Record<string, unknown>
let db: PGlite, serial = 100

const value = async <T>(sql: string, params: unknown[] = []) => Object.values((await db.query<Json>(sql, params)).rows[0] ?? {})[0] as T
async function seed(sql: string, params: unknown[] = []) {
  await db.exec('SET session_replication_role=replica')
  await db.query(sql, params)
  await db.exec('SET session_replication_role=origin')
}
const today = () => value<string>("SELECT gridex_production_settings.stockholm_day_v1(now())::text")
const decide = (company: string, enabled: boolean, from: string, { to = null, seen = null, actor = PLATFORM, reason = 'Beslut i provet' }: { to?: string | null; seen?: unknown; actor?: string; reason?: string } = {}) =>
  value<{ id: string }>('SELECT public.ediel_set_production_offer_v1($1,$2,$3,$4,$5,$6,$7)', [company, actor, enabled, from, to, reason, seen === null ? null : JSON.stringify(seen)])
const save = (company: string, kind: string, terms: Json, actor = PLATFORM) =>
  value<{ id: string }>('SELECT public.ediel_save_production_terms_v1($1,$2,$3,$4)', [company, actor, kind, JSON.stringify({ noticeScope: 'none', validFrom: '2026-01-01', ...terms })])
/** The state after the parts that add compensation, self-billing and payout. */
const flowsExist = () => db.exec("CREATE OR REPLACE FUNCTION gridex_production_settings.missing_flows_v1() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$ SELECT '[]'::jsonb $$")
const shutdown = (company: string) => value<{ counts: Json; missingFlows: string[] }>('SELECT gridex_production_settings.production_shutdown_check_v1($1)', [company])
const gaps = async (company: string) => (await value<{ code: string; gridArea?: string }[]>("SELECT gridex_production_settings.production_offer_gaps_v1($1,'2027-02-01')", [company])).map(g => [g.code, g.gridArea].filter(Boolean).join(':'))
const supplyGaps = async (company: string) => (await value<{ code: string; gridArea?: string }[]>('SELECT public.ediel_production_supply_start_gaps_v1($1)', [company])).map(g => [g.code, g.gridArea].filter(Boolean).join(':'))
const open = (company: string, on: string) => value<boolean>('SELECT gridex_production_settings.production_offer_open_v1($1,$2)', [company, on])
async function fails(work: Promise<unknown>) {
  try { await work } catch (error) { return error as { message: string; code: string; detail?: string } }
  throw new Error('expected the database to refuse')
}
/** Later parts replace these two answers. The test does the same to reach an approved decision. */
const settleOtherParts = (approvedAreas: string[]) => db.exec(`
  CREATE OR REPLACE FUNCTION gridex_production_settings.contract_template_gaps_v1(p_company uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$ SELECT '[]'::jsonb $$;
  CREATE OR REPLACE FUNCTION gridex_production_settings.production_brp_gaps_v1(p_company uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
   SELECT coalesce(jsonb_agg(jsonb_build_object('code','production_brp_missing','gridArea',a)),'[]') FROM gridex_production_settings.supply_areas_v1(p_company) a WHERE a <> ALL('{${approvedAreas.join(',')}}'::text[]) $$`)
async function contract(company: string, status: string, { direction = 'production', area = 'STH', seeded = true } = {}) {
  const contractId = id(serial++), run = seeded ? seed : (sql: string, params: unknown[]) => db.query(sql, params)
  await run('INSERT INTO public.customer_contracts(id,company_id,customer_id,status,energy_direction,grid_area_code_used) VALUES($1,$2,$3,$4,$5,$6)', [contractId, company, CUSTOMER[company], status, direction, area])
  return contractId
}
const move = (contractId: string, status: string) => db.query('UPDATE public.customer_contracts SET status=$2 WHERE id=$1', [contractId, status])
const statusOf = (contractId: string) => value<string>('SELECT status FROM public.customer_contracts WHERE id=$1', [contractId])
const COMPLETE = { termsText: 'Syntetiska villkor', priceModel: { model: 'synthetic' }, selfBillingTerms: 'Syntetiska villkor om självfaktura' }
async function ready(company: string) { await settleOtherParts(['STH']); await contract(company, 'signed', { direction: 'consumption' }); await save(company, 'production_contract', COMPLETE) }

let existing = ''
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql', '20261001015945_ediel_process_journal_class_retention.sql', '20261001012305_ediel_customer_record_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await seedTwoTenants(db, { companyA: A, companyB: B, adminA: ADMIN_A, adminB: ADMIN_B })
  await seed("INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())", [PLATFORM])
  await seed("INSERT INTO public.user_profiles(id,user_status) VALUES($1,'active')", [PLATFORM])
  await seed("INSERT INTO public.admin_users(user_id,role,is_active) VALUES($1,'super_admin',true)", [PLATFORM])
  for (const company of [A, B]) await seed('INSERT INTO public.customers(id,company_id,customer_number) VALUES($1,$2,$3)', [CUSTOMER[company], company, `K-${company.slice(-1)}`])
  existing = await contract(A, 'active')
  await applyForwardMigration(db, '20261229100000_ediel_production_company_settings')
  await db.exec("ALTER ROLE service_role WITH BYPASSRLS")
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
/** Only the barrier under test runs on the table; the other contract rules have their own tests. */
const onlyBarrier = () => db.exec('ALTER TABLE public.customer_contracts DISABLE TRIGGER USER;ALTER TABLE public.customer_contracts ENABLE TRIGGER zz_customer_contracts_production_offer_open')
const withoutExisting = () => seed('DELETE FROM public.customer_contracts WHERE id=$1', [existing])
/** A refused statement ends its transaction, so it runs inside a savepoint. */
async function refused(work: () => Promise<unknown>) {
  await db.exec('SAVEPOINT s'); const error = await fails(work()); await db.exec('ROLLBACK TO SAVEPOINT s'); return error
}

describe('production contracts are off until a decision turns them on (NY.60, PB.02)', () => {
  it('switches on no company, also not one that already has a production contract', async () => {
    expect(await value('SELECT count(*)::int FROM gridex_production_settings.offer_decisions')).toBe(0)
    expect([await open(A, '2027-02-01'), await open(B, '2027-02-01')]).toEqual([false, false])
  })
  it('opens for A from 2027-02-01 and not the day before, and never for B', async () => {
    await flowsExist(); await ready(A); await decide(A, true, '2027-02-01', { to: '2027-06-30' })
    expect([await open(A, '2027-01-31'), await open(A, '2027-02-01'), await open(A, '2027-06-30'), await open(A, '2027-07-01'), await open(B, '2027-02-01')]).toEqual([false, true, true, false, false])
  })
  it('counts the day in Stockholm', async () => {
    const day = (at: string) => value<string>('SELECT gridex_production_settings.stockholm_day_v1($1)::text', [at])
    expect([await day('2027-01-31T22:59:59Z'), await day('2027-01-31T23:00:00Z'), await day('2027-07-01T22:00:00Z')]).toEqual(['2027-01-31', '2027-02-01', '2027-07-02'])
  })
  it('keeps the earlier decision until a later one starts', async () => {
    await flowsExist(); await withoutExisting(); await ready(A); await decide(A, true, '2027-02-01')
    await decide(A, false, '2027-04-01', { seen: (await shutdown(A)).counts })
    expect([await open(A, '2027-03-31'), await open(A, '2027-04-01')]).toEqual([true, false])
  })
  it('stops a new contract and each step towards signing while off, and lets them through while on', async () => {
    await onlyBarrier()
    const draft = await contract(A, 'draft'), waiting = await contract(A, 'pending_signature'), other = await contract(B, 'draft')
    const attempts = [() => contract(A, 'draft', { seeded: false }), () => contract(A, 'active', { seeded: false }), () => move(draft, 'pending_signature'), () => move(waiting, 'signed')]
    for (const attempt of attempts) expect(await refused(attempt)).toMatchObject({ message: 'production_offers_closed', code: '23514' })
    await ready(A); await decide(A, true, await today())
    for (const attempt of attempts) await attempt()
    expect([await statusOf(draft), await statusOf(waiting)]).toEqual(['pending_signature', 'signed'])
    expect((await refused(() => move(other, 'pending_signature'))).message).toBe('production_offers_closed')
    expect((await refused(() => contract(B, 'draft', { seeded: false }))).message).toBe('production_offers_closed')
  })
  it('never tries a running contract, a cancellation or a consumption contract', async () => {
    await onlyBarrier()
    const signed = await contract(A, 'signed'), waiting = await contract(A, 'pending_signature')
    await move(signed, 'active'); await move(signed, 'terminated'); await move(waiting, 'cancelled')
    await db.query("UPDATE public.customer_contracts SET status=status, contract_name='Nytt namn' WHERE id=$1", [existing])
    await contract(B, 'draft', { direction: 'consumption', seeded: false })
    expect(await statusOf(signed)).toBe('terminated')
  })
  it('cannot be passed by turning a consumption contract into a production contract', async () => {
    await onlyBarrier(); const consumption = await contract(A, 'draft', { direction: 'consumption' })
    expect((await refused(() => db.query("UPDATE public.customer_contracts SET energy_direction='production' WHERE id=$1", [consumption]))).message).toBe('production_offers_closed')
  })
  it('sees a production contract by its offer or version when the direction was never saved', async () => {
    await onlyBarrier()
    await seed("INSERT INTO public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,content_sha256,energy_direction) VALUES($1,$2,1,'private','fixed','fixed','x','production')", [id(60), id(61)])
    await seed("INSERT INTO public.contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,legal_bundle_version_id,customer_type,channel,content_sha256,energy_direction) VALUES($1,$2,1,$3,$4,'private','website','x','production')", [id(62), id(63), id(60), id(64)])
    await seed("INSERT INTO public.contract_offers(id,company_id,name,slug,offer_version,vat_rate,energy_direction) VALUES($1,$2,'P','p','v1',0.25,'production')", [id(65), A])
    await seed("INSERT INTO public.public_contract_offers(id,company_id,public_name,energy_direction) VALUES($1,$2,'P','production')", [id(66), A])
    // The same row writer as the customer intake and the import use. It leaves out what the caller leaves out.
    const write = (company: string, link: Json) => db.query("SELECT public.gridex_insert_jsonb_row('public.customer_contracts'::regclass,$1)", [JSON.stringify({ company_id: company, customer_id: CUSTOMER[company], status: 'draft', ...link })])
    const running = async () => (await shutdown(A)).counts.runningContracts
    const links = { contract_product_version_id: id(60), contract_publication_version_id: id(62), contract_offer_id: id(65), public_contract_offer_id: id(66) }
    for (const [column, target] of Object.entries(links)) {
      expect((await refused(() => write(A, { [column]: target }))).message).toBe('production_offers_closed')
      const draft = await contract(A, 'draft', { direction: 'consumption' }), before = await running()
      expect((await refused(() => db.query(`UPDATE public.customer_contracts SET ${column}=$2 WHERE id=$1`, [draft, target]))).message).toBe('production_offers_closed')
      await seed(`UPDATE public.customer_contracts SET ${column}=$2, status='signed' WHERE id=$1`, [draft, target])
      expect(await running()).toBe(Number(before) + 1)
      await move(draft, 'active')
    }
    await write(A, {})
    await ready(A); await decide(A, true, await today()); await write(A, links)
    expect((await refused(() => write(B, { contract_product_version_id: id(60) }))).message).toBe('production_offers_closed')
  })
  it('sees a production contract by its facility, for the own company only', async () => {
    await onlyBarrier()
    const place = async (company: string, n: number, siteType: string, direction: string | null) => {
      await seed('INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,site_type) VALUES($1,$2,$3,$4,$5)', [id(n), company, CUSTOMER[company], 'S', siteType])
      if (direction) await seed('INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,measurement_type,product_direction) VALUES($1,$2,$3,$4,$5,$5,$6,$6)', [id(n + 1), company, CUSTOMER[company], id(n), `7359991000000000${n}`, direction])
    }
    await place(A, 70, 'production', null); await place(A, 72, 'mixed', 'production'); await place(A, 74, 'mixed', 'consumption'); await place(B, 76, 'production', 'production')
    const write = (company: string, link: Json) => db.query("SELECT public.gridex_insert_jsonb_row('public.customer_contracts'::regclass,$1)", [JSON.stringify({ company_id: company, customer_id: CUSTOMER[company], status: 'draft', ...link })])
    const production = [{ site_id: id(70) }, { customer_site_id: id(70) }, { site_id: id(72), metering_point_id: id(73) }]
    for (const link of production) {
      expect((await refused(() => write(A, link))).message).toBe('production_offers_closed')
      const draft = await contract(A, 'draft', { direction: 'consumption' }), before = (await shutdown(A)).counts.runningContracts, [column, target] = Object.entries(link).at(-1)!
      expect((await refused(() => db.query(`UPDATE public.customer_contracts SET ${column}=$2 WHERE id=$1`, [draft, target]))).message).toBe('production_offers_closed')
      await seed(`UPDATE public.customer_contracts SET ${column}=$2, status='signed' WHERE id=$1`, [draft, target])
      expect((await shutdown(A)).counts.runningContracts).toBe(Number(before) + 1)
      await db.query('UPDATE public.customer_contracts SET status=status WHERE id=$1', [draft]); await move(draft, 'active'); await move(draft, 'terminated')
    }
    await write(A, { site_id: id(74), metering_point_id: id(75) })
    // Another company's facility says nothing about this company's contract.
    await db.exec('SET session_replication_role=replica;ALTER TABLE public.customer_contracts ENABLE ALWAYS TRIGGER zz_customer_contracts_production_offer_open')
    await write(A, { site_id: id(76), metering_point_id: id(77) }); await db.exec('SET session_replication_role=origin')
    await ready(A); await decide(A, true, await today()); for (const link of production) await write(A, link)
    expect((await refused(() => write(B, { metering_point_id: id(77) }))).message).toBe('production_offers_closed')
  })
  it('changes the fingerprint of the website list for the own company only', async () => {
    const print = (company: string) => value<string>("SELECT fingerprint FROM public.public_contract_feed_fingerprint_v1($1,'private','website')", [company])
    const before = [await print(A), await print(B)]
    expect(await print(A)).toBe(before[0])
    await ready(A); await decide(A, true, await today())
    expect(await print(A)).not.toBe(before[0]); expect(await print(B)).toBe(before[1])
  })
  it('stops a new contract with every other rule on the table active', async () => {
    // The capture leaves out the private schema; the price snapshot rule is not what is tried here.
    await db.exec('CREATE FUNCTION private.gridex_normalize_fixed_area_snapshot_v1(s jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT s $$')
    expect((await refused(() => contract(A, 'draft', { seeded: false }))).message).toBe('production_offers_closed')
  })
})

describe('what is needed to turn production contracts on (NY.60, PB.03, NY.53)', () => {
  it('names everything that is missing and saves nothing', async () => {
    const refusal = await refused(() => decide(B, true, '2027-02-01'))
    expect(refusal).toMatchObject({ message: 'production_offer_gaps', code: '23514' })
    expect(JSON.parse(refusal.detail!).map((g: { code: string }) => g.code)).toEqual(['contract_template_missing', 'contract_terms_missing', 'price_model_missing', 'self_billing_terms_missing', 'production_brp_undecided'])
    expect(await value('SELECT count(*)::int FROM gridex_production_settings.offer_decisions')).toBe(0)
  })
  it('stops without a price model although the rest is there', async () => {
    await ready(A); await save(A, 'production_contract', { ...COMPLETE, priceModel: null })
    expect((await refused(() => decide(A, true, '2027-02-01'))).detail).toBe('[{"code": "price_model_missing"}]')
  })
  it('uses the terms that apply on the start day, and only the own company\'s', async () => {
    await ready(A); await save(A, 'production_contract', { termsText: 'Utkast', validFrom: '2027-02-02' })
    expect(await gaps(A)).toEqual([])
    expect(await gaps(B)).toEqual(['contract_terms_missing', 'price_model_missing', 'self_billing_terms_missing', 'production_brp_undecided'])
  })
  it('saves who decided, when and from which day', async () => {
    await ready(A); const { id: decision } = await decide(A, true, '2027-02-01')
    expect(await value('SELECT to_jsonb(d) FROM gridex_production_settings.offer_decisions d WHERE id=$1', [decision])).toMatchObject({ company_id: A, enabled: true, valid_from: '2027-02-01', valid_to: null, decided_by: PLATFORM, decided_at: expect.any(String), shutdown_snapshot: null })
    expect(await value('SELECT to_jsonb(l) FROM public.audit_logs l WHERE entity_id=$1', [decision])).toMatchObject({ company_id: A, actor_user_id: PLATFORM, action: 'production_offer.enabled' })
  })
  it('asks for a balance responsible party in every area with a supply or a signed contract', async () => {
    await contract(B, 'signed', { direction: 'consumption', area: ' sth ' }); await contract(B, 'active', { direction: 'consumption', area: 'GBG' }); await contract(B, 'draft', { direction: 'consumption', area: 'MMO' }); await contract(B, 'terminated', { direction: 'consumption', area: 'UME' })
    for (const [n, area, end] of [[30, 'LUL', null], [31, 'KIR', '2020-01-01']] as const) {
      await seed("INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,grid_area_code) VALUES($1,$2,$3,$4,$5,$5,$6)", [id(n), B, CUSTOMER[B], id(n + 10), `7359991000000000${n}`, area])
      await seed("INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date) VALUES($1,$2,$3,'2019-01-01',$4)", [B, CUSTOMER[B], id(n), end])
    }
    expect((await supplyGaps(B)).filter(g => g.startsWith('production_brp'))).toEqual(['GBG', 'LUL', 'STH'].map(a => `production_brp_undecided:${a}`))
    await settleOtherParts(['STH', 'GBG'])
    expect((await supplyGaps(B)).filter(g => g.startsWith('production_brp'))).toEqual(['production_brp_missing:LUL'])
  })
})

describe('what is needed before the first supply, also when production contracts are off (PB.04)', () => {
  it('needs both receipt terms and a price model', async () => {
    await settleOtherParts(['STH'])
    expect(await supplyGaps(B)).toEqual(['receipt_terms_missing', 'receipt_price_model_missing'])
    await save(B, 'receipt_terms', { termsText: 'Mottagningsvillkor' }); expect(await supplyGaps(B)).toEqual(['receipt_price_model_missing'])
    await save(B, 'receipt_terms', { termsText: 'Mottagningsvillkor', priceModel: { model: 'synthetic' } }); expect(await supplyGaps(B)).toEqual([])
  })
  it('does not take terms for production contracts, terms from a later day or another company\'s terms', async () => {
    await settleOtherParts(['STH'])
    await save(B, 'production_contract', COMPLETE); await save(B, 'receipt_terms', { ...COMPLETE, validFrom: '2999-01-01' }); await save(A, 'receipt_terms', COMPLETE)
    expect(await supplyGaps(B)).toEqual(['receipt_terms_missing', 'receipt_price_model_missing'])
  })
})

describe('turning production contracts off (NY.60, PB.12)', () => {
  // 20270120660001 says that the flows exist. These rules concern the time before, so the answer from this migration is put back.
  beforeEach(async () => {
    const before = /CREATE FUNCTION gridex_production_settings\.missing_flows_v1\(\)[\s\S]*?\$\$;/.exec(readMigration('20261229100000_ediel_production_company_settings.sql'))![0]
    await db.exec(before.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  })
  it('saves the shutdown with the shown numbers when nothing is running', async () => {
    const seen = await shutdown(B)
    expect(seen).toEqual({ counts: { runningContracts: 0, awaitingSignature: 0, pendingZ03L: 0, pendingZ03LK: 0, pendingZ09D: 0, unpaidCompensation: 0, customersWithBalance: 0, openObjections: 0 }, missingFlows: [] })
    const { id: decision } = await decide(B, false, await today(), { seen: seen.counts })
    expect(await value('SELECT shutdown_snapshot FROM gridex_production_settings.offer_decisions WHERE id=$1', [decision])).toEqual(seen)
  })
  it('stops while twelve contracts run without a flow for the compensation', async () => {
    for (let i = 0; i < 12; i++) await contract(B, i % 2 ? 'active' : 'signed')
    const seen = await shutdown(B)
    expect(seen).toMatchObject({ counts: { runningContracts: 12 }, missingFlows: ['compensation', 'self_billing', 'payout'] })
    const refusal = await refused(async () => decide(B, false, await today(), { seen: seen.counts }))
    expect([refusal.message, JSON.parse(refusal.detail!).counts.runningContracts]).toEqual(['production_shutdown_flow_missing', 12])
    expect((await shutdown(A)).counts.runningContracts).toBe(1)
  })
  it('cannot be planned for a later day, with an end date or a start day, before the flows exist', async () => {
    await ready(A); const seen = (await shutdown(B)).counts
    for (const work of [() => decide(A, true, '2027-02-01', { to: '2027-06-30' }), () => decide(B, false, '2999-01-01', { seen })]) {
      const refusal = await refused(work)
      expect([refusal.message, JSON.parse(refusal.detail!)]).toEqual(['production_shutdown_not_plannable', { missingFlows: ['compensation', 'self_billing', 'payout'] }])
    }
    await flowsExist(); await decide(A, true, '2027-02-01', { to: '2027-06-30' }); await decide(B, false, '2999-01-01', { seen })
  })
  it('stops for production that is received without a contract', async () => {
    await seed("INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,product_direction) VALUES($1,$2,$3,$4,'735999100000000032','735999100000000032','production')", [id(32), B, CUSTOMER[B], id(42)])
    await seed("INSERT INTO public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date) VALUES($1,$2,$3,'2026-01-01')", [B, CUSTOMER[B], id(32)])
    expect((await shutdown(B)).missingFlows).toEqual(['compensation', 'self_billing', 'payout'])
    await withoutExisting(); expect((await shutdown(A)).missingFlows).toEqual([])
  })
  it('refuses numbers that changed since they were shown, and counts what is waiting', async () => {
    const seen = (await shutdown(B)).counts
    await seed("INSERT INTO public.metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,product_direction) VALUES($1,$2,$3,$4,'735999100000000033','735999100000000033','production'),($5,$2,$3,$4,'735999100000000034','735999100000000034','consumption')", [id(33), B, CUSTOMER[B], id(43), id(34)])
    const request = (point: string, variant: string, status: string) => seed("INSERT INTO public.supplier_switch_requests(company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,z03_variant,status) VALUES($1,$2,$3,$4,'Syntet',$5,$6)", [B, CUSTOMER[B], id(serial++), point, variant, status])
    await request(id(33), 'L', 'submitted'); await request(id(33), 'L', 'draft'); await request(id(33), 'LK', 'accepted'); await request(id(33), 'LK', 'completed'); await request(id(33), 'H', 'submitted'); await request(id(34), 'L', 'submitted')
    const notice = (subtype: string, status: string, direction = 'outbound') => seed("INSERT INTO public.ediel_messages(company_id,direction,message_family,message_code,message_subtype,status) VALUES($1,$2,'PRODAT','Z09',$3,$4)", [B, direction, subtype, status])
    await notice('D', 'sent'); await notice('D', 'acknowledged'); await notice('B', 'sent'); await notice('D', 'received', 'inbound'); await contract(B, 'pending_signature')
    const refusal = await refused(async () => decide(B, false, await today(), { seen }))
    expect(refusal.message).toBe('production_shutdown_counts_changed')
    expect(JSON.parse(refusal.detail!).counts).toMatchObject({ awaitingSignature: 1, pendingZ03L: 2, pendingZ03LK: 1, pendingZ09D: 1, runningContracts: 0 })
    expect((await refused(async () => decide(B, false, await today()))).message).toBe('production_shutdown_counts_changed')
    expect((await shutdown(A)).counts).toMatchObject({ awaitingSignature: 0, pendingZ03L: 0, pendingZ03LK: 0, pendingZ09D: 0 })
    await decide(B, false, await today(), { seen: (await shutdown(B)).counts })
  })
})

describe('terms and mandate (PB.10, NY.67)', () => {
  const included = { included: true }, steps = ['Z04D', 'Z09B', 'Z09D', 'Z03L', 'Z03LK', 'Z03C', 'calculation', 'self_billing', 'payout']
  const mandate = Object.fromEntries(steps.map(step => [step, included]))
  it('leaves origin guarantees out unless the terms say something about them', async () => {
    const { id: plain } = await save(A, 'production_contract', COMPLETE)
    expect(await value('SELECT origin_guarantees_included FROM gridex_production_settings.term_versions WHERE id=$1', [plain])).toBe(false)
    expect((await refused(() => save(A, 'production_contract', { ...COMPLETE, originGuaranteesIncluded: true }))).message).toBe('production_origin_guarantees_terms_missing')
    await save(A, 'production_contract', { ...COMPLETE, originGuaranteesIncluded: true, originGuaranteesTerms: 'Ingår och redovisas på egen rad' })
  })
  it('takes a mandate only when every step is included or has a named party', async () => {
    await save(A, 'production_contract', { mandate }); await save(A, 'production_contract', { mandate: { ...mandate, payout: { included: false, responsible: 'Bolaget självt' } } })
    const withoutPayout = Object.fromEntries(Object.entries(mandate).filter(([step]) => step !== 'payout'))
    for (const wrong of [withoutPayout, { ...mandate, payout: { included: false } }, { ...mandate, payout: { included: false, responsible: ' ' } }, { ...mandate, extra: included }, { ...mandate, payout: null }, [], 'alla']) {
      expect((await refused(() => save(A, 'production_contract', { mandate: wrong }))).message, JSON.stringify(wrong)).toBe('production_mandate_incomplete')
    }
  })
  it('refuses an unknown kind, an unknown field and a missing start day, and fills in nothing', async () => {
    for (const [kind, terms] of [['other', {}], ['receipt_terms', { pris: 1 }], ['receipt_terms', { validFrom: null }], ['receipt_terms', { priceModel: {} }]] as const) {
      expect((await refused(() => save(A, kind, terms))).message).toBe('production_settings_invalid')
    }
    const { id: empty } = await save(A, 'receipt_terms', { termsText: '  ' })
    expect(await value('SELECT to_jsonb(t) FROM gridex_production_settings.term_versions t WHERE id=$1', [empty])).toMatchObject({ terms_text: null, price_model: null, self_billing_terms: null, mandate: null })
  })
})

describe('who may read and change (NY.60, PB.01)', () => {
  it('lets only a platform administrator change, also in the own company', async () => {
    for (const company of [A, B]) {
      expect(await refused(() => decide(company, false, '2027-02-01', { actor: ADMIN_A }))).toMatchObject({ message: 'production_settings_forbidden', code: '42501' })
      expect(await refused(() => save(company, 'receipt_terms', COMPLETE, ADMIN_A))).toMatchObject({ message: 'production_settings_forbidden', code: '42501' })
    }
  })
  it('shows the own company its settings and nobody else\'s', async () => {
    await save(A, 'receipt_terms', { termsText: 'Hemliga villkor A' })
    const read = (company: string, actor: string) => value<{ terms: Record<string, { terms_text: string } | null> }>('SELECT public.ediel_read_production_settings_v1($1,$2)', [company, actor])
    expect((await read(A, ADMIN_A)).terms.receipt_terms?.terms_text).toBe('Hemliga villkor A')
    expect(await refused(() => read(A, ADMIN_B))).toMatchObject({ code: '42501' })
    expect(JSON.stringify([await read(B, ADMIN_B), await read(B, PLATFORM)])).not.toContain('Hemliga')
  })
  it('gives clients no way in and never changes a saved row', async () => {
    await save(A, 'receipt_terms', COMPLETE); await decide(B, false, await today(), { seen: (await shutdown(B)).counts })
    for (const table of ['offer_decisions', 'term_versions']) for (const change of [`UPDATE gridex_production_settings.${table} SET valid_from='2020-01-01'`, `DELETE FROM gridex_production_settings.${table}`, `TRUNCATE gridex_production_settings.${table}`]) {
      expect((await refused(() => db.exec(change))).message).toBe('production_settings_history_immutable')
    }
    const reachable = await value<number>(`SELECT count(*)::int FROM (VALUES('anon'),('authenticated')) r(role), pg_proc p WHERE (p.pronamespace='gridex_production_settings'::regnamespace
      OR p.proname IN ('ediel_production_offer_open_v1','ediel_production_supply_start_gaps_v1','ediel_read_production_settings_v1','ediel_set_production_offer_v1','ediel_save_production_terms_v1')) AND has_function_privilege(r.role,p.oid,'EXECUTE')`)
    const tables = await value<number>("SELECT count(*)::int FROM (VALUES('anon'),('authenticated'),('service_role')) r(role), (VALUES('SELECT'),('INSERT'),('UPDATE'),('DELETE')) k(priv), (VALUES('offer_decisions'),('term_versions')) t(name) WHERE has_table_privilege(r.role,'gridex_production_settings.'||t.name,k.priv)")
    expect([reachable, tables]).toEqual([0, 0])
    expect(await value("SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE relnamespace='gridex_production_settings'::regnamespace AND relkind='r'")).toBe(true)
  })
})

it('answers the server through the same functions', async () => {
  await db.exec('ROLLBACK')
  const call = (name: string, args: Json) => callNative(db, { role: 'service_role' }, name, args)
  expect(await call('ediel_production_offer_open_v1', { p_company_id: A })).toEqual({ data: false, error: null })
  expect((await call('ediel_read_production_settings_v1', { p_company_id: A, p_actor_user_id: PLATFORM })).data).toMatchObject({ open: false, decisions: [], terms: { receipt_terms: null, production_contract: null } })
  expect((await callNative(db, { role: 'authenticated', userId: ADMIN_A }, 'ediel_production_offer_open_v1', { p_company_id: A })).error?.code).toBe('42501')
  await db.exec('BEGIN')
})
