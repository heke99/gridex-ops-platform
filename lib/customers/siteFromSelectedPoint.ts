// Confirm both the customer and the link used by the server's site check.
// Never guess from a single visible option in a (possibly paginated) list.
export function confirmedPointSite(
  point: { customer_id?: unknown; site_id?: unknown; customer_site_id?: unknown },
  customerId: string | null,
): string | null {
  if (!customerId || point.customer_id !== customerId) return null
  if (typeof point.site_id !== 'string' || !point.site_id) return null
  if (point.customer_site_id != null && point.customer_site_id !== point.site_id) return null
  return point.site_id
}

export function siteFromSelectedPoint(
  pointId: string,
  points: { id: string; siteId: string | null; confirmedSiteId?: string | null }[],
  sites: { id: string }[],
): string {
  if (!pointId) return ''
  const matching = points.filter(point => point.id === pointId)
  if (matching.length !== 1) return ''
  const { siteId, confirmedSiteId } = matching[0]
  return siteId && siteId === confirmedSiteId && sites.filter(site => site.id === siteId).length === 1 ? siteId : ''
}
