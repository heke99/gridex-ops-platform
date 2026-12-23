// r4456: NY.42, NY.44, R5.15
// Every PRODAT code and subtype we can receive must get its rule profile when it
// arrives by mail. Real public creator, parser and selectors; real catalogue rows,
// resolver and birth trigger in PGlite. A new subtype without a selector, or a
// profile the code does not know, makes this fail.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { createInboundEdielMessage } from '@/lib/inbound-mail/inboundStatusUpdater'
import { actor, company, inboundReceptionBoundary, mailId, newId, parseId } from './fixtures/inbound-reception-db'
import { inboundProdatKinds, inboundProdatWire, registerCodes, type InboundProdatKind } from './fixtures/prodat-inbound-intake-wires'
import { functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))

type Row = Record<string, unknown>
const RESOLVER = 'resolve_canonical_ediel_rule_pack_with_witness_v1'
let db: PGlite

function between(source: string, start: string, end: string) {
  const from = source.indexOf(start), to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error(`catalogue_seed_missing:${start}`)
  return source.slice(from, to)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`SET check_function_bodies=off; CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_ediel_header_negative_birth; CREATE SCHEMA gridex_ediel_source_rules;
    -- PGlite has no pgcrypto; same bytes as its sha256 digest.
    CREATE FUNCTION public.digest(bytea,text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT pg_catalog.sha256($1) $$;`)
  for (const table of ['public.ediel_rule_packs', 'public.ediel_message_profiles', 'public.ediel_runtime_capabilities',
    'public.ediel_rule_pack_sources', 'public.ediel_messages', 'gridex_ediel_header_negative_birth.receipts']) {
    await db.exec(tableDdl(table).replaceAll('extensions.', 'public.'))
    if (table === 'public.ediel_rule_pack_sources') for (const index of tableIndexes(table)) await db.exec(index)
  }
  for (const name of ['gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1', 'gridex_ediel_header_negative_birth.is_bound_v1', 'gridex_ediel_header_negative_birth.evidence_v1',
    'gridex_ediel_source_rules.pack_superseded_by_swedish_utilts25a5_v1', 'public.resolve_canonical_ediel_rule_pack',
    `public.${RESOLVER}`, 'public.gridex_bind_inbound_ediel_rule_pack_evidence']) await db.exec(functionDdl(name))
  const base = readMigration('20260713100000_ediel_completion_and_platform_contract.sql')
  await db.exec(between(base, 'insert into public.ediel_rule_packs(', 'with packs as ('))
  await db.exec(between(base, 'with prodat_pack as (', 'create or replace function public.resolve_canonical_ediel_rule_pack('))
  await db.exec(between(base, "with prodat_pack as (\n  select id from public.ediel_rule_packs where family='PRODAT' and guide_version='26.A' and guide_revision='3' limit 1\n), profiles(code,subtype,direction) as (", 'with utilts_packs as ('))
  await db.exec(`BEGIN;${between(readMigration('20260822010000_prodat_26a_semantic_hardening.sql'),
    'create temporary table _prodat_26a_profile_contract', '-- 2. Versioned business semantics')}COMMIT;`)
  await db.exec(between(readMigration('20261002233600_ediel_bilateral_prodat_carrier_profiles.sql'), 'DO $pre$', 'DO $scope$'))
  await db.exec(`CREATE TRIGGER trg_gridex_bind_inbound_ediel_rule_pack_evidence BEFORE INSERT ON public.ediel_messages
    FOR EACH ROW EXECUTE FUNCTION public.gridex_bind_inbound_ediel_rule_pack_evidence();`)
}, 120_000)
afterAll(() => db?.close())
beforeEach(() => vi.clearAllMocks())

/** Runs the public creator. The original is stored, or refused, by the real trigger. */
async function receive(raw: string) {
  await db.exec('DELETE FROM public.ediel_messages')
  const parsed = parseInboundEmailContent({ attachmentText: raw })
  if (!parsed) throw new Error('actual_parser_required')
  const boundary = inboundReceptionBoundary(parsed)
  boundary.state.existing = false
  let refusal: string | null = null
  io.from.mockImplementation((table: string) => {
    const query = boundary.from(table)
    if (table !== 'ediel_messages') return query
    const insert = query.insert, single = query.maybeSingle
    let payload: Row | null = null
    query.insert = value => { payload = value; return insert(value) }
    query.maybeSingle = async () => {
      if (!payload) return single()
      const row = { id: newId, ...payload } as Row, columns = Object.keys(row).filter(key => row[key] !== undefined)
      try {
        await db.query(`INSERT INTO public.ediel_messages(${columns.join(',')})
          SELECT ${columns.join(',')} FROM jsonb_populate_record(NULL::public.ediel_messages,$1::jsonb)`, [JSON.stringify(row)])
        return { data: { id: newId }, error: null }
      } catch (cause) {
        const error = cause as { code: string; message: string }
        refusal = `${error.code}:${error.message}`
        return { data: null as never, error: { code: error.code, message: error.message } }
      }
    }
    return query
  })
  io.rpc.mockImplementation(async (name: string, args: Row) => {
    if (name !== RESOLVER) return boundary.rpc(name, args)
    try {
      const result = await db.query<{ row: Row }>(`SELECT row FROM public.${RESOLVER}($1,$2,$3,$4,$5,$6::date) row`,
        [args.p_market, args.p_family, args.p_message_code, args.p_transaction_subtype, args.p_direction, args.p_business_date])
      return { data: result.rows.map(item => item.row), error: null }
    } catch (cause) { return { data: null, error: { message: (cause as Error).message } } }
  })
  const id = await createInboundEdielMessage({ companyId: company, actorUserId: actor, environment: 'test',
    inboundEmailMessageId: mailId, parseResultId: parseId, parsed })
  const stored = await db.query<{ company_id: string; raw_payload: string; rule_profile_key: string }>(
    'SELECT company_id,raw_payload,rule_profile_key FROM public.ediel_messages')
  return { id, refusal, stored: stored.rows, resolved: io.rpc.mock.calls.filter(([name]) => name === RESOLVER).map(([, args]) => args as Row) }
}
const kind = (code: string, subtype: string) => inboundProdatKinds.find(item => item.code === code && item.subtype === subtype)!
const name = (item: InboundProdatKind) => `${item.code}${item.subtype} (${item.reason})`
const profileKey = (item: InboundProdatKind) => `PRODAT:${item.code}:${item.subtype}:26.A:r3`

