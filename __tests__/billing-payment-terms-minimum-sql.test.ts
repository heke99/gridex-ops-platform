// No Ediel masterplan ID: owner decision 2026-12-02: minimum payment term 20 days for every invoice, regardless of provider
// Proved on embedded PostgreSQL with the real forward migration 20261203100200:
// - the settings writer refuses 19 and 91 days with the stable billing_settings_invalid error and writes nothing,
//   and accepts 20 and 90;
// - the first approval of an invoice with frozen company terms requires 20–90 days;
// - an already frozen legacy value is never rewritten by the migration, and invoices prepared before the freeze
//   existed keep the earlier rule.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'

const companyA = '00000000-0000-4000-8000-00000000000a'
const admin = '00000000-0000-4000-8000-0000000000a1'
const configSha = 'c'.repeat(64)
const migration = readFileSync('supabase/migrations/20261203100200_billing_payment_terms_minimum_20_days.sql', 'utf8')
const legacyFrozen = { payment_terms: { due_days: 10 }, invoice_profile: { id: `ops:${companyA}:r1`, status: 'active' }, settings_revision: { number: 1 } }
const valid = { payment_terms_due_days: 30, distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' }
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, status text NOT NULL, billing_settings jsonb NOT NULL DEFAULT '{}', updated_at timestamptz, updated_by uuid);
    CREATE TABLE public.audit_logs(id bigserial, company_id uuid, actor_user_id uuid, actor_type text, system_actor text, entity_type text, entity_id text,
      action text, old_values jsonb, new_values jsonb, metadata jsonb, resource_type text, resource_id text);
    CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
      LANGUAGE sql AS $$ SELECT p_actor_user_id='${admin}' AND p_company_id='${companyA}' AND p_permission='billing.settings.manage' $$;`)
  await db.query('INSERT INTO public.companies(id,status,billing_settings) VALUES ($1,$2,$3)', [companyA, 'active', JSON.stringify(legacyFrozen)])
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  await db.exec(migration)
}, 60_000)
afterAll(async () => { await db?.close() })

async function save(expectedRevision: number, days: unknown) {
  const result = await db.query<{ receipt: { revision: number; changed: boolean } }>(
    'SELECT public.gridex_save_company_billing_settings_v1($1,$2,$3,$4::jsonb) AS receipt',
    [companyA, admin, expectedRevision, JSON.stringify({ ...valid, payment_terms_due_days: days })])
  return result.rows[0].receipt
}
async function settings() {
  return (await db.query<{ s: Record<string, unknown> }>('SELECT billing_settings s FROM public.companies WHERE id=$1', [companyA])).rows[0].s
}
async function approvalValid(days: number, provider = 'nordfin') {
  const result = await db.query<{ ok: boolean }>('SELECT public.gridex_invoice_approval_payment_terms_valid_v1($1,$2,$3,$4,$5,$6) AS ok', [
    companyA, provider, JSON.stringify({ basis: 'company_settings', payment_days: days }),
    JSON.stringify({ billing_configuration_snapshot_sha256: configSha, payment_terms: { due_days: days, source: 'company_billing_settings' } }),
    JSON.stringify({ schema: 'billing_configuration_v1', company_id: companyA, payment_terms: { dueDays: days, defaulted: false } }),
    configSha,
  ])
  return result.rows[0].ok
}

describe('migration 20261203100200: minimum payment term 20 days', () => {
  it('leaves an already frozen legacy value untouched', async () => {
    expect(await settings()).toEqual(legacyFrozen)
  })

  it('refuses 19 and 91 days in the settings writer and writes nothing', async () => {
    for (const days of [19, 0, 91]) {
      await expect(save(1, days), String(days)).rejects.toMatchObject({ message: 'billing_settings_invalid', code: '22023' })
    }
    expect(await settings()).toEqual(legacyFrozen)
    expect((await db.query('SELECT 1 FROM public.audit_logs')).rows).toEqual([])
  })

  it('accepts 20 and 90 days', async () => {
    expect(await save(1, 20)).toMatchObject({ revision: 2, changed: true })
    expect(await save(2, 90)).toMatchObject({ revision: 3, changed: true })
    expect((await settings()).payment_terms).toEqual({ due_days: 90 })
  })

  it('requires 20–90 frozen company days at first approval for every provider', async () => {
    for (const provider of ['nordfin', 'capway', 'file_export']) {
      expect(await approvalValid(19, provider), provider).toBe(false)
      expect(await approvalValid(0, provider), provider).toBe(false)
      expect(await approvalValid(91, provider), provider).toBe(false)
      expect(await approvalValid(20, provider), provider).toBe(true)
      expect(await approvalValid(90, provider), provider).toBe(true)
    }
  })

  it('keeps the earlier rule for invoices prepared before terms were frozen', async () => {
    const result = await db.query<{ ok: boolean }>('SELECT public.gridex_invoice_approval_payment_terms_valid_v1($1,$2,$3,$4,NULL,NULL) AS ok',
      [companyA, 'file_export', JSON.stringify({ basis: 'file_default', payment_days: 20 }), JSON.stringify({})])
    expect(result.rows[0].ok).toBe(true)
  })

  it('keeps both functions service_role only', async () => {
    const result = await db.query<{ r: string; ok: boolean }>(`SELECT r, has_function_privilege(r, f, 'EXECUTE') ok
      FROM unnest(ARRAY['anon','authenticated','service_role']) r,
           unnest(ARRAY['public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)',
                        'public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text)']) f`)
    expect(result.rows.filter(row => row.ok).map(row => row.r)).toEqual(['service_role', 'service_role'])
  })
})
