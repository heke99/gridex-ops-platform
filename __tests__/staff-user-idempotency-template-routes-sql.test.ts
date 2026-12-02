// masterplan: none (PR #953 port: T5/006 staff-user writes under route templates)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const previous = read('20261202060400_customer_portal_idempotency_customerless_routes.sql')
const forward = read('20261202060500_staff_user_idempotency_template_routes.sql')
let db: PGlite
let n = 0

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE TABLE public.customer_portal_write_idempotency (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid NOT NULL, api_client_id uuid NOT NULL,
    customer_id uuid NOT NULL, route text NOT NULL, idempotency_key text NOT NULL, request_hash text NOT NULL, status text NOT NULL)`)
  await db.exec(previous)
})
afterAll(async () => { await db.close() })

const claim = (route: string) => db.query(
  `INSERT INTO public.customer_portal_write_idempotency(company_id, api_client_id, customer_id, route, idempotency_key, request_hash, status)
   VALUES (gen_random_uuid(), gen_random_uuid(), NULL, $1, $2, 'h', 'processing')`, [route, `k${n++}`])
const templates = ['/api/v1/staff/users', '/api/v1/staff/users/[id]', '/api/v1/staff/users/[id]/disable', '/api/v1/staff/users/[id]/enable']

describe('staff-user route templates in the customer-less allow-list', () => {
  it('rejects staff-user templates before the forward', async () => {
    await expect(claim(templates[1])).rejects.toThrow(/customer_required_check/)
  })
  it.each(templates)('accepts %s after the forward and keeps earlier routes', async (route) => {
    await db.exec(forward)
    await claim(route)
    await claim('/api/v1/customer-portal/sync')
  })
  it('still refuses an embedded user id route or any other route', async () => {
    await expect(claim('/api/v1/staff/users/20000000-0000-4000-8000-000000000001')).rejects.toThrow(/customer_required_check/)
    await expect(claim('/api/v1/customer-portal/profile')).rejects.toThrow(/customer_required_check/)
  })
})
