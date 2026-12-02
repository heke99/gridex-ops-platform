import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { assessWithdrawal } from '@/lib/customer-cases/engine'

// Ångerfristen löper ut vid slutet av den fjortonde svenska kalenderdagen efter
// avtalsdagen (samma regel som signeringsfunktionerna i databasen sparar).
describe('assessWithdrawal: ångerfristens sista dag följer svensk kalender', () => {
  it('godtar ånger som tas emot på eftermiddagen dag 14 efter förmiddagssignering', () => {
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-05-04T08:00:00.000Z', // 10:00 svensk tid 4 maj
      withdrawalRequestedAt: '2026-05-18T13:00:00.000Z', // 15:00 svensk tid 18 maj
      prodatSentAt: null,
      now: new Date('2026-05-18T13:00:00.000Z'),
    })
    expect(result.withdrawalPossible).toBe(true)
    expect(result.withdrawalDeadlineAt).toBe('2026-05-18T21:59:59.999Z')
  })

  it('beviljar inte ånger dagen efter fristens sista dag', () => {
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-05-04T08:00:00.000Z',
      withdrawalRequestedAt: '2026-05-18T22:00:00.000Z', // 00:00 svensk tid 19 maj
      now: new Date('2026-05-18T22:00:00.000Z'),
    })
    expect(result.withdrawalPossible).toBe(false)
  })

  it('räknar sista dagen över övergång till sommartid', () => {
    // 23:30 CET 20 mars -> sista dag 3 april (CEST), inte 4 april.
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-03-20T22:30:00.000Z',
      withdrawalRequestedAt: '2026-04-03T22:15:00.000Z', // 00:15 svensk tid 4 april
      now: new Date('2026-04-03T22:15:00.000Z'),
    })
    expect(result.withdrawalDeadlineAt).toBe('2026-04-03T21:59:59.999Z')
    expect(result.withdrawalPossible).toBe(false)
  })

  it('räknar över vintertidsövergång och månadsslut', () => {
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-10-17T06:00:00.000Z', // 08:00 CEST 17 okt
      withdrawalRequestedAt: '2026-10-31T22:59:00.000Z', // 23:59 CET 31 okt
      now: new Date('2026-10-31T22:59:00.000Z'),
    })
    expect(result.withdrawalDeadlineAt).toBe('2026-10-31T22:59:59.999Z')
    expect(result.withdrawalPossible).toBe(true)
  })

  it('låter inte tidigare skickad ångerinformation korta fristen före avtalsdagen', () => {
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      withdrawalInformationSentAt: '2026-05-01T08:00:00.000Z',
      agreementCreatedAt: '2026-05-04T08:00:00.000Z',
      withdrawalRequestedAt: '2026-05-17T08:00:00.000Z',
      now: new Date('2026-05-17T08:00:00.000Z'),
    })
    expect(result.withdrawalDeadlineAt).toBe('2026-05-18T21:59:59.999Z')
    expect(result.withdrawalPossible).toBe(true)
  })

  it('förlänger fristen när ångerinformationen skickades efter avtalsdagen', () => {
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-05-04T08:00:00.000Z',
      withdrawalInformationSentAt: '2026-05-06T08:00:00.000Z',
      withdrawalRequestedAt: '2026-05-20T20:00:00.000Z',
      now: new Date('2026-05-20T20:00:00.000Z'),
    })
    expect(result.withdrawalDeadlineAt).toBe('2026-05-20T21:59:59.999Z')
    expect(result.withdrawalPossible).toBe(true)
  })
})
