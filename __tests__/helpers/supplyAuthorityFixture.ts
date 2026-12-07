/**
 * Synthetic answer of gridex_portal_consumption_authority_v1 for a customer whose
 * points on one site have had an active, confirmed delivery since 2020. Fixtures
 * use it when customer-facing metering reads must show their values: the reads only
 * show values inside the customer's confirmed supply windows.
 */
export function activeSupplyAuthority(input: { companyId: string; customerId: string; siteId: string; pointIds: readonly string[] }) {
  const points = input.pointIds.map(id => ({
    id, company_id: input.companyId, customer_id: input.customerId, site_id: input.siteId, customer_site_id: input.siteId, status: 'active',
  }))
  const periods = input.pointIds.map((pointId, index) => ({
    id: `supply-period-${index + 1}`, company_id: input.companyId, customer_id: input.customerId, metering_point_id: pointId, status: 'active',
    actual_start_date: '2020-01-01', actual_end_date: null, end_date: null, market_start_at: '2019-12-31T23:00:00Z', market_end_at: null,
  }))
  return { points, point_count: points.length, periods, period_count: periods.length }
}
