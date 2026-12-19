// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The shared API fullmakt parser (resolveApiPoaValidity) and the sync parser
// (resolveSyncPoaValidity) refuse a period whose resolved last valid day is
// before today in Stockholm; today is injectable and defaults to the current
// Stockholm date; today null leaves that judgement to the caller (after its
// idempotency lookup). The default period without a choice (acceptance day and
// 12 months from the Stockholm acceptance day) is judged the same way. A period
// ending today is accepted. The invalid checks are unchanged.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PoaApiValidityError, apiPoaPeriodEnded, assertApiPoaPeriodCurrent, poaApiLastDayHasEnded, resolveApiPoaValidity } from '@/lib/customers/poaApiValidity'
import { resolveSyncPoaValidity, syncPoaPeriodEndedError } from '@/lib/customer-portal/syncPoaValidity'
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

describe('judging after the idempotency lookup (today null) and the default period', () => {
  it('today null resolves an ended choice without refusing it; apiPoaPeriodEnded then names it', () => {
    const validity = resolveApiPoaValidity({ ends: 'end_date', end_date: '2026-11-30' }, ACCEPTED, { today: null })
    expect(validity).toMatchObject({ validTo: '2026-11-30' })
    expect(apiPoaPeriodEnded({ validity, acceptedAt: ACCEPTED }, '2026-12-19')).toBe('validity')
    expect(apiPoaPeriodEnded({ validity, acceptedAt: ACCEPTED }, '2026-11-30')).toBeNull()
    // The invalid checks still apply with today null.
    expect(caught(() => resolveApiPoaValidity({ months: 40 }, ACCEPTED, { today: null }))).toMatchObject({ code: 'power_of_attorney_validity_invalid' })
  })

  it.each<[string, string, string, 'default' | null]>([
    ['accepted 20 December 2025, today 19 December 2026: the last day', '2025-12-20T10:00:00Z', '2026-12-19', null],
    ['accepted 19 December 2025, today 19 December 2026: ended yesterday', '2025-12-19T10:00:00Z', '2026-12-19', 'default'],
    ['23:30 UTC on 19 December 2025 is the 20th in Stockholm', '2025-12-19T23:30:00Z', '2026-12-19', null],
    ['the same acceptance, today the 20th', '2025-12-19T23:30:00Z', '2026-12-20', 'default'],
    ['summer: 22:30 UTC on 30 June 2025 is 1 July in Stockholm', '2025-06-30T22:30:00Z', '2026-06-30', null],
  ])('default period: %s', (_label, acceptedAt, today, basis) => {
    expect(apiPoaPeriodEnded({ validity: null, acceptedAt }, today)).toBe(basis)
  })

  it('a sent last day wins over the default; without an acceptance time nothing has ended', () => {
    expect(apiPoaPeriodEnded({ validity: null, acceptedAt: '2025-01-01T10:00:00Z', lastValidDay: '2026-12-19' }, '2026-12-19')).toBeNull()
    expect(apiPoaPeriodEnded({ validity: null, acceptedAt: '2026-12-01T10:00:00Z', lastValidDay: '2026-12-18' }, '2026-12-19')).toBe('valid_to')
    expect(apiPoaPeriodEnded({ validity: null, acceptedAt: null }, '2030-01-01')).toBeNull()
    expect(caught(() => assertApiPoaPeriodCurrent({ validity: null, acceptedAt: '2025-01-01T10:00:00Z' }, '2026-12-19')))
      .toMatchObject({ code: 'power_of_attorney_validity_elapsed' })
  })

  it('the sync: today null refuses nothing ended; syncPoaPeriodEndedError names the field', () => {
    const old = { accepted_at: '2025-11-01T10:00:00+01:00' }
    expect(resolveSyncPoaValidity(old, { today: null })).toBeNull()
    expect(syncPoaPeriodEndedError(old, '2026-12-19')).toMatchObject({ status: 422, code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.accepted_at' })
    expect(syncPoaPeriodEndedError({ ...old, valid_to: '2026-12-18' }, '2026-12-19')).toMatchObject({ field: 'power_of_attorney.valid_to' })
    expect(syncPoaPeriodEndedError({ ...old, valid_to: '2026-12-19' }, '2026-12-19')).toBeNull()
    expect(caught(() => resolveSyncPoaValidity(old, { today: '2026-12-19' }))).toMatchObject({ code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED' })
  })
})
