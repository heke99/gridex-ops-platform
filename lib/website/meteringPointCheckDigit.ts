import { hasWrongCheckDigit, METERING_POINT_CHECK_DIGIT_MESSAGE } from '@/lib/metering/edielMeteringPointId'
import { WebsiteApplicationError } from './customerApplicationShared'

type Ids = {
  site?: { facility_id?: string | null } | null
  metering_point?: {
    metering_point_id?: string | null; meter_point_id?: string | null
    ediel_metering_point_id?: string | null; anlage_id?: string | null; site_facility_id?: string | null
  } | null
}

/** Ansökan avvisas innan något sparas när ett id har fel kontrollsiffra. */
export function websiteCheckDigitError(body: Ids): WebsiteApplicationError | null {
  const point = body.metering_point
  const fields: Array<[string, string | null | undefined]> = [
    ['site.facility_id', body.site?.facility_id],
    ['metering_point.metering_point_id', point?.metering_point_id],
    ['metering_point.meter_point_id', point?.meter_point_id],
    ['metering_point.ediel_metering_point_id', point?.ediel_metering_point_id],
    ['metering_point.anlage_id', point?.anlage_id],
    ['metering_point.site_facility_id', point?.site_facility_id],
  ]
  const wrong = fields.find(([, id]) => hasWrongCheckDigit(id))
  return wrong ? new WebsiteApplicationError({
    status: 422, stage: 'validation', code: 'metering_point_check_digit_invalid', field: wrong[0],
    message: METERING_POINT_CHECK_DIGIT_MESSAGE,
  }) : null
}
