// H36/F014: locking a billing period needs billing_underlay.export. Reopening a locked, exported or
// closed period also unlocks the month's price lock and pricing runs, so it needs the billing
// administration right billing.settings.manage as well.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const state = vi.hoisted(() => ({
  guard: {} as Record<string, unknown>,
  effects: [] as string[],
}))

vi.mock('@/lib/admin/apiGuards', async (original) => ({
  ...await original<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: vi.fn(async () => ({ response: null, guard: state.guard })),
  requireAdminOperationalCompany: vi.fn(async () => COMPANY),
}))
vi.mock('@/lib/billing/invoiceReadiness', () => ({
  getBillingPeriodLock: async () => null,
  lockBillingPeriod: async ({ status }: { status: string }) => { state.effects.push(`lock:${status}`); return { status } },
  unlockBillingPeriod: async () => { state.effects.push('unlock'); return { status: 'reopened' } },
}))

import { POST } from '@/app/api/internal/billing/period-locks/route'

function guard(permissions: string[], isPlatformAdmin = false) {
  return { userId: 'synthetic-actor', email: null, companyId: COMPANY, roles: [], permissions, isAdmin: true, isPlatformAdmin }
}

function post(body: Record<string, unknown>) {
  return POST(new Request('https://ops.example.test/api/internal/billing/period-locks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ billing_month: '2026-11', ...body }),
  }))
}

beforeEach(() => {
  state.effects = []
})

describe('F014: reopening a billing period needs more than the right that locks it', () => {
  it.each(['unlock', 'reopen'])('refuses %s with only billing_underlay.export (operations agent)', async (action) => {
    state.guard = guard(['billing_underlay.read', 'billing_underlay.export'])
    const response = await post({ action })
    expect(response.status).toBe(403)
    expect((await response.json()).error).toMatch(/öppna en låst fakturaperiod/)
    expect(state.effects).toEqual([])
  })

  it('still locks and exports with billing_underlay.export', async () => {
    state.guard = guard(['billing_underlay.read', 'billing_underlay.export'])
    expect((await post({ action: 'lock', status: 'exported' })).status).toBe(200)
    expect(state.effects).toEqual(['lock:exported'])
  })

  it('reopens for a role that also manages billing settings', async () => {
    state.guard = guard(['billing_underlay.export', 'billing.settings.manage'])
    expect((await post({ action: 'reopen' })).status).toBe(200)
    expect(state.effects).toEqual(['unlock'])
  })

  it('reopens for a platform admin', async () => {
    state.guard = guard([], true)
    expect((await post({ action: 'unlock' })).status).toBe(200)
    expect(state.effects).toEqual(['unlock'])
  })
})
