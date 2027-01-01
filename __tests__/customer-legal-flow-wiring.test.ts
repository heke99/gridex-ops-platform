// ediel-defect: G2-SLUTFAKTURA, G2-DODSBO-KONKURS, G2-HAVNING-SOCIALNAMND, G2-PRELFAKT-8M, G2-ANGERFUNKTION, G2-VILLKORSANDRING, G2-DYNPRIS-SAMTYCKE, G2-AVTALSSLUT-INFO, G2-NATAVTAL-ORDNING
// Steg 13: kund- och lagkraven i de verkliga flödena. Databasflödena körs i
// PGlite (riktiga migreringar); TS-flödena anropas med Supabase-transporten
// ersatt av samma PGlite-databas.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DISCONNECTION_FRESHNESS_TABLES_SQL } from './helpers/disconnectionFreshnessTables'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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
      const field = col === 'details->>supplyPeriodId' ? "details->>'supplyPeriodId'" : col
      params.push(value); return `${field} = $${params.length}`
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
    select: (cols: string) => { columns = cols === 'occurred_on' ? 'occurred_on::text' : cols; return q },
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
const mail = vi.hoisted(() => ({ sent: [] as Row[] }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: async (input: Row) => { mail.sent.push(input); return [] } }))

import { readSupplyRescissionMandate } from '@/lib/ediel/production/supplyRescissionOperation'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
import { PRELIMINARY_BILLING_LIMIT_WARNING, trackPreliminaryBilling } from '@/lib/customer-legal/preliminaryBilling'
import { registerTermsChangeNotice } from '@/lib/customer-legal/termsChange'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { DYNAMIC_PRICE_RISK_VERSION, confirmStaffDynamicPriceConsentForImport, ensureDynamicPriceConsentForSigning } from '@/lib/customer-legal/dynamicPriceConsent'
import { runContractEndNotices } from '@/lib/customer-legal/contractEndNotices'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), cust = id(6), biz = id(16), custB = id(26), contract = id(9), point = id(8), actor = id(3), portalOwner = id(41)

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
    CREATE TABLE public.customer_operation_tasks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid,
      metering_point_id uuid, task_type text NOT NULL, status text NOT NULL DEFAULT 'open', title text NOT NULL DEFAULT 't', description text, due_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid NOT NULL, status text,
      withdrawal_deadline_at timestamptz, actual_start_at timestamptz, contract_type text NOT NULL DEFAULT 'variable_monthly', ends_at timestamptz,
      price_snapshot jsonb, commercial_snapshot jsonb, contract_price_snapshot_id uuid, contract_offer_id uuid);
    CREATE TABLE public.customer_operation_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, customer_site_id uuid,
      metering_point_id uuid, job_type text NOT NULL, status text, payload jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, metering_point_id uuid, quality_status text,
      customer_id uuid, supply_period_id uuid, period_start timestamptz, period_end timestamptz, quantity_kwh numeric,
      source_message_id uuid, source_metering_value_id uuid, revision_number int, revision_status text, status text,
      billing_status text, billing_gate_status text, direction text, unit text);
    CREATE TABLE public.customer_supply_periods (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid,
      contract_id uuid, start_date date, end_date date);
    CREATE TABLE public.billing_underlays (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid,
      contract_id uuid, supply_period_id uuid, billing_period_start date, billing_period_end date, energy_direction text,
      status text, readiness_status text, missing_values_count int, total_kwh numeric);
    CREATE SCHEMA gridex_billing_source;
    CREATE TABLE gridex_billing_source.underlay_bindings (underlay_id uuid PRIMARY KEY, company_id uuid, source_basis jsonb,
      source_basis_hash text, exact_total_kwh numeric);
    CREATE TABLE gridex_billing_source.correction_journal (company_id uuid, underlay_id uuid);
  `)
  await db().exec(readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212520000_customer_legal_flow_gates.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212530000_customer_legal_signing_notices_grid.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212540000_grid_agreement_rejection_structured_code.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261216000713_ediel_contract_notice_calendar.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200000_customer_disconnection_reviews.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200100_customer_disconnection_review_rule.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200400_customer_disconnection_assessment.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261223800000_complaint_block_review_all_users.sql', 'utf8'))
  await db().exec('ALTER TABLE customer_supply_periods ADD actual_start_date date, ADD actual_end_date date, ADD market_start_at timestamptz, ADD market_end_at timestamptz')
  await db().exec(readFileSync('supabase/migrations/20261220000300_preliminary_billing_watch_binding.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  const evidence = readFileSync('supabase/migrations/20270120679703_signing_evidence_and_legal_records.sql', 'utf8')
  const slice = (from: string, to: string) => evidence.slice(evidence.indexOf(from), evidence.indexOf(to))
  await db().exec(slice('CREATE FUNCTION pg_temp.patch_function', "SELECT pg_temp.patch_function('public.gridex_finalize_signature"))
  await db().exec(slice("SELECT pg_temp.patch_function('public.gridex_customer_legal_allowed_keys_v1", 'CREATE FUNCTION public.gridex_close_consent_for_revoked_link_v1'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private'),($3,$2,'business'),($4,$5,'private')`, [cust, A, biz, custB, B])
}, 60_000)
afterAll(async () => { await db().close() })

