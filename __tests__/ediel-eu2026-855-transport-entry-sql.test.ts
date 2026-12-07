// ediel-defect: G2-BINDNINGSTID-SPARR
// ediel-rule: V46-EU-R21, V46-EU-R23
//
// EU 2026/855 bilaga tabell III.1 steg 1.2 (V46-EU-R21): "Denna kontrollprocess,
// som omfattar stegen 1.2–1.4, får inte hindra eller försena bytesprocessen".
// Steg 1.4 (V46-EU-R23): "ger inte den nuvarande leverantören befogenhet att
// lägga in veto mot eller försena bytesprocessen".
//
// Executes the actual first-entry trigger: first the definition from
// 20261018183448 (the bug), then the forward 20261208590000 (the fix). Only the
// tables the trigger reads are projected; the two proof helpers are stubs.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const GUARD_SOURCE = 'supabase/migrations/20261018183448_manual_mail_automatic_application.sql'
const COLUMNS_SOURCE = 'supabase/migrations/20261019095200_manual_mail_supplier_terms_schema_prerequisites.sql'
const FIX_SOURCE = 'supabase/migrations/20261208590000_eu2026_855_current_supplier_checks_do_not_hold_switch.sql'
const CO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_CO = '55555555-5555-4555-8555-555555555555'
const CUSTOMER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SITE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const SWITCH = '11111111-1111-4111-8111-111111111111'
const MESSAGE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ATTEMPT = '33333333-3333-4333-8333-333333333333'
const SUPPLIER = '22222222-2222-4222-8222-222222222222'

