// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The shared API fullmakt parser (resolveApiPoaValidity) and the sync parser
// (resolveSyncPoaValidity) refuse a period whose resolved last valid day is
// before today in Stockholm; today is injectable and defaults to the current
// Stockholm date. A period ending today is accepted. The invalid checks are
// unchanged.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PoaApiValidityError, poaApiLastDayHasEnded, resolveApiPoaValidity } from '@/lib/customers/poaApiValidity'
import { resolveSyncPoaValidity } from '@/lib/customer-portal/syncPoaValidity'
import { ApiInputError } from '@/lib/api/strictRequest'

const ACCEPTED = '2026-06-01T10:00:00Z'
const caught = (run: () => unknown) => { try { run() } catch (error) { return error } return null }

afterEach(() => { vi.useRealTimers() })

describe('resolveApiPoaValidity with an injected today', () => {
  it.each<[string, unknown]>([
    ['an end date before today', { ends: 'end_date', end_date: '2026-12-18' }],
    ['months that ran out before today', { ends: 'months', months: 3 }],
    ['a fixed start whose months ran out', { starts: 'fixed_date', start_date: '2026-07-01', ends: 'months', months: 1 }],
  ])('%s is power_of_attorney_validity_elapsed', (_label, validity) => {
    const error = caught(() => resolveApiPoaValidity(validity, ACCEPTED, { today: '2026-12-19' }))
    expect(error).toBeInstanceOf(PoaApiValidityError)
    expect(error).toMatchObject({ code: 'power_of_attorney_validity_elapsed' })
  })

  it('a period ending today is accepted; ending tomorrow too', () => {
    expect(resolveApiPoaValidity({ ends: 'end_date', end_date: '2026-12-19' }, ACCEPTED, { today: '2026-12-19' }))
      .toMatchObject({ validFrom: '2026-06-01', validTo: '2026-12-19' })
    expect(resolveApiPoaValidity({ ends: 'months', months: 12 }, ACCEPTED, { today: '2026-12-19' }))
      .toMatchObject({ validFrom: '2026-06-01', validTo: '2027-05-31' })
  })

  it('the invalid checks are unchanged and come first', () => {
    expect(caught(() => resolveApiPoaValidity({ ends: 'end_date', end_date: '2026-06-01' }, ACCEPTED, { today: '2026-12-19' })))
      .toMatchObject({ code: 'power_of_attorney_validity_invalid' })
    expect(caught(() => resolveApiPoaValidity({ starts: 'fixed_date', start_date: '2026-05-31', ends: 'months', months: 1 }, ACCEPTED, { today: '2026-12-19' })))
      .toMatchObject({ code: 'power_of_attorney_validity_invalid' })
    expect(resolveApiPoaValidity(undefined, ACCEPTED, { today: '2026-12-19' })).toBeNull()
  })

  it('without an injected today, the Stockholm date of the clock decides at midnight', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expect(resolveApiPoaValidity({ ends: 'end_date', end_date: '2026-12-19' }, ACCEPTED)).toMatchObject({ validTo: '2026-12-19' })
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    expect(caught(() => resolveApiPoaValidity({ ends: 'end_date', end_date: '2026-12-19' }, ACCEPTED)))
      .toMatchObject({ code: 'power_of_attorney_validity_elapsed' })
  })

  it('poaApiLastDayHasEnded compares calendar days', () => {
    expect(poaApiLastDayHasEnded('2026-12-18', '2026-12-19')).toBe(true)
    expect(poaApiLastDayHasEnded('2026-12-19', '2026-12-19')).toBe(false)
  })
})

describe('resolveSyncPoaValidity with an injected today', () => {
  const sync = (poa: Record<string, unknown>, today = '2026-12-19') => caught(() => resolveSyncPoaValidity({ accepted_at: ACCEPTED, ...poa }, { today }))

  it('an ended validity is 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED on power_of_attorney.validity', () => {
    const error = sync({ validity: { ends: 'end_date', end_date: '2026-12-18' } })
    expect(error).toBeInstanceOf(ApiInputError)
    expect(error).toMatchObject({ status: 422, code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.validity' })
  })

  it('the older valid_to before today is 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED on power_of_attorney.valid_to', () => {
    expect(sync({ valid_from: '2026-06-01', valid_to: '2026-12-18' }))
      .toMatchObject({ status: 422, code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.valid_to' })
    expect(sync({ validity: null, valid_to: '2026-12-18' })).toMatchObject({ code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED' })
  })

  it('valid_to of today, no dates at all, or a running validity are accepted', () => {
    expect(resolveSyncPoaValidity({ accepted_at: ACCEPTED, valid_to: '2026-12-19' }, { today: '2026-12-19' })).toBeNull()
    expect(resolveSyncPoaValidity({ accepted_at: ACCEPTED }, { today: '2026-12-19' })).toBeNull()
    expect(resolveSyncPoaValidity({ accepted_at: ACCEPTED, validity: { ends: 'end_date', end_date: '2026-12-19' }, valid_to: '2026-12-19' },
      { today: '2026-12-19' })).toMatchObject({ validTo: '2026-12-19' })
  })
})