describe('slutfaktura (fakturering)', () => {
  it('en slutfakturauppgift öppnar bevakningen med sex veckors frist och stängs med uppgiften', async () => {
    const task = (await db().query<{ id: string; due_at: string }>(`INSERT INTO customer_operation_tasks (company_id, customer_id, metering_point_id, task_type, metadata)
      VALUES ($1,$2,$3,'final_invoice_pending', jsonb_build_object('supply_end_date','2027-03-31','contract_id',$4::text)) RETURNING id, due_at::text`, [A, cust, point, contract])).rows[0]
    const watch = (await db().query<Row>(`SELECT kind, occurred_on::text, due_by::text, closed_at FROM customer_legal_records WHERE kind = 'final_invoice_watch'`)).rows
    expect(watch).toEqual([{ kind: 'final_invoice_watch', occurred_on: '2027-03-31', due_by: '2027-05-12', closed_at: null }])
    expect(task.due_at).toMatch(/^2027-05-12 /)
    await db().query(`UPDATE customer_operation_tasks SET status = 'completed' WHERE id = $1`, [task.id])
    expect((await db().query<Row>(`SELECT closed_at IS NOT NULL AS closed FROM customer_legal_records WHERE kind = 'final_invoice_watch'`)).rows).toEqual([{ closed: true }])
  })
})

describe('dödsbo och konkursbo (avtal)', () => {
  it('ett öppet bo spärrar nya kundavtal tills företrädaren beslutat att avtalet tas över', async () => {
    await recordCustomerLegalEvent({ companyId: A, kind: 'estate_case', customerId: cust, occurredOn: '2027-01-10',
      details: { estateKind: 'dodsbo', representativeRole: 'dodsbodelagare', representativeVerified: false }, actorUserId: actor })
    await expect(db().query(`INSERT INTO customer_contracts (company_id, customer_id) VALUES ($1,$2)`, [A, cust])).rejects.toThrow('customer_estate_contract_blocked')
    // Andra kunder och bolag påverkas inte.
    await db().query(`INSERT INTO customer_contracts (company_id, customer_id) VALUES ($1,$2)`, [B, custB])
    await db().query(`UPDATE customer_legal_records SET details = details || '{"representativeVerified":true,"contractDecision":"overtas"}' WHERE kind = 'estate_case'`)
    await db().query(`INSERT INTO customer_contracts (company_id, customer_id) VALUES ($1,$2)`, [A, cust])
    await db().query(`UPDATE customer_legal_records SET closed_at = now() WHERE kind = 'estate_case'`)
  })
})

