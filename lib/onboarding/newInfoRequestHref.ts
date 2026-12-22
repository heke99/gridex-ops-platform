/** The form for a new request, with the customer, site and metering point of an earlier one chosen. */
export function newInfoRequestHref(request: { customer_id: string; site_id?: string | null; metering_point_id?: string | null }): string {
  const query = new URLSearchParams({ customer_id: request.customer_id })
  if (request.site_id) query.set('site_id', request.site_id)
  if (request.site_id && request.metering_point_id) query.set('metering_point_id', request.metering_point_id)
  return `/admin/customer-info-requests?${query}#create-info-request`
}
