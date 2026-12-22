// /teckna-avtal has no login: a source is limited per company and network address before anything
// is saved. The real server action, limiter and migration 20261222993100 (PGlite, as service_role);
// the company, offer and onboarding reads are recorded fakes. Two companies, synthetic addresses.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown, ip: '', offerReads: [] as string[], limiterError: false }))
const COMPANIES: Record<string, string> = { 'bolag-a': '00000000-0000-4000-8000-0000000000a1', 'bolag-b': '00000000-0000-4000-8000-0000000000b1' }

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers(io.ip ? { 'x-forwarded-for': io.ip } : {}) }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: async () => undefined }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({}) }))
vi.mock('@/lib/customers/canonicalOnboarding', () => ({ canonicalIdempotencyKey: () => 'key', onboardCustomerGraph: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    let slug = ''
    const query = { select: () => query, eq: (_key: string, value: string) => { slug = value; return query }, maybeSingle: async () => {
      if (table === 'companies') return { data: { id: COMPANIES[slug], status: 'active', production_status: 'live', live_approved_at: '2026-01-01' }, error: null }
      io.offerReads.push(table)
      return { data: null, error: null }
    } }
    return query
  },
  rpc: async (name: string, args: Row) => {
    if (io.limiterError) return { data: null, error: { message: 'down', code: '57P01' } }
    const keys = Object.keys(args)
    const { rows } = await (io.db as PGlite).query<{ r: Row }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) r`, Object.values(args))
    return { data: rows[0].r, error: null }
  },
} }))

import { submitExternalContractAction } from '@/app/teckna-avtal/actions'
import { EXTERNAL_CONTRACT_LIMIT_PER_HOUR } from '@/lib/external-contracts/publicFormRateLimit'
import { EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE, EXTERNAL_CONTRACT_OFFER_INCOMPLETE_MESSAGE, EXTERNAL_CONTRACT_TOO_MANY_MESSAGE } from '@/lib/external-contracts/publicIntakeFlash'

let db: PGlite
async function submit(ip: string, slug = 'bolag-a') {
  io.ip = ip
  const form = new FormData()
  form.set('company_slug', slug); form.set('offer_reference', 'OFFER-1')
  const error = await submitExternalContractAction(form).then(() => null, (caught: unknown) => caught as Error)
  return new URLSearchParams(error?.message.split('?')[1]).get('message')
}
const PASSED = EXTERNAL_CONTRACT_OFFER_INCOMPLETE_MESSAGE // The next step after the limiter in this fixture.

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`set check_function_bodies = on; create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create table public.companies(id uuid primary key);
    insert into public.companies values ('${COMPANIES['bolag-a']}'), ('${COMPANIES['bolag-b']}');`)
  await db.exec(fs.readFileSync('supabase/migrations/20261222993100_public_application_form_rate_limit.sql', 'utf8'))
  io.db = db
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  vi.stubEnv('VERCEL', '1'); vi.stubEnv('INTEGRATION_API_TRUST_PROXY_HEADERS', '')
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
  io.offerReads = []; io.limiterError = false
  await db.exec(`reset role; delete from public.public_form_rate_limit_buckets; set role service_role; select set_config('test.role', 'service_role', false)`)
})

describe('the public application form', () => {
  it('stops a source above the limit before the offer is read, and only that source at that company', async () => {
    for (let n = 0; n < EXTERNAL_CONTRACT_LIMIT_PER_HOUR; n += 1) expect(await submit('203.0.113.7')).toBe(PASSED)
    expect(await submit('203.0.113.7')).toBe(EXTERNAL_CONTRACT_TOO_MANY_MESSAGE)
    expect(io.offerReads).toHaveLength(EXTERNAL_CONTRACT_LIMIT_PER_HOUR)
    expect(await submit('203.0.113.8')).toBe(PASSED)
    expect(await submit('203.0.113.7', 'bolag-b')).toBe(PASSED)
  })

  it('counts an IPv6 network as one source, whatever address in it is used', async () => {
    for (let n = 0; n < EXTERNAL_CONTRACT_LIMIT_PER_HOUR; n += 1) await submit(`2001:db8:1:2::${n + 1}`)
    expect(await submit('2001:db8:1:2:aaaa::1')).toBe(EXTERNAL_CONTRACT_TOO_MANY_MESSAGE)
    expect(await submit('2001:db8:1:3::1')).toBe(PASSED)
  })

  it('stores no address, starts over after the window and removes old counters', async () => {
    await submit('203.0.113.7')
    await db.exec('reset role')
    const rows = (await db.query<Row>('select * from public.public_form_rate_limit_buckets')).rows
    expect(JSON.stringify(rows)).not.toContain('203.0.113')
    await db.exec(`update public.public_form_rate_limit_buckets set request_count = 1000, window_started_at = window_started_at - interval '3 hours'; set role service_role`)
    expect(await submit('203.0.113.7')).toBe(PASSED)
    await db.exec('reset role')
    expect((await db.query<Row>('select request_count from public.public_form_rate_limit_buckets')).rows).toEqual([{ request_count: 1 }])
  })

  it('takes nothing when the counter cannot be read', async () => {
    io.limiterError = true
    expect(await submit('203.0.113.7')).toBe(EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE)
    expect(io.offerReads).toEqual([])
  })

  it('only the server may count, and nobody reads the counters directly', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`reset role; set role ${role}`)
      await expect(db.query(`select public.gridex_public_form_rate_limit_check_v1('${COMPANIES['bolag-a']}', 'external_contract', '${'a'.repeat(64)}', 5)`)).rejects.toThrow(/permission denied/)
      await expect(db.query('select 1 from public.public_form_rate_limit_buckets')).rejects.toThrow(/permission denied/)
    }
  })
})
