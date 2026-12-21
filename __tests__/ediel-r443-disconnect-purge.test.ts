// r443: C02, C06, C03, C04, C07, C08
// Gallringen av kund- och lagkravsregistret (gridex_purge_customer_legal_records_v1)
// tar med betalningsuppmaningen (följer sin underrättelse) och den dokumenterade
// bedömningen, inklusive deras revisionsrader, och respekterar legal hold och bolag.
// Migreringarna 20261212510000, 20261222200000, 200100 och 200400 körs i PGlite.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
let db: PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), actor = id(3)
const keys = {
  purged: { company: A, customer: id(11), contract: id(21), point: id(31) },
  noticeHold: { company: A, customer: id(12), contract: id(22), point: id(32) },
  reviewHold: { company: A, customer: id(13), contract: id(23), point: id(33) },
  other: { company: B, customer: id(14), contract: id(24), point: id(34) },
}
type Key = (typeof keys)[keyof typeof keys]

/** Calls a SQL function as service_role in its own transaction, like PostgREST does. */
async function call(name: string, args: Row) {
  const names = Object.keys(args)
  await db.exec('BEGIN; SET LOCAL ROLE service_role')
  try {
    const r = await db.query<{ result: unknown }>(`SELECT public.${name}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`,
      names.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    await db.exec('COMMIT')
    return r.rows[0].result
  } catch (error) {
    await db.exec('ROLLBACK')
    throw error
  }
}
const ids = (k: Key) => ({ customerId: k.customer, contractId: k.contract, meteringPointId: k.point })
async function matter(k: Key) {
  const notice = await call('gridex_record_customer_legal_event_v1', { p_company_id: k.company, p_kind: 'social_services_notice', p_actor_user_id: actor,
    p_record: { ...ids(k), occurredOn: '2026-12-01', legalBasis: 'EL 11 kap. 4 §',
      details: { municipalityCode: '0180', paymentDemandReference: 'D1', paymentDemandSentOn: '2026-12-01', protectedCustomer: false, chosenMeasure: 'avbrott' } } }) as string
  const demand = await call('gridex_record_customer_payment_demand_v1', { p_company_id: k.company, p_actor_user_id: actor,
    p_demand: { ...ids(k), demandReference: 'D1', noticeRecordId: notice, dispatchedOn: '2026-12-01', dispatchReference: 'utskick U-9',
      includesDisconnectionInformation: true, includesAlternativesInformation: true } }) as string
  await call('gridex_record_customer_payment_demand_service_v1', { p_company_id: k.company, p_demand_id: demand, p_served_on: '2026-12-03',
    p_service_reference: 'delgivning DG-2', p_actor_user_id: actor })
  const review = (decision: string) => call('gridex_record_customer_disconnection_review_v1', { p_company_id: k.company, p_actor_user_id: actor,
    p_review: { ...ids(k), matter: 'D1', municipalityCode: '0180', actionOn: '2026-12-28', assessedOn: '2026-12-21', source: 'ärende KL-17',
      applicableLawReviewed: true, complaint: 'none', resolution: 'none', cause: 'payment', material: true, requestedOn: '2026-12-01',
      remedyBy: '2026-12-20', individualPeriodVerified: true, remedied: false, seriousHarmRisk: false, unpaid: true, disputed: false,
      lastDayRule: 'unchanged', municipalResponse: 'no_undertaking', decision } }) as Promise<string>
  const first = await review('hold')
  const second = await review('proceed')
  return { notice, demand, reviews: [first, second] }
}
const count = async (sql: string, params: unknown[] = []) => Number((await db.query<{ n: number }>(`SELECT count(*)::int n FROM ${sql}`, params)).rows[0].n)
const at = async (years: number) => (await db.query<{ t: string }>(`SELECT (now() + make_interval(years => $1))::text t`, [years])).rows[0].t

let made: Record<keyof typeof keys, Awaited<ReturnType<typeof matter>>>

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
  `)
  for (const file of ['20261212510000_customer_legal_records', '20261222200000_customer_disconnection_reviews',
    '20261222200100_customer_disconnection_review_rule', '20261222200400_customer_disconnection_assessment']) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await db.query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  for (const k of Object.values(keys)) await db.query(`INSERT INTO customers VALUES ($1, $2)`, [k.customer, k.company])
  made = {
    purged: await matter(keys.purged), noticeHold: await matter(keys.noticeHold),
    reviewHold: await matter(keys.reviewHold), other: await matter(keys.other),
  }
  // Legal hold sätts av förvaltningen direkt i databasen, som för registret i övrigt.
  await db.query(`UPDATE customer_legal_records SET legal_hold = true WHERE id = $1`, [made.noticeHold.notice])
  await db.query(`UPDATE customer_disconnection_reviews SET legal_hold = true WHERE id = $1`, [made.reviewHold.reviews[0]])
}, 30_000)
afterAll(async () => { await db?.close() })

describe('gallring av bedömning och betalningsuppmaning', () => {
  it('räknar inget före tre år och ändrar inget i en provkörning', async () => {
    const early = await call('gridex_purge_customer_legal_records_v1', { p_company_id: A, p_actor_user_id: null, p_dry_run: true, p_now: await at(2) })
    expect(early).toMatchObject({ mode: 'dry_run', dueRecords: 0, duePaymentDemands: 0, dueDisconnectionReviews: 0 })
    const due = await call('gridex_purge_customer_legal_records_v1', { p_company_id: A, p_actor_user_id: null, p_dry_run: true, p_now: await at(4) })
    expect(due).toMatchObject({ mode: 'dry_run', dueRecords: 2, duePaymentDemands: 2, dueDisconnectionReviews: 2, deletedRecords: 0 })
    expect(await count('customer_payment_demands')).toBe(4)
    expect(await count('customer_disconnection_reviews')).toBe(8)
  }, 30_000)

  it('raderar underrättelse, uppmaning, bedömningar och deras revisionsrader utan att lämna persondata', async () => {
    const run = await call('gridex_purge_customer_legal_records_v1', { p_company_id: A, p_actor_user_id: actor, p_dry_run: false, p_now: await at(4) })
    expect(run).toMatchObject({ mode: 'execute', deletedRecords: 2, deletedPaymentDemands: 2, deletedDisconnectionReviews: 2 })
    const k = keys.purged
    expect(await count(`customer_legal_records WHERE company_id = $1 AND customer_id = $2`, [A, k.customer])).toBe(0)
    expect(await count(`customer_payment_demands WHERE company_id = $1 AND customer_id = $2`, [A, k.customer])).toBe(0)
    expect(await count(`customer_disconnection_reviews WHERE company_id = $1 AND customer_id = $2`, [A, k.customer])).toBe(0)
    const gone = [made.purged.demand, ...made.purged.reviews]
    expect(await count(`audit_logs WHERE entity_id = ANY ($1)`, [gone])).toBe(0)
    const summary = (await db.query<{ new_values: Row; actor_user_id: string }>(
      `SELECT new_values, actor_user_id FROM audit_logs WHERE company_id = $1 AND action = 'customer_legal_records.purged'`, [A])).rows
    expect(summary).toEqual([{ actor_user_id: actor,
      new_values: { deletedRecords: 2, deletedOnboardingAudit: 0, deletedPaymentDemands: 2, deletedDisconnectionReviews: 2 } }])
  }, 30_000)

  it('behåller ärenden med legal hold och andra bolags rader', async () => {
    // Underrättelsen med legal hold behåller sin uppmaning och bedömningarna för samma mätpunkt.
    expect(await count(`customer_legal_records WHERE id = $1`, [made.noticeHold.notice])).toBe(1)
    expect(await count(`customer_payment_demands WHERE id = $1`, [made.noticeHold.demand])).toBe(1)
    expect(await count(`customer_disconnection_reviews WHERE id = ANY ($1)`, [made.noticeHold.reviews])).toBe(2)
    expect(await count(`audit_logs WHERE entity_id = ANY ($1)`, [[made.noticeHold.demand, ...made.noticeHold.reviews]])).toBe(4)
    // Legal hold på en bedömning behåller hela bedömningshistoriken; underrättelsen gallras enligt sin egen klass.
    expect(await count(`customer_disconnection_reviews WHERE id = ANY ($1)`, [made.reviewHold.reviews])).toBe(2)
    expect(await count(`customer_legal_records WHERE id = $1`, [made.reviewHold.notice])).toBe(0)
    expect(await count(`customer_payment_demands WHERE id = $1`, [made.reviewHold.demand])).toBe(0)
    // Bolag B rörs inte av gallringen för bolag A.
    expect(await count(`customer_legal_records WHERE company_id = $1`, [B])).toBe(1)
    expect(await count(`customer_payment_demands WHERE company_id = $1`, [B])).toBe(1)
    expect(await count(`customer_disconnection_reviews WHERE company_id = $1`, [B])).toBe(2)
  }, 30_000)

  it('gallringen körs bara av service_role', async () => {
    const grants = (await db.query<{ grantee: string }>(`SELECT grantee FROM information_schema.routine_privileges
      WHERE routine_name = 'gridex_purge_customer_legal_records_v1' AND grantee IN ('anon', 'authenticated', 'PUBLIC')`)).rows
    expect(grants).toEqual([])
  }, 30_000)
})
