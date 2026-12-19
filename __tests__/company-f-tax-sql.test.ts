// Owner decision A (2026-12-19): the F-tax columns, their checks and the workspace mirror run in
// PGlite against a minimal companies table (id, legal_company_id). Not a full schema replay.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261219350000_company_f_tax_approval.sql', 'utf8')
const owner = '10000000-0000-4000-8000-000000000001'
const workspace = '10000000-0000-4000-8000-000000000002'
const other = '10000000-0000-4000-8000-000000000003'
let db: PGlite

async function fTax(id: string) {
  const { rows } = await db.query<{ f_tax_approved: boolean | null; f_tax_approved_on: string | null; f_tax_verification_note: string | null }>(
    'select f_tax_approved, f_tax_approved_on::text, f_tax_verification_note from public.companies where id = $1', [id])
  return rows[0]
}

async function rejected(sql: string) {
  await db.exec('savepoint rejected')
  try {
    await db.exec(sql)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    await db.exec('rollback to savepoint rejected; release savepoint rejected')
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin;
    create table public.companies (id uuid primary key, legal_company_id uuid references public.companies(id));
    insert into public.companies(id) values ('${owner}'), ('${other}');
    insert into public.companies(id, legal_company_id) values ('${workspace}', '${owner}');`)
  await db.exec(migration)
  await db.exec('begin')
})
afterAll(async () => { await db?.close() })

describe('F-skatt på bolaget', () => {
  it('är inte angiven för befintliga bolag efter migreringen', async () => {
    expect(await fTax(owner)).toEqual({ f_tax_approved: null, f_tax_approved_on: null, f_tax_verification_note: null })
  })

  it('arbetsytan speglar alltid det juridiska bolaget, och ett annat bolag påverkas inte', async () => {
    await db.exec(`update public.companies set f_tax_approved = true, f_tax_approved_on = '2026-12-01',
      f_tax_verification_note = 'Kontrollerad mot Skatteverket' where id = '${owner}'`)
    expect(await fTax(workspace)).toEqual({ f_tax_approved: true, f_tax_approved_on: '2026-12-01', f_tax_verification_note: 'Kontrollerad mot Skatteverket' })
    expect((await fTax(other)).f_tax_approved).toBeNull()

    await db.exec(`update public.companies set f_tax_approved = false, f_tax_approved_on = null where id = '${workspace}'`)
    expect((await fTax(workspace)).f_tax_approved).toBe(true)

    await db.exec(`update public.companies set f_tax_approved = false, f_tax_approved_on = null where id = '${owner}'`)
    expect((await fTax(workspace)).f_tax_approved).toBe(false)
  })

  it('en ny arbetsyta får ägarens uppgift oavsett vad som skickas in', async () => {
    const fresh = '10000000-0000-4000-8000-000000000004'
    await db.exec(`insert into public.companies(id, legal_company_id, f_tax_approved) values ('${fresh}', '${owner}', true)`)
    expect((await fTax(fresh)).f_tax_approved).toBe(false)
  })

  it('datum kräver godkännande och anteckningen är begränsad', async () => {
    expect(await rejected(`update public.companies set f_tax_approved = false, f_tax_approved_on = '2026-12-01' where id = '${other}'`))
      .toMatch(/companies_f_tax_date_requires_approval_check/)
    expect(await rejected(`update public.companies set f_tax_verification_note = repeat('x', 501) where id = '${other}'`))
      .toMatch(/companies_f_tax_note_length_check/)
  })
})
