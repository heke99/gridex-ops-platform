// r4456: TR.07, TR.11, TR.15, NY.55
// Historiska 20270102203000. De aktuella verifierade nätägarvägarna prövas även i r4456-utilts-route-release-sql.test.ts.
// egen materialisering körs i PGlite. Ruttläget (vyn) är en tabell som provet fyller.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { certificateMessageScopeBlocker, certificateSubaddressScopeBlocker } from '@/lib/ediel/certificateScope'
import { beforeNetworkTransport } from './helpers/utiltsRouteTransportMigration'

type Row = Record<string, unknown>
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20270102203000_ediel_utilts_routes_encrypted_in_production.sql', 'utf8')
const releasing = readFileSync('supabase/migrations/20270102212000_ediel_release_quarantined_utilts_routes.sql', 'utf8')
const editions = readFileSync('supabase/migrations/20270120500000_prodat_ack_editions.sql', 'utf8')
const later = releasing.slice(releasing.indexOf("target constant regprocedure:='public.gridex_materialize_company_operational_routes("), releasing.indexOf('CREATE OR REPLACE FUNCTION public.ediel_release_utilts_route_v1('))
const correction = migration.slice(migration.indexOf('UPDATE public.ediel_route_profiles p'))
const uid = (n: number) => `53000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), owner = uid(3), party = uid(4), settings = uid(5)
const db = new PGlite()
const q = async <T = Row>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const table = (name: string) => new RegExp(`CREATE TABLE public\\.${name} \\([\\s\\S]*?\\n\\);`).exec(schema)![0]
  .replace(/,\n {4}CONSTRAINT [\s\S]*$/, '\n);')

beforeAll(async () => {
  const start = schema.indexOf('CREATE FUNCTION public.gridex_materialize_company_operational_routes(')
  const environmentType = /CREATE TYPE public\.ediel_environment_type AS ENUM \([\s\S]*?\);/.exec(schema)![0]
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; ${environmentType}`)
  for (const name of ['ediel_route_profiles', 'communication_routes', 'platform_actor_routes', 'ediel_actor_settings', 'company_market_party_routes',
    'audit_logs', 'outbound_requests', 'customer_info_requests', 'grid_owner_data_requests']) {
    const sql = table(name)
    for (const type of new Set([...sql.matchAll(/public\.([a-z_]+)(?=[\s,(]|::)/g)].map(match => match[1]))) {
      const declared = new RegExp(`CREATE TYPE public\\.${type} AS ENUM \\([\\s\\S]*?\\);`).exec(schema)?.[0]
      if (declared && !(await q('SELECT 1 FROM pg_type WHERE typname=$1', [type])).length) await db.exec(declared)
    }
    await db.exec(sql)
  }
  // The audit trigger that fills these columns belongs to another part of the schema.
  for (const column of ['actor_type', 'request_id', 'correlation_id', 'resource_type', 'resource_id']) await db.exec(`ALTER TABLE public.audit_logs ALTER COLUMN ${column} DROP NOT NULL`)
  // The view, as rows: one that waits to be created and, when it has been, one that says ready.
  await db.exec(`CREATE TABLE public.gridex_company_route_readiness_v(company_id uuid,operational_route_ready boolean,platform_route_ready boolean,blocker_code text,sender_settings_id uuid,
    platform_actor_route_id uuid,grid_owner_id uuid,grid_owner_name text,grid_owner_ediel_id text,environment text,message_family text,message_code text,production_send_lock_status text,
    send_ready boolean,communication_route_id uuid,ediel_route_profile_id uuid,company_market_party_route_id uuid)`)
  // The captured schema already holds the migrated function. Its own edits are undone first; the migration's
  // fingerprint of the earlier function then proves that exactly that function is migrated here.
  const quoted = (source: string, tag: 'old' | 'new') => [...source.matchAll(tag === 'old' ? /\$old\$([\s\S]*?)\$old\$/g : /\$new\$([\s\S]*?)\$new\$/g)].map(match => match[1])
  const [previousInsert, previousUpdate] = quoted(migration, 'old'), [currentInsert, currentUpdate] = quoted(migration, 'new')
  // 20270102212000 adds two passages and replaces a third in the same function.
  const [declaration, registryValues, enabled] = quoted(later, 'new')
  // 20270120500000 made two edits of its own: PRODAT routes get edition 27.A from 2027-04-01.
  const guides = editions.slice(editions.indexOf("('public.gridex_materialize_company_operational_routes("))
  const [previousGuide, previousCode] = quoted(guides, 'old'), [currentGuide, currentCode] = quoted(guides, 'new')
  await db.exec(beforeNetworkTransport(schema.slice(start, schema.indexOf('$;', start) + 3)).replace(currentGuide, () => previousGuide).replace(currentCode, () => previousCode).replace(declaration, () => '').replace(registryValues, () => '').replace(enabled, () => quoted(later, 'old')[2])
    .replace(currentInsert, () => previousInsert).replace(currentUpdate, () => previousUpdate))
  await db.exec(migration)
}, 120_000)
afterAll(() => db.close())
beforeEach(() => db.exec('BEGIN'))
afterEach(() => db.exec('ROLLBACK'))

