// masterplan-free: plan 20261219 avtalsmallar step D (contract data for the templates).
// The real migration 20261219740000 is applied to a minimal customer_contracts table in
// PGlite. Two companies: constraints and the lock after signing hold per row, and an
// update in one company never touches the other company's row.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync('supabase/migrations/20261219740000_contract_document_facts.sql', 'utf8')
const companyA = 'a7400000-0000-4000-8000-00000000000a'
const companyB = 'b7400000-0000-4000-8000-00000000000b'

const base = `
  do $roles$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $roles$;
  set timezone to 'UTC';
  create table public.customer_contracts (
    id uuid primary key default gen_random_uuid(),
    company_id uuid not null,
    status text not null default 'draft',
    signed_at timestamptz,
    locked_at timestamptz,
    notice_months integer,
    notice_days integer,
    contract_name text
  );
`

let db: PGlite

async function insert(values: Record<string, unknown>): Promise<string> {
  const columns = Object.keys(values)
  const result = await db.query<{ id: string }>(
    `insert into public.customer_contracts(${columns.join(',')}) values(${columns.map((_, i) => `$${i + 1}`).join(',')}) returning id`,
    columns.map((column) => values[column]),
  )
  return result.rows[0].id
}

async function update(id: string, companyId: string, patch: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(patch)
  await db.query(
    `update public.customer_contracts set ${columns.map((c, i) => `${c} = $${i + 3}`).join(', ')} where id = $1 and company_id = $2`,
    [id, companyId, ...columns.map((c) => patch[c])],
  )
}

async function row(id: string): Promise<Record<string, unknown>> {
  const result = await db.query<Record<string, unknown>>(
    `select business_representative_name, business_representative_personal_number, discount_months, notice_days
       from public.customer_contracts where id = $1`, [id])
  return result.rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  await db.exec(MIGRATION)
})

afterAll(async () => {
  await db.close()
})

describe('20261219740000 contract document facts columns', () => {
  it('adds nullable representative and discount-month columns that existing rows keep empty', async () => {
    const id = await insert({ company_id: companyA })
    expect(await row(id)).toEqual({
      business_representative_name: null,
      business_representative_personal_number: null,
      discount_months: null,
      notice_days: null,
    })
  })

  it('accepts a representative name with or without a 12-digit personal number', async () => {
    const withNumber = await insert({
      company_id: companyA,
      business_representative_name: 'Anna Andersson',
      business_representative_personal_number: '198112189876',
    })
    const nameOnly = await insert({ company_id: companyB, business_representative_name: 'Bo Ek' })
    expect((await row(withNumber)).business_representative_personal_number).toBe('198112189876')
    expect((await row(nameOnly)).business_representative_name).toBe('Bo Ek')
  })

  it.each([
    ['a one-character name', { business_representative_name: 'A' }],
    ['a 201-character name', { business_representative_name: 'A'.repeat(201) }],
    ['a name with surrounding spaces', { business_representative_name: ' Anna ' }],
    ['a name with a control character', { business_representative_name: 'Anna\nAndersson' }],
    ['a personal number without a name', { business_representative_personal_number: '198112189876' }],
    ['a 10-digit personal number', { business_representative_name: 'Anna', business_representative_personal_number: '8112189876' }],
    ['a personal number with a dash', { business_representative_name: 'Anna', business_representative_personal_number: '19811218-9876' }],
    ['zero discount months', { discount_months: 0 }],
    ['121 discount months', { discount_months: 121 }],
  ])('refuses %s', async (_label, values) => {
    await expect(insert({ company_id: companyA, ...values })).rejects.toThrow(/check constraint/)
  })

  it('accepts 1 and 120 discount months', async () => {
    expect((await row(await insert({ company_id: companyA, discount_months: 1 }))).discount_months).toBe(1)
    expect((await row(await insert({ company_id: companyB, discount_months: 120 }))).discount_months).toBe(120)
  })
})

describe('20261219740000 lock after signing', () => {
  it('lets an unsigned contract set and clear the representative, discount months and notice days', async () => {
    const id = await insert({ company_id: companyA })
    await update(id, companyA, { business_representative_name: 'Anna Andersson', discount_months: 3, notice_days: 30 })
    await update(id, companyA, { business_representative_personal_number: '198112189876' })
    expect(await row(id)).toEqual({
      business_representative_name: 'Anna Andersson',
      business_representative_personal_number: '198112189876',
      discount_months: 3,
      notice_days: 30,
    })
    await update(id, companyA, { business_representative_personal_number: null })
    await update(id, companyA, { business_representative_name: null, discount_months: null, notice_days: null })
    expect((await row(id)).business_representative_name).toBeNull()
  })

  it.each([
    ['status signed', { status: 'signed' }],
    ['status active', { status: 'active' }],
    ['status terminated', { status: 'terminated' }],
    ['signed_at set', { signed_at: '2026-12-01T10:00:00Z' }],
    ['locked_at set', { locked_at: '2026-12-01T10:00:00Z' }],
  ])('freezes the facts once the contract has %s', async (_label, sealed) => {
    const id = await insert({
      company_id: companyA,
      business_representative_name: 'Anna Andersson',
      business_representative_personal_number: '198112189876',
      discount_months: 6,
      notice_days: 30,
      ...sealed,
    })
    for (const [key, value] of Object.entries({
      business_representative_name: 'Eva Ek',
      business_representative_personal_number: null,
      discount_months: 12,
      notice_days: 60,
    })) {
      await expect(update(id, companyA, { [key]: value })).rejects.toThrow(`signed_customer_contract_immutable:${key}`)
    }
    // An unrelated column on the signed row is not blocked by this guard.
    await update(id, companyA, { contract_name: 'Nytt namn' })
    expect((await row(id)).business_representative_name).toBe('Anna Andersson')
  })

  it('does not let a write scoped to company B change company A’s contract', async () => {
    const id = await insert({ company_id: companyA, business_representative_name: 'Anna Andersson' })
    await update(id, companyB, { business_representative_name: 'Fel Bolag' })
    expect((await row(id)).business_representative_name).toBe('Anna Andersson')
  })

  it('allows an Ediel-qualified record transition, as the existing signed-contract guard does', async () => {
    await db.exec(`
      create function public.ediel_is_qualified_customer_record_transition_v1(p_table text, p_old jsonb, p_new jsonb)
        returns boolean language sql as $$ select p_table = 'customer_contracts' and p_new->>'contract_name' = 'retention-erasure' $$;
    `)
    const id = await insert({ company_id: companyB, status: 'terminated', business_representative_name: 'Anna Andersson', business_representative_personal_number: '198112189876' })
    await expect(update(id, companyB, { business_representative_personal_number: null })).rejects.toThrow('signed_customer_contract_immutable')
    await update(id, companyB, { business_representative_personal_number: null, contract_name: 'retention-erasure' })
    expect((await row(id)).business_representative_personal_number).toBeNull()
    await db.exec('drop function public.ediel_is_qualified_customer_record_transition_v1(text, jsonb, jsonb)')
  })
})
