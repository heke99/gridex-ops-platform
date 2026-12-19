// Fullmakt validity through the website application API (owner decision
// 2026-12-19): optional, validated on the server against the acceptance day,
// refused with 422 on the power_of_attorney stage.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { normalizeStructuredPoa } from '@/lib/website/customerApplicationSchemas'
import { WebsiteApplicationError } from '@/lib/website/customerApplicationShared'

type Input = Parameters<typeof normalizeStructuredPoa>[0]
const poa = (extra: Record<string, unknown>) => ({ powerOfAttorney: { accepted: true, acceptedAt: '2027-01-15T10:00:00Z',
  signerName: 'Synthetic Person', ...extra } }) as unknown as Input

describe('website fullmakt validity', () => {
  it('is null without a choice, so the database default of 12 months applies', () => {
    expect(normalizeStructuredPoa(poa({}))?.validity).toBeNull()
  })

  it('resolves a choice against the acceptance day, not the request day', () => {
    expect(normalizeStructuredPoa(poa({ validity: { starts: 'on_signing', ends: 'end_date', end_date: '2027-06-30' } }))?.validity)
      .toMatchObject({ validFrom: '2027-01-15', validTo: '2027-06-30', choice: { schema: 'gridex_poa_validity_choice_v1', ends: 'end_date' } })
    expect(normalizeStructuredPoa(poa({ validity: { starts: 'on_signing', ends: 'months', months: 1 } }))?.validity)
      .toMatchObject({ validFrom: '2027-01-15', validTo: '2027-02-14' })
  })

  it.each([
    ['a start before the acceptance day', { starts: 'fixed_date', start_date: '2027-01-14', ends: 'months', months: 12 }],
    ['an end before the start', { starts: 'on_signing', ends: 'end_date', end_date: '2027-01-10' }],
    ['an unknown key', { ends: 'months', months: 12, extra: 'x' }],
  ])('refuses %s with 422 on the fullmakt stage', (_name, validity) => {
    let caught: unknown
    try { normalizeStructuredPoa(poa({ validity })) } catch (error) { caught = error }
    expect(caught).toBeInstanceOf(WebsiteApplicationError)
    expect(caught).toMatchObject({ status: 422, field: 'powerOfAttorney.validity' })
  })
})
