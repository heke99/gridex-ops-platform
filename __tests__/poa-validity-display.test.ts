// Fullmakt validity shown the same way everywhere (owner decision 2026-12-19):
// one status helper, one period sentence for the PDF/mail/signing page, the
// API validity reader and the stale confirmation template check. Pure code,
// two companies where company data is involved.
import { describe, expect, it } from 'vitest'
import { poaValidityStatus } from '@/lib/customers/poaValidityStatus'
import { poaValidityPeriodText, normalizePoaValidityChoice } from '@/lib/customers/poaValidity'
import { PoaApiValidityError, readApiPoaValidityInput, resolveApiPoaValidity } from '@/lib/customers/poaApiValidity'
import {
  companiesWithStalePoaConfirmationTemplate,
  poaConfirmationTemplateIsStale,
} from '@/lib/customers/poaConfirmationTemplate'
import { buildFullmaktPdfLines } from '@/lib/email/fullmaktPdf'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2027-03-10T10:00:00Z')
const accepted = { status: 'accepted', accepted_at: '2027-01-15T10:00:00Z' }

describe('poaValidityStatus', () => {
  it('names valid, upcoming, expired and revoked with the period', () => {
    expect(poaValidityStatus({ ...accepted, valid_from: '2027-01-15', valid_to: '2028-01-14' }, NOW))
      .toMatchObject({ state: 'valid', label: 'Giltig', validFrom: '2027-01-15', validUntil: '2028-01-14', periodLabel: '2027-01-15 – 2028-01-14' })
    expect(poaValidityStatus({ ...accepted, valid_from: '2027-04-01', valid_to: '2028-03-31' }, NOW))
      .toMatchObject({ state: 'upcoming', label: 'Kommande' })
    expect(poaValidityStatus({ ...accepted, valid_from: '2027-01-15', valid_to: '2027-03-09' }, NOW))
      .toMatchObject({ state: 'expired', label: 'Utgången', validUntil: '2027-03-09' })
    expect(poaValidityStatus({ status: 'revoked', accepted_at: '2027-01-15T10:00:00Z', valid_from: '2027-01-15' }, NOW))
      .toMatchObject({ state: 'revoked', label: 'Återkallad', periodLabel: 'från 2027-01-15' })
    expect(poaValidityStatus(null, NOW)).toMatchObject({ state: 'missing', periodLabel: '—' })
  })

  it('takes the earliest of valid_to and valid_until, else the day before expires_at', () => {
    expect(poaValidityStatus({ ...accepted, valid_to: '2028-01-14', valid_until: '2027-12-31' }, NOW).validUntil).toBe('2027-12-31')
    // 2028-01-14 23:00 UTC is 2028-01-15 00:00 in Stockholm: last day is the 14th.
    expect(poaValidityStatus({ ...accepted, expires_at: '2028-01-14T23:00:00Z' }, NOW).validUntil).toBe('2028-01-14')
  })
})

describe('poaValidityPeriodText', () => {
  it('describes a counted period with its dates', () => {
    const choice = normalizePoaValidityChoice({ starts: 'on_signing', ends: 'months', months: 6 }, '2027-01-15')
    expect(poaValidityPeriodText({ validFrom: '2027-01-15', validTo: '2027-07-14', choice }))
      .toBe('Fullmakten gäller i 6 månader från godkännandet, till och med dagen före samma datum (från och med 2027-01-15 till och med 2027-07-14).')
  })

  it('describes a fixed period and the default rule', () => {
    const fixed = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-02-01', ends: 'end_date', end_date: '2027-12-31' }, '2027-01-15')
    expect(poaValidityPeriodText({ validFrom: '2027-02-01', validTo: '2027-12-31', choice: fixed }))
      .toBe('Fullmakten gäller från och med 2027-02-01 till och med 2027-12-31.')
    expect(poaValidityPeriodText({ validFrom: '2027-01-15', validTo: '2028-01-14', byDefaultRule: true })).toContain('i 12 månader')
    expect(poaValidityPeriodText({ validFrom: '2027-01-15', validTo: '2028-01-14' })).toBe('Fullmakten gäller från och med 2027-01-15 till och med 2028-01-14.')
    expect(poaValidityPeriodText({ validFrom: null, validTo: null })).toBe('')
    expect(poaValidityPeriodText({ validFrom: '2027-01-15', validTo: null })).toContain('Ingen sista giltighetsdag')
  })
})

