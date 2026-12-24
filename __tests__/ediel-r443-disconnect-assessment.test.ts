// r4456: C04, C08
// r443: C01, C05, C02, C06, C03, C04, C07, C08
// R44.3 rad 98 (C02, EL 11 kap. 2 §) och 102 (C06, L 16 kap. 2 §). Den dokumenterade
// bedömningen (väsentlighet, skälig tid, rättelse, varning, skaderisk, uppmaningens dag)
// och betalningsuppmaningens egna bevis registreras av en behörig användare genom
// API-rutten och styr den ordinarie Z08H-kön och sändningskontrollen. Migreringarna
// 20261222200000, 200100 och 200400 körs i PGlite; bara behörighetsvakten, den nativa
// kvalificerings-RPC:n och routningen efter den rättsliga spärren är testersättningar.
import { seedDisconnectionReviewScope } from './helpers/disconnectionReviewScope'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DISCONNECTION_FRESHNESS_TABLES_SQL } from './helpers/disconnectionFreshnessTables'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, rpcOverride: null as null | ((name: string, args: Row) => unknown) }))

// Liten PostgREST-ersättare: from().select().eq().is().order().limit().maybeSingle()/update() mot PGlite.
function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let mode: 'select' | 'update' | 'insert' = 'select'
  let patch: Row = {}
  let columns = '*'
  let single = false
  let limit: number | null = null
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'is') return `${col} IS NULL`
      if (op === 'in') { params.push(value); return `${col} = ANY($${params.length})` }
      if (op === 'gt') { params.push(value); return `${col} > $${params.length}` }
      if (op === 'gte') { params.push(value); return `${col} >= $${params.length}` }
      params.push(value); return `${col} = $${params.length}`
    }).join(' AND ')
    if (mode === 'insert') {
      const keys = Object.keys(patch)
      await db.query(`INSERT INTO public.${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        keys.map((k) => (patch[k] && typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k])))
      return { data: null, error: null }
    }
    if (mode === 'update') {
      const sets = Object.entries(patch).map(([key, value]) => { params.push(value); return `${key} = $${params.length}` }).join(', ')
      await db.query(`UPDATE public.${table} SET ${sets}${where ? ` WHERE ${where}` : ''}`, params)
      return { data: null, error: null }
    }
    let rows: Row[]
    try {
      rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
    } catch (error) { return { data: null, error: { message: error instanceof Error ? error.message : String(error) } } }
    const json = JSON.parse(JSON.stringify(rows)) as Row[]
    return { data: single ? json[0] ?? null : json, error: null }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    update: (value: Row) => { mode = 'update'; patch = value; return q },
    insert: (value: Row) => { mode = 'insert'; patch = value; return q },
    eq: (col: string, value: unknown) => { filters.push([col, 'eq', value]); return q },
    in: (col: string, value: unknown) => { filters.push([col, 'in', value]); return q },
    gt: (col: string, value: unknown) => { filters.push([col, 'gt', value]); return q },
    gte: (col: string, value: unknown) => { filters.push([col, 'gte', value]); return q },
    is: (col: string) => { filters.push([col, 'is', null]); return q },
    order: () => q,
    limit: (n: number) => { limit = n; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}

async function rpc(name: string, args: Row) {
  if (port.rpcOverride) { const value = port.rpcOverride(name, args); if (value !== undefined) return value }
  const db = port.db as PGlite
  const keys = Object.keys(args)
  try {
    const r = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) result`,
      keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return { data: r.rows[0].result, error: null }
  } catch (error) {
    return { data: null, error: { code: (error as { code?: string })?.code, message: error instanceof Error ? error.message : String(error) } }
  }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { closeCustomerLegalRecord, recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { bilateralProdatOutboundDraftQualified, qualifyPersistedBilateralProdatOutboundOriginal } from '@/lib/ediel/production/bilateralProdatOutboundDraft'
import { validateRulebookMessageWithRegistry } from '@/lib/ediel/rulebook/validator'
import { POST as queuePost } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/queue/route'
import { POST as recordPost } from '@/app/api/admin/customer-legal/disconnection/route'
import { disconnectionBody, disconnectionGapText, type DisconnectionChoice } from '@/app/admin/ediel/supply-rescission-sources/disconnection-form'
import { PROVIDER_STATE_TRANSITIONS } from '@/lib/billing/providerEventProcessor'
import { DEBT_CHANGING_PROVIDER_STATES } from '@/lib/customer-legal/disconnectionReview'

const clients = vi.hoisted(() => ({ auth: vi.fn(), queue: vi.fn(), route: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc, auth: { getUser: async () => ({ data: { user: { id: id(3) } }, error: null }) } }) }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: clients.auth }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: clients.queue }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: clients.route }))
vi.mock('@/lib/ediel/intent/supplyRescissionGateway', () => ({ renderAndQueueSupplyRescission: clients.queue }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: clients.queue }))

vi.setConfig({ testTimeout: 30_000 })
const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const gridex = id(71), ownCustomer = id(72)
const A = id(1), B = id(2), actor = id(3), mandate = id(30), executor = id(40)
const cust = id(6), custB = id(26), contract = id(9), point = id(8)
const reference = 'H' + mandate.replaceAll('-', '')
const raw = `UNB+UNOC:3+12345:14+54321:14+261001:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z08+${reference}+9'LIN+1++735123456789012345:::9'CCI++Z13'CAV+Z25'RFF+LI:${reference}'UNT+7+M'UNZ+1+I'`

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT $1::text = current_setting('test.company', true) $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_type text DEFAULT 'private', email text, full_name text, company_name text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    ${DISCONNECTION_FRESHNESS_TABLES_SQL}
  `)
  for (const file of ['20261212510000_customer_legal_records', '20261222200000_customer_disconnection_reviews',
    '20261222200100_customer_disconnection_review_rule', '20261222200400_customer_disconnection_assessment']) {
    await db().exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await db().exec('SET check_function_bodies = on')
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  // Ladda kalenderfunktionen utan den separata ändringen av ångerärenden.
  await db().exec(readFileSync('supabase/migrations/20261213200000_withdrawal_deadline_business_day.sql', 'utf8')
    .split('DO $withdrawal_business_day_comparison$')[0] + 'COMMIT;')
  await db().exec(readFileSync('supabase/migrations/20270120280001_customer_disconnection_silence.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL), ($3, NULL)`, [A, B, gridex])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private'),($3,$4,'private'),($5,$6,'private')`, [cust, A, custB, B, ownCustomer, gridex])
  await seedDisconnectionReviewScope(db(), contract, point)
}, 30_000)
afterAll(async () => { await db().close() })
beforeEach(async () => {
  await db().exec(`DELETE FROM customer_payment_demands; DELETE FROM customer_disconnection_reviews; DELETE FROM customer_legal_records; DELETE FROM audit_logs`)
  clients.route.mockReset().mockRejectedValue(Error('route_reached'))
  clients.queue.mockReset()
})
afterEach(() => { vi.useRealTimers(); port.rpcOverride = null })

