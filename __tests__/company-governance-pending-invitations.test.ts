import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getCompanyGovernanceSummary } from '@/lib/tenant/governance'

const database = vi.hoisted(() => ({ instance: null as PGlite | null, unavailable: false }))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (!url.pathname.endsWith('/company_invitations')) {
      return init?.method === 'HEAD'
        ? new Response(null, { headers: { 'content-range': '*/0' } })
        : Response.json([])
    }

    if (database.unavailable) return new Response(null, { status: 400 })
    const company = url.searchParams.get('company_id')?.replace(/^eq\./, '')
    const status = url.searchParams.get('status')?.replace(/^eq\./, '')
    const expression = url.searchParams.get('or')
    const cutoff = expression?.match(/^\(expires_at\.is\.null,expires_at\.gt\.(.+)\)$/)?.[1]
    if (init?.method !== 'HEAD' || !company || !status || (expression && !cutoff)) {
      return new Response(null, { status: 400 })
    }

    const result = await database.instance!.query<{ count: number }>(`
      SELECT count(*)::int AS count FROM company_invitations
      WHERE company_id = $1 AND status = $2
      ${cutoff ? 'AND (expires_at IS NULL OR expires_at > $3::timestamptz)' : ''}
    `, cutoff ? [company, status, cutoff] : [company, status])
    return new Response(null, { headers: { 'content-range': `*/${result.rows[0].count}` } })
  }
  return { supabaseService: createClient('http://127.0.0.1:1', 'synthetic-only', { global: { fetch } }) }
})

const companyA = { id: '00000000-0000-4000-8000-000000000289', name: 'Synthetic A' }
const companyB = { id: '00000000-0000-4000-8000-000000000290', name: 'Synthetic B' }

beforeAll(async () => {
  const db = new PGlite()
  database.instance = db
  await db.exec(`
    CREATE TABLE company_invitations (company_id uuid, status text, expires_at timestamptz);
    INSERT INTO company_invitations VALUES
      ('${companyA.id}', 'pending', '2026-12-11T11:59:59.999999Z'),
      ('${companyA.id}', 'pending', '2026-12-11T12:00:00Z'),
      ('${companyA.id}', 'pending', '2026-12-11T12:00:00.000001Z'),
      ('${companyA.id}', 'pending', null),
      ('${companyA.id}', 'pending', 'infinity'),
      ('${companyA.id}', 'pending', '-infinity'),
      ('${companyA.id}', 'accepted', '2026-12-12T12:00:00Z'),
      ('${companyA.id}', 'revoked', '2026-12-12T12:00:00Z'),
      ('${companyB.id}', 'pending', '2026-12-12T12:00:00Z');
  `)
})

afterAll(async () => {
  await database.instance?.close()
})

it('counts only the selected company’s pending invitations that have not expired', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'))
    expect((await getCompanyGovernanceSummary(companyA)).pendingInvites).toBe(3)
    expect((await getCompanyGovernanceSummary(companyB)).pendingInvites).toBe(1)

    vi.setSystemTime(new Date('2026-12-11T12:00:00.001Z'))
    expect((await getCompanyGovernanceSummary(companyA)).pendingInvites).toBe(2)
  } finally {
    vi.useRealTimers()
  }
})

it('distinguishes a confirmed zero from a failed invitation count', async () => {
  const empty = { ...companyA, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }
  expect((await getCompanyGovernanceSummary(empty)).pendingInvites).toBe(0)
  database.unavailable = true
  try {
    expect((await getCompanyGovernanceSummary(empty)).pendingInvites).toBe('Ej tillgängligt')
  } finally {
    database.unavailable = false
  }
})
