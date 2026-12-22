// A verified grid owner is ready for the customer flow, and the readiness check
// can read whether the customer's signed details suffice (20261222990600).
// Complete database schema, every call made as service_role. Synthetic data.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER = id(11), STAFF = id(21), OWNER = id(31), OLD_OWNER = id(32), UNVERIFIED = id(33)
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const stored = (sql: string) => db.exec(`reset role; set local session_replication_role = replica; ${sql}; set local session_replication_role = origin; set local role service_role`)
const technicalOnly = async (owner: string) => (await rows<{ t: boolean }>('select technical_owner_only t from public.grid_owners where id = $1', [owner]))[0].t
const state = async (company: string, at: Date) => (await rows<{ s: string }>('select public.gridex_customer_masterdata_state_v1($1, $2, $3, $4, $5) s', [company, CUSTOMER, STAFF, at.toISOString(), 'production']))[0].s

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set check_function_bodies = on;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    set row_security = on; alter role service_role bypassrls;
    do $$ declare t record; begin
      for t in select g.tgrelid::regclass as tab, g.tgname from pg_trigger g join pg_proc p on p.oid = g.tgfoid join pg_class c on c.oid = g.tgrelid
        where not g.tgisinternal and c.relkind = 'r' and p.pronamespace = 'gridex_ediel_retention'::regnamespace
      loop execute format('alter table %s disable trigger %I', t.tab, t.tgname); end loop; end $$;
    insert into public.grid_owners(id, name, owner_code, is_active, verified_for_customer_flow, verification_status) values
      ('${OLD_OWNER}', 'Verifierat sedan tidigare', 'OLD', true, true, 'verified'), ('${UNVERIFIED}', 'Overifierat', 'UNV', true, false, 'needs_route');`)
  expect(await technicalOnly(OLD_OWNER)).toBe(true)
  await db.exec(readFileSync('supabase/migrations/20261222990600_verified_grid_owner_flow_and_masterdata_state.sql', 'utf8'))
}, 300_000)
beforeEach(async () => {
  await db.exec('begin; set local role service_role')
  await stored(`insert into public.companies(id, name, status) values ('${A}', 'Synt A', 'active'), ('${B}', 'Synt B', 'active');
    insert into auth.users(id, email) values ('${STAFF}', 'staff@example.invalid');
    insert into public.user_profiles(id, email, user_status) values ('${STAFF}', 'staff@example.invalid', 'active') on conflict (id) do update set user_status = 'active';
    insert into public.company_memberships(company_id, user_id, role, status, is_active, accepted_at) values ('${A}', '${STAFF}', 'owner', 'active', true, now());
    insert into public.permissions(key, name, is_active) values ('communication.write', 'Synt', true) on conflict (key) do update set is_active = true;
    insert into public.user_roles(user_id, role, status, is_active) values ('${STAFF}', 'super_admin', 'active', true);
    insert into public.customers(id, company_id, customer_type, full_name, status, personal_number) values ('${CUSTOMER}', '${A}', 'private', 'Syntetisk Kund', 'active', '191212121212');
    insert into public.customer_addresses(company_id, customer_id, type, street_1, postal_code, city, country, is_active) values ('${A}', '${CUSTOMER}', 'registered', 'Provgatan 1', '11122', 'Stockholm', 'SE', true)`)
})
afterEach(async () => { await db.exec('rollback; reset role') })

it('owners that were already verified are ready; an unverified owner stays blocked', async () => {
  expect(await technicalOnly(OLD_OWNER)).toBe(false)
  expect(await technicalOnly(UNVERIFIED)).toBe(true)
})
it('an owner becomes ready when it is verified, not before', async () => {
  await rows(`insert into public.grid_owners(id, name, owner_code, is_active) values ($1, 'Nytt nät', 'NEW', true)`, [OWNER])
  expect(await technicalOnly(OWNER)).toBe(true)
  await rows('update public.grid_owners set verified_for_customer_flow = true where id = $1', [OWNER])
  expect(await technicalOnly(OWNER)).toBe(true)
  await rows(`update public.grid_owners set verification_status = 'verified' where id = $1`, [OWNER])
  expect(await technicalOnly(OWNER)).toBe(false)
})
it('a lock set on a verified owner is kept', async () => {
  await rows('update public.grid_owners set technical_owner_only = true where id = $1', [OLD_OWNER])
  await rows(`update public.grid_owners set notes = 'x' where id = $1`, [OLD_OWNER])
  expect(await technicalOnly(OLD_OWNER)).toBe(true)
})
it('answers whether the signed customer details suffice, without saving anything', async () => {
  expect(await state(A, new Date())).toBe('authorized')
  expect(await state(A, new Date(Date.now() + 30 * 86_400_000))).toBe('held')
  await db.exec('reset role')
  expect(await rows('select count(*)::int n from gridex_customer_masterdata.preparations')).toEqual([{ n: 0 }])
})
it('another company cannot ask about the customer', async () => {
  await expect(state(B, new Date())).rejects.toThrow('customer_life_event_actor_forbidden')
})
it('only the service may ask', async () => {
  expect(await rows(`select r.rolname from pg_proc p cross join pg_roles r where p.proname = 'gridex_customer_masterdata_state_v1'
    and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, p.oid, 'execute')`)).toEqual([{ rolname: 'service_role' }])
})
