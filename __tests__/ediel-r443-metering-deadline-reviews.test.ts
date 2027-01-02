// r443: M01, M02, M03, M04, M05, M06, M07, M08, M09, M10, M11, M12, M13, A28, J12
// r4456: 0.3 (klassen följer underlaget även efter ett byte av aktiv utgåva)
// (R44.3 rad 40–46, 47, 48–52, 130, 231). Den schemalagda körningen läser underlaget ur databasen,
// reviewMetering avgör och utfallet sparas per objekt. Tabellerna kommer ur schema.sql,
// funktionerna ur schema.sql och framåtmigreringarna. Ersatta portar: Supabase-transporten,
// aktörsregistret och det daterade strukturunderlaget. Alla data är syntetiska.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { topLevelStatements } from './helpers/forwardMigration'
import { asUser, callRpc, companyA, companyB, createRuleReviewDb, functionFromSchema, migration, operatorA, operatorB, tableFromSchema, tableReader, uid, type Row } from './helpers/ruleReviewDb'

let injectRejected = false
const SETS = ['gridex_metering_class_candidates_v1', 'gridex_metering_day_candidates_v1', 'gridex_metering_month_candidates_v1',
  'gridex_metering_start_candidates_v1', 'gridex_metering_series_candidates_v1']
const port = vi.hoisted(() => ({ db: null as PGlite | null, structure: {} as Record<string, { settlementMethod: string | null, measurementMethod: string | null }>, reads: [] as Row[], edition: null as string | null }))
// Även beräkningen av en ny rad måste se utgåvan som transporten skickar till SQL.
vi.mock('@/lib/ediel/reviews/ruleReviewStore', async original => {
  const store = await original<typeof import('@/lib/ediel/reviews/ruleReviewStore')>()
  return { ...store, get RULE_REVIEW_EDITION() { return port.edition ?? store.RULE_REVIEW_EDITION } }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => tableReader(() => port.db!, ['ediel_rule_reviews'])(table) } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: '21660' }) }))
vi.mock('@/lib/ediel/sources/qualifiedCustomerStructure', () => ({ readQualifiedCustomerStructure: async (request: Row) => {
  port.reads.push(request)
  const fields = port.structure[String(request.meteringPointId)]
  return fields ? { status: 'selected', fields, selection: { coverage: { baselineSourceMessageId: uid(700) } } } : { status: 'unavailable', reason: 'dated_structure_owned_period_missing' }
} }))
async function rpc(name: string, args: Row) {
  // Simulera samma byte vid lagringen.
  if (port.edition && name === 'gridex_ediel_rule_review_record_v1') args = { ...args, p_review: { ...args.p_review as Row, ruleEdition: port.edition } }
  const result = await callRpc(port.db!, name, args, SETS)
  // PostgREST ger en lista med funktionens värden för SETOF jsonb.
  if (!SETS.includes(name) || !Array.isArray(result.data)) return result
  const data = result.data.map(row => (row as Row)[name])
  if (injectRejected) {
    const source = data[0] as Row | undefined
    const invalid = name === SETS[0] && source
      ? { ...source, gridOwnerEdielId: '1'.repeat(65) }
      : { companyId: 'Fel längd', customerId: 'Provgränd' }
    data.splice(1, 0, invalid)
  }
  return { ...result, data }
}

import { documentRegulationRecheck } from '@/lib/ediel/operations/regulationSourceReview'
import { EIFS_2025_1_SOURCE } from '@/lib/ediel/rulebook/eifs20251'
import { documentMeteringReview, runMeteringDeadlineReviews } from '@/lib/metering/meteringDeadlineReviews'

// The keys that the database saves for the shares, with synthetic parties.
const SHARES = { L915: '8716867000030:Z04+U82+Z06+Z58+Z01|DDK:77777|DDQ:21660', L916: '8716867000030:Z04+Z83+Z05+Z58+Z01|DDQ:21660',
  L917: '8716867000030:Z04+U85+Z06+Z58+Z04|DDK:77777|DDQ:21660', L918: '8716867000030:Z04+Z86+Z05+Z58+Z04|DDQ:21660' }
const customer = uid(21), foreignCustomer = uid(22), site = uid(25)
const quarterPoint = uid(31), monthlyPoint = uid(32), productionPoint = uid(33), foreignPoint = uid(34), unprovenPoint = uid(35)
const period = (n: number) => uid(100 + n)
const Q = period(1), M = period(2), P = period(3), F = period(4), U = period(5)
let db: PGlite, serial = 1000

