// r443: prod-objekt
// Grupp om 32 (objekt utanför 2034 som koden anropar men main saknar), ACK-regelskrivaren i
// systemtesterna och data_key-standardvärdet efter PR #1606. Hela GEN-exporten laddas i PGlite,
// framåtmigreringarna körs och den verkliga koden anropas genom supabase-js mot riktig SQL.
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteRestFetch, type RestLogEntry } from './helpers/r443PgliteRest'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return holder.client },
  SUPABASE_SERVICE_URL: 'http://pglite.local',
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => holder.client }))

const registry = await import('@/lib/ediel/core/versionRegistry')
const { safeUpsert } = await import('@/app/admin/ediel/system-tests/actions.part-1')
const { buildRulebookAckRuleRow, RULEBOOK_ACK_RULE_CONFLICT_TARGET } = await import('@/lib/ediel/rulebook/ackRuleRow')
const { activeRulebookRules } = await import('@/lib/ediel/rulebook/rulebook')
const { getUserPermissions, isDenyOverrideInForce } = await import('@/lib/rbac/getUserPermissions')

const read = (name: string) => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const EDIEL = read('20261222500000_prodobj_ediel_aperak_ack_tgt_contract.sql')
const RESOLVERS = read('20261222500200_prodobj_ediel_rule_resolvers.sql')
const RESOLVERS_GLOBAL = read('20261222500300_prodobj_ediel_rule_resolvers_global_only.sql')
const MR = 'public.ediel_resolve_message_rule(text,text,text,text,date)'
const IN = 'public.ediel_resolve_inbound_message_rules(text,text,text,date)'
// Schemafångsten före migreringarna, så att varje steg prövas. Dagens schema.sql innehåller slutläget.
const PRE_MIGRATION_CAPTURE = 'f35faac22d84ae4fad09744bc047f95af2d21fed'
const COMPANY_A = '0a000000-0000-4000-8000-00000000000a'
const USER = '4a000000-0000-4000-8000-00000000000a'

let db: PGlite
const log: RestLogEntry[] = []
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const md5Src = async (sig: string) => (await q<{ h: string; cfg: string }>(
  `select md5(prosrc) as h, array_to_string(proconfig, ',') as cfg from pg_proc where oid = to_regprocedure($1)`, [sig]))[0]
const acl = async (sig: string) => (await q<{ anon: boolean; auth: boolean; svc: boolean }>(
  `select has_function_privilege('anon', to_regprocedure($1), 'EXECUTE') as anon,
          has_function_privilege('authenticated', to_regprocedure($1), 'EXECUTE') as auth,
          has_function_privilege('service_role', to_regprocedure($1), 'EXECUTE') as svc`, [sig]))[0]

