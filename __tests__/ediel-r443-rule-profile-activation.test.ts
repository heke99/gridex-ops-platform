// r443: G24
// Rad 277. Aktivering av en regelprofil går genom sidans serveråtgärd mot verklig SQL
// (hela GEN-schemat i PGlite): underlaget krävs och sparas, och bytet är atomiskt.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const MIGRATION = readFileSync('supabase/migrations/20261223300000_ediel_rule_profile_activation_evidence.sql', 'utf8')
const ADMIN = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, actor: '' }))
class Redirect extends Error {}
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Redirect(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: io.actor }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => pgliteServiceClient(() => io.db) }))

import { activateEdielRuleProfileVersionAction, importEdielFieldMatrixAction } from '@/app/admin/ediel/rule-profiles/actions'

const evidence = {
  profileKey: 'prodat_z03lk', version: 'v2', evidenceRule: 'B.Q22', evidenceSource: 'PRODAT 27.A', evidenceEdition: 'P27',
  evidenceValidFrom: '2026-01-01', evidenceValidThrough: '2099-12-31', evidenceControl: 'kontroll-2026-17', controlledAt: '2026-06-01T10:00', controlledAtOffset: '',
}
function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
async function run(action: (data: FormData) => Promise<unknown>, values: Record<string, string>) {
  try { await action(form(values)) } catch (error) {
    if (error instanceof Redirect) return Object.fromEntries(new URL(error.message, 'https://ops.test').searchParams)
    throw error
  }
  return null
}
const activate = (patch: Partial<typeof evidence> = {}) => run(activateEdielRuleProfileVersionAction, { ...evidence, ...patch })
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const versions = () => rows(`select profile_key, version, status from ediel_rule_profile_versions order by 1, 2`)
const logs = () => rows<{ profile_key: string; version: string; action: string; created_by: string; payload: Record<string, unknown> }>(
  'select profile_key, version, action, created_by, payload from ediel_rule_activation_log')
const activeFields = () => rows<{ n: number }>(`select count(*)::int n from resolve_ediel_rule_pack_fields('PRODAT','Z03',null,null,null,null,null)`)

const before = [
  { profile_key: 'prodat_z03lk', version: 'v1', status: 'active' },
  { profile_key: 'prodat_z03lk', version: 'v2', status: 'review' },
  { profile_key: 'utilts_e66', version: 'v1', status: 'active' },
]
const after = [
  { profile_key: 'prodat_z03lk', version: 'v1', status: 'review' },
  { profile_key: 'prodat_z03lk', version: 'v2', status: 'active' },
  before[2],
]

