// r443: C05
// R44.3 rad 101 (C05, L 12 kap. 25 §, kalender LJAN). Den förnyade prövningen binds till
// den faktiska åtgärdsdagen och samma ärende över årsskiftet. Beslutets orsak verifieras i
// den ordinarie Z08H-kön (POST-rutten). Migreringarna 20261222200000 och 20261222200100
// körs i PGlite; bara bolagsbehörigheten och rutten runt kön är testersättningar.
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
import { NextRequest } from 'next/server'
import { recordDisconnectionReview, type DisconnectionReviewInput } from '@/lib/customer-legal/disconnectionReview'
import { POST } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/queue/route'

const clients = vi.hoisted(() => ({ auth: vi.fn(), queue: vi.fn(), route: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc, auth: { getUser: async () => ({ data: { user: { id: id(3) } }, error: null }) } }) }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: clients.auth }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: clients.queue }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: clients.route }))
vi.mock('@/lib/ediel/intent/supplyRescissionGateway', () => ({ renderAndQueueSupplyRescission: clients.queue }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: clients.queue }))

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), cust = id(6), contract = id(9), point = id(8), actor = id(3)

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
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL)`, [A])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private')`, [cust, A])
  await seedDisconnectionReviewScope(db(), contract, point)
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(async () => { await db().exec('DELETE FROM customer_disconnection_reviews; DELETE FROM audit_logs') })
afterEach(() => { vi.useRealTimers() })

