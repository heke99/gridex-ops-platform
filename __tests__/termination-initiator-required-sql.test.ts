// N35, step 2: every real database writer that ends a contract runs unchanged from the schema
// snapshot in PGlite (synthetic data), with an open complaint, before and after the guard.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), customer = uid(11), contract = uid(21), draft = uid(22), staff = uid(31), site = uid(41), point = uid(51)
const schema = readFileSync('supabase/schema.sql', 'utf8')
let db: PGlite

function table(name: string) {
  const start = schema.indexOf(`\nCREATE TABLE public.${name} (`)
  const body = schema.slice(start, schema.indexOf('\n);', start) + 3)
  // Constraints and own-function defaults are not what is tested here.
  return body.split('\n').filter((line) => !/^\s+CONSTRAINT /.test(line)).join('\n')
    .replace(/ NOT NULL/g, '').replace(/ GENERATED ALWAYS AS \(.*\) STORED/g, '').replace(/ DEFAULT [\w.]*gridex_\w*\([^)]*\)/g, '').replace(/,(\s*\n\);)$/, '$1')
}
function fn(name: string) {
  const start = schema.indexOf(`\nCREATE FUNCTION public.${name}(`)
  const tag = /\n {4}AS (\$\w*\$)/.exec(schema.slice(start))!
  const bodyStart = start + tag.index + tag[0].length
  return schema.slice(start, schema.indexOf(`${tag[1]};`, bodyStart) + tag[1].length + 1)
}
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
const status = async (id = contract) => (await one<{ status: string }>('SELECT status FROM customer_contracts WHERE id=$1', [id])).status
const lastEvent = async (id = contract) => one<{ event_type: string; metadata: Record<string, unknown> }>('SELECT event_type,metadata FROM customer_contract_events WHERE customer_contract_id=$1 ORDER BY created_at DESC LIMIT 1', [id])
const event = (type: string, metadata: Record<string, unknown> = {}, id = contract) =>
  db.query('SELECT gridex_record_customer_contract_event_v1($1,$2,$3,$4,now(),$5,$6,$7,null,null)', [A, id, customer, type, 'test', metadata, staff])
// The receipt that the event command also writes for a notice is not part of this test.
const notice = (metadata: Record<string, unknown>) =>
  db.query("INSERT INTO customer_contract_events(company_id,customer_contract_id,customer_id,event_type,metadata) VALUES($1,$2,$3,'termination_notice_received',$4)", [A, contract, customer, metadata])
const close = (mode: string, initiator: string | null, ground: string | null = null) =>
  db.query('SELECT gridex_close_customer_lifecycle_v2($1,$2,$3,$4,$5,$6,$7,false,$8,$9)', [A, customer, staff, mode, '2026-12-22', 'test', 'test', initiator, ground])
const closeV1 = (mode: string) =>
  db.query('SELECT gridex_close_customer_lifecycle_v1($1,$2,$3,$4,$5,$6,$7,false)', [A, customer, staff, mode, '2026-12-22', 'test', 'test'])
const archive = () => db.query('SELECT gridex_archive_customer_v1($1,$2,$3,$4)', [A, customer, staff, 'test'])
const decide = (type: string, scope: 'customer' | 'contract') =>
  db.query('SELECT gridex_register_customer_lifecycle_decision_v1($1,$2,$3,$4,$5,$6,now(),$7)', [A, customer, staff, type, scope, scope === 'contract' ? contract : null, 'test'])
