// masterplan: AVT-094
// Ägarbeslut 2026-12-20: samtycke till kvartspris samlas alltid in och står i
// avtalen, för varje avtal vars pris eller avräkning använder kvartsvärden (eller
// timvärden), oavsett contract_type. Databasregeln (20261219700000) körs i
// PGlite på riktiga migreringar; kanalernas TS-flöden anropas med
// Supabase-transporten ersatt av samma databas. Två bolag i alla fall.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))

function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let columns = '*'
  let single = false
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'is') return `${col} IS NULL`
      params.push(value); return `${col} = $${params.length}`
    }).join(' AND ')
    try {
      const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''} ORDER BY 1`, params)).rows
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

import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import {
  DYNAMIC_PRICE_RISK_VERSION, confirmStaffDynamicPriceConsentForImport, contractQuarterHourPriceConsentRequirement,
  ensureDynamicPriceConsentForSigning, readQuarterHourPriceConsentEvidence,
} from '@/lib/customer-legal/dynamicPriceConsent'
import { checkWebsiteDynamicPriceConsent, recordWebsiteDynamicPriceConsent } from '@/lib/pricing/dynamicPriceConsent'
import { priceSnapshotConsentInterval, requiresQuarterHourPriceConsent } from '@/lib/pricing/quarterHourPriceConsent'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), custA = id(6), custB = id(26), staff = id(41), clientA = id(51), clientB = id(52)
const planA = id(301), planB = id(302), frozenA = id(311), offer1 = id(101), attempt1 = id(201)
const today = '2027-01-05'
const MIGRATION = '20261219700000_quarter_hour_price_consent_rule.sql'
const quarterly = { interval_resolution: 'quarterly', pricing_model: 'mixed' }
const monthly = { interval_resolution: 'monthly', pricing_model: 'mixed' }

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
    CREATE TABLE public.price_plan_versions (id uuid PRIMARY KEY, company_id uuid NOT NULL, snapshot_json jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.contract_price_snapshots (id uuid PRIMARY KEY, company_id uuid NOT NULL, contract_id uuid, snapshot_json jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid NOT NULL, status text,
      withdrawal_deadline_at timestamptz, actual_start_at timestamptz, contract_type text NOT NULL DEFAULT 'variable_monthly', ends_at timestamptz,
      contract_publication_version_id uuid, price_snapshot jsonb DEFAULT '{}', price_plan_version_id uuid, contract_price_snapshot_id uuid,
      metadata jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.customer_operation_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, customer_site_id uuid,
      metering_point_id uuid, job_type text NOT NULL, status text, payload jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, metering_point_id uuid, quality_status text);
  `)
  for (const file of ['20261212510000_customer_legal_records.sql', '20261212520000_customer_legal_flow_gates.sql',
    '20261212530000_customer_legal_signing_notices_grid.sql', '20261212540000_grid_agreement_rejection_structured_code.sql',
    '20261219160000_dynamic_price_consent_evidence_binding.sql']) {
    await db().exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  // Partner contract creation (stand-in for the real RPCs): the customer and the
  // contract are written in the transaction, signed when the agreement was accepted.
  await db().exec(`
    CREATE FUNCTION public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
    DECLARE v_contract uuid;
    BEGIN
      INSERT INTO public.customers (id, company_id) VALUES ((p_payload->>'customer_id')::uuid, p_company_id);
      INSERT INTO public.customer_contracts (company_id, customer_id, status, contract_type, price_plan_version_id, metadata)
      VALUES (p_company_id, (p_payload->>'customer_id')::uuid,
        CASE WHEN p_payload#>>'{agreement,accepted_at}' IS NULL THEN 'pending_signature' ELSE 'signed' END,
        p_payload->>'contract_type', nullif(p_payload->>'price_plan_version_id','')::uuid,
        jsonb_build_object('source_channel','partner_api','api_client_id',p_api_client_id))
      RETURNING id INTO v_contract;
      RETURN jsonb_build_object('contract_id', v_contract);
    END $f$;
    CREATE FUNCTION public.gridex_create_partner_contract_with_poa_validity_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb)
      RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload) || '{"poa":"validity"}' $f$;
    CREATE FUNCTION public.gridex_create_partner_contract_with_poa_scope_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb)
      RETURNS jsonb LANGUAGE sql AS $f$ SELECT public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload) || '{"poa":"scope"}' $f$;
  `)
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers (id, company_id) VALUES ($1,$2),($3,$4)`, [custA, A, custB, B])
  await db().query(`INSERT INTO price_plan_versions VALUES ($1,$2,$3),($4,$5,$6)`, [planA, A, JSON.stringify(quarterly), planB, B, JSON.stringify(monthly)])
  await db().query(`INSERT INTO contract_price_snapshots (id, company_id, snapshot_json) VALUES ($1,$2,$3)`, [frozenA, A, JSON.stringify({ interval_resolution: 'quarter_hour' })])
}, 60_000)
afterAll(async () => { await db().close() })

const bodySha = async (name: string) => (await db().query<{ sha: string }>(
  `SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') sha FROM pg_proc WHERE oid = to_regprocedure($1)`, [name])).rows[0]?.sha

async function contract(input: { company?: string; customer?: string; type?: string; snapshot?: Row; plan?: string | null; frozen?: string | null; status?: string } = {}) {
  return (await db().query<{ id: string }>(
    `INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, contract_publication_version_id, price_snapshot, price_plan_version_id, contract_price_snapshot_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [input.company ?? A, input.customer ?? custA, input.status ?? 'pending_signature', input.type ?? 'mixed', offer1,
      JSON.stringify(input.snapshot ?? {}), input.plan ?? null, input.frozen ?? null])).rows[0].id
}
const sign = (contractId: string) => db().query(`UPDATE customer_contracts SET status = 'signed', metadata = metadata || '{"signature_method":"imported_signed_document"}' WHERE id = $1`, [contractId])
const signOnline = (contractId: string, requestId: string) => db().query(
  `UPDATE customer_contracts SET status = 'signed', metadata = metadata || jsonb_build_object('signature_method','secure_link_click','signature_request_id',$2::text) WHERE id = $1`, [contractId, requestId])
const consents = async (contractId: string) => (await db().query<{ details: Row; company_id: string }>(
  `SELECT details, company_id FROM customer_legal_records WHERE kind = 'dynamic_price_consent' AND contract_id = $1 AND closed_at IS NULL`, [contractId])).rows

describe('migrationen ersätter bara den exakta tidigare triggerkroppen', () => {
  it('kontrollerar hashen före och efter, och stoppar en ändrad kropp', async () => {
    expect(await bodySha('public.gridex_require_dynamic_price_consent_v1()')).toBe('3199cae937e80ae7bab3b15e54babf3981cc7e2c80465dc71d7f4869547e1abe')
    // En kropp som ändrats någon annanstans stoppar migreringen och lämnar allt orört.
    await db().exec(`CREATE OR REPLACE FUNCTION public.gridex_require_dynamic_price_consent_v1() RETURNS trigger LANGUAGE plpgsql AS $b$ BEGIN RETURN NEW; END $b$`)
    await expect(db().exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow('quarter_hour_price_consent_trigger_body_changed')
    await db().exec('ROLLBACK')
    await db().exec(readFileSync('supabase/migrations/20261219160000_dynamic_price_consent_evidence_binding.sql', 'utf8'))
    await db().exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))
    const pinned = /v_sha is distinct from '([0-9a-f]{64})' then\s+raise exception 'quarter_hour_price_consent_trigger_body_unexpected/.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))?.[1]
    expect(await bodySha('public.gridex_require_dynamic_price_consent_v1()')).toBe(pinned)
    // En ny körning av samma migrering stoppas också (kroppen är redan ersatt).
    await expect(db().exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow('quarter_hour_price_consent_trigger_body_changed')
    await db().exec('ROLLBACK')
  })
})

describe('en regel i app och databas', () => {
  it('databasen och appen ger samma svar för avtalstyper och prisunderlag', async () => {
    const types = ['variable_quarterly', 'variable_hourly', 'hourly_spot', 'mixed', 'portfolio', 'fixed', 'variable_monthly', 'spot', 'manual_override', '', null]
    const snapshots: unknown[] = [{}, null, quarterly, monthly, { interval_resolution: 'hourly' }, { pricing: { interval_resolution: 'PT15M' } },
      { production: { resolution: 'quarterly' } }, { interval_resolution: 'fixed' }, { interval_resolution: 'portfolio' }, { resolution: 'kvart' },
      { spot_interval_resolution: 'quarterly' }, { interval_resolution: ' Quarter_Hour ' }, { interval_resolution: 'month' }, [], 'quarterly']
    for (const type of types) for (const snapshot of snapshots) {
      const r = await db().query<{ v: boolean }>(`SELECT public.gridex_requires_quarter_hour_price_consent_v1($1, jsonb_build_array($2::jsonb)) v`,
        [type, JSON.stringify(snapshot)])
      expect([type, snapshot, r.rows[0].v]).toEqual([type, snapshot, requiresQuarterHourPriceConsent({ contractType: type, pricingSnapshots: [snapshot] })])
      const i = await db().query<{ v: string | null }>(`SELECT public.gridex_price_consent_interval_v1($1::jsonb) v`, [JSON.stringify(snapshot)])
      expect([snapshot, i.rows[0].v]).toEqual([snapshot, priceSnapshotConsentInterval(snapshot)])
    }
  })

  it('kvarts- och timavtal krävs som förut; mix med kvartspris krävs nu; fast, månad och portfölj utan kvartsunderlag krävs inte', () => {
    expect(requiresQuarterHourPriceConsent({ contractType: 'variable_quarterly' })).toBe(true)
    expect(requiresQuarterHourPriceConsent({ contractType: 'variable_hourly' })).toBe(true)
    expect(isDynamicPriceContract('mixed')).toBe(false)
    expect(requiresQuarterHourPriceConsent({ contractType: 'mixed', pricingSnapshots: [quarterly] })).toBe(true)
    expect(requiresQuarterHourPriceConsent({ contractType: 'variable_monthly', pricingSnapshots: [{ interval_resolution: 'quarterly' }] })).toBe(true)
    for (const type of ['fixed', 'variable_monthly', 'portfolio', 'mixed']) {
      expect(requiresQuarterHourPriceConsent({ contractType: type, pricingSnapshots: [monthly, { interval_resolution: 'fixed' }] })).toBe(false)
    }
  })
})

describe('databasen spärrar nya avtal med kvartspris utan samtycke', () => {
  it('kvartspris i avtalets eget prisunderlag, i prisversionen eller i det frysta priset', async () => {
    for (const input of [{ snapshot: quarterly }, { plan: planA }, { frozen: frozenA }]) {
      const c = await contract(input)
      await expect(sign(c)).rejects.toThrow('dynamic_price_consent_required')
      expect(await ensureDynamicPriceConsentForSigning({ companyId: A, customerId: custA, contractId: c, contractType: 'mixed', accepted: true,
        riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today, channel: 'staff_confirmed_signed_agreement', actorUserId: staff })).toBe('recorded')
      await sign(c)
    }
  })

  it('ett månadsprissatt mixavtal signeras utan samtycke', async () => {
    const c = await contract({ snapshot: monthly })
    await sign(c)
    expect(await consents(c)).toEqual([])
  })

  it('ett annat bolags prisversion eller frysta pris räknas aldrig för avtalet', async () => {
    // Bolag B:s avtal pekar på bolag A:s kvartsprisversion: läses inte (annat bolag), och B:s egen version är utan kvart.
    const c = await contract({ company: B, customer: custB, plan: planA, frozen: frozenA })
    expect((await contractQuarterHourPriceConsentRequirement(B, { contract_type: 'mixed', price_plan_version_id: planA, contract_price_snapshot_id: frozenA })).required).toBe(false)
    await sign(c)
    const own = await contract({ company: B, customer: custB, plan: planB })
    await sign(own)
  })

  it('ett samtycke i ett annat bolag godtas inte', async () => {
    const c = await contract({ snapshot: quarterly })
    await db().query(`INSERT INTO customer_legal_records (company_id, customer_id, contract_id, kind, occurred_on, details, legal_basis)
      VALUES ($1,$2,$3,'dynamic_price_consent',$4,$5,'SFS 2026:1281 12 kap. 23-24 §§')`,
      [B, custA, c, today, JSON.stringify({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', offerVersion: offer1 })])
    await expect(sign(c)).rejects.toThrow('dynamic_price_consent_required')
  })

  it('befintliga signerade avtal ändras inte och spärras inte i senare uppdateringar', async () => {
    // Signerat före regeln (simuleras: raden skapas medan triggern är avstängd).
    await db().exec(`ALTER TABLE customer_contracts DISABLE TRIGGER customer_contracts_dynamic_price_consent`)
    const c = await contract({ snapshot: quarterly, status: 'signed' })
    await db().exec(`ALTER TABLE customer_contracts ENABLE TRIGGER customer_contracts_dynamic_price_consent`)
    await db().query(`UPDATE customer_contracts SET status = 'active' WHERE id = $1`, [c])
    await db().query(`UPDATE customer_contracts SET metadata = metadata || '{"note":"x"}' WHERE id = $1`, [c])
    expect(await consents(c)).toEqual([])
  })
})

describe('varje kanal nekar utan samtycke', () => {
  it('onlinesignering (länk från personal, webb, partner och portal): mixavtal med kvartspris', async () => {
    const c = await contract({ plan: planA })
    await expect(ensureDynamicPriceConsentForSigning({ companyId: A, customerId: custA, contractId: c, contractType: 'mixed', accepted: false,
      riskInformationVersion: null, signatureRequestId: attempt1, today })).rejects.toThrow('dynamic_price_consent_required')
    await expect(signOnline(c, attempt1)).rejects.toThrow('dynamic_price_consent_required')
    // Det frysta priset som sidan visar räcker också som underlag.
    const shown = await contract({})
    await expect(ensureDynamicPriceConsentForSigning({ companyId: A, customerId: custA, contractId: shown, contractType: 'mixed', accepted: false,
      riskInformationVersion: null, signatureRequestId: attempt1, today, pricingSnapshots: [quarterly] })).rejects.toThrow('dynamic_price_consent_required')
    expect(await ensureDynamicPriceConsentForSigning({ companyId: A, customerId: custA, contractId: c, contractType: 'mixed', accepted: true,
      riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, signatureRequestId: attempt1, today })).toBe('recorded')
    await signOnline(c, attempt1)
    const evidence = await readQuarterHourPriceConsentEvidence({ companyId: A, customerId: custA, contractId: c })
    expect(evidence).toMatchObject({ riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing' })
    expect(Number.isNaN(Date.parse(evidence!.consentedAt))).toBe(false)
    // Bolag B ser inte bolag A:s samtycke.
    expect(await readQuarterHourPriceConsentEvidence({ companyId: B, customerId: custA, contractId: c })).toBeNull()
  })

  it('webbplatsen: erbjudandets prisunderlag avgör, och samtycket sparas före signaturen', async () => {
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'mixed', pricingSnapshots: [quarterly], consent: undefined }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_required' })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'mixed', pricingSnapshots: [quarterly], consent: { accepted: true, risk_information_version: 'dynpris-risk-2026-11' } }))
      .toEqual({ required: true, ok: false, code: 'dynamic_price_consent_outdated' })
    expect(checkWebsiteDynamicPriceConsent({ contractType: 'mixed', pricingSnapshots: [monthly], consent: undefined })).toEqual({ required: false })
    const c = await contract({ plan: planA })
    await expect(recordWebsiteDynamicPriceConsent({ companyId: A, customerId: custA, contractId: c, applicationId: id(401), consent: undefined, today }))
      .rejects.toThrow('dynamic_price_consent_required')
    await expect(recordWebsiteDynamicPriceConsent({ companyId: B, customerId: custA, contractId: c, applicationId: id(401),
      consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }, today })).rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    expect(await recordWebsiteDynamicPriceConsent({ companyId: A, customerId: custA, contractId: c, applicationId: id(401),
      consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }, today })).toBe('recorded')
    await sign(c)
  })

  it('personal och manuella avtal: bekräftelsen krävs för ett avtal med kvartspris enligt prisunderlaget', async () => {
    const c = await contract({ frozen: frozenA })
    await expect(confirmStaffDynamicPriceConsentForImport({ companyId: A, customerId: custA, contractId: c, confirmed: false, actorUserId: staff, today }))
      .rejects.toThrow('dynamic_price_consent_required')
    await expect(confirmStaffDynamicPriceConsentForImport({ companyId: B, customerId: custA, contractId: c, confirmed: true, actorUserId: staff, today }))
      .rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    await expect(sign(c)).rejects.toThrow('dynamic_price_consent_required')
    expect(await confirmStaffDynamicPriceConsentForImport({ companyId: A, customerId: custA, contractId: c, confirmed: true, actorUserId: staff, today })).toBe('recorded')
    await sign(c)
    // Ett manuellt avtal utan kvartspris behöver ingen bekräftelse.
    const fixed = await contract({ type: 'fixed', snapshot: { interval_resolution: 'fixed' } })
    expect(await confirmStaffDynamicPriceConsentForImport({ companyId: A, customerId: custA, contractId: fixed, confirmed: false, actorUserId: staff, today })).toBe('not_required')
  })

  it('partner-API: ett signerat avtal med kvartspris kräver samtycket, som sparas för just det nya avtalet', async () => {
    const payload = (n: number, extra: Row = {}) => ({ customer_id: id(n), contract_type: 'mixed', price_plan_version_id: planA, agreement: { accepted_at: '2027-01-05T09:00:00Z' }, ...extra })
    // Utan samtycke nekar databasen (inget skapas).
    const none = await rpc('gridex_create_partner_contract_v1', { p_company_id: A, p_api_client_id: clientA, p_payload: payload(501) })
    expect(none.error?.message).toContain('dynamic_price_consent_required')
    // Gammal riskversion nekas före skrivning.
    const outdated = await rpc('gridex_create_partner_contract_with_price_consent_v1', { p_company_id: A, p_api_client_id: clientA, p_payload: payload(502),
      p_poa_validity: null, p_poa_facility_lookup: false, p_price_consent: { accepted: true, risk_information_version: 'dynpris-risk-2026-11' } })
    expect(outdated.error?.message).toContain('dynamic_price_consent_outdated')
    const notAccepted = await rpc('gridex_create_partner_contract_with_price_consent_v1', { p_company_id: A, p_api_client_id: clientA, p_payload: payload(503),
      p_poa_validity: null, p_poa_facility_lookup: false, p_price_consent: { accepted: false, risk_information_version: DYNAMIC_PRICE_RISK_VERSION } })
    expect(notAccepted.error?.message).toContain('dynamic_price_consent_required')
    // Giltigt samtycke: avtalet skapas signerat och samtycket sparas för bolag A, kund och avtal.
    const ok = await rpc('gridex_create_partner_contract_with_price_consent_v1', { p_company_id: A, p_api_client_id: clientA, p_payload: payload(504),
      p_poa_validity: { kind: 'default' }, p_poa_facility_lookup: true,
      p_price_consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION, consented_on: '2027-01-05' } })
    expect(ok.error).toBeNull()
    const created = (ok.data as Row).contract_id as string
    expect((ok.data as Row).poa).toBe('scope')
    expect(await consents(created)).toEqual([{ company_id: A, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'partner_api' } }])
    // Samtycket lämnas inte kvar i transaktionen och gäller inte ett annat bolag.
    expect((await db().query<{ v: string | null }>(`SELECT nullif(current_setting('gridex.partner_price_consent', true), '') v`)).rows[0].v).toBeNull()
    const other = await rpc('gridex_create_partner_contract_v1', { p_company_id: B, p_api_client_id: clientB,
      p_payload: { ...payload(505), price_plan_version_id: null, contract_type: 'variable_quarterly' } })
    expect(other.error?.message).toContain('dynamic_price_consent_required')
  })

  it('partnerns samtycke kan inte användas av en annan API-klient eller ett annat bolag', async () => {
    await db().exec('BEGIN')
    try {
      await db().query(`SELECT set_config('gridex.partner_price_consent', $1, true)`, [JSON.stringify({
        company_id: A, api_client_id: clientA, risk_information_version: DYNAMIC_PRICE_RISK_VERSION, consented_on: today })])
      await expect(db().query(`SELECT public.gridex_create_partner_contract_v1($1, $2, $3)`, [A, clientB,
        JSON.stringify({ customer_id: id(511), contract_type: 'variable_quarterly', agreement: { accepted_at: '2027-01-05T09:00:00Z' } })]))
        .rejects.toThrow('dynamic_price_consent_required')
    } finally {
      await db().exec('ROLLBACK')
    }
    await db().exec('BEGIN')
    try {
      await db().query(`SELECT set_config('gridex.partner_price_consent', $1, true)`, [JSON.stringify({
        company_id: A, api_client_id: clientA, risk_information_version: DYNAMIC_PRICE_RISK_VERSION, consented_on: today })])
      await expect(db().query(`SELECT public.gridex_create_partner_contract_v1($1, $2, $3)`, [B, clientA,
        JSON.stringify({ customer_id: id(512), contract_type: 'variable_quarterly', agreement: { accepted_at: '2027-01-05T09:00:00Z' } })]))
        .rejects.toThrow('dynamic_price_consent_required')
    } finally {
      await db().exec('ROLLBACK')
    }
  })
})