beforeAll(async () => {
  db = port.db = await createRuleReviewDb()
  for (const name of ['gridex_normalize_personal_number', 'gridex_normalize_org_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_new_public_resource_reference']) {
    await db.exec(`CREATE FUNCTION public.${name}(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT p $$`)
  }
  await db.exec('CREATE TABLE public.grid_owners (id uuid PRIMARY KEY, ediel_id text); CREATE TABLE public.data_attribution_anomalies (company_id uuid, resolved_at timestamptz);')
  for (const table of ['customer_contracts', 'customer_supply_periods', 'normalized_metering_values', 'meter_reading_series', 'meter_reading_values',
    'ediel_messages', 'inbound_email_messages', 'metering_series_watch', 'supplier_switch_requests']) await db.exec(tableFromSchema(table))
  await db.exec(`ALTER TABLE public.metering_series_watch ADD CONSTRAINT metering_series_watch_unique UNIQUE (company_id, metering_point_id, measurement_day)`)
  // En senare schemafångst har redan migreringens kolumner; provet lägger själv på utgångsläget.
  await db.exec(['preliminary_received_at', 'received_basis', 'received_message_id', 'final_recorded_at']
    .map(name => `ALTER TABLE public.metering_series_watch DROP COLUMN IF EXISTS ${name};`).join('\n'))
  await db.exec(functionFromSchema('gridex_metering_supply_period_match_v1'))
  await db.exec(migration('20261223200000_metering_watch_reception_and_final_value.sql'))
  await db.exec(migration('20261223200400_metering_deadline_reviews.sql'))
  // The part of the area series migration that decides which stored series have a share deadline.
  const area = topLevelStatements(migration('20270120222000_ediel_settlement_area_series.sql')).filter(sql => /^CREATE FUNCTION (?:gridex_utilts_binding\.area_(?:product|series_may_be_share)_v1|pg_temp\.r4456_patch)\(/.test(sql)
    || sql.startsWith("SELECT pg_temp.r4456_patch('public.gridex_metering_series_candidates_v1("))
  expect(area).toHaveLength(4)
  await db.exec(['CREATE SCHEMA gridex_utilts_binding;', ...area].join('\n'))
  await db.exec(migration('20270120422001_received_share_sources.sql'))
  await db.query('INSERT INTO grid_owners VALUES ($1, $2)', [uid(60), '91100'])
  const points: [string, string, string, string][] = [[quarterPoint, companyA, customer, 'consumption'], [monthlyPoint, companyA, customer, 'consumption'],
    [productionPoint, companyA, customer, 'production'], [foreignPoint, companyB, foreignCustomer, 'consumption'], [unprovenPoint, companyA, customer, 'consumption']]
  for (const [index, [id, company, owner, direction]] of points.entries()) {
    await db.query(`INSERT INTO metering_points (id, company_id, customer_id, site_id, metering_point_id, measurement_type, grid_owner_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, company, owner, site, `73599900000000000${index + 1}`, direction, uid(60)])
  }
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  port.reads = []; port.edition = null
  port.structure = {
    [quarterPoint]: { settlementMethod: 'Z32', measurementMethod: 'Z04' }, [monthlyPoint]: { settlementMethod: 'Z31', measurementMethod: 'Z04' },
    [productionPoint]: { settlementMethod: 'Z32', measurementMethod: 'Z04' }, [foreignPoint]: { settlementMethod: 'Z32', measurementMethod: 'Z04' },
  }
  await db.exec('BEGIN')
})
afterEach(async () => { await db.exec('ROLLBACK') })

const supply = (id: string, point: string, startsAt = '2026-10-31T23:00:00Z', extra: Row = {}) => db.query(
  `INSERT INTO customer_supply_periods (id, company_id, customer_id, metering_point_id, start_date, market_start_at, source_process, source_switch_request_id)
   SELECT $1, p.company_id, p.customer_id, p.id, ($3::timestamptz AT TIME ZONE INTERVAL '+01:00')::date, $3, $4, $5 FROM metering_points p WHERE p.id = $2`,
  [id, point, startsAt, extra.process ?? null, extra.switchId ?? null])
async function message(receivedAt: string, extra: { company?: string, code?: string, family?: string, id?: string } = {}) {
  const id = extra.id ?? uid(serial++)
  await db.query(`INSERT INTO ediel_messages (id, company_id, environment, direction, message_family, message_code, sender_ediel_id, message_received_at)
    VALUES ($1,$2,'production','inbound',$3,$4,'91100',$5)`, [id, extra.company ?? companyA, extra.family ?? 'UTILTS', extra.code ?? 'E66', receivedAt])
  return id
}
const values = (point: string, from: string, minutes: number, count: number, source: string, quality: string | null = null, direction = 'consumption') => db.query(
  `INSERT INTO normalized_metering_values (company_id, customer_id, metering_point_id, period_start, period_end, quantity_kwh, quality_status, source_type, source_message_id, direction)
   SELECT p.company_id, p.customer_id, p.id, $2::timestamptz + n * make_interval(mins => $3), $2::timestamptz + (n + 1) * make_interval(mins => $3), 1, $5, 'ediel_utilts', $6, $7
     FROM metering_points p, generate_series(0, $4::int - 1) n WHERE p.id = $1`, [point, from, minutes, count, quality, source, direction])
const control = (day: string, now: string, finalDue: string, company = companyA) => callRpc(db, 'gridex_metering_daily_control_v1',
  { p_company_id: company, p_measurement_day: day, p_final_due_date: finalDue, p_now: now })
const sweep = (now: string, actorUserId: string | null = operatorA) => runMeteringDeadlineReviews({ actorUserId, now: new Date(now) })
const reviews = async (rule: string, company = companyA) => (await db.query<Row>(
  `SELECT id, company_id, rule_id, subject_type, subject_key, status, due_on::text, due_at, outcome, input_refs, documentation, rule_edition
     FROM ediel_rule_reviews WHERE rule_id = $1 AND company_id = $2 AND subject_type <> 'supply_settlement_class' ORDER BY first_reviewed_at, subject_key`, [rule, company])).rows
const document = async (rule: string, documentation: Row, now: string, actor = operatorA, company = companyA) => {
  const [review] = await reviews(rule)
  return documentMeteringReview({ companyId: company, actorUserId: actor, now: new Date(now), documentation,
    review: review as { id: string, company_id: string, rule_id: string, subject_type: string, subject_key: string } })
}
const test = (name: string, run: () => Promise<void>) => it(name, run, 30_000)

describe('klass per leverans', () => {
  test('117 felaktiga kandidater i alla fem köerna stoppar bara sin egen prövning', async () => {
    await supply(Q, quarterPoint)
    await supply(U, unprovenPoint)
    const alarm = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      injectRejected = true
      expect(await sweep('2027-01-10T04:00:00Z')).toMatchObject({ classified: 2, failed: 5 })
      expect(alarm.mock.calls).toEqual(SETS.map(list => ['gridex_list_rows_rejected', {
        list, rejected: 1, total: list === SETS[0] ? 3 : expect.any(Number),
      }]))
      expect((await db.query('SELECT subject_key, status FROM ediel_rule_reviews ORDER BY subject_key')).rows)
        .toEqual([{ subject_key: Q, status: 'observed' }, { subject_key: U, status: 'action_required' }])
    } finally { injectRejected = false; alarm.mockRestore() }
  })

  // r4456: 15.5
  test('loggar endast fast text vid fel i ett enskilt objekt', async () => {
    await supply(Q, quarterPoint)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { supabaseService } = await import('@/lib/supabase/service')
    const original = supabaseService.rpc
    const failure = vi.spyOn(supabaseService, 'rpc').mockImplementation((name, args) => {
      if (name === 'gridex_ediel_rule_review_record_v1') throw new Error('19000101 Provgränd UNB+')
      return original(name, args)
    })
    try {
      expect(await sweep('2027-01-10T04:00:00Z')).toMatchObject({ classified: 1, failed: 1 })
      expect(warn).toHaveBeenCalledOnce()
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/19000101|Provgränd|UNB\+/)
    } finally { warn.mockRestore(); failure.mockRestore() }
  })

  test('styrks ur daterat underlag och en ostyrkt punkt blir en fråga till en person', async () => {
    await supply(Q, quarterPoint); await supply(U, unprovenPoint)
    expect(await sweep('2027-01-10T04:00:00Z')).toMatchObject({ classified: 2, failed: 0 })
    const { rows } = await db.query<Row>(`SELECT subject_key, status, outcome FROM ediel_rule_reviews ORDER BY subject_key`)
    expect(rows).toMatchObject([
      { subject_key: Q, status: 'observed', outcome: { kind: 'daily_withdrawal_quarter', settlementMethod: 'Z32', canSend: false } },
      { subject_key: U, status: 'action_required', outcome: { kind: null, result: 'settlement_method_not_proven', reason: 'dated_structure_owned_period_missing' } },
    ])
    // Högst en läsning per dygn och leverans. Databasens klocka är inte den här testtiden.
    await db.exec(`UPDATE ediel_rule_reviews SET last_reviewed_at = '2027-01-10T04:00:00Z'`)
    await sweep('2027-01-11T03:59:59Z')
    expect(port.reads).toHaveLength(2)
    await sweep('2027-01-11T04:00:01Z')
    expect(port.reads).toHaveLength(4)
  })
  test('utan konfigurerat jobbkonto läses ingen struktur och det syns i resultatet', async () => {
    await supply(Q, quarterPoint)
    expect(await sweep('2027-01-10T04:00:00Z', null)).toMatchObject({ classified: 0, configurationBlocked: true })
  })

  // Dygns-, månads- och startfrågorna läser klassen ur utfallet, även när prövningen är avgjord. En avgjord
  // klass måste därför följa ändrade fakta också när den aktiva utgåvan är en annan än radens.
  const klass = async () => (await db.query<Row>(`SELECT id, status, outcome, input_refs, resolution, rule_edition FROM ediel_rule_reviews WHERE subject_type = 'supply_settlement_class'`)).rows[0]
  async function decidedUnprovenClass() {
    port.structure[unprovenPoint] = { settlementMethod: null, measurementMethod: null }
    await supply(U, unprovenPoint)
    await sweep('2027-01-03T04:00:00Z')
    const { id } = await klass()
    expect((await callRpc(db, 'gridex_ediel_rule_review_act_v1', { p_company_id: companyA, p_actor_user_id: operatorA, p_review_id: id, p_action: 'resolve', p_input: { note: 'Klart.' } })).error).toBeNull()
    const decided = await klass()
    expect(decided).toMatchObject({ status: 'resolved', outcome: { kind: null, result: 'settlement_method_not_proven' }, rule_edition: expect.stringMatching(/^R44\.3:/) })
    // Klassen prövas högst en gång per dygn. Databasens klocka är inte testtiden.
    await db.exec(`UPDATE ediel_rule_reviews SET last_reviewed_at = '2027-01-03T04:00:00Z'`)
    port.edition = 'R44.5.6:d139bf090d2c9c25'
    return decided
  }
  it.each([
    ['en strukturuppgift ger avräknings- och mätmetoden', 'M02', 'daily_withdrawal_quarter', async () => { port.structure[unprovenPoint] = { settlementMethod: 'Z32', measurementMethod: 'Z04' } }],
    ['mätpunkten rättas till produktion', 'M01', 'production', async () => { await db.query(`UPDATE metering_points SET measurement_type = 'production' WHERE id = $1`, [unprovenPoint]) }],
  ] as const)('en avgjord klass följer nya fakta efter ett utgåvebyte: %s', async (_name, rule, kind, change) => {
    const decided = await decidedUnprovenClass()
    await change()
    await control('2027-01-04', '2027-01-05T03:25:00Z', '2027-01-18')
    expect(await sweep('2027-01-05T09:00:00Z')).toMatchObject({ classified: 1, failed: 0 })
    // Samma källreferenser, nytt utfall. Beslutet och utgåvan står kvar.
    expect(await klass()).toMatchObject({ status: 'resolved', resolution: 'Klart.', input_refs: decided.input_refs, outcome: { kind }, rule_edition: decided.rule_edition })
    // Det försenade dygnet får sin bevakning.
    expect(await reviews(rule)).toMatchObject([{ status: 'late', outcome: { rule, result: 'missing' }, rule_edition: port.edition }])
  }, 30_000)
  test('en avgjord klass med samma fakta rörs inte av ett utgåvebyte', async () => {
    const decided = await decidedUnprovenClass()
    expect(await sweep('2027-01-05T09:00:00Z')).toMatchObject({ classified: 1, failed: 0 })
    expect(await klass()).toEqual(decided)
    expect((await db.query('SELECT event_type FROM ediel_rule_review_events WHERE review_id = $1 ORDER BY created_at', [decided.id])).rows).toEqual([{ event_type: 'created' }, { event_type: 'resolved' }])
  })
})

describe('M01, M02 och M04–M06 per mätdygn', () => {
  const day = '2027-01-04'
  test('kvartsmätt uttag och produktion bedöms mot kl. 09.00 med sin egen regel', async () => {
    await supply(Q, quarterPoint); await supply(P, productionPoint)
    await control(day, '2027-01-05T03:25:00Z', '2027-01-18')
    await sweep('2027-01-05T07:59:59Z')
    expect([...await reviews('M01'), ...await reviews('M02')]).toEqual([])
    await sweep('2027-01-05T08:00:00.001Z')
    expect(await reviews('M02')).toMatchObject([{ status: 'late', due_at: new Date('2027-01-05T08:00:00Z'), outcome: { rule: 'M02', result: 'missing', final: false, canSend: false }, rule_edition: expect.stringMatching(/^R44\.3:/) }])
    expect(await reviews('M01')).toMatchObject([{ status: 'late', outcome: { rule: 'M01' } }])
    const source = await message('2027-01-05T10:30:00.5Z')
    await values(quarterPoint, '2027-01-03T23:00:00Z', 15, 96, source)
    await control('2027-01-05', '2027-01-06T03:25:00Z', '2027-01-18')
    await sweep('2027-01-06T04:00:00Z')
    expect((await reviews('M02'))[0]).toMatchObject({ status: 'observed', outcome: { result: 'late', final: true }, input_refs: { receivedMessageId: source } })
    // Omkörning ger inga dubbletter och inga nya händelser för det slutprövade dygnet.
    const events = async () => (await db.query('SELECT id FROM ediel_rule_review_events')).rows.length
    const before = await events()
    await sweep('2027-01-06T04:05:00Z')
    expect(await events()).toBe(before)
  })

  test('M04 räknas från nätföretagets uppgift om tillgänglighet och julafton är ingen vardag (A28)', async () => {
    await supply(Q, quarterPoint)
    await control('2026-12-21', '2026-12-22T03:25:00Z', '2027-01-04')
    await sweep('2026-12-22T09:00:00Z')
    expect(await reviews('M04')).toEqual([])
    await values(quarterPoint, '2026-12-20T23:00:00Z', 15, 96, await message('2026-12-28T12:00:00Z'))
    await control('2026-12-27', '2026-12-28T13:00:00Z', '2027-01-08')
    await document('M02', { availableOn: '2026-12-23', reference: 'nat-besked-1' }, '2026-12-28T13:05:00Z')
    expect(await reviews('M04')).toMatchObject([{ due_on: '2026-12-28', status: 'observed', outcome: { result: 'on_time', calendar: 'K05' }, input_refs: { reference: 'nat-besked-1', availableOn: '2026-12-23' } }])
  })

  test('M05/M06: utan uppgift om besök och säkring blir det en fråga; styrkt uppgift ger individuell dag', async () => {
    await supply(Q, quarterPoint)
    await values(quarterPoint, '2026-12-31T23:00:00Z', 15, 96, await message('2027-01-02T07:00:00Z'), '21')
    await control('2027-01-01', '2027-01-02T03:25:00Z', '2027-01-13')
    await control('2027-01-13', '2027-01-14T03:25:00Z', '2027-01-25')
    await sweep('2027-01-14T04:00:00Z')
    expect(await reviews('M05')).toMatchObject([{ status: 'action_required', due_on: null, outcome: { result: 'visit_and_fuse_missing', evidence: 'missing' } }])
    const watch = async () => (await db.query<Row>(`SELECT status, final_due_date::text FROM metering_series_watch WHERE measurement_day = '2027-01-01'`)).rows[0]
    expect(await watch()).toEqual({ status: 'forsenad', final_due_date: '2027-01-13' })
    // 64 A ger M05 och samma dag som förut.
    await db.exec('SAVEPOINT fuse')
    await document('M05', { visit: true, fuse: 64, reference: 'nat-besked-2' }, '2027-01-14T05:00:00Z')
    expect(await reviews('M05')).toMatchObject([{ due_on: '2027-01-13', status: 'late', outcome: { rule: 'M05', result: 'missing', evidence: 'documented' } }])
    expect(await watch()).toEqual({ status: 'forsenad', final_due_date: '2027-01-13' })
    await db.exec('ROLLBACK TO fuse')
    await document('M05', { visit: true, fuse: 63, reference: 'nat-besked-2' }, '2027-01-14T05:00:00Z')
    expect(await reviews('M05')).toMatchObject([{ due_on: '2027-02-01', status: 'watch', outcome: { rule: 'M06', nominalDate: '2027-01-31', result: 'pending' } }])
    expect(await watch()).toEqual({ status: 'efterlys', final_due_date: '2027-02-01' })
    // Kvalitet 21 räcker inte; slutrevisionen avslutar bevakningen och prövningen.
    await control('2027-01-14', '2027-01-15T03:25:00Z', '2027-01-26')
    expect((await watch()).status).toBe('preliminar')
    await db.exec(`UPDATE normalized_metering_values SET revision_status = 'replaced', status = 'replaced'`)
    await values(quarterPoint, '2026-12-31T23:00:00Z', 15, 96, await message('2027-02-01T22:59:59Z'), '56')
    await control('2027-02-01', '2027-02-02T03:25:00Z', '2027-02-15')
    await sweep('2027-02-02T04:00:00Z')
    expect((await reviews('M05')).find(row => row.due_on === '2027-02-01')).toMatchObject({ status: 'observed', outcome: { rule: 'M06', result: 'on_time', final: true } })
  })

  test('ett annat bolag kan inte dokumentera och får bara sina egna prövningar', async () => {
    await supply(Q, quarterPoint); await supply(F, foreignPoint)
    await control(day, '2027-01-05T03:25:00Z', '2027-01-18')
    await control(day, '2027-01-05T03:25:00Z', '2027-01-18', companyB)
    await sweep('2027-01-05T09:00:00Z')
    expect(await reviews('M02')).toHaveLength(1)
    expect(await reviews('M02', companyB)).toMatchObject([{ company_id: companyB }])
    await expect(document('M02', { availableOn: day, reference: 'x' }, '2027-01-05T09:00:00Z', operatorB, companyB)).rejects.toThrow('ediel_rule_review_not_found')
    await expect(document('M02', { availableOn: day, reference: 'x' }, '2027-01-05T09:00:00Z', operatorB)).rejects.toMatchObject({ message: 'ediel_rule_review_forbidden' })
    const visible = await asUser(db, operatorB, async () => (await db.query('SELECT DISTINCT company_id FROM ediel_rule_reviews')).rows)
    expect(visible).toEqual([{ company_id: companyB }])
  })
})

describe('M03 och M07 per leveransmånad', () => {
  const month = (source: string) => values(monthlyPoint, '2026-11-30T23:00:00Z', 44_640, 1, source)
  test('december 2026 ska rapporteras senast 11 januari 2027 (K05)', async () => {
    await supply(M, monthlyPoint)
    await sweep('2027-01-05T04:00:00Z')
    const december = async () => (await reviews('M03')).find(row => row.subject_key === `${M}:2026-12`)
    expect(await december()).toMatchObject({ status: 'watch', due_on: '2027-01-11', outcome: { reading: 'missing', calendar: 'K05', result: 'pending', status: 'investigate' } })
    await sweep('2027-01-12T04:00:00Z')
    expect(await december()).toMatchObject({ status: 'late', outcome: { result: 'missing' } })
    await month(await message('2027-01-12T09:00:00Z'))
    await sweep('2027-01-13T04:00:00Z')
    expect(await december()).toMatchObject({ status: 'observed', outcome: { result: 'late', reading: 'actual', final: true } })
  })
  test('M07 tar första senare tillfället i nätföretagets fullständiga kalender', async () => {
    await supply(M, monthlyPoint, '2026-11-30T23:00:00Z')
    await sweep('2027-01-12T04:00:00Z')
    const facts = { reading: null, missedAt: '2027-01-11T09:00:00+01:00', occasions: ['2027-03-05T09:00:00+01:00', '2027-02-05T09:00:00+01:00'], reference: 'nat-kalender' }
    await document('M03', { ...facts, calendarComplete: false }, '2027-01-12T05:00:00Z')
    expect(await reviews('M07')).toMatchObject([{ status: 'action_required', outcome: { result: 'calendar_incomplete' } }])
    await document('M03', { ...facts, calendarComplete: true }, '2027-01-12T06:00:00Z')
    expect(await reviews('M07')).toMatchObject([{ status: 'watch', due_at: new Date('2027-02-05T08:00:00Z') }])
  })
  test('avvikande avläsning behåller dagen och utreds', async () => {
    await supply(M, monthlyPoint, '2026-11-30T23:00:00Z')
    await sweep('2027-01-05T04:00:00Z')
    await document('M03', { reading: 'disconnected', missedAt: null, occasions: [], calendarComplete: false, reference: 'nat-1' }, '2027-01-05T05:00:00Z')
    expect(await reviews('M03')).toMatchObject([{ status: 'action_required', due_on: '2027-01-11', outcome: { reading: 'disconnected' } }])
  })
})

describe('M09 och M10 vid leveransstart', () => {
  const forecast = async (from: string, to: string, receivedAt: string, point = '735999000000000002') => {
    const id = uid(serial++)
    await db.query(`INSERT INTO meter_reading_series (id, company_id, source_ediel_message_id, external_metering_point_id, period_start, period_end, dedupe_key, message_code, series_kind)
      VALUES ($1,$2,$3,$4,$5,$6,gen_random_uuid()::text,'S02','forecast')`, [id, companyA, await message(receivedAt, { code: 'S02' }), point, from, to])
    return id
  }
  // Ett byte gäller kundens mätpunkt och anläggning och bär det egna bolagets namn (NOT NULL i produktionen).
  const switchCase = async (variant: string, point = monthlyPoint) => {
    const id = uid(serial++)
    await db.query(`INSERT INTO supplier_switch_requests (id, company_id, z03_variant, customer_id, site_id, metering_point_id, incoming_supplier_name)
      SELECT $1,$2,$3,p.customer_id,p.site_id,p.id,'Syntetisk Elhandel AB' FROM metering_points p WHERE p.id = $4`, [id, companyA, variant, point])
    return id
  }
  const start = '2027-01-03T23:00:00Z' // 4 januari 2027 i fast UTC+1
  test('M09: prognos för tolv månader senast tre kalenderdagar före övertagandet', async () => {
    await supply(M, monthlyPoint, start, { switchId: await switchCase('L') })
    await sweep('2027-01-01T20:00:00Z')
    expect(await reviews('M09')).toMatchObject([{ status: 'watch', due_on: '2027-01-01', outcome: { months: 12, result: 'pending' } }])
    // Elva månader räcker inte.
    const first = await forecast(start, '2027-12-03T23:00:00Z', '2027-01-01T10:00:00Z')
    await sweep('2027-01-02T04:00:00Z')
    expect(await reviews('M09')).toMatchObject([{ status: 'late', outcome: { result: 'missing' } }])
    const second = await forecast('2027-12-03T23:00:00Z', '2028-01-03T23:00:00Z', '2027-01-02T10:00:00Z')
    await sweep('2027-01-03T04:00:00Z')
    expect(await reviews('M09')).toMatchObject([{ status: 'observed', outcome: { result: 'late', final: true }, input_refs: { forecastSeries: [first, second].sort() } }])
    expect(await reviews('M10')).toEqual([])
  })
  test('M10: fjärde vardagen efter påbörjad leverans, även för anvisad leverans', async () => {
    await supply(M, monthlyPoint, '2026-12-29T23:00:00Z', { process: 'assigned_supply' })
    await forecast('2026-12-29T23:00:00Z', '2027-12-29T23:00:00Z', '2027-01-08T10:00:00Z')
    await sweep('2027-01-09T04:00:00Z')
    expect(await reviews('M10')).toMatchObject([{ due_on: '2027-01-08', status: 'observed', outcome: { result: 'on_time', calendar: 'K05' } }])
  })
  test('oklar startgrund ger ingen gissad frist', async () => {
    await supply(M, monthlyPoint, start)
    await sweep('2027-01-05T04:00:00Z')
    expect(await reviews('M09')).toMatchObject([{ status: 'action_required', due_on: null, outcome: { result: 'start_kind_not_proven' } }])
  })
})

describe('M11–M13 när andelstal tas emot', () => {
  const shares = async (code: 'S03' | 'E31', product: string | null, from: string, receivedAt: string, extra: { version?: number, previous?: string } = {}) => {
    const id = uid(serial++)
    await db.query(`INSERT INTO meter_reading_series (id, company_id, source_ediel_message_id, grid_area_id, period_start, period_end, dedupe_key, message_code, series_kind, product_id, version_no, supersedes_series_id)
      VALUES ($1,$2,$3,'AAA',$4,$4::timestamptz + interval '1 month',gen_random_uuid()::text,$5,'aggregate',$6,$7,$8)`,
    [id, companyA, await message(receivedAt, { code }), from, code, product, extra.version ?? 1, extra.previous ?? null])
    return id
  }
  const january = '2026-12-31T23:00:00Z', december = '2027-11-30T23:00:00Z'
  test('förbrukning och förlust prövas var för sig', async () => {
    await shares('S03', SHARES.L915, january, '2026-12-24T22:59:59Z')
    await shares('S03', SHARES.L916, january, '2026-12-24T23:00:00Z')
    await shares('E31', SHARES.L917, december, '2028-02-29T22:00:00Z')
    await shares('E31', SHARES.L918, december, '2028-03-01T00:00:00Z')
    await sweep('2028-03-02T04:00:00Z')
    expect((await reviews('M11')).map(row => [(row.outcome as Row).category, row.due_on, (row.outcome as Row).result]).sort()).toEqual([
      ['consumption', '2026-12-24', 'on_time'], ['loss', '2026-12-24', 'late']])
    expect((await reviews('M12')).map(row => [(row.outcome as Row).category, row.due_on, (row.outcome as Row).result]).sort()).toEqual([
      ['consumption', '2028-02-29', 'on_time'], ['loss', '2028-02-29', 'late']])
  })
  // r4456: SV.05, SV.06
  test('S08, CONTRL och utgående original är inte mottagna andelstal', async () => {
    for (const [family, code, direction] of [['UTILTS', 'S08', 'inbound'], ['CONTRL', 'CONTRL', 'inbound'], ['UTILTS', 'S03', 'outbound']]) {
      const id = await shares('S03', SHARES.L915, january, '2026-12-20T10:00:00Z')
      await db.query(`UPDATE ediel_messages SET message_family=$1, message_code=$2, direction=$3
        WHERE id=(SELECT source_ediel_message_id FROM meter_reading_series WHERE id=$4)`, [family, code, direction, id])
    }
    await sweep('2026-12-21T04:00:00Z')
    expect(await reviews('M11')).toEqual([])
  })
  test('äldre urval som lämnar områdessummor och E31-T ger inga falska ärenden', async () => {
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_utilts_binding.area_series_may_be_share_v1(p_product_id text, p_message text)
      RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true'`)
    await shares('S03', '8716867000030:Z04+Z84+Z02+Z58+Z01', january, '2026-12-20T10:00:00Z')
    await shares('E31', SHARES.L917 + '|T', december, '2028-02-20T10:00:00Z')
    expect(await sweep('2028-03-02T04:00:00Z')).toMatchObject({ failed: 0 })
    expect(await reviews('M11')).toEqual([])
    expect(await reviews('M12')).toEqual([])
  })
  test('okänd produkt gissas inte', async () => {
    await shares('S03', null, january, '2026-12-20T10:00:00Z')
    await sweep('2026-12-21T04:00:00Z')
    expect(await reviews('M11')).toMatchObject([{ status: 'action_required', outcome: { result: 'share_category_not_proven' } }])
  })
  test('M13: rättad E31 behöver nätföretagets tid för den preliminära beräkningen', async () => {
    const first = await shares('E31', SHARES.L917, december, '2028-02-20T10:00:00Z')
    const corrected = await shares('E31', SHARES.L917, december, '2028-11-02T08:00:00Z', { version: 2, previous: first })
    await sweep('2028-11-02T09:00:00Z')
    const row = async () => (await reviews('M13'))[0]
    expect(await row()).toMatchObject({ subject_key: corrected, status: 'action_required', outcome: { result: 'preliminary_calculation_time_missing', target: '2028-12' }, input_refs: { previousSeriesId: first } })
    await db.exec('SAVEPOINT fact')
    await document('M13', { preliminaryAt: '2028-11-02T08:00:00Z', reference: 'nat-1' }, '2028-11-03T09:00:00Z')
    expect(await row()).toMatchObject({ status: 'action_required', outcome: { result: 'not_before_preliminary_calculation' } })
    await db.exec('ROLLBACK TO fact')
    await document('M13', { preliminaryAt: '2028-11-02T08:00:00.000001Z', reference: 'nat-1' }, '2028-11-03T09:00:00Z')
    expect(await row()).toMatchObject({ status: 'observed', outcome: { result: 'on_time', status: 'immediate' } })
  })
})

