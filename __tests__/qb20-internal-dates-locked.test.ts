// Plan 13 row 19v, ui-paket 19: the staff dashboard's "today" (contracts
// ending within 30 days), the customer card's analytics day and the
// actor-testing evidence file names used the UTC date. Between Stockholm
// midnight and 01:00/02:00 that was yesterday. They now use the Stockholm day.
// Applied together with quality/audits/samlad-atgardsplan-20261219/ui-paket/19-internal-dates.main.patch.
import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({ built: [] as string[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: vi.fn(async () => ({ userId: 'platform-admin' })) }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({
  buildActorTestingEvidencePackage: vi.fn(async (companyId: string) => {
    io.built.push(companyId)
    return { company: { id: companyId, name: companyId === 'company-a' ? 'Synthetic Company A' : 'Synthetic Company B' } }
  }),
  renderActorTestingEvidenceCsv: () => 'synthetic,csv\n',
  renderActorTestingEvidencePdf: () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
}))

import { GET as rawEvidence } from '@/app/admin/platform/actor-testing/[companyId]/evidence/raw/route'
import { GET as csvEvidence } from '@/app/admin/platform/actor-testing/[companyId]/evidence/csv/route'
import { GET as pdfEvidence } from '@/app/admin/platform/actor-testing/[companyId]/evidence/pdf/route'

const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth })
}
const shift = (instant: Date, seconds: number) => new Date(instant.getTime() + seconds * 1000)
const days: Array<[string, string, string]> = [
  ['a winter day', '2026-12-18', '2026-12-17'],
  ['the day summer time starts', '2026-03-29', '2026-03-28'],
  ['the day after summer time starts', '2026-03-30', '2026-03-29'],
  ['the day summer time ends', '2026-10-25', '2026-10-24'],
  ['the day after summer time ends', '2026-10-26', '2026-10-25'],
]

describe('actor-testing evidence downloads', () => {
  afterEach(() => { vi.useRealTimers(); io.built = [] })

  it.each(days)('%s: are named with the Stockholm day, per company', async (_label, day, before) => {
    for (const [company, slug] of [['company-a', 'synthetic-company-a'], ['company-b', 'synthetic-company-b']]) {
      for (const [instant, expected] of [[midnight(day), day], [shift(midnight(day), 30 * 60), day], [shift(midnight(day), -1), before]] as const) {
        vi.useFakeTimers({ now: instant, toFake: ['Date'] })
        for (const [route, extension] of [[rawEvidence, 'json'], [csvEvidence, 'csv'], [pdfEvidence, 'pdf']] as const) {
          const response = await route(new Request('https://ops.example.test'), { params: Promise.resolve({ companyId: company }) })
          expect(response.headers.get('content-disposition')).toBe(`attachment; filename="actor-testing-evidence-${slug}-${expected}.${extension}"`)
        }
        vi.useRealTimers()
      }
    }
    expect(new Set(io.built)).toEqual(new Set(['company-a', 'company-b']))
  })
})

describe('locked staff pages and the white-label evidence routes', () => {
  it.each([
    'app/admin/page.tsx',
    'app/admin/customers/[id]/page.part-4.tsx',
    'app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route.ts',
    'app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route.ts',
    'app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route.ts',
  ])('%s takes the calendar day from lib/time/stockholm', (file) => {
    const source = fs.readFileSync(file, 'utf8')
    expect(source).not.toMatch(/toISOString\(\)\.slice\(0, 10\)/)
    expect(source).toMatch(/currentStockholmCalendarDate\(/)
  })
})
