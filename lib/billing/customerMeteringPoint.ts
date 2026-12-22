/**
 * A metering point has one current customer. Read for an earlier customer (final invoice after a takeover), the
 * annual consumption on it is the new customer's own information and must not be used or shown.
 */
export function meteringPointForCustomer<T extends Record<string, unknown>>(point: T | null, customerId: unknown): T | null {
  if (!point || (typeof customerId === 'string' && customerId !== '' && point.customer_id === customerId)) return point
  const own = { ...point }
  delete own.estimated_annual_consumption_kwh
  return own
}
