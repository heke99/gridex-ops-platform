// r4456: D27, D43.2, 25.27
// När en kund avslutas avbryts kundens öppna ärenden. Ärenden som bara skapas en gång får inte försvinna då:
// motparten väntar fortfarande, eller så är pengar oreglerade. Hela databasen och den riktiga avslutsfunktionen. Allt är påhittat.
import { readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { operationTaskLabel, taskTarget } from '@/lib/operations/taskGuide'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { CLIENT_A, CLIENT_B, REGISTRAR, begin, createNewBusinessDatabase, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { prepareSigning, seedSignable, type Signable } from './helpers/signableContractFixture'

let db: PGlite, a: Signable, b: Signable
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await prepareSigning(db)
  for (const file of readdirSync('supabase/migrations').sort()) if (/^2027\d{10}_.*\.sql$/.test(file) && !isCaptured(file)) await applyForwardMigration(db, file)
  await seed(db, `insert into permissions(key,name,is_active) values('switching.write','x',true) on conflict do nothing`)
  a = await seedSignable(db, 1000, CLIENT_A)
  b = await seedSignable(db, 2000, CLIENT_B)
}, 600_000)
afterAll(() => db?.close())
beforeEach(async () => { await begin(db); await db.query(`select set_config('request.jwt.claims','{"role":"service_role"}',true),set_config('request.jwt.claim.role','service_role',true)`) })
afterEach(() => rollback(db))

const close = (t: Signable, mode = 'terminate') => db.query('select gridex_close_customer_lifecycle_v1($1,$2,$3,$4,$5,$6,$7,false)', [t.company, t.customer, REGISTRAR, mode, '2026-12-31', 'Prov', 'Prov'])
const open = (t: Signable, type: string, metadata: Record<string, unknown> = {}) => seed(db, `insert into customer_operation_tasks(company_id,customer_id,task_type,status,title,metadata)
  values('${t.company}','${t.customer}','${type}','open','Prov','${JSON.stringify(metadata)}')`)
const cases = () => rows<{ company_id: string; task_type: string; status: string }>('select company_id,task_type,status from customer_operation_tasks order by company_id,task_type')
const survives = async (type: string) => (await rows<{ yes: boolean }>('select gridex_case_outlives_customer_v1($1) yes', [type]))[0].yes

it('varje ärendetyp som bara kan skapas en gång ligger kvar när kunden avslutas', async () => {
  const indexes = await rows<{ name: string; rule: string }>(`select c.relname as name,pg_get_expr(i.indpred,i.indrelid) as rule from pg_index i join pg_class c on c.oid=i.indexrelid
    where i.indrelid='customer_operation_tasks'::regclass and i.indisunique and i.indpred is not null order by 1`)
  // Nyckeln för sistahandsleverans gäller flera typer. Den nämner ingen typ i villkoret.
  const byKey: Record<string, string[]> = { customer_operation_tasks_last_resort_uidx: ['last_resort_notice', 'last_resort_request', 'last_resort_takeover', 'ediel_supply_reception'] }
  const types = indexes.map(({ name, rule }) => byKey[name] ?? [...rule.matchAll(/'([a-z0-9]+(?:_[a-z0-9]+)+)'::text/g)].map(match => match[1]).filter(type => !['ediel_z04l_registry_monitor', 'in_invoice'].includes(type)))
  expect(indexes.length).toBeGreaterThan(12)
  for (const [n, list] of types.entries()) {
    expect(list, indexes[n].name).not.toEqual([])
    for (const type of list) expect([type, await survives(type)]).toEqual([type, true])
  }
  // Slutfakturan skapas en gång per avslutad leverans. Ett avbrutet ärende stänger också bevakningen av tiden för slutfakturan.
  expect(await survives('final_invoice_pending')).toBe(true)
  for (const type of ['customer_data_review', 'supplier_switch_stopped_followup', 'last_resort', 'xlast_resort_notice']) expect(await survives(type)).toBe(false)
})

it.each(['terminate', 'move_out'])('%s avbryter vanligt arbete men inte det som någon annan väntar på', async mode => {
  const kept = ['energy_sharing_end_not_sent', 'energy_sharing_request_unanswered', 'final_invoice_pending', 'grid_termination_notice', 'production_credit_review']
  for (const t of [a, b]) for (const type of [...kept, 'customer_data_review']) await open(t, type, { sourceId: uid(7), edielMessageId: uid(7), contractId: uid(7), invoiceId: uid(7) })
  await close(a, mode)
  expect((await cases()).filter(row => row.company_id === CLIENT_A)).toEqual(['customer_data_review', ...kept].map(task_type => ({ company_id: CLIENT_A, task_type, status: task_type === 'customer_data_review' ? 'cancelled' : 'open' })))
  expect((await cases()).filter(row => row.company_id === CLIENT_B).map(row => row.status)).toEqual(Array(6).fill('open'))
})

const ahead = (t: Signable, id: string) => seed(db, `insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,incoming_supplier_name,confirmed_start_date)
  values('${id}','${t.company}','${t.customer}','${t.site}','${t.meter}','switch','accepted','Prov',(now() at time zone 'Europe/Stockholm')::date+14)`)
const end = (t: Signable) => db.query("select gridex_end_customer_keep_switch_v1($1,$2,$3,'Kunden finns inte längre.',null,'archive','Prov')", [t.company, t.customer, REGISTRAR])
it.each(['cancelled_before_start', 'rejected', 'failed'])('ärendet om det bekräftade bytet stängs när bytet är %s, bara i det egna bolaget', async state => {
  const own = uid(9001), other = uid(9002)
  await ahead(a, own); await ahead(b, other); await end(a); await end(b)
  const status = async () => (await cases()).filter(row => row.task_type === 'confirmed_switch_customer_ended').map(row => row.status)
  expect(await status()).toEqual(['open', 'open'])
  // En begäran om återtagande är inget besked från nätägaren.
  await db.query("update supplier_switch_requests set status='cancellation_sent' where id=$1", [own])
  expect(await status()).toEqual(['open', 'open'])
  expect(await refusal(db, () => db.query('update supplier_switch_requests set status=$2 where id=$1', [own, state]))).toBeNull()
  expect(await status()).toEqual(['done', 'open'])
  expect(await rows("select metadata->>'closedBy' by,resolved_at is not null at from customer_operation_tasks where status='done'")).toEqual([{ by: 'supplier_switch_' + state, at: true }])
})

it('ärendet om det bekräftade bytet har ett namn och leder till bytet', () => {
  expect(operationTaskLabel('confirmed_switch_customer_ended')).toBe('Återta bytet för en avslutad kund')
  expect(taskTarget({ task_type: 'confirmed_switch_customer_ended', customer_id: uid(1), metadata: { switchRequestId: uid(9001) } })).toMatchObject({ href: '/admin/operations/switches/' + uid(9001) })
})
