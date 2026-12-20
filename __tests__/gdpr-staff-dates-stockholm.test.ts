// Plan 13 row 19v: the GDPR staff pages offered the UTC date as "today" (the
// max of received dates and the min of the reassessment date) and the ledger
// download was named with the UTC date. Between Stockholm midnight and
// 01:00/02:00 that was yesterday. The SQL commands use the Stockholm day from
// 20261219650000 (__tests__/gdpr-stockholm-day-sql.test.ts); the forms and the
// file name now use the same day. Two companies for the ledger download.
import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({
  companyId: 'company-A',
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async () => ({ userId: 'actor-1', companyId: io.companyId, permissions: ['customers.erasure.execute'] })),
}))
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: vi.fn(async (_userId: string, companyId: string) => companyId),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => {
      io.rpcCalls.push({ name, args })
      return Promise.resolve({ data: { format: 'gridex-customer-erasure-ledger/v1', companyId: args.p_company_id, entries: [] }, error: null })
    },
  },
}))

import { GET as exportLedger } from '@/app/admin/gdpr/ledger/route'
import { gdprLedgerFileName, gdprStaffDates } from '@/lib/gdpr/staffDates'

const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth })
}
const shift = (instant: Date, seconds: number) => new Date(instant.getTime() + seconds * 1000)

// [label, Stockholm day, the day before, day + 30, day + 730]
const days: Array<[string, string, string, string, string]> = [
  ['a winter day', '2026-12-18', '2026-12-17', '2027-01-17', '2028-12-17'],
  ['the day summer time starts', '2026-03-29', '2026-03-28', '2026-04-28', '2028-03-28'],
  ['the day after summer time starts', '2026-03-30', '2026-03-29', '2026-04-29', '2028-03-29'],
  ['the day summer time ends', '2026-10-25', '2026-10-24', '2026-11-24', '2028-10-24'],
  ['the day after summer time ends', '2026-10-26', '2026-10-25', '2026-11-25', '2028-10-25'],
  ['new year', '2027-01-01', '2026-12-31', '2027-01-31', '2028-12-31'],
]

describe('gdprStaffDates', () => {
  it.each(days)('%s: today and the reassessment window follow the Stockholm day from midnight', (_label, day, before, in30, in730) => {
    for (const instant of [midnight(day), shift(midnight(day), 30 * 60), shift(midnight(day), 86_399 - 3600)]) {
      expect(gdprStaffDates(instant)).toEqual({ today: day, defaultReassessment: in30, maxReassessment: in730 })
    }
    expect(gdprStaffDates(shift(midnight(day), -1)).today).toBe(before)
  })
})

describe('the GDPR erasure ledger download', () => {
  beforeEach(() => { io.rpcCalls = [] })
  afterEach(() => { vi.useRealTimers() })

  it.each(days)('%s: is named with the Stockholm day of the download, per company', async (_label, day, before) => {
    for (const company of ['company-A', 'company-B']) {
      io.companyId = company
      for (const [instant, expected] of [[midnight(day), day], [shift(midnight(day), 30 * 60), day], [shift(midnight(day), -1), before]] as const) {
        vi.useFakeTimers({ now: instant, toFake: ['Date'] })
        const response = await exportLedger()
        expect(response.headers.get('content-disposition')).toBe(`attachment; filename="raderingslogg-${company}-${expected}.json"`)
        expect(await response.json()).toMatchObject({ companyId: company })
        expect(gdprLedgerFileName(company, instant)).toBe(`raderingslogg-${company}-${expected}.json`)
      }
    }
    expect(io.rpcCalls.map(call => call.args.p_company_id)).toEqual([
      'company-A', 'company-A', 'company-A', 'company-B', 'company-B', 'company-B',
    ])
  })
})

describe('the GDPR staff pages take today from gdprStaffDates', () => {
  it.each([
    'app/admin/gdpr/page.tsx',
    'app/admin/gdpr/[caseId]/page.tsx',
    'app/admin/gdpr/restrictions/[restrictionId]/page.tsx',
    'app/admin/gdpr/ledger/route.ts',
  ])('%s has no UTC calendar date', (file) => {
    const source = fs.readFileSync(file, 'utf8')
    expect(source).not.toMatch(/toISOString\(\)\.slice\(0, 10\)|setUTCDate|getUTCDate/)
    expect(source).toMatch(/from '@\/lib\/gdpr\/staffDates'/)
  })
})