describe('API validity', () => {
  it('returns null without a choice and resolves a choice against the acceptance day', () => {
    expect(resolveApiPoaValidity(undefined, '2027-01-15T10:00:00Z')).toBeNull()
    expect(resolveApiPoaValidity(null, '2027-01-15T10:00:00Z')).toBeNull()
    expect(resolveApiPoaValidity({ starts: 'on_signing', ends: 'months', months: 3 }, '2027-01-15T10:00:00Z'))
      .toMatchObject({ validFrom: '2027-01-15', validTo: '2027-04-14', choice: { months: 3 } })
    expect(resolveApiPoaValidity({ starts: 'fixed_date', startDate: '2027-02-01', ends: 'end_date', endDate: '2027-06-30' }, '2027-01-15T10:00:00Z'))
      .toMatchObject({ validFrom: '2027-02-01', validTo: '2027-06-30' })
  })

  it('refuses unknown keys, wrong types and a start before the acceptance day', () => {
    const code = (fn: () => unknown) => { try { fn(); return null } catch (error) { return error instanceof PoaApiValidityError ? error.code : 'other' } }
    expect(code(() => readApiPoaValidityInput('12 months'))).toBe('power_of_attorney_validity_invalid')
    expect(code(() => readApiPoaValidityInput({ ends: 'months', months: 12, extra: 1 }))).toBe('power_of_attorney_validity_invalid')
    expect(code(() => readApiPoaValidityInput({ starts: 1 }))).toBe('power_of_attorney_validity_invalid')
    expect(code(() => resolveApiPoaValidity({ starts: 'fixed_date', start_date: '2027-01-14', ends: 'months', months: 12 }, '2027-01-15T10:00:00Z')))
      .toBe('power_of_attorney_validity_invalid')
    expect(code(() => resolveApiPoaValidity({ starts: 'on_signing', ends: 'months', months: 99 }, '2027-01-15T10:00:00Z')))
      .toBe('power_of_attorney_validity_invalid')
  })
})

describe('confirmation template still saying 12 months', () => {
  it('lists only companies with an active saved template that promises 12 months', () => {
    expect(poaConfirmationTemplateIsStale({ body_text: 'Fullmakten gäller i 12 månader.' })).toBe(true)
    expect(poaConfirmationTemplateIsStale({ body_html: '<p>gäller i 12&nbsp;månader</p>' })).toBe(true)
    expect(poaConfirmationTemplateIsStale({ body_text: '{{poa_validity_text}}' })).toBe(false)
    expect(poaConfirmationTemplateIsStale({ body_text: 'gäller i 12 månader', is_active: false })).toBe(false)
    expect(companiesWithStalePoaConfirmationTemplate([
      { company_id: B, body_text: 'gäller i 12 månader' },
      { company_id: A, subject: 'Fullmakt 12 månader' },
      { company_id: A, body_text: 'gäller i 12 månader' },
      { company_id: 'c', body_text: '{{poa_validity_text}}' },
    ])).toEqual([A, B])
  })
})

describe('PDF layout 2', () => {
  it('prints the period sentence and the representative, layout 1 keeps the old text', () => {
    const input = {
      validFrom: '2027-01-15', validTo: '2028-01-14', validToRule: 'default_12_months' as const,
      validityText: 'Fullmakten gäller i 12 månader från godkännandet, till och med dagen före samma datum (från och med 2027-01-15 till och med 2028-01-14).',
      signerName: 'Robin Firmatecknare', signerRoleLabel: 'Firmatecknare', signerSignsFor: 'Kund AB', signerSignsForOrganizationNumber: '556677-8899',
    }
    const text = buildFullmaktPdfLines(input).join(' ')
    expect(text).toContain('Sista giltighetsdag: 2028-01-14')
    expect(text).not.toContain('ingen sista dag angavs')
    expect(text.replace(/\s+/g, ' ')).toContain('till och med dagen före samma datum')
    expect(text).toContain('Undertecknat som: Firmatecknare för Kund AB')
    const old = buildFullmaktPdfLines({ ...input, layout: 1 }).join(' ')
    expect(old).toContain('(12 månader från godkännandet, ingen sista dag angavs)')
    expect(old).not.toContain('Undertecknat som')
  })
})
