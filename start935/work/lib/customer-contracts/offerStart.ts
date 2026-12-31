import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import { strictIsoDate } from '@/lib/time/stockholm'

export type OfferSwitchStart = {
  requested_start_mode: 'earliest_possible' | 'specific_date'
  requested_start_date: string
  calculated_earliest_start_date: string | null
  start_date_source: 'internal_offer_switch'
}
type Result = { start: OfferSwitchStart | null } | {
  status: 'invalid'
  field: 'starts_at' | 'requested_start_mode'
  message: string
}

// Only the customer's choice comes from the form. Never accept a caller's
// calculation, or infer a switch instruction from a proposed calendar date.
export function readOfferStart(form: FormData, direction: string, imported: boolean): Result {
  const modes = form.getAll('requested_start_mode')
  const dates = form.getAll('starts_at')
  const invalid = (message: string, field: 'starts_at' | 'requested_start_mode' = 'requested_start_mode'): Result =>
    ({status:'invalid', field, message})
  if (modes.length > 1 || dates.length > 1 ||
      ['requested_start_date','calculated_earliest_start_date','expected_start_at','start_date_source',
        'requestedStartMode','requestedStartDate','startsAt'].some(key => form.has(key))) {
    return invalid('Startuppgifterna är motstridiga. Ladda om sidan och välj på nytt.')
  }
  if (direction === 'production' && modes.length === 0) return {start:null}
  const mode = modes[0]
  if (direction !== 'consumption' || (mode !== 'earliest_possible' && mode !== 'specific_date')) {
    return invalid('Välj kundens önskade start för leverantörsbytet.')
  }
  const value = dates[0] ?? ''
  if (mode === 'earliest_possible' && value !== '') {
    return invalid('Töm datumfältet för Snarast möjligt eller välj Valt datum.', 'starts_at')
  }
  if (mode === 'earliest_possible' && imported) {
    return invalid('Kontrollera det signerade originalet. En tidigare snarastdag kan inte räknas fram i efterhand.')
  }
  try {
    const day = strictIsoDate(mode === 'specific_date' ? value :
      calculateEarliestSwitchStartDate({requestType:'switch'}).earliestValidStartDate)
    return {start:{
      requested_start_mode:mode, requested_start_date:day,
      calculated_earliest_start_date:mode === 'earliest_possible' ? day : null,
      start_date_source:'internal_offer_switch',
    }}
  } catch {
    return mode === 'specific_date'
      ? invalid('Ange ett giltigt datum enligt kundens val.', 'starts_at')
      : invalid('Tidigaste möjliga dag kunde inte beräknas. Avtalet har inte sparats.')
  }
}
