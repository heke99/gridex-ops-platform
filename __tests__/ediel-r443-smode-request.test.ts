// r443: J10, D43.1, D43.6, R21 (R44.3 rad 128, 145, 150, 298)
// S-läge, del 1: datumgräns 2027-04-01 00:00 Europe/Stockholm, aktiveringsbevis,
// operativt profilval och Z13S från bekräftat delningsuppdrag till beständig köpost med
// 21-dagarsspärr. Kör energidelningsregistret och platform_table_classification ur
// supabase/schema.sql samt framåtmigreringarna 20261222100000/20261222100100 i PGlite
// med syntetiska data. Endast behörighetsfunktioner, auth.uid() och klockan är ersatta.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import type { SharingProof, SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import {
  S_MODE_EFFECTIVE_FROM, prepareSModeRequest, sModeCapabilityActivation, sModeEffectiveAt, selectSharingProfile,
} from '@/lib/ediel/energySharing/sMode'
import {
  activate, at, caseA, claim, confirm, preparedMessage, caseB, companyA, companyB, createSmodeDb, evidence, markSent, operatorA, operatorB, outsider,
  platformAdmin, prepare, releaseHolds, rows, seedCases, z13s, type Row,
} from './helpers/smodeDb'

const BEFORE = '2027-03-31T21:59:59Z' // 23:59:59 CEST 31 mars
const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const AFTER = '2027-04-02T08:00:00Z'
let db: PGlite

