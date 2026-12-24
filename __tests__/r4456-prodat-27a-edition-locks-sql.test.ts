// r4456: J10, J11
// PRODAT-utgåvan följer dagen i svensk tid: 26.A till och med 31 mars 2027, 27.A från 1 april. Proven kör
// hela databasen i PGlite med alla migreringar i ordning, en ställd klocka och två påhittade bolag. Inget sänds.
// Regelpaketet för 27.A är en påhittad rad i provet. Det riktiga läggs in för sig.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import {
  A, approvedBrp, archiveRescission, B, createRegisteredSupplyDatabase, GRID, must, registerTermination, reviewRescission, seedRunningSupply, sha256, type Tenant,
} from './helpers/registeredSupplyBasisFixture'
import { ruleEditionBlock } from './helpers/smodeDb'
import { closureFixture } from './helpers/closureWireFixtures'

const RECEIVED = '20270103200000_prodat_edition_received.sql', SEND = '20270103210000_z08h_send_edition.sql'
const MARCH = '2027-03-31T23:59:00+02:00', APRIL = '2027-04-01T00:00:00+02:00', LAST_DAY = '2027-04-20'
const LOCKS = [
  'gridex_received_sources.correction_wire_exact_v1(text,jsonb)', 'gridex_received_sources.rejected_z04h_identity_scope_v1(text,jsonb)', 'gridex_ediel_header_negative_birth.classify_v1(text)',
  'gridex_supply_rescission.scope_v1(uuid,jsonb)', 'gridex_supply_rescission.outbound_source_capability_v1(uuid,uuid,text,text,uuid)',
  'gridex_outbound_dispatch.mutate_before_observed_clock_v1(jsonb)', 'gridex_outbound_dispatch.readset_v1(uuid,text,uuid,jsonb)',
]
const PACK_27 = '27a00000-0000-4000-8000-000000000001'
type Edition = '26.A:r3' | '27.A:r1'
const UNH: Record<Edition, string> = { '26.A:r3': 'E2SE6A', '27.A:r1': 'E2SE7A' }

