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
      current_supplier_id uuid, metadata jsonb not null default '{}'
    );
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
  `)
  await db.exec(originalGuardSql())
  await db.exec(fs.readFileSync(COLUMNS_SOURCE, 'utf8'))
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,current_supplier_id,current_supplier_response_status,current_supplier_termination_fee)
    values ($1,$2,$3,$4,'free_to_switch',0)`, [SITE, CO, CUSTOMER, SUPPLIER])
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
]

describe('before 20261208590000: the current supplier holds the Z03 (the defect)', () => {
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })

  it.each(RELEASED)('%s refuses first transport entry', async (_label, status, fee) => {
    await setSite(status, fee)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
  })
})

describe('after 20261208590000: binding period, fee and objection do not hold the Z03', () => {
  beforeAll(async () => { await db.exec(fs.readFileSync(FIX_SOURCE, 'utf8')) })
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })

  it.each(RELEASED)('%s enters transport', async (_label, status, fee) => {
    await setSite(status, fee)
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it.each(['termination_fee', 'binding_period', 'blocked'])('%s with verified manual terms enters at the verified floor', async status => {
    await setSite(status, 900)
    await db.query(`update public.customer_sites set metadata='{"manual_supplier_terms":{"version":1}}' where id=$1`, [SITE])
    await enter()
    expect(await entered()).toBeInstanceOf(Date)
  })

  it('still applies the verified start floor', async () => {
    await setSite('termination_fee', 900)
    await db.query(`update public.customer_sites set metadata='{"manual_supplier_terms":{"version":1}}' where id=$1`, [SITE])
    await db.query(`update public.supplier_switch_requests set requested_start_date='2027-03-01' where id=$1`, [SWITCH])
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_start_before_floor' })
  })

  it.each(['waiting_response', 'manual_review'])('keeps the separate %s hold', async status => {
    await setSite(status)
    await expect(enter()).rejects.toMatchObject({ code: '23514', message: 'manual_supplier_transport_not_ready' })
    expect(await entered()).toBeNull()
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
