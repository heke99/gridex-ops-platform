import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20270120679450_platform_company_counts.sql', 'utf8')
const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', SYSTEM = '00000000-0000-4000-8000-0000000000ff'
const tables = [...new Set([...migration.matchAll(/FROM public\.(\w+) [ta]\b/g)].map((match) => match[1]))]
let db: PGlite
const counts = async (ids: string[], view: string, excluded: string[] = []) =>
  (await db.query<{ value: Record<string, Record<string, unknown>> }>('select public.gridex_platform_company_counts_v1($1::uuid[],$2,$3::uuid[]) as value', [ids, view, excluded])).rows[0].value

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  for (const table of tables) await db.exec(`create table public.${table}(id uuid default gen_random_uuid(), company_id uuid, user_id uuid, status text, message_family text,
    environment text, readiness_status text, is_billable boolean, is_public boolean, is_active boolean, is_enabled boolean,
    expires_at timestamptz, occurred_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now())`)
  await db.exec(migration)
  await db.exec(`
    insert into customers(company_id) select '${A}' from generate_series(1,1500);
    insert into customers(company_id) values ('${B}');
    insert into customer_contracts(company_id) values ('${A}'),('${A}');
    insert into ediel_messages(company_id,message_family,status) values ('${A}','PRODAT','failed'),('${A}','UTILTS','queued'),('${B}','APERAK','sent');
    insert into company_memberships(company_id,user_id,status) values ('${A}','${SYSTEM}','active'),('${A}','${A}','active'),('${A}','${B}','inactive');
    insert into company_invitations(company_id,status,expires_at) values ('${A}','pending',null),('${A}','pending',now()-interval '1 day'),('${A}','accepted',null);
    insert into billing_underlays(company_id,readiness_status) values ('${A}','export_ready'),('${A}','blocked');
    insert into ediel_actor_settings(company_id,is_active,environment) values ('${A}',true,'production'),('${A}',true,'test'),('${A}',false,'production');
    insert into ediel_route_profiles(company_id,is_enabled,environment) values ('${A}',true,'production'),('${A}',false,'test');`)
})
afterAll(async () => { await db.close() })

describe('SIM-72: antal för många bolag i ett anrop', () => {
  it('räknar rätt per bolag', async () => {
    const result = await counts([A, B], 'governance', [SYSTEM])
    expect(result[A]).toMatchObject({ customers: 1500, contracts: 2, edielMessages: 2, prodat: 1, utilts: 1, failedEdiel: 1, unresolvedEdiel: 1,
      memberships: 2, activeMemberships: 1, pendingInvitations: 1, billingUnderlays: 2, blockedBillingUnderlays: 1, actorProfiles: 2, productionActorProfiles: 1 })
    expect(result[B]).toMatchObject({ customers: 1, edielMessages: 1, aperak: 1 })
  })
  it('lämnar bara de bolag som efterfrågas och bara det vyn behöver', async () => {
    expect(Object.keys(await counts([B], 'usage'))).toEqual([B])
    expect(await counts([A], 'actors')).toEqual({ [A]: { actorProfiles: 2, productionActorProfiles: 1, testRoutes: 0, productionRoutes: 1 } })
    expect(await counts([], 'usage')).toEqual({})
  })
  it.each(['usage', 'governance', 'operational', 'overview', 'actors'])('vyn %s kan läsas', async (view) => {
    expect(await counts([A], view)).toHaveProperty(A)
  })
  it('nekar okänd vy och fler än 100 bolag', async () => {
    await expect(counts([A], 'annat')).rejects.toThrow('view_invalid')
    await expect(counts(Array.from({ length: 101 }, () => A), 'usage')).rejects.toThrow('too_many_companies')
  })
  it('kan bara köras av serverrollen', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`select role, has_function_privilege(role,'public.gridex_platform_company_counts_v1(uuid[],text,uuid[])','execute') as allowed
      from unnest(array['anon','authenticated','service_role']) role`)
    expect(Object.fromEntries(rows.map((row) => [row.role, row.allowed]))).toEqual({ anon: false, authenticated: false, service_role: true })
  })
  it('appen frågar bara efter mått som funktionen räknar', () => {
    const provided = new Set([...migration.matchAll(/'(\w+)', (?:count|max)/g)].map((match) => match[1]))
    for (const file of ['lib/tenant/governance.ts', 'lib/tenant/usageStats.ts', 'lib/analytics/platformOverview.ts', 'lib/ediel/actorTesting.ts', 'lib/platform/workQueue.ts']) {
      for (const [, measure] of readFileSync(file, 'utf8').matchAll(/count(?:ed|s)?\??\.(?:count|at)\('(\w+)'\)/g)) expect(provided.has(measure) || measure === 'auditAt', `${file}: ${measure}`).toBe(true)
    }
  })
})
