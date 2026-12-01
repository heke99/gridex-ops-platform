// finding: OPS-1811-05
// finding: OPS-1811-06
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
import CustomerBillingMeteringCard from '@/components/admin/customers/CustomerBillingMeteringCard'

const customerId = 'cust-1'
const underlay = (month: number, extra: Record<string, unknown>) => ({
  id: `u-${month}`, company_id: 'co', customer_id: customerId, underlay_year: 2026, underlay_month: month,
  customer_site_id: 'site-1', metering_point_id: 'mp-1', created_at: `2026-${String(month).padStart(2, '0')}-05T00:00:00Z`, ...extra,
})
function render(props: Record<string, unknown>) {
  const base = { customerId, sites: [], meteringPoints: [], gridOwners: [], dataRequests: [], meteringValues: [], billingUnderlays: [], partnerExports: [], outboundRequests: [], canReadBilling: true }
  return renderToStaticMarkup(React.createElement(CustomerBillingMeteringCard, { ...base, ...props } as never)).replace(/<!-- -->/g, '')
}
const field = (html: string, label: string) => html.match(new RegExp(`>${label}</div><div[^>]*>([^<]*)</div>`))?.[1]

it('OPS-1811-06: a newer blocked period drives both the main status and the underlay card', () => {
  const html = render({ billingUnderlays: [
    underlay(9, { status: 'validated', readiness_status: 'ready', invoice_readiness_status: 'ready_for_invoice' }),
    underlay(10, { status: 'needs_review', readiness_status: 'blocked' }),
  ] })
  expect(field(html, 'Status')).toBe('Kräver åtgärd')
  expect(field(html, 'Underlag')).toBe('Blockerat')
  expect(field(html, 'Senaste period')).toBe('2026-10')
})

it('OPS-1811-05: values for another point and an older period do not hide a current waiting request', () => {
  const html = render({
    meteringValues: [{ id: 'mv-old', company_id: 'co', customer_id: customerId, metering_point_id: 'mp-other', period_start: '2026-08-01', period_end: '2026-08-31' }],
    billingUnderlays: [underlay(9, { status: 'validated', readiness_status: 'ready', invoice_readiness_status: 'invoiced' })],
    dataRequests: [{ id: 'req-11', company_id: 'co', customer_id: customerId, site_id: 'site-1', metering_point_id: 'mp-1', request_scope: 'meter_values',
      status: 'pending', requested_period_start: '2026-11-01', requested_period_end: '2026-11-30', created_at: '2026-11-02T00:00:00Z' }],
  })
  expect(field(html, 'Status')).toBe('Väntar på mätvärden')
  expect(field(html, 'Mätdata')).toBe('Inväntas')
  expect(field(html, 'Senaste period')).toBe('2026-11')
})