const basis = (effectiveAt: string) => ({ status: 'authorized', version: 1, owner: 'immutable-national-supply-rescission-mandate-v1', companyId: A,
  actorUserId: actor, mandateId: id(30), environment: 'test', periodId: id(4), rulePackId: id(5), customerId: cust, siteId: id(7), pointId: point,
  contractId: contract, contractHash: 'a'.repeat(64), externalPoint: '735123456789012345', identityAgency: '9', gridArea: 'TES', legalActorId: id(10),
  legalSenderId: '12345', legalReceiverId: '54321', balanceResponsibleId: '33333', sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64),
  effectiveAt, lineItemReference: 'H' + id(30).replaceAll('-', ''), documentReference: 'H' + id(30).replaceAll('-', ''),
  customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' } })

/** The ordinary Z08H queue route on the given wall-clock time. */
async function queue(now: string, effectiveAt: string) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  clients.auth.mockResolvedValue({ guard: { companyId: A, userId: actor } })
  port.rpcOverride = (name, args) => {
    if (args.p_company_id !== A || args.p_actor_user_id !== actor) throw Error('wrong scope')
    if (name === 'ediel_read_supply_rescission_artifact_v1') return { data: { companyId: A, artifactId: id(31), status: 'authorized',
      mandateId: id(30), missing: [], sourceHash: 'b'.repeat(64), scopeHash: 'e'.repeat(64) }, error: null }
    if (name === 'ediel_read_supply_rescission_mandate_v1') return { data: basis(effectiveAt), error: null }
    return undefined
  }
  try {
    const response = await POST(new NextRequest('https://example.invalid/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
      { params: Promise.resolve({ artifactId: id(31) }) })
    expect(response.status).toBe(409)
    expect(clients.route).not.toHaveBeenCalled()
    expect(clients.queue).not.toHaveBeenCalled()
    const body = await response.json() as { status: string, missing: string[] }
    expect(body.status).toBe('held')
    expect(body.missing[0]).toBe('socialnamnd_ej_underrattad')
    return body.missing.slice(1)
  } finally { port.rpcOverride = null; vi.useRealTimers() }
}
const review = (actionOn: string, patch: Partial<DisconnectionReviewInput> = {}) => recordDisconnectionReview({
  companyId: A, customerId: cust, contractId: contract, meteringPointId: point, matter: 'D1', municipalityCode: '0180',
  actionOn, assessedOn: actionOn, source: 'tvistregister T-4', applicableLawReviewed: true,
  complaint: 'unanswered', resolution: 'pending', actorUserId: actor, ...patch,
})
const rules = async () => (await db().query<{ action_on: string, action_rule: string, open: boolean }>(
  `SELECT action_on::text, action_rule, superseded_at IS NULL AS open FROM customer_disconnection_reviews WHERE company_id=$1 ORDER BY created_at`, [A])).rows

describe('C05 förnyad prövning på faktisk åtgärdsdag över årsskiftet', () => {
  it('väljer regel efter åtgärdsdagen i Stockholm, inte efter UTC eller prövningsdagen', async () => {
    // 2026-12-31T22:59Z är 23.59 den 31 december i Stockholm; 23:00Z är 1 januari.
    await review('2026-12-31')
    expect(await queue('2026-12-31T12:00:00Z', '2026-12-31T22:59:00Z')).toEqual(['C01_klagomal_obesvarat', 'C01_tvistlosning_pagar'])
    expect(await queue('2026-12-31T12:00:00Z', '2026-12-31T23:00:00Z')).toEqual(['C05_provning_avser_annan_atgardsdag'])
    // Samma ärende, förnyad prövning för 1 januari: den gamla raden ligger kvar som historik.
    await review('2027-01-01')
    expect(await rules()).toEqual([{ action_on: '2026-12-31', action_rule: 'C01', open: false }, { action_on: '2027-01-01', action_rule: 'C05', open: true }])
    expect(await queue('2026-12-31T23:30:00Z', '2026-12-31T23:00:00Z')).toEqual(['C05_klagomal_obesvarat', 'C05_tvistlosning_pagar'])
    // En prövning gjord 31 december för åtgärden 1 januari är inaktuell när kön körs 1 januari.
    await review('2027-01-01', { assessedOn: '2026-12-31' })
    expect(await queue('2026-12-31T23:30:00Z', '2026-12-31T23:00:00Z')).toEqual(['C05_provning_inaktuell'])
    const audit = (await db().query<{ rule: string }>(`SELECT metadata->>'rule' AS rule FROM audit_logs WHERE entity_type='customer_disconnection_review' ORDER BY new_values->>'actionOn', new_values->>'assessedOn'`)).rows
    expect(audit.map(row => row.rule)).toEqual(['C01', 'C05', 'C05'])
  })

  it('ändrar ett undantag i taget med komplett övrigt underlag och visar orsaken i kön', async () => {
    const now = '2027-03-10T09:00:00Z', at = '2027-03-10T10:00:00Z', day = '2027-03-10'
    const steps: Array<[Partial<DisconnectionReviewInput>, string[]]> = [
      [{}, ['C05_klagomal_obesvarat', 'C05_tvistlosning_pagar']],
      [{ complaintAbuseEstablished: true }, ['C05_tvistlosning_pagar']],
      [{ resolutionAbuseEstablished: true }, ['C05_klagomal_obesvarat']],
      [{ complaintAbuseEstablished: true, resolutionAbuseEstablished: true }, ['C06_bedomning_saknas']],
      [{ complaint: 'answered' }, ['C05_tvistlosning_pagar']],
      [{ resolution: 'closed' }, ['C05_klagomal_obesvarat']],
      [{ complaint: 'answered', resolution: 'closed' }, ['C06_bedomning_saknas']],
    ]
    for (const [patch, expected] of steps) {
      await review(day, patch)
      // Båda undantagen eller avslutade hinder leder bara vidare till C06-bedömningen.
      expect(await queue(now, at)).toEqual(expected)
    }
    expect((await rules()).filter(row => row.open)).toEqual([{ action_on: day, action_rule: 'C05', open: true }])
  })

  it('databasen härleder regeln och tar inte emot en egen', async () => {
    await expect(review('2027-01-01', { actionRule: 'C01' } as never)).rejects.toThrow('disconnection_review_not_minimal')
    await expect(db().query(`UPDATE customer_disconnection_reviews SET action_rule='C01'`)).rejects.toThrow(/action_rule/)
  })
})
