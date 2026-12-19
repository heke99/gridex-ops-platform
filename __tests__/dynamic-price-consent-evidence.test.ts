// masterplan: AVT-032, AVT-033
// Samtycket till dynamiskt pris är bevis bara för den risktext kunden såg, för
// avtalets erbjudandeversion och för rätt signeringsförsök. Databasreglerna körs
// i PGlite (riktiga migreringar); TS-flödet anropas med Supabase-transporten
// ersatt av samma PGlite-databas.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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

import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import {
  DYNAMIC_PRICE_RISK_INFORMATION, DYNAMIC_PRICE_RISK_LABEL, DYNAMIC_PRICE_RISK_TEXT_SHA256, DYNAMIC_PRICE_RISK_VERSION,
  classifyDynamicPriceConsentEvidence, confirmStaffDynamicPriceConsentForImport, dynamicPriceRiskVersion, ensureDynamicPriceConsentForSigning,
} from '@/lib/customer-legal/dynamicPriceConsent'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), custA = id(6), custA2 = id(7), custB = id(26), staff = id(41)
const offer1 = id(101), offer2 = id(102), attempt1 = id(201), attempt2 = id(202)
const today = '2027-01-05'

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
      contract_publication_version_id uuid, metadata jsonb NOT NULL DEFAULT '{}');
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

const hourly = async (company = A, customer = custA, offer: string | null = offer1, type = 'variable_hourly') => (await db().query<{ id: string }>(
  `INSERT INTO customer_contracts (company_id, customer_id, status, contract_type, contract_publication_version_id) VALUES ($1,$2,'pending_signature',$3,$4) RETURNING id`,
  [company, customer, type, offer])).rows[0].id
const consents = async (contractId: string) => (await db().query<{ details: Row; open: boolean }>(
  `SELECT details, closed_at IS NULL AS open FROM customer_legal_records WHERE kind = 'dynamic_price_consent' AND contract_id = $1 ORDER BY created_at, id`, [contractId])).rows
const signViaImport = (contractId: string) => db().query(`UPDATE customer_contracts SET status = 'signed', metadata = metadata || '{"signature_method":"imported_signed_document"}' WHERE id = $1`, [contractId])
const signOnline = (contractId: string, requestId: string) => db().query(
  `UPDATE customer_contracts SET status = 'signed', metadata = metadata || jsonb_build_object('signature_method','secure_link_click','signature_request_id',$2::text) WHERE id = $1`, [contractId, requestId])
const accept = (contractId: string, extra: Partial<Parameters<typeof ensureDynamicPriceConsentForSigning>[0]> = {}) => ensureDynamicPriceConsentForSigning({
  companyId: A, customerId: custA, contractId, contractType: 'variable_hourly', accepted: true, riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today, ...extra,
})