async function rule(row: Record<string, unknown>) {
  await db.query(`insert into public.ediel_message_rules (company_id, message_family, message_code, message_standard, version_code, direction, valid_from, valid_to, notes)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
  [row.company_id ?? null, row.family, row.code, row.standard, row.version, row.direction, row.valid_from ?? null, row.valid_to ?? null, row.notes ?? null])
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase(PRE_MIGRATION_CAPTURE)
  await db.exec(EDIEL)
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace on conflict do nothing`)
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.companies(id, name, status) values ($1, 'Synthetic A', 'active')`, [COMPANY_A])
  await db.exec('set session_replication_role = origin')
  holder.client = createClient('http://pglite.local', 'service-role-test', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: pgliteRestFetch(() => db, log) },
  })
}, 600_000)

afterAll(async () => { await db?.close() })

describe('r443 grupp om 32: Ediels regelupplösare', () => {
  it('utan migreringen saknar main RPC:erna och versionRegistry kastar', async () => {
    await expect(registry.getActiveEdielMessageRuleFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', direction: 'outbound', date: '2026-01-01' }))
      .rejects.toMatchObject({ code: 'PGRST202' })
    await expect(registry.resolveInboundAcceptedMessageRulesFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', date: '2026-01-01' }))
      .rejects.toMatchObject({ code: 'PGRST202' })
  })

  it('20261222500200 skapar exakt prodkropp, EXECUTE bara service_role, och är idempotent', async () => {
    await db.exec(RESOLVERS)
    expect(await md5Src(MR)).toEqual({ h: 'f2f378911c0f7ad9424f8f5ca84014f4', cfg: 'search_path=public, auth, extensions' })
    expect(await md5Src(IN)).toEqual({ h: '5e09f25180dd28032afe334633e28b01', cfg: 'search_path=public, auth, extensions' })
    expect(await acl(MR)).toEqual({ anon: false, auth: false, svc: true })
    expect(await acl(IN)).toEqual({ anon: false, auth: false, svc: true })
    await db.exec(RESOLVERS)
    expect((await md5Src(MR)).h).toBe('f2f378911c0f7ad9424f8f5ca84014f4')
  })

  it('prodkroppen låter en bolagsegen regel styra versionsvalet för alla bolag (fyndet)', async () => {
    await rule({ family: 'NBS_XML', code: 'NBS', standard: 'xml', version: 'G1', direction: 'outbound', valid_from: '2025-01-01', notes: 'global' })
    await rule({ family: 'NBS_XML', code: 'NBS', standard: 'xml', version: 'G1', direction: 'inbound', valid_from: '2025-01-01' })
    await rule({ company_id: COMPANY_A, family: 'NBS_XML', code: 'NBS', standard: 'xml', version: 'A9', direction: 'outbound', valid_from: '2025-06-01', notes: 'bolag A' })
    await rule({ company_id: COMPANY_A, family: 'NBS_XML', code: 'NBS', standard: 'xml', version: 'A9', direction: 'inbound', valid_from: '2025-06-01' })
    const picked = await registry.getActiveEdielMessageRuleFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', direction: 'outbound', date: '2026-01-01' })
    expect(picked?.version_code).toBe('A9')
  })

  it('20261222500300 begränsar till globala regler och behåller ACL; anropsvägen väljer den globala regeln', async () => {
    await db.exec(RESOLVERS_GLOBAL)
    expect((await md5Src(MR)).cfg).toBe('search_path=public, pg_temp')
    expect(await acl(MR)).toEqual({ anon: false, auth: false, svc: true })
    expect(await acl(IN)).toEqual({ anon: false, auth: false, svc: true })

    const outbound = await registry.getActiveEdielMessageRuleFromRegistry({ family: 'nbs_xml', code: 'nbs', standard: 'xml', direction: 'outbound', date: '2026-01-01' })
    expect(outbound).toMatchObject({ version_code: 'G1', notes: 'global', direction: 'outbound' })
    const inbound = await registry.resolveInboundAcceptedMessageRulesFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', date: '2026-01-01' })
    expect(inbound.map((row) => row.version_code)).toEqual(['G1'])
    const runtime = await registry.resolveOutboundMessageVersionRuntimeFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', date: '2026-01-01' })
    expect(runtime.selectedVersion).toBe('G1')
    // Före giltighet finns inget att välja.
    expect(await registry.getActiveEdielMessageRuleFromRegistry({ family: 'NBS_XML', code: 'NBS', standard: 'xml', direction: 'outbound', date: '2024-01-01' })).toBeNull()
  })

  it('båda filerna är no-op efter härdningen och stoppar vid annan kropp', async () => {
    const hardened = await md5Src(MR)
    await db.exec(RESOLVERS)
    await db.exec(RESOLVERS_GLOBAL)
    expect(await md5Src(MR)).toEqual(hardened)
    await db.exec('begin')
    try {
      await db.exec(`create or replace function public.ediel_resolve_inbound_message_rules(p_message_family text, p_message_code text, p_message_standard text default 'edifact', p_reference_date date default current_date)
        returns table(id uuid, version_code text, valid_from date, valid_to date, requires_contrl boolean, requires_aperak boolean, supports_negative_response boolean)
        language sql stable security definer set search_path to 'public', 'auth', 'extensions' as $$ select null::uuid, null::text, null::date, null::date, true, true, true $$`)
      await expect(db.exec(RESOLVERS)).rejects.toThrow(/r443_prodobj_resolver_unexpected_definition/)
    } finally { await db.exec('rollback') }
  })
})

describe('r443: ACK-regelskrivaren i systemtesterna', () => {
  it('main avvisar den gamla raden (saknar NOT NULL-kolumner)', async () => {
    await expect(safeUpsert('ediel_ack_rules', {
      rule_key: 'PRODAT:Z01:ACK', message_family: 'PRODAT', message_code: 'Z01', requires_contrl: true, requires_aperak: false,
      requires_utilts_err: false, negative_aperak_on_error: true, is_active: true,
    }, 'rule_key')).rejects.toMatchObject({ code: '23502' })
  })

  it('synkar hela regelboken två gånger utan dubbletter och uppdaterar en befintlig prodrad på plats', async () => {
    const now = '2026-12-21T10:00:00.000Z'
    // En rad som i prod: nyckel FAMILY:CODE, samma (message_family, message_code, status).
    await db.query(`insert into public.ediel_ack_rules (rule_key, message_family, message_code, inbound_family, syntax_response, application_response, deadline_minutes, requires_contrl, requires_aperak)
      values ('PRODAT:Z01', 'PRODAT', 'Z01', 'PRODAT', 'CONTRL', 'none', 30, true, false) `)
    const [{ id: existingId }] = await q<{ id: string }>(`select id from public.ediel_ack_rules where rule_key = 'PRODAT:Z01'`)
    for (let round = 0; round < 2; round += 1) {
      for (const item of activeRulebookRules()) {
        await safeUpsert('ediel_ack_rules', buildRulebookAckRuleRow(item, { userId: USER, now }), RULEBOOK_ACK_RULE_CONFLICT_TARGET)
      }
    }
    const pairs = new Set(activeRulebookRules().map((item) => `${item.family}:${item.code}`))
    const rows = await q<{ rule_key: string; n: number }>(`select rule_key, count(*)::int as n from public.ediel_ack_rules group by rule_key order by rule_key`)
    expect(rows.map((row) => row.rule_key).sort()).toEqual([...pairs].sort())
    expect(rows.every((row) => row.n === 1)).toBe(true)
    const z01 = (await q(`select id, syntax_response, application_response, deadline_minutes, updated_by::text from public.ediel_ack_rules where rule_key = 'PRODAT:Z01'`))[0]
    expect(z01).toMatchObject({ id: existingId, syntax_response: 'CONTRL', deadline_minutes: 30, updated_by: USER })
    const contrl = (await q(`select syntax_response, application_response, inbound_family from public.ediel_ack_rules where rule_key = 'CONTRL:CONTRL'`))[0]
    expect(contrl).toEqual({ syntax_response: 'none', application_response: 'none', inbound_family: 'CONTRL' })
  })

  it('mappar ACK-flaggor till svarskolumnerna', () => {
    const base = activeRulebookRules()[0]
    const row = (flags: Partial<typeof base>) => buildRulebookAckRuleRow({ ...base, ...flags }, { userId: null, now: 'x' })
    expect(row({ requiresContrl: true, requiresAperak: true, requiresUtiltsErr: true })).toMatchObject({ syntax_response: 'CONTRL', application_response: 'APERAK_OR_UTILTS_ERR' })
    expect(row({ requiresContrl: false, requiresAperak: false, requiresUtiltsErr: true })).toMatchObject({ syntax_response: 'none', application_response: 'UTILTS_ERR' })
    expect(row({ requiresAperak: true, requiresUtiltsErr: false })).toMatchObject({ application_response: 'APERAK' })
  })
})

describe('r443: data_key-standardvärdet efter PR #1606', () => {
  it('main får portal_payload; prodformen (NOT NULL + standardvärde) lämnas orörd', async () => {
    const state = async () => (await q<{ nn: boolean; d: string | null }>(`select a.attnotnull as nn, pg_get_expr(d.adbin, d.adrelid) as d from pg_attribute a
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.ediel_tgt_test_data'::regclass and a.attname = 'data_key'`))[0]
    expect(await state()).toEqual({ nn: true, d: "'portal_payload'::text" })
    await db.exec(EDIEL)
    expect(await state()).toEqual({ nn: true, d: "'portal_payload'::text" })
  })
})

