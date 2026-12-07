// ediel-defect: G2-SE2-SAND, D4-ID-FORMAT
// One normalisation of Swedish legal identities, used by the PRODAT end-user
// identity (Z01/Z03/Z03C and the other builders that resolve NAD+UD). SE2 is
// sent as a 12-digit personnummer with century, SE1 as a 10-digit
// organisationsnummer, and an invalid stored value stops the build (P 26.A r4
// §2.6, Bil. 4 s. 126: a wrong 227 gives 42/227). All numbers are synthetic.
import { describe, expect, it } from 'vitest'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'

const TODAY = new Date('2026-12-07T12:00:00Z')

describe('normalizeSwedishIdentityNumber', () => {
  it.each([
    ['8112189876'], ['811218-9876'], ['198112189876'], ['19811218-9876'], [' 811218 9876 '],
  ])('collapses the personnummer form %s to 12 digits with century', (value) => {
    expect(normalizeSwedishIdentityNumber(value, 'person', TODAY)).toEqual({ kind: 'personal_number', value: '198112189876' })
  })

  it('chooses the century that keeps the birth date in the past, and + means 100 years older', () => {
    expect(normalizeSwedishIdentityNumber('0101012383', 'person', TODAY)?.value).toBe('200101012383')
    expect(normalizeSwedishIdentityNumber('811218+9876', 'person', TODAY)?.value).toBe('188112189876')
  })

  it('normalises a samordningsnummer (day + 60) and marks its kind', () => {
    expect(normalizeSwedishIdentityNumber('701063-2391', 'person', TODAY)).toEqual({ kind: 'coordination_number', value: '197010632391' })
    expect(normalizeSwedishIdentityNumber('197010632391', 'person', TODAY)).toEqual({ kind: 'coordination_number', value: '197010632391' })
  })

  it.each([
    ['811218-9875', 'wrong Luhn check digit'],
    ['811318-9876', 'month 13'],
    ['19811218-987', 'too short'],
    ['abcdefghij', 'not digits'],
    ['', 'empty'],
  ])('rejects %s (%s)', (value) => {
    expect(normalizeSwedishIdentityNumber(value, 'person', TODAY)).toBeNull()
  })

  it('normalises an organisationsnummer to 10 digits, with or without separator and 16 prefix', () => {
    for (const value of ['5560360793', '556036-0793', '165560360793', '16556036-0793']) {
      expect(normalizeSwedishIdentityNumber(value, 'organization', TODAY)).toEqual({ kind: 'organization_number', value: '5560360793' })
    }
    expect(normalizeSwedishIdentityNumber('556036-0794', 'organization', TODAY)).toBeNull()
  })

  it('returns a sole trader organisation number as the owner personnummer', () => {
    expect(normalizeSwedishIdentityNumber('811218-9876', 'organization', TODAY)).toEqual({ kind: 'personal_number', value: '198112189876' })
  })

  it('does not accept an organisationsnummer as a personnummer', () => {
    expect(normalizeSwedishIdentityNumber('556036-0793', 'person', TODAY)).toBeNull()
  })
})

describe('PRODAT end-user identity sends normalised SE1/SE2 and stops on invalid values', () => {
  it.each([['8112189876'], ['811218-9876'], ['19811218-9876'], ['198112189876']])(
    'sends SE2 as 12 digits for stored personal_number %s', (stored) => {
      const identity = resolveSwedishProdatCustomerIdentity({ personal_number: stored, full_name: 'Syntetisk Kund' })
      expect(identity).toEqual({ id: '198112189876', qualifier: 'SE2', name: 'Syntetisk Kund' })
      expect(prodatCustomerNadSegment({ customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, customerName: identity.name, country: 'SE' }))
        .toContain('NAD+UD+198112189876:SE2:260')
    })

  it('sends a samordningsnummer as 12 digits under SE2', () => {
    expect(resolveSwedishProdatCustomerIdentity({ personal_number: '701063-2391', full_name: 'Syntetisk Kund' }).id).toBe('197010632391')
  })

  it.each([['556036-0793'], ['165560360793'], ['5560360793']])('sends SE1 as 10 digits for stored org_number %s', (stored) => {
    const identity = resolveSwedishProdatCustomerIdentity({ org_number: stored, company_name: 'Syntetiskt AB' })
    expect(identity).toEqual({ id: '5560360793', qualifier: 'SE1', name: 'Syntetiskt AB' })
    expect(prodatCustomerNadSegment({ customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, customerName: identity.name, country: 'SE' }))
      .toContain('NAD+UD+5560360793:SE1:260')
  })

  it('sends a sole trader organisation number as 10 digits under SE1', () => {
    expect(resolveSwedishProdatCustomerIdentity({ org_number: '19811218-9876', company_name: 'Syntetisk Firma' }))
      .toEqual({ id: '8112189876', qualifier: 'SE1', name: 'Syntetisk Firma' })
  })

  it.each([
    [{ personal_number: '811218-9875' }],
    [{ personal_number: '19900101-1234' }],
    [{ org_number: '556036-0794' }],
    // The organisation number decides the qualifier; an invalid one never falls back to SE2.
    [{ org_number: '556036-0794', personal_number: '811218-9876' }],
  ])('stops the build for an invalid stored identity %j', (customer) => {
    expect(() => resolveSwedishProdatCustomerIdentity({ ...customer, full_name: 'Syntetisk Kund' })).toThrow('prodat_customer_identity_invalid')
  })

  it('still omits the legal identity when none is stored', () => {
    expect(resolveSwedishProdatCustomerIdentity({ customer_number: 'K-1', full_name: 'Kund' })).toEqual({ id: null, qualifier: null, name: 'Kund' })
  })
})
