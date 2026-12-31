import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: Awaited<ReturnType<typeof createFullCanonicalDatabase>>
const company = randomUUID(), customer = randomUUID(), actor = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
async function started(status = 'draft') {
  const site = randomUUID(), meter = randomUUID(), request = randomUUID()
  await seed(`insert into customer_sites(id,company_id,customer_id,site_name,status,current_supplier_name) values($1,$2,$3,'Prov',$4,'Gamla Elbolaget')`, [site, company, customer, status])
  await seed(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,status) values($1,$2,$3,$4,$4,$1::uuid::text,'pending_validation')`, [meter, company, customer, site])
  await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,status,incoming_supplier_name,incoming_supplier_org_number)
    values($1,$2,$3,$4,$5,'completed','Nya Elbolaget','559999-0001')`, [request, company, customer, site, meter])
  // Samma rad som tidsjobbets leveransstart sparar.
  await ask(`insert into gridex_received_sources.normal_supply_activations(period_id,company_id,source_message_id,actor_user_id,previous_period,resulting_period,result)
    values(gen_random_uuid(),$1,gen_random_uuid(),$2,'{}',jsonb_build_object('customer_id',$3::text),jsonb_build_object('supplier_switch_request_id',$4::text))`, [company, actor, customer, request])
  return { site, meter }
}
const card = async (f: { site: string; meter: string }) => ({
  ...(await ask('select status,current_supplier_name from customer_sites where id=$1', [f.site]))[0],
  meter: (await ask('select status from metering_points where id=$1', [f.meter]))[0].status,
})

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing`)
  await seed(`insert into companies(id,name,status,is_active) values($1,'Prov','active',true)`, [company])
  await seed(`insert into customers(id,company_id,email) values($1,$2,'prov@example.invalid')`, [customer, company])
  await db.exec('alter table gridex_received_sources.normal_supply_activations disable trigger all')
}, 180000)
afterAll(async () => { await db?.close() })

it('visar felet före rättningen och uppdaterar anläggning, mätpunkt och kundkort efter', async () => {
  const before = await started()
  expect(await card(before)).toEqual({ status: 'draft', current_supplier_name: 'Gamla Elbolaget', meter: 'pending_validation' })
  await db.exec(readFileSync('supabase/migrations/20270120679700_started_supply_updates_customer_card.sql', 'utf8'))
  const after = await started()
  expect(await card(after)).toEqual({ status: 'active', current_supplier_name: 'Nya Elbolaget', meter: 'active' })
  const sweep = (await ask('select gridex_process_ready_supplier_switch_activations($1,10) r', [actor]))[0].r
  expect(sweep).toMatchObject({ activated: 0, activatedCustomerIds: [customer] })
  const stranger = (await ask('select gridex_process_ready_supplier_switch_activations($1,10) r', [randomUUID()]))[0].r
  expect(stranger).toMatchObject({ activatedCustomerIds: [] })
})
it('öppnar aldrig en stängd anläggning', async () => {
  expect((await card(await started('closed'))).status).toBe('closed')
})
