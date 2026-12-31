// r4456: NY.42, NY.44, R5.15, R5.22, NY.21, F37, GR.15, T.02, FK-PF-Z02L-209, FK-PF-Z04C-209, FK-PF-Z05L-209, FK-PF-Z15C-209, FK-PF-Z02L-258, FK-PF-Z04C-258, FK-PF-Z05L-258
// Every PRODAT code and subtype we can receive must get its rule profile when it
// arrives by mail. Real public creator, parser and selectors; real catalogue rows,
// resolver and birth trigger in PGlite. A new subtype without a selector, or a
// profile the code does not know, makes this fail.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { createInboundEdielMessage } from '@/lib/inbound-mail/inboundStatusUpdater'
import { actor, company, inboundReceptionBoundary, mailId, newId, parseId } from './fixtures/inbound-reception-db'
import { inboundProdatKinds, inboundProdatWire, registerCodes, type InboundProdatKind } from './fixtures/prodat-inbound-intake-wires'
import { functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))

type Row = Record<string, unknown>
const RESOLVER = 'resolve_canonical_ediel_rule_pack_with_witness_v1'
const NEGATIVE_BIRTH = 'ediel_create_assigned_prodat_header_negative_v1', negativeId = '00000000-0000-4000-8000-0000000000f1'
/** What the protected birth returns; its real SQL runs in r4456-prodat-undertyp.test.ts. */
const negativeReceipt = (args: Row, fieldCode: '223' | '311') => ({ version: 1, disposition: 'assigned_header_negative', permanentNegative: true, authorizesBusinessEffect: false,
  companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: negativeId, sourcePayloadHash: args.p_expected_payload_hash,
  inboundEmailMessageId: args.p_inbound_email_message_id, parseResultId: args.p_parse_result_id, sourceReceivedAt: '2026-09-21T10:00:00Z', fieldCode })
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
async function receive(raw: string, fieldCode: '223' | '311' = '223') {
  await db.exec('DELETE FROM public.ediel_messages')
  const parsed = parseInboundEmailContent({ attachmentText: raw })
  if (!parsed) throw new Error('actual_parser_required')
  const boundary = inboundReceptionBoundary(parsed)
  io.rpc.mockClear()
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
    if (name === NEGATIVE_BIRTH) return { data: negativeReceipt(args, fieldCode), error: null }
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
  return { id, refusal, stored: stored.rows, negative: io.rpc.mock.calls.filter(([name]) => name === NEGATIVE_BIRTH).map(([, args]) => args as Row), resolved: io.rpc.mock.calls.filter(([name]) => name === RESOLVER).map(([, args]) => args as Row) }
}
const kind = (code: string, subtype: string) => inboundProdatKinds.find(item => item.code === code && item.subtype === subtype)!
/** Changes the wire and keeps the segment count in UNT right, so that only the tested fault remains. */
const recount = (raw: string) => raw.replace(/UNT\+\d+/, `UNT+${raw.slice(raw.indexOf('UNH+')).split("'").findIndex(segment => segment.startsWith('UNT+')) + 1}`)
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
  // R5.22, NY.21, F37: a wrong LIN number (314) rejects the whole message. The original must be stored to be answered.
  describe('a wrong LIN number (314)', () => {
    const stored = async (raw: string, item: InboundProdatKind) => {
      const result = await receive(raw)
      expect(result.refusal).toBeNull()
      expect(result.id).toBe(newId)
      expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
      return result
    }
    it.each(inboundProdatKinds.map(item => [name(item), item] as const))('stores %s with its own profile', async (_name, item) => {
      for (const lines of [['1', '3'], ['2', '1'], ['1', '1'], ['1', '']]) await stored(inboundProdatWire(item, [item.reason, item.reason], { lines }), item)
      for (const lines of [['2'], ['']]) await stored(inboundProdatWire(item, [item.reason], { lines }), item)
      if (registerCodes.includes(item.code)) for (const lines of [['1', '3'], ['2', '3'], ['1', '']]) {
        await stored(inboundProdatWire(item, [item.reason], { registers: true, lines }), item)
      }
    })
    const z05l = kind('Z05', 'L'), z14v = kind('Z14', 'V')
    it('looks the profile up once for a correct message and never through the rejected original', async () => {
      const rejected = await import('@/lib/inbound-mail/rejectedOriginalBirthProfile')
      const own = vi.spyOn(rejected, 'resolveRejectedOriginalBirthProfile')
      try {
        for (const item of inboundProdatKinds.filter(row => row.code !== 'Z10')) {
          expect((await stored(inboundProdatWire(item, [item.reason, item.reason]), item)).resolved).toHaveLength(1)
        }
        expect(own).not.toHaveBeenCalled()
      } finally { own.mockRestore() }
    })
    it.each([
      ['the application reference of permissions', inboundProdatWire(z05l, ['Z22'], { lines: ['2'], application: '23-DGI-PRODAT' }), 4],
      ['the application reference of suppliers', inboundProdatWire(z14v, ['S17'], { lines: ['2'], application: '23-DDQ-PRODAT' }), 3],
    ])('gives no profile to %s', async (_name, raw, candidates) => {
      expect(raw).toContain('LIN+')
      const result = await receive(raw)
      expect(result.resolved).toEqual([])
      expect(result.stored).toEqual([])
      expect(result.refusal).toMatch(new RegExp(`^23514:canonical_inbound_rule_profile_resolution_failed:PRODAT:Z\\d\\d:2026-09-21:${candidates}$`))
    })
    it('stops another message version than the profile it would get', async () => {
      await expect(receive(inboundProdatWire(z05l, ['Z22'], { lines: ['2'], association: 'E2SE5A' }))).rejects.toThrow('rejected_original_birth_association_mismatch')
      expect((await db.query('SELECT id FROM public.ediel_messages')).rows).toEqual([])
    })
  })
  // R5.22, FK-PF-Z05L-223: no own subtype for every installation. The original gets no profile; the protected birth stores it for its answer or a person.
  const correct = kind('Z05', 'L'), reporting = kind('Z15', 'V')
  it.each([
    ['two subtypes', inboundProdatWire(correct, ['Z22', 'Z23'], { lines: ['1', '3'] })],
    ['a subtype in the header', inboundProdatWire(correct, ['Z22'], { lines: ['2'] }).replace(/(LIN[^']*')(CCI\+\+Z13'CAV\+Z22')/, '$2$1')],
    ['two subtypes on one installation', recount(inboundProdatWire(correct, ['Z22'], { lines: ['2'] }).replace("CAV+Z22'", "CAV+Z22'CCI++Z13'CAV+Z22'"))],
    ['an unknown subtype', inboundProdatWire(correct, ['Z99'], { lines: ['2'] })],
    ['a subtype of another code', inboundProdatWire(correct, ['S17'], { lines: ['2'] })],
    ['Z15V and Z15VH objects together', inboundProdatWire(reporting, ['S17', 'S18'])],
    ['Z15V and Z15C objects together', inboundProdatWire(reporting, ['S17', 'Z24'])],
    ['Z15 with the refusal reason of Z14', inboundProdatWire(reporting, ['Z96'])],
    ['Z15V with the reason in the header', inboundProdatWire(reporting).replace("LIN+1++735999000000000001:::9'CCI++Z13'CAV+S17'", "CCI++Z13'CAV+S17'LIN+1++735999000000000001:::9'")],
  ])('gives %s no profile and leaves it to the protected birth', async (_name, raw) => {
    const result = await receive(raw)
    expect(result.id).toBe(negativeId)
    expect(result.resolved).toEqual([])
    expect(result.stored).toEqual([])
    expect(result.negative).toEqual([expect.objectContaining({ p_company_id: company, p_inbound_email_message_id: mailId, p_expected_raw_payload: raw })])
  })
  // NY.02, FK-PF-Z05L-223: the installation without a valid subtype is rejected alone, by the rules the others state themselves.
  it.each([
    ['missing', recount(inboundProdatWire(correct, ['Z22', 'Z22']).replace(/CCI\+\+Z13'CAV\+Z22'(?=RFF\+LI:OWN-2)/, ''))],
    ['unknown', inboundProdatWire(correct, ['Z22', 'Z99'])],
  ])('stores a message where the subtype of one installation is %s with the profile of the others', async (_name, raw) => {
    const result = await receive(raw)
    expect(result.refusal).toBeNull()
    expect(result.negative).toEqual([])
    expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(correct) }])
  })
  // FK-PF-Z14V-226, FK-PF-Z15V-226 and the same rows for VH, N and C: a missing own reference is answered with 41/226.
  // A malformed C829 (258) is likewise for the ordinary rules to judge. Both need the stored original.
  it.each(['V', 'VH', 'N'].map(subtype => kind('Z14', subtype)).concat(['V', 'VH', 'C'].map(subtype => kind('Z15', subtype)))
    .map(item => [name(item), item] as const))('stores %s without its own reference or with a malformed register index', async (_name, item) => {
    for (const raw of [inboundProdatWire(item, [item.reason], { references: [] }), inboundProdatWire(item, [item.reason], { references: [''] }),
      recount(inboundProdatWire(item, [item.reason, item.reason]).replace("RFF+LI:OWN-2'", '')),
      inboundProdatWire(item).replace(":::9'", ":::9+1:BAD'"), inboundProdatWire(item).replace(":::9'", ":::9+2:1'"),
      inboundProdatWire(item).replace(":::9'", ":::9+1:0'")]) {
      const result = await receive(raw)
      expect(result.refusal).toBeNull()
      expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
    }
  })
  // SIM-10: a broken segment name instead of LIN gave no original and therefore no answer.
  it.each(inboundProdatKinds.map(item => [name(item), item] as const))('stores %s with a broken LIN segment name for its negative CONTRL', async (_name, item) => {
    const raw = inboundProdatWire(item).replace('LIN+1', 'LINX1'), result = await receive(raw)
    expect(validateEdifactSyntax({ raw_payload: raw, message_family: 'PRODAT', message_code: item.code, direction: 'inbound' } as never).ok).toBe(false)
    expect(result.refusal).toBeNull()
    expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
  })
  it('gives no profile to a message without LIN whose subtypes differ', async () => {
    const raw = inboundProdatWire(correct, ['Z22', 'Z23']).replaceAll('LIN+', 'LINX')
    expect((await receive(raw)).stored).toEqual([])
  })
  it('stores a Z14N without installation and with a register index', async () => {
    const item = kind('Z14', 'N')
    for (const index of ['1:1', '1:BAD']) {
      const raw = inboundProdatWire(item).replace("LIN+1++735999000000000001:::9'", `LIN+1+++${index}'`), result = await receive(raw)
      expect(result.refusal).toBeNull()
      expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
    }
  })
  // PRODAT-MOTT-258-EXTRA, FK-PF-Z14V-258, FK-PF-Z14VH-258, FK-PF-Z14N-258: a register index (C829) on an only
  // register is not used in Z14 and Z15 and is ignored on receipt.
  it.each([kind('Z14', 'N'), kind('Z14', 'V'), kind('Z14', 'VH'), kind('Z15', 'C'), kind('Z15', 'V'), kind('Z15', 'VH')].map(item => [name(item), item] as const))('stores %s with an unused register index on its only register', async (_name, item) => {
    for (const raw of [inboundProdatWire(item), inboundProdatWire(item, [item.reason, item.reason])]) {
      const indexed = raw.replaceAll(/(LIN\+\d\+\+\d+:::9)'/g, "$1+1:1'")
      expect(indexed).not.toBe(raw)
      const result = await receive(indexed)
      expect(result.refusal).toBeNull()
      expect(result.stored).toEqual([{ company_id: company, raw_payload: indexed, rule_profile_key: profileKey(item) }])
    }
  })
  // GR.15: a register index (258) never stops a message, also outside Z14 and Z15. FK-PF rows for 209: a missing installation is
  // answered with 41/209 in every code that requires it. T.02: two own references in Z15 are kept for a person. All need the original.
  const answered = ['Z02', 'Z04', 'Z05', 'Z15'].flatMap(code => inboundProdatKinds.filter(item => item.code === code && !(code === 'Z04' && ['A', 'D'].includes(item.subtype))))
  it.each(answered.map(item => [name(item), item] as const))('stores %s with an unused register index or without its installation', async (_name, item) => {
    const one = inboundProdatWire(item), two = inboundProdatWire(item, [item.reason, item.reason]), own = "LIN+1++735999000000000001:::9'"
    expect(one).toContain(own)
    for (const raw of [one.replace(own, own.replace(":::9'", ":::9+1:1'")), one.replace(own, own.replace(":::9'", ":::9+1:BAD'")), one.replace(own, "LIN+1'"), one.replace(own, "LIN+1+++1:1'"),
      two.replace(own, "LIN+1'"), ...(item.code === 'Z15' ? [inboundProdatWire(item, [item.reason], { references: ['OWN-1', 'OTHER'] })] : [])]) {
      const result = await receive(raw)
      expect(result.refusal).toBeNull()
      expect(result.stored).toEqual([{ company_id: company, raw_payload: raw, rule_profile_key: profileKey(item) }])
    }
  })
  it.each([
    ['Z15V with two registers on one installation', inboundProdatWire(kind('Z15', 'V'), ['S17'], { registers: true })],
    ['Z15C with two registers on one installation', inboundProdatWire(kind('Z15', 'C'), ['Z24'], { registers: true })],
  ])('gives %s no profile', async (_name, raw) => {
    const result = await receive(raw)
    expect(result.resolved).toEqual([])
    expect(result.id).toBeNull()
    expect(result.stored).toEqual([])
    expect(result.refusal).toBe('23514:canonical_inbound_rule_profile_resolution_failed:PRODAT:Z15:2026-09-21:3')
  })
  // SV.02: a wrong field 311 goes to the protected rejection and still gets no ordinary profile or row.
  it.each([['V', 'S17'], ['VH', 'S18']])('rejects Z15%s with the supplier application reference and gives it no profile', async (subtype, reason) => {
    const raw = inboundProdatWire(kind('Z15', subtype), [reason], { application: '23-DDQ-PRODAT' })
    const result = await receive(raw, '311')
    expect(result.id).toBe(negativeId)
    expect(result.resolved).toEqual([])
    expect(result.stored).toEqual([])
    expect(result.negative).toEqual([expect.objectContaining({ p_company_id: company, p_inbound_email_message_id: mailId,
      p_parse_result_id: parseId, p_expected_raw_payload: raw, p_expected_payload_hash: createHash('sha256').update(raw).digest('hex') })])
  })
  it('stops a Z15V in another message version than the profile it would get', async () => {
    await expect(receive(inboundProdatWire(kind('Z15', 'V'), ['S17'], { association: 'E2SE5A' }))).rejects.toThrow('permission_reporting_birth_association_mismatch')
    expect((await db.query('SELECT id FROM public.ediel_messages')).rows).toEqual([])
  })
})
