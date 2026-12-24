// r443: C01, C05
// R44.3 rad 97 och 101. Sändningens förnyade kontroll av ett köat Z08H-original
// (qualifyPersistedBilateralProdatOutboundOriginal, anropad av validateRulebookMessageWithRegistry
// i läget send) kör samma avbrottsprövning som kön. Migreringarna 20261222200000 och
// 20261222200100 körs i PGlite; bara den nativa kvalificerings-RPC:n är en testersättning.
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
    const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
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
import type { EdielMessageRow } from '@/lib/ediel/types'
import { recordDisconnectionReview, type DisconnectionReviewInput } from '@/lib/customer-legal/disconnectionReview'
import { bilateralProdatOutboundDraftQualified, qualifyPersistedBilateralProdatOutboundOriginal } from '@/lib/ediel/production/bilateralProdatOutboundDraft'
import { validateRulebookMessageWithRegistry } from '@/lib/ediel/rulebook/validator'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), mandate = id(3), creator = id(2), executor = id(30), cust = id(7), biz = id(17), contract = id(9), point = id(6)
const reference = 'H' + mandate.replaceAll('-', '')
const raw = `UNB+UNOC:3+12345:14+54321:14+261001:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z08+${reference}+9'LIN+1++735123456789012345:::9'CCI++Z13'CAV+Z25'RFF+LI:${reference}'UNT+7+M'UNZ+1+I'`

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_type text DEFAULT 'private', email text, full_name text, company_name text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    ${DISCONNECTION_FRESHNESS_TABLES_SQL}
  `)
  await db().exec(readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200000_customer_disconnection_reviews.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200100_customer_disconnection_review_rule.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200400_customer_disconnection_assessment.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261223800000_complaint_block_review_all_users.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL)`, [A])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private'),($3,$2,'business')`, [cust, A, biz])
  await seedDisconnectionReviewScope(db(), contract, point)
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(async () => { await db().exec('DELETE FROM customer_disconnection_reviews; DELETE FROM audit_logs') })
afterEach(() => { vi.useRealTimers(); port.rpcOverride = null })

const queued = { id: id(11), company_id: A, environment: 'test', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT',
  message_code: 'Z08', raw_payload: raw, created_by: creator, source_operation_id: mandate } as unknown as EdielMessageRow
/** The native receipt for the persisted original; eventAt is the mandate's effective time. */
function native(eventAt: string, customerId = cust) {
  port.rpcOverride = (name, args) => {
    if (name !== 'ediel_qualify_persisted_prodat_outbound_source_v1') return undefined
    if (args.p_company_id !== A || args.p_actor_user_id !== executor || args.p_message_id !== queued.id) throw Error('wrong scope')
    return { data: { version: 1, owner: 'immutable-national-supply-rescission-original-v1', companyId: A, actorUserId: executor,
      originalActorUserId: creator, mandateId: mandate, environment: 'test', payloadHash: createHash('sha256').update(raw).digest('hex'),
      messageCode: 'Z08', objects: [{ objectId: '735123456789012345', identityAgency: '9', firstLineIndex: 0, lineItemReference: reference,
        mandateId: mandate, process: 'national_supply_rescission', sourceHash: 'a'.repeat(64), sourceGrammarHash: 'b'.repeat(64), rulePackId: id(4),
        messageProfileId: id(5), pointId: point, customerId, siteId: id(8), contractId: contract, contractHash: 'c'.repeat(64), eventAt }] }, error: null }
  }
}
async function send(now: string, eventAt: string, customerId = cust) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  native(eventAt, customerId)
  try { return await qualifyPersistedBilateralProdatOutboundOriginal(queued, executor) } finally { vi.useRealTimers() }
}
const reasons = async (now: string, eventAt: string) => {
  const error = await send(now, eventAt).then(() => null, (e: Error) => e)
  expect(error).toBeInstanceOf(Error)
  const list = error!.message.split(' | ')
  // The notice gap stops it separately; the review gaps follow independently.
  expect(list[0]).toBe('socialnamnd_ej_underrattad')
  return list.slice(1)
}
const review = (actionOn: string, patch: Partial<DisconnectionReviewInput> = {}) => recordDisconnectionReview({
  companyId: A, customerId: cust, contractId: contract, meteringPointId: point, matter: 'D1', municipalityCode: '0180', actionOn,
  assessedOn: actionOn, source: 'klagomalsregister KL-17', applicableLawReviewed: true, complaint: 'answered', resolution: 'closed',
  actorUserId: creator, ...patch,
})

