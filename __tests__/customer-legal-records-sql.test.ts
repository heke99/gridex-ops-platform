// ediel-defect: G2-ANGERFUNKTION, G2-AVTALSSLUT-INFO, G2-DYNPRIS-SAMTYCKE, G2-PRELFAKT-8M, G2-SLUTFAKTURA, G2-VILLKORSANDRING, G2-NATAVTAL-ORDNING, G2-HAVNING-SOCIALNAMND, G2-DODSBO-KONKURS
// Steg 13: registret för kund- och lagkrav per bolag (minsta data, RLS,
// revisionslogg, gallring) och gallringen av onboardingens revisionsrader.
// Migreringen körs i PGlite.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { TENANT_INVARIANT_BREACHES_SQL } from './helpers/tenantIsolationInvariantSql'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args) } }))

import { closeCustomerLegalRecord, recordCustomerLegalEvent } from '@/lib/customer-legal/records'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), custA = uid(11), custB = uid(12), actor = uid(5)

async function rpc(name: string, args: Row) {
  const keys = Object.keys(args)
  await db().exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const r = await db().query<{ result: unknown }>(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) result`,
      keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    await db().exec('COMMIT')
    return { data: r.rows[0].result, error: null }
  } catch (error) {
    await db().exec('ROLLBACK')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  `)
  await db().exec(readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, now() - interval '8 years'), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers VALUES ($1,$2),($3,$4)`, [custA, A, custB, B])
}, 60_000)
afterAll(async () => { await db().close() })

const social = (over: Row = {}) => ({
  companyId: A, kind: 'social_services_notice' as const, customerId: custA, occurredOn: '2026-12-01',
  details: { municipalityCode: '0180', paymentDemandReference: 'BET-1', protectedCustomer: false, chosenMeasure: 'avvaktan' }, actorUserId: actor, ...over,
})

describe('registret för kund- och lagkrav', () => {
  it('uppfyller tenant-invarianterna', async () => {
    const breaches = (await db().query<{ breach: string }>(TENANT_INVARIANT_BREACHES_SQL, [['customer_legal_records']])).rows
    expect(breaches).toEqual([])
  })

  it.each([
    ['2026-12-31', 'ellagen (1997:857) 11 kap. 3 §'],
    ['2027-01-01', 'SFS 2026:1281 16 kap. 3 §'],
  ])('registrerar rättslig grund på händelsedagen %s och revisionslogg utan detaljfält', async (occurredOn, basis) => {
    const id = await recordCustomerLegalEvent(social({ occurredOn }))
    const row = (await db().query<Row>(`SELECT company_id, kind, legal_basis FROM customer_legal_records WHERE id = $1`, [id])).rows[0]
    expect(row).toEqual({ company_id: A, kind: 'social_services_notice', legal_basis: basis })
    const audit = (await db().query<{ new_values: Row }>(`SELECT new_values FROM audit_logs WHERE entity_id = $1`, [id])).rows[0]
    expect(audit.new_values).not.toHaveProperty('municipalityCode')
    expect(await closeCustomerLegalRecord({ companyId: B, recordId: id, actorUserId: actor })).toBe(false)
    expect(await closeCustomerLegalRecord({ companyId: A, recordId: id, actorUserId: actor })).toBe(true)
  })

  it('avvisar kund i annat bolag, extra datafält och ogiltig kommunkod', async () => {
    await expect(recordCustomerLegalEvent(social({ customerId: custB, occurredOn: '2026-12-02' }))).rejects.toThrow('customer_legal_customer_not_in_company')
    await expect(recordCustomerLegalEvent(social({ occurredOn: '2026-12-03', details: { municipalityCode: '0180', diagnosis: 'x' } }))).rejects.toThrow('customer_legal_details_not_minimal')
    await expect(recordCustomerLegalEvent(social({ occurredOn: '2026-12-04', details: { municipalityCode: 'Sthlm' } }))).rejects.toThrow('customer_legal_municipality_invalid')
    await expect(recordCustomerLegalEvent(social({ companyId: '' }))).rejects.toThrow('customer_legal_company_required')
  })

  it('gallrar enligt lagkrav, inte vid legal hold eller öppet samtycke, och onboardingrader 7 år efter arkivering', async () => {
    await db().exec(`
      INSERT INTO customer_legal_records (company_id, customer_id, kind, occurred_on, closed_at, legal_basis, legal_hold) VALUES
        ('${A}','${custA}','contract_end_notice','2022-01-01',NULL,'lag',false),
        ('${A}','${custA}','contract_end_notice','2022-01-02',NULL,'lag',true),
        ('${A}','${custA}','final_invoice_watch','2022-01-01',NULL,'lag',false),
        ('${A}','${custA}','dynamic_price_consent','2020-01-01',NULL,'lag',false),
        ('${A}','${custA}','estate_case','2014-01-01','2015-01-01','lag',false),
        ('${B}','${custB}','contract_end_notice','2020-01-01',NULL,'lag',false);
      INSERT INTO audit_logs (company_id, entity_type, entity_id, action) VALUES ('${A}','tenant_ediel_profile','p','ediel_supplier_onboarded'),
        ('${B}','tenant_ediel_profile','q','ediel_supplier_onboarded');`)
    const dry = await rpc('gridex_purge_customer_legal_records_v1', { p_company_id: A, p_actor_user_id: null, p_dry_run: true })
    expect(dry.data).toMatchObject({ mode: 'dry_run', dueRecords: 2, dueOnboardingAudit: 1, deletedRecords: 0 })
    const run = await rpc('gridex_purge_customer_legal_records_v1', { p_company_id: A, p_actor_user_id: actor, p_dry_run: false })
    expect(run.data).toMatchObject({ deletedRecords: 2, deletedOnboardingAudit: 1 })
    const left = (await db().query<{ kind: string; legal_hold: boolean }>(`SELECT kind, legal_hold FROM customer_legal_records WHERE company_id = $1 AND occurred_on < '2023-01-01' ORDER BY kind, legal_hold`, [A])).rows
    expect(left).toEqual([{ kind: 'contract_end_notice', legal_hold: true }, { kind: 'dynamic_price_consent', legal_hold: false }, { kind: 'final_invoice_watch', legal_hold: false }])
    expect((await db().query(`SELECT 1 FROM audit_logs WHERE action = 'ediel_supplier_onboarded'`)).rows).toHaveLength(1)
    expect((await db().query(`SELECT 1 FROM customer_legal_records WHERE company_id = $1`, [B])).rows).toHaveLength(1)
  })

  it('bara service_role kör funktionerna', async () => {
    const grants = (await db().query<{ grantee: string; routine_name: string }>(`SELECT grantee, routine_name FROM information_schema.routine_privileges
      WHERE routine_name LIKE '%customer_legal%' AND grantee IN ('anon','authenticated','PUBLIC')`)).rows
    expect(grants).toEqual([])
  })
})