beforeAll(async () => {
  db = await createSmodeDb()
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;`)
  await activate(db, companyA, '11111')
})

const request = (result: Row) => result.request as Row

describe('J10 datumgräns och aktivering', { timeout: 30_000 }, () => {
  it('ikraftträdandet läses ur registret och följer svensk lokal tid inklusive sommartid', async () => {
    expect(S_MODE_EFFECTIVE_FROM).toBe('2027-04-01')
    const cases: [string, boolean][] = [
      ['2026-12-31T23:00:00Z', false], ['2027-03-28T00:59:59Z', false], ['2027-03-28T01:00:00Z', false],
      [BEFORE, false], [MIDNIGHT, true],
      // 00:30 CEST 1 april; med fast UTC+1 skulle det felaktigt vara 23:30 den 31 mars.
      ['2027-03-31T22:30:00Z', true], ['2027-03-31T22:59:59Z', true], [AFTER, true], ['2027-10-31T01:30:00Z', true],
    ]
    for (const [instant, expected] of cases) {
      expect(sModeEffectiveAt(instant)).toBe(expected)
      expect(await at(db, instant, `SELECT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1()) result`)).toBe(expected)
    }
  })

  it('före 2027-04-01 00:00 avvisas varje kommando även med aktiveringsbevis och ingenting skrivs', async () => {
    await expect(prepare(db, BEFORE, z13s('REF-1', '202704010000'))).rejects.toThrow('ediel_smode_before_effective_date')
    await expect(releaseHolds(db, BEFORE)).rejects.toThrow('ediel_smode_before_effective_date')
    await expect(at(db, BEFORE, `SELECT public.gridex_ediel_smode_record_response_v1($1,$2,'test','Z14S','src',$3) result`,
      [companyA, operatorA, JSON.stringify({ 226: 'REF-1' })])).rejects.toThrow('ediel_smode_before_effective_date')
    expect(await rows(db, 'ediel_energy_sharing_s_requests')).toHaveLength(0)
    const created = await prepare(db, MIDNIGHT, z13s('REF-1', '202704010000'))
    expect(created.result).toBe('created')
    expect(request(created)).toMatchObject({ status: 'ready', profile: 'Z13S', transaction_type: 'S19', edition: 'P27', company_id: companyA })
  })

  it('efter datumet krävs gällande aktiveringsbevis; datumet ensamt släpper aldrig', async () => {
    await expect(prepare(db, AFTER, z13s('B-1'), companyB, operatorB, caseB)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    await at(db, AFTER, `SELECT to_jsonb(public.gridex_ediel_smode_revoke_activation_v1($1,$2,'test','P27')) result`, [companyA, platformAdmin])
    await expect(prepare(db, AFTER, z13s('A-1'))).rejects.toThrow('ediel_smode_activation_evidence_missing')
    expect(await at(db, AFTER, `SELECT public.gridex_ediel_smode_relation_current_v1($1,'test','x') result`, [companyA])).toBe(false)
  })

  it('aktiveringsbeviset kräver plattformsadministratör, varje referens och tidigast 2027-04-01', async () => {
    const record = (actor: string, body: unknown, company = companyB) => at(db, AFTER,
      `SELECT to_jsonb(public.gridex_ediel_smode_record_activation_v1($1,$2,'test',$3)) result`, [company, actor, JSON.stringify(body)])
    await expect(record(operatorB, evidence('22222'))).rejects.toThrow('ediel_smode_activation_forbidden')
    await expect(record(platformAdmin, evidence('22222', '2027-03-31'))).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, evidence('22222', '2026-12-31', 'P26'))).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), testedAssociationCode: 'E2SE6A' })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), testedFamilies: ['PRODAT'] })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), testedMessages: ['Z13', 'Z14', 'Z15'] })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), testedMessages: 'Z13' })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), role: 'DDQ' })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, { ...evidence('22222'), purpose: 'history' })).rejects.toThrow('ediel_smode_activation_invalid')
    for (const key of ['individualTestResultRef', 'quarterMeteringRef', 'testedFamilies', 'testedMessages', 'edition']) {
      const missing = evidence('22222')
      delete missing[key]
      await expect(record(platformAdmin, missing)).rejects.toThrow('ediel_smode_activation_invalid')
    }
    await expect(record(platformAdmin, { ...evidence('22222'), extra: 'x' })).rejects.toThrow('ediel_smode_activation_invalid')
    await expect(record(platformAdmin, evidence('11111'), companyA)).rejects.toThrow('ediel_smode_activation_exists')
    expect(await record(platformAdmin, evidence('22222'))).toMatchObject({ company_id: companyB, effective_from: '2027-04-01' })
  })

  it('förmågeaktiveringen öppnar endast med bolagets eget gällande P27-bevis från ikraftträdandet', () => {
    const row = { id: 'act-a', company_id: companyA, environment: 'test', revoked_at: null, effective_from: '2027-04-01', dgi_ediel_id: '11111',
      role: 'DGI', purpose: 'energy_sharing', quarter_metering_ref: 'kvart', tested_families: ['PRODAT', 'APERAK'], edition: 'P27' as const,
      tested_messages: ['Z13', 'Z14', 'Z15', 'Z18'],
      tested_association_code: 'E2SE7A' }
    const scope = { companyId: companyA, environment: 'test' }
    const opens = (activation: ReturnType<typeof sModeCapabilityActivation>, instant: string) => {
      try {
        resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: stockholmDateForInstant(instant),
          requestedCapability: 'energy_sharing', capabilityActivation: activation })
        return true
      } catch (error) { if (/activation_held/.test(String(error))) return false; return true }
    }
    expect(sModeCapabilityActivation(row, BEFORE, scope).dgiRoleVerified).toBe(false)
    expect(opens(sModeCapabilityActivation(row, BEFORE, scope), BEFORE)).toBe(false)
    expect(opens(sModeCapabilityActivation(row, MIDNIGHT, scope), MIDNIGHT)).toBe(true)
    expect(opens(sModeCapabilityActivation(row, AFTER, scope), AFTER)).toBe(true)
    expect(opens(sModeCapabilityActivation({ ...row, revoked_at: AFTER }, AFTER, scope), AFTER)).toBe(false)
    expect(opens(sModeCapabilityActivation({ ...row, effective_from: '2027-05-01' }, AFTER, scope), AFTER)).toBe(false)
    expect(opens(sModeCapabilityActivation(row, AFTER, { companyId: companyB, environment: 'test' }), AFTER)).toBe(false)
    expect(opens(sModeCapabilityActivation(row, AFTER, { ...scope, environment: 'production' }), AFTER)).toBe(false)
    expect(opens(sModeCapabilityActivation(null, AFTER, scope), AFTER)).toBe(false)
    expect(opens(sModeCapabilityActivation({ ...row, edition: 'P26', tested_association_code: 'E2SE6A' }, AFTER, scope), AFTER)).toBe(false)
  })
})

describe('J10/D43.6 operativt profilval', { timeout: 30_000 }, () => {
  it('energidelning har ingen profil före datumet; historik och datadelning väljs separat', () => {
    expect(selectSharingProfile('Z13', BEFORE, 'energy_sharing')).toBeNull()
    expect(selectSharingProfile('Z13', MIDNIGHT, 'energy_sharing')).toEqual({ profile: 'Z13S', transactionType: 'S19' })
    for (const code of ['Z14', 'Z15', 'Z18'] as const) {
      expect(selectSharingProfile(code, AFTER, 'energy_sharing')).toEqual({ profile: `${code}S`, transactionType: 'S19' })
    }
    for (const instant of [BEFORE, MIDNIGHT]) {
      expect(selectSharingProfile('Z13', instant, 'history')).toEqual({ profile: 'Z13VH', transactionType: 'S18' })
      expect(selectSharingProfile('Z13', instant, 'data_sharing')).toEqual({ profile: 'Z13V', transactionType: 'S17' })
    }
    expect(selectSharingProfile('Z18', AFTER, 'history')).toBeNull()
  })

  it('D43.6 historik (S18) tas aldrig emot som S och ger ingen retroaktiv S-rätt; S bedöms självständigt', async () => {
    await expect(prepare(db, AFTER, z13s('VH-1', '202604010000', { 223: 'S18', 217: 'E', 321: '202703010000' })))
      .rejects.toThrow('ediel_smode_history_is_not_s')
    const retro = request(await prepare(db, AFTER, z13s('S-RETRO', '202703010000')))
    expect(retro).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07', hold_until: null })
    expect(await releaseHolds(db, '2027-06-01T08:00:00Z')).toBe(0)
    await expect(markSent(db, AFTER, String(retro.id))).rejects.toThrow('ediel_smode_request_not_ready')
    const prospective = request(await prepare(db, AFTER, z13s('S-NEW', '202704030000')))
    expect(prospective.status).toBe('ready')
    // En Z14S mot historikreferensen har inget S-underlag.
    await markSent(db, AFTER, String(prospective.id))
    const z14 = await at<Row>(db, AFTER, `SELECT public.gridex_ediel_smode_record_response_v1($1,$2,'test','Z14S','vh-svar',$3) result`,
      [companyA, operatorA, JSON.stringify({ 207: '22222', 208: '11111', 223: 'S19', 226: 'VH-1' })])
    expect(z14).toMatchObject({ result: 'investigate', reason: 'no_matching_request', grantAccess: false })
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
  })
})

describe('D43.1 Z13S från styrkt delningsuppdrag till kö', { timeout: 30_000 }, () => {
  it.each(['D', 'W', 'M', 'Q', 'Y'])('godtar F222=%s med S19, Z04 och bolagets DGI-id', async frequency => {
    const result = request(await prepare(db, AFTER, z13s('F-' + frequency, '202704030000', { 222: frequency })))
    expect(result).toMatchObject({ status: 'ready', frequency, principal: '11111', counterpart: '22222', customer_id: expect.any(String) })
  })

  it.each([
    [{ 508: '15:806' }, 'ediel_smode_field_not_allowed'], [{ 326: '202704010000' }, 'ediel_smode_field_not_allowed'],
    [{ 327: '202705010000' }, 'ediel_smode_field_not_allowed'], [{ 209: '735999999999999001' }, 'ediel_smode_field_not_allowed'],
    [{ 222: '' }, 'ediel_smode_fields_invalid'], [{ 223: 'S17' }, 'ediel_smode_fields_invalid'], [{ 217: 'E' }, 'ediel_smode_fields_invalid'],
    [{ 222: 'X' }, 'ediel_smode_fields_invalid'], [{ 506: '8716867000031' }, 'ediel_smode_fields_invalid'],
    [{ 513: 'E20' }, 'ediel_smode_fields_invalid'], [{ 302: '202702300000' }, 'ediel_smode_fields_invalid'],
    [{ 321: '202704010000' }, 'ediel_smode_fields_invalid'], [{ 323: 'B99' }, 'ediel_smode_fields_invalid'],
    [{ 226: 'ref\u0007' }, 'ediel_smode_fields_invalid'], [{ 207: '99999' }, 'ediel_smode_parties_invalid'],
    [{ 208: '11111' }, 'ediel_smode_parties_invalid'],
  ])('stoppar %j', async (patch, error) => {
    await expect(prepare(db, AFTER, z13s('BAD', '202704030000', patch as Record<string, string>))).rejects.toThrow(error)
    expect(await rows(db, 'ediel_energy_sharing_s_requests')).toHaveLength(0)
  })

  it('kräver bekräftat ärende i samma bolag och behörig aktör', async () => {
    await expect(prepare(db, AFTER, z13s('X-1'), companyA, operatorA, caseB)).rejects.toThrow('ediel_smode_case_not_confirmed')
    await expect(prepare(db, AFTER, z13s('X-2'), companyA, operatorB)).rejects.toThrow('ediel_smode_forbidden')
    await expect(prepare(db, AFTER, z13s('X-3'), companyA, outsider)).rejects.toThrow('ediel_smode_forbidden')
    await db.query(`UPDATE public.energy_sharing_cases SET status = 'granskning', confirmed_at = NULL WHERE id = $1`, [caseA])
    try {
      await expect(prepare(db, AFTER, z13s('X-4'))).rejects.toThrow('ediel_smode_case_not_confirmed')
    } finally {
      await db.query(`UPDATE public.energy_sharing_cases SET status = 'bekraftad', confirmed_at = '2027-01-20T10:00:00Z' WHERE id = $1`, [caseA])
    }
  })
})

describe('R21 två utgåvor vid svensk midnatt, köposter och 21-dagarsspärr', { timeout: 30_000 }, () => {
  it('varje Z13S får egen beständig könyckel; samma F226 är idempotent, ändrad F226-post stoppas', async () => {
    const first = request(await prepare(db, MIDNIGHT, z13s('APRIL-1', '202704010000')))
    const second = request(await prepare(db, MIDNIGHT, z13s('APRIL-2', '202704010000', { 208: '33333' })))
    expect(first.queue_key).not.toBe(second.queue_key)
    expect(String(first.queue_key)).toMatch(/^smode-z13s-[0-9a-f]{64}$/)
    expect(await prepare(db, AFTER, z13s('APRIL-1', '202704010000'))).toMatchObject({ result: 'existing' })
    await expect(prepare(db, AFTER, z13s('APRIL-1', '202704020000'))).rejects.toThrow('ediel_smode_reference_conflict')
  })

  it('en skickad post köas aldrig om', async () => {
    const created = request(await prepare(db, MIDNIGHT, z13s('ONCE', '202704010000')))
    const sent = await markSent(db, MIDNIGHT, String(created.id))
    expect(sent.result).toBe('sent')
    const bound = request(sent)
    const again = await claim(db, AFTER, String(created.id), String(bound.outbox_message_id))
    expect(again.result).toBe('existing')
    expect(request(again).sent_at).toBe(bound.sent_at)
    expect(request(again).queue_key).toBe(created.queue_key)
    expect((await confirm(db, AFTER, String(created.id), String(bound.outbox_item_id))).result).toBe('existing')
    await expect(claim(db, AFTER, String(created.id), await preparedMessage(db))).rejects.toThrow('ediel_smode_outbox_message_conflict')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
    const { rows: events } = await db.query<Row>(`SELECT outcome FROM public.ediel_energy_sharing_s_events
      WHERE request_id = $1 ORDER BY outcome`, [created.id])
    expect(events.map(event => event.outcome)).toEqual(['claimed', 'ready', 'sent'])
  })

  it('ny upprepning under obesvarad begäran hålls till och med sändningsdagen + 21 i svensk tid och släpps först dag 22', async () => {
    const first = request(await prepare(db, MIDNIGHT, z13s('R-1', '202704010000')))
    await markSent(db, MIDNIGHT, String(first.id)) // 00:00 CEST 1 april (UTC-datum vore 31 mars)
    const repeat = request(await prepare(db, '2027-04-05T08:00:00Z', z13s('R-2', '202704250000')))
    expect(repeat).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-23' })
    // Annan kund (annat bolag/ärende) och annan motpart påverkas inte.
    expect(request(await prepare(db, '2027-04-05T08:00:00Z', z13s('R-3', '202704060000', { 208: '44444' }))).status).toBe('ready')
    await activate(db, companyB, '11111')
    expect(request(await prepare(db, '2027-04-05T08:00:00Z', z13s('R-1', '202704060000'), companyB, operatorB, caseB)).status).toBe('ready')
    await expect(markSent(db, '2027-04-05T08:00:00Z', String(repeat.id))).rejects.toThrow('ediel_smode_request_not_ready')
    expect(await releaseHolds(db, '2027-04-22T21:59:59Z')).toBe(0) // 23:59:59 CEST 22 april, periodens sista dag
    expect(await releaseHolds(db, '2027-04-22T22:00:00Z')).toBe(1) // 00:00 CEST 23 april
    expect(request(await markSent(db, '2027-04-22T22:00:00Z', String(repeat.id))).status).toBe('sent')
  })

  it('en godkänd tidigare begäran spärrar inte en ny', async () => {
    const first = request(await prepare(db, MIDNIGHT, z13s('G-1', '202704010000')))
    await markSent(db, MIDNIGHT, String(first.id))
    await at(db, AFTER, `SELECT public.gridex_ediel_smode_record_response_v1($1,$2,'test','Z14S','svar-g1',$3) result`, [companyA, operatorA,
      JSON.stringify({ 207: '22222', 208: '11111', 209: '735999999999999001', 217: 'Z04', 222: 'W', 223: 'S19', 226: 'G-1', 260: 'AAA',
        302: '202704010000', 322: 'A74', 323: 'B71', 325: 'right-g1', 326: '202704020900', 506: '8716867000030', 508: '15:806', 513: 'E17' })])
    expect(request(await prepare(db, AFTER, z13s('G-2', '202704030000'))).status).toBe('ready')
  })
})

describe('tenant-isolering, klassning och funktionsgränser', { timeout: 30_000 }, () => {
  it('RLS visar bara egna bolagets S-poster för behörig användare', async () => {
    await prepare(db, AFTER, z13s('T-A'))
    await activate(db, companyB, '11111')
    await prepare(db, AFTER, z13s('T-B'), companyB, operatorB, caseB)
    const visible = async (user: string) => {
      await db.exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.uid', '${user}', true)`)
      try {
        return (await db.query<Row>(`SELECT company_id, reference FROM public.ediel_energy_sharing_s_requests ORDER BY reference`)).rows
      } finally { await db.exec('ROLLBACK') }
    }
    expect(await visible(operatorA)).toEqual([{ company_id: companyA, reference: 'T-A' }])
    expect(await visible(operatorB)).toEqual([{ company_id: companyB, reference: 'T-B' }])
    expect(await visible(outsider)).toEqual([])
    await db.exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.uid', '${operatorA}', true)`)
    await expect(db.query(`INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, profile, outcome, actor_user_id, decided_at)
      VALUES ($1,'test','Z13S','sent',$2,now())`, [companyA, operatorA])).rejects.toThrow(/permission denied/)
    await db.exec('ROLLBACK')
  })

  it('alla nya tabeller är klassade som tenant med company_id NOT NULL, RLS och restriktivt bolagsskydd', async () => {
    const tables = ['ediel_energy_sharing_s_activations', 'ediel_energy_sharing_s_requests', 'ediel_energy_sharing_s_events', 'ediel_energy_sharing_s_relations']
    const { rows: classified } = await db.query<Row>(`SELECT table_name, kind FROM public.platform_table_classification WHERE table_name = ANY($1) ORDER BY 1`, [tables])
    expect(classified).toEqual([...tables].sort().map(table_name => ({ table_name, kind: 'tenant' })))
    const { rows: meta } = await db.query<Row>(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, a.attnotnull,
        EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polcmd = '*'
          AND pg_get_expr(p.polqual, p.polrelid) LIKE '%company_id%') AS guarded
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' WHERE c.relname = ANY($1)`, [tables])
    expect(meta).toHaveLength(4)
    for (const row of meta) expect(row).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true, attnotnull: true, guarded: true })
  })

  it('SECURITY DEFINER-funktioner har tom search_path och kan inte köras av PUBLIC/anon/authenticated', async () => {
    const { rows: functions } = await db.query<Row>(`SELECT p.oid::regprocedure::text AS signature, p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
      FROM pg_proc p WHERE p.proname LIKE 'gridex_ediel_smode_%'`)
    expect(functions.length).toBeGreaterThanOrEqual(13)
    for (const fn of functions) {
      expect(fn.proconfig).toEqual(['search_path=""'])
      expect(fn).toMatchObject({ anon: false, auth: false })
    }
  })
})

