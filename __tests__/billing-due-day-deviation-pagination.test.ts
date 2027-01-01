import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  rows: [] as Array<{
    id: string
    company_id: string
    customer_id: string
    valid_from: string
    valid_to: string
    revoked_at: string | null
    document_reference: string
    basis: string
    documented_at: string
    documented_by: string
    revoke_reason: string | null
  }>,
  companyA: '00000000-0000-4000-8000-000000000201',
  companyB: '00000000-0000-4000-8000-000000000202',
  customerA: '00000000-0000-4000-8000-000000000203',
  customerB: '00000000-0000-4000-8000-000000000204',
  actor: '00000000-0000-4000-8000-000000000205',
  revoke: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({
  requireAnyPermissionServer: async () => ({ email: null }),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: fixture.actor }),
}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: async () => true, canPresentAdminAction: async () => true }))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId: fixture.companyA }),
}))
vi.mock('@/lib/tenant/governance', () => ({
  getCompanyById: async () => ({ id: fixture.companyA, name: 'Syntetiskt bolag' }),
  requireCompanyOperationalForWrites: async () => undefined,
}))
vi.mock('@/lib/billing/billingSettings', () => ({
  loadCompanyBillingSettings: async () => ({
    revision: 1, savedAt: null, profileId: 'fixture', values: null, missing: [], consolidationIssuerConfigured: false,
    reference: { revision: 0, values: { informationUrl: null, termsUrl: null, adviceContact: null }, supportEmail: null, supportPhone: null, missing: [], preview: null },
  }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const params = url.searchParams
    if (url.pathname.endsWith('/rpc/gridex_revoke_invoice_due_day_deviation_v1')) {
      const args = JSON.parse(String(init?.body))
      fixture.revoke(args)
      const row = fixture.rows.find(item => item.company_id === args.p_company_id && item.id === args.p_deviation_id)
      if (!row) return Response.json({ message: 'invoice_due_day_deviation_missing' }, { status: 400 })
      row.revoked_at = '2026-12-11T00:00:00Z'
      row.revoke_reason = args.p_reason
      return Response.json({ id: row.id })
    }
    const company = params.get('company_id')?.replace(/^eq\./, '')
    if (url.pathname.endsWith('/customers')) {
      return Response.json(company === fixture.companyA ? [{ id: fixture.customerA, full_name: 'Kund A' }] : [])
    }
    if (!url.pathname.endsWith('/invoice_due_day_deviations')) return Response.json([], { status: 400 })
    let rows = fixture.rows.filter(row => row.company_id === company)
    const anchor = params.get('id')?.replace(/^eq\./, '')
    if (anchor) rows = rows.filter(row => row.id === anchor)
    if (params.get('revoked_at') === 'is.null') rows = rows.filter(row => !row.revoked_at)
    const earliestEnd = params.get('valid_to')?.replace(/^gte\./, '')
    if (earliestEnd) rows = rows.filter(row => row.valid_to >= earliestEnd)
    for (const expression of params.getAll('or')) {
      const historical = /^\(revoked_at\.not\.is\.null,valid_to\.lt\.(\d{4}-\d{2}-\d{2})\)$/.exec(expression)
      const after = /^\(valid_from\.lt\.([^,]+),and\(valid_from\.eq\.\1,id\.lt\.([a-f0-9-]+)\)\)$/.exec(expression)
      if (historical) rows = rows.filter(row => row.revoked_at || row.valid_to < historical[1])
      else if (after) rows = rows.filter(row => row.valid_from < after[1] || (row.valid_from === after[1] && row.id < after[2]))
      else return Response.json([], { status: 400 })
    }
    const order = params.get('order')
    rows.sort((a, b) => b.valid_from.localeCompare(a.valid_from) ||
      (order?.includes('id.desc') ? b.id.localeCompare(a.id) : 0))
    return Response.json(rows.slice(0, Number(params.get('limit') ?? 1000)))
  }
  return { supabaseService: createClient('http://127.0.0.1:1', 'synthetic-only', { global: { fetch } }) }
})

import BillingSettingsPage from '@/app/admin/billing/settings/page'
import { revokeDueDayDeviationAction } from '@/app/admin/billing/settings/actions'

const id = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const current = id(300)
const expiryDay = '2026-12-11'
function row(number: number, patch: Partial<typeof fixture.rows[number]> = {}) {
  return {
    id: id(number), company_id: fixture.companyA, customer_id: fixture.customerA,
    valid_from: '2026-12-01', valid_to: '2027-01-01', revoked_at: null,
    document_reference: 'Syntetisk referens ' + number,
    basis: 'Syntetisk avvikelse för prov', documented_at: '2026-12-01T10:00:00Z',
    documented_by: fixture.actor, revoke_reason: null, ...patch,
  }
}

beforeEach(() => {
  fixture.revoke.mockClear()
  fixture.rows = [
    row(300, { document_reference: 'Äldre giltig regel', valid_from: '2026-01-01', valid_to: expiryDay }),
    row(301, { document_reference: 'Kommande regel', valid_from: '2027-01-01', valid_to: '2027-12-01' }),
    row(302, { document_reference: 'Utgången regel', valid_from: '2026-06-01', valid_to: '2026-12-10' }),
    row(303, { document_reference: 'Annat bolags regel', company_id: fixture.companyB, customer_id: fixture.customerB }),
    ...Array.from({ length: 201 }, (_, n) => row(400 + n, {
      document_reference: 'Historisk regel ' + (400 + n), revoked_at: '2026-12-05T00:00:00Z',
    })),
  ]
})

async function render(searchParams: { deviationView?: string; deviationCursor?: string } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2026-12-10T23:15:00Z'))
    const page = await BillingSettingsPage({ searchParams: Promise.resolve(searchParams) })
    const stream = await renderToReadableStream(page)
    return await new Response(stream).text()
  } finally {
    vi.useRealTimers()
  }
}

