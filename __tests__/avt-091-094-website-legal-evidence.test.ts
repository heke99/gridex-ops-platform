// AVT-094 and AVT-091 (Ops part, combined plan 2026-12-19 section 4.4).
// A website purchase signs the contract directly (gridex_finalize_website_contract_signature),
// so the separate consent to a dynamic price (quarter-hour or hourly) must be stored before
// that signature, and the customer's grid-agreement declaration is stored as evidence before
// the same binding step. The database rules run in PGlite with the real migrations; the TS
// flow uses the same database through the Supabase transport. Two companies.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))

function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let columns = '*'
  let single = false
  let limit: number | null = null
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'is') return `${col} IS NULL`
      params.push(value); return `${col} = $${params.length}`
    }).join(' AND ')
    try {
      const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''} ORDER BY 1${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
      const json = JSON.parse(JSON.stringify(rows)) as Row[]
      return { data: single ? json[0] ?? null : json, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    eq: (col: string, value: unknown) => { filters.push([col, 'eq', value]); return q },
    is: (col: string) => { filters.push([col, 'is', null]); return q },
    limit: (n: number) => { limit = n; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}

async function rpc(name: string, args: Row) {
  const db = port.db as PGlite
  const keys = Object.keys(args)
  try {
    const r = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) result`,
      keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return { data: r.rows[0].result, error: null }
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))


import { DYNAMIC_PRICE_RISK_INFORMATION, DYNAMIC_PRICE_RISK_TEXT_SHA256, DYNAMIC_PRICE_RISK_VERSION, dynamicPriceRiskVersion } from '@/lib/customer-legal/dynamicPriceConsent'
import { checkWebsiteDynamicPriceConsent, recordWebsiteDynamicPriceConsent, websiteDynamicPriceRiskInformation } from '@/lib/pricing/dynamicPriceConsent'
import { recordWebsiteGridAgreementDeclaration, websiteApplicationLegalInputs } from '@/lib/website/customerApplicationLegal'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), custA = id(6), custA2 = id(7), custB = id(26)
const offer1 = id(101), application1 = id(301), application2 = id(302), meteringPoint = id(401)
const today = '2026-12-19'
const consent = { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }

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
    CREATE TABLE public.customer_operation_tasks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid,
      metering_point_id uuid, task_type text NOT NULL, status text NOT NULL DEFAULT 'open', title text NOT NULL DEFAULT 't', description text, due_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid NOT NULL, status text,
      withdrawal_deadline_at timestamptz, actual_start_at timestamptz, contract_type text NOT NULL DEFAULT 'variable_monthly', ends_at timestamptz,
      contract_publication_version_id uuid, metadata jsonb NOT NULL DEFAULT '{}',
      price_snapshot jsonb, price_plan_version_id uuid, contract_price_snapshot_id uuid);
    CREATE TABLE public.customer_operation_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, customer_site_id uuid,
      metering_point_id uuid, job_type text NOT NULL, status text, payload jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, metering_point_id uuid, quality_status text);
  `)
  for (const file of ['20261212510000_customer_legal_records.sql', '20261212520000_customer_legal_flow_gates.sql',
    '20261212530000_customer_legal_signing_notices_grid.sql', '20261212540000_grid_agreement_rejection_structured_code.sql',
    '20261219160000_dynamic_price_consent_evidence_binding.sql']) {
    await db().exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers (id, company_id) VALUES ($1,$2),($3,$2),($4,$5)`, [custA, A, custA2, custB, B])
}, 60_000)
afterAll(async () => { await db().close() })


const contract = async (company = A, customer = custA, type = 'variable_quarter_hour') => (await db().query<{ id: string }>(
  `INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, contract_publication_version_id) VALUES ($1,$2,'pending_signature',$3,$4) RETURNING id`,
  [company, customer, type, offer1])).rows[0].id
// The website signature: status signed without a signing link (no secure_link_click).
const signOnWebsite = (contractId: string) => db().query(`UPDATE customer_contracts SET status = 'signed' WHERE id = $1`, [contractId])
const records = async (kind: string, contractId: string) => (await db().query<{ company_id: string; customer_id: string; metering_point_id: string | null; details: Row; open: boolean }>(
  `SELECT company_id, customer_id, metering_point_id, details, closed_at IS NULL AS open FROM customer_legal_records WHERE kind = $1 AND contract_id = $2 ORDER BY created_at, id`, [kind, contractId])).rows
const record = (contractId: string, extra: Partial<Parameters<typeof recordWebsiteDynamicPriceConsent>[0]> = {}) => recordWebsiteDynamicPriceConsent({
  companyId: A, customerId: custA, contractId, applicationId: application1, consent, today, ...extra,
})

describe('AVT-094: a separate consent to a quarter-hour price also for a website purchase', () => {
  it('before: the website signature of a quarter-hour contract without its own consent is refused by the database', async () => {
    await expect(signOnWebsite(await contract())).rejects.toThrow('dynamic_price_consent_required')
  })

  it('the consent is checked against the offer before anything is stored', () => {
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_monthly', consent: undefined })).toEqual({ required: false })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_quarter_hour', consent: undefined }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_required' })
    // A bare true does not say which risk text the customer saw.
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'kvartspris', consent: true }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_required' })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_hourly', consent: { accepted: false, risk_information_version: DYNAMIC_PRICE_RISK_VERSION } }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_required' })
    const older = dynamicPriceRiskVersion([...DYNAMIC_PRICE_RISK_INFORMATION.slice(0, 3), 'Annan text.'])
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_hourly', consent: { accepted: true, risk_information_version: older } }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_outdated' })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_hourly', consent: { ...consent, risk_text_sha256: 'f'.repeat(64) } }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_outdated' })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'variable_hourly', consent: { ...consent, risk_text_sha256: DYNAMIC_PRICE_RISK_TEXT_SHA256 } }))
      .toEqual({ required: true, ok: true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION })
    expect(websiteDynamicPriceRiskInformation()).toEqual({ risk_information_version: DYNAMIC_PRICE_RISK_VERSION,
      risk_text_sha256: DYNAMIC_PRICE_RISK_TEXT_SHA256, risk_information: [...DYNAMIC_PRICE_RISK_INFORMATION] })
  })

  it('stores the consent for the website channel, the offer and the application; then the database accepts the signature', async () => {
    const c = await contract()
    expect(await record(c)).toBe('recorded')
    expect(await records('dynamic_price_consent', c)).toEqual([{ company_id: A, customer_id: custA, metering_point_id: null, open: true,
      details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'website_checkout', offerVersion: offer1, attemptId: application1 } }])
    // A retry of the same application finds the same consent.
    expect(await record(c)).toBe('existing')
    expect(await records('dynamic_price_consent', c)).toHaveLength(1)
    await signOnWebsite(c)
  })

  it('a new application replaces the consent of an earlier one', async () => {
    const c = await contract()
    expect(await record(c)).toBe('recorded')
    expect(await record(c, { applicationId: application2 })).toBe('recorded')
    expect((await records('dynamic_price_consent', c)).map(row => [row.details.attemptId, row.open])).toEqual([[application1, false], [application2, true]])
    await signOnWebsite(c)
  })

  it('stores nothing for a contract without a dynamic price, and refuses a missing or outdated consent', async () => {
    const monthly = await contract(A, custA, 'variable_monthly')
    expect(await record(monthly)).toBe('not_required')
    expect(await records('dynamic_price_consent', monthly)).toEqual([])
    const c = await contract()
    await expect(record(c, { consent: undefined })).rejects.toThrow('dynamic_price_consent_required')
    await expect(record(c, { consent: { ...consent, risk_information_version: 'dynpris-risk-2026-12' } })).rejects.toThrow('dynamic_price_consent_outdated')
    expect(await records('dynamic_price_consent', c)).toEqual([])
    await expect(signOnWebsite(c)).rejects.toThrow('dynamic_price_consent_required')
  })

  it('another company or another customer cannot give the consent for the contract', async () => {
    const c = await contract()
    await expect(record(c, { companyId: B, customerId: custB })).rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    await expect(record(c, { customerId: custA2 })).rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    expect(await records('dynamic_price_consent', c)).toEqual([])
    const otherCompany = await contract(B, custB)
    expect(await record(otherCompany, { companyId: B, customerId: custB })).toBe('recorded')
    expect((await records('dynamic_price_consent', otherCompany)).map(row => row.company_id)).toEqual([B])
    await expect(signOnWebsite(c)).rejects.toThrow('dynamic_price_consent_required')
  })
})

describe('AVT-091: the grid-agreement holder before the binding step', () => {
  it('reads only an explicit true from the request', () => {
    expect(websiteApplicationLegalInputs({ grid_agreement_holder: true, dynamic_price_consent: consent }))
      .toEqual({ gridAgreementHolder: true, dynamicPriceConsent: consent })
    for (const value of ['true', 1, 'yes', null, undefined]) expect(websiteApplicationLegalInputs({ grid_agreement_holder: value }).gridAgreementHolder).toBe(false)
    expect(websiteApplicationLegalInputs(null)).toEqual({ gridAgreementHolder: false, dynamicPriceConsent: undefined })
  })

  it('stores the customer\'s declaration for the contract and metering point, once a day, in the company', async () => {
    const c = await contract(A, custA, 'variable_monthly')
    const declare = (extra: Partial<Parameters<typeof recordWebsiteGridAgreementDeclaration>[0]> = {}) => recordWebsiteGridAgreementDeclaration({
      companyId: A, customerId: custA, contractId: c, meteringPointId: meteringPoint, declared: true, today, ...extra })
    expect(await declare({ declared: false })).toBe('not_declared')
    expect(await records('grid_agreement_evidence', c)).toEqual([])
    expect(await declare()).toBe('customer_declared')
    expect(await declare()).toBe('customer_declared')
    expect(await records('grid_agreement_evidence', c)).toEqual([{ company_id: A, customer_id: custA, metering_point_id: meteringPoint,
      details: { source: 'customer_declaration' }, open: true }])
    await expect(declare({ companyId: B, customerId: custB })).rejects.toThrow('grid_agreement_contract_not_in_company')
    await expect(declare({ customerId: custA2 })).rejects.toThrow('grid_agreement_contract_not_in_company')
    expect(await records('grid_agreement_evidence', c)).toHaveLength(1)
  })
})