describe('r443 grupp om 32: behörighetsundantag utan gridex_get_user_permission_overrides', () => {
  it('getUserPermissions anropar inte den saknade RPC:n och låter deny vinna över reservrollerna', async () => {
    await db.exec('set session_replication_role = replica')
    await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, 'user@example.invalid', now())`, [USER])
    await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active')`, [USER])
    await db.query(`insert into public.company_memberships(company_id, user_id, role, status) values ($1, $2, 'owner', 'active')`, [COMPANY_A, USER])
    await db.exec('set session_replication_role = origin')
    const before = await getUserPermissions(USER)
    expect(before.length).toBeGreaterThan(0)
    const denied = before[0]
    const other = before[1]
    await db.query(`insert into public.user_permission_overrides(company_id, user_id, permission_key, effect, valid_to) values ($1, $2, $3, 'deny', now() + interval '1 day')`, [COMPANY_A, USER, denied])
    await db.query(`insert into public.user_permission_overrides(company_id, user_id, permission_key, effect, valid_to) values ($1, $2, $3, 'deny', now() - interval '1 day')`, [COMPANY_A, USER, other])
    await db.query(`insert into public.user_permission_overrides(company_id, user_id, permission_key, effect) values ($1, $2, 'r443.company_allow', 'allow')`, [COMPANY_A, USER])
    log.length = 0
    const after = await getUserPermissions(USER)
    expect(after).not.toContain(denied)
    expect(after).toContain(other)
    expect(after).not.toContain('r443.company_allow')
    expect(log.some((entry) => entry.table.includes('gridex_get_user_permission_overrides'))).toBe(false)
    expect(log.filter((entry) => entry.error)).toEqual([])
  })

  it('giltighet är halvöppen [valid_from, valid_to)', () => {
    const now = new Date('2026-12-21T12:00:00Z')
    expect(isDenyOverrideInForce({ effect: 'deny', valid_to: '2026-12-21T12:00:00Z' }, now)).toBe(false)
    expect(isDenyOverrideInForce({ effect: 'deny', valid_from: '2026-12-21T12:00:00Z' }, now)).toBe(true)
    expect(isDenyOverrideInForce({ effect: 'deny', is_active: false }, now)).toBe(false)
    expect(isDenyOverrideInForce({ effect: 'allow' }, now)).toBe(false)
  })
})

