// Plan 4.4 (L7): one check of personnummer, organisationsnummer and anläggnings-/mätpunkts-ID for every form,
// import and send. All numbers are synthetic.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))

import { importRowUncertainFields, importRowWarnings } from '@/app/admin/customers/actions.part-4'
import { isSwedishOrgNumber } from '@/app/admin/customers/actions.part-1'
import { normalizeIdentityNumber } from '@/lib/customer-service/identityChange'
import { sanitizePortalCompletionBlockedFlash } from '@/lib/customer-portal/completionFlash'
import { changedFacilityIdIssue, facilityIdFromInput, facilityIdInputIssue } from '@/lib/identity/swedish'
import { normalizeSwedishOrganizationNumber } from '@/lib/legal/tenantLegalProfile'
import { isValidFacilityId, isValidMeterPointId, isValidSwedishPersonalNumber } from '@/lib/validation/customerFields'

const VALID = '735999000000000006'
const MISTYPED = '735999000000000007'

describe('anläggnings- and mätpunkts-ID', () => {
  it('is never required', () => {
    for (const empty of [null, undefined, '', '  ']) {
      expect(facilityIdInputIssue(empty)).toBeNull()
      expect(isValidFacilityId(empty)).toBe(true)
      expect(isValidMeterPointId(empty)).toBe(true)
    }
  })

  it('a number must have 18 digits and the right check digit; a reference with letters is kept', () => {
    expect(isValidFacilityId(VALID)).toBe(true)
    expect(isValidFacilityId('GRID-REF-1')).toBe(true)
    for (const wrong of [MISTYPED, VALID.slice(1), `${VALID}0`, '12345678']) {
      expect(isValidFacilityId(wrong)).toBe(false)
      expect(isValidMeterPointId(wrong)).toBe(false)
    }
    expect(facilityIdInputIssue(MISTYPED)).toMatch(/18 siffror.*kontrollsiffra.*lämna fältet tomt/)
  })

  it('spaces in a typed number are removed, and an untouched old value does not stop a form', () => {
    expect(facilityIdFromInput('735999 000000 000006')).toBe(VALID)
    expect(facilityIdFromInput(' ref-abc ')).toBe('ref-abc')
    expect(changedFacilityIdIssue(MISTYPED, MISTYPED)).toBeNull()
    expect(changedFacilityIdIssue(MISTYPED, VALID)).not.toBeNull()
  })

  it('an import row with a mistyped ID goes to review with the reason', () => {
    expect(importRowUncertainFields({ facility_id: MISTYPED, meter_point_id: MISTYPED })).toEqual(['anläggnings-ID', 'mätpunkts-ID'])
    expect(importRowWarnings({ facility_id: MISTYPED })).toContain(facilityIdInputIssue(MISTYPED))
    expect(importRowUncertainFields({ facility_id: VALID })).toEqual([])
    expect(importRowUncertainFields({})).toEqual([])
  })

  it('the customer page shows the reason', () => {
    const reason = facilityIdInputIssue(MISTYPED, 'Mätpunkts-ID')!
    expect(sanitizePortalCompletionBlockedFlash(reason)).toBe(reason)
  })
})

describe('personnummer and organisationsnummer', () => {
  it('letters, a future birth date and an impossible date are refused', () => {
    expect(isValidSwedishPersonalNumber('19121212-1212')).toBe(true)
    expect(isValidSwedishPersonalNumber('121212+1212')).toBe(true)
    expect(isValidSwedishPersonalNumber('19121212-1212x')).toBe(false)
    expect(isValidSwedishPersonalNumber('29121212-1212')).toBe(false)
  })

  it('a corrected number keeps the century the customer means', () => {
    expect(normalizeIdentityNumber('personal_number', '121212+1212')).toBe('19121212-1212')
    expect(normalizeIdentityNumber('personal_number', '19121212-1212')).toBe('19121212-1212')
    expect(() => normalizeIdentityNumber('personal_number', '19121212-1213')).toThrow('Personnumret är inte giltigt')
  })

  it('16-prefix and enskild firma are accepted the same way everywhere', () => {
    for (const [input, stored] of [['16556016-0680', '556016-0680'], ['19121212-1212', '121212-1212']]) {
      expect(normalizeSwedishOrganizationNumber(input)).toBe(stored)
      expect(normalizeIdentityNumber('org_number', input)).toBe(stored)
      expect(isSwedishOrgNumber(input)).toBe(true)
    }
    expect(isSwedishOrgNumber('556016-0681')).toBe(false)
    expect(normalizeSwedishOrganizationNumber('  ')).toBe('')
  })
})
