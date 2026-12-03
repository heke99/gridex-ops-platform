// No Ediel masterplan ID: owner decision 2026-12-02: the company's own payment terms reach every invoice
// Proved on embedded PostgreSQL with the real forward migration 20261203100100:
// - the migration patches exactly the applied approval command (pre-image hash, anchor, post-image hash) and a
//   repeated run is a no-op;
// - a first approval of an invoice prepared with frozen company terms must store exactly those days with basis
//   company_settings, and they must equal the underlay's frozen billing_configuration_v1 of the same company
//   (hash bound to the calculation snapshot);
// - another company's configuration, a changed term, a missing configuration, a legacy basis or a defaulted term
//   are refused;
// - invoices prepared before the change keep the earlier rule (file: fixed term, API: provider_config).
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const configSha = 'c'.repeat(64)
const migration = readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
let db: PGlite

/** The applied approval command exactly as the schema dump records it. */
function appliedApprovalCommand() {
  const schema = readInvoicePaymentPredecessorSchema()
  const start = schema.indexOf('CREATE FUNCTION public.gridex_approve_invoice_export_item_v1(')
  const end = schema.indexOf('\nEND $_$;\n', start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  return schema.slice(start, end + '\nEND $_$;\n'.length)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.digest(bytea, text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256($1) $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.invoice_export_items(id uuid PRIMARY KEY, provider text);
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, calculation_snapshot jsonb);
    CREATE TABLE public.pricing_runs(id uuid PRIMARY KEY);
    CREATE TABLE public.billing_underlays(id uuid PRIMARY KEY, billing_configuration_snapshot jsonb, billing_configuration_snapshot_sha256 text);`)
  await db.exec(appliedApprovalCommand())
  // The real predecessor in the migration chain: the competing-draft guard patches the command first.
  await db.exec(readFileSync('supabase/migrations/20261202211000_invoice_approval_competing_draft_guard.sql', 'utf8'))
}, 60_000)
afterAll(async () => { await db?.close() })

async function prosrc() {
  const result = await db.query<{ prosrc: string }>(
    "SELECT prosrc FROM pg_proc WHERE oid='public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure")
  return result.rows[0].prosrc
}

async function valid(input: { provider?: string; terms: unknown; calculation: unknown; configuration?: unknown; sha?: string | null; company?: string }) {
  const result = await db.query<{ ok: boolean }>('SELECT public.gridex_invoice_approval_payment_terms_valid_v1($1,$2,$3,$4,$5,$6) AS ok', [
    input.company ?? companyA, input.provider ?? 'file_export', JSON.stringify(input.terms),
    input.calculation === undefined ? null : JSON.stringify(input.calculation),
    input.configuration === undefined ? null : JSON.stringify(input.configuration),
    input.sha === undefined ? configSha : input.sha,
  ])
  return result.rows[0].ok
}

const configuration = (companyId: string, dueDays: number) => ({
  schema: 'billing_configuration_v1', company_id: companyId, payment_terms: { dueDays, defaulted: false }, invoice_profile: {},
})
const calculation = (dueDays: number) => ({
  billing_configuration_snapshot_sha256: configSha, payment_terms: { due_days: dueDays, source: 'company_billing_settings' },
})

describe('migration 20261203100100 patches the applied approval command', () => {
  it('replaces only the payment terms rule and is a no-op when repeated', async () => {
    expect(await prosrc()).toContain("v_snapshot#>>'{payment_terms,basis}'='file_default'")
    await db.exec(migration)
    const patched = await prosrc()
    expect(patched).toContain('public.gridex_invoice_approval_payment_terms_valid_v1(p_company_id,v_item.provider,')
    expect(patched).not.toContain("v_snapshot#>>'{payment_terms,basis}'='file_default'")
    // The earlier competing-draft guard survives the later patch.
    expect(patched).toContain("RAISE EXCEPTION 'invoice_approval_competing_draft' USING ERRCODE='23514';")
    await expect(db.exec(migration.replace('CREATE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1',
      'CREATE OR REPLACE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1'))).resolves.toBeDefined()
    expect(await prosrc()).toBe(patched)
  })

  it('grants the rule to service_role only', async () => {
    const result = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role,
      has_function_privilege(r,'public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text)','EXECUTE') AS allowed
      FROM unnest(ARRAY['anon','authenticated','service_role']) r`)
    expect(Object.fromEntries(result.rows.map(row => [row.role, row.allowed]))).toEqual({ anon: false, authenticated: false, service_role: true })
  })
})

describe('approval payment terms rule', () => {
  const terms = (days: unknown, basis = 'company_settings') => ({ basis, payment_days: days })

  it.each(['file_export', 'nordfin', 'capway_aptic'])('accepts the frozen company 30 days for %s', async provider => {
    expect(await valid({ provider, terms: terms(30), calculation: calculation(30), configuration: configuration(companyA, 30) })).toBe(true)
  })

  it('accepts a frozen 0-day term', async () => {
    expect(await valid({ terms: terms(0), calculation: calculation(0), configuration: configuration(companyA, 0) })).toBe(true)
  })

  it.each([
    ['a different term than prepared', { terms: terms(20), calculation: calculation(30), configuration: configuration(companyA, 30) }],
    ['a term the underlay did not freeze', { terms: terms(45), calculation: calculation(45), configuration: configuration(companyA, 30) }],
    ['another company configuration', { terms: terms(30), calculation: calculation(30), configuration: configuration(companyB, 30) }],
    ['the legacy file term for a frozen invoice', { terms: terms(20, 'file_default'), calculation: calculation(20), configuration: configuration(companyA, 20) }],
    ['provider terms for a frozen API invoice', { provider: 'capway_aptic', terms: terms(null, 'provider_config'), calculation: calculation(30), configuration: configuration(companyA, 30) }],
    ['a missing underlay configuration', { terms: terms(30), calculation: calculation(30), configuration: null, sha: null }],
    ['a configuration hash not bound to the invoice', { terms: terms(30), calculation: calculation(30), configuration: configuration(companyA, 30), sha: 'd'.repeat(64) }],
    ['a defaulted term', { terms: terms(30), calculation: calculation(30), configuration: { ...configuration(companyA, 30), payment_terms: { dueDays: 30, defaulted: true } } }],
    ['a text term', { terms: terms('30'), calculation: calculation(30), configuration: configuration(companyA, 30) }],
    ['a term above 365 days', { terms: terms(400), calculation: calculation(400), configuration: configuration(companyA, 400) }],
    ['an unmarked prepared term', { terms: terms(30), calculation: { ...calculation(30), payment_terms: { due_days: 30 } }, configuration: configuration(companyA, 30) }],
  ])('refuses %s', async (_, input) => {
    expect(await valid(input)).toBe(false)
  })

  it('keeps the earlier rule for invoices prepared before the freeze', async () => {
    const legacy = { billing_configuration_snapshot_sha256: null }
    expect(await valid({ terms: terms(20, 'file_default'), calculation: legacy })).toBe(true)
    expect(await valid({ provider: 'capway_aptic', terms: terms(null, 'provider_config'), calculation: legacy })).toBe(true)
    expect(await valid({ provider: 'capway_aptic', terms: terms(20, 'file_default'), calculation: legacy })).toBe(false)
    expect(await valid({ terms: terms(30), calculation: legacy, configuration: configuration(companyA, 30) })).toBe(false)
  })
})
