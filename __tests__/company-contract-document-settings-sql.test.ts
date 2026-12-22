// masterplan-free: plan 20261219 avtalsmallar step D (company settings the contract templates print).
// The real migration 20261224741000 is applied to a minimal companies table in PGlite. Two
// companies: each setting is checked per row, and a write to one company never touches the other.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = readFileSync('supabase/migrations/20261224741000_company_contract_document_settings.sql', 'utf8')
const companyA = 'a7410000-0000-4000-8000-00000000000a'
const companyB = 'b7410000-0000-4000-8000-00000000000b'

let db: PGlite

async function set(companyId: string, column: string, value: unknown): Promise<void> {
  await db.query(`update public.companies set ${column} = $2 where id = $1`, [companyId, value])
}

async function settings(companyId: string): Promise<Record<string, unknown>> {
  const result = await db.query<Record<string, unknown>>(
    `select contract_withdrawal_info_url, contract_district_court, contract_payment_method from public.companies where id = $1`,
    [companyId],
  )
  return result.rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create table public.companies (id uuid primary key, name text not null);
    insert into public.companies(id, name) values ('${companyA}', 'Alfa El'), ('${companyB}', 'Beta Energi');
  `)
  await db.exec(MIGRATION)
})

afterAll(async () => {
  await db.close()
})

describe('20261224741000 company contract document settings', () => {
  it('adds three nullable settings that start empty for every company', async () => {
    expect(await settings(companyA)).toEqual({ contract_withdrawal_info_url: null, contract_district_court: null, contract_payment_method: null })
    expect(await settings(companyB)).toEqual({ contract_withdrawal_info_url: null, contract_district_court: null, contract_payment_method: null })
  })

  it('stores valid values for one company without touching the other', async () => {
    await set(companyA, 'contract_withdrawal_info_url', 'https://alfa.example.se/angerratt')
    await set(companyA, 'contract_district_court', 'Linköpings tingsrätt')
    await set(companyA, 'contract_payment_method', 'Faktura via bankgiro')
    expect(await settings(companyA)).toEqual({
      contract_withdrawal_info_url: 'https://alfa.example.se/angerratt',
      contract_district_court: 'Linköpings tingsrätt',
      contract_payment_method: 'Faktura via bankgiro',
    })
    expect(await settings(companyB)).toEqual({ contract_withdrawal_info_url: null, contract_district_court: null, contract_payment_method: null })
    await set(companyA, 'contract_district_court', null)
    expect((await settings(companyA)).contract_district_court).toBeNull()
  })

  it.each([
    'http://alfa.example.se/angerratt',
    'alfa.example.se/angerratt',
    'https://alfa',
    'https://alfa.example.se/ånger rätt',
    `https://alfa.example.se/${'a'.repeat(500)}`,
    'https://alfa.example.se/\nx',
  ])('refuses the withdrawal web address %j', async (value) => {
    await expect(set(companyB, 'contract_withdrawal_info_url', value)).rejects.toThrow(/companies_contract_withdrawal_info_url_check/)
  })

  it.each([
    'Linköping',
    ' Linköpings tingsrätt',
    'Linköpings tingsrätt ',
    'tingsrätt',
    `${'A'.repeat(120)} tingsrätt`,
    'Linköpings\ttingsrätt',
  ])('refuses the district court %j', async (value) => {
    await expect(set(companyB, 'contract_district_court', value)).rejects.toThrow(/companies_contract_district_court_check/)
  })

  it.each(['', 'x', ' Faktura', 'Faktura ', 'Faktura\nvia bankgiro', 'F'.repeat(121)])(
    'refuses the payment method %j',
    async (value) => {
      await expect(set(companyB, 'contract_payment_method', value)).rejects.toThrow(/companies_contract_payment_method_check/)
    },
  )

  it('is idempotent when applied again', async () => {
    await db.exec(MIGRATION)
    expect((await settings(companyA)).contract_payment_method).toBe('Faktura via bankgiro')
  })
})