const complaint = (values = "'other','billing'") => db.exec(`INSERT INTO customer_cases(company_id,customer_id,case_type,reason_category,status,title,source,metadata,created_at)
  VALUES('${A}','${customer}',${values},'open','Fel faktura','tenant_support_customer_portal','{"support_case":true}','2026-12-01')`)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA extensions;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role' $$; CREATE FUNCTION extensions.gen_random_bytes(integer) RETURNS bytea LANGUAGE sql AS $$ SELECT '\\x00'::bytea $$;
    CREATE FUNCTION extensions.digest(text, text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(convert_to($1,'UTF8')) $$; SET check_function_bodies=off;`)
  for (const name of ['customers', 'customer_sites', 'metering_points', 'customer_contracts', 'customer_contract_events', 'customer_supply_periods',
    'customer_internal_notes', 'customer_lifecycle_events', 'customer_operation_tasks', 'supplier_switch_requests', 'domain_events', 'event_outbox', 'audit_logs', 'customer_cases', 'customer_case_events'])
    await db.exec(table(name))
  await db.exec('CREATE UNIQUE INDEX ON customer_contract_events(company_id, event_idempotency_key)').catch(() => undefined)
  for (const name of ['gridex_record_customer_contract_event_v1', 'gridex_close_customer_lifecycle_v1', 'gridex_archive_customer_v1', 'gridex_register_customer_lifecycle_decision_v1', 'gridex_end_customer_supply_v1'])
    await db.exec(fn(name))
  await db.exec(readFileSync('supabase/migrations/20261231921000_supplier_termination_complaint_guard.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/20261231922000_termination_requires_initiator_on_open_complaint.sql', 'utf8'))
}, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('ROLLBACK')
  await db.exec(`TRUNCATE customers, customer_sites, metering_points, customer_contracts, customer_contract_events, customer_supply_periods, customer_operation_tasks, customer_cases, customer_case_events, domain_events, event_outbox;
    INSERT INTO customers(id,company_id,customer_number,name,customer_type,status) VALUES('${customer}','${A}','T-1','Test','private','active');
    INSERT INTO customer_sites(id,company_id,customer_id,site_name,site_type,status,country) VALUES('${site}','${A}','${customer}','S','consumption','active','SE');
    INSERT INTO metering_points(id,company_id,customer_id,site_id,metering_point_id,reading_frequency,measurement_type,is_settlement_relevant,status) VALUES('${point}','${A}','${customer}','${site}','735999999999999995','monthly','consumption',true,'active');
    INSERT INTO customer_contracts(id,company_id,customer_id,contract_name,contract_type,status,signed_at,locked_at,energy_direction)
      VALUES('${contract}','${A}','${customer}','Test','fixed','active','2026-01-01','2026-01-01','consumption'),('${draft}','${A}','${customer}','Utkast','fixed','draft',null,null,'consumption')`)
})

describe('with an open complaint the database wants to know who terminates', () => {
  beforeEach(() => complaint())

  it.each(['terminated', 'cancelled'])('refuses %s of a concluded contract without a stated initiator and changes nothing', async (type) => {
    await expect(event(type)).rejects.toThrow('supplier_termination_initiator_required')
    await expect(event(type, { termination_reason: 'other', termination_notice_date: '2026-12-22T09:00:00Z' })).rejects.toThrow('supplier_termination_initiator_required')
    expect(await status()).toBe('active')
    await event('cancelled', {}, draft)
    expect(await status(draft)).toBe('cancelled')
  })

  it('refuses the archive, the company rejection and the unmarked manual close', async () => {
    await expect(archive()).rejects.toThrow('supplier_termination_initiator_required')
    await expect(decide('rejected', 'customer')).rejects.toThrow('supplier_termination_initiator_required')
    await expect(decide('rejected', 'contract')).rejects.toThrow('supplier_termination_initiator_required')
    await expect(closeV1('terminate')).rejects.toThrow('supplier_termination_initiator_required')
    expect(await status()).toBe('active')
    expect((await one<{ status: string }>('SELECT status FROM customers')).status).toBe('active')
  })

  it.each([['withdrawal', 'customer'], ['cancelled', 'customer'], ['withdrawal', 'contract'], ['cancelled', 'contract']] as const)('never stops the customer: %s for the %s', async (type, scope) => {
    await decide(type, scope)
    expect(await status()).toBe('cancelled')
  })

  it('a later archive in the same transaction does not inherit the customer mark', async () => {
    await db.exec('BEGIN')
    await decide('cancelled', 'customer')
    expect((await one<{ v: string }>("SELECT current_setting('gridex.termination_initiator', true) v")).v).toBe('')
    await db.exec('ROLLBACK')
  })

  it.each([
    { termination_initiator: 'customer' }, { termination_reason: 'switch_supplier' }, { termination_reason: 'supplier_switch', reason_code: 'supplier_switch' },
    { termination_reason: 'move_out' }, { termination_reason: 'supply_end', reason_code: 'supply_end', termination_notice_date: '2026-12-22T09:00:00Z' },
  ])('passes when the event shows that it is the customer or that the supply has ended: %o', async (metadata) => {
    await event('terminated', metadata)
    expect(await status()).toBe('terminated')
  })

  it.each(['supplier_switch', 'move_out'])('never stops the supply end received from the grid owner: %s', async (reason) => {
    const definition = fn('gridex_end_customer_supply_v1')
    await db.exec(`INSERT INTO customer_supply_periods(company_id,customer_id,metering_point_id,customer_contract_id,status,start_date) VALUES('${A}','${customer}','${point}','${contract}','active','2026-01-01')`)
    const names = [...definition.slice(0, definition.indexOf('RETURNS')).matchAll(/(p_\w+) ([a-z ]+)/g)].map((m) => m[1])
    const values: Record<string, unknown> = { p_company_id: A, p_customer_id: customer, p_metering_point_id: point, p_end_date: '2026-12-20', p_end_reason: reason, p_actor_user_id: staff, p_contract_id: contract, p_customer_contract_id: contract, p_site_id: site }
    const used = names.filter((n) => n in values)
    await db.query(`SELECT gridex_end_customer_supply_v1(${used.map((n, i) => `${n} => $${i + 1}`)})`, used.map((n) => values[n]))
    expect(await status()).toBe('terminated')
    expect((await lastEvent()).metadata).toMatchObject({ termination_reason: reason })
  })

  it('a notice received from the customer also covers the later end', async () => {
    await notice({ termination_notice_date: '2026-12-01T09:00:00Z' })
    await event('terminated')
    expect(await status()).toBe('terminated')
  })

  it('a notice the supplier gave before the complaint does not count as the customer\'s', async () => {
    await db.exec('UPDATE customer_cases SET status=\'closed\'')
    await notice({ termination_initiator: 'supplier', termination_notice_date: '2026-12-01T09:00:00Z' })
    await db.exec('UPDATE customer_cases SET status=\'open\'')
    await expect(event('terminated')).rejects.toThrow('supplier_termination_initiator_required')
  })

  it('an earlier recorded notice date counts as the customer\'s, a date the writer sets itself does not', async () => {
    await db.exec(`UPDATE customer_contracts SET termination_notice_date='2026-12-01' WHERE id='${contract}'`)
    await event('terminated', { termination_notice_date: '2026-12-22T09:00:00Z' })
    expect(await status()).toBe('terminated')
  })

  it('manual close: the customer passes and is marked, the supplier is stopped, nobody is refused, a move-out passes', async () => {
    await expect(close('terminate', null)).rejects.toThrow('supplier_termination_initiator_required')
    await expect(close('terminate', 'supplier', 'Obetald faktura')).rejects.toThrow('supplier_termination_blocked_by_complaint')
    expect(await status()).toBe('active')
    await db.exec('BEGIN')
    await close('move_out', null)
    expect(await status()).toBe('terminated')
    await db.exec('ROLLBACK')
    await close('terminate', 'customer')
    expect(await status()).toBe('terminated')
    expect((await lastEvent()).metadata).toMatchObject({ mode: 'terminate', termination_initiator: 'customer' })
  })
})

it('the answered notice of invalidity (contract_validity_disputed) is a dispute, whether or not the constraint has the value', async () => {
  await complaint("'contract_validity_disputed',null")
  await db.exec(`INSERT INTO customer_case_events(company_id,customer_case_id,customer_id,event_type,message,payload,created_at)
    SELECT company_id,id,customer_id,'support_staff_reply','Svar','{"visibility":"customer"}','2026-12-02' FROM customer_cases`)
  expect((await db.query<{ kind: string }>('SELECT kind FROM gridex_supplier_termination_blockers_v1($1,$2,$3)', [A, customer, contract])).rows).toEqual([{ kind: 'dispute' }])
  await expect(event('terminated', { termination_initiator: 'supplier' })).rejects.toThrow('supplier_termination_blocked_by_complaint')
  await event('terminated', { termination_initiator: 'customer' })
})

it('without a complaint every writer works as before, and the supplier\'s manual close keeps its ground', async () => {
  await db.exec('BEGIN')
  await archive()
  expect(await status()).toBe('cancelled')
  await db.exec('ROLLBACK')
  await close('terminate', 'supplier', 'Obetald faktura')
  expect(await status()).toBe('terminated')
  expect((await lastEvent()).metadata).toMatchObject({ termination_initiator: 'supplier', supplier_termination_ground: 'Obetald faktura' })
})

it('the new close is for the service role only', async () => {
  expect(await one("SELECT has_function_privilege('anon',oid,'EXECUTE') a, has_function_privilege('authenticated',oid,'EXECUTE') u, has_function_privilege('service_role',oid,'EXECUTE') s, prosecdef d, proconfig c FROM pg_proc WHERE proname='gridex_close_customer_lifecycle_v2'"))
    .toEqual({ a: false, u: false, s: true, d: true, c: ['search_path=pg_catalog'] })
})
