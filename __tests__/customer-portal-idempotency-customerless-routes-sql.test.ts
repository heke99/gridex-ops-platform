// masterplan: none (PR #946 port: T5/001 customer-less idempotency rows for seven server-constant routes)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261202060400_customer_portal_idempotency_customerless_routes.sql', 'utf8')
const company = '10000000-0000-4000-8000-000000000001'
const client = '30000000-0000-4000-8000-000000000001'
let db: PGlite
let n = 0

beforeAll(async () => {
  db = new PGlite()
  // Columns as in supabase/schema.sql (customer_id NOT NULL).
  await db.exec(`CREATE TABLE public.customer_portal_write_idempotency (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid NOT NULL, api_client_id uuid NOT NULL,
    customer_id uuid NOT NULL, route text NOT NULL, idempotency_key text NOT NULL, request_hash text NOT NULL,
    status text NOT NULL CHECK (status IN ('processing','completed','failed')))`)
})
afterAll(async () => { await db.close() })

const claim = (route: string, customer: string | null = null) => db.query(
  `INSERT INTO public.customer_portal_write_idempotency(company_id, api_client_id, customer_id, route, idempotency_key, request_hash, status)
   VALUES ($1,$2,$3,$4,$5,'h','processing')`, [company, client, customer, route, `k${n++}`])

const allowed = ['/api/partner/v1/customer', '/api/partner/v1/contract', '/api/partner/v1/webhook/subscription',
  '/api/partner/v1/customers', '/api/partner/v1/contracts', '/api/partner/v1/webhooks/subscriptions', '/api/v1/customer-portal/sync']

describe('customer-less idempotency rows', () => {
  it('rejects them before the forward (callers pass customerId null)', async () => {
    await expect(claim('/api/partner/v1/customers')).rejects.toThrow(/null value/)
  })

  it.each(allowed)('accepts a customer-less row for %s after the forward', async (route) => {
    await db.exec(forward)
    await expect(claim(route)).resolves.toBeDefined()
  })

  it.each(['/api/v1/customer-portal/profile', '/api/partner/v1/customers/x'])('still requires a customer on %s', async (route) => {
    await expect(claim(route)).rejects.toThrow(/customer_portal_write_idempotency_customer_required_check/)
    await expect(claim(route, '20000000-0000-4000-8000-000000000001')).resolves.toBeDefined()
  })
})
