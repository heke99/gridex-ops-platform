import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import { parseBillingMonth, stockholmMonthBounds, strictIsoDate } from '@/lib/time/stockholm'

export type MeterRequestBillingPeriod = Pick<GridOwnerDataRequestRow,
  'request_scope' | 'status' | 'requested_period_start' | 'requested_period_end'> &
  Partial<Pick<GridOwnerDataRequestRow,
    'company_id' | 'metering_point_id' | 'automation_origin' | 'automation_key' | 'request_payload'>>

// The monthly producers store UTC lookup dates. Treating them as manual
// civil dates would silently change the requested delivery interval.
export function hasConflictingMonthlyOrigin(request: Pick<MeterRequestBillingPeriod, 'automation_key' | 'automation_origin'>): boolean {
  return request.automation_key?.startsWith('meter-values:') === true
    && request.automation_origin !== 'metering_market_data_autopilot_v1'
    && request.automation_origin !== 'staff_bulk_metering_v1'
}

/** Resolve a verified Stockholm month or an ordinary request within one civil month. */
export function meterRequestBillingMonth(request: MeterRequestBillingPeriod): string | null {
  if (request.status === 'cancelled') return null
  return meterRequestPeriodMonth(request)
}

/** The requested period remains visible after cancellation. This does not authorize billing. */
export function meterRequestPeriodMonth(request: MeterRequestBillingPeriod): string | null {
  if (request.request_scope !== 'meter_values' || hasConflictingMonthlyOrigin(request)) return null
  try {
    if (request.automation_origin === 'metering_market_data_autopilot_v1' ||
        request.automation_origin === 'staff_bulk_metering_v1') {
      // The monthly E73 flow stores UTC dates as lookup keys and exact instants in the payload.
      const payload = request.request_payload
      const month = payload?.billing_month
      if (!payload || typeof month !== 'string' || !request.company_id || !request.metering_point_id ||
          request.automation_key !== `meter-values:${request.company_id}:${request.metering_point_id}:${month}`) return null
      const bounds = stockholmMonthBounds(month)
      if (payload.time_zone !== bounds.timeZone || payload.requested_period_start !== bounds.start ||
          payload.requested_period_end !== bounds.end || request.requested_period_start !== bounds.start.slice(0, 10) ||
          request.requested_period_end !== bounds.end.slice(0, 10)) return null
      return month
    }
    const start = strictIsoDate(request.requested_period_start)
    const end = strictIsoDate(request.requested_period_end)
    const month = parseBillingMonth(start.slice(0, 7)).value
    return end >= start && end.startsWith(`${month}-`) ? month : null
  } catch {
    return null
  }
}