let next = 100
async function profile(values: Row = {}) {
  const row: Row = { id: uid(next += 1), company_id: A, communication_route_id: uid(next + 500), environment: 'production', message_family: 'UTILTS', message_code: 'E66', encryption_mode: 'none',
    allow_unencrypted_production: true, transport_security_mode: null, is_enabled: true, is_active: true, sender_ediel_id: '11111', receiver_ediel_id: '22222', ...values }
  await q(`INSERT INTO public.ediel_route_profiles(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
  return String(row.id)
}
const security = async (id: string) => (await q('SELECT encryption_mode,allow_unencrypted_production,transport_security_mode FROM public.ediel_route_profiles WHERE id=$1', [id]))[0]

describe('the database creates the route', () => {
  async function materialize(family: string, environment: string, code: string | null) {
    const route = uid(10)
    await q(`INSERT INTO public.platform_actor_routes(id,actor_id,environment,status,is_verified,communication_address,party_id,message_family) VALUES($1,$2,$3,'active',true,'mottagare@example.invalid','22222',$4) ON CONFLICT DO NOTHING`, [route, party, environment, family])
    await q(`INSERT INTO public.ediel_actor_settings(id,company_id,environment,is_active,ediel_id,actor_name,actor_ediel_id) VALUES($1,$2,$3,true,'11111','Syntetiskt bolag','11111')`, [settings, A, environment])
    await q(`INSERT INTO public.gridex_company_route_readiness_v VALUES($1,false,true,'platform_route_exists_but_not_materialized',$2,$3,$4,'Syntetiskt nät','22222',$5,$6,$7,'locked',false,NULL,NULL,NULL)`, [A, settings, route, owner, environment, family, code])
    const run = async () => { await q(`SELECT * FROM public.gridex_materialize_company_operational_routes($1,$2,$3,$4,$5,NULL,false)`, [A, environment, family, owner, route]) }
    await run()
    return { run, rows: () => q('SELECT id,encryption_mode,allow_unencrypted_production,transport_security_mode FROM public.ediel_route_profiles') }
  }
  it.each([
    ['UTILTS', 'production', 'E66', 'smime'], ['UTILTS', 'production', null, 'smime'], ['PRODAT', 'production', 'Z01', 'smime'],
    ['UTILTS', 'test', 'E66', 'none'], ['UTILTS', 'production', 'ERR', 'none'], ['CONTRL', 'production', null, 'none'], ['APERAK', 'production', null, 'none'],
  ])('%s %s %s gives %s', async (family, environment, code, mode) => {
    const rows = await (await materialize(family, environment, code)).rows()
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ encryption_mode: mode, allow_unencrypted_production: false })
  })
  it('a route that already exists is encrypted when it is created again', async () => {
    const { run, rows } = await materialize('UTILTS', 'production', 'E66')
    await q("UPDATE public.ediel_route_profiles SET encryption_mode='none',allow_unencrypted_production=true,transport_security_mode='unencrypted'")
    await run()
    const after = await rows()
    expect(after).toHaveLength(1); expect(after[0]).toMatchObject({ encryption_mode: 'smime', allow_unencrypted_production: false, transport_security_mode: 'required_encrypted' })
  })
})

describe('the routes that already exist', () => {
  it.each<[string, Row, Row]>([
    ['without a mode', {}, { transport_security_mode: null }],
    ['explicitly unencrypted', { transport_security_mode: 'unencrypted' }, { transport_security_mode: 'required_encrypted' }],
    ['waiting for a check', { transport_security_mode: 'needs_verification' }, { transport_security_mode: 'needs_verification' }],
    ['encrypted but with leave for plaintext', { encryption_mode: 'smime' }, { transport_security_mode: null }],
  ])('an active production UTILTS route %s is encrypted', async (_name, values, expected) => {
    const id = await profile(values); await db.exec(correction)
    expect(await security(id)).toEqual({ encryption_mode: 'smime', allow_unencrypted_production: false, ...expected })
  })
  it.each<[string, Row]>([
    ['the test environment', { environment: 'test' }], ['a switched-off route', { is_enabled: false }], ['an inactive route', { is_active: false }], ['a receipt route', { message_family: 'CONTRL', message_code: null }],
    ['a UTILTS-ERR route', { message_code: 'ERR' }], ['a UTILTS-ERR route by business code', { message_code: null, business_code: 'ERR' }], ['a route without a family', { message_family: null }],
  ])('%s is left alone', async (_name, values) => {
    const id = await profile(values), before = await security(id); await db.exec(correction)
    expect(await security(id)).toEqual(before)
  })
  it('a route shared with a receipt is left alone, also when it is only the scope that says so', async () => {
    const shared = uid(900), scoped = uid(901), unnamed = uid(902)
    const ids = [await profile({ communication_route_id: shared }), await profile({ communication_route_id: unnamed }), await profile({ communication_route_id: scoped })]
    await profile({ communication_route_id: shared, message_family: 'APERAK', message_code: null }); await profile({ communication_route_id: unnamed, message_family: null, message_code: null })
    await q("INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,route_type,target_system) VALUES($1,$2,'kvittens','ediel_ack','ediel_partner','ediel')", [scoped, A])
    await db.exec(correction)
    for (const id of ids) expect(await security(id)).toMatchObject({ encryption_mode: 'none' })
  })
  it('every company gets its own routes corrected and nothing else on them changes', async () => {
    const ids = [await profile(), await profile({ company_id: B })]
    const rest = () => q("SELECT to_jsonb(p)-ARRAY['encryption_mode','allow_unencrypted_production','updated_at'] r FROM public.ediel_route_profiles p ORDER BY id")
    const before = await rest(); await db.exec(correction)
    expect(await rest()).toEqual(before)
    for (const id of ids) expect(await security(id)).toMatchObject({ encryption_mode: 'smime' })
  })
  it('refuses another version of the function', async () => {
    await expect(db.exec(migration)).rejects.toThrow('ediel_materialize_routes_prerequisite_changed')
  })
})

describe('TR.11 the certificate registered as PRODAT also serves UTILTS', () => {
  const scope = (certificate: Row, message: Row) => certificateMessageScopeBlocker(certificate as never, message as never)
  it.each<[string, Row, string, boolean]>([
    ['PRODAT family to UTILTS', { message_family: 'PRODAT' }, 'UTILTS', true], ['PRODAT type without a family to UTILTS', { message_type: 'PRODAT' }, 'UTILTS', true],
    ['UTILTS family to PRODAT', { message_family: 'UTILTS' }, 'PRODAT', false], ['PRODAT limited to one code to UTILTS', { message_family: 'PRODAT', message_type: 'Z01' }, 'UTILTS', false],
    ['PRODAT family to APERAK', { message_family: 'PRODAT' }, 'APERAK', false],
  ])('%s', (_name, certificate, family, allowed) => {
    expect(scope(certificate, { message_family: family, message_code: 'E66' }) === null).toBe(allowed)
  })
  it('ignores the subaddress PRODAT only for UTILTS', () => {
    const blocker = (certificate: Row, message: Row, own = 'PRODAT', route: string | null = null) => certificateSubaddressScopeBlocker(own, route, certificate, message)
    const mismatch = 'receiver_certificate_subaddress_mismatch', prodat = { message_family: 'PRODAT' }, utilts = { message_family: 'UTILTS', message_code: 'E66' }
    expect(blocker(prodat, utilts)).toBeNull(); expect(blocker({ message_type: 'PRODAT' }, utilts)).toBeNull()
    expect([blocker({}, utilts), blocker({ message_family: 'UTILTS' }, utilts), blocker(prodat, { message_family: 'PRODAT' }, 'PRODAT', 'OTHER'), blocker(prodat, utilts, 'OTHER')]).toEqual([mismatch, mismatch, mismatch, mismatch])
  })
  it('E73 is a UTILTS message like the others and uses the same certificate', () => {
    const e73 = { message_family: 'UTILTS', message_code: 'E73' }, prodat = { message_family: 'PRODAT', message_type: 'PRODAT' }, mismatch = 'receiver_certificate_subaddress_mismatch'
    expect(scope(prodat, e73)).toBeNull(); expect(certificateSubaddressScopeBlocker('PRODAT', null, prodat, e73)).toBeNull()
    // Limited to another code or another subaddress it still does not.
    expect(scope({ message_family: 'PRODAT', message_type: 'Z01' }, e73)).toBe('receiver_certificate_message_family_mismatch')
    expect(scope({ message_family: 'UTILTS', message_type: 'E66' }, e73)).toBe('receiver_certificate_message_code_mismatch')
    expect([certificateSubaddressScopeBlocker('OTHER', null, prodat, e73), certificateSubaddressScopeBlocker('PRODAT', null, { message_family: 'UTILTS' }, e73), certificateSubaddressScopeBlocker('PRODAT', null, {}, e73)]).toEqual([mismatch, mismatch, mismatch])
  })
})