describe('inbound PRODAT profile coverage', () => {
  it('has exactly the profiles the code catalogue lets us receive', async () => {
    const rows = await db.query<{ key: string }>(`SELECT mp.profile_key||' '||(mp.profile->>'reasonForTransaction') AS key
      FROM public.ediel_message_profiles mp JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id
      WHERE rp.family='PRODAT' AND mp.is_enabled AND mp.direction IN('inbound','both') `)
    expect(rows.rows.map(row => row.key).sort()).toEqual(inboundProdatKinds.map(item => `${profileKey(item)} ${item.reason}`).sort())
    expect(rows.rows).toHaveLength(22)
  })
  it.each(inboundProdatKinds.map(item => [name(item), item] as const))('stores %s with its own profile', async (_name, item) => {
    for (const raw of [inboundProdatWire(item), inboundProdatWire(item, [item.reason, item.reason]),
      ...(registerCodes.includes(item.code) ? [inboundProdatWire(item, [item.reason], { registers: true })] : [])]) {
      const result = await receive(raw)
      expect(result.refusal).toBeNull()
      expect(result.id).toBe(newId)
      expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
    }
  })
  // PRODAT-MOTT-258-EXTRA: a register index (C829) on an only register is not used in Z15 and is ignored on receipt.
  it.each([kind('Z15', 'C'), kind('Z15', 'V'), kind('Z15', 'VH')].map(item => [name(item), item] as const))('stores %s with an unused register index on its only register', async (_name, item) => {
    for (const raw of [inboundProdatWire(item), inboundProdatWire(item, [item.reason, item.reason])]) {
      const indexed = raw.replaceAll(/(LIN\+\d\+\+\d+:::9)'/g, "$1+1:1'")
      expect(indexed).not.toBe(raw)
      const result = await receive(indexed)
      expect(result.refusal).toBeNull()
      expect(result.stored).toEqual([{ company_id: company, raw_payload: indexed, rule_profile_key: profileKey(item) }])
    }
  })
  it.each([
    ['Z15V with two registers on one installation', inboundProdatWire(kind('Z15', 'V'), ['S17'], { registers: true })],
    ['Z15C with two registers on one installation', inboundProdatWire(kind('Z15', 'C'), ['Z24'], { registers: true })],
    ['Z15V with a register index but no installation', inboundProdatWire(kind('Z15', 'V')).replace("LIN+1++735999000000000001:::9'", "LIN+1+++1:1'")],
    ['Z15V and Z15VH objects together', inboundProdatWire(kind('Z15', 'V'), ['S17', 'S18'])],
    ['Z15V and Z15C objects together', inboundProdatWire(kind('Z15', 'V'), ['S17', 'Z24'])],
    ['Z15V with the supplier application reference', inboundProdatWire(kind('Z15', 'V'), ['S17'], { application: '23-DDQ-PRODAT' })],
    ['Z15VH with the supplier application reference', inboundProdatWire(kind('Z15', 'VH'), ['S18'], { application: '23-DDQ-PRODAT' })],
    ['Z15 with the refusal reason of Z14', inboundProdatWire(kind('Z15', 'V'), ['Z96'])],
    ['Z15V without its own reference', inboundProdatWire(kind('Z15', 'V'), ['S17'], { references: [] })],
    ['Z15V with two references', inboundProdatWire(kind('Z15', 'V'), ['S17'], { references: ['OWN-1', 'OTHER'] })],
    ['Z15V with the reason in the header', inboundProdatWire(kind('Z15', 'V')).replace("LIN+1++735999000000000001:::9'CCI++Z13'CAV+S17'", "CCI++Z13'CAV+S17'LIN+1++735999000000000001:::9'")],
  ])('gives %s no profile', async (_name, raw) => {
    const result = await receive(raw)
    expect(result.resolved).toEqual([])
    expect(result.id).toBeNull()
    expect(result.stored).toEqual([])
    expect(result.refusal).toBe('23514:canonical_inbound_rule_profile_resolution_failed:PRODAT:Z15:2026-09-21:3')
  })
  it('stops a Z15V in another message version than the profile it would get', async () => {
    await expect(receive(inboundProdatWire(kind('Z15', 'V'), ['S17'], { association: 'E2SE5A' }))).rejects.toThrow('permission_reporting_birth_association_mismatch')
    expect((await db.query('SELECT id FROM public.ediel_messages')).rows).toEqual([])
  })
})
