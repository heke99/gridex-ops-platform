import { expect, it } from 'vitest'
import { buildAiListDetailFromSite } from '@/lib/ediel/aiList'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

// R19. The site projection has no evidence for a network-specific alternative.
// It must preserve the identity boundary of the history projection.
const site = { customer_id: 'A', facility_id: '735123456789012345', street: 'Example' } as CustomerSiteRow
const standard = { id: 'A', personal_number: '199001011234', full_name: 'Synthetic' }
it.each([{ birth_date: '2000-02-29' }, { grid_owner_customer_id: 'K-1' }])(
  'keeps protected alternatives out of the site export (%o)', protected_identity => {
    const customer = { ...standard, protected_identity }
    expect(() => buildAiListDetailFromSite({ site, customer })).toThrow('ai_list_verified_customer_identity_required')
  })
it('retains the two ordinary legal identity types', () => {
  for (const customer of [standard, { id: 'A', org_number: '5566778899', company_name: 'Synthetic' }]) {
    expect(buildAiListDetailFromSite({ site, customer }).elanvandarId)
      .toBe('org_number' in customer ? customer.org_number : customer.personal_number)
  }
})
