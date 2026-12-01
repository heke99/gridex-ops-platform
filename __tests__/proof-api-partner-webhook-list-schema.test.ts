// finding: API-111
// The partner webhook-subscription list runs its actual PostgREST selection,
// tenant and API-client filters against the schema snapshot's table DDL.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), client: { id: '', company_id: '' } }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://local-fixture.example.invalid', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: io.fetch },
  }) }
})
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: io.client })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))

import { GET } from '@/app/api/partner/v1/[[...path]]/route'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), client = id(3), otherClient = id(4)
let db: PGlite

async function port(input: RequestInfo | URL) {
  const url = new URL(String(input))
  expect(url.pathname.split('/').at(-1)).toBe('webhook_subscriptions')
  const columns = url.searchParams.get('select')!.split(',')
  expect(columns.every(column => /^[a-z_]+$/.test(column))).toBe(true)
  const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, '')
  expect(url.searchParams.get('order')).toBe('created_at.desc')
  try {
    const { rows } = await db.query(`select ${columns.join(',')} from public.webhook_subscriptions
      where company_id=$1 and api_client_id=$2 order by created_at desc`, [eq('company_id'), eq('api_client_id')])
    return Response.json(rows)
  } catch (error) {
    const failure = error as { code?: string; message: string }
    return Response.json({ code: failure.code, message: failure.message }, { status: 400 })
  }
}

beforeAll(async () => {
  const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  const ddl = schema.match(/^CREATE TABLE public\.webhook_subscriptions \([\s\S]+?^\);/m)?.[0]
  if (!ddl) throw new Error('missing_webhook_subscriptions_schema_fixture')
  db = new PGlite()
  await db.exec(`create function public.gridex_new_public_resource_reference(kind text) returns text
    language sql as $$ select kind || '_' || md5(random()::text) $$;`)
  await db.exec(ddl)
  await db.query(`insert into public.webhook_subscriptions
    (company_id, api_client_id, name, endpoint_url, webhook_subscription_reference, last_success_at, created_at) values
    ($1,$3,'own','https://own.example.invalid','webhook_own','2026-11-30T10:00:00Z','2026-11-30'),
    ($1,$4,'other-client','https://oc.example.invalid','webhook_other_client',null,'2026-11-30'),
    ($2,$3,'other-company','https://ocmp.example.invalid','webhook_other_company',null,'2026-11-30')`,
  [company, otherCompany, client, otherClient])
})
afterAll(async () => { await db?.close() })
beforeEach(() => {
  io.fetch.mockReset().mockImplementation(port)
  io.client = { id: client, company_id: company }
})

it('lists only the calling client subscriptions with success/failure timestamps from the snapshot schema', async () => {
  const response = await GET(new NextRequest('https://api.example.invalid/api/partner/v1/webhooks/subscriptions'),
    { params: Promise.resolve({ path: ['webhooks', 'subscriptions'] }) } as never)
  const body = await response.json()
  expect(response.status, JSON.stringify(body)).toBe(200)
  expect(body.data.subscriptions).toEqual([expect.objectContaining({
    webhook_subscription_reference: 'webhook_own', last_success_at: expect.any(String), last_failure_at: null, failure_count: 0,
  })])
})