describe('M08 per serie och revisionspar', () => {
  const start = '2027-02-25T23:00:00Z', end = '2027-02-26T23:00:00Z'
  async function revision(quality: string, changed: number, company = companyA, point = quarterPoint) {
    const old = uid(serial++), next = uid(serial++)
    const oldMessage = await message('2027-02-27T06:00:00Z', { company }), newMessage = await message('2027-03-10T06:00:00Z', { company })
    for (const [id, source, version, previous] of [[old, oldMessage, 1, null], [next, newMessage, 2, old]] as const) {
      await db.query(`INSERT INTO meter_reading_series (id, company_id, metering_point_id, source_ediel_message_id, external_metering_point_id, period_start, period_end, dedupe_key, message_code, version_no,
          supersedes_series_id, is_current, source_transaction_reference, created_at) VALUES ($1,$2,$3,$4,'735999000000000001',$5,$6,gen_random_uuid()::text,'E66',$7,$8,$9,$10,'2027-03-10T06:00:00Z')`,
      [id, company, point, source, start, end, version, previous, version === 2, 'TX-' + version])
      await db.query(`INSERT INTO meter_reading_values (company_id, series_id, quantity, quality, source_order, qualifier) VALUES ($1,$2,1,$3,1,'136'), ($1,$2,$4,$3,2,'136')`,
        [company, id, version === 1 ? quality : '56', version === 1 ? 2 : 2 + changed])
    }
    return { old, next, newMessage }
  }
  const facts = (report: string | null, patch: Row = {}) => ({ detectedOn: '2027-02-27', reviewOn: '2027-03-17', rationale: 'kontrollmätaren behöver läsas av', cause: 'mätarfel',
    energy: { amount: 1, unit: 'kWh', basis: 'measured', methodReference: null }, from: null, until: null, affected: ['elhandlaren'], reportMessageId: report, ...patch })

  test('en rättelse av ett fastställt värde ger ett ärende med rättelsereferensen ur databasen', async () => {
    const pair = await revision('unknown', 3)
    await sweep('2027-03-10T09:00:00Z')
    expect(await reviews('M08')).toMatchObject([{ subject_key: pair.next, status: 'action_required', due_on: null,
      input_refs: { seriesId: pair.next, previousSeriesId: pair.old, correctionReference: `${pair.newMessage}:TX-2`, reportMessageId: null },
      outcome: { result: 'detection_date_missing', canSend: false } }])
    expect(await sweep('2027-03-10T09:05:00Z')).toMatchObject({ changed: 0 })
    expect(await reviews('M08')).toHaveLength(1)
  })
  test('ersatt preliminärt värde och oförändrat värde är ingen rättelse', async () => {
    await revision('21', 3); await revision('unknown', 0)
    await sweep('2027-03-10T09:00:00Z')
    expect(await reviews('M08')).toEqual([])
  })
  test('råddatum och individuell dag hålls isär och varje saknad referens syns för sig', async () => {
    await revision('unknown', 3)
    const report = await message('2027-03-11T08:00:00Z')
    await sweep('2027-03-10T09:00:00Z')
    await document('M08', facts(null), '2027-03-11T09:00:00Z')
    expect(await reviews('M08')).toMatchObject([{ status: 'action_required', due_on: '2027-03-17', outcome: { advisoryDate: '2027-03-13', missing: ['reportReference'], result: 'documentation_missing' } }])
    // Databasens now() är låst till provtransaktionens start. Den simulerade
    // dokumentationen gjordes 11 mars, mer än ett dygn före nästa svep.
    await db.query("UPDATE ediel_rule_reviews SET last_reviewed_at='2027-03-11T09:00:00Z' WHERE rule_id='M08' AND company_id=$1", [companyA])
    // Den individuella dagen passerar utan redovisning. Ingen sanktion, bara en öppen uppgift.
    await sweep('2027-03-18T09:00:00Z')
    expect(await reviews('M08')).toMatchObject([{ status: 'late', outcome: { missing: ['reportReference'] } }])
    await document('M08', facts(report), '2027-03-18T10:00:00Z')
    expect(await reviews('M08')).toMatchObject([{ status: 'observed', outcome: { missing: [], result: 'documented', final: true }, input_refs: { reportMessageId: report } }])
    expect(await sweep('2027-03-20T10:00:00Z')).toMatchObject({ changed: 0 })
  })
  test('redovisningen måste vara ett sparat meddelande i samma bolag', async () => {
    await revision('unknown', 3)
    await sweep('2027-03-10T09:00:00Z')
    const foreign = await message('2027-03-11T08:00:00Z', { company: companyB })
    await expect(document('M08', facts(foreign), '2027-03-11T09:00:00Z')).rejects.toThrow('metering_error_report_not_in_company')
    expect((await reviews('M08'))[0].documentation).toEqual({})
  })
  test('mätvärden, serier och bevakning ändras aldrig av prövningen', async () => {
    await revision('unknown', 3)
    const snapshot = async () => (await db.query(`SELECT (SELECT jsonb_agg(s ORDER BY s.id) FROM meter_reading_series s) AS series, (SELECT jsonb_agg(v ORDER BY v.id) FROM meter_reading_values v) AS reading`)).rows[0]
    const before = await snapshot()
    await sweep('2027-03-10T09:00:00Z')
    await document('M08', facts(null), '2027-03-11T09:00:00Z')
    expect(await snapshot()).toEqual(before)
  })
})