it('shows and revokes an older rule which still applies on the Stockholm date', async () => {
  const html = await render()
  expect(html).toContain('Äldre giltig regel')
  expect(html).toContain('Kommande regel')
  expect(html).not.toContain('Utgången regel')
  expect(html).not.toContain('Historisk regel')
  expect(html).not.toContain('Annat bolags regel')
  const form = html.match(new RegExp('<form[^>]*>[^<]*<input[^>]*name="expected_company_id"[^>]*>\\s*<input[^>]*value="' + current + '"[^>]*>[\\s\\S]*?</form>'))
  expect(form?.[0]).toContain('Återkalla')

  const data = new FormData()
  data.set('expected_company_id', fixture.companyA)
  data.set('deviation_id', current)
  data.set('reason', 'Syntetisk återkallelse')
  expect(await revokeDueDayDeviationAction({ status: 'idle', message: '' }, data)).toMatchObject({ status: 'saved' })
  expect(fixture.revoke).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    p_company_id: fixture.companyA, p_actor_user_id: fixture.actor, p_deviation_id: current,
  }))
  expect(await render()).not.toContain('Äldre giltig regel')
  expect(await render({ deviationView: 'history' })).toContain('Historisk regel 600')
})

it('uses a stable next-page boundary within history when a newer row is inserted', async () => {
  const front = await render({ deviationView: 'history' })
  const href = front.match(/href="([^"]*)"[^>]*>Nästa sida<\/a>/)?.[1]
  expect(href).toBeDefined()
  const url = new URL(href!.replaceAll('&amp;', '&'), 'http://127.0.0.1')
  const cursor = url.searchParams.get('deviationCursor')
  expect(cursor).toBeTruthy()

  fixture.rows.push(row(601, { document_reference: 'Ny historisk regel', revoked_at: '2026-12-07T00:00:00Z' }))
  const next = await render({ deviationView: 'history', deviationCursor: cursor! })
  const firstReferences: string[] = front.match(/Historisk regel \d+/g) ?? []
  const nextReferences: string[] = next.match(/Historisk regel \d+/g) ?? []
  expect(firstReferences).toHaveLength(50)
  expect(nextReferences).toHaveLength(50)
  expect(nextReferences[0]).toBe('Historisk regel 550')
  expect(nextReferences.some(name => firstReferences.includes(name))).toBe(false)
  expect(next).not.toContain('Kommande regel')
  expect(next).not.toContain('Annat bolags regel')
})

it.each(['ogiltigt', id(303)])('falls back to the first scoped page for an invalid or foreign cursor', async (cursor) => {
  const html = await render({ deviationView: 'history', deviationCursor: cursor })
  expect(html).toContain('Historisk regel 600')
  expect(html).not.toContain('Annat bolags regel')
})
