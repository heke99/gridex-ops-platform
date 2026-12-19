// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
import { describe, expect, it } from 'vitest'
import {
  isSoleTraderOrganizationNumber,
  maskPersonalIdentity,
  normalizePoaSigningLinkRepresentative,
  poaSigningLinkErrorMessage,
  poaSigningLinkSignerKind,
} from '@/lib/customers/poaSigningLinkModel'

const today = new Date('2026-12-19T12:00:00Z')

describe('representative input', () => {
  it('normalises name, role, e-mail and an optional personnummer', () => {
    expect(normalizePoaSigningLinkRepresentative({ name: '  Rita R ', role: 'prokurist', email: ' RITA@B.example.invalid ',
      personalNumber: '850505-1238' }, today)).toEqual({ name: 'Rita R', role: 'prokurist', email: 'rita@b.example.invalid',
      personal_number: '198505051238' })
    expect(normalizePoaSigningLinkRepresentative({ name: 'Rita R', role: 'firmatecknare', email: 'r@b.example.invalid' }, today))
      .toMatchObject({ personal_number: null })
  })

  it('refuses a missing name, an unknown role, a bad e-mail and an invalid personnummer', () => {
    const base = { name: 'Rita R', role: 'firmatecknare', email: 'r@b.example.invalid' }
    expect(() => normalizePoaSigningLinkRepresentative({ ...base, name: ' ' }, today)).toThrow(/namn/)
    expect(() => normalizePoaSigningLinkRepresentative({ ...base, role: 'admin' }, today)).toThrow(/roll/)
    expect(() => normalizePoaSigningLinkRepresentative({ ...base, email: 'nope' }, today)).toThrow(/e-post/)
    expect(() => normalizePoaSigningLinkRepresentative({ ...base, personalNumber: '850505-1234' }, today)).toThrow(/Personnumret/)
  })
})

describe('signer and identity rules', () => {
  it('a consumer and a sole trader sign themselves; another business signs through a representative', () => {
    expect(poaSigningLinkSignerKind({ customer_type: 'private' })).toBe('customer')
    expect(poaSigningLinkSignerKind({ customer_type: 'business', org_number: '19900202-1234' })).toBe('customer')
    expect(poaSigningLinkSignerKind({ customer_type: 'business', org_number: '556677-8899' })).toBe('authorized_representative')
    expect(poaSigningLinkSignerKind({ customer_type: 'association', org_number: '802400-1234' })).toBe('authorized_representative')
    expect(isSoleTraderOrganizationNumber('16556677-8899')).toBe(false)
    expect(isSoleTraderOrganizationNumber(null)).toBe(false)
  })

  it('masks a personnummer and leaves an organisation number readable', () => {
    expect(maskPersonalIdentity('199001011239')).toBe('19900101-****')
    expect(maskPersonalIdentity('900101-1239')).toBe('900101-****')
    expect(maskPersonalIdentity('5566778899')).toBe('5566778899')
    expect(maskPersonalIdentity(null)).toBeNull()
  })

  it('maps database refusals to staff messages and keeps unknown errors generic', () => {
    expect(poaSigningLinkErrorMessage('poa_signing_link_contract_not_signed')).toMatch(/inte signerat/)
    expect(poaSigningLinkErrorMessage('duplicate key value violates unique constraint')).toMatch(/kunde inte hanteras/)
  })
})