describe('AVT-032: samtycket gäller bara den risktext kunden faktiskt såg', () => {
  const oldText = [...DYNAMIC_PRICE_RISK_INFORMATION.slice(0, 3), 'Du kan byta avtal enligt villkoren.']
  const oldVersion = dynamicPriceRiskVersion(oldText, DYNAMIC_PRICE_RISK_LABEL)

  it('versionen bär risktextens kontrollsumma, så en ändrad text ger en ny version med samma etikett', () => {
    expect(DYNAMIC_PRICE_RISK_VERSION).toBe(`${DYNAMIC_PRICE_RISK_LABEL}+sha256:${DYNAMIC_PRICE_RISK_TEXT_SHA256}`)
    expect(oldVersion).not.toBe(DYNAMIC_PRICE_RISK_VERSION)
    expect(oldVersion.startsWith(`${DYNAMIC_PRICE_RISK_LABEL}+sha256:`)).toBe(true)
  })

  it('risktexten ändras efter ett misslyckat försök: bara samtycket för den version som sågs räknas', async () => {
    const c = await hourly()
    // Ett tidigare försök sparade samtycke för den gamla texten men signerades aldrig.
    await recordCustomerLegalEvent({ companyId: A, kind: 'dynamic_price_consent', customerId: custA, contractId: c, occurredOn: today,
      details: { riskInformationVersion: oldVersion, channel: 'online_signing', offerVersion: offer1 }, actorUserId: null })
    await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
    // Kunden skickar formuläret från en sida med den gamla texten: inget bevis för den nya texten.
    await expect(accept(c, { riskInformationVersion: oldVersion })).rejects.toThrow('dynamic_price_consent_required')
    await expect(accept(c, { riskTextSha256: 'f'.repeat(64) })).rejects.toThrow('dynamic_price_consent_required')
    // Kunden ser och godkänner den nya texten samma dag: nytt bevis, det gamla ersätts.
    expect(await accept(c, { riskTextSha256: DYNAMIC_PRICE_RISK_TEXT_SHA256 })).toBe('recorded')
    expect(await consents(c)).toEqual([
      { details: { riskInformationVersion: oldVersion, channel: 'online_signing', offerVersion: offer1 }, open: false },
      { details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', offerVersion: offer1 }, open: true },
    ])
    expect(await accept(c)).toBe('existing')
    await signViaImport(c)
  })

  it('databasen godtar inte ett samtycke som bara har ett versionsfält', async () => {
    const c = await hourly()
    await recordCustomerLegalEvent({ companyId: A, kind: 'dynamic_price_consent', customerId: custA, contractId: c, occurredOn: today,
      details: { riskInformationVersion: DYNAMIC_PRICE_RISK_LABEL, channel: 'online_signing' }, actorUserId: null })
    await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
  })

  it('samtycket är bundet till erbjudandeversionen: ändrat erbjudande kräver nytt samtycke', async () => {
    const c = await hourly()
    expect(await accept(c)).toBe('recorded')
    await db().query(`UPDATE customer_contracts SET contract_publication_version_id = $2 WHERE id = $1`, [c, offer2])
    await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
    expect(await accept(c)).toBe('recorded')
    expect((await consents(c)).map((row) => [row.details.offerVersion, row.open])).toEqual([[offer1, false], [offer2, true]])
    await signViaImport(c)
  })
})

describe('AVT-033: samtycket före signering hör till rätt försök', () => {
  it('ett samtycke från ett avbrutet försök kan inte vara bevis för ett nytt försök', async () => {
    const c = await hourly()
    expect(await accept(c, { signatureRequestId: attempt1 })).toBe('recorded')
    // Försök 1 avbröts; försök 2 signeras utan eget samtycke.
    await expect(signOnline(c, attempt2)).rejects.toThrow('dynamic_price_consent_required')
    expect(await accept(c, { signatureRequestId: attempt2 })).toBe('recorded')
    expect((await consents(c)).map((row) => [row.details.attemptId, row.open])).toEqual([[attempt1, false], [attempt2, true]])
    expect(await accept(c, { signatureRequestId: attempt2 })).toBe('existing')
    await signOnline(c, attempt2)
  })

  it('personalens samtycke vid import räknas inte för en signering via länk', async () => {
    const c = await hourly()
    expect(await confirmStaffDynamicPriceConsentForImport({ companyId: A, customerId: custA, contractId: c, confirmed: true, actorUserId: staff, today })).toBe('recorded')
    await expect(signOnline(c, attempt1)).rejects.toThrow('dynamic_price_consent_required')
    await signViaImport(c)
  })

  it('klassar sparade samtycken: bara det aktuella beviset räknas', () => {
    const wanted = { customerId: custA, details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', offerVersion: offer1, attemptId: attempt2 } }
    const base = { id: 'r', customer_id: custA, closed_at: null }
    expect(classifyDynamicPriceConsentEvidence({ ...base, details: wanted.details }, wanted)).toBe('current')
    expect(classifyDynamicPriceConsentEvidence({ ...base, closed_at: '2027-01-05T10:00:00Z', details: wanted.details }, wanted)).toBe('replaced')
    expect(classifyDynamicPriceConsentEvidence({ ...base, details: { ...wanted.details, attemptId: attempt1 } }, wanted)).toBe('other_attempt')
    expect(classifyDynamicPriceConsentEvidence({ ...base, details: { ...wanted.details, offerVersion: offer2 } }, wanted)).toBe('other_offer')
    expect(classifyDynamicPriceConsentEvidence({ ...base, details: { ...wanted.details, riskInformationVersion: DYNAMIC_PRICE_RISK_LABEL } }, wanted)).toBe('outdated_risk_text')
    expect(classifyDynamicPriceConsentEvidence({ ...base, customer_id: custA2, details: wanted.details }, wanted)).toBe('other_customer')
  })
})

describe('bolag och kund', () => {
  it('ett annat bolag eller en annan kund kan inte ge samtycke för avtalet', async () => {
    const c = await hourly(B, custB)
    await expect(ensureDynamicPriceConsentForSigning({ companyId: A, customerId: custB, contractId: c, contractType: 'variable_hourly', accepted: true,
      riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today })).rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    await expect(ensureDynamicPriceConsentForSigning({ companyId: B, customerId: custA, contractId: c, contractType: 'variable_hourly', accepted: true,
      riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today })).rejects.toThrow('dynamic_price_consent_contract_not_in_company')
    expect(await consents(c)).toEqual([])
    await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
  })

  it('ett samtycke registrerat på en annan kund i samma bolag godtas inte av databasen', async () => {
    const c = await hourly()
    await recordCustomerLegalEvent({ companyId: A, kind: 'dynamic_price_consent', customerId: custA2, contractId: c, occurredOn: today,
      details: { riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, channel: 'online_signing', offerVersion: offer1 }, actorUserId: null })
    await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
  })
})

describe('en gemensam definition av dynamiskt pris och aktuell riskversion', () => {
  it('databasens version är appens version', async () => {
    const r = await db().query<{ v: string }>(`SELECT public.gridex_dynamic_price_risk_version_v1() v`)
    expect(r.rows[0].v).toBe(DYNAMIC_PRICE_RISK_VERSION)
  })

  it('databasen och appen klassar samma avtalstyper och prisupplösningar som dynamiska', async () => {
    const types = ['variable_hourly', 'variable_quarterly', 'hourly_spot', 'quarter', 'dynamic', 'Dynamiskt', 'timpris', 'Kvartspris', 'spot',
      'variable_monthly', 'variable', 'fixed', 'portfolio', 'mixed', '', null]
    const resolutions = [null, 'PT15M', 'PT1H', '15min', 'hour', 'P1M', 'month']
    for (const type of types) for (const resolution of resolutions) {
      const r = await db().query<{ v: boolean }>(`SELECT public.gridex_is_dynamic_price_contract_v1($1, $2) v`, [type, resolution])
      expect([type, resolution, r.rows[0].v]).toEqual([type, resolution, isDynamicPriceContract(type, resolution)])
    }
  })

  it('triggern spärrar alla avtalstyper som appen kräver samtycke för', async () => {
    for (const type of ['dynamic_spot', 'timpris', 'kvartspris']) {
      const c = await hourly(A, custA, offer1, type)
      await expect(signViaImport(c)).rejects.toThrow('dynamic_price_consent_required')
      expect(await accept(c, { contractType: type })).toBe('recorded')
      await signViaImport(c)
    }
    const monthly = await hourly(A, custA, offer1, 'variable_monthly')
    await signViaImport(monthly)
  })
})
