import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

// Vem som får besluta om helkredit av en samlingsfaktura: samma svar som för en enskild kreditnota.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, role, permission, byRole, byPerson, without, inactive, platform] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)
const KEY = 'billing_adjustment.full_credit_decide'
let db: PGlite
const may = async (actor: string, company = A) => (await db.query<{ r: boolean }>('select gridex_invoice_groups.full_credit_finance_actor_v1($1,$2) r', [company, actor])).rows[0].r

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set session_replication_role = replica;
    delete from public.permissions where key = '${KEY}';
    insert into public.companies(id, name, status, is_active) values ('${A}', 'A', 'active', true), ('${B}', 'B', 'active', true);
    insert into public.permissions(id, key, name) values ('${permission}', '${KEY}', 'Besluta om helkredit');
    insert into public.roles(id, key, name) values ('${role}', 'company_admin', 'Bolagsadmin');
    insert into public.role_permissions(role_id, permission_id) values ('${role}', '${permission}');
    insert into public.admin_users(user_id, role, is_active) values ('${platform}', 'super_admin', true);`)
  for (const user of [byRole, byPerson, without, inactive, platform]) await db.exec(`
    insert into auth.users(id, email, email_confirmed_at) values ('${user}', '${user}@example.invalid', now());
    insert into public.user_profiles(id, email, user_status) values ('${user}', '${user}@example.invalid', 'active');
    insert into public.company_memberships(company_id, user_id, status, is_active) values ('${A}', '${user}', '${user === inactive ? 'suspended' : 'active'}', ${user !== inactive}), ('${B}', '${user}', 'active', true);`)
  await db.exec(`insert into public.user_roles(user_id, company_id, role_id, role, status, is_active) values ('${byRole}', '${A}', '${role}', 'company_admin', 'active', true), ('${inactive}', '${A}', '${role}', 'company_admin', 'active', true);
    insert into public.user_permissions(user_id, company_id, permission_id, effect, status, is_active) values ('${byPerson}', '${A}', '${permission}', 'allow', 'active', true);
    set session_replication_role = origin`)
}, 300_000)
afterAll(() => db?.close())

it('beslutet kan tas med behörighet från rollen eller personligen, bara i samma bolag', async () => {
  expect([await may(byRole), await may(byPerson)]).toEqual([false, true]) // före: rollen räckte inte
  await db.exec(readMigration('20261231998710_full_credit_decision_by_role.sql'))
  expect([await may(byRole), await may(byPerson)]).toEqual([true, true])
  expect([await may(byRole, B), await may(byPerson, B), await may(without), await may(inactive), await may(platform)]).toEqual([false, false, false, false, false])
  await db.exec(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) values ('${byRole}', '${A}', '${permission}', '${KEY}', 'deny', 'active', true)`)
  expect(await may(byRole)).toBe(false)
})
