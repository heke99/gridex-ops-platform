import { z } from 'zod'
import { validProdatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { isProdatCalendarDate, isProdatCalendarMinute } from '@/lib/ediel/prodat/render/dates'
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { param } from '@/lib/ediel/rules/registry'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { REPORTING_PURPOSES } from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import { faltkrav } from './faltkrav'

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
    const expected = field.id === 'FK-AP-PRODAT-UNH0057' ? 'E2SE6A'
      : field.id === 'R433-AP-P27-UNH0057' ? 'E2SE7A' : null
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

// Same single-mailbox contract as the Ediel SMTP configuration. This checks
// syntax only. The independently supplied route still has to match every value.
const mailbox = z.email()
const scopeKeys = [
  'tenant','principal','operator','counterpart','actor','point','purpose','reference','event',
  'technicalReceiver','senderSubaddress','route','from','to','reply','returnPath','subaddress','certificate',
] as const
export type Transaction = Record<typeof scopeKeys[number], string> & {
  environment: 'test'
  model: 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7'
  role: 'DDQ' | 'DGI'
  variant: 'Z03L' | 'Z13V'
  edition: 'P26' | 'P27'
}
export type Evidence = {
  kind: 'authority' | 'registration' | 'route' | 'certificate' | 'mandate' | 'customer' | 'application'
  scope: Transaction
  source: string
  from: string
  until: string
  revoked?: string
}

// PostgREST timestamps carry up to six fractional digits. instant validates the zone
// and calendar, but the Date representation alone loses the last three digits.
function micros(value: string) {
  const ms = instant(value).epochMs
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? ''
  return BigInt(ms) * BigInt(1000) + BigInt(fraction.padEnd(6, '0').slice(3))
}

function current(e: Pick<Evidence, 'source' | 'from' | 'until' | 'revoked'>, at: bigint) {
  return e.source.trim() && micros(e.from) <= at && at < micros(e.until) &&
    (e.revoked === undefined || at < micros(e.revoked))
}

// R44.3 P1–P7, J10. Only new outbound requests. No implicit principal from the mailbox.
export function preflight(t: Transaction, evidence: readonly Evidence[], now: string) {
  const hold = (reason: string) => ({ manifest, reason, fields: null, disclosure: false })
  const at = instant(now)
  const checkedAt = micros(now)
  const day = stockholmDatum(at)
  if (t.environment !== 'test' || scopeKeys.some(k => !t[k]?.trim()) || micros(t.event) > checkedAt)
    return hold('context')
  if (!['P1','P2','P3','P4','P5'].includes(t.model)) return hold('central review')
  if (![t.from, t.to, t.reply, t.returnPath].every(value => mailbox.safeParse(value).success)) return hold('route')
  const ddq = t.model === 'P1' || t.model === 'P2'
  const represented = t.model === 'P2' || t.model === 'P5'
  if (t.role !== (ddq ? 'DDQ' : 'DGI') || t.variant !== (ddq ? 'Z03L' : 'Z13V') ||
      represented !== (t.principal !== t.operator)) return hold('party')
  if (day < '2026-04-01' || t.edition !== (day < '2027-04-01' ? 'P26' : 'P27')) return hold('edition')
  const required: Evidence['kind'][] = ['authority','registration','route','certificate','customer']
  if (represented) required.push('mandate')
  if (!ddq) required.push('application')
  const keys: (keyof Transaction)[] = [...scopeKeys,'environment','model','role','variant','edition']
  const sources: string[] = []
  for (const kind of required) {
    const matches = evidence.filter(e => e.kind === kind && keys.every(k => e.scope[k] === t[k]) && current(e, checkedAt))
    if (matches.length !== 1) return hold(kind)
    if (kind === 'mandate' || kind === 'registration') {
      const original = evidence.filter(e => e.kind === kind && keys.every(k => e.scope[k] === t[k]) && current(e, micros(t.event)))
      if (original.length !== 1 || original[0] !== matches[0]) return hold(kind)
    }
    sources.push(matches[0].source)
  }
  const code = t.variant.slice(0, 3)
  if (['207','208'].some(n => faltkrav('PRODAT', code, n, { at: day }) !== 'R')) return hold('registry')
  return { manifest, reason: 'party fields only', sources, disclosure: false,
    fields: { F207: t.principal, F208: t.counterpart } }
}

// J11: eligibility to examine a previous version, never automatic acceptance.
export function previousEditionWindow(received: string) {
  const day = stockholmDatum(instant(received))
  return day >= '2027-04-01' && day < '2027-04-15'
}

const intervalKeys = ['tenant','holder','point','purpose','series','direction','actor','channel','agreement','environment'] as const
type Interval = Record<typeof intervalKeys[number], string> & { recipient: string; start: string; end: string }
export type Grant = Interval & Pick<Evidence, 'source' | 'from' | 'until' | 'revoked'> & {
  kind: 'network' | 'onward'
}

// M07/M09: the metering interval and the time of access are independent.
export function intervalAccess(query: Interval, grants: readonly Grant[], now: string): boolean {
  if (query.environment !== 'test' || !query.recipient.trim() || intervalKeys.some(k => !query[k]?.trim())) return false
  const at = micros(now)
  const start = micros(query.start)
  const end = micros(query.end)
  if (start >= end) return false
  const covers = (kind: Grant['kind'], recipient: string) => grants.filter(g =>
    g.kind === kind && recipient === g.recipient && intervalKeys.every(k => query[k] === g[k]) &&
    current(g, at) && micros(g.start) <= start && end <= micros(g.end)).length === 1
  return covers('network', query.holder) &&
    (query.recipient === query.holder || covers('onward', query.recipient))
}

// Compare an already rendered, single-message test envelope. Does not verify payload semantics.
export function compareEnvelope(raw: string, t: Transaction, evidence: readonly Evidence[], now: string) {
  const { fields } = preflight(t, evidence, now)
  if (!fields) return false
  if (Buffer.byteLength(raw, 'utf8') > 256 * 1024) return false
  const ast = tokenizeEdifact(raw)
  const { segments, una } = ast
  const count = segments.length
  const one = (tag: string) => segments.filter(s => s.tag === tag).length === 1
  if (!['UNB','UNH','BGM','UNT','UNZ'].every(one) || segments[0].tag !== 'UNB' ||
      segments[1].tag !== 'UNH' || segments[2].tag !== 'BGM' || segments[count-2].tag !== 'UNT' ||
      segments[count-1].tag !== 'UNZ') return false
  const read = (position: number, element: number) => segmentComposite(segments[position], element, una)
  if (read(count-2,1).length !== 1 || read(count-2,1)[0] !== String(count - 2) ||
      read(count-1,1).length !== 1 || read(count-1,1)[0] !== '1') return false
  const message = read(1,1)
  if (message.length !== 1 || !message[0].trim() || read(count-2,2).length !== 1 ||
      read(count-2,2)[0] !== message[0] || read(count-1,2).length !== 1 ||
      read(count-1,2)[0] !== t.reference || read(2,1)[0] !== t.variant.slice(0,3)) return false
  const line = segments.findIndex(s => s.tag === 'LIN')
  const party = (role: string, expected: string) => {
    const matches = segments.filter(s => s.tag === 'NAD' && segmentComposite(s,1,una)[0] === role)
    if (matches.length !== 1 || segments.indexOf(matches[0]) >= line || segmentComposite(matches[0],1,una).length !== 1)
      return false
    const id = segmentComposite(matches[0],2,una)
    return id.length === 3 && id[0] === expected && id[1] === '160' && id[2] === 'SVK'
  }
  const part = (index: number) => segmentComposite(ast.segments[0], index, ast.una)
  const sender = part(2)
  const receiver = part(3)
  const version = segmentComposite(ast.segments[1], 2, ast.una)
  const scalar = (index: number, expected: string) => part(index).length === 1 && part(index)[0] === expected
  return sender.length === 3 && sender[1] === 'ZZ' && sender[0] === t.operator && sender[2] === t.senderSubaddress &&
    receiver.length === 3 && receiver[1] === 'ZZ' && receiver[0] === t.technicalReceiver && receiver[2] === t.subaddress &&
    scalar(5, t.reference) && scalar(7, '23-' + t.role + '-PRODAT') && scalar(11, '1') &&
    version.length === 5 && version[0] === 'PRODAT' && version[1] === 'D' && version[2] === '97A' &&
    version[3] === 'UN' && version[4] === (t.edition === 'P26' ? 'E2SE6A' : 'E2SE7A') &&
    party('FR', fields.F207) && party('DO', fields.F208)
}

// Accepted Z03L only. J01/T24 depends on a different event, and T05 on calendar evidence.
// The internal 31 December monitor is not evidence that J02/T25 is already effective.
export function switchTimeline(input: { received: string; available: string; accepted: boolean }) {
  const received = instant(input.received)
  const internalHours = param('Z04L-FRIST', 'enhet', received) === 'timmar'
    ? param('Z04L-FRIST', 'langd', received) : null
  return {
    KQ7: addEdielAckDeadline(new Date(instant(input.available).epochMs)).toISOString(),
    internalHours,
    T25: input.accepted && stockholmDatum(received) >= '2027-01-01'
      ? new Date(received.epochMs + 24 * 3600_000).toISOString() : null,
    separateReview: ['T05', 'T24'],
  }
}

type Facts = Partial<{
  register: number
  firstIncluded: boolean
  reading: boolean
  death: boolean
  beforeSupply: boolean
  production: 'start' | 'end'
  settlementChanged: boolean
  newMeterBelowLimit: boolean
  productChanged: boolean
  naturalPerson: boolean
  originalPurpose: boolean
  productRequirement: 'R' | 'O' | 'X'
  usesNormalCount: boolean
  esett: boolean
  belowApproved: boolean
  share: boolean
  normal: number
  actual: number
  object: 'point' | 'station'
  exchange: boolean
  observations: number
  volume: boolean
  amountOnly: boolean
  dailySettled: boolean
  prodatRelated: boolean
  method: 'month' | 'quarter'
  firstReading: boolean
  amount: boolean
  price: boolean
  peak: boolean
  timed: boolean
  finalShare: boolean
  areas: 'single' | 'pair'
  readableOriginal: boolean
  documentCode: boolean
  documentId: boolean
  subordinate: boolean
  error: string
  transactionIdentified: boolean
  positive: boolean
  originalCode: string
  has209: boolean
  has226: boolean
  supportedFamily: boolean
  endUser: boolean
  endUserAddressKnown: boolean
  installation: boolean
  postCodeKnown: boolean
  cityKnown: boolean
  invoiceAddressDiffers: boolean
  invoicee: boolean
  invoiceAddressKnown: boolean
  registers: number
  fixedEnd: boolean
  testTraffic: boolean
  originalComponent: boolean
  isContrl: boolean
}>

// Presence only, after the profile and group are selected. V.Dxx is not a Dxx deadline.
// X means omit on this outbound branch, never an inbound rejection code.
export function resolveCondition(id: string, facts: Facts, field?: string): 'R' | 'O' | 'X' | undefined {
  function when(parent?: boolean, available?: boolean) {
    if (parent === false || (parent === true && available === false)) return 'X'
    if (parent === true && available === true) return 'R'
    return undefined
  }
  switch (id) {
    case 'D00': return when(facts.endUser, facts.endUserAddressKnown)
    case 'D01': return when(facts.installation, true)
    case 'D02': return when(facts.installation, facts.postCodeKnown)
    case 'D03': return when(facts.installation, facts.cityKnown)
    case 'D04': return when(facts.invoiceAddressDiffers, true)
    case 'D05': return when(facts.invoicee, true)
    case 'D06': return when(facts.invoicee, facts.invoiceAddressKnown)
    case 'D07': {
      const n = facts.registers
      return n !== undefined && Number.isSafeInteger(n) && n > 0 ? when(n > 1, true) : undefined
    }
    case 'D08': return facts.reading ? 'R' : field === '259' ? when(facts.reading, true) : undefined
    case 'D09': return when(facts.death, true)
    case 'D10': return facts.beforeSupply ? 'R' : undefined
    case 'D11':
      if (facts.reading !== true) return when(facts.reading, true)
      if (facts.register === 1) return 'O'
      if (facts.register && Number.isSafeInteger(facts.register) && facts.register > 1 && facts.firstIncluded) return 'R'
      return undefined
    case 'D12': return when(facts.endUser, true)
    case 'D13': case 'D14':
      if (!facts.production) return undefined
      return when(facts.production === (id === 'D13' ? 'start' : 'end'), true)
    case 'D15': return facts.settlementChanged || facts.newMeterBelowLimit ? 'R' : undefined
    case 'D16': return facts.productChanged ? 'R' : undefined
    case 'D17': return when(facts.fixedEnd, true)
    case 'D18': return facts.naturalPerson ? 'R' : undefined
    case 'D19': return when(facts.originalPurpose, true)
    // The product, market, role and period must have been resolved upstream.
    case 'D20': case 'D21': case 'D28': case 'D29': case 'D30': case 'D31':
    case 'D36': case 'D39': case 'D41': return facts.productRequirement
    case 'D22': return when(facts.usesNormalCount, facts.esett === undefined ? undefined : !facts.esett)
    case 'D23': case 'D46': case 'D49':
      return when(facts.belowApproved, facts.share === undefined ? undefined : !facts.share)
    case 'D24': {
      const { normal, actual } = facts
      if (normal == null || actual == null || !Number.isSafeInteger(normal) || !Number.isSafeInteger(actual)
          || normal < 0 || actual < 0) return undefined
      return when(facts.share, normal !== actual)
    }
    case 'D25': case 'D53': return facts.object && when(facts.object === 'point', true)
    case 'D26': case 'D54': return facts.object && when(facts.object === 'station', true)
    case 'D27':
      if (facts.exchange === undefined || !['260a','260b','260c'].includes(field ?? '')) return undefined
      return when(field === '260a' ? !facts.exchange : facts.exchange, true)
    case 'D32': return facts.observations && facts.observations > 1 && Number.isSafeInteger(facts.observations) ? 'R' : undefined
    case 'D33': case 'D45': return when(facts.volume, true)
    case 'D34': return facts.amountOnly === undefined ? undefined : when(!facts.amountOnly, true)
    case 'D35': return facts.dailySettled === false && facts.prodatRelated ? 'R' : undefined
    case 'D37': return facts.method === 'month' ? 'R' : facts.method === 'quarter' ? when(facts.reading, true) : undefined
    case 'D38': return when(facts.reading, facts.firstReading)
    case 'D40': return when(facts.amount, true)
    case 'D42': return when(facts.price, true)
    case 'D43': return when(facts.reading, true)
    case 'D44': return facts.reading === false ? 'X' : undefined // U 59 vs 96
    case 'D47': return when(facts.peak, true)
    case 'D48': return when(facts.peak, facts.timed)
    case 'D50': return facts.finalShare ? 'X' : undefined
    case 'D51': return facts.areas && when(facts.areas === 'single', true)
    case 'D52': return facts.areas && when(facts.areas === 'pair', true)
    // D55–65 refer to the current field in the same original IDE only.
    case 'D55': case 'D56': case 'D57': case 'D58': case 'D59': case 'D60':
    case 'D61': case 'D62': case 'D63': case 'D64': case 'D65': return when(facts.readableOriginal, true)
    case 'D66': return when(facts.documentCode, true)
    case 'D67': return when(facts.documentId, true)
    case 'D68': return when(facts.subordinate, true)
    case 'D69': return facts.error ? when(['41','42'].includes(facts.error), true) : undefined
    case 'D70': return when(facts.transactionIdentified, true)
    case 'D71':
      if (facts.positive === false) return when(facts.has209, true)
      if (!facts.positive || !facts.originalCode) return undefined
      if (facts.originalCode === 'Z13') return 'X'
      return facts.has209 ? 'R' : undefined // B.A209
    case 'D72': return facts.positive === true && !facts.has226 ? undefined
      : facts.positive === undefined ? undefined : when(facts.has226, true)
    case 'D73': return facts.error ? when(facts.error === '40', true) : undefined
    case 'D74': return facts.supportedFamily ? 'R' : undefined
    case 'D75': return when(facts.testTraffic, true)
    case 'D76': return when(facts.originalComponent, true)
    case 'D77': return facts.isContrl === undefined ? undefined : when(!facts.isContrl, true)
    default: return undefined
  }
}
