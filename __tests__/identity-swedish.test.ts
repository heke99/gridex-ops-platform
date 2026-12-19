// Review 2026-12-16 round 2, section 6 (step 13 of the serial plan): one module
// for Swedish identifiers. GSRN (anläggnings-ID) is checked with the GS1 mod-10
// check digit and the Swedish prefix 735999. Synthetic numbers only.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import {
  canonicalSwedishPersonalNumber,
  isValidGsrn,
  isValidSwedishFacilityId,
  normalizeGsrn,
} from '@/lib/identity/swedish'
import { canonicalSwedishPersonalNumber as fromCustomerFields } from '@/lib/validation/customerFields'
import { extractContractOrAuthorizationFields } from '@/lib/customers/documentAiExtraction'

// Reference GS1 mod-10 over the first 17 digits, computed independently.
function withCheckDigit(first17: string): string {
  const sum = [...first17].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return `${first17}${(10 - (sum % 10)) % 10}`
}

describe('GSRN and Swedish facility IDs', () => {
  it('accepts a facility ID with the right check digit and refuses every other last digit', () => {
    for (const body of ['73599900000000000', '73599912345678901', '73599998765432109']) {
      const valid = withCheckDigit(body)
      expect(isValidGsrn(valid)).toBe(true)
      expect(isValidSwedishFacilityId(valid)).toBe(true)
      for (let digit = 0; digit < 10; digit += 1) {
        const candidate = `${body}${digit}`
        if (candidate !== valid) expect(isValidSwedishFacilityId(candidate)).toBe(false)
      }
    }
  })

  it('accepts spaces and hyphens but not other lengths or letters', () => {
    const valid = withCheckDigit('73599900000000000')
    expect(normalizeGsrn(`${valid.slice(0, 6)} ${valid.slice(6, 12)}-${valid.slice(12)}`)).toBe(valid)
    expect(isValidSwedishFacilityId(`${valid.slice(0, 6)} ${valid.slice(6)}`)).toBe(true)
    for (const bad of [valid.slice(1), `${valid}0`, `A${valid.slice(1)}`, '', null, undefined]) {
      expect(isValidGsrn(bad)).toBe(false)
      expect(isValidSwedishFacilityId(bad)).toBe(false)
    }
  })

  it('accepts facility IDs from the Ediel test data and refuses them with one digit changed', () => {
    for (const id of ['735999888000000017', '735999888000000208']) {
      expect(isValidSwedishFacilityId(id)).toBe(true)
      expect(isValidSwedishFacilityId(`${id.slice(0, 17)}${(Number(id[17]) + 5) % 10}`)).toBe(false)
    }
  })

  it('a valid GSRN outside the Swedish facility prefix is not a Swedish facility ID', () => {
    const foreign = withCheckDigit('40000000000000000')
    expect(isValidGsrn(foreign)).toBe(true)
    expect(isValidSwedishFacilityId(foreign)).toBe(false)
  })

  it('person numbers come from the same implementation as before', () => {
    expect(canonicalSwedishPersonalNumber).toBe(fromCustomerFields)
  })
})

describe('document extraction flags a misread facility ID', () => {
  it('a facility ID with a wrong check digit gets low confidence and a warning', () => {
    const valid = withCheckDigit('73599900000000000')
    const wrong = `${valid.slice(0, 17)}${(Number(valid[17]) + 1) % 10}`
    const misread = extractContractOrAuthorizationFields(`Fullmakt. Anläggnings-ID: ${wrong}.`)
    expect(misread.fieldConfidence.facilityId).toBe(0.2)
    expect(misread.parserWarnings).toEqual([expect.objectContaining({ field: 'facilityId', code: 'facility_id_invalid' })])

    const read = extractContractOrAuthorizationFields(`Fullmakt. Anläggnings-ID: ${valid}.`)
    expect(read.fieldConfidence.facilityId).toBe(0.74)
    expect(read.parserWarnings).toEqual([])
  })
})
