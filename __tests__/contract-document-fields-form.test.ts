// masterplan-free: plan 20261219 avtalsmallar step D (staff form fields, patch 28).
// The manual contract form offers Kvartspris and Timpris, campaign months, notice in days,
// mix shares with the company's portfolios and, for business customers only, the
// representative. Every rule is validated by the server action (contract-document-actions).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

import { CreateManualContractForm } from '@/components/admin/customers/contracts/ContractForms'

type Props = React.ComponentProps<typeof CreateManualContractForm>

function render(props: Partial<Props>): string {
  return renderToStaticMarkup(React.createElement(CreateManualContractForm, {
    customerId: 'customer-a', siteOptions: [], meteringPointOptions: [], ...props,
  } as Props))
}

describe('manual contract form: template fields', () => {
  it('offers Kvartspris and Timpris, campaign months, notice days and the mix fields', () => {
    const html = render({ customerKind: 'private', portfolioOptions: [{ id: 'portfolio-a', label: 'Alfa Förvaltning' }] })
    expect(html).toContain('<option value="variable_quarterly">Kvartspris (rörlig kvart)</option>')
    expect(html).toMatch(/<option value="variable_hourly"[^>]*>Timpris \(rörlig tim\)<\/option>/)
    expect(html).toMatch(/<input[^>]*name="discount_months"[^>]*>/)
    expect(html).toMatch(/<input(?=[^>]*name="notice_days")(?=[^>]*max="3650")[^>]*>/)
    expect(html).toMatch(/<input[^>]*name="fixed_share_percent"[^>]*>/)
    expect(html).toMatch(/<input[^>]*name="managed_share_percent"[^>]*>/)
    expect(html).toContain('<option value="portfolio-a">Alfa Förvaltning</option>')
  })

  it('shows the representative only for a business customer', () => {
    expect(render({ customerKind: 'private' })).not.toContain('business_representative_name')
    expect(render({})).not.toContain('business_representative_name')
    const business = render({ customerKind: 'business' })
    expect(business).toMatch(/<input[^>]*name="business_representative_name"[^>]*>/)
    expect(business).toMatch(/<input[^>]*name="business_representative_personal_number"[^>]*>/)
    expect(business).toContain('Ingen BankID- eller ID-kontroll')
  })

  it('says when the company has no active portfolio', () => {
    expect(render({ portfolioOptions: [] })).toContain('Bolaget har ingen aktiv portfölj')
  })
})
