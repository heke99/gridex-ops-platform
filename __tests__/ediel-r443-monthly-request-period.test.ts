import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import CustomerBillingMeteringCard from '@/components/admin/customers/CustomerBillingMeteringCard'
import { meterRequestBillingMonth } from '@/lib/billing/meterRequestBillingPeriod'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => React.createElement('a', { href }, children) }))

function monthly(month = '2026-07', origin = 'staff_bulk_metering_v1') {
  const { start, end, timeZone } = stockholmMonthBounds(month)
  return {
    id: '00000000-0000-4000-8000-000000000075', company_id: 'co', customer_id: 'customer', site_id: 'site', metering_point_id: 'point',
    request_scope: 'meter_values' as const, status: 'pending' as const, automation_origin: origin,
    automation_key: `meter-values:co:point:${month}`,
    requested_period_start: start.slice(0, 10), requested_period_end: end.slice(0, 10),
    request_payload: { billing_month: month, time_zone: timeZone, requested_period_start: start, requested_period_end: end },
  }
}

it.each(['staff_bulk_metering_v1', 'metering_market_data_autopilot_v1'])('links the Swedish month across DST and year changes for %s', origin => {
  for (const month of ['2026-01', '2026-03', '2026-07', '2026-10', '2026-12', '2028-02']) {
    expect(meterRequestBillingMonth(monthly(month, origin))).toBe(month)
  }
})

it('shows July on the customer card while preserving the original UTC lookup dates', () => {
  const request = monthly()
  const html = renderToStaticMarkup(React.createElement(CustomerBillingMeteringCard, {
    customerId: 'customer', sites: [], meteringPoints: [], gridOwners: [], dataRequests: [request],
    meteringValues: [], billingUnderlays: [], partnerExports: [], outboundRequests: [], canReadBilling: true,
  } as never))
  expect(html).toMatch(/>Senaste period<\/div><div[^>]*>2026-07<\/div>/)
  expect(html).toContain(`month=2026-07&amp;meterRequest=${request.id}`)
  expect(request.requested_period_start).toBe('2026-06-30')
  expect(request.requested_period_end).toBe('2026-07-31')
})

it('rejects inconsistent monthly sources, including forged single-month lookup dates', () => {
  const row = monthly()
  for (const change of [
    { company_id: 'other' }, { metering_point_id: 'other' }, { automation_key: null },
    { requested_period_start: '2026-07-01' }, { requested_period_end: '2026-07-30' },
    { status: 'cancelled' as const }, { request_scope: 'billing_underlay' as const },
  ]) expect(meterRequestBillingMonth({ ...row, ...change })).toBeNull()
  for (const change of [
    { billing_month: '2026-08' }, { billing_month: 'invalid' }, { time_zone: 'UTC' },
    { requested_period_start: '2026-06-30T23:00:00.000Z' }, { requested_period_end: '2026-07-31T23:00:00.000Z' },
  ]) expect(meterRequestBillingMonth({ ...row, request_payload: { ...row.request_payload, ...change } })).toBeNull()
})

it('retains the single-month rule for ordinary requests', () => {
  const row = { ...monthly(), automation_origin: null, automation_key: null }
  expect(meterRequestBillingMonth(row)).toBeNull()
  expect(meterRequestBillingMonth({ ...row, requested_period_start: '2026-07-03' })).toBe('2026-07')
})

it.each([null, '', 'unknown', 'customer_document_e73_calendar_v1'])(
  'does not attribute a monthly key to ordinary dates after its origin changes to %s', automation_origin => {
    expect(meterRequestBillingMonth({ ...monthly(), automation_origin, requested_period_start: '2026-07-03' })).toBeNull()
  },
)
