import { beforeEach, describe, expect, it, vi } from 'vitest'

// API-35: analytics company selection must page past 1 000 eligible companies
// in a stable order instead of silently truncating.
type Row = { id: string; status: string }
const state = vi.hoisted(() => ({ rows: [] as Row[], calls: 0, failOnCall: 0 }))

vi.mock('@/lib/supabase/service', () => {
  function query() {
    const filters: { statuses?: string[]; gt?: string; orderBy?: string; limit?: number } = {}
    const builder = {
      select: () => builder,
      in: (_column: string, values: string[]) => { filters.statuses = values; return builder },
      gt: (_column: string, value: string) => { filters.gt = value; return builder },
      order: (column: string) => { filters.orderBy = column; return builder },
      limit: (value: number) => { filters.limit = value; return builder },
      then: (resolve: (value: unknown) => void) => {
        state.calls += 1
        if (state.failOnCall === state.calls) return resolve({ data: null, error: new Error('synthetic read failure') })
        let rows = state.rows.filter((row) => !filters.statuses || filters.statuses.includes(row.status))
        // Without an explicit order the synthetic backend returns rows in reverse id order.
        rows = filters.orderBy === 'id'
          ? [...rows].sort((a, b) => a.id.localeCompare(b.id))
          : [...rows].sort((a, b) => b.id.localeCompare(a.id))
        if (filters.gt !== undefined) rows = rows.filter((row) => row.id > filters.gt!)
        resolve({ data: rows.slice(0, filters.limit ?? rows.length).map(({ id }) => ({ id })), error: null })
      },
    }
    return builder
  }
  return { supabaseService: { from: () => query() } }
})

import { listAnalyticsCompanyIds } from '@/lib/analytics/cron'

function company(index: number, status = 'active'): Row {
  return { id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, status }
}

beforeEach(() => {
  state.rows = []
  state.calls = 0
  state.failOnCall = 0
})

describe('listAnalyticsCompanyIds', () => {
  it('returns every eligible company when the selection exceeds one page', async () => {
    state.rows = [
      ...Array.from({ length: 2001 }, (_, index) => company(index, index % 2 ? 'onboarding' : 'active')),
      company(5000, 'paused'),
    ]
    const ids = await listAnalyticsCompanyIds()
    expect(ids).toHaveLength(2001)
    expect(new Set(ids).size).toBe(2001)
    expect(ids).not.toContain(company(5000).id)
    expect(ids).toEqual([...ids].sort())
  })

  it('returns exactly one page without an extra empty read past the boundary', async () => {
    state.rows = Array.from({ length: 999 }, (_, index) => company(index))
    expect(await listAnalyticsCompanyIds()).toHaveLength(999)
    expect(state.calls).toBe(1)
  })

  it('throws when a later page fails instead of returning a truncated list', async () => {
    state.rows = Array.from({ length: 1001 }, (_, index) => company(index))
    state.failOnCall = 2
    await expect(listAnalyticsCompanyIds()).rejects.toThrow('synthetic read failure')
  })
})
