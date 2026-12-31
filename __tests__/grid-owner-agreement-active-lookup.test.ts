import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ rows: [] as Array<{ id: string; valid_from: string | null; valid_to: string | null }> }))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from() {
      let limit = 0
      let fromDate = ''
      let toDate = ''
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit(size: number) { limit = size; return query },
        or(filter: string) {
          if (filter.startsWith('valid_from.is.null,valid_from.lte.')) fromDate = filter.split('.').at(-1) ?? ''
          if (filter.startsWith('valid_to.is.null,valid_to.gte.')) toDate = filter.split('.').at(-1) ?? ''
          return query
        },
        then(resolve: (result: unknown) => unknown) {
          const data = state.rows.filter((row) =>
            (!fromDate || !row.valid_from || row.valid_from <= fromDate) &&
            (!toDate || !row.valid_to || row.valid_to >= toDate),
          ).slice(0, limit).map((row) => ({ signed_at: '2026-01-02', external_agreement_number: 'AVTAL-1', ...row, status: 'active' }))
          return Promise.resolve({ data, error: null }).then(resolve)
        },
      }
      return query
    },
  },
}))

import { findActiveGridOwnerAccessAgreement } from '@/lib/routes/gridOwnerAgreements'

it('finds current agreements beyond the history limit and includes both date boundaries', async () => {
  const options = { companyId: 'company', gridOwnerId: 'owner', agreementScope: 'metering', atDate: '2026-11-29' }
  state.rows = [
    ...Array.from({ length: 50 }, (_, index) => ({ id: `expired-${index}`, valid_from: null, valid_to: '2026-11-28' })),
    { id: 'future', valid_from: '2026-11-30', valid_to: null },
    { id: 'current', valid_from: options.atDate, valid_to: options.atDate },
  ]
  expect(await findActiveGridOwnerAccessAgreement(options)).toMatchObject({ status: 'single', agreement: { id: 'current' } })

  state.rows.push({ id: 'open', valid_from: null, valid_to: null })
  expect(await findActiveGridOwnerAccessAgreement(options)).toMatchObject({
    status: 'multiple',
    matches: [{ id: 'current' }, { id: 'open' }],
  })
})

it.each([
  ['2026-11-30T23:00:00Z', '2026-11-30', '2026-12-01'],
  ['2026-06-30T22:00:00Z', '2026-06-30', '2026-07-01'],
])('switches agreement on Stockholm midnight %s and respects an explicit as-of day', async (instant, previous, next) => {
  const options = { companyId: 'company', gridOwnerId: 'owner', agreementScope: 'metering' }
  state.rows = [
    { id: 'expired', valid_from: null, valid_to: previous },
    { id: 'current', valid_from: next, valid_to: null },
  ]
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(Date.parse(instant) - 1))
    expect(await findActiveGridOwnerAccessAgreement(options)).toMatchObject({ agreement: { id: 'expired' } })
    vi.setSystemTime(new Date(instant))
    expect(await findActiveGridOwnerAccessAgreement(options)).toMatchObject({ agreement: { id: 'current' } })
    expect(await findActiveGridOwnerAccessAgreement({ ...options, atDate: previous })).toMatchObject({ agreement: { id: 'expired' } })
  } finally {
    vi.useRealTimers()
  }
})