describe('hävning: socialnämnden före avbrott', () => {
  const basis = () => ({ status: 'authorized', version: 1, owner: 'immutable-national-supply-rescission-mandate-v1', companyId: A, actorUserId: actor, mandateId: id(30),
    environment: 'test', periodId: id(4), rulePackId: id(5), customerId: cust, siteId: id(7), pointId: point, contractId: contract, contractHash: 'a'.repeat(64),
    externalPoint: '735123456789012345', identityAgency: '9', gridArea: 'TES', legalActorId: id(10), legalSenderId: '12345', legalReceiverId: '54321',
    balanceResponsibleId: '33333', sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64), effectiveAt: '2026-10-16T12:30:00Z',
    lineItemReference: 'H' + id(30).replaceAll('-', ''), documentReference: 'H' + id(30).replaceAll('-', ''), customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' } })
  const input = { companyId: A, actorUserId: actor, mandateId: id(30) }
  async function mandate(customerId = cust) {
    port.rpcOverride = name => name === 'ediel_read_supply_rescission_mandate_v1'
      ? { data: { ...basis(), customerId }, error: null } : undefined
    try {
      return await readSupplyRescissionMandate(input)
    } finally {
      port.rpcOverride = null
    }
  }

  it('håller konsumentärendet tills avtal, mätpunkt och rätt uppmaning kan styrkas', async () => {
    expect(await mandate()).toEqual({ status: 'held', missing: ['socialnamnd_ej_underrattad', 'avbrottsprovning_saknas'] })
    const record = await recordCustomerLegalEvent({ companyId: A, kind: 'social_services_notice', customerId: cust, occurredOn: '2027-02-01',
      details: { municipalityCode: '0180', paymentDemandReference: 'BET-1', paymentDemandSentOn: '2027-02-01', protectedCustomer: false, chosenMeasure: 'avvaktan' }, actorUserId: actor })
    expect(await mandate()).toEqual({ status: 'held', missing: ['vald_atgard_ar_inte_avbrott', 'avbrottsprovning_saknas'] })
    await db().query(`UPDATE customer_legal_records SET details = details || '{"chosenMeasure":"avbrott"}' WHERE id = $1`, [record])
    const mismatch = { status: 'held', missing: ['underrattelse_avtal_eller_matpunkt_avviker', 'avbrottsprovning_saknas'] }
    expect(await mandate()).toEqual(mismatch)
    for (const [k, m] of [[id(60), point], [contract, id(61)]]) {
      await db().query('UPDATE customer_legal_records SET contract_id=$1, metering_point_id=$2 WHERE id=$3', [k, m, record])
      expect(await mandate()).toEqual(mismatch)
    }
    await db().query('UPDATE customer_legal_records SET contract_id=$1, metering_point_id=$2 WHERE id=$3', [contract, point, record])
    expect(await mandate()).toEqual({ status: 'held', missing: ['betalningsuppmaning_ej_styrkt', 'avbrottsprovning_saknas'] })
    await recordCustomerLegalEvent({ companyId: A, kind: 'social_services_notice', customerId: cust, occurredOn: '2027-02-02',
      contractId: contract, meteringPointId: point,
      details: { municipalityCode: '0180', paymentDemandReference: 'BET-2', paymentDemandSentOn: '2027-02-02', protectedCustomer: false, chosenMeasure: 'avbrott' }, actorUserId: actor })
    expect(await mandate()).toEqual({ status: 'held', missing: ['flera_oppna_underrattelser', 'avbrottsprovning_saknas'] })
  })

  it('företagskund: bara C01/C05-prövningen gäller; annat bolags företagskund godtas inte', async () => {
    // C01/C05 gäller varje elanvändare; socialnämnden bara konsumenter.
    expect(await mandate(biz)).toEqual({ status: 'held', missing: ['avbrottsprovning_saknas'] })
    await db().query(`INSERT INTO customer_disconnection_reviews (company_id, customer_id, contract_id, metering_point_id, matter,
      action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution, decision, created_by)
      VALUES ($1,$2,$3,$4,'F1','2026-10-16',(now() AT TIME ZONE 'Europe/Stockholm')::date,'register R1',true,'none','none','proceed',$5)`,
      [A, biz, contract, point, actor])
    try {
      expect(await mandate(biz)).toMatchObject({ status: 'authorized', companyId: A, customerId: biz })
    } finally {
      await db().query('DELETE FROM customer_disconnection_reviews WHERE customer_id=$1', [biz])
    }
    await db().query("UPDATE customers SET customer_type='business' WHERE id=$1", [custB])
    try {
      expect(await mandate(custB)).toEqual({ status: 'held', missing: ['socialnamnd_ej_underrattad', 'avbrottsprovning_saknas'] })
    } finally {
      await db().query("UPDATE customers SET customer_type='private' WHERE id=$1", [custB])
    }
  }, 30_000)
})

describe('preliminär fakturering', () => {
  const scope = { companyId: A, customerId: cust, meteringPointId: point, contractId: contract, supplyPeriodId: id(901) }
  const january = { periodStart: '2026-12-31T23:00:00Z', periodEnd: '2027-01-31T23:00:00Z' }
  const september = { periodStart: '2027-08-31T22:00:00Z', periodEnd: '2027-09-30T22:00:00Z' }

  it('varnar först efter åtta månader och skiljer på leveransperioderna vid samma mätpunkt', async () => {
    await db().query(`INSERT INTO customer_supply_periods VALUES
      ($1,$2,$3,$4,$5,'2027-01-01','2027-09-30'), ($6,$2,$3,$4,$5,'2027-10-01',NULL)`, [scope.supplyPeriodId, A, cust, point, contract, id(902)])
    expect(await trackPreliminaryBilling({ ...scope, ...january })).toMatchObject({ reductionPercent: 0, warning: null })
    expect(await trackPreliminaryBilling({ ...scope, periodStart: '2027-07-31T22:00:00Z', periodEnd: september.periodStart }))
      .toEqual({ reductionPercent: 0, consecutiveMonths: 8, warning: null })
    expect(await trackPreliminaryBilling({ ...scope, ...september }))
      .toEqual({ reductionPercent: 15, consecutiveMonths: 9, warning: PRELIMINARY_BILLING_LIMIT_WARNING })
    expect(await trackPreliminaryBilling({ ...scope, supplyPeriodId: id(902), periodStart: september.periodEnd, periodEnd: '2027-10-31T23:00:00Z' }))
      .toEqual({ reductionPercent: 0, consecutiveMonths: 1, warning: null })
  })

  it('registrerar varje saknad delperiod bara en gång även samma dag', async () => {
    const supplyPeriodId = id(915)
    await db().query(`INSERT INTO customer_supply_periods VALUES ($1,$2,$3,$4,$5,'2027-01-01',NULL)`, [supplyPeriodId, A, cust, point, contract])
    const split = '2027-01-01T04:30:00.000123Z'
    for (const window of [{ ...january, periodEnd: split }, { ...january, periodStart: split }]) {
      for (let i = 0; i < 2; i++) await trackPreliminaryBilling({ ...scope, ...window, supplyPeriodId })
    }
    const records = await db().query(`SELECT details->>'watchEnd' AS until FROM customer_legal_records
      WHERE details->>'supplyPeriodId'=$1 ORDER BY until`, [supplyPeriodId])
    expect(records.rows).toEqual([{ until: split }, { until: '2027-01-31T23:00:00.000000Z' }])
  })

  it('prövar verkliga gränser även med öppen bevakning', async () => {
    const supplyPeriodId = id(916)
    await db().query(`INSERT INTO customer_supply_periods VALUES ($1,$2,$3,$4,$5,'2026-01-01',NULL)`, [supplyPeriodId, A, cust, point, contract])
    await trackPreliminaryBilling({ ...scope, ...january, supplyPeriodId })
    for (const assignment of [
      "market_end_at='2027-09-30 21:59:59.999999Z'",
      "market_end_at=NULL, market_start_at='2027-08-31 22:00:00.000001Z'",
      "market_start_at=NULL, actual_end_date='2027-09-29'",
      "actual_end_date=NULL, actual_start_date='2027-09-02'",
    ]) {
      await db().query(`UPDATE customer_supply_periods SET ${assignment} WHERE id=$1`, [supplyPeriodId])
      await expect(trackPreliminaryBilling({ ...scope, ...september, supplyPeriodId })).rejects.toThrow('customer_legal_invalid_input')
    }
  })

  it('avvisar fel kund, avtal och en mikrosekund utanför leveransperioden vid öppning', async () => {
    const supplyPeriodId = id(903)
    await db().query(`INSERT INTO customer_supply_periods VALUES ($1,$2,$3,$4,$5,'2027-01-01','2027-01-31')`, [supplyPeriodId, A, cust, point, contract])
    for (const change of [{ customerId: biz }, { contractId: id(904) }, { periodStart: '2026-12-31T22:59:59.999999Z' },
      { periodEnd: '2027-01-31T23:00:00.000001Z' }]) {
      await expect(trackPreliminaryBilling({ ...scope, ...january, supplyPeriodId, ...change })).rejects.toThrow('customer_legal_invalid_input')
    }
    const records = await db().query(`SELECT id FROM customer_legal_records WHERE details->>'supplyPeriodId'=$1`, [supplyPeriodId])
    expect(records.rows).toHaveLength(0)
  })
})

describe('ångerfunktionen i kundportalen', () => {
  it('registrerar ånger med kvitto inom fristen, och bara för kundens egna avtal', async () => {
    const own = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, withdrawal_deadline_at, actual_start_at)
      VALUES ($1,$2,'2027-03-14T22:59:59Z','2027-03-05T00:00:00Z') RETURNING id`, [A, biz])).rows[0].id
    const receipt = await submitPortalWithdrawal({ companyId: A, customerIds: [biz], contractId: own, actorUserId: portalOwner, now: new Date('2027-03-10T10:00:00Z') })
    expect(receipt).toMatchObject({ contractId: own, receivedOn: '2027-03-10', withinDeadline: true })
    const row = (await db().query<{ details: Row }>(`SELECT details FROM customer_legal_records WHERE kind = 'withdrawal_request'`)).rows[0]
    // Leveransen har startat, men kunden har inte begärt det. Startdagen är inget bevis för en begäran.
    expect(row.details).toMatchObject({ receiptReference: receipt.reference, channel: 'portal', earlyStartRequested: false, withinDeadline: true })
    await expect(submitPortalWithdrawal({ companyId: A, customerIds: [cust], contractId: own, actorUserId: portalOwner })).rejects.toThrow('portal_withdrawal_contract_not_found')
    await expect(submitPortalWithdrawal({ companyId: B, customerIds: [biz], contractId: own, actorUserId: portalOwner })).rejects.toThrow('portal_withdrawal_contract_not_found')
  })

  // Huvudplan H32 — F005
  it('sparar vem som ångrade, och ett nytt tryck ger samma kvitto i stället för en ny ånger', async () => {
    const pending = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, withdrawal_deadline_at)
      VALUES ($1,$2,'2027-04-14T21:59:59Z') RETURNING id`, [A, biz])).rows[0].id
    const first = await submitPortalWithdrawal({ companyId: A, customerIds: [biz], contractId: pending, actorUserId: portalOwner, now: new Date('2027-04-10T10:00:00Z') })
    const again = await submitPortalWithdrawal({ companyId: A, customerIds: [biz], contractId: pending, actorUserId: portalOwner, now: new Date('2027-04-11T10:00:00Z') })
    expect(again).toMatchObject({ reference: first.reference, withinDeadline: true })
    const rows = (await db().query<{ created_by: string | null }>(`SELECT created_by FROM customer_legal_records WHERE kind = 'withdrawal_request' AND contract_id = $1`, [pending])).rows
    expect(rows).toEqual([{ created_by: portalOwner }])
  })

  it('registrerar ingen ny ånger när personalen redan har en öppen ånger för avtalet', async () => {
    const staffOpen = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, withdrawal_deadline_at)
      VALUES ($1,$2,'2027-05-14T21:59:59Z') RETURNING id`, [A, biz])).rows[0].id
    await recordCustomerLegalEvent({ companyId: A, kind: 'withdrawal_request', customerId: biz, contractId: staffOpen, occurredOn: '2027-05-02', details: { channel: 'phone' }, actorUserId: actor })
    await expect(submitPortalWithdrawal({ companyId: A, customerIds: [biz], contractId: staffOpen, actorUserId: portalOwner, now: new Date('2027-05-03T10:00:00Z') }))
      .rejects.toThrow('portal_withdrawal_already_registered')
    const rows = (await db().query(`SELECT 1 FROM customer_legal_records WHERE kind = 'withdrawal_request' AND contract_id = $1`, [staffOpen])).rows
    expect(rows).toHaveLength(1)
  })

  it('kräver en inloggad användare som aktör', async () => {
    const pending = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, withdrawal_deadline_at)
      VALUES ($1,$2,'2027-04-14T21:59:59Z') RETURNING id`, [A, biz])).rows[0].id
    await expect(submitPortalWithdrawal({ companyId: A, customerIds: [biz], contractId: pending, actorUserId: '' })).rejects.toThrow('portal_withdrawal_actor_required')
  })
})

