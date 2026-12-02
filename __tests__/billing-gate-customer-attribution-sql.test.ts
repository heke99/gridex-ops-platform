// masterplan: none (PR #926 port: billing gate must not reassign historical customer)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261202060100_billing_gate_preserve_customer_attribution.sql', 'utf8')
function definition(name: string): string {
  const tail = schema.slice(schema.indexOf(`CREATE FUNCTION ${name}(`))
  const m = /\bAS\s+(\$[A-Za-z0-9_]*\$)/i.exec(tail)
  if (!m || !tail.startsWith(`CREATE FUNCTION ${name}(`)) throw new Error(`missing ${name}`)
  return tail.slice(0, tail.indexOf(`${m[1]};`, m.index + m[0].length) + m[1].length + 1)
}
const company = '10000000-0000-4000-8000-000000000001'
const foreign = '10000000-0000-4000-8000-000000000002'
const owner = '20000000-0000-4000-8000-000000000001'
const other = '20000000-0000-4000-8000-000000000002'
const meter = '30000000-0000-4000-8000-000000000001'
const normalized = '40000000-0000-4000-8000-000000000001'
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE SCHEMA gridex_billing_source;
    CREATE TABLE public.metering_values(id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid,
      billing_status text, billing_gate_status text, billing_gate_reasons jsonb, billing_gate_snapshot jsonb,
      billing_gate_evaluated_at timestamptz);
    CREATE TABLE public.normalized_metering_values(id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid,
      source_metering_value_id uuid, revision_status text, supply_period_id uuid, source_message_id uuid,
      billing_status text, billing_gate_status text, billing_gate_reasons jsonb, billing_gate_snapshot jsonb,
      billing_gate_evaluated_at timestamptz, updated_at timestamptz);
    ${definition('gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2')}
    CREATE FUNCTION public.gridex_set_metering_billing_gate(p_company_id uuid, p_metering_value_id uuid, p_normalized_value_id uuid, p_gate jsonb)
      RETURNS jsonb LANGUAGE sql AS $$ SELECT gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2($1,$2,$3,$4) $$;
    INSERT INTO public.metering_values(id, company_id, customer_id) VALUES ('${meter}', '${company}', '${owner}');
    INSERT INTO public.normalized_metering_values(id, company_id, customer_id, source_metering_value_id, revision_status)
      VALUES ('${normalized}', '${company}', '${owner}', '${meter}', 'current');`)
})
afterEach(async () => { await db.close() })

const gate = (customer: string | null, companyId = company) => db.query(
  'SELECT gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2($1,$2,$3,$4::jsonb) AS r',
  [companyId, meter, normalized, JSON.stringify({ customer_id: customer, billing_status: 'blocked', billing_gate_status: 'blocked' })])
const owners = async () => (await db.query<{ m: string; n: string }>(`SELECT
  (SELECT customer_id::text FROM public.metering_values) m, (SELECT customer_id::text FROM public.normalized_metering_values) n`)).rows[0]

describe('billing gate keeps the historical customer attribution', () => {
  it('rejects a gate decision naming another customer and changes nothing', async () => {
    await db.exec(forward)
    await expect(gate(other)).rejects.toThrow(/billing_gate_customer_attribution_mismatch/)
    expect(await owners()).toEqual({ m: owner, n: owner })
  })

  it('accepts the persisted owner or no customer and still records the gate', async () => {
    await db.exec(forward)
    await gate(owner)
    await gate(null)
    expect(await owners()).toEqual({ m: owner, n: owner })
    expect((await db.query<{ s: string }>('SELECT billing_gate_status s FROM public.normalized_metering_values')).rows[0].s).toBe('blocked')
  })

  it('keeps tenant scope: a foreign company cannot reach the row', async () => {
    await db.exec(forward)
    await expect(gate(owner, foreign)).rejects.toThrow(/normalized_metering_value_not_current_or_not_linked/)
  })

  it('is idempotent on re-application and leaves the public wrapper unchanged', async () => {
    const wrapper = async () => (await db.query(`SELECT to_jsonb(p) j FROM pg_proc p WHERE p.oid='public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)'::regprocedure`)).rows[0]
    const before = await wrapper()
    await db.exec(forward)
    await db.exec(forward)
    expect(await wrapper()).toEqual(before)
  })
})