let db: PGlite
let before: Array<Record<string, unknown>>
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const value = async <T>(sql: string, params: unknown[] = []) => (await rows<{ value: T }>(`select ${sql} as value`, params))[0].value
const at = (time: string) => vi.setSystemTime(new Date(time))
const properties = () => Promise.all(LOCKS.map(async (lock) => (await rows<Record<string, unknown>>(`select to_jsonb(p) - 'prosrc' as metadata, encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') as hash from pg_proc p where oid = $1::regprocedure`, [lock]))[0]))
async function asOwner(work: () => Promise<unknown>) {
  await db.exec('set local session_replication_role = replica')
  await work()
  await db.exec('set local session_replication_role = origin')
}
/** Felet när databasen nekar. Bara det egna anropet backas. */
async function refusal(work: () => Promise<unknown>) {
  await db.exec('savepoint refused')
  try { await work(); await db.exec('release savepoint refused'); return null } catch (error) {
    await db.exec('rollback to savepoint refused; release savepoint refused')
    return error as { code: string; message: string; hint?: string }
  }
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-31T16:00:00+02:00') })
  // Samling 11 är den sista databasbilden före dessa sju byten. Kör båda
  // migreringarna i sin helhet mot den bilden även efter nästa schemafångst.
  db = await createRegisteredSupplyDatabase(false, '653181aeaea3a9b630e18945276f3641e1dd7862')
  await applyPendingMigrations(db, RECEIVED)
  // Den senaste regelutgåvan är grunddata och saknas i schemafångsten.
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  before = await properties()
  // De tidigare kropparna under eget namn, för jämförelsen i mars.
  await db.exec('create schema earlier')
  for (const lock of LOCKS) {
    const name = lock.split('(')[0]
    await db.exec((await value<string>('pg_get_functiondef($1::regprocedure)', [lock])).replace(name, `earlier.${name.split('.')[1]}`))
  }
  await db.exec(readFileSync('supabase/migrations/'+RECEIVED,'utf8'))
  await db.exec(readFileSync('supabase/migrations/'+SEND,'utf8'))
  // Bolagets driftläge har egna prov.
  await db.exec(`create or replace function public.canonical_tenant_operation_decision(p_company_id uuid, p_operation text)
    returns table(allowed boolean, reason_code text, company_status text, capability_status text, production_status text, state_version bigint) language sql as $f$ select true, null, null, null, null, 1::bigint $f$`)
  // PGlite saknar omvandlingen till LATIN1. Filerna i proven är rena ASCII.
  await db.exec(`create function pg_catalog.convert_to(payload text, encoding text) returns bytea language plpgsql strict immutable as $f$ begin
    if encoding = 'LATIN1' and length(payload) <> octet_length(payload) then raise exception 'provet kräver ASCII'; end if;
    return pg_catalog.convert_to(payload, (case encoding when 'LATIN1' then 'UTF8' else encoding end)::name); end $f$`)
}, 600_000)
afterAll(async () => { await db?.close(); vi.useRealTimers() })
beforeEach(async () => { at(MARCH); await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

/** Leverans med båda regelpaketen: 26.A slutar 31 mars och 27.A börjar 1 april. */
async function supply(t: Tenant) {
  const running = await seedRunningSupply(db, t)
  await asOwner(async () => {
    await db.query(`update public.ediel_rule_packs set valid_to = '2027-03-31' where id = $1`, [running.rulePack])
    await db.query(`insert into public.ediel_rule_packs(id, market, family, guide_version, guide_revision, unh_association_code, valid_from, status, source_document, source_hash)
      values ($1, 'electricity', 'PRODAT', '27.A', '1', 'E2SE7A', '2027-04-01', 'active', 'syntetisk', $2)`, [PACK_27, 'c'.repeat(64)])
    await db.query(`insert into public.ediel_rule_pack_sources(rule_pack_id, source_type, priority, title, source_hash) values ($1, 'technical_guide', 1, 'syntetisk', $2)`, [PACK_27, 'c'.repeat(64)])
    for (const [code, subtype, direction] of [['Z08', 'H', 'outbound'], ['Z05', 'L', 'inbound']]) {
      await db.query(`insert into public.ediel_message_profiles(rule_pack_id, message_code, transaction_subtype, direction, business_process, profile_key, profile) values ($1, $2, $3, $4, 'supplier_switch', $5, '{}')`,
        [PACK_27, code, subtype, direction, `PRODAT:${code}:${subtype}:27.A:r1`])
    }
  })
  return { '26.A:r3': running, '27.A:r1': { period: running.period, rulePack: PACK_27 } } satisfies Record<Edition, { period: string; rulePack: string }>
}
type Supply = Awaited<ReturnType<typeof supply>>
const selector = (basis: Supply, edition: Edition) => JSON.stringify({ environment: 'test', supplyPeriodId: basis[edition].period, rulePackId: basis[edition].rulePack, effectiveAt: '2027-04-21T00:00:00+01:00' })
async function mandate(t: Tenant, basis: Supply, edition: Edition) {
  await registerTermination(db, t, LAST_DAY)
  await approvedBrp(db, t)
  const review = await must(reviewRescission(db, t, await must(archiveRescission(db, t, basis[edition], LAST_DAY))))
  expect(review).toMatchObject({ status: 'authorized', missing: [] })
  return review.mandateId!
}
const li = (mandateId: string) => `H${mandateId.replaceAll('-', '')}`
const wire = (t: Tenant, own: string, association: string, reason = 'Z25') =>
  `UNA:+.? 'UNB+UNOC:3+${t.supplier}:14+${GRID.ediel}:14+270331:2359+I1++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:${association}'BGM+Z08+${own}+9+AB'NAD+FR+${t.supplier}:160:SVK'NAD+DO+${GRID.ediel}:160:SVK'LIN+1++${t.pointId}:::9'DTM+93:202704210000:203'CCI++Z13'CAV+${reason}'RFF+Z05:${GRID.area}'RFF+LI:${own}'NAD+UD+199001011234:SE2:260'UNT+12+1'UNZ+1+I1'`
const capability = (t: Tenant, raw: string, mandateId: string, schema = 'gridex_supply_rescission') =>
  value<Record<string, unknown> | null>(`${schema}.outbound_source_capability_v1($1,$2,'test',$3,$4)`, [t.company, t.registrar, raw, mandateId])

let sequence = 0
const uuid = () => `27a00000-0000-4000-8000-${String(1000 + ++sequence).padStart(12, '0')}`
/** Ett låst original i bolagets kö, skrivet med den angivna utgåvan. */
async function original(t: Tenant, basis: Supply, edition: Edition, options: { subtype?: 'H' | 'LK'; association?: string; key?: string } = {}) {
  const id = uuid(), subtype = options.subtype ?? 'H', raw = wire(t, 'OWN', options.association ?? UNH[edition], subtype === 'H' ? 'Z25' : 'Z23')
  await asOwner(() => db.query(`insert into public.ediel_messages(id, company_id, environment, direction, message_standard, message_family, message_code, raw_payload, immutable_rendered_at, immutable_payload_hash,
      rule_profile_key, rule_profile_version_id, canonical_rule_pack_id, rule_pack_checksum, rule_profile_version, receiver_email, sender_ediel_id, receiver_ediel_id, metering_point_id)
    select $1, $2, 'test', 'outbound', 'edifact', 'PRODAT', 'Z08', $3, now(), $4, $5, (select id from public.ediel_message_profiles where rule_pack_id = p.id and message_code = 'Z08'), p.id, p.source_hash, $6, 'natet@example.invalid', $7, $8, $9
      from public.ediel_rule_packs p where p.id = $10`,
  [id, t.company, raw, sha256(raw), options.key ?? `PRODAT:Z08:${subtype}:${edition}`, edition, t.supplier, GRID.ediel, t.point, basis[edition].rulePack]))
  return { id, raw }
}
type Receipt = { scoped: boolean; proceed?: boolean; state?: string; unscopedReason?: string; eventId?: string; facts?: Record<string, unknown>; acceptedReceipt?: unknown }
const mutate = (t: Tenant, message: { id: string; raw: string }, action: string, attemptId: string, extra: Record<string, unknown> = {}, schema = 'gridex_outbound_dispatch') => {
  const bytes = Buffer.from(message.raw, 'latin1')
  return value<Receipt>(`${schema}.mutate_before_observed_clock_v1($1)`, [JSON.stringify({ companyId: t.company, environment: 'test', actorUserId: t.registrar, messageId: message.id, attemptId, action,
    ...action === 'prepare' ? { owner: { kind: 'direct' }, binding: { originalHash: sha256(message.raw), routeId: null, to: 'natet@example.invalid', from: 'bolaget@example.invalid', encoding: 'latin1', mimeMode: 'attachment',
      payloadBase64: bytes.toString('base64'), payloadHash: createHash('sha256').update(bytes).digest('hex'), payloadLength: bytes.length } } : {}, ...extra })])
}
const reservation = async (id: string) => (await rows<{ state: string }>('select state from gridex_outbound_dispatch.reservations where message_id = $1', [id]))[0]?.state

describe('dagen väljer utgåva', () => {
  it.each([
    [MARCH, '2027-03-31', '26.A:r3'], [APRIL, '2027-04-01', '27.A:r1'], ['2027-04-14T12:00:00+02:00', '2027-04-14', '27.A:r1'], ['2027-04-15T00:00:00+02:00', '2027-04-15', '27.A:r1'],
  ])('ny sändning %s', async (time, day, edition) => {
    at(time)
    expect((await rows(`select d::text as day, gridex_ediel_source_rules.prodat_send_edition_v1(d) as edition from (select (clock_timestamp() at time zone 'Europe/Stockholm')::date as d) x`))[0]).toEqual({ day, edition })
  })

  it.each([
    ['E2SE6A', '270331', true], ['E2SE6A', '270401', true], ['E2SE6A', '270414', true], ['E2SE6A', '270415', false], ['E2SE6A', '20270414', true], ['E2SE6A', '20270415', false], ['E2SE6A', null, true],
    ['E2SE7A', '270331', false], ['E2SE7A', '270401', true], ['E2SE7A', '20270401', true], ['E2SE7A', '270415', true], ['E2SE7A', null, false], ['E2SE7A', 'okänt', false], ['E2SE7A', '270431', false], ['E2SE6A', '270431', true], ['E2SE6A', '250101', true],
    ['E2SE8A', '270401', false], ['E2SE5B', '270331', false], ['', '270401', false],
  ])('mottaget %s daterat %s: %s', async (association, day, accepted) => {
    expect(await value('gridex_received_sources.prodat_edition_received_v1($1,$2,$3)', [JSON.stringify(['PRODAT', 'D', '97A', 'UN', association]), JSON.stringify(['PRODAT', 'D', '97A', 'UN', 'E2SE6A']), day])).toBe(accepted)
  })

  it('hjälpfunktionerna går inte att anropa utifrån, och utan dag finns ingen utgåva', async () => {
    for (const helper of ['gridex_received_sources.prodat_edition_received_v1(jsonb,jsonb,text)', 'gridex_ediel_source_rules.prodat_send_edition_v1(date)', 'gridex_ediel_source_rules.prodat_send_wire_v1(date,jsonb)']) {
      for (const role of ['anon', 'authenticated', 'service_role']) expect(await value('has_function_privilege($1,$2,$3)', [role, helper, 'EXECUTE']), `${role} ${helper}`).toBe(false)
    }
    expect(await value('gridex_ediel_source_rules.prodat_send_edition_v1(null)')).toBeNull()
    expect(await value(`gridex_ediel_source_rules.prodat_send_wire_v1(null, '[]')`)).toBe(false)
  })
})

describe('bytet av funktionerna', () => {
  it('ändrar bara kroppen och kräver exakt den förra', async () => {
    const after = await properties()
    after.forEach((row, index) => {
      expect(row.metadata, LOCKS[index]).toEqual(before[index].metadata)
      expect(row.hash, LOCKS[index]).not.toBe(before[index].hash)
      expect(readFileSync(`supabase/migrations/${index < 3 ? RECEIVED : SEND}`, 'utf8')).toContain(before[index].hash)
    })
    // En kropp som någon annan har bytt stoppar migreringen.
    for (const [file, message] of [[RECEIVED, 'prodat_edition_received_source_changed'], [SEND, 'z08h_send_edition_source_changed']]) {
      const block = readFileSync(`supabase/migrations/${file}`, 'utf8').match(/^DO \$editions\$[\s\S]*?^END \$editions\$;$/m)![0]
      expect((await refusal(() => db.exec(block)))?.message).toContain(message)
    }
  })
})

describe('mottagna original', () => {
  const correction = (association: string, day: string) => {
    const { wire: raw, scope } = closureFixture({ reason: 'Z24' })
    return { raw: raw.replace('E2SE6A', association).replace(/(\+)\d{6}(:\d{4}\+)/, `$1${day}$2`), scope }
  }
  const read = ({ raw, scope }: { raw: string; scope: unknown }, schema = 'gridex_received_sources') => value<unknown>(`${schema}.correction_wire_exact_v1($1,$2)`, [raw, JSON.stringify(scope)])

  it('rättelse: 26.A läses som förut och 27.A från 1 april', async () => {
    const march = correction('E2SE6A', '270331')
    expect(march.raw).toContain('+270331:')
    expect(await read(march)).toMatchObject({ subtype: 'C' })
    expect(await read(march)).toEqual(await read(march, 'earlier'))
    expect(await read(correction('E2SE6A', '270414'))).toMatchObject({ subtype: 'C' })
    expect(await read(correction('E2SE6A', '270415'))).toBeNull()
    expect(await read(correction('E2SE7A', '270401'))).toMatchObject({ subtype: 'C' })
    expect(await read(correction('E2SE7A', '270331'))).toBeNull()
    expect(await read(correction('E2SE8A', '270401'))).toBeNull()
  })

  const segments = (association: string, day: string, line: string, body: string[]) => {
    const inner = [`UNH+1+PRODAT:D:97A:UN:${association}`, ...body.map(segment => segment === 'LIN' ? line : segment)]
    return `UNA:+.? 'UNB+UNOC:3+${GRID.ediel}:14+${A.supplier}:14+${day}:1200+I1++23-DDQ-PRODAT++++1'${inner.join("'")}'UNT+${inner.length + 1}+1'UNZ+1+I1'`
  }
  it('huvud som saknar uppgift: samma dagar', async () => {
    // Meddelandekoden saknas i BGM.
    const raw = (association: string, day: string) => segments(association, day, `LIN+1++${A.pointId}:::9`, ['BGM++DOC+9+AB', 'LIN', 'CCI++Z13', 'CAV+Z25', 'RFF+LI:OWN'])
    const classify = (text: string, schema = 'gridex_ediel_header_negative_birth') => value<unknown>(`${schema}.classify_v1($1)`, [text])
    const march = raw('E2SE6A', '270331')
    expect(await classify(march)).toMatchObject({ fieldCode: '202' })
    expect(await classify(march)).toEqual(await classify(march, 'earlier'))
    expect(await classify(raw('E2SE7A', '270401'))).toMatchObject({ fieldCode: '202' })
    for (const [association, day] of [['E2SE7A', '270331'], ['E2SE6A', '270415'], ['E2SE8A', '270401']]) expect(await classify(raw(association, day)), `${association} ${day}`).toBeNull()
  })

  it('Z04H utan anläggnings-id: samma dagar', async () => {
    const raw = (association: string, day: string) => segments(association, day, 'LIN+1++:::9', ['BGM+Z04+DOC+9+AB', 'LIN', 'CCI++Z13', 'CAV+Z25', 'RFF+LI:OWN'])
    const scope = JSON.stringify({ disposition: 'rejected', objectId: null, messageIndex: 0, messageReference: '1', identityAgency: '9', registers: [{ lineIndex: 0, registerIndex: null, registerPosition: 1, lineNumber: '1', segmentIndex: 3 }] })
    const scoped = (association: string, day: string, schema = 'gridex_received_sources') => value<boolean>(`${schema}.rejected_z04h_identity_scope_v1($1,$2)`, [raw(association, day), scope])
    expect(await scoped('E2SE6A', '270331')).toBe(true)
    expect(await scoped('E2SE6A', '270331', 'earlier')).toBe(true)
    expect(await scoped('E2SE6A', '270414')).toBe(true)
    expect(await scoped('E2SE7A', '270401')).toBe(true)
    for (const [association, day] of [['E2SE7A', '270331'], ['E2SE6A', '270415'], ['E2SE8A', '270401']]) expect(await scoped(association, day), `${association} ${day}`).toBe(false)
  })
})

describe('underlaget för Z08H', () => {
  const scope = (t: Tenant, basis: Supply, edition: Edition, schema = 'gridex_supply_rescission') => value<Record<string, unknown> | null>(`${schema}.scope_v1($1,$2)`, [t.company, selector(basis, edition)])

  it.each([['bolag A', A], ['bolag B', B]] as const)('%s: 26.A till 23.59 och 27.A från 00.00', async (_, t) => {
    const basis = await supply(t)
    const march = await scope(t, basis, '26.A:r3')
    expect(march).toMatchObject({ companyId: t.company, rulePackId: basis['26.A:r3'].rulePack })
    expect(JSON.stringify(march)).toBe(JSON.stringify(await scope(t, basis, '26.A:r3', 'earlier')))
    expect(await scope(t, basis, '27.A:r1')).toBeNull()
    // Det andra bolaget når inte leveransen.
    expect(await scope(t === A ? B : A, basis, '26.A:r3')).toBeNull()

    at(APRIL)
    expect(await scope(t, basis, '27.A:r1')).toMatchObject({ companyId: t.company, rulePackId: PACK_27 })
    expect(await scope(t, basis, '26.A:r3')).toBeNull()
    expect(await scope(t === A ? B : A, basis, '27.A:r1')).toBeNull()
  })

  it('26.A godtas inte i april även om paketet saknar slutdatum, och en okänd utgåva aldrig', async () => {
    const basis = await supply(A)
    await asOwner(() => db.exec(`update public.ediel_rule_packs set valid_to = null`))
    at(APRIL)
    expect(await scope(A, basis, '26.A:r3')).toBeNull()
    for (const [version, revision] of [['28.A', '1'], ['27.A', '2'], ['27.B', '1']]) {
      await asOwner(() => db.query(`update public.ediel_rule_packs set guide_version = $2, guide_revision = $3 where id = $1`, [PACK_27, version, revision]))
      expect(await scope(A, basis, '27.A:r1'), `${version} r${revision}`).toBeNull()
    }
  })

  it('utan regelpaket för 27.A stoppas nya underlag i april', async () => {
    const basis = await supply(A)
    await asOwner(() => db.query(`update public.ediel_rule_packs set status = 'draft' where id = $1`, [PACK_27]))
    at(APRIL)
    expect(await scope(A, basis, '27.A:r1')).toBeNull()
  })

  it('ett godkänt underlag från mars ger 26.A i mars, och i april krävs ett nytt', async () => {
    const basis = await supply(A), id = await mandate(A, basis, '26.A:r3')
    const raw = wire(A, li(id), 'E2SE6A')
    const march = await capability(A, raw, id)
    expect(march).toMatchObject({ mandateId: id, messageCode: 'Z08' })
    expect(march).toEqual(await capability(A, raw, id, 'earlier'))
    expect(await capability(A, wire(A, li(id), 'E2SE7A'), id)).toBeNull()
    expect(await capability(B, raw, id)).toBeNull()
    at(APRIL)
    expect(await capability(A, raw, id)).toBeNull()
    expect(await capability(A, wire(A, li(id), 'E2SE7A'), id)).toBeNull()
  })

  it('ett underlag från april sänds bara som 27.A', async () => {
    at('2027-04-01T00:01:00+02:00')
    await db.exec('rollback; begin')
    const basis = await supply(A), id = await mandate(A, basis, '27.A:r1')
    expect(await capability(A, wire(A, li(id), 'E2SE7A'), id)).toMatchObject({ mandateId: id })
    for (const association of ['E2SE6A', 'E2SE8A']) expect(await capability(A, wire(A, li(id), association), id), association).toBeNull()
  })
})

describe('spärren före utskick', () => {
  it.each([['bolag A', A], ['bolag B', B]] as const)('%s: rätt utgåva går igenom på båda sidor om gränsen', async (_, t) => {
    const basis = await supply(t), march = await original(t, basis, '26.A:r3'), april = await original(t, basis, '27.A:r1'), attempt = uuid()
    expect((await refusal(() => mutate(t, april, 'prepare', uuid())))?.message).toBe('outbound_dispatch_sealed_original_unavailable')
    // Samma kvitto och samma låsta original som med den förra kroppen.
    const observe = async (schema: string) => {
      await db.exec('savepoint compared')
      const receipt = { ...await mutate(t, march, 'prepare', attempt, {}, schema), eventId: null }
      const facts = await rows('select facts, payload_hash from gridex_outbound_dispatch.originals where message_id = $1', [march.id])
      await db.exec('rollback to savepoint compared')
      return { receipt, facts }
    }
    const now = await observe('gridex_outbound_dispatch')
    expect(now).toEqual(await observe('earlier'))
    expect(now.receipt).toMatchObject({ scoped: true, proceed: true })
    expect((await refusal(() => mutate(t === A ? B : A, march, 'prepare', uuid())))?.message).toBe('outbound_dispatch_message_unavailable')

    at(APRIL)
    const next = uuid()
    expect(await mutate(t, april, 'prepare', next)).toMatchObject({ scoped: true, proceed: true })
    expect(await mutate(t, april, 'enter', next)).toMatchObject({ scoped: true, proceed: true })
    expect(await reservation(april.id)).toBe('provider_call_entered')
  })

  it('ett osänt original från mars stoppas i april med orsak och skrivs inte om', async () => {
    const basis = await supply(A), message = await original(A, basis, '26.A:r3')
    at(APRIL)
    expect(await refusal(() => mutate(A, message, 'prepare', uuid()))).toMatchObject({ code: '23514', message: 'outbound_dispatch_prodat_edition_expired', hint: expect.stringContaining('Gör ett nytt underlag med 27.A.') })
    expect(await reservation(message.id)).toBeUndefined()
    expect(await rows('select raw_payload, rule_profile_key from public.ediel_messages where id = $1', [message.id])).toEqual([{ raw_payload: message.raw, rule_profile_key: 'PRODAT:Z08:H:26.A:r3' }])
  })

  it('förberett 23.59 och utlämnat 00.00: inget lämnas ut och försöket kan släppas', async () => {
    const basis = await supply(A), message = await original(A, basis, '26.A:r3'), attempt = uuid()
    await mutate(A, message, 'prepare', attempt)
    at(APRIL)
    expect(await refusal(() => mutate(A, message, 'enter', attempt))).toMatchObject({ code: '23514', message: 'outbound_dispatch_prodat_edition_expired' })
    expect(await reservation(message.id)).toBe('prepared')
    await mutate(A, message, 'release', attempt)
    expect(await reservation(message.id)).toBe('released')
    expect((await refusal(() => mutate(A, message, 'prepare', uuid())))?.message).toBe('outbound_dispatch_prodat_edition_expired')
  })

  it('omsändning av ett original som redan gick ut i mars ger bara det sparade beskedet', async () => {
    const basis = await supply(A), message = await original(A, basis, '26.A:r3'), attempt = uuid()
    await mutate(A, message, 'prepare', attempt)
    await mutate(A, message, 'enter', attempt)
    at(APRIL)
    // Utfallet av försöket i mars skrivs även efter midnatt.
    const captured = await mutate(A, message, 'result', attempt, { result: { accepted: ['natet@example.invalid'], rejected: [], messageId: '<x>', response: '250' } })
    expect(captured.facts).toMatchObject({ classification: 'accepted' })
    expect(await mutate(A, message, 'prepare', uuid())).toMatchObject({ scoped: true, proceed: false, state: 'provider_call_entered', acceptedReceipt: null })
    await db.query('insert into gridex_outbound_dispatch.witnesses(event_id, company_id, environment, visibility_snapshot) values ($1, $2, $3, pg_current_snapshot()::text)', [captured.eventId, A.company, 'test'])
    expect(await mutate(A, message, 'prepare', uuid())).toMatchObject({ scoped: true, proceed: false, acceptedReceipt: { accepted: ['natet@example.invalid'], messageId: '<x>' } })
    expect(await rows(`select count(*)::int as n from gridex_outbound_dispatch.attempts where message_id = $1`, [message.id])).toEqual([{ n: 1 }])
  })

  it('profil och fil måste ha samma utgåva, och en okänd utgåva nekas på båda sidor', async () => {
    const basis = await supply(A)
    const wrong = [await original(A, basis, '26.A:r3', { association: 'E2SE7A' }), await original(A, basis, '26.A:r3', { key: 'PRODAT:Z08:H:28.A:r1', association: 'E2SE8A' })]
    for (const message of wrong) expect((await refusal(() => mutate(A, message, 'prepare', uuid())))?.message).toBe('outbound_dispatch_sealed_original_unavailable')
    at(APRIL)
    wrong[0] = await original(A, basis, '27.A:r1', { association: 'E2SE6A' })
    wrong.push(await original(A, basis, '27.A:r1', { association: 'E2SE8A' }), await original(A, basis, '27.A:r1', { key: 'PRODAT:Z08:H:27.A:r2' }))
    for (const message of wrong) expect((await refusal(() => mutate(A, message, 'prepare', uuid())))?.message).toBe('outbound_dispatch_sealed_original_unavailable')
  })

  it('Z08LK lämnas till den gemensamma vägen bara med dagens utgåva', async () => {
    const basis = await supply(A), march = await original(A, basis, '26.A:r3', { subtype: 'LK' }), april = await original(A, basis, '27.A:r1', { subtype: 'LK' })
    const exempt = { scoped: false, unscopedReason: 'canonical_lk_exemption' }
    expect(await mutate(A, march, 'prepare', uuid())).toEqual(exempt)
    expect(await mutate(A, march, 'prepare', uuid(), {}, 'earlier')).toEqual(exempt)
    expect(await refusal(() => mutate(A, april, 'prepare', uuid()))).not.toBeNull()
    at(APRIL)
    expect(await mutate(A, april, 'prepare', uuid())).toEqual(exempt)
    expect((await refusal(() => mutate(A, march, 'prepare', uuid())))?.message).toBe('outbound_dispatch_prodat_edition_expired')
  })

  it('historiken visar båda utgåvorna för det egna bolaget', async () => {
    const basis = await supply(A), march = await original(A, basis, '26.A:r3'), april = await original(A, basis, '27.A:r1')
    // Bara profilen pekar ut dem som Z08H.
    await asOwner(() => db.exec(`update public.ediel_messages set message_code = 'Z03', message_family = 'APERAK' where direction = 'outbound'`))
    const read = (t: Tenant, schema = 'gridex_outbound_dispatch') => value<{ originals: Array<{ message_id: string }> }>(`${schema}.readset_v1($1,'test',$2,'{}')`, [t.company, t.registrar])
    expect((await read(A)).originals.map(({ message_id }) => message_id).sort()).toEqual([march.id, april.id].sort())
    expect((await read(A, 'earlier')).originals.map(({ message_id }) => message_id)).toEqual([march.id])
    expect((await read(B)).originals).toEqual([])
  })
})

describe('ärende från mars med svar i april', () => {
  /** Z08H gick ut i mars. Leverantörens kvitto på sändningen är ersatt; mandat, original och källor är riktiga rader. */
  async function sentInMarch(t: Tenant, basis: Supply) {
    const mandateId = await mandate(t, basis, '26.A:r3'), raw = wire(t, li(mandateId), 'E2SE6A'), id = uuid(), witness = uuid(), hash = sha256(raw)
    const granted = await capability(t, raw, mandateId)
    await asOwner(async () => {
      await db.query(`insert into public.ediel_messages(id, company_id, environment, direction, message_standard, message_family, message_code, raw_payload, immutable_rendered_at, immutable_payload_hash, status, message_sent_at, source_operation_id, created_by, execution_context_snapshot, rule_profile_key)
        values ($1, $2, 'test', 'outbound', 'edifact', 'PRODAT', 'Z08', $3, now(), $4, 'sent', now(), $5, $6, $7, 'PRODAT:Z08:H:26.A:r3')`, [id, t.company, raw, hash, mandateId, t.registrar, JSON.stringify({ outboundOwnerWitnessId: witness })])
      await db.query(`insert into gridex_supply_rescission.outbound_operations(message_id, company_id, environment, actor_user_id, mandate_id, payload_hash, capability, creation_txid) values ($1, $2, 'test', $3, $4, $5, $6, 1)`, [id, t.company, t.registrar, mandateId, hash, JSON.stringify(granted)])
      await db.query(`insert into gridex_supply_rescission.outbound_receipts(message_id, company_id, witness_id, payload_hash) values ($1, $2, $3, $4)`, [id, t.company, witness, hash])
      await db.query(`insert into gridex_ediel_outbound_owner.witnesses(id, company_id, actor_user_id, environment, payload_sha256, family, code, context, evidence) values ($1, $2, $3, 'test', $4, 'PRODAT', 'Z08', '{}', '{}')`, [witness, t.company, t.registrar, hash])
      await db.query(`insert into gridex_ediel_outbound_owner.consumptions(witness_id, source_message_id, company_id, environment, payload_sha256) values ($1, $2, $3, 'test', $4)`, [witness, id, t.company, hash])
      await db.query(`insert into gridex_ediel_source_rules.receipts(source_message_id, company_id, environment, direction, payload_sha256, evidence) values ($1, $2, 'test', 'outbound', $3, '{}')`, [id, t.company, hash])
    })
    await db.exec(`create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language sql as $f$ select '{}'::jsonb $f$`)
    return { id, mandateId, hash }
  }
  async function match(t: Tenant, mandateId: string, association: string, own = li(mandateId)) {
    const raw = `UNA:+.? 'UNB+UNOC:3+${GRID.ediel}:14+${t.supplier}:14+270402:0900+I9++23-DDQ-PRODAT'UNH+9+PRODAT:D:97A:UN:${association}'BGM+Z05+SVAR+9+AB'NAD+FR+${GRID.ediel}:160:SVK'NAD+DO+${t.supplier}:160:SVK'LIN+1++${t.pointId}:::9'DTM+93:202704210000:203'CCI++Z13'CAV+Z22'RFF+Z05:${GRID.area}'RFF+LI:${own}'NAD+UD+199001011234:SE2:260'UNT+12+9'UNZ+1+I9'`
    const id = uuid()
    await asOwner(() => db.query(`insert into public.ediel_messages(id, company_id, environment, direction, message_standard, message_family, message_code, raw_payload) values ($1, $2, 'test', 'inbound', 'edifact', 'PRODAT', 'Z05', $3)`, [id, t.company, raw]))
    return (await rows<{ value: Record<string, unknown> | null }>(`select gridex_supply_rescission.matched_end_v1(m, w, w #> '{objects,0}') as value from public.ediel_messages m, gridex_received_sources.normal_switch_wire_v1(m.raw_payload) w where m.id = $1`, [id]))[0].value
  }

  it.each([['bolag A', A], ['bolag B', B]] as const)('%s: svaret kopplas till originalet i båda utgåvorna', async (_, t) => {
    const sent = await sentInMarch(t, await supply(t))
    at('2027-04-02T09:00:00+02:00')
    for (const association of ['E2SE6A', 'E2SE7A']) {
      expect(await match(t, sent.mandateId, association), association).toMatchObject({ mandateId: sent.mandateId, originalMessageId: sent.id, originalPayloadHash: sent.hash })
    }
    expect(await match(t, sent.mandateId, 'E2SE7A', 'ANNAT')).toBeNull()
  })
})
