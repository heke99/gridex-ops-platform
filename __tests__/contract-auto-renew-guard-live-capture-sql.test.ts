// Live-only drift capture: production and staging attach
// public.gridex_customer_contracts_auto_renew_guard() as
// trg_gridex_customer_contracts_auto_renew_guard and carry
// public.gridex_add_months_timestamptz(timestamptz, integer); the migration
// chain created neither, so a clean replay silently skipped the guard.
// The production catalog image is the observed profile
// scripts/helpers/ediel-poa-contract-trigger-profile.native.json.
// Executes the real migrations in PGlite; no hosted project is contacted.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const capturePath = 'supabase/migrations/20261203090000_capture_live_contract_auto_renew_guard.sql'
const guardBase = readFileSync('supabase/migrations/20260818170213_contract_signature_date_semantics.sql', 'utf8')
const guardForward = readFileSync('supabase/migrations/20261028091248_allow_contract_signature_before_supply_start.sql', 'utf8')
  .split('-- Online signing V2:')[0]
const profile = JSON.parse(readFileSync('scripts/helpers/ediel-poa-contract-trigger-profile.native.json', 'utf8')) as {
  functions: { identity: string; ddl: string; owner: string; acl: string; bodyMD5: string }[]
  triggers: { name: string; ddl: string; enabled: string; function: string }[]
}
const liveHelper = profile.functions.find((f) => f.identity === 'public.gridex_add_months_timestamptz(timestamp with time zone, integer)')!
const liveTrigger = profile.triggers.find((t) => t.name === 'trg_gridex_customer_contracts_auto_renew_guard')!
const capture = () => readFileSync(capturePath, 'utf8')

let db: PGlite

async function catalog() {
  const helper = await db.query<{ oid: number; md5: string; acl: string; owner: string; config: string[]; volatile: string }>(`
    select p.oid::int as oid, md5(p.prosrc) as md5, p.proacl::text as acl, pg_get_userbyid(p.proowner) as owner,
           p.proconfig as config, p.provolatile as volatile
      from pg_proc p where p.oid = to_regprocedure('public.gridex_add_months_timestamptz(timestamptz,integer)')`)
  const trigger = await db.query<{ oid: number; def: string; tgtype: number; enabled: string }>(`
    select t.oid::int as oid, pg_get_triggerdef(t.oid, true) as def, t.tgtype::int as tgtype, t.tgenabled::text as enabled
      from pg_trigger t
     where t.tgrelid = 'public.customer_contracts'::regclass
       and t.tgfoid = 'public.gridex_customer_contracts_auto_renew_guard()'::regprocedure`)
  return { helper: helper.rows, trigger: trigger.rows }
}