const at = (now: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
/** An authorised user of `company` records through the ordinary API route. */
async function record(body: Record<string, unknown>, company = A, allowed = true) {
  clients.auth.mockResolvedValue(allowed ? { guard: { companyId: company, userId: actor } }
    : { response: Response.json({ error: 'Saknar behörighet' }, { status: 403 }) })
  const response = await recordPost(new NextRequest('https://example.invalid/record', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  return { status: response.status, body: await response.json() as { result?: unknown } }
}
const ids = (customerId = cust) => ({ customerId, contractId: contract, meteringPointId: point })
function review(day: string, patch: Record<string, unknown> = {}, company = A, customerId = cust) {
  return record({ kind: 'review', ...ids(customerId), matter: 'D1', municipalityCode: '0180', actionOn: day, assessedOn: day,
    source: 'ärende KL-17', applicableLawReviewed: true, complaint: 'none', resolution: 'none', cause: 'other', material: true,
    requestedOn: '2026-11-01', remedyBy: '2026-11-20', individualPeriodVerified: true, remedied: false, seriousHarmRisk: false,
    firstWarning: true, decision: 'proceed', ...patch }, company)
}
const payment = (patch: Record<string, unknown> = {}) => ({ cause: 'payment', firstWarning: undefined, unpaid: true, disputed: false,
  lastDayRule: 'unchanged', municipalResponse: 'no_undertaking',
  municipalResponseOn: patch.municipalResponse === 'unknown' ? undefined : '2026-12-01', ...patch })
async function notice(sentOn: string, customerId = cust, company = A, demandReference = 'D1') {
  return recordCustomerLegalEvent({ companyId: company, kind: 'social_services_notice', customerId, contractId: contract, meteringPointId: point,
    occurredOn: sentOn, actorUserId: actor, details: { municipalityCode: '0180', paymentDemandReference: demandReference, paymentDemandSentOn: sentOn,
      protectedCustomer: false, chosenMeasure: 'avbrott' } })
}
const demand = (noticeRecordId: string, dispatchedOn: string, patch: Record<string, unknown> = {}, company = A, customerId = cust) =>
  record({ kind: 'payment_demand', ...ids(customerId), demandReference: 'D1', noticeRecordId, dispatchedOn,
    dispatchReference: 'utskick U-9', includesDisconnectionInformation: true, includesAlternativesInformation: true, ...patch }, company)
const serve = (demandId: unknown, servedOn: string) => record({ kind: 'payment_demand_service', demandId, servedOn, serviceReference: 'delgivning DG-2' })

const basis = (effectiveAt: string) => ({ status: 'authorized', version: 1, owner: 'immutable-national-supply-rescission-mandate-v1', companyId: A,
  actorUserId: actor, mandateId: mandate, environment: 'test', periodId: id(4), rulePackId: id(5), customerId: cust, siteId: id(7), pointId: point,
  contractId: contract, contractHash: 'a'.repeat(64), externalPoint: '735123456789012345', identityAgency: '9', gridArea: 'TES', legalActorId: id(10),
  legalSenderId: '12345', legalReceiverId: '54321', balanceResponsibleId: '33333', sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64),
  effectiveAt, lineItemReference: reference, documentReference: reference, customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' } })
/** The ordinary Z08H queue route. Returns the held reasons, or 'queued' once the legal gate lets it reach routing. */
async function queue(now: string, effectiveAt: string): Promise<string[] | 'queued'> {
  at(now)
  clients.auth.mockResolvedValue({ guard: { companyId: A, userId: actor } })
  port.rpcOverride = (name, args) => {
    if (args.p_company_id !== A) throw Error('wrong company')
    if (name === 'ediel_read_supply_rescission_artifact_v1') return { data: { companyId: A, artifactId: id(31), status: 'authorized',
      mandateId: mandate, missing: [], sourceHash: 'b'.repeat(64), scopeHash: 'e'.repeat(64) }, error: null }
    if (name === 'ediel_read_supply_rescission_mandate_v1') return { data: basis(effectiveAt), error: null }
    return undefined
  }
  try {
    const response = await queuePost(new NextRequest('https://example.invalid/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      { params: Promise.resolve({ artifactId: id(31) }) })
    if (clients.route.mock.calls.length) {
      expect(clients.route).toHaveBeenCalledWith(expect.objectContaining({ companyId: A, receiverEdielId: '54321' }))
      clients.route.mockClear()
      return 'queued'
    }
    expect(response.status).toBe(409)
    expect(clients.queue).not.toHaveBeenCalled()
    return (await response.json() as { missing: string[] }).missing
  } finally { port.rpcOverride = null; vi.useRealTimers() }
}
const queued = { id: id(11), company_id: A, environment: 'test', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT',
  message_code: 'Z08', raw_payload: raw, created_by: actor, source_operation_id: mandate } as unknown as EdielMessageRow
/** The send-time recheck of the persisted Z08H original. Returns the held reasons, or 'qualified'. */
async function send(now: string, eventAt: string): Promise<string[] | 'qualified'> {
  at(now)
  port.rpcOverride = (name, args) => {
    if (name !== 'ediel_qualify_persisted_prodat_outbound_source_v1') return undefined
    if (args.p_company_id !== A || args.p_actor_user_id !== executor) throw Error('wrong scope')
    return { data: { version: 1, owner: 'immutable-national-supply-rescission-original-v1', companyId: A, actorUserId: executor,
      originalActorUserId: actor, mandateId: mandate, environment: 'test', payloadHash: createHash('sha256').update(raw).digest('hex'),
      messageCode: 'Z08', objects: [{ objectId: '735123456789012345', identityAgency: '9', firstLineIndex: 0, lineItemReference: reference,
        mandateId: mandate, process: 'national_supply_rescission', sourceHash: 'a'.repeat(64), sourceGrammarHash: 'b'.repeat(64), rulePackId: id(4),
        messageProfileId: id(5), pointId: point, customerId: cust, siteId: id(7), contractId: contract, contractHash: 'c'.repeat(64), eventAt }] }, error: null }
  }
  try {
    const result = await qualifyPersistedBilateralProdatOutboundOriginal(queued, executor).then(q => q, (e: Error) => e)
    if (result instanceof Error) return result.message.split(' | ')
    expect(bilateralProdatOutboundDraftQualified(result)).toBe(true)
    return 'qualified'
  } finally { port.rpcOverride = null; vi.useRealTimers() }
}
const both = async (day: string) => [await queue(day + 'T09:00:00Z', day + 'T10:00:00Z'), await send(day + 'T09:00:00Z', day + 'T10:00:00Z')]

describe('C04/C08 svarsdag för socialnämndens besked', () => {
  it.each([
    ['C04', '2026-11-23', '2026-11-24', '2026-12-16'],
    ['C08', '2027-01-22', '2027-01-23', '2027-02-16'],
  ])('%s sparar dagen, stoppar odaterade besked och behåller spärren vid åtagande', async (rule, sent, served, day) => {
    const evidence = await demand(await notice(sent), sent)
    expect((await serve(evidence.body.result, served)).body.result).toBe(true)
    const dated = payment({ municipalResponseOn: served })
    const saved = await review(day, dated)
    expect(saved.status).toBe(201)
    const current = async () => (await db().query(`SELECT id, municipal_response_on::text AS response_day
      FROM customer_disconnection_reviews WHERE company_id=$1 AND superseded_at IS NULL`, [A])).rows
    expect(await current()).toEqual([{ id: saved.body.result, response_day: served }])
    expect(await both(day)).toEqual(['queued', 'qualified'])
    for (const municipalResponse of ['no_undertaking', 'written_undertaking']) {
      expect((await review(day, payment({ municipalResponse, municipalResponseOn: undefined }))).status).toBe(400)
    }
    for (const municipalResponseOn of ['2026-11-31', '2027-02-17']) {
      expect((await review(day, payment({ municipalResponseOn }))).status).toBe(400)
    }
    expect(await current()).toEqual([{ id: saved.body.result, response_day: served }])
    // En äldre prövning utan dokumenterad svarsdag får inte släppas igenom.
    await db().query('UPDATE customer_disconnection_reviews SET municipal_response_on = NULL WHERE company_id=$1 AND id=$2', [A, saved.body.result])
    const held = [rule + '_underrattelse_avviker']
    expect(await both(day)).toEqual([held, held])
    expect((await review(day, { ...dated, municipalResponse: 'written_undertaking' })).status).toBe(201)
    expect(await both(day)).toEqual([held, held])
  })

  it('databasen avvisar odaterade svar och lösa svarsdagar direkt i registreringsfunktionen', async () => {
    const direct = (patch: Row) => rpc('gridex_record_customer_disconnection_review_v1', {
      p_company_id: A, p_actor_user_id: actor, p_review: {
        ...ids(), matter: 'D1', municipalityCode: '0180', actionOn: '2026-12-16', assessedOn: '2026-12-16',
        source: 'ärende KL-17', applicableLawReviewed: true, complaint: 'none', resolution: 'none',
        ...payment(patch),
      },
    })
    for (const patch of [
      { municipalResponseOn: undefined }, { municipalResponseOn: null }, { municipalResponseOn: '2026-12-17' },
      { municipalResponse: 'written_undertaking', municipalResponseOn: undefined },
      { municipalResponse: 'unknown', municipalResponseOn: '2026-12-01' },
      { municipalResponse: undefined, municipalResponseOn: '2026-12-01' },
    ]) {
      expect(await direct(patch)).toMatchObject({ error: { code: '22023' } })
    }
    expect((await db().query('SELECT id FROM customer_disconnection_reviews WHERE company_id=$1', [A])).rows).toEqual([])
    expect(await direct({ municipalResponseOn: '2026-12-01' })).toMatchObject({ data: expect.any(String), error: null })
  })

  it('håller isär svarsdagar för två uppdragsbolag och Gridex egen elhandel', async () => {
    const parties = [[A, cust, '2026-12-01'], [B, custB, '2026-12-02'], [gridex, ownCustomer, '2026-12-03']] as const
    for (const [company, customer, municipalResponseOn] of parties) {
      expect((await review('2026-12-16', payment({ municipalResponseOn }), company, customer)).status).toBe(201)
    }
    for (const [company, customer, responseDay] of parties) {
      await db().exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.company', '${company}', true)`)
      try {
        expect((await db().query(`SELECT customer_id, municipal_response_on::text AS response_day
          FROM customer_disconnection_reviews`)).rows).toEqual([{ customer_id: customer, response_day: responseDay }])
      } finally { await db().exec('ROLLBACK') }
    }
  })
})

describe('C02 annan orsak än utebliven betalning', () => {
  const day = '2026-12-10'
  it('håller varje brist i den dokumenterade bedömningen var för sig i kö och sändning', async () => {
    for (const [patch, expected] of [
      [{ material: false }, ['C02_vasentlighet_ej_styrkt']],
      [{ individualPeriodVerified: false }, ['C02_skalig_tid_ej_styrkt']],
      [{ remedied: true }, ['C02_rattelse_ej_utesluten']],
      [{ remedyBy: day }, ['C02_rattelsetid_ej_utgangen']],
      [{ seriousHarmRisk: true }, ['C02_skaderisk']],
      [{ firstWarning: false }, ['C02_varning_saknas']],
      [{ decision: 'hold' }, ['avbrott_manuellt_beslut_saknas']],
      [{ decision: undefined }, ['avbrott_manuellt_beslut_saknas']],
      [{ cause: undefined }, ['C02_bedomning_saknas', ]],
    ] as const) {
      expect((await review(day, patch)).status).toBe(201)
      // Utan betalningsorsak finns ingen betalningsuppmaning att underrätta om; annars stoppar underrättelsen separat.
      const social = patch.cause === undefined && 'cause' in patch ? ['socialnamnd_ej_underrattad'] : []
      expect(await both(day)).toEqual([[...social, ...expected], [...social, ...expected]])
    }
  })

  it('dokumenterad bedömning med varning, prövat skadeundantag och beslut går vidare i kö och sändning', async () => {
    await review(day, { seriousHarmRisk: true, harmExceptionEstablished: true })
    expect(await both(day)).toEqual(['queued', 'qualified'])
    // Omkörning ger samma utfall; en ny bedömning ersätter den gamla som historik.
    expect(await both(day)).toEqual(['queued', 'qualified'])
    await review(day, { remedied: true })
    expect(await both(day)).toEqual([['C02_rattelse_ej_utesluten'], ['C02_rattelse_ej_utesluten']])
    const history = (await db().query<{ open: boolean }>(`SELECT superseded_at IS NULL AS open FROM customer_disconnection_reviews WHERE company_id=$1`, [A])).rows
    expect(history.filter(row => row.open)).toHaveLength(1)
    expect(history).toHaveLength(2)
  })

  it('en bedömning gjord i går släpper inte sändningen i dag', async () => {
    await review(day)
    expect(await send('2026-12-10T23:30:00Z', day + 'T10:00:00Z')).toEqual(['C01_provning_inaktuell'])
  })
})

describe('C02/C03/C04 utebliven betalning med betalningsuppmaningens egna bevis', () => {
  it('släpper först när uppmaning, gemensamt utskick, delgivning och frist är styrkta', async () => {
    const noticeId = await notice('2026-11-23')
    await review('2026-12-15', payment())
    expect(await queue('2026-12-15T09:00:00Z', '2026-12-15T10:00:00Z')).toEqual(['betalningsuppmaning_ej_styrkt'])
    const demanded = await demand(noticeId, '2026-11-23')
    expect(demanded.status).toBe(201)
    // Omkörd registrering skapar inget andra bevis för samma uppmaning.
    expect((await demand(noticeId, '2026-11-23')).status).not.toBe(201)
    expect((await db().query(`SELECT recorded_by FROM customer_payment_demands`)).rows).toEqual([{ recorded_by: actor }])
    expect(await queue('2026-12-15T09:00:00Z', '2026-12-15T10:00:00Z')).toEqual(['betalningsuppmaning_ej_delgiven'])
    expect((await serve(demanded.body.result, '2026-11-24')).body.result).toBe(true)
    // Delgivningen registreras en gång.
    expect((await serve(demanded.body.result, '2026-11-25')).body.result).toBe(false)
    // 2026-11-24 + 21 dagar = 2026-12-15: sista dagen är inte passerad.
    expect(await both('2026-12-15')).toEqual([['C03_frist_ej_utgangen'], ['C03_frist_ej_utgangen']])
    await review('2026-12-16', payment())
    expect(await both('2026-12-16')).toEqual(['queued', 'qualified'])
    const audit = (await db().query<{ action: string; actor_user_id: string }>(`SELECT action, actor_user_id FROM audit_logs WHERE company_id=$1 ORDER BY action`, [A])).rows
    expect(new Set(audit.map(row => row.actor_user_id))).toEqual(new Set([actor]))
    expect(audit.length).toBeGreaterThanOrEqual(4)
    for (const [patch, gap] of [[{ unpaid: false }, 'C03_fordran_ej_obetald'], [{ disputed: true }, 'C03_fordran_tvistig'],
      [{ municipalResponse: 'written_undertaking' }, 'C04_underrattelse_avviker'], [{ lastDayRule: 'unknown' }, 'K08_sista_dag_ej_faststalld'],
      // Underrättelsen gick ut på rättelsetidens sista dag; delgivningen kom efter den.
      [{ requestedOn: '2026-11-20', remedyBy: '2026-11-23' }, 'C04_underrattelse_avviker'],
      // Delgiven innan rättelsetiden gått ut.
      [{ requestedOn: '2026-11-20', remedyBy: '2026-11-24' }, 'betalningsuppmaning_delgivning_avviker']] as const) {
      await review('2026-12-16', payment(patch))
      expect(await both('2026-12-16')).toEqual([[gap], [gap]])
    }
  })

  it('uppmaningens bevis måste ange avbrott och alternativ och ha gått i samma utskick som underrättelsen', async () => {
    const noticeId = await notice('2026-11-23')
    await review('2026-12-16', payment())
    const separate = await demand(noticeId, '2026-11-22')
    await serve(separate.body.result, '2026-11-24')
    expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toEqual(['underrattelse_ej_samtidig', 'C04_underrattelse_avviker'])
    await db().exec('DELETE FROM customer_payment_demands')
    for (const [patch, gap] of [[{ includesDisconnectionInformation: false }, 'betalningsuppmaning_saknar_avbrottsinformation'],
      [{ includesAlternativesInformation: false }, 'betalningsuppmaning_saknar_alternativ']] as const) {
      const evidence = await demand(noticeId, '2026-11-23', patch)
      await serve(evidence.body.result, '2026-11-24')
      expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toEqual([gap])
      await db().exec('DELETE FROM customer_payment_demands')
    }
    // En annan uppmaningsreferens än underrättelsens kan inte registreras.
    expect((await demand(noticeId, '2026-11-23', { demandReference: 'D2' })).status).toBe(403)
  })

  it('två uppmaningar: bevis för den tidigare uppmaningen styrker inte den nya', async () => {
    const first = await notice('2026-11-10')
    const firstDemand = await demand(first, '2026-11-10')
    await serve(firstDemand.body.result, '2026-11-11')
    expect(await closeCustomerLegalRecord({ companyId: A, recordId: first, actorUserId: actor })).toBe(true)
    const second = await notice('2026-11-23', cust, A, 'D2')
    await demand(second, '2026-11-23', { demandReference: 'D2' })
    await review('2026-12-16', payment({ matter: 'D2' }))
    expect(await both('2026-12-16')).toEqual([['betalningsuppmaning_ej_delgiven'], ['betalningsuppmaning_ej_delgiven']])
    // En prövning för den tidigare uppmaningen avser inte det öppna ärendet.
    await review('2026-12-16', payment())
    expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toEqual(['C01_provning_avser_annat_arende'])
    // Två samtidigt öppna underrättelser: ingen entydig uppmaning.
    await notice('2026-11-22', cust, A, 'D3')
    await review('2026-12-16', payment({ matter: 'D2' }))
    expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toContain('betalningsuppmaning_ej_styrkt')
  })

  it('isolerar bolag: annat bolags kund, uppmaning och bedömning påverkar inte bolaget', async () => {
    const noticeId = await notice('2026-11-23')
    await review('2026-12-16', payment())
    // B kan inte registrera bevis för A:s kund och underrättelse.
    expect((await demand(noticeId, '2026-11-23', {}, B)).status).toBe(403)
    expect((await demand(noticeId, '2026-11-23', {}, B, custB)).status).toBe(403)
    // B:s fullständiga bevis för sin egen kund med samma avtal, mätpunkt och referens läses inte för A.
    const noticeB = await notice('2026-11-23', custB, B)
    const evidenceB = await demand(noticeB, '2026-11-23', {}, B, custB)
    expect(evidenceB.status).toBe(201)
    clients.auth.mockResolvedValue({ guard: { companyId: B, userId: actor } })
    await record({ kind: 'payment_demand_service', demandId: evidenceB.body.result, servedOn: '2026-11-24', serviceReference: 'delgivning B' }, B)
    expect(await review('2026-12-16', payment(), B, custB)).toMatchObject({ status: 201 })
    expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toEqual(['betalningsuppmaning_ej_styrkt'])
    // A kan inte delge B:s uppmaning.
    expect((await serve(evidenceB.body.result, '2026-11-24')).body.result).toBe(false)
    // Obehörig användare registrerar ingenting.
    expect((await record({ kind: 'payment_demand', ...ids(), demandReference: 'D1', noticeRecordId: noticeId, dispatchedOn: '2026-11-23',
      dispatchReference: 'utskick U-9', includesDisconnectionInformation: true, includesAlternativesInformation: true }, A, false)).status).toBe(403)
    await db().exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.company', '${A}', true)`)
    try {
      expect((await db().query('SELECT 1 FROM customer_payment_demands')).rows).toHaveLength(0)
    } finally { await db().exec('ROLLBACK') }
  })
})

describe('C06/C07/C08 från 2027-01-01 och över årsskiftet', () => {
  it('regeln följer uppmaningens och delgivningens dagar, inte åtgärdsdagen', async () => {
    // Uppmaning 2026: C02 även när åtgärden sker 2027.
    await review('2027-01-20', { requestedOn: '2026-12-20', remedyBy: '2027-01-08', material: false })
    expect(await both('2027-01-20')).toEqual([['C02_vasentlighet_ej_styrkt'], ['C02_vasentlighet_ej_styrkt']])
    await review('2027-01-20', { requestedOn: '2027-01-02', remedyBy: '2027-01-08', material: false })
    expect(await both('2027-01-20')).toEqual([['C06_vasentlighet_ej_styrkt'], ['C06_vasentlighet_ej_styrkt']])
    await review('2027-01-20', { requestedOn: '2027-01-02', remedyBy: '2027-01-20' })
    expect(await both('2027-01-20')).toEqual([['C06_rattelsetid_ej_utgangen'], ['C06_rattelsetid_ej_utgangen']])
  })

  it('utebliven betalning 2027 prövas mot C07-fristen och C08-underrättelsen', async () => {
    const noticeId = await notice('2027-01-22')
    await review('2027-02-15', payment({ requestedOn: '2027-01-02', remedyBy: '2027-01-20', municipalResponseOn: '2027-01-26' }))
    const evidence = await demand(noticeId, '2027-01-22')
    await serve(evidence.body.result, '2027-01-25')
    expect(await both('2027-02-15')).toEqual([['C07_frist_ej_utgangen'], ['C07_frist_ej_utgangen']])
    await review('2027-02-16', payment({ requestedOn: '2027-01-02', remedyBy: '2027-01-20', municipalResponseOn: '2027-01-26' }))
    expect(await both('2027-02-16')).toEqual(['queued', 'qualified'])
    await review('2027-02-16', payment({ requestedOn: '2027-01-02', remedyBy: '2027-01-20', municipalResponse: 'unknown' }))
    expect(await both('2027-02-16')).toEqual([['C08_underrattelse_avviker'], ['C08_underrattelse_avviker']])
  })

  it('decemberuppmaning med januaridelgivning: C04-underrättelse, C07-frist och ny kontroll vid sändning', async () => {
    const facts = { requestedOn: '2026-11-20', remedyBy: '2026-12-10', municipalResponseOn: '2027-01-05' }
    const noticeId = await notice('2026-12-28')
    const evidence = await demand(noticeId, '2026-12-28')
    await serve(evidence.body.result, '2027-01-04')
    // 2027-01-04 + 21 dagar = 2027-01-25: dag 21 håller, dag 22 går vidare.
    await review('2027-01-25', payment(facts))
    expect(await both('2027-01-25')).toEqual([['C07_frist_ej_utgangen'], ['C07_frist_ej_utgangen']])
    await review('2027-01-26', payment(facts))
    expect(await queue('2027-01-26T09:00:00Z', '2027-01-26T10:00:00Z')).toBe('queued')
    // Kunden bestrider fordran efter köläggningen: sändningskontrollen prövar den nya bedömningen.
    await review('2027-01-26', payment({ ...facts, disputed: true }))
    expect(await send('2027-01-26T09:00:00Z', '2027-01-26T10:00:00Z')).toEqual(['C07_fordran_tvistig'])
    await review('2027-01-26', payment({ ...facts, unpaid: false }))
    expect(await send('2027-01-26T09:00:00Z', '2027-01-26T10:00:00Z')).toEqual(['C07_fordran_ej_obetald'])
    // Underrättelsen sändes 2026: C04 gäller även när åtgärden sker 2027.
    await review('2027-01-26', payment({ ...facts, municipalResponse: 'unknown', municipalResponseOn: undefined }))
    expect(await send('2027-01-26T09:00:00Z', '2027-01-26T10:00:00Z')).toEqual(['C04_underrattelse_avviker'])
  })

  it('verklig sändningsvalidering stoppar på samma bedömning', async () => {
    await review('2026-12-10', { material: false })
    at('2026-12-10T09:00:00Z')
    port.rpcOverride = name => name === 'ediel_qualify_persisted_prodat_outbound_source_v1' ? { data: { version: 1,
      owner: 'immutable-national-supply-rescission-original-v1', companyId: A, actorUserId: executor, originalActorUserId: actor, mandateId: mandate,
      environment: 'test', payloadHash: createHash('sha256').update(raw).digest('hex'), messageCode: 'Z08', objects: [{ objectId: '735123456789012345',
        identityAgency: '9', firstLineIndex: 0, lineItemReference: reference, mandateId: mandate, process: 'national_supply_rescission',
        sourceHash: 'a'.repeat(64), sourceGrammarHash: 'b'.repeat(64), rulePackId: id(4), messageProfileId: id(5), pointId: point, customerId: cust,
        siteId: id(7), contractId: contract, contractHash: 'c'.repeat(64), eventAt: '2026-12-10T10:00:00Z' }] }, error: null } : undefined
    await expect(validateRulebookMessageWithRegistry({ mode: 'send', direction: 'outbound', family: 'PRODAT', code: 'Z08', rawPayload: raw,
      companyId: A, environment: 'test', messageRow: queued, executionActorUserId: executor, admissionAt: '2026-12-10T09:00:00Z' } as never))
      .rejects.toThrow('C02_vasentlighet_ej_styrkt')
  })
})

describe('C01/C02 annan orsak medan en underrättelse om betalningsuppmaning är öppen', () => {
  const day = '2026-12-10'
  async function protectedNotice(reference = 'D1', contractId: string | null = contract) {
    return recordCustomerLegalEvent({ companyId: A, kind: 'social_services_notice', customerId: cust, contractId, meteringPointId: point,
      occurredOn: '2026-11-08', actorUserId: actor, details: { municipalityCode: '0180', paymentDemandReference: reference,
        paymentDemandSentOn: '2026-11-08', protectedCustomer: true, chosenMeasure: 'avbrott' } })
  }
  it('orsaken annan går inte förbi skyddad kund eller ärendet när underrättelsen gäller samma avtal', async () => {
    await protectedNotice()
    await review(day, payment())
    const [paymentQueue, paymentSend] = await both(day)
    expect(paymentQueue).toContain('avbrott_for_skyddad_kund')
    expect(paymentSend).toContain('avbrott_for_skyddad_kund')
    await review(day)
    const [otherQueue, otherSend] = await both(day)
    expect(otherQueue).toContain('avbrott_for_skyddad_kund')
    expect(otherSend).toEqual(otherQueue)
    // Ärendet jämförs också: en prövning av ett annat ärende än underrättelsens spärrar.
    await review(day, { matter: 'D9' })
    const [queueOther] = await both(day)
    expect(queueOther).toEqual(expect.arrayContaining(['avbrott_for_skyddad_kund', 'C01_provning_avser_annat_arende']))
  }, 30_000)

  it('underrättelse utan avtal täcker avtalet; utan öppen underrättelse prövas bara bedömningen', async () => {
    await protectedNotice('D1', null)
    await review(day)
    const [queueNull] = await both(day)
    expect(queueNull).toContain('avbrott_for_skyddad_kund')
    await db().exec(`UPDATE customer_legal_records SET closed_at = now()`)
    expect(await both(day)).toEqual(['queued', 'qualified'])
  }, 30_000)
})

describe('C01/C05 betalning, kreditering, makulering, bestridande eller ändrat ärende efter prövningen', () => {
  const day = '2026-12-10'
  // Ändringen sker efter prövningen och före nästa prövning (verklig tid i databasen).
  const after = `clock_timestamp()`
  const before = `(SELECT created_at - interval '1 second' FROM customer_disconnection_reviews WHERE superseded_at IS NULL)`
  const clean = 'DELETE FROM invoice_export_items; DELETE FROM customer_invoices; DELETE FROM customer_case_events; DELETE FROM customer_cases; DELETE FROM audit_logs'
  beforeEach(async () => { await db().exec(clean) })
  afterEach(async () => { await db().exec(clean) })
  const held = (gap: string) => [[gap], [gap]]
  const pause = () => new Promise(resolve => setTimeout(resolve, 5))

  // Varje värde som kolumnernas CHECK (och providerEventProcessor för provider_status) tillåter.
  const providerStates = Object.keys(PROVIDER_STATE_TRANSITIONS).concat(['file_created', 'file_stopped'])
  const exportStates = ['pending', 'sent', 'failed', 'cancelled', 'credited', 'disputed', 'rejected', 'configuration_error',
    'failed_retryable', 'needs_review', 'restricted_review']
  const invoiceStates = ['draft', 'issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited', 'failed']
  it('varje status som ändrar fordran håller kö och sändning; övriga statusar gör det inte', async () => {
    expect(new Set(DEBT_CHANGING_PROVIDER_STATES)).toEqual(new Set(['partially_paid', 'paid', 'credited', 'cancelled', 'disputed']))
    const cases: Array<[string, string, boolean]> = [
      ...providerStates.map(state => [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at)
        VALUES ('${A}','${cust}','${contract}','sent','${state}',${after})`, `provider_status ${state}`,
        (DEBT_CHANGING_PROVIDER_STATES as readonly string[]).includes(state)] as [string, string, boolean]),
      ...exportStates.map(state => [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at)
        VALUES ('${A}','${cust}','${contract}','${state}',NULL,${after})`, `status ${state}`,
        ['cancelled', 'credited', 'disputed'].includes(state)] as [string, string, boolean]),
      ...invoiceStates.map(state => [`INSERT INTO customer_invoices (company_id, customer_id, customer_contract_id, status, updated_at)
        VALUES ('${A}','${cust}','${contract}','${state}',${after})`, `faktura ${state}`,
        ['paid', 'cancelled', 'credited'].includes(state)] as [string, string, boolean]),
    ]
    expect(cases.filter(([, , changes]) => changes).map(([, label]) => label).sort()).toEqual([
      'provider_status partially_paid', 'provider_status paid', 'provider_status credited', 'provider_status cancelled', 'provider_status disputed',
      'status cancelled', 'status credited', 'status disputed', 'faktura paid', 'faktura cancelled', 'faktura credited'].sort())
    for (const [insert, label, changes] of cases) {
      await review(day)
      await db().exec(insert)
      expect([label, await both(day)]).toEqual([label, changes ? held('betalningsstatus_andrad_efter_provning') : ['queued', 'qualified']])
      if (changes) {
        // En ny prövning efter ändringen krävs och räcker.
        await pause()
        await review(day)
        expect(await both(day)).toEqual(['queued', 'qualified'])
      }
      await db().exec(clean)
    }
  }, 60_000)

  it('en ändring med exakt samma tidpunkt som prövningen håller; en ny prövning räcker', async () => {
    const same = `(SELECT created_at FROM customer_disconnection_reviews WHERE superseded_at IS NULL)`
    const caseId = id(77)
    const oldCase = `INSERT INTO customer_cases (id, company_id, customer_id, created_at, updated_at) VALUES ('${caseId}','${A}','${cust}',${before},${before})`
    for (const [insert, gap] of [
      [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at)
        VALUES ('${A}','${cust}','${contract}','sent','paid',${same})`, 'betalningsstatus_andrad_efter_provning'],
      [`INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at)
        VALUES ('${A}','${cust}','${contract}','credited',NULL,${same})`, 'betalningsstatus_andrad_efter_provning'],
      [`INSERT INTO customer_invoices (company_id, customer_id, customer_contract_id, status, updated_at)
        VALUES ('${A}','${cust}','${contract}','paid',${same})`, 'betalningsstatus_andrad_efter_provning'],
      [`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${A}','${cust}',${same},${before})`, 'kundarende_efter_provning'],
      [`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${A}','${cust}',${before},${same})`, 'kundarende_efter_provning'],
      [`${oldCase}; INSERT INTO customer_case_events (company_id, customer_case_id, customer_id, message, created_at) VALUES ('${A}','${caseId}','${cust}','x',${same})`, 'kundarende_efter_provning'],
      [`${oldCase}; INSERT INTO audit_logs (company_id, entity_type, entity_id, action, created_at) VALUES ('${A}','customer_cases','${caseId}','customer_cases_update',${same})`, 'kundarende_efter_provning'],
    ] as const) {
      await review(day)
      await db().exec(insert)
      expect([insert, await both(day)]).toEqual([insert, held(gap)])
      await pause()
      await review(day)
      expect([insert, await both(day)]).toEqual([insert, ['queued', 'qualified']])
      await db().exec(clean)
    }
  }, 60_000)

  it('ändringar före prövningen, i annat avtal eller annat bolag håller inte; faktura via contract_id räknas', async () => {
    await review(day)
    await db().exec(`
      INSERT INTO invoice_export_items (company_id, customer_id, customer_contract_id, status, provider_status, updated_at) VALUES
        ('${A}','${cust}','${contract}','sent','paid',${before}),
        ('${A}','${cust}','${id(99)}','sent','cancelled',${after}),
        ('${B}','${cust}','${contract}','sent','paid',${after});
      INSERT INTO customer_invoices (company_id, customer_id, customer_contract_id, status, updated_at) VALUES
        ('${A}','${cust}','${id(99)}','cancelled',${after}), ('${B}','${cust}','${contract}','paid',${after});
      INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${A}','${cust}',${before},${before}), ('${B}','${cust}',${after},${after});`)
    expect(await both(day)).toEqual(['queued', 'qualified'])
    await db().exec(`INSERT INTO customer_invoices (company_id, customer_id, contract_id, status, updated_at) VALUES ('${A}','${cust}','${contract}','cancelled',${after})`)
    expect(await both(day)).toEqual(held('betalningsstatus_andrad_efter_provning'))
  }, 30_000)

  it('nytt, ändrat eller kompletterat kundärende efter prövningen håller kö och sändning tills en ny prövning gjorts', async () => {
    const insertCase = async () => (await db().query<{ id: string }>(`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at)
      VALUES ($1,$2,now() - interval '1 day',now() - interval '1 day') RETURNING id`, [A, cust])).rows[0].id
    for (const change of [
      async () => { await db().exec(`INSERT INTO customer_cases (company_id, customer_id) VALUES ('${A}','${cust}')`) },
      // Ett redan öppet ärende som uppdateras (t.ex. ett nytt klagomål i ärendet).
      async (caseId: string) => { await db().query(`UPDATE customer_cases SET updated_at = clock_timestamp() WHERE id=$1`, [caseId]) },
      // Ny händelse i ett öppet ärende, utan att ärendet självt ändras.
      async (caseId: string) => { await db().query(`INSERT INTO customer_case_events (company_id, customer_case_id, customer_id, event_type, message)
        VALUES ($1,$2,$3,'support_customer_message','nytt klagomål')`, [A, caseId, cust]) },
      // Ändring som bara syns i ärendets revisionsrad.
      async (caseId: string) => { await db().query(`INSERT INTO audit_logs (company_id, entity_type, entity_id, action)
        VALUES ($1,'customer_cases',$2,'customer_cases_update')`, [A, caseId]) },
    ] as Array<(caseId: string) => Promise<void>>) {
      const caseId = await insertCase()
      await review(day)
      expect(await both(day)).toEqual(['queued', 'qualified'])
      await change(caseId)
      expect(await both(day)).toEqual(held('kundarende_efter_provning'))
      await pause()
      await review(day)
      expect(await both(day)).toEqual(['queued', 'qualified'])
      await db().exec(clean)
    }
    // Annat bolags revisionsrad för samma ärende-id räknas inte.
    const caseId = await insertCase()
    await review(day)
    await db().query(`INSERT INTO audit_logs (company_id, entity_type, entity_id, action) VALUES ($1,'customer_cases',$2,'x')`, [B, caseId])
    expect(await both(day)).toEqual(['queued', 'qualified'])
  }, 60_000)

  it.each(['invoice_export_items', 'customer_invoices', 'customer_cases', 'customer_case_events', 'audit_logs'])('håller när %s inte kan läsas', async table => {
    await db().exec(`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at) VALUES ('${A}','${cust}',now() - interval '1 day',now() - interval '1 day')`)
    await review(day)
    await db().exec(`ALTER TABLE ${table} RENAME TO ${table}_unavailable`)
    try {
      expect(await both(day)).toEqual(held('efterhandskontroll_kunde_inte_lasas'))
    } finally { await db().exec(`ALTER TABLE ${table}_unavailable RENAME TO ${table}`) }
  }, 30_000)

  it('fler kundärenden än som kan prövas håller', async () => {
    await db().exec(`INSERT INTO customer_cases (company_id, customer_id, created_at, updated_at)
      SELECT '${A}','${cust}',now() - interval '1 day',now() - interval '1 day' FROM generate_series(1, 1000)`)
    await review(day)
    expect(await both(day)).toEqual(held('efterhandskontroll_kunde_inte_lasas'))
  }, 30_000)
})

describe('formuläret på sidan för hävningsunderlag till kön', () => {
  const choices: DisconnectionChoice[] = [{ key: 'k1', customerId: cust, contractId: contract, meteringPointId: point, label: '735123456789012345' }]
  const form = (fields: Record<string, string>) => { const data = new FormData(); data.set('scope', 'k1'); for (const [k, v] of Object.entries(fields)) data.set(k, v); return data }
  const submit = (kind: Parameters<typeof disconnectionBody>[0], fields: Record<string, string>, company = A) => record(disconnectionBody(kind, form(fields), choices), company)
  const reviewFields = (day: string, extra: Record<string, string> = {}) => ({ matter: 'D1', municipalityCode: '0180', actionOn: day, assessedOn: day,
    source: 'ärende KL-17', applicableLawReviewed: 'yes', complaint: 'none', resolution: 'none', cause: 'payment', material: 'yes',
    requestedOn: '2026-11-01', remedyBy: '2026-11-20', individualPeriodVerified: 'yes', remedied: 'no', seriousHarmRisk: 'no', firstWarning: 'yes',
    unpaid: 'yes', disputed: 'no', lastDayRule: 'unchanged', municipalResponse: 'no_undertaking', municipalResponseOn: '2026-12-01', decision: 'proceed', ...extra })

  it('prövning, uppmaning och delgivning från formulärets fält låter kön gå vidare; obesvarade val stoppar', async () => {
    await notice('2026-11-23')
    expect((await submit('review', reviewFields('2026-12-16'))).status).toBe(201)
    expect(await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')).toEqual(['betalningsuppmaning_ej_styrkt'])
    // Utan uppmaningens id används den enda öppna underrättelsen för samma uppmaning.
    expect((await submit('payment_demand', { demandReference: 'D1', dispatchedOn: '2026-11-23', dispatchReference: 'utskick U-9',
      includesDisconnectionInformation: 'yes', includesAlternativesInformation: 'yes' })).status).toBe(201)
    expect((await submit('payment_demand_service', { demandReference: 'D1', servedOn: '2026-11-24', serviceReference: 'delgivning DG-2' })).body.result).toBe(true)
    expect(await submit('payment_demand_service', { demandReference: 'D1', servedOn: '2026-11-24', serviceReference: 'delgivning DG-2' }))
      .toMatchObject({ status: 201, body: { result: false } })
    expect(await both('2026-12-16')).toEqual(['queued', 'qualified'])
    // Betalningsfakta skickas inte för annan orsak, och ett obesvarat ja/nej-val är ingen bedömning.
    expect(disconnectionBody('review', form(reviewFields('2026-12-16', { cause: 'other' })), choices)).not.toHaveProperty('unpaid')
    await submit('review', reviewFields('2026-12-16', { disputed: '' }))
    expect(await both('2026-12-16')).toEqual([['C03_fordran_tvistig'], ['C03_fordran_tvistig']])
    await submit('review', reviewFields('2026-12-16', { material: '' }))
    const held = await queue('2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z') as string[]
    expect(held).toEqual(['C02_vasentlighet_ej_styrkt'])
    expect(disconnectionGapText(held)).toBe('Avtalsbrottet är inte bedömt som väsentligt.')
    const audit = (await db().query<{ entity_type: string }>(`SELECT DISTINCT entity_type FROM audit_logs WHERE company_id=$1 AND actor_user_id=$2`, [A, actor])).rows
    expect(audit.map(row => row.entity_type).sort()).toEqual(['customer_disconnection_review', 'customer_legal_record', 'customer_payment_demand'])
  })

  it('formuläret kan inte peka ut annat bolags eller ett oklart ärende', async () => {
    // Ingen öppen underrättelse: uppmaningen registreras inte.
    expect(await submit('payment_demand', { demandReference: 'D1', dispatchedOn: '2026-11-23', dispatchReference: 'utskick',
      includesDisconnectionInformation: 'yes', includesAlternativesInformation: 'yes' })).toMatchObject({ status: 409 })
    await notice('2026-11-23')
    // Annan referens än underrättelsens.
    expect((await submit('payment_demand', { demandReference: 'D9', dispatchedOn: '2026-11-23', dispatchReference: 'utskick',
      includesDisconnectionInformation: 'yes', includesAlternativesInformation: 'yes' })).status).toBe(409)
    // B:s användare ser inte A:s underrättelse eller uppmaning.
    expect((await submit('payment_demand', { demandReference: 'D1', dispatchedOn: '2026-11-23', dispatchReference: 'utskick',
      includesDisconnectionInformation: 'yes', includesAlternativesInformation: 'yes' }, B)).status).toBe(409)
    await submit('payment_demand', { demandReference: 'D1', dispatchedOn: '2026-11-23', dispatchReference: 'utskick',
      includesDisconnectionInformation: 'yes', includesAlternativesInformation: 'yes' })
    expect((await submit('payment_demand_service', { demandReference: 'D1', servedOn: '2026-11-24', serviceReference: 'B' }, B)).status).toBe(409)
    expect((await submit('review', reviewFields('2026-12-16'), B)).status).toBe(403)
    expect((await db().query(`SELECT 1 FROM customer_payment_demands WHERE served_on IS NOT NULL`)).rows).toHaveLength(0)
    expect((await db().query(`SELECT 1 FROM customer_disconnection_reviews`)).rows).toHaveLength(0)
    expect(() => disconnectionBody('review', new FormData(), choices)).toThrow('Välj kundens anläggning och avtal.')
  })
})

it('prövar uteblivet svar mot delgivningen i databasen och stoppar åtagande som registreras senare', async () => {
  const silent = payment({ municipalResponse: 'no_response_in_time', municipalResponseOn: undefined, decision: 'hold' })
  const check = (day: string, lastDayRule = 'unchanged') => rpc('gridex_record_customer_disconnection_review_v1', {
    p_company_id: A, p_actor_user_id: actor, p_review: {
      ...ids(), matter: 'D1', municipalityCode: '0180', actionOn: day, assessedOn: day,
      source: 'ärende KL-17', applicableLawReviewed: true, complaint: 'none', resolution: 'none',
      ...silent, lastDayRule,
    },
  })
  const late = '2026-12-16'
  const evidence = await demand(await notice('2026-11-23'), '2026-11-23')
  expect(await check(late)).toMatchObject({ error: { code: '22023' } })
  expect((await serve(evidence.body.result, '2026-11-24')).body.result).toBe(true)
  expect(await check('2026-12-15')).toMatchObject({ error: { code: '22023' } })
  expect(await check(late, 'unknown')).toMatchObject({ error: { code: '22023' } })
  expect((await review(late, silent)).status).toBe(201)
  const manual = ['avbrott_manuellt_beslut_saknas']
  expect(await both(late)).toEqual([manual, manual])
  expect((await review(late, payment({ municipalResponse: 'written_undertaking', municipalResponseOn: '2026-12-15' }))).status).toBe(201)
  const held = ['C04_underrattelse_avviker']
  expect(await both(late)).toEqual([held, held])
  expect(await check(late)).toMatchObject({ error: { code: '22023' } })
})

it('flyttar sista dagen efter helgen bara vid dokumenterat val', async () => {
  const evidence = await demand(await notice('2026-11-21'), '2026-11-21')
  await serve(evidence.body.result, '2026-11-21')
  const silent = payment({ municipalResponse: 'no_response_in_time', municipalResponseOn: undefined, lastDayRule: 'shift', decision: 'hold' })
  expect((await review('2026-12-14', silent)).status).toBe(409)
  expect((await review('2026-12-15', silent)).status).toBe(201)
})
