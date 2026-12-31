// r4456: PF.12, PM.10
// Kundens val om negativt spotpris ska gälla från leveransens första timme, även på sommaren.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const [company, other, customer, site, demand, point, supply, retail, contract, term] = Array.from({ length: 10 }, () => randomUUID())
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const file of ['20270120679288_signed_contract_source_check', '20270120679291_production_receipt_terms_evidence',
    '20270120679292_production_negative_spot_proof']) await applyForwardMigration(db, file)
  for (const file of ['20270120679905_production_market_day', '20270120679906_negative_spot_market_day']) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  // Själva underskriften provas i production-negative-spot-only. Här provas bara tiden.
  await db.exec(`create or replace function gridex_production_settings.accepted_spot_payment_v1(ct public.customer_contracts,term_id uuid)
      returns boolean language sql stable as $f$ select term_id='${term}'::uuid $f$;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      where t.tgname='e035_process_after_write' on conflict do nothing;
    set session_replication_role=replica;
    insert into companies(id,name) values('${company}','Prov 1'),('${other}','Prov 2');
    insert into customers(id,company_id) values('${customer}','${company}');
    insert into customer_sites(id,company_id,customer_id) values('${site}','${company}','${customer}');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id,product_direction,consumption_point_reference,consumption_metering_point_id) values
      ('${demand}','${company}','${customer}','${site}','735999000000000101','consumption',null,null),
      ('${point}','${company}','${customer}','${site}','735999000000000201','production','735999000000000101','${demand}');
    insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,energy_direction,created_at,starts_at,status,signed_at)
      values('${contract}','${company}','${customer}','${site}','${demand}','consumption','2027-01-01','2027-06-10','active','2027-01-02');
    set session_replication_role=origin`)
}, 180000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin; set local session_replication_role=replica') })
afterEach(async () => { await db.exec('rollback') })

async function periods(own: [string, string | null], use: [string, string | null], first = '2027-07-01') {
  for (const [id, meter, [from, until], agreement] of [[supply, point, own, null], [retail, demand, use, contract]] as const) {
    await db.query(`insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,market_start_at,end_date,market_end_at,customer_contract_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, company, customer, meter, until ? 'ended' : 'active', first, from, until?.slice(0, 10) ?? null, until, agreement])
  }
}
const accepted = async (first: string, last: string, who = company) => (await db.query<{ ok: boolean }>(
  'select gridex_production_settings.receipt_spot_accepted_v1($1,$2,$3,$4,$5,$6) ok', [who, customer, point, term, first, last])).rows[0].ok
const START = '2027-07-01 00:00+01', END = '2027-07-10 00:00+01'

it('valet gäller hela startmånaden och slutmånaden på sommaren', async () => {
  await periods([START, END], [START, END])
  expect(await accepted('2027-07-01', '2027-07-09')).toBe(true)
  expect(await accepted('2027-07-01', '2027-07-09', other)).toBe(false)
})
it('valet gäller när uttaget fortsätter efter produktionens slut och när båda pågår', async () => {
  await periods([START, END], [START, null])
  expect(await accepted('2027-07-01', '2027-07-09')).toBe(true)
  await db.exec(`update customer_supply_periods set status='active',end_date=null,market_end_at=null where id='${supply}'`)
  expect(await accepted('2027-07-01', '2027-07-31')).toBe(true)
})
it.each([
  ['uttaget startar en timme efter produktionen', ['2027-07-01 00:00+02', null], [START, null], '2027-07-31'],
  ['uttaget startar en dag efter produktionen', [START, null], ['2027-07-02 00:00+01', null], '2027-07-31'],
  ['uttaget slutar en timme före produktionen', [START, END], [START, '2027-07-10 00:00+02'], '2027-07-09'],
] as Array<[string, [string, string | null], [string, string | null], string]>)('motprov: %s ger inget godkännande', async (_, own, use, last) => {
  await periods(own, use)
  expect(await accepted('2027-07-01', last)).toBe(false)
})