describe('C01/C05 sändningskontroll av köat Z08H', () => {
  const day = '2026-12-30', now = day + 'T09:00:00Z', at = day + 'T12:00:00Z'
  it('fri prövning vid kö ger inga avbrottsluckor; ny klagan eller ny tvist efter kö håller sändningen', async () => {
    await review(day)
    expect(await reasons(now, at)).toEqual(['C02_bedomning_saknas'])
    await review(day, { complaint: 'unanswered' })
    expect(await reasons(now, at)).toEqual(['C01_klagomal_obesvarat'])
    await review(day, { resolution: 'pending' })
    expect(await reasons(now, at)).toEqual(['C01_tvistlosning_pagar'])
    await review(day, { resolution: 'pending', resolutionAbuseEstablished: true })
    expect(await reasons(now, at)).toEqual(['C02_bedomning_saknas'])
  })

  it('en prövning från kötillfället är inaktuell vid sändning en senare dag', async () => {
    await review(day)
    expect(await reasons('2026-12-30T23:30:00Z', at)).toEqual(['C01_provning_inaktuell'])
  })

  it('åtgärdsdag som flyttats över årsskiftet kräver förnyad C05-prövning', async () => {
    await review('2026-12-31', { assessedOn: day })
    expect(await reasons(now, '2026-12-31T22:59:00Z')).toEqual(['C02_bedomning_saknas'])
    // 23:00Z är 1 januari i Stockholm: annan åtgärdsdag och regel.
    expect(await reasons(now, '2026-12-31T23:00:00Z')).toEqual(['C05_provning_avser_annan_atgardsdag'])
    await review('2027-01-01', { assessedOn: day, complaint: 'unanswered' })
    expect(await reasons(now, '2026-12-31T23:00:00Z')).toEqual(['C05_klagomal_obesvarat'])
  })

  // C01/C05 gäller varje elanvändare; företagskunden prövas utan konsumentreglerna.
  it('företagskund: sändningen kräver dagens prövning och beslut, och håller vid klagomål, tvist och årsskifte', async () => {
    const held = (eventAt: string) => send(now, eventAt, biz).then(() => [], (e: Error) => e.message.split(' | '))
    expect(await held(at)).toEqual(['avbrottsprovning_saknas'])
    const business = (actionOn: string, patch: Partial<DisconnectionReviewInput> = {}) =>
      review(actionOn, { customerId: biz, municipalityCode: undefined, decision: 'proceed', ...patch } as Partial<DisconnectionReviewInput>)
    await business(day, { complaint: 'unanswered' })
    expect(await held(at)).toEqual(['C01_klagomal_obesvarat'])
    await business(day, { resolution: 'pending' })
    expect(await held(at)).toEqual(['C01_tvistlosning_pagar'])
    await business(day, { complaint: 'unanswered', resolution: 'pending', complaintAbuseEstablished: true })
    expect(await held(at)).toEqual(['C01_tvistlosning_pagar'])
    await business(day, { complaint: 'unanswered', resolution: 'pending', complaintAbuseEstablished: true, resolutionAbuseEstablished: true })
    expect(bilateralProdatOutboundDraftQualified(await send(now, at, biz))).toBe(true)
    await business(day, { decision: 'hold' })
    expect(await held(at)).toEqual(['avbrott_manuellt_beslut_saknas'])
    // 2026-12-31 22:59Z är sista dagen för C01; 23:00Z är 1 januari och C05.
    await business('2026-12-31', { assessedOn: day })
    expect(bilateralProdatOutboundDraftQualified(await send(now, '2026-12-31T22:59:00Z', biz))).toBe(true)
    expect(await held('2026-12-31T23:00:00Z')).toEqual(['C05_provning_avser_annan_atgardsdag'])
    await business('2027-01-01', { assessedOn: day, resolution: 'pending' })
    expect(await held('2026-12-31T23:00:00Z')).toEqual(['C05_tvistlosning_pagar'])
    await business('2027-01-01', { assessedOn: day, resolution: 'pending', resolutionAbuseEstablished: true })
    expect(bilateralProdatOutboundDraftQualified(await send(now, '2026-12-31T23:00:00Z', biz))).toBe(true)
  }, 30_000)

  it('verklig sändningsvalidering stoppar på samma prövning', async () => {
    await review(day, { resolution: 'pending' })
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    native(at)
    await expect(validateRulebookMessageWithRegistry({ mode: 'send', direction: 'outbound', family: 'PRODAT', code: 'Z08', rawPayload: raw,
      companyId: A, environment: 'test', messageRow: queued, executionActorUserId: executor, admissionAt: now } as never)).rejects.toThrow('C01_tvistlosning_pagar')
  })
})
