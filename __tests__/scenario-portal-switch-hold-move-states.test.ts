// scenario: E16, E18, E23, E24
// Coordinator product decision: the portal status model shows the power-of-attorney
// archive state (E16), a neutral customer text for a held switch without internal
// reasons (E18), "Flytten avbröts" (E23) and "Kund- och leverantörsbyte pågår" (E24),
// each with who acts next. Built on buildPortalSiteSupplyStatuses.
import { expect, it } from 'vitest'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'

const site = { id: 'site-1', customer_id: 'cust-1', street: 'Synttorget 1', city: 'Stockholm' }
const request = (extra: Record<string, unknown>) => ({
  id: 'sw-1', company_id: 'co-1', customer_id: 'cust-1', site_id: 'site-1', status: 'queued',
  requested_start_date: '2026-12-10', confirmed_start_date: null, created_at: '2026-11-20T10:00:00Z', ...extra,
})
const poa = (extra: Record<string, unknown>) => ({
  id: 'poa-1', company_id: 'co-1', customer_id: 'cust-1', site_id: 'site-1', status: 'signed',
  signed_at: '2026-11-19T10:00:00Z', document_id: null, document_path: null, revoked_at: null, ...extra,
})
const build = (requests: object[], powersOfAttorney: object[] = []) => buildPortalSiteSupplyStatuses({
  companyId: 'co-1', customerIds: ['cust-1'], sites: [site], meteringPoints: [],
  switchRequests: requests as never, supplyPeriods: [], powersOfAttorney: powersOfAttorney as never, today: '2026-12-01',
})

it('E16: a signed power of attorney without archived original is being processed by the company', () => {
  const [status] = build([request({ status: 'queued' })], [poa({})])
  expect(status).toMatchObject({ state: 'processing_power_of_attorney', label: 'Vi behandlar din fullmakt', responsible: 'company' })
  expect(status.message).toContain('Du behöver inte göra något')
  const [archived] = build([request({ status: 'queued' })], [poa({ document_id: 'doc-1' })])
  expect(archived.state).toBe('preparing')
  const [foreign] = build([request({ status: 'queued' })], [poa({ company_id: 'co-2' })])
  expect(foreign.state).toBe('preparing')
})

it('E18: a held switch shows a neutral text and never the internal reason', () => {
  for (const extra of [{ status: 'paused' }, { status: 'blocked' }, { status: 'queued', lifecycle_blocked: true }]) {
    const [status] = build([request({ ...extra, pause_reason: 'Intern: sändfönster ej öppet för nätägare X' })])
    expect(status).toMatchObject({ state: 'on_hold', label: 'Bytet väntar på en kontroll hos oss', responsible: 'company' })
    expect(status.message).not.toMatch(/Intern|sändfönster|nätägare X/)
  }
})

it('E23: a cancelled move reads "Flytten avbröts" and the customer decides the next step', () => {
  for (const s of ['cancelled', 'cancelled_before_start']) {
    const [status] = build([request({ status: s, process_type: 'move_in' })])
    expect(status).toMatchObject({ state: 'move_cancelled', label: 'Flytten avbröts', responsible: 'customer' })
    expect(status.message).toContain('Synttorget 1')
  }
})

it('E24: a combined customer and supplier switch has its own label and owner', () => {
  const [preparing] = build([request({ status: 'queued', process_type: 'move_in' })])
  expect(preparing).toMatchObject({ state: 'combined_switch', label: 'Kund- och leverantörsbyte pågår', responsible: 'company' })
  const [sent] = build([request({ status: 'submitted', process_type: 'move_in' })])
  expect(sent).toMatchObject({ state: 'combined_switch', responsible: 'grid_owner' })
  expect(sent.message).toContain('10 december 2026')
  const [plain] = build([request({ status: 'submitted', process_type: 'supplier_switch_existing_site' })])
  expect(plain.state).toBe('waiting_grid_owner')
})
