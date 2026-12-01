// API-113: the light Staff customer page keeps v1's tenant filter and order without a total.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261201180500_staff_customer_search_light_page.sql', 'utf8')
const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b1'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
const page = async (pageNumber: number, size: number, query = '', company = A) => (await db.query<{ result: { customer_ids: string[]; has_more: boolean } }>(
  `SELECT public.gridex_staff_customer_search_light_v1($1, $2, $3, $4, 'all', 'all') AS result`, [company, query, pageNumber, size])).rows[0].result

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL, created_at timestamptz NOT NULL, source text, status text,
      customer_type text, full_name text, company_name text, email text, phone text, personal_number text, org_number text,
      customer_number text, first_name text, last_name text)`)
  for (let n = 1; n <= 5; n++) {
    await db.query(`INSERT INTO public.customers (id, company_id, created_at, status, full_name) VALUES ($1, $2, $3, 'active', $4)`,
      [id(n), A, `2026-11-0${n}T00:00:00Z`, `Kund ${n}`])
  }
  await db.query(`INSERT INTO public.customers (id, company_id, created_at, status, full_name) VALUES ($1, $2, now(), 'active', 'Kund 9')`, [id(9), B])
  await db.query(`INSERT INTO public.customers (id, company_id, created_at, status, full_name) VALUES ($1, $2, now(), 'archived', 'Kund 8')`, [id(8), A])
  await db.exec(migration)
})
afterAll(async () => { await db.close() })

describe('light staff customer search', () => {
  it('returns newest-first pages of the company with has_more from one extra row', async () => {
    expect(await page(1, 2)).toEqual({ customer_ids: [id(5), id(4)], has_more: true })
    expect(await page(3, 2)).toEqual({ customer_ids: [id(1)], has_more: false })
    expect(await page(2, 2)).toEqual({ customer_ids: [id(3), id(2)], has_more: true })
    expect(await page(1, 5)).toEqual({ customer_ids: [5, 4, 3, 2, 1].map(id), has_more: false })
    expect(await page(9, 2)).toEqual({ customer_ids: [], has_more: false })
    expect(await page(1, 10, 'kund 9')).toEqual({ customer_ids: [], has_more: false })
  })

  it('validates input and is executable only by service_role', async () => {
    await expect(page(1, 101)).rejects.toThrow('staff_customer_search_invalid')
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role,
      has_function_privilege(r, 'public.gridex_staff_customer_search_light_v1(uuid, text, integer, integer, text, text)', 'EXECUTE') AS allowed
      FROM unnest(ARRAY['service_role', 'anon', 'authenticated']) r`)
    expect(rows).toEqual([{ role: 'service_role', allowed: true }, { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }])
  })
})