describe('villkorsändring', () => {
  it('registreras bara med särskilt meddelande, skäl, uppsägningsrätt och två månader för konsument', async () => {
    const c = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id) VALUES ($1,$2) RETURNING id`, [B, custB])).rows[0].id
    const base = { companyId: B, contractId: c, noticeSentOn: '2027-01-01', effectiveOn: '2027-03-01', reason: 'Ökade nätkostnader', terminationRightStated: true,
      noticeReference: 'VA-1', channel: 'email' as const, actorUserId: actor }
    await expect(registerTermsChangeNotice({ ...base, effectiveOn: '2027-02-01' })).rejects.toThrow('terms_change_notice_invalid:for_kort_framforhallning')
    await expect(registerTermsChangeNotice({ ...base, companyId: A })).rejects.toThrow('terms_change_contract_not_found')
    expect(await registerTermsChangeNotice(base)).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('dynamiskt pris: samtycke i signeringen', () => {
  it('kräver samtycke före signering och spärrar signerat avtal utan samtycke', async () => {
    const c = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type) VALUES ($1,$2,'pending_signature','variable_hourly') RETURNING id`, [B, custB])).rows[0].id
    await expect(db().query(`UPDATE customer_contracts SET status = 'signed' WHERE id = $1`, [c])).rejects.toThrow('dynamic_price_consent_required')
    const args = { companyId: B, customerId: custB, contractId: c, contractType: 'variable_hourly', riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: '2027-01-05' }
    await expect(ensureDynamicPriceConsentForSigning({ ...args, accepted: false })).rejects.toThrow('dynamic_price_consent_required')
    expect(await ensureDynamicPriceConsentForSigning({ ...args, accepted: true })).toBe('recorded')
    expect(await ensureDynamicPriceConsentForSigning({ ...args, accepted: true })).toBe('existing')
    await db().query(`UPDATE customer_contracts SET status = 'signed' WHERE id = $1`, [c])
    // Månadsrörligt pris kräver inget samtycke.
    expect(await ensureDynamicPriceConsentForSigning({ ...args, contractType: 'variable_monthly', accepted: false })).toBe('not_required')
    await db().query(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type) VALUES ($1,$2,'signed','variable_monthly')`, [B, custB])
  })
})

describe('dynamiskt pris: personalen bekräftar samtycket vid import av signerat avtal', () => {
  const staff = id(41)
  const hourly = async (company: string, customer: string) => (await db().query<{ id: string }>(
    `INSERT INTO customer_contracts (company_id, customer_id, status, contract_type) VALUES ($1,$2,'draft','variable_hourly') RETURNING id`, [company, customer])).rows[0].id
  const consents = async (contractId: string) => (await db().query<Row>(
    `SELECT company_id, created_by, details FROM customer_legal_records WHERE kind = 'dynamic_price_consent' AND contract_id = $1`, [contractId])).rows

  it('utan kryss nekas importen: inget samtycke och triggern spärrar signeringen', async () => {
    const c = await hourly(B, custB)
    await expect(confirmStaffDynamicPriceConsentForImport({ companyId: B, customerId: custB, contractId: c, confirmed: false, actorUserId: staff, today: '2027-01-05' }))
      .rejects.toThrow('dynamic_price_consent_required')
    expect(await consents(c)).toEqual([])
    await expect(db().query(`UPDATE customer_contracts SET status = 'signed' WHERE id = $1`, [c])).rejects.toThrow('dynamic_price_consent_required')
  })

  it('med kryss registreras samtycket med personalen som aktör i bolaget, och signeringen godkänns', async () => {
    const c = await hourly(B, custB)
    expect(await confirmStaffDynamicPriceConsentForImport({ companyId: B, customerId: custB, contractId: c, confirmed: true, actorUserId: staff, today: '2027-01-05' })).toBe('recorded')
    expect(await consents(c)).toEqual([{ company_id: B, created_by: staff, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'staff_confirmed_signed_agreement' } }])
    const audit = (await db().query<Row>(`SELECT company_id, actor_user_id FROM audit_logs WHERE entity_type = 'customer_legal_record' AND entity_id IN
      (SELECT id::text FROM customer_legal_records WHERE contract_id = $1)`, [c])).rows
    expect(audit).toEqual([{ company_id: B, actor_user_id: staff }])
    await db().query(`UPDATE customer_contracts SET status = 'signed' WHERE id = $1`, [c])
  })

  it('ett avtal i ett annat bolag kan inte få samtycke via fel bolag', async () => {
    const c = await hourly(B, custB)
    await expect(confirmStaffDynamicPriceConsentForImport({ companyId: A, customerId: custB, contractId: c, confirmed: true, actorUserId: staff, today: '2027-01-05' }))
      .rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    expect(await consents(c)).toEqual([])
  })

  it('månadsrörligt avtal kräver inget kryss', async () => {
    const c = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, status) VALUES ($1,$2,'draft') RETURNING id`, [B, custB])).rows[0].id
    expect(await confirmStaffDynamicPriceConsentForImport({ companyId: B, customerId: custB, contractId: c, confirmed: false, actorUserId: staff, today: '2027-01-05' })).toBe('not_required')
  })
})

