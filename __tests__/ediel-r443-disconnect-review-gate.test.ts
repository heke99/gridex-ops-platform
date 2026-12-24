// r443: C01, C05
// R44.3 rad 97 (C01, EL 9 kap. 23 c §). Z08H-kön prövar en aktuell, persisterad prövning
// av klagomål och tvistlösning för samma ärende. Tabellen och funktionen körs ur
// migreringen 20261222200000 i PGlite; bara bolagsbehörigheten är en testinställning.
import { seedDisconnectionReviewScope } from './helpers/disconnectionReviewScope'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DISCONNECTION_FRESHNESS_TABLES_SQL } from './helpers/disconnectionFreshnessTables'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { recordDisconnectionReview, disconnectionReviewGaps, type DisconnectionReviewInput } from '@/lib/customer-legal/disconnectionReview'
import { readSupplyRescissionMandate } from '@/lib/ediel/production/supplyRescissionOperation'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), cust = id(6), biz = id(16), custB = id(26), contract = id(9), point = id(8), actor = id(3)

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
  await db().exec(readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200000_customer_disconnection_reviews.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200100_customer_disconnection_review_rule.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200400_customer_disconnection_assessment.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261223800000_complaint_block_review_all_users.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private'),($3,$2,'business'),($4,$5,'private')`, [cust, A, biz, custB, B])
  await seedDisconnectionReviewScope(db(), contract, point)
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(async () => {
  await db().exec('DELETE FROM customer_disconnection_reviews; DELETE FROM customer_legal_records; DELETE FROM audit_logs')
})

const on = '2026-12-10'
const today = new Date(on + 'T09:00:00Z')
const basis = (customerId = cust) => ({ status: 'authorized', version: 1, owner: 'immutable-national-supply-rescission-mandate-v1', companyId: A,
  actorUserId: actor, mandateId: id(30), environment: 'test', periodId: id(4), rulePackId: id(5), customerId, siteId: id(7), pointId: point,
  contractId: contract, contractHash: 'a'.repeat(64), externalPoint: '735123456789012345', identityAgency: '9', gridArea: 'TES', legalActorId: id(10),
  legalSenderId: '12345', legalReceiverId: '54321', balanceResponsibleId: '33333', sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64),
  effectiveAt: on + 'T10:00:00Z', lineItemReference: 'H' + id(30).replaceAll('-', ''), documentReference: 'H' + id(30).replaceAll('-', ''),
  customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' } })
async function queue(now = today, customerId = cust) {
  port.rpcOverride = name => name === 'ediel_read_supply_rescission_mandate_v1' ? { data: basis(customerId), error: null } : undefined
  try { return await readSupplyRescissionMandate({ companyId: A, actorUserId: actor, mandateId: id(30), now }) }
  finally { port.rpcOverride = null }
}
const review = (patch: Partial<DisconnectionReviewInput> = {}) => recordDisconnectionReview({
  companyId: A, customerId: cust, contractId: contract, meteringPointId: point, matter: 'D1', municipalityCode: '0180',
  actionOn: on, assessedOn: on, source: 'klagomalsregister KL-17', applicableLawReviewed: true,
  complaint: 'unanswered', resolution: 'pending', actorUserId: actor, ...patch,
})
const held = (...missing: string[]) => ({ status: 'held', missing: ['socialnamnd_ej_underrattad', ...missing] })

describe('C01 Z08H-kön prövar klagomål och tvist för samma ärende', () => {
  it('saknad prövning spärrar kön självständigt vid sidan av underrättelsen', async () => {
    expect(await queue()).toEqual(held('avbrottsprovning_saknas'))
  })

  it('bedömer klagomålet och tvistlösningen och deras undantag var för sig', async () => {
    await review()
    expect(await queue()).toEqual(held('C01_klagomal_obesvarat', 'C01_tvistlosning_pagar'))
    // Bara ett av två hinder har styrkt otillbörligt syfte: samma ärende hålls.
    await review({ complaintAbuseEstablished: true })
    expect(await queue()).toEqual(held('C01_tvistlosning_pagar'))
    await review({ resolutionAbuseEstablished: true })
    expect(await queue()).toEqual(held('C01_klagomal_obesvarat'))
    // Kvarstående tvist efter besvarat klagomål spärrar ensam.
    await review({ complaint: 'answered' })
    expect(await queue()).toEqual(held('C01_tvistlosning_pagar'))
    await review({ complaint: 'answered', resolution: 'pending', resolutionAbuseEstablished: true })
    // Cleared hindrances lead on to the C02 assessment, which is not documented here.
    expect(await queue()).toEqual(held('C02_bedomning_saknas'))
  })

  it('besvarat klagomål och avslutad tvist frigör aldrig kön; underrättelsen stoppar separat', async () => {
    await review({ complaint: 'answered', resolution: 'closed' })
    const result = await queue()
    expect(result).toEqual(held('C02_bedomning_saknas'))
    expect(result.status).toBe('held')
  })

  it('håller inaktuell prövning, annan åtgärdsdag, ofullständigt underlag och fel ärende', async () => {
    await review({ complaint: 'answered', resolution: 'closed' })
    expect(await queue(new Date('2026-12-10T23:30:00Z'))).toEqual(held('C01_provning_inaktuell'))
    await review({ complaint: 'answered', resolution: 'closed', actionOn: '2026-12-11' })
    expect(await queue()).toEqual(held('C01_provning_avser_annan_atgardsdag'))
    await review({ complaint: 'answered', resolution: 'closed', applicableLawReviewed: false })
    expect(await queue()).toEqual(held('C01_provning_ofullstandig'))
    await review({ complaint: 'answered', resolution: 'closed' })
    await recordCustomerLegalEvent({ companyId: A, kind: 'social_services_notice', customerId: cust, contractId: contract, meteringPointId: point,
      occurredOn: '2026-11-08', actorUserId: actor, details: { municipalityCode: '0180', paymentDemandReference: 'D2',
        paymentDemandSentOn: '2026-11-08', protectedCustomer: false, chosenMeasure: 'avbrott' } })
    expect(await queue()).toEqual({ status: 'held', missing: ['betalningsuppmaning_ej_styrkt', 'C01_provning_avser_annat_arende'] })
    await review({ complaint: 'answered', resolution: 'closed', matter: 'D2' })
    expect(await queue()).toEqual({ status: 'held', missing: ['betalningsuppmaning_ej_styrkt', 'C02_bedomning_saknas'] })
  })

  it('ny prövning ersätter den öppna utan att ändra historiken och loggas utan kunddetaljer', async () => {
    const first = await review()
    const second = await review({ complaint: 'answered', resolution: 'closed' })
    const rows = (await db().query<{ id: string, superseded_by: string | null, complaint: string }>(
      'SELECT id, superseded_by, complaint FROM customer_disconnection_reviews WHERE company_id=$1 ORDER BY created_at, superseded_by NULLS LAST', [A])).rows
    expect(rows).toEqual([{ id: first, superseded_by: second, complaint: 'unanswered' }, { id: second, superseded_by: null, complaint: 'answered' }])
    const audit = (await db().query<{ company_id: string, entity_id: string, new_values: Record<string, unknown> }>(
      `SELECT company_id, entity_id, new_values FROM audit_logs WHERE entity_type='customer_disconnection_review' ORDER BY new_values->>'supersedes' NULLS FIRST`)).rows
    expect(audit.map(row => [row.company_id, row.entity_id, row.new_values.supersedes ?? null])).toEqual([[A, first, null], [A, second, first]])
    expect(JSON.stringify(audit)).not.toContain('KL-17')
  })

  it('isolerar bolag: annat bolags kund, prövning och läsning', async () => {
    await expect(review({ companyId: B })).rejects.toThrow('disconnection_review_customer_not_in_company')
    await recordDisconnectionReview({ companyId: B, customerId: custB, contractId: contract, meteringPointId: point, matter: 'D1',
      municipalityCode: '0180', actionOn: on, assessedOn: on, source: 'bolag B', applicableLawReviewed: true,
      complaint: 'answered', resolution: 'closed', actorUserId: actor })
    // B:s fria prövning med samma avtal och mätpunkt gäller inte A:s kund.
    expect(await disconnectionReviewGaps(A, { customerId: cust, contractId: contract, pointId: point, actionAt: on + 'T10:00:00Z', matter: null }, today))
      .toEqual(['avbrottsprovning_saknas'])
    expect(await disconnectionReviewGaps(A, { customerId: custB, contractId: contract, pointId: point, actionAt: on + 'T10:00:00Z', matter: null }, today))
      .toEqual(['avbrottsprovning_saknas'])
    await review()
    await db().exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.company', '${B}', true)`)
    try {
      const visible = (await db().query<{ company_id: string }>('SELECT company_id FROM customer_disconnection_reviews')).rows
      expect(visible.map(row => row.company_id)).toEqual([B])
      await expect(db().query(`INSERT INTO customer_disconnection_reviews (company_id, customer_id, contract_id, metering_point_id, matter,
        municipality_code, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution)
        VALUES ($1,$2,$3,$4,'D1','0180',$5,$5,'x y z',true,'none','none')`, [B, custB, contract, point, on])).rejects.toThrow()
    } finally { await db().exec('ROLLBACK') }
    await expect(db().exec(`SET ROLE authenticated; SELECT public.gridex_record_customer_disconnection_review_v1(NULL, '{}'::jsonb, NULL)`))
      .rejects.toThrow(/permission denied/)
    await db().exec('RESET ROLE')
  })

  it('tillåter undantag bara för ett aktivt hinder och bara minsta data', async () => {
    await expect(review({ complaint: 'answered', complaintAbuseEstablished: true })).rejects.toThrow(/complaint_exception/)
    await expect(review({ resolution: 'closed', resolutionAbuseEstablished: true })).rejects.toThrow(/resolution_exception/)
    await expect(review({ municipalityCode: '180' })).rejects.toThrow()
    await expect(review({ note: 'fritext' } as never)).rejects.toThrow('disconnection_review_not_minimal')
  })

  // C01 gäller varje elanvändare (EL 9 kap. 23 c §, klagomål enligt 19 §); konsumentreglerna inte.
  it('företagskund: kön kräver dagens prövning av klagomål och tvist med uttryckligt beslut', async () => {
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['avbrottsprovning_saknas'] })
    const business = (patch: Partial<DisconnectionReviewInput> = {}) => review({ customerId: biz, municipalityCode: undefined, ...patch })
    await business()
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['C01_klagomal_obesvarat', 'C01_tvistlosning_pagar'] })
    // Otillbörligt syfte styrkt för bara ett hinder: det andra hindret spärrar.
    await business({ complaintAbuseEstablished: true })
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['C01_tvistlosning_pagar'] })
    await business({ resolutionAbuseEstablished: true })
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['C01_klagomal_obesvarat'] })
    await business({ complaintAbuseEstablished: true, resolutionAbuseEstablished: true })
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['avbrott_manuellt_beslut_saknas'] })
    await business({ complaintAbuseEstablished: true, resolutionAbuseEstablished: true, decision: 'proceed' })
    expect(await queue(today, biz)).toMatchObject({ status: 'authorized', customerId: biz })
    // Fri prövning utan hinder kräver också beslutet; inga konsumentregler (C02, socialnämnd) gäller.
    await business({ complaint: 'none', resolution: 'none', decision: 'hold' })
    expect(await queue(today, biz)).toEqual({ status: 'held', missing: ['avbrott_manuellt_beslut_saknas'] })
    await business({ complaint: 'none', resolution: 'none', decision: 'proceed' })
    expect(await queue(today, biz)).toMatchObject({ status: 'authorized' })
    expect(await queue(new Date('2026-12-11T09:00:00Z'), biz)).toEqual({ status: 'held', missing: ['C01_provning_inaktuell'] })
  }, 30_000)
})