async function expectCaptureFails(message: string) {
  await expect(db.exec(capture())).rejects.toThrow(message)
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create schema auth; create schema extensions;
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    -- Production default privileges of the Supabase owner role.
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.customer_contracts (
      id integer primary key, status text not null default 'draft', starts_at timestamptz, ends_at timestamptz,
      actual_start_date date, signed_at timestamptz, locked_at timestamptz,
      binding_months integer, notice_months integer, auto_renew_enabled boolean not null default false,
      auto_renew_term_months integer, termination_reason text, termination_notice_date timestamptz,
      green_fee_mode text default 'none', green_fee_value numeric);
  `)
  await db.exec(guardBase)
  await db.exec(guardForward)
})
afterEach(async () => { await db.close() })

describe('clean replay installs the live contract auto-renew guard', () => {
  it('creates the production helper and trigger exactly', async () => {
    const before = await catalog()
    expect(before.helper).toEqual([])
    expect(before.trigger).toEqual([])

    await db.exec(capture())

    const after = await catalog()
    expect(after.helper).toHaveLength(1)
    expect(after.helper[0].md5).toBe(liveHelper.bodyMD5)
    expect(after.helper[0].acl).toBe(liveHelper.acl)
    expect(after.helper[0].owner).toBe(liveHelper.owner)
    expect(after.helper[0].config).toEqual(['search_path=public, auth, extensions'])
    expect(after.helper[0].volatile).toBe('s')
    const ddl = await db.query<{ ddl: string }>(
      `select pg_get_functiondef('public.gridex_add_months_timestamptz(timestamptz,integer)'::regprocedure) as ddl`)
    expect(ddl.rows[0].ddl).toBe(liveHelper.ddl)
    expect(after.trigger).toEqual([{ oid: expect.any(Number), def: liveTrigger.ddl, tgtype: 23, enabled: liveTrigger.enabled }])
  })

  it('keeps the production ACL under the replay default-privilege lockdown (20260802190000)', async () => {
    await db.exec(`alter default privileges in schema public revoke execute on functions from public, anon, authenticated`)
    await db.exec(capture())
    const after = await catalog()
    expect(after.helper[0].acl).toBe(liveHelper.acl)
  })

  it('makes the guard effective on customer_contracts writes', async () => {
    await expect(db.exec(`insert into public.customer_contracts(id, auto_renew_enabled) values (1, true)`))
      .resolves.toBeDefined()
    await db.exec('truncate public.customer_contracts')

    await db.exec(capture())

    await expect(db.exec(`insert into public.customer_contracts(id, auto_renew_enabled) values (1, true)`))
      .rejects.toThrow('auto_renew_term_months or binding_months must be set when auto_renew_enabled=true')
    await expect(db.exec(`insert into public.customer_contracts(id, termination_reason) values (2, 'price')`))
      .rejects.toThrow('termination_notice_date is required when termination_reason is set')
    await expect(db.exec(`insert into public.customer_contracts(id, status) values (3, 'active')`))
      .rejects.toThrow('actual_start_date is required when status is active')
    await expect(db.exec(`insert into public.customer_contracts(id, green_fee_value) values (4, 2)`))
      .rejects.toThrow('green_fee_value must be null or 0 when green_fee_mode = none')
    await db.exec(`insert into public.customer_contracts(id, starts_at, binding_months) values (5, '2026-01-31T00:00:00Z', 1)`)
    const derived = await db.query<{ ends_at: string }>(`select ends_at::text from public.customer_contracts where id = 5`)
    expect(derived.rows).toEqual([{ ends_at: '2026-02-28 00:00:00+00' }])
  })

  it('is a no-op when re-applied', async () => {
    await db.exec(capture())
    const first = await catalog()
    await db.exec(capture())
    expect(await catalog()).toEqual(first)
  })
})

describe('production and staging: the capture changes nothing', () => {
  async function installLiveImage() {
    await db.exec(`${liveHelper.ddl};
      revoke all on function public.gridex_add_months_timestamptz(timestamptz, integer) from anon;
      grant execute on function public.gridex_add_months_timestamptz(timestamptz, integer) to public, authenticated, service_role;
      set search_path = public; ${liveTrigger.ddl}; reset search_path;`)
  }

  it('keeps the live helper and trigger objects, ACL and definitions', async () => {
    await installLiveImage()
    const live = await catalog()
    expect(live.helper[0].acl).toBe(liveHelper.acl)

    await db.exec(capture())

    expect(await catalog()).toEqual(live)
  })

  it('refuses a live helper whose body differs instead of overwriting it', async () => {
    await installLiveImage()
    await db.exec(`create or replace function public.gridex_add_months_timestamptz(base_value timestamptz, months_int integer)
      returns timestamptz language sql stable set search_path to 'public', 'auth', 'extensions' as $$ select base_value $$`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_helper_definition_mismatch')
  })

  it('refuses a live helper whose search_path or volatility differs', async () => {
    await installLiveImage()
    await db.exec(`alter function public.gridex_add_months_timestamptz(timestamptz, integer) set search_path = public`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_helper_definition_mismatch')
    await db.exec(`alter function public.gridex_add_months_timestamptz(timestamptz, integer) set search_path to 'public', 'auth', 'extensions'`)
    await db.exec(`alter function public.gridex_add_months_timestamptz(timestamptz, integer) immutable`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_helper_definition_mismatch')
  })

  it('refuses another overload of the helper name', async () => {
    await db.exec(`create function public.gridex_add_months_timestamptz(a date, b integer) returns date language sql as 'select a'`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_helper_overload_conflict')
  })

  it.each([
    ['insert-only', 'before insert'],
    ['column-scoped update', 'before insert or update of status'],
    ['after timing', 'after insert or update'],
  ])('refuses a live trigger with %s timing instead of replacing it', async (_label, timing) => {
    await installLiveImage()
    await db.exec(`drop trigger trg_gridex_customer_contracts_auto_renew_guard on public.customer_contracts;
      create trigger trg_gridex_customer_contracts_auto_renew_guard ${timing} on public.customer_contracts
        for each row execute function public.gridex_customer_contracts_auto_renew_guard()`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_trigger_definition_mismatch')
  })

  it('refuses a disabled live trigger', async () => {
    await installLiveImage()
    await db.exec(`alter table public.customer_contracts disable trigger trg_gridex_customer_contracts_auto_renew_guard`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_trigger_definition_mismatch')
  })

  it('refuses the production trigger name bound to another function', async () => {
    await installLiveImage()
    await db.exec(`create function public.other_guard() returns trigger language plpgsql as $$ begin return new; end $$;
      drop trigger trg_gridex_customer_contracts_auto_renew_guard on public.customer_contracts;
      create trigger trg_gridex_customer_contracts_auto_renew_guard before insert or update on public.customer_contracts
        for each row execute function public.other_guard()`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_trigger_definition_mismatch')
  })

  it('refuses a second attachment of the guard under another name', async () => {
    await db.exec(`create trigger duplicate_guard before insert or update on public.customer_contracts
      for each row execute function public.gridex_customer_contracts_auto_renew_guard()`)
    await expectCaptureFails('capture_live_contract_auto_renew_guard_duplicate_trigger')
  })

  it('refuses to run without the repo-owned guard function', async () => {
    await db.exec('drop function public.gridex_customer_contracts_auto_renew_guard()')
    await expectCaptureFails('capture_live_contract_auto_renew_guard_prerequisites_missing')
  })
})