describe('G24 regelprofil', () => {
  beforeAll(async () => {
    io.db = await createFullCanonicalDatabase()
    await prepareServiceRole(io.db)
    await io.db.exec(MIGRATION)
    await io.db.exec(`insert into auth.users(id, email) values ('${ADMIN}','admin@example.test'),('${OTHER}','other@example.test');
      insert into user_profiles(id, email, user_status) values ('${ADMIN}','admin@example.test','active'),('${OTHER}','other@example.test','active')
        on conflict (id) do update set user_status = 'active';
      insert into admin_users(user_id, role, is_active) values ('${ADMIN}','super_admin',true);`)
  }, 240_000)

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.actor = ADMIN
    await io.db.exec(`delete from ediel_rule_activation_log; delete from ediel_rule_profiles; delete from ediel_rule_profile_versions;
      insert into ediel_rule_profiles(profile_key, message_family, message_code, profile_name, active_version, is_active)
        values ('prodat_z03lk','PRODAT','Z03','Z03LK','v1',true),('utilts_e66','UTILTS','E66','E66','v1',true);
      insert into ediel_rule_profile_versions(rule_profile_id, profile_key, version, status, rules)
        select p.id, p.profile_key, x.version, x.status, jsonb_build_object('conflicts','[]'::jsonb,'sourceVersion',x.edition,'validFrom','2026-04-01')
        from ediel_rule_profiles p join (values ('prodat_z03lk','v1','active','P26'),('prodat_z03lk','v2','review','P27'),('utilts_e66','v1','active','U25'))
          x(profile_key, version, status, edition) on x.profile_key = p.profile_key;
      insert into ediel_field_matrix_rules(rule_profile_version_id, profile_key, message_family, message_code, segment, rule_type, rule_payload, source, status)
        select id, profile_key, 'PRODAT', 'Z03', 'BGM', 'required', '{}', 'test', 'active' from ediel_rule_profile_versions where profile_key = 'prodat_z03lk';`)
  }, 30_000)

  it('sparar underlaget och byter version, profilrad och logg i samma åtgärd utan att röra andra profiler', async () => {
    expect(await versions()).toEqual(before)
    expect(await activate()).toEqual({ status: 'ok', message: 'activated' })
    expect(await versions()).toEqual(after)
    expect(await rows(`select active_version, is_active, updated_by, payload->>'activatedBy' by from ediel_rule_profiles where profile_key='prodat_z03lk'`))
      .toEqual([{ active_version: 'v2', is_active: true, updated_by: ADMIN, by: ADMIN }])
    expect(await logs()).toEqual([expect.objectContaining({ profile_key: 'prodat_z03lk', version: 'v2', action: 'activate', created_by: ADMIN,
      payload: expect.objectContaining({ previousVersion: 'v1', evidence: { rule: 'B.Q22', profile: 'prodat_z03lk', source: 'PRODAT 27.A', edition: 'P27',
        validFrom: '2026-01-01', validThrough: '2099-12-31', control: 'kontroll-2026-17', recordedAt: '2026-06-01T08:00:00.000Z' } }) })])
    expect(await activeFields()).toEqual([{ n: 1 }])
    // En upprepad inskickning ändrar inget och loggar inget nytt.
    expect(await activate()).toEqual({ status: 'ok', message: 'already_active' })
    expect(await logs()).toHaveLength(1)
  }, 30_000)

  it.each([
    ['utan källa', { evidenceSource: '' }], ['utan utgåva', { evidenceEdition: '' }], ['utan kontroll', { evidenceControl: '' }],
    ['utan kontrolltid', { controlledAt: '' }], ['utan regel', { evidenceRule: '' }], ['med okänd regel', { evidenceRule: 'B.Q999' }],
    ['före giltighet', { evidenceValidFrom: '2099-01-01' }], ['efter giltighet', { evidenceValidThrough: '2026-01-02' }],
    ['med framtida kontroll', { controlledAt: '2099-01-01T10:00' }], ['med fel utgåva', { evidenceEdition: 'P26' }],
  ])('stoppar aktivering %s och lämnar den aktiva versionen orörd', async (_name, patch) => {
    expect(await activate(patch)).toMatchObject({ status: 'error' })
    expect(await versions()).toEqual(before)
    expect(await logs()).toEqual([])
  }, 30_000)

  it.each([
    ['nedgraderingen', 'ediel_rule_profile_versions', `new.version = 'v1'`], ['aktiveringen', 'ediel_rule_profile_versions', `new.version = 'v2'`],
    ['profilraden', 'ediel_rule_profiles', 'true'],
  ])('ett fel mitt i bytet, vid %s, behåller den gamla versionen aktiv', async (_name, table, when) => {
    await io.db.exec(`create function public.test_fault() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$;
      create trigger test_fault before update on public.${table} for each row when (${when}) execute function public.test_fault();`)
    try {
      expect(await activate()).toEqual({ status: 'error', message: 'rule_profile_activation_failed' })
      expect(await versions()).toEqual(before)
      expect(await logs()).toEqual([])
      expect(await activeFields()).toEqual([{ n: 1 }])
    } finally { await io.db.exec('drop function public.test_fault() cascade') }
    expect(await activate()).toEqual({ status: 'ok', message: 'activated' })
  }, 30_000)

  it('kräver plattformsadministratör även i databasen och är stängd för klientroller', async () => {
    io.actor = OTHER
    expect(await activate()).toEqual({ status: 'error', message: 'rule_profile_activation_forbidden' })
    expect(await versions()).toEqual(before)
    expect(await rows(`select has_function_privilege(r, 'gridex_activate_ediel_rule_profile_version_v1(text,text,jsonb,uuid)', 'execute') ok
      from unnest(array['anon','authenticated','service_role']) r`)).toEqual([{ ok: false }, { ok: false }, { ok: true }])
  }, 30_000)

  it('stoppar en version med konflikter eller som inte gäller i dag', async () => {
    await io.db.exec(`update ediel_rule_profile_versions set rules = rules || '{"conflicts":["UNB"]}' where version='v2'`)
    expect(await activate()).toEqual({ status: 'error', message: 'rule_profile_version_conflicts' })
    await io.db.exec(`update ediel_rule_profile_versions set rules = rules || '{"conflicts":[],"validFrom":"2099-01-01"}' where version='v2'`)
    expect(await activate()).toEqual({ status: 'error', message: 'rule_profile_version_not_current' })
    expect(await versions()).toEqual(before)
  }, 30_000)

  it('en ny import med den aktiva versionens namn kan inte skriva över den', async () => {
    const matrix = 'profile_key\tmessage_family\tmessage_code\tsegment\tqualifier\trequirement\tnote\nprodat_z03lk\tPRODAT\tZ03\tRFF\tZ09\trequired\tx'
    expect(await run(importEdielFieldMatrixAction, { matrixText: matrix, version: 'v1' })).toEqual({ status: 'error', message: 'rule_profile_import_version_active' })
    await expect(io.db.exec(`update ediel_rule_profile_versions set status='review' where profile_key='prodat_z03lk' and version='v1'`)).rejects.toThrow('rule_profile_active_version_missing')
    await expect(io.db.exec(`update ediel_rule_profile_versions set rules='{}' where profile_key='prodat_z03lk' and version='v1'`)).rejects.toThrow('rule_profile_active_version_immutable')
    expect(await versions()).toEqual(before)
    // Ett nytt versionsnamn hamnar i review som tidigare.
    await run(importEdielFieldMatrixAction, { matrixText: matrix, version: 'v3', sourceVersion: 'P27', validFrom: '2026-04-01' })
    expect(await versions()).toEqual([before[0], before[1], { profile_key: 'prodat_z03lk', version: 'v3', status: 'review' }, before[2]])
    expect(await activate({ version: 'v3' })).toEqual({ status: 'ok', message: 'activated' })
  }, 30_000)
})