describe('J12: EIFS 2025:1 när Ei:s föreskriftsrätt övergår den 1 januari 2027', () => {
  const regulation = (section: string) => ({ designation: 'EIFS 2025:1', section, sha256: EIFS_2025_1_SOURCE.sha256 })
  const checked = { checkedAt: '2027-01-05T08:00:00Z', reference: 'Ei:s register 2027-01-04', transfer: 'Ei:s sida Föreskrifter el', applicable: true, amendment: 'none' }
  const recheck = async (patch: Row, now = '2027-01-05T09:30:00Z') => {
    const [review] = await reviews('J12')
    return documentRegulationRecheck({ companyId: companyA, actorUserId: operatorA, now: new Date(now), documentation: { ...checked, ...patch },
      review: { ...review, environment: 'production' } as unknown as Parameters<typeof documentRegulationRecheck>[0]['review'] })
  }
  const day = async (rule: string, subjectDay: string) => (await db.query<Row>(`SELECT r.status, r.due_at, r.outcome, r.input_refs FROM ediel_rule_reviews r
    JOIN metering_series_watch w ON w.id::text = r.subject_key WHERE r.rule_id = $1 AND w.measurement_day = $2 AND r.company_id = $3`, [rule, subjectDay, companyA])).rows[0]

  test('gränsen är svensk midnatt: före den begärs ingen kontroll, från den begärs en och reglerna gäller', async () => {
    await supply(Q, quarterPoint)
    await control('2026-12-29', '2026-12-30T03:25:00Z', '2027-01-11')
    await sweep('2026-12-31T22:59:59.999Z')
    expect(await reviews('J12')).toEqual([])
    expect(await day('M02', '2026-12-29')).toMatchObject({ status: 'late', outcome: { result: 'missing' }, input_refs: { regulation: regulation('7 kap. 4 §') } })
    await sweep('2026-12-31T23:00:00Z')
    expect(await reviews('J12')).toMatchObject([{ status: 'action_required', due_on: null, subject_key: 'EIFS 2025:1:production',
      outcome: { result: 'regulation_recheck_due', decision: 'continue_review', rulesSelected: true, canSend: false },
      input_refs: { sourceSha256: '492066416bea739ba15e291a060b882b2add85cb6b53e377f45b43a533d4c4ce', transferFrom: '2027-01-01', registerDate: '2026-11-13', recheck: null } }])
    expect(await day('M02', '2026-12-29')).toMatchObject({ status: 'late', due_at: new Date('2026-12-30T08:00:00Z') })
    // Omkörning ger ingen ny händelse.
    const events = async () => (await db.query('SELECT id FROM ediel_rule_review_events')).rows.length
    const before = await events()
    await sweep('2026-12-31T23:05:00Z')
    expect(await events()).toBe(before)
  })

  test('en beslutad ändring håller mätperioder från årsskiftet men inte äldre, tills en ny kontroll styrker lydelsen', async () => {
    await supply(Q, quarterPoint)
    await control('2026-12-31', '2027-01-01T03:25:00Z', '2027-01-12')
    await control('2027-01-01', '2027-01-02T03:25:00Z', '2027-01-13')
    await sweep('2027-01-05T09:00:00Z')
    expect(await day('M02', '2027-01-01')).toMatchObject({ status: 'late', outcome: { result: 'missing' } })
    expect(await recheck({ amendment: 'decided' })).toMatchObject({ status: 'action_required' })
    expect(await reviews('J12')).toMatchObject([{ outcome: { result: 'regulation_not_proven', decision: 'held', rulesSelected: false } }])
    await sweep('2027-01-05T10:00:00Z')
    expect(await day('M02', '2027-01-01')).toMatchObject({ status: 'action_required', due_at: null, outcome: { result: 'regulation_source_held', regulationHeld: true, final: false, status: 'investigate' } })
    expect(await day('M02', '2026-12-31')).toMatchObject({ status: 'late', due_at: new Date('2027-01-01T08:00:00Z'), outcome: { result: 'missing' } })
    // Ett mottaget värde ger inget "i tid" eller "sent" utan styrkt föreskrift.
    await values(quarterPoint, '2026-12-31T23:00:00Z', 15, 96, await message('2027-01-05T10:30:00Z'))
    await control('2027-01-05', '2027-01-06T03:25:00Z', '2027-01-18')
    await sweep('2027-01-06T04:00:00Z')
    expect(await day('M02', '2027-01-01')).toMatchObject({ status: 'action_required', outcome: { result: 'regulation_source_held' } })
    expect(await recheck({ checkedAt: '2027-01-06T08:00:00Z' }, '2027-01-06T08:30:00Z')).toMatchObject({ status: 'observed' })
    await sweep('2027-01-06T09:00:00Z')
    expect(await day('M02', '2027-01-01')).toMatchObject({ status: 'observed', outcome: { result: 'late', final: true } })
    expect((await day('M02', '2027-01-01'))!.outcome).not.toHaveProperty('regulationHeld')
  })

  test('ett bolags kontroll styr bara det bolagets regelval', async () => {
    await supply(Q, quarterPoint); await supply(F, foreignPoint)
    for (const company of [companyA, companyB]) await control('2027-01-04', '2027-01-05T03:25:00Z', '2027-01-18', company)
    await sweep('2027-01-05T09:00:00Z')
    await recheck({ amendment: 'unknown' })
    await sweep('2027-01-05T10:00:00Z')
    expect(await reviews('M02')).toMatchObject([{ outcome: { result: 'regulation_source_held' } }])
    expect(await reviews('M02', companyB)).toMatchObject([{ status: 'late', outcome: { result: 'missing' } }])
    expect(await reviews('J12', companyB)).toMatchObject([{ outcome: { result: 'regulation_recheck_due' } }])
  })

  test('andelstal och rättelser hålls på samma sätt', async () => {
    const insert = async (code: string, from: string, extra: { product?: string, previous?: string, values?: number } = {}) => {
      const id = uid(serial++)
      await db.query(`INSERT INTO meter_reading_series (id, company_id, source_ediel_message_id, grid_area_id, external_metering_point_id, metering_point_id, period_start, period_end, dedupe_key, message_code, series_kind, product_id, version_no, supersedes_series_id, created_at)
        VALUES ($1,$2,$3,'AAA','735999000000000001',$4,$5,$5::timestamptz + interval '1 day',gen_random_uuid()::text,$6,'aggregate',$7,$8,$9,'2027-01-05T06:00:00Z')`,
      [id, companyA, await message('2027-01-05T06:00:00Z', { code }), quarterPoint, from, code, extra.product ?? null, extra.previous ? 2 : 1, extra.previous ?? null])
      if (extra.values) await db.query(`INSERT INTO meter_reading_values (company_id, series_id, quantity, quality, source_order, qualifier) VALUES ($1,$2,$3,'56',1,'136')`, [companyA, id, extra.values])
      return id
    }
    await supply(Q, quarterPoint)
    await control('2027-01-04', '2027-01-05T03:25:00Z', '2027-01-18')
    await sweep('2027-01-05T09:00:00Z')
    await recheck({ applicable: false })
    const february = await insert('S03', '2027-01-31T23:00:00Z', { product: SHARES.L915 })
    const old = await insert('E66', '2027-01-01T23:00:00Z', { values: 1 })
    const corrected = await insert('E66', '2027-01-01T23:00:00Z', { values: 2, previous: old })
    await sweep('2027-01-05T10:00:00Z')
    expect(await reviews('M11')).toMatchObject([{ subject_key: february, status: 'action_required', outcome: { result: 'regulation_source_held' }, input_refs: { regulation: regulation('9 kap. 2 och 3 §§') } }])
    expect(await reviews('M08')).toMatchObject([{ subject_key: corrected, status: 'action_required', outcome: { result: 'regulation_source_held' }, input_refs: { regulation: regulation('7 kap. 9 §') } }])
  })
})
