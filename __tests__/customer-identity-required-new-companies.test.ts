// H22: nya bolag kräver verifierad kund i kundportalens API, befintliga påverkas inte.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => ({ result: { data: null as unknown, error: null as unknown }, filters: [] as unknown[][] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { read.filters.push([table, column, value]); return query },
    maybeSingle: async () => read.result,
  }
  return query
} } }))

import { readCustomerIdentityRequired } from '@/lib/customer-portal/identityRequirement'
import CustomerLoginStatus from '@/components/admin/customer-login/CustomerLoginStatus'

const migration = readFileSync('supabase/migrations/20261222972000_new_companies_require_verified_customer.sql', 'utf8')

describe('migrationen', () => {
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`CREATE TABLE public.companies(id int PRIMARY KEY, name text); INSERT INTO public.companies VALUES (1,'Befintligt');`)
    await db.exec(migration)
    await db.exec(`INSERT INTO public.companies(id,name) VALUES (2,'Nytt')`)
  }, 60000)
  afterAll(async () => { await db.close() })
  const rows = async () => (await db.query('SELECT id, customer_identity_required AS required FROM public.companies ORDER BY id')).rows

  it('ger kravet till nya bolag och lämnar befintliga orörda', async () => {
    expect(await rows()).toEqual([{ id: 1, required: false }, { id: 2, required: true }])
  })
  it('kan köras igen utan att ändra värden', async () => {
    await db.exec(migration)
    expect(await rows()).toEqual([{ id: 1, required: false }, { id: 2, required: true }])
  })
})

describe('readCustomerIdentityRequired', () => {
  beforeEach(() => { read.filters.length = 0 })
  it('läser bara det egna bolagets rad', async () => {
    read.result = { data: { customer_identity_required: true }, error: null }
    expect(await readCustomerIdentityRequired('bolag-a')).toBe(true)
    expect(read.filters).toEqual([['companies', 'id', 'bolag-a']])
  })
  it('en databas utan kolumnen har inget krav, andra fel kastas', async () => {
    read.result = { data: null, error: { code: '42703', message: 'column companies.customer_identity_required does not exist' } }
    expect(await readCustomerIdentityRequired('bolag-a')).toBe(false)
    read.result = { data: null, error: { code: '57014', message: 'timeout' } }
    await expect(readCustomerIdentityRequired('bolag-a')).rejects.toMatchObject({ code: '57014' })
  })
})

it('sidan Kundinloggning säger tydligt att kravet gäller innan en inloggning finns', () => {
  const html = (identityRequired: boolean) => renderToStaticMarkup(createElement(CustomerLoginStatus, { providers: [], identityRequired }))
  expect(html(true)).toContain('Verifierad kundinloggning krävs.')
  expect(html(false)).not.toContain('Verifierad kundinloggning krävs.')
})