describe('operativ anropare prepareSModeRequest', { timeout: 30_000 }, () => {
  const scope = { tenant: companyA, principal: '11111', counterpart: '22222', point: '735999999999999001', reference: 'OP-1', environment: 'test' } as const
  const tx: SharingTransaction = { at: MIDNIGHT, profile: 'Z13S', fields: { ...z13s('OP-1', '202704010000'), Elanvändare: 'syntetisk' } }
  const proof: SharingProof = {
    scope, source: 'bekräftat ärende', direction: 'E17', at: MIDNIGHT, profile: 'Z13S', edition: 'P27', role: 'DGI',
    purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true, permissionBasisVerified: true,
    agreement: 'avtal-OP-1', grid: 'AAA', permission: 'right', customerPurpose: 'B71', requested: '202704010000', fixedEnd: null,
    relationStart: '202704010000', decisionTime: '202704010000', original: 'Z13S', schedule: { frequency: 'W', product: '8716867000030' },
    customerKind: 'individual',
  }
  const command = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const, caseId: caseA, scope, proof }

  it('anropar databasen först efter godkänd granskning, efter datumet och för rätt bolag', async () => {
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => ({
      data: await at(db, MIDNIGHT, `SELECT public.${fn}($1,$2,$3,$4,$5) result`,
        [args.p_company_id, args.p_actor_user_id, args.p_environment, args.p_case_id, JSON.stringify(args.p_fields)]), error: null,
    }))
    await expect(prepareSModeRequest(rpc, { ...command, tx: { ...tx, at: BEFORE } })).rejects.toThrow('ediel_smode_before_effective_date')
    await expect(prepareSModeRequest(rpc, { ...command, companyId: companyB, tx })).rejects.toThrow('ediel_smode_scope_mismatch')
    expect(await prepareSModeRequest(rpc, { ...command, tx: { ...tx, fields: { ...tx.fields, 217: 'E' } } })).toMatchObject({ result: 'investigate' })
    expect(rpc).not.toHaveBeenCalled()
    const done = await prepareSModeRequest(rpc, { ...command, tx })
    expect(done).toMatchObject({ result: 'recorded', review: { status: 'continue_checks', reason: 'D43.1', canSend: false, grantAccess: false } })
    expect(rpc).toHaveBeenCalledOnce()
    expect(Object.keys(rpc.mock.calls[0][1].p_fields as object)).not.toContain('Elanvändare')
    expect(request(done.data as Row)).toMatchObject({ status: 'ready', reference: 'OP-1', company_id: companyA })
  })
})