describe('r443 grupp om 32: inga anrop till RPC:er som main saknar', () => {
  it('varje literal .rpc(...)-namn i lib/app/components/scripts finns som funktion i main eller i en r443-migrering', () => {
    const names = new Set(execSync(`grep -rhoP "\\.rpc\\(\\s*['\\"\\\`]\\K[a-z0-9_]+(?=['\\"\\\`])" lib app components scripts --include=*.ts --include=*.tsx || true`, { encoding: 'utf8' })
      .split('\n').filter(Boolean))
    const multi = execSync(`grep -rPzo "\\.rpc\\(\\s*\\n\\s*['\\"][a-z0-9_]+['\\"]" lib app components scripts --include=*.ts --include=*.tsx || true`, { encoding: 'utf8' })
    for (const match of multi.split('\0')) { const name = /['"]([a-z0-9_]+)['"]/.exec(match)?.[1]; if (name) names.add(name) }
    const sources = fs.readFileSync('supabase/schema.sql', 'utf8') + RESOLVERS
      + fs.readdirSync('supabase/migrations').filter((file) => file > '20261222').map((file) => fs.readFileSync(`supabase/migrations/${file}`, 'utf8')).join('\n')
    // Nyare migreringar skrivs med små bokstäver. Bara en skapad funktion räknas, inte en rad som tar bort den eller ändrar rättigheter.
    const missing = [...names].filter((name) => !new RegExp(`CREATE (OR REPLACE )?FUNCTION (public\\.)?"?${name}"?\\s*\\(`, 'i').test(sources))
    expect(missing).toEqual([])
  }, 60_000)
})
