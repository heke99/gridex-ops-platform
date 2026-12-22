// J6: kundkortets vy för dödsbo, konkursbo och socialnämnd. Syntetiska uppgifter.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-legal/staffLegalCases', () => ({ listStaffLegalCases: async () => [] }))
vi.mock('@/app/admin/customers/[id]/legal-case-actions', () => ({ manageLegalCaseAction: vi.fn(), registerEstateCaseAction: vi.fn(), registerSocialServicesNoticeAction: vi.fn() }))

import { CustomerLegalCasesCardView } from '@/components/admin/customers/CustomerLegalCasesCard'

type Props = Parameters<typeof CustomerLegalCasesCardView>[0]
const view = (over: Partial<Props> = {}) => renderToStaticMarkup(createElement(CustomerLegalCasesCardView, {
  records: [], companyId: 'bolag-a', customerId: 'kund-a', canEdit: true, consumer: true, contracts: [{ id: 'avtal-1', label: 'Rörligt (active)' }], today: '2026-12-22', ...over }))
const estate = { id: 'arende-1', kind: 'estate_case' as const, contractId: null, occurredOn: '2026-12-01', closedAt: null,
  details: { estateKind: 'dodsbo', representativeRole: 'forvaltare', representativeVerified: false, contractDecision: null } }

describe('dödsbo, konkursbo och socialnämnd på kundkortet', () => {
  it('visar ett öppet bo i klartext och erbjuder uppdatering i stället för ett andra bo', () => {
    const html = view({ records: [estate] })
    expect(html).toContain('Dödsbo')
    expect(html).toContain('Förvaltare, behörighet inte kontrollerad')
    expect(html).toContain('data-testid="update-legal-case"')
    expect(html).not.toContain('data-testid="register-estate-case"')
    expect(html).not.toMatch(/>(dodsbo|forvaltare|estate_case)</)
  })
  it('registrering finns bara för den som får ändra, och socialnämnden bara för konsumenter', () => {
    expect(view()).toContain('data-testid="register-estate-case"')
    expect(view()).toContain('data-testid="register-social-services-notice"')
    expect(view({ consumer: false })).not.toContain('register-social-services-notice')
    expect(view({ canEdit: false, records: [estate] })).not.toContain('<form')
  })
  it('säger till när ärendena inte kunde läsas, utan att erbjuda registrering', () => {
    const html = view({ records: null })
    expect(html).toContain('kunde inte läsas')
    expect(html).not.toContain('<form')
  })
})
