// R44.3 R19. These tests do not establish network-specific disclosure authority.
import { expect, it } from 'vitest'
import { buildAiListDetailFromSite } from '@/lib/ediel/aiList'
import { resolveSwedishProdatCustomerIdentity, resolveSwedishProdatEndUserExport } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

const customer = { id: 'A', company_id: 'our-company', personal_number: '199001011234', full_name: 'Synthetic' }
const site = { customer_id: 'A', facility_id: '735123456789012345' } as CustomerSiteRow
const blocked = 'prodat_protected_identity_source_required'

it.each([true, [], 'protected', 1, 0, ''].map(value => ({ value })))(
  'never exports the ordinary identifier when protection is malformed ($value)', ({ value }) => {
    const row = { ...customer, protected_identity: value }
    expect(() => buildAiListDetailFromSite({ customer: row, site })).toThrow(blocked)
    expect(() => resolveSwedishProdatCustomerIdentity(row)).toThrow(blocked)
    expect(() => resolveSwedishProdatEndUserExport({ customer: row })).toThrow(blocked)
  })

it.each(['1990-02-29', '2000-02-30', '2025-04-31', '0000-01-01', ' 2000-01-01'])(
  'rejects invalid protected date %s before export', birth_date => {
    const row = { ...customer, protected_identity: { birth_date } }
    expect(() => buildAiListDetailFromSite({ customer: row, site })).toThrow(blocked)
  })

it.each([
  { revoked_at: '2026-01-01' }, { company_id: 'other' }, { customer_id: 'foreign' },
  { grid_owner_customer_id: 7 }, { grid_owner_customer_id: ' K-1' },
  { grid_owner_customer_id: 'K\u0085X' }, { grid_owner_customer_id: '' }, { grid_owner_customer_id: 'X'.repeat(36) },
])('does not replace invalid or revoked grid evidence with a birth date or an ordinary identity (%o)', change => {
  const protected_identity = { birth_date: '2000-02-29', grid_owner_customer_id: 'K-1', ...change }
  expect(() => resolveSwedishProdatCustomerIdentity({ ...customer, protected_identity })).toThrow(blocked)
})

it('preserves valid protected identifiers, calendar dates and the separate ordinary export hold', () => {
  const source = { revoked_at: null, company_id: 'our-company', customer_id: 'A', birth_date: '2000-02-29' }
  const row = { ...customer, protected_identity: { ...source, grid_owner_customer_id: 'K+1' } }
  const alternate = resolveSwedishProdatCustomerIdentity(row)
  expect(prodatCustomerNadSegment({ customerName: alternate.name, customerId: alternate.id,
    idAgency: alternate.agency, customerIdCodeListQualifier: alternate.qualifier })).toContain('NAD+UD+K?+1::89++')
  expect(() => resolveSwedishProdatEndUserExport({ customer: row })).toThrow(blocked)
  expect(resolveSwedishProdatCustomerIdentity({ ...customer, protected_identity: source }))
    .toMatchObject({ id: '20000229', qualifier: '1', agency: '260' })
  for (const protected_identity of [null, undefined, false]) {
    expect(resolveSwedishProdatCustomerIdentity({ ...customer, protected_identity })).toMatchObject({ qualifier: 'SE2' })
  }
})
