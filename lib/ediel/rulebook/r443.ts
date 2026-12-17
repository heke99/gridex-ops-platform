import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { validProdatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { isProdatCalendarDate, isProdatCalendarMinute } from '@/lib/ediel/prodat/render/dates'
import { REPORTING_PURPOSES } from '@/lib/ediel/prodat/prodatReportingPermissionContext'

// Offline comparison only. Positive results are neither dispatch nor disclosure grants.
export const manifest = '8292f9c28a11147c4f065738df29f4d478a6516d7e3b252f83e3af840496310e'

export type Field = {
  id: string
  profile: string
  requirement: 'R' | 'M' | 'D' | 'O' | 'X'
  limits: readonly number[]
  format: string
  sourceFormat?: string
  expectedValue?: string
  conditionalField?: '218' | '231' | '235' | '253' | '259' | '310' | '323'
  registerCodes?: ReadonlySet<string>
  sequentialLine?: boolean
  handling: string
}
type Sample = {
  direction: 'inbound' | 'outbound'
  active: boolean | null
  ordinal: readonly number[]
  value: string | null
  formatCode?: string
  // Supplied by a rule-specific evaluator. False does not always imply X.
  resolved?: 'R' | 'O' | 'X'
}

// Checks width only. Numeric syntax, code lists and qualifiers remain with the registry.
export function width(format: string) {
  if (format === '1 tecken i UNA') return { min: 1, max: 1 }
  if (format === 'UNA • 6 tecken') return { min: 6, max: 6 }
  const m = /^(?:an|n|a)(\.\.)?([1-9]\d*)$/.exec(format)
  return m ? { min: m[1] ? 1 : Number(m[2]), max: Number(m[2]) } : null
}

// Format från v57 describes the decoded value. EDIFACT release characters
// are consumed by the tokenizer before this step. Do not infer a code list.
export function contentRule(format?: string) {
  switch (format) {
    case '203, CCYYMMDDHHmm':
    case 'an..35 tekniskt; format 203':
    case 'an..35 tekniskt; format 203, CCYYMMDDHHmm':
    case 'an..35 tekniskt; format 203 (CCYYMMDDHHMM)': return '203'
    case '102, CCYYMMDD': return '102'
    case '805, timmar; exakt 1 i svensk profil': return '805'
    case 'an..35 tekniskt; format 719, två CCYYMMDDHHmm (24 siffror)': return '719'
    case 'an..35 tekniskt; format 406, +0100 i Sverige, avskilt plustecken skrivs ?+': return '406-SE'
    case 'an..35 tekniskt; format 406 (ZHHMM)': return '406'
    case 'an..35 tekniskt; max 25 tecken':
    case 'an..35 EDIFACT, max 25 tecken i Ediel':
    case 'an..35 EDIFACT; högst 25 tecken i Ediel':
    case 'an..35 tekniskt; svensk maxlängd 25 tecken. Kodlista 3055 an..3, 9 eller 89.': return 'max25'
    case 'an..35 EDIFACT, treställigt nätområdes-ID': return 'area3'
    case 'n..15 heltal, utan decimaler; kWh el': return 'integer15'
    default: return null
  }
}

function validContent(format: string | undefined, value: string) {
  switch (contentRule(format)) {
    case '203': return isProdatCalendarMinute(value)
    case '102': return isProdatCalendarDate(value)
    case '805': return value === '1'
    case '719': return value.length === 24 && isProdatCalendarMinute(value.slice(0,12)) && isProdatCalendarMinute(value.slice(12))
    case '406-SE': return value === '+0100'
    case '406': return /^[+-](?:[01]\d|2[0-3])[0-5]\d$/.test(value)
    case 'max25': return Array.from(value).length <= 25
    case 'area3': return Array.from(value).length === 3
    case 'integer15': return /^\d{1,15}$/.test(value)
    case null: return true
  }
}

export function fieldDecision(field: Field, sample: Sample) {
  const failure = sample.direction === 'outbound' ? 'stop' : 'review'
  if (sample.active == null) return 'review'
  if (!sample.active) return sample.value === null ? 'omit' : failure
  if (field.handling === 'Endast hänvisning') return 'reference'
  if (field.handling === 'Mottagningsundantag') return 'review'
  if (field.handling === 'Versionsval') {
    // PRODAT APERAK P26/P27 p.99, electricity only.
    const expected = field.id === 'FK-AP-PRODAT-UNH0057' ? registeredAssociation('APERAK', '26-A')
      : field.id === 'R433-AP-P27-UNH0057' ? registeredAssociation('APERAK', '27-A') : null
    if (!expected) return 'review'
    if (sample.value !== expected) return failure
  }
  if (!field.limits.length || sample.ordinal.length !== field.limits.length ||
    field.limits.some((max, i) => !Number.isSafeInteger(max) ||
      !Number.isSafeInteger(sample.ordinal[i]) || sample.ordinal[i] < 1 || sample.ordinal[i] > max)) return failure
  const requirement = field.requirement === 'D' ? sample.resolved : field.requirement
  if (!requirement) return 'review'
  if (requirement === 'X') return sample.value === null ? 'omit' : failure
  if (sample.value === null) return requirement === 'O' ? 'omit' : failure
  if (field.id === 'FK-ENV-UNA-5') return sample.value === ' ' ? 'present' : failure
  if (field.expectedValue !== undefined && sample.value !== field.expectedValue) return failure
  // Selected PRODAT D branches only. Missing facts and exclusions are handled above.
  switch (field.conditionalField) {
    case '218':
      if (!/^0*[1-9]\d*$/.test(sample.value)) return failure
      break
    case '259':
      if (!field.registerCodes?.size) return 'review'
      if (!field.registerCodes.has(sample.value)) return failure
      break
    case '231': case '235': case '253':
      if (/\s/u.test(sample.value)) return failure
      break
    case '310':
      if (sample.value !== 'Z41') return failure
      break
    case '323':
      if (!REPORTING_PURPOSES.some(code => code === sample.value)) return failure
      break
  }
  if (field.sequentialLine && (!/^\d+$/.test(sample.value) || Number(sample.value) !== sample.ordinal[0])) return failure
  if (field.sourceFormat === '801 år / 802 månader / 804 dagar / 806 minuter' &&
      !validProdatDateValue('508', sample.value, sample.formatCode ?? '')) return failure
  if (!validContent(field.sourceFormat, sample.value)) return failure
  const range = width(field.format)
  if (!range) return 'review'
  const length = Array.from(sample.value).length
  return sample.value.trim() && length >= range.min && length <= range.max ? 'present' : failure
}