function originalGuardSql() {
  const source = fs.readFileSync(GUARD_SOURCE, 'utf8')
  const start = source.indexOf('create or replace function public.gridex_guard_manual_supplier_transport_entry_v1()')
  const end = source.indexOf('-- The existing open-request recorder', start)
  if (start < 0 || end <= start) throw new Error('physical_entry_guard_source_missing')
  return source.slice(start, end)
}

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.customer_sites (
      id uuid primary key, company_id uuid, customer_id uuid,
      current_supplier_id uuid, metadata jsonb not null default '{}',
      protected_identity boolean not null default false, is_active boolean not null default true
    );
    create table public.customers (id uuid primary key, company_id uuid, status text not null default 'active');
    -- Row types the other two redefined functions declare; their bodies are not run here.
    create table public.manual_inbound_messages (id uuid primary key);
    create table public.customer_info_requests (id uuid primary key);
    create table public.supplier_switch_requests (
      id uuid primary key, company_id uuid, customer_id uuid, site_id uuid,
      customer_site_id uuid, request_type text, status text,
      outbound_z03_message_id uuid, requested_start_date date, metadata jsonb
    );
    create table public.ediel_messages (
      id uuid primary key, company_id uuid, environment text, direction text,
      message_family text, message_code text, customer_id uuid, site_id uuid,
      switch_request_id uuid, raw_payload text, immutable_payload_hash text,
      immutable_rendered_at timestamptz
    );
    create table public.grid_owner_information_requests (
      id uuid primary key, company_id uuid, customer_id uuid,
      customer_site_id uuid, request_type text, metadata jsonb, status text
    );
    create schema gridex_ediel_transport;
    create table gridex_ediel_transport.attempts (
      id uuid primary key, message_id uuid, company_id uuid, environment text,
      entered_at timestamptz
    );
    create schema gridex_received_sources;
    create table gridex_received_sources.switch_originals (
      message_id uuid primary key, company_id uuid, switch_id uuid,
      original_object jsonb
    );
    create function gridex_received_sources.permission_date_v1(text) returns date language sql immutable
      as $$ select to_date(substr($1,1,8),'YYYYMMDD') $$;
    create schema gridex_switch_cancellations;
    create table gridex_switch_cancellations.origins (
      message_id uuid primary key, company_id uuid, switch_id uuid,
      original_message_id uuid, payload_hash text
    );
    -- Stubs for the separately owned proof helpers: verified terms, floor 2027-04-01.
    create function public.gridex_manual_supplier_terms_verified_v1(uuid,uuid,uuid,jsonb) returns boolean language sql as $$ select true $$;
    create function public.gridex_manual_supplier_start_floor_v1(uuid,uuid,uuid) returns date language sql as $$ select date '2027-04-01' $$;
    -- Stand-in for the dropped request trigger: it raised the date to the
    -- current supplier floor (binding period end), as the real one did.
    create function public.gridex_guard_manual_supplier_start_floor_v1() returns trigger language plpgsql as $$ begin return new; end $$;
    create function public.synthetic_start_floor_raise() returns trigger language plpgsql as $$
    begin new.requested_start_date:=greatest(new.requested_start_date,date '2027-04-01'); return new; end $$;
    create trigger gridex_manual_supplier_start_floor_v1 before insert or update of requested_start_date on public.supplier_switch_requests
      for each row execute function public.synthetic_start_floor_raise();
  `)
  await db.exec(originalGuardSql())
  await db.exec(fs.readFileSync(COLUMNS_SOURCE, 'utf8'))
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,current_supplier_id,current_supplier_response_status,current_supplier_termination_fee)
    values ($1,$2,$3,$4,'free_to_switch',0)`, [SITE, CO, CUSTOMER, SUPPLIER])
  await db.query(`insert into public.customers(id,company_id) values ($1,$2)`, [CUSTOMER, CO])
  await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,customer_site_id,request_type,status,outbound_z03_message_id,requested_start_date,metadata)
    values ($1,$2,$3,$4,$4,'switch','prepared',$5,'2027-04-01','{}')`, [SWITCH, CO, CUSTOMER, SITE, MESSAGE])
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,customer_id,site_id,switch_request_id)
    values ($1,$2,'production','outbound','PRODAT','Z03',$3,$4,$5)`, [MESSAGE, CO, CUSTOMER, SITE, SWITCH])
  await db.query(`insert into gridex_received_sources.switch_originals values ($1,$2,$3,'{"reason":"Z22","start":"202704010000+0200"}')`, [MESSAGE, CO, SWITCH])
  await db.query(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment) values ($1,$2,$3,'production')`, [ATTEMPT, MESSAGE, CO])
}, 30_000)

afterAll(async () => { await db?.close() })

async function enter() {
  await db.exec('savepoint entry')
  try {
    await db.query('update gridex_ediel_transport.attempts set entered_at=now() where id=$1', [ATTEMPT])
    await db.exec('release savepoint entry')
  } catch (error) {
    await db.exec('rollback to savepoint entry')
    throw error
  }
}

async function entered() {
  return (await db.query<{ entered_at: Date | null }>('select entered_at from gridex_ediel_transport.attempts where id=$1', [ATTEMPT])).rows[0].entered_at
}

async function setSite(status: string, fee: number | null = 0) {
  await db.query('update public.customer_sites set current_supplier_response_status=$1,current_supplier_termination_fee=$2 where id=$3', [status, fee, SITE])
}

const RELEASED: Array<[string, string, number]> = [
  ['binding_period', 'binding_period', 0],
  ['termination_fee', 'termination_fee', 1250],
  ['a positive fee alone', 'free_to_switch', 1250],
  ['blocked', 'blocked', 0],
  ['waiting_response', 'waiting_response', 0],
  ['manual_review without a recorded reason', 'manual_review', 0],
]

async function openInquiry() {
  // No reply yet, so nothing can be verified.
  await db.exec(`create or replace function public.gridex_manual_supplier_terms_verified_v1(uuid,uuid,uuid,jsonb) returns boolean language sql as $$ select false $$`)
  await db.query(`insert into public.grid_owner_information_requests values ('77777777-7777-4777-8777-777777777777',$1,$2,$3,
    'current_supplier_contract_information_request',jsonb_build_object('supplier_id',$4::text),'waiting_manual_response')`, [CO, CUSTOMER, SITE, SUPPLIER])
}

async function setReason(reason: string) {
  await db.query(`update public.customer_sites set current_supplier_response_status='manual_review',
    metadata=jsonb_build_object('current_supplier_review_reason',$1::text) where id=$2`, [reason, SITE])
}

describe('before 20261208590000: the current supplier holds the Z03 (the defect)', () => {
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })

  it.each(RELEASED)('%s refuses first transport entry', async (_label, status, fee) => {
    await setSite(status, fee)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
  })

  it('an open inquiry to the current supplier refuses first transport entry', async () => {
    await openInquiry()
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
  })

  it('the current supplier floor refuses an earlier start', async () => {
    await db.query(`update public.customer_sites set metadata='{"manual_supplier_terms":{"version":1}}' where id=$1`, [SITE])
    await db.query(`update gridex_received_sources.switch_originals set original_object='{"reason":"Z22","start":"202703010000+0100"}'`)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_start_before_floor' })
  })

  it('the request trigger raises an earlier date to the current supplier floor', async () => {
    await db.query(`update public.supplier_switch_requests set requested_start_date='2027-03-01' where id=$1`, [SWITCH])
    expect((await db.query<{ d: string }>(`select requested_start_date::text d from public.supplier_switch_requests where id=$1`, [SWITCH])).rows[0].d).toBe('2027-04-01')
  })
})

describe('after 20261208590000: nothing from the current supplier holds or delays the Z03', () => {
  beforeAll(async () => { await db.exec(fs.readFileSync(FIX_SOURCE, 'utf8')) })
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })

  it.each(RELEASED)('%s enters transport', async (_label, status, fee) => {
    await setSite(status, fee)
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('an open inquiry to the current supplier does not hold entry', async () => {
    await openInquiry()
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it.each(['supplier_conversation_requires_review', 'supplier_terms_not_verified', 'supplier_identity_missing'])
  ('manual_review for current-supplier reason %s does not hold entry', async reason => {
    await setReason(reason)
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('a stale supplier_customer_context_invalid reason clears once the site and customer are active again', async () => {
    await setReason('supplier_customer_context_invalid')
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it.each(['missing_automation_user'])('manual_review for Gridex own check %s still refuses entry', async reason => {
    await setReason(reason)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
  })

  // Gridex's own customer check is read directly, whatever the supplier status
  // or stored reason says.
  it.each([
    ['blocked plus protected identity', `update public.customer_sites set current_supplier_response_status='blocked',protected_identity=true`],
    ['legacy manual_review without reason plus inactive site', `update public.customer_sites set current_supplier_response_status='manual_review',is_active=false`],
    ['legacy manual_review without reason plus inactive customer', `update public.customer_sites set current_supplier_response_status='manual_review';update public.customers set status='inactive'`],
    ['free_to_switch plus terminated customer', `update public.customers set status='terminated'`],
  ])('%s still refuses entry', async (_label, sql) => {
    await db.exec(sql)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
  })

  it('a moved customer is not a stop (owner decision 2026-12-07)', async () => {
    await db.exec(`update public.customers set status='moved'`)
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('a missing customer row of the same company refuses entry, even with a row in another company', async () => {
    await db.query(`update public.customers set company_id=$1`, [OTHER_CO])
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
  })

  it('an inactive customer row of another company does not count', async () => {
    await db.query(`insert into public.customers(id,company_id,status) values ('88888888-8888-4888-8888-888888888888',$1,'inactive')`, [OTHER_CO])
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('drops the start-floor guard function', async () => {
    expect((await db.query(`select 1 from pg_proc where proname='gridex_guard_manual_supplier_start_floor_v1'`)).rows).toHaveLength(0)
  })

  it('an unverified current-supplier reply does not hold entry', async () => {
    await db.exec(`create or replace function public.gridex_manual_supplier_terms_verified_v1(uuid,uuid,uuid,jsonb) returns boolean language sql as $$ select false $$`)
    await setSite('termination_fee', 900)
    await db.query(`update public.customer_sites set metadata='{"manual_supplier_terms":{"version":1}}' where id=$1`, [SITE])
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('the current supplier floor no longer refuses an earlier start', async () => {
    await db.query(`update public.customer_sites set metadata='{"manual_supplier_terms":{"version":1}}' where id=$1`, [SITE])
    await db.query(`update gridex_received_sources.switch_originals set original_object='{"reason":"Z22","start":"202703010000+0100"}'`)
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('the request trigger no longer raises an earlier date', async () => {
    await db.query(`update public.supplier_switch_requests set requested_start_date='2027-03-01' where id=$1`, [SWITCH])
    expect((await db.query<{ d: string }>(`select requested_start_date::text d from public.supplier_switch_requests where id=$1`, [SWITCH])).rows[0].d).toBe('2027-03-01')
    expect((await db.query(`select 1 from pg_trigger where tgname='gridex_manual_supplier_start_floor_v1'`)).rows).toHaveLength(0)
  })

  it('still refuses a message whose switch belongs to another tenant', async () => {
    await setSite('binding_period')
    await db.query('update public.supplier_switch_requests set company_id=$1 where id=$2', [OTHER_CO, SWITCH])
    await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,customer_site_id,request_type,status,outbound_z03_message_id)
      values ('44444444-4444-4444-8444-444444444444',$1,$2,$3,$3,'switch','prepared',$4)`, [CO, CUSTOMER, SITE, MESSAGE])
    await db.query('update public.ediel_messages set switch_request_id=$1 where id=$2', [SWITCH, MESSAGE])
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
  })

  it('keeps the function invoker-rights with a fixed search_path and no public execute', async () => {
    const row = (await db.query<{ secdef: boolean; config: string[] | null; acl: string | null }>(`select p.prosecdef as secdef,p.proconfig as config,p.proacl::text as acl
      from pg_proc p where p.oid='public.gridex_guard_manual_supplier_transport_entry_v1()'::regprocedure`)).rows[0]
    expect(row.secdef).toBe(false)
    expect(row.config).toEqual(['search_path=public'])
    expect(row.acl ?? '').not.toMatch(/(^|[{,])=X/)
  })
})