describe('information före avtalets slut (cronsteg)', () => {
  it('A01 behåller tjänsterollens exklusiva anrop och låst sökväg för urvalet', async () => {
    const access = await db().query(`SELECT prosecdef, 'search_path=pg_catalog, pg_temp' = ANY(proconfig) AS fixed_path,
        has_function_privilege('service_role', oid, 'EXECUTE') AS service,
        has_function_privilege('authenticated', oid, 'EXECUTE') AS signed_in,
        has_function_privilege('anon', oid, 'EXECUTE') AS guest
      FROM pg_proc WHERE oid = 'public.gridex_list_due_contract_end_notices_v1(date,integer)'::regprocedure`)
    expect(access.rows).toEqual([{ prosecdef: true, fixed_path: true, service: true, signed_in: false, guest: false }])
  })

  it.each(['date', 'timestamptz'].flatMap(type =>
    ['Asia/Tokyo', 'UTC', 'Europe/Stockholm'].map(zone => ({ type, zone })),
  ))('A01 bevarar svensk slutdag och uppgiftsfrist för $type i $zone', async ({ type, zone }) => {
    await db().exec('BEGIN')
    try {
      await db().query("SELECT set_config('TimeZone', $1, true)", [zone])
      if (type === 'date') {
        await db().exec("ALTER TABLE customer_contracts ALTER COLUMN ends_at TYPE date USING (ends_at AT TIME ZONE 'Europe/Stockholm')::date")
      }
      const endDay = "date '2027-01-30' + $4::integer"
      const endValue = type === 'date' ? endDay : `(${endDay})::timestamp AT TIME ZONE 'Europe/Stockholm'`
      for (const days of [59, 60, 90, 91]) {
        await db().query(`INSERT INTO customer_contracts (id, company_id, customer_id, status, contract_type, ends_at)
          VALUES ($1, $2, $3, 'active', 'fixed', ${endValue})`,
          [id(1000 + days), B, custB, days])
      }
      // A contract referring to another company's customer must not be handed off.
      await db().query(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, ends_at)
        VALUES ($1, $2, 'active', 'fixed', '2027-04-15')`, [A, custB])
      const input = { today: '2027-01-30', limit: 50 }
      expect(await runContractEndNotices(input)).toMatchObject({ scanned: 2, manual: 2, failed: 0, sent: 0 })
      const tasks = await db().query(`SELECT t.company_id, t.customer_id, r.contract_id, t.metadata->>'contract_ends_on' AS ends_on,
          (t.due_at AT TIME ZONE 'Europe/Stockholm')::date::text AS task_by, r.due_by::text
        FROM customer_operation_tasks t JOIN customer_legal_records r
          ON r.company_id = t.company_id AND r.customer_id = t.customer_id AND r.contract_id::text = t.metadata->>'contract_id'
        WHERE t.task_type = 'contract_end_notice_manual' AND r.kind = 'contract_end_notice' ORDER BY r.due_by`)
      expect(tasks.rows).toEqual([
        { company_id: B, customer_id: custB, contract_id: id(1060), ends_on: '2027-03-31', task_by: '2027-01-30', due_by: '2027-01-30' },
        { company_id: B, customer_id: custB, contract_id: id(1090), ends_on: '2027-04-30', task_by: '2027-03-01', due_by: '2027-03-01' },
      ])
      expect(await runContractEndNotices(input)).toMatchObject({ scanned: 0, manual: 0, failed: 0 })
      expect((await db().query('SHOW TimeZone')).rows).toEqual([{ TimeZone: zone }])
    } finally {
      await db().exec('ROLLBACK')
    }
  })

  it('A01 återanvänder endast exakt samma öppna överlämning vid upprepad registrering', async () => {
    try {
      const details = { contractEndsOn: '2027-05-01', channel: 'manual_review_required', noticeReference: id(1070) }
      const event = { companyId: B, customerId: custB, contractId: id(1071), kind: 'contract_end_notice' as const,
        occurredOn: '2027-02-15', dueBy: '2027-03-02', actorUserId: null, details }
      const first = await recordCustomerLegalEvent(event)
      await expect(recordCustomerLegalEvent(event)).resolves.toBe(first)
      await expect(recordCustomerLegalEvent({ ...event, details: { ...details, noticeReference: id(1072) } })).rejects.toThrow()
      await expect(recordCustomerLegalEvent({ ...event, companyId: A })).rejects.toThrow()
      await expect(recordCustomerLegalEvent({ ...event, dueBy: '2027-03-03' })).rejects.toThrow()
      await db().query('UPDATE customer_legal_records SET closed_at = now() WHERE id = $1', [first])
      await expect(recordCustomerLegalEvent(event)).rejects.toThrow()
    } finally {
      await db().query('DELETE FROM customer_legal_records WHERE company_id = $1 AND contract_id = $2', [B, id(1071)])
    }
  })

  it('säkras för handläggning 90–60 dagar före slut även när en e-postadress finns', async () => {
    await db().query(`UPDATE customers SET email = 'kund@example.test', full_name = 'Kund B' WHERE id = $1`, [custB])
    const due = (await db().query<{ id: string }>(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, ends_at) VALUES
      ($1,$2,'active','fixed','2027-04-30T22:00:00Z') RETURNING id`, [B, custB])).rows[0].id
    await db().query(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, ends_at) VALUES ($1,$2,'active','fixed','2027-08-30T22:00:00Z')`, [B, custB])
    mail.sent.length = 0
    expect(await runContractEndNotices({ today: '2027-02-15', limit: 50 })).toEqual({ scanned: 1, sent: 0, manual: 1, withoutEmail: 0, failed: 0 })
    expect(mail.sent).toEqual([])
    const row = (await db().query<Row>(`SELECT contract_id, due_by::text, details->>'channel' AS channel FROM customer_legal_records WHERE kind = 'contract_end_notice'`)).rows
    expect(row).toEqual([{ contract_id: due, due_by: '2027-03-02', channel: 'manual_review_required' }])
    expect(await runContractEndNotices({ today: '2027-02-16', limit: 50 })).toEqual({ scanned: 0, sent: 0, manual: 0, withoutEmail: 0, failed: 0 })
    // Utan e-post: en operatörsuppgift per avtal, en gång.
    await db().query(`UPDATE customers SET email = NULL WHERE id = $1`, [custB])
    await db().query(`INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, ends_at) VALUES ($1,$2,'active','fixed','2027-05-10T22:00:00Z')`, [B, custB])
    expect(await runContractEndNotices({ today: '2027-02-16', limit: 50 })).toEqual({ scanned: 1, sent: 0, manual: 1, withoutEmail: 1, failed: 0 })
    expect(await runContractEndNotices({ today: '2027-02-17', limit: 50 })).toEqual({ scanned: 0, sent: 0, manual: 0, withoutEmail: 0, failed: 0 })
    const manual = (await db().query<Row>(`SELECT company_id, status, metadata->>'contract_ends_on' AS ends FROM customer_operation_tasks WHERE task_type = 'contract_end_notice_manual' ORDER BY ends`)).rows
    expect(manual).toEqual([{ company_id: B, status: 'open', ends: '2027-05-01' }, { company_id: B, status: 'open', ends: '2027-05-11' }])
  })
})

describe('nätavtal: nätägarens prövning räcker', () => {
  it('en avvisning för saknat nätavtal skapar en kunduppgift, en gång', async () => {
    const job = (payload: Row) => db().query(`INSERT INTO customer_operation_jobs (company_id, customer_id, job_type, payload) VALUES ($1,$2,'dispatch_lifecycle_notification',$3)`, [A, cust, JSON.stringify(payload)])
    const tasks = () => db().query<Row>(`SELECT customer_id, metadata->>'recognition' AS recognition FROM customer_operation_tasks WHERE task_type = 'grid_agreement_missing' ORDER BY customer_id`).then((r) => r.rows)
    const fallbacks = () => db().query(`SELECT 1 FROM audit_logs WHERE action = 'grid_agreement_rejection.text_fallback'`).then((r) => r.rows.length)
    await job({ event_type: 'supplier_switch.rejected', payload: { reason: 'Felaktig mätpunkt', reason_code: 'E10' } })
    expect(await tasks()).toEqual([])
    // Strukturerad kod E37 (Bilaga 4, fält 324) känns igen utan text.
    await job({ event_type: 'supplier_switch.rejected', payload: { rejection: { reason_code: 'E37' } } })
    await job({ event_type: 'supplier_switch.rejected', payload: { rejection: { reason_code: 'E37' } } })
    expect(await tasks()).toEqual([{ customer_id: cust, recognition: 'structured_code_E37' }])
    expect(await fallbacks()).toBe(0)
    // Reserv: bara text, och reserven loggas.
    await db().query(`INSERT INTO customer_operation_jobs (company_id, customer_id, job_type, payload) VALUES ($1,$2,'dispatch_lifecycle_notification',$3)`,
      [B, custB, JSON.stringify({ event_type: 'supplier_switch.rejected', payload: { reason: 'Kunden saknar nätavtal' } })])
    expect((await tasks()).map((t) => t.recognition)).toContain('text_fallback')
    expect(await fallbacks()).toBe(1)
  })
})

it('stänger först när slutvärdet har bundits till exakt bevakat underlag', async () => {
  const p2 = id(48), supply = id(905), underlay = id(906), reading = id(907), message = id(908)
  const scope = { companyId: A, customerId: cust, meteringPointId: p2, contractId: contract, supplyPeriodId: supply }
  const periodStart = '2026-12-31T23:00:00Z', periodEnd = '2027-01-31T23:00:00Z'
  await db().query(`INSERT INTO customer_supply_periods VALUES ($1,$2,$3,$4,$5,'2027-01-01',NULL)`, [supply, A, cust, p2, contract])
  await trackPreliminaryBilling({ ...scope, periodStart, periodEnd })
  const open = async () => (await db().query(`SELECT id FROM customer_legal_records WHERE company_id=$1 AND metering_point_id=$2
    AND kind='preliminary_billing_watch' AND closed_at IS NULL`, [A, p2])).rows.length
  for (const quality of ['estimated', '21', '56', 'measured']) {
    await db().query(`INSERT INTO normalized_metering_values (company_id, metering_point_id, quality_status) VALUES ($1,$2,$3)`, [A, p2, quality])
    expect(await open()).toBe(1)
  }
  await db().query(`INSERT INTO normalized_metering_values VALUES
    ($1,$2,$3,NULL,$4,$5,$6,$7,2,$8,gen_random_uuid(),1,'current','stored','billable','eligible','consumption','kWh')`,
  [reading, A, p2, cust, supply, periodStart, periodEnd, message])
  await db().query(`INSERT INTO billing_underlays VALUES
    ($1,$2,$3,$4,$5,$6,'2027-01-01','2027-02-01','consumption','validated','ready',0,2)`, [underlay, A, cust, p2, contract, supply])
  expect(await open()).toBe(1)
  const basis = { start: periodStart, end: periodEnd, supply: { qualified: true }, energyDirection: 'consumption', contractId: contract,
    values: [{ normalizedValueId: reading, sourceMessageId: message, supplyPeriodId: supply, quality: null,
      qualified: true, qualityEstablished: true, revisionNumber: 1 }] }
  await db().query(`INSERT INTO gridex_billing_source.underlay_bindings
    SELECT $1,$2,$3::jsonb,encode(sha256(convert_to($3::jsonb::text,'UTF8')),'hex'),2`, [underlay, A, JSON.stringify(basis)])
  expect(await open()).toBe(0)
  expect(await trackPreliminaryBilling({ ...scope, periodStart: '2027-09-30T22:00:00Z', periodEnd: '2027-10-31T23:00:00Z' }))
    .toEqual({ reductionPercent: 0, consecutiveMonths: 1, warning: null })
})
