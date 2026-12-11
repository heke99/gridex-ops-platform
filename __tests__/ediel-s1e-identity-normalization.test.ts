// ediel-defect: G2-SE2-SAND, D4-ID-FORMAT
// One normalisation of Swedish legal identities, used by the PRODAT end-user
// identity (Z01/Z03/Z03C and the other builders that resolve NAD+UD), in both
// the customer record and the source-qualified masterdata branch. SE2 is sent
// as a 12-digit personnummer with century, SE1 as a 10-digit
// organisationsnummer (also for a sole trader), and a stored value with an
// invalid format or date stops the build (P 26.A r4 §2.6, Bil. 4 s. 126: a
// wrong 227 gives 42/227). The normalisation is format only: a wrong check
// digit is reported as checksumValid false and is still sent, until the
// identity backfill corrects stored data. The SQL twin is proven equal in
// ediel-s1e-identity-sql-twin-sql.test.ts. All numbers are synthetic.
import { describe, expect, it } from 'vitest'
import { canonicalSwedishOrganizationNumber, canonicalSwedishPersonalNumber, normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { customerIdentityChecksumValid, resolveSwedishProdatCustomerIdentity, resolveSwedishProdatEndUserExport } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import type { SourceQualifiedCustomerMasterdataProjection } from '@/lib/ediel/production/customerMasterdataSource'

const TODAY = new Date('2026-12-07T12:00:00Z')

describe('normalizeSwedishIdentityNumber', () => {
  it.each([
    ['8112189876'], ['811218-9876'], ['198112189876'], ['19811218-9876'], [' 811218 9876 '],
  ])('collapses the personnummer form %s to 12 digits with century', (value) => {
    expect(normalizeSwedishIdentityNumber(value, 'person', TODAY)).toEqual({ kind: 'personal_number', value: '198112189876', checksumValid: true })
  })

  it('reads 10 digits without + as a person under 100 (Skatteverket notation)', () => {
    expect(normalizeSwedishIdentityNumber('0101012383', 'person', TODAY)?.value).toBe('200101012383')
    // 2026-12-01 has passed: born this year.
    expect(normalizeSwedishIdentityNumber('261201-1235', 'person', TODAY)?.value).toBe('202612011235')
    // 2026-12-31 has not: the person is 99.
    expect(normalizeSwedishIdentityNumber('261231-1239', 'person', TODAY)?.value).toBe('192612311239')
  })

  it('reads + as a person who has turned 100: the latest century with birth year at most this year minus 100', () => {
    expect(normalizeSwedishIdentityNumber('261231+1239', 'person', TODAY)?.value).toBe('192612311239')
    expect(normalizeSwedishIdentityNumber('261201+1235', 'person', TODAY)?.value).toBe('192612011235')
    expect(normalizeSwedishIdentityNumber('811218+9876', 'person', TODAY)?.value).toBe('188112189876')
    // 1900 is not a leap year, so 29 February 00 with + is not a date.
    expect(normalizeSwedishIdentityNumber('000229+1235', 'person', TODAY)).toBeNull()
    expect(normalizeSwedishIdentityNumber('000229-1235', 'person', TODAY)?.value).toBe('200002291235')
  })

  it('rejects 12 digits with a birth date after today or an unreasonable century', () => {
    expect(normalizeSwedishIdentityNumber('208112189876', 'person', TODAY)).toBeNull()
    expect(normalizeSwedishIdentityNumber('168112189876', 'person', TODAY)).toBeNull()
    expect(normalizeSwedishIdentityNumber('202612081238', 'person', TODAY)).toBeNull()
    expect(normalizeSwedishIdentityNumber('202612071239', 'person', TODAY)?.value).toBe('202612071239')
    expect(normalizeSwedishIdentityNumber('188112189876', 'person', TODAY)?.value).toBe('188112189876')
  })

  it('uses the Europe/Stockholm calendar date', () => {
    // 23:30 UTC on 7 December is already 8 December in Stockholm.
    expect(normalizeSwedishIdentityNumber('261208-1238', 'person', new Date('2026-12-07T23:30:00Z'))?.value).toBe('202612081238')
    expect(normalizeSwedishIdentityNumber('261208-1238', 'person', new Date('2026-12-07T22:30:00Z'))?.value).toBe('192612081238')
  })

  it('normalises a samordningsnummer (day + 60) and marks its kind', () => {
    expect(normalizeSwedishIdentityNumber('701063-2391', 'person', TODAY)).toEqual({ kind: 'coordination_number', value: '197010632391', checksumValid: true })
    expect(normalizeSwedishIdentityNumber('197010632391', 'person', TODAY)).toEqual({ kind: 'coordination_number', value: '197010632391', checksumValid: true })
  })

  it('normalises a valid format with a wrong check digit and reports it separately', () => {
    expect(normalizeSwedishIdentityNumber('811218-9875', 'person', TODAY)).toEqual({ kind: 'personal_number', value: '198112189875', checksumValid: false })
    expect(normalizeSwedishIdentityNumber('19900101-1234', 'person', TODAY)).toEqual({ kind: 'personal_number', value: '199001011234', checksumValid: false })
    expect(normalizeSwedishIdentityNumber('701063-2392', 'person', TODAY)).toEqual({ kind: 'coordination_number', value: '197010632392', checksumValid: false })
    expect(normalizeSwedishIdentityNumber('556036-0794', 'organization', TODAY)).toEqual({ kind: 'organization_number', value: '5560360794', checksumValid: false })
    expect(normalizeSwedishIdentityNumber('19900101-1234', 'organization', TODAY)).toEqual({ kind: 'personal_number', value: '9001011234', checksumValid: false })
  })

  it('leaves input validation unchanged: new input still needs a valid check digit', () => {
    expect(canonicalSwedishPersonalNumber('811218-9875', TODAY)).toBeNull()
    expect(canonicalSwedishPersonalNumber('811218-9876', TODAY)).toBe('198112189876')
    expect(canonicalSwedishOrganizationNumber('556036-0794', TODAY)).toBeNull()
    expect(canonicalSwedishOrganizationNumber('556036-0793', TODAY)).toBe('5560360793')
  })

  it.each([
    ['81121a8-9876', 'a letter'],
    ['8112189876xyz', 'trailing letters'],
    ['+8112189876', 'a leading +'],
    ['811218/9876', 'another separator'],
    ['811318-9876', 'month 13'],
    ['810230-9876', '30 February'],
    ['701093-2391', 'samordningsnummer day 33'],
    ['19811218-987', 'too short'],
    ['abcdefghij', 'not digits'],
    ['', 'empty'],
  ])('rejects %s (%s)', (value) => {
    expect(normalizeSwedishIdentityNumber(value, 'person', TODAY)).toBeNull()
  })

  it('normalises an organisationsnummer to 10 digits, with or without separator and 16 prefix', () => {
    for (const value of ['5560360793', '556036-0793', '165560360793', '16556036-0793']) {
      expect(normalizeSwedishIdentityNumber(value, 'organization', TODAY)).toEqual({ kind: 'organization_number', value: '5560360793', checksumValid: true })
    }
    expect(normalizeSwedishIdentityNumber('556036-07930', 'organization', TODAY)).toBeNull()
  })

  it('gives a sole trader one canonical form: 10 digits, even when stored with 12', () => {
    for (const value of ['811218-9876', '8112189876', '198112189876', '19811218-9876']) {
      expect(normalizeSwedishIdentityNumber(value, 'organization', TODAY)).toEqual({ kind: 'personal_number', value: '8112189876', checksumValid: true })
    }
  })

  it('accepts only digits, -, + and spaces (space, NBSP, tab) in both kinds', () => {
    for (const value of ['811218\u00A09876', '811218\t9876', '811218 9876']) {
      expect(normalizeSwedishIdentityNumber(value, 'person', TODAY)?.value).toBe('198112189876')
    }
    for (const value of ['556036-0793x', '+5560360793', '556036.0793']) {
      expect(normalizeSwedishIdentityNumber(value, 'organization', TODAY)).toBeNull()
    }
  })

  it('does not accept an organisationsnummer as a personnummer', () => {
    expect(normalizeSwedishIdentityNumber('556036-0793', 'person', TODAY)).toBeNull()
  })
})

describe('PRODAT end-user identity sends normalised SE1/SE2 and stops on an invalid format', () => {
  it.each([['8112189876'], ['811218-9876'], ['19811218-9876'], ['198112189876']])(
    'sends SE2 as 12 digits for stored personal_number %s', (stored) => {
      const identity = resolveSwedishProdatCustomerIdentity({ personal_number: stored, full_name: 'Syntetisk Kund' })
      expect(identity).toEqual({ id: '198112189876', qualifier: 'SE2', agency: '260', name: 'Syntetisk Kund' })
      expect(prodatCustomerNadSegment({ customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, customerName: identity.name, country: 'SE' }))
        .toContain('NAD+UD+198112189876:SE2:260')
    })

  it('sends a samordningsnummer as 12 digits under SE2', () => {
    expect(resolveSwedishProdatCustomerIdentity({ personal_number: '701063-2391', full_name: 'Syntetisk Kund' }).id).toBe('197010632391')
  })

  it.each([['556036-0793'], ['165560360793'], ['5560360793']])('sends SE1 as 10 digits for stored org_number %s', (stored) => {
    const identity = resolveSwedishProdatCustomerIdentity({ org_number: stored, company_name: 'Syntetiskt AB' })
    expect(identity).toEqual({ id: '5560360793', qualifier: 'SE1', agency: '260', name: 'Syntetiskt AB' })
    expect(prodatCustomerNadSegment({ customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, customerName: identity.name, country: 'SE' }))
      .toContain('NAD+UD+5560360793:SE1:260')
  })

  it.each([['19811218-9876'], ['8112189876']])('sends a sole trader organisation number %s as 10 digits under SE1', (stored) => {
    expect(resolveSwedishProdatCustomerIdentity({ org_number: stored, company_name: 'Syntetisk Firma' }))
      .toEqual({ id: '8112189876', qualifier: 'SE1', agency: '260', name: 'Syntetisk Firma' })
  })

  // The locked native fixtures store 199001011234 (wrong check digit) and
  // 199002011238; both render again. A wrong check digit is sent as stored
  // until the identity backfill and only warns in readiness.
  it.each([
    ['199001011234', '199001011234', false],
    ['199002011238', '199002011238', true],
    ['19900101-1234', '199001011234', false],
    ['811218-9875', '198112189875', false],
  ] as const)('sends the valid format %s as %s (checksum valid: %s)', (stored, expected, checksumValid) => {
    const identity = resolveSwedishProdatCustomerIdentity({ personal_number: stored, full_name: 'Syntetisk Kund' })
    expect(identity).toEqual({ id: expected, qualifier: 'SE2', agency: '260', name: 'Syntetisk Kund' })
    expect(prodatCustomerNadSegment({ customerId: identity.id, customerIdCodeListQualifier: identity.qualifier, customerName: identity.name, country: 'SE' }))
      .toContain(`NAD+UD+${expected}:SE2:260`)
    expect(customerIdentityChecksumValid({ personal_number: stored }, TODAY)).toBe(checksumValid)
  })

  it('reports the check digit of the identity that is sent', () => {
    expect(customerIdentityChecksumValid({ personal_number: '811218-9876' }, TODAY)).toBe(true)
    expect(customerIdentityChecksumValid({ org_number: '556036-0794' }, TODAY)).toBe(false)
    // The organisation number decides what is sent, so it decides the check digit.
    expect(customerIdentityChecksumValid({ org_number: '556036-0793', personal_number: '811218-9875' }, TODAY)).toBe(true)
    expect(customerIdentityChecksumValid({ personal_number: '811318-9876' }, TODAY)).toBeNull()
    expect(customerIdentityChecksumValid({ customer_number: 'K-1' }, TODAY)).toBeNull()
    expect(customerIdentityChecksumValid(null, TODAY)).toBeNull()
  })

  it.each([
    [{ personal_number: '811318-9876' }],
    [{ personal_number: '19900101-123' }],
    [{ personal_number: '208112189876' }],
    [{ personal_number: 'SYNTHETIC-CUSTOMER' }],
    [{ org_number: '556036-07930' }],
    // The organisation number decides the qualifier; an invalid one never falls back to SE2.
    [{ org_number: '556036-07930', personal_number: '811218-9876' }],
  ])('stops the build for an invalid stored identity format %j', (customer) => {
    expect(() => resolveSwedishProdatCustomerIdentity({ ...customer, full_name: 'Syntetisk Kund' })).toThrow('prodat_customer_identity_invalid')
  })

  it('still omits the legal identity when none is stored', () => {
    expect(resolveSwedishProdatCustomerIdentity({ customer_number: 'K-1', full_name: 'Kund' })).toEqual({ id: null, qualifier: null, agency: '260', name: 'Kund' })
  })

  describe('source-qualified masterdata branch (Z01/Z03 with customer masterdata)', () => {
    const projection = (id: string, qualifier: 'SE1' | 'SE2') => ({
      customerIdentity: { id, qualifier, agency: '260' },
      endUserMasterdata: { nameParts: ['Syntetisk Kund'], streetParts: ['Gatan 1'], postalCode: '12345', city: 'Orten', country: 'SE' },
      sourceContextId: '00000000-0000-4000-8000-000000000111',
    }) as unknown as SourceQualifiedCustomerMasterdataProjection

    it('sends the masterdata identity normalised: 811218-9876 becomes NAD+UD+198112189876:SE2:260', () => {
      const endUser = resolveSwedishProdatEndUserExport({ customer: null, customerMasterdata: projection('811218-9876', 'SE2') })
      expect(endUser.identity).toMatchObject({ id: '198112189876', qualifier: 'SE2' })
      expect(prodatCustomerNadSegment({ customerId: endUser.identity.id, customerIdCodeListQualifier: endUser.identity.qualifier,
        customerName: endUser.identity.name, country: 'SE' })).toContain('NAD+UD+198112189876:SE2:260')
      expect(resolveSwedishProdatEndUserExport({ customer: null, customerMasterdata: projection('16556036-0793', 'SE1') }).identity.id).toBe('5560360793')
    })

    it('stops the build for an invalid masterdata identity format but sends a wrong check digit', () => {
      expect(() => resolveSwedishProdatEndUserExport({ customer: null, customerMasterdata: projection('811318-9876', 'SE2') }))
        .toThrow('prodat_customer_identity_invalid')
      expect(resolveSwedishProdatEndUserExport({ customer: null, customerMasterdata: projection('199001011234', 'SE2') }).identity.id).toBe('199001011234')
    })
  })
})
