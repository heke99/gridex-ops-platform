import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { assessWithdrawal } from '@/lib/customer-cases/engine'
import { cancellationValidationFailedReason } from '@/lib/customer-cases/customerCancellationNotice'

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
    // 23:30 CET 20 mars -> dag 14 är långfredagen 3 april (CEST); påskhelgen
    // flyttar fristen till tisdag 7 april (lag 1930:173).
    const result = assessWithdrawal({
      caseType: 'withdrawal',
      agreementChannel: 'web',
      agreementCreatedAt: '2026-03-20T22:30:00.000Z',
      withdrawalRequestedAt: '2026-04-07T22:15:00.000Z', // 00:15 svensk tid 8 april
      now: new Date('2026-04-07T22:15:00.000Z'),
    })
    expect(result.withdrawalDeadlineAt).toBe('2026-04-07T21:59:59.999Z')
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
    // Dag 14 är lördag 31 oktober (allhelgonadagen) -> måndag 2 november.
    expect(result.withdrawalDeadlineAt).toBe('2026-11-02T22:59:59.999Z')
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

describe('assessWithdrawal: sista dagen flyttas till nästa vardag (lag 1930:173)', () => {
  it.each([
    { created: '2026-10-24T10:00:00.000Z', deadline: '2026-11-09T22:59:59.999Z', label: 'lördag -> måndag' },
    { created: '2026-06-05T08:00:00.000Z', deadline: '2026-06-22T21:59:59.999Z', label: 'midsommarafton -> måndag' },
    { created: '2026-12-10T10:00:00.000Z', deadline: '2026-12-28T22:59:59.999Z', label: 'julafton -> måndag' },
    { created: '2027-03-12T10:00:00.000Z', deadline: '2027-03-30T21:59:59.999Z', label: 'påsk 2027 -> tisdag' },
  ])('$label', ({ created, deadline }) => {
    const late = assessWithdrawal({
      caseType: 'withdrawal', agreementChannel: 'web', agreementCreatedAt: created,
      withdrawalRequestedAt: deadline, now: new Date(deadline),
    })
    expect(late.withdrawalDeadlineAt).toBe(deadline)
    expect(late.withdrawalPossible).toBe(true)
    const after = new Date(new Date(deadline).getTime() + 1).toISOString()
    expect(assessWithdrawal({
      caseType: 'withdrawal', agreementChannel: 'web', agreementCreatedAt: created,
      withdrawalRequestedAt: after, now: new Date(after),
    }).withdrawalPossible).toBe(false)
  })
})

describe('cancellationValidationFailedReason: visar den helgflyttade sista dagen', () => {
  it.each([
    // Databasens verifierade webbfrist är slutet av rå dag 14 (lördag); ärendet sparar den oflyttad.
    { stored: '2026-11-07T22:59:59.999999Z', shown: '2026-11-09' },
    // Motorns värde är redan flyttat och oförändrat.
    { stored: '2026-11-16T22:59:59.999Z', shown: '2026-11-16' },
  ])('$stored -> $shown', ({ stored, shown }) => {
    expect(cancellationValidationFailedReason({ withdrawal_possible: false, switch_can_be_stopped: true, withdrawal_deadline_at: stored }))
      .toBe(`Ångerfristen på 14 dagar gick ut ${shown}, och ångerrätten kan därför inte längre användas.`)
  })
})
