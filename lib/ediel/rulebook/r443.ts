import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { param } from '@/lib/ediel/rules/registry'
import { assertEdifactUnocSyntax3 } from '@/lib/ediel/core/edifactEncoding'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { z } from 'zod'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { faltkrav } from './faltkrav'
import { validProdatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { isProdatCalendarDate, isProdatCalendarMinute } from '@/lib/ediel/prodat/render/dates'
import { REPORTING_PURPOSES } from '@/lib/ediel/prodat/prodatReportingPermissionContext'

// Registered rule editions and the SHA-256 of each manifest. An edition stays registered as long
// as a saved review refers to it.
export const ruleManifests = {
  'R44.3': '8292f9c28a11147c4f065738df29f4d478a6516d7e3b252f83e3af840496310e',
  'R44.5.6': 'd139bf090d2c9c2527bc92e6d11871d81ce581d4dffaeb26da03a5712eeeb450',
} as const
export type RuleEdition = keyof typeof ruleManifests
/** Given to new reviews only. A saved review, open or decided, keeps the edition it was created with. */
export const activeRuleEdition: RuleEdition = 'R44.3'

// The comparisons below are written against R44.3, whichever edition is active.
// Offline comparison only. Positive results are neither dispatch nor disclosure grants.
export const manifest = ruleManifests['R44.3']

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

// Compare an already rendered, single-message test envelope. Does not verify payload semantics.
export function compareEnvelope(raw: string, t: Transaction, evidence: readonly Evidence[], now: string) {
  const { fields } = preflight(t, evidence, now)
  if (!fields) return false
  if (Buffer.byteLength(raw, 'utf8') > 256 * 1024 || !validateEdifactEnvelope(raw).ok) return false
  try {
    assertEdifactUnocSyntax3(raw)
  } catch {
    return false
  }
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
    version[3] === 'UN' && version[4] === (registeredAssociation('PRODAT', t.edition === 'P26' ? '26-A' : '27-A')) &&
    party('FR', fields.F207) && party('DO', fields.F208)
}

const intervalKeys = ['tenant','holder','point','purpose','series','direction','actor','channel','agreement','environment'] as const
type Interval = Record<typeof intervalKeys[number], string> & { recipient: string; start: string; end: string }
export type Grant = Interval & Pick<Evidence, 'source' | 'from' | 'until' | 'revoked'> & {
  kind: 'network' | 'onward'
}

// M07/M09: the metering interval and the time of access are independent.
export function intervalAccess(query: Interval, grants: readonly Grant[], now: string): boolean {
  try {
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
  } catch {
    return false
  }
}

// Keep the source precision without coupling this comparison to the billing layer.
function deadlineIso(due: Date, anchor: string) {
  const tail = /\.(\d{4,6})(?:Z|[+-]\d\d:\d\d)$/.exec(anchor)?.[1].slice(3) ?? ''
  return due.toISOString().replace(/Z$/, tail + 'Z')
}

// Accepted Z03L only. J01/T24 depends on a different event, and T05 on calendar evidence.
// The internal 31 December monitor is not evidence that J02/T25 is already effective.
export function switchTimeline(input: { received: string; available: string; accepted: boolean }) {
  const received = instant(input.received)
  const internalHours = param('Z04L-FRIST', 'enhet', received) === 'timmar'
    ? param('Z04L-FRIST', 'langd', received) : null
  return {
    KQ7: deadlineIso(addEdielAckDeadline(new Date(instant(input.available).epochMs)), input.available),
    internalHours,
    T25: input.accepted === true && stockholmDatum(received) >= '2027-01-01'
      ? deadlineIso(new Date(received.epochMs + 24 * 3600_000), input.received) : null,
    separateReview: ['T05', 'T24'],
  }
}

/**
 * J01/T24 from 2026-12-31: 24 elapsed hours from step 1.13, when the new supplier submits the
 * request, no pause. Null for an earlier switch. Our sending time is an estimate of that moment:
 * the Swedish anchor is not settled (VD01-113). The network's receipt starts T25 and KQ7, not T24.
 * The 24 hours cover steps 1.13-1.19 ((EU) 2026/855, table III.1, BD-03). The customer notice (1.16)
 * is conditional on technical possibility. The sources differ on whether 1.18 and 1.19 are done within
 * the 24 hours with future validity or on the switch day, so a later time there goes to a person.
 */
export function switchProcessLimit(started: string): string | null {
  const start = instant(started)
  return stockholmDatum(start) >= '2026-12-31' ? deadlineIso(new Date(start.epochMs + 24 * 3600_000), started) : null
}
