import { registeredAssociation } from './registeredAssociation'
import { parseEdifactTimezoneOffsetFromSegments } from '@/lib/ediel/utilts/timezone'
import { UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS } from '@/lib/ediel/utilts/headerIdentityGuide'
import {prodatSourceSubtypeRule, resolveProdatSourceSubtypeRequirement} from '@/lib/ediel/prodat/prodatSubtypeRequirement'
import {isProdatFieldInInapplicableParent} from '@/lib/ediel/prodat/prodatParentApplicability'
import {prodatEndUserWireSubtype} from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import {prodatProductMarket} from '@/lib/ediel/prodat/prodatProductMarket'
import { canonicalProdat26AFieldRules, prodatRegisterFieldScope } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { prodatFreeTextField, prodatFreeTextPresent } from '@/lib/ediel/prodat/prodatFreeText'
import {prodatComponentEvidence,type ProdatFailureEvidence} from '@/lib/ediel/prodat/prodatFailureEvidence'
import {prodatApplicationDiagnostic, prodatFieldDiagnostic, prodatLocalDiagnostic, prodatErrorOccurrence, type ProdatErrorOccurrence} from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterFieldState, prodatRegisterTokens } from '@/lib/ediel/prodat/prodatRegisterFields'
import { prodatRegisterGroups, prodatRegisterRuleScopes, prodatRegisterMessageSegments } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { PRODAT_GREY_FIELDS } from '@/lib/ediel/prodat/prodatGreyFields'
import { prodatDateExcludedBySubtype, prodatDateField, prodatDateIsInterval, prodatDateRuleScopes, prodatDateState, prodatDateValue, prodatDateSyntaxIssues } from '@/lib/ediel/prodat/prodatDateFields'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna } from '@/lib/ediel/core/una'
import { prodatPartyField, prodatPartyRuleScopes, prodatPartyState, prodatPartySegmentFromSource } from '@/lib/ediel/prodat/prodatPartyFields'
import { prodatDocumentField, prodatDocumentState, prodatDocumentValue } from '@/lib/ediel/prodat/prodatDocumentFields'
import { prodatReferenceField, prodatReferencePresent, prodatReferenceValues } from '@/lib/ediel/prodat/prodatReferenceFields'
import { prodatCharacteristicField, prodatCharacteristicPresent, prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import type { EdielRulebookIssue, EdielRulebookRequirement } from '@/lib/ediel/rulebook/rulebook'

export type RulebookFieldRule = {
  family: string
  code: string
  fieldNumber?: string
  scope?: 'header' | 'transaction' | 'observation'
  fieldKey: string
  label: string
  segmentPath: string | null
  requirement: EdielRulebookRequirement
  condition?: string | null
  allowedValues?: string[]
  errorCodeIfMissing?: string | null
  errorCodeIfInvalid?: string | null
  severity?: 'warning' | 'error'
  dependency?: {
    anySegmentPresent?: string[]
    allSegmentPresent?: string[]
  } | null
  source?: 'static' | 'registry'
}

export type ProdatIgnoredField = {
  fieldNumber: string
  sourceRule: 'PRODAT26A:P119' | '27.A:r1'
  occurrence: ProdatErrorOccurrence
}

export type FieldMatrixEvaluationInput = {
  /** P119 incoming exclusions are distinct from outgoing construction checks. */
  direction?: 'inbound' | 'outbound'
  onIgnoredField?: (field: ProdatIgnoredField) => void
  una?: EdifactServiceStringAdvice
  family?: string | null
  code?: string | null
  rawSegments?: readonly string[] | null
  applicationReference?: string | null
  expectedApplicationReference?: string | null
  mode?: 'send' | 'parse' | 'test'
  /** Bedömningstidpunkt för regelregistret (mottagningens tidpunkt). */
  bedomningstid?: string | null
  /** Oanvända fält vars medskickade värde registret säger ska ignoreras vid mottagning (T 24.A r7 §7.5). */
  ignoreradeExtraFalt?: readonly string[]
}

export function ignoredProdatFieldSource(association: string | undefined): ProdatIgnoredField['sourceRule'] {
  return association === registeredAssociation('PRODAT', '27-A') ? '27.A:r1' : 'PRODAT26A:P119'
}

/** Emit a projection of an existing field decision, never an independent rule. */
export function recordIgnoredProdatField(input: FieldMatrixEvaluationInput, fieldNumber: string | undefined, scopedSegments: readonly string[], scope?: ProdatErrorOccurrence['scope'], lineIndex?: number): void {
  if (input.direction !== 'inbound' || !fieldNumber || !input.onIgnoredField) return
  const physical = scopedSegments.length ? scopedSegments : lineIndex === undefined ? scopedSegments
    : prodatRegisterGroups(input.rawSegments ?? [], input.una, input.code).groups.find(group => group.lineIndex === lineIndex)?.segments.map(segment => segment.raw) ?? []
  const descriptor = canonicalProdat26AFieldRules(input.code ?? '').find(rule => rule.fieldNumber === fieldNumber)
  if (!descriptor || !fieldRulePresentInScope({...descriptor, requirement:'forbidden'}, {...input, rawSegments:physical})) return
  const occurrence = prodatErrorOccurrence(input, physical, scope ?? (prodatRegisterFieldScope(fieldNumber) === 'header' ? 'header' : prodatRegisterFieldScope(fieldNumber) === 'local' ? 'register' : 'object'), lineIndex)
  if (!occurrence) return
  const una = input.una ?? parseUna(null)
  const unh = prodatRegisterTokens(input.rawSegments ?? [], una).find(token => token.tag === 'UNH')
  input.onIgnoredField({fieldNumber, sourceRule: ignoredProdatFieldSource(segmentComposite(unh, 2, una)[4]), occurrence})
}

function normalize(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase()
}

function tags(rawSegments: readonly string[] | null | undefined): string[] {
  return (rawSegments ?? []).map((segment) => segment.split('+')[0]?.trim().toUpperCase() ?? '')
}

function hasPrefix(rawSegments: readonly string[] | null | undefined, prefix: string): boolean {
  const normalized = prefix.toUpperCase()
  return (rawSegments ?? []).some((segment) => segment.toUpperCase().startsWith(normalized))
}

function hasSegmentTag(rawSegments: readonly string[] | null | undefined, tag: string): boolean {
  const normalized = tag.toUpperCase()
  return (rawSegments ?? []).some((segment) => {
    const upper = segment.toUpperCase()
    return upper === normalized || upper.startsWith(`${normalized}+`)
  })
}

function first(rawSegments: readonly string[] | null | undefined, prefix: string): string | null {
  const normalized = prefix.toUpperCase()
  return (rawSegments ?? []).find((segment) => segment.toUpperCase().startsWith(normalized)) ?? null
}

function element(segment: string | null | undefined, index: number): string | null {
  const value = segment?.split('+')[index]?.trim() ?? ''
  return value.length > 0 ? value : null
}

function components(value: string | null | undefined): string[] {
  return String(value ?? '').split(':').map((part) => part.trim()).filter(Boolean)
}

function bgmCode(rawSegments: readonly string[] | null | undefined): string | null {
  const bgm = first(rawSegments, 'BGM+')
  return components(element(bgm, 1))[0]?.toUpperCase() ?? null
}

function hasCci(rawSegments: readonly string[] | null | undefined, qualifier: string): boolean {
  const expected = `CCI++${qualifier.toUpperCase()}`
  return (rawSegments ?? []).some((segment) => segment.toUpperCase() === expected || segment.toUpperCase().startsWith(`${expected}+`))
}

function hasCciWithFollowingCav(rawSegments: readonly string[] | null | undefined, qualifier: string): boolean {
  const segments = rawSegments ?? []
  const expected = `CCI++${qualifier.toUpperCase()}`
  const index = segments.findIndex((segment) => segment.toUpperCase() === expected || segment.toUpperCase().startsWith(`${expected}+`))
  if (index < 0) return false
  for (let cursor = index + 1; cursor < segments.length; cursor += 1) {
    const upper = segments[cursor]?.toUpperCase() ?? ''
    if (upper.startsWith('CCI+')) return false
    if (upper.startsWith('CAV+') && upper.length > 4) return true
  }
  return false
}

function valueAfterCci(rawSegments: readonly string[] | null | undefined, qualifier: string): string | null {
  const segments = rawSegments ?? []
  const expected = `CCI++${qualifier.toUpperCase()}`
  const index = segments.findIndex((segment) => segment.toUpperCase() === expected || segment.toUpperCase().startsWith(`${expected}+`))
  if (index < 0) return null
  for (let cursor = index + 1; cursor < segments.length; cursor += 1) {
    const upper = segments[cursor]?.toUpperCase() ?? ''
    if (upper.startsWith('CCI+')) return null
    if (upper.startsWith('CAV+')) return components(element(segments[cursor], 1))[0]?.toUpperCase() ?? null
  }
  return null
}

function ftxHasOk(rawSegments: readonly string[] | null | undefined): boolean {
  return (rawSegments ?? []).some((segment) => segment.toUpperCase().startsWith('FTX+') && segment.toUpperCase().includes('OK'))
}

function ercCodes(rawSegments: readonly string[] | null | undefined): string[] {
  return (rawSegments ?? [])
    .filter((segment) => segment.toUpperCase().startsWith('ERC+'))
    .map((segment) => components(element(segment, 1))[0]?.toUpperCase() ?? '')
    .filter(Boolean)
}

function hasAnyNad(rawSegments: readonly string[] | null | undefined, qualifier: string): boolean {
  return hasPrefix(rawSegments, `NAD+${qualifier.toUpperCase()}+`) || hasPrefix(rawSegments, `NAD+${qualifier.toUpperCase()}'`)
}

function issue(input: Omit<EdielRulebookIssue, 'blocking'>): EdielRulebookIssue {
  return { ...input, blocking: input.severity === 'error' }
}

function normalizeSegmentPath(path: string | null | undefined): string {
  return String(path ?? '').trim().toUpperCase()
}

function segmentPathAlternatives(path: string | null | undefined): string[] {
  return normalizeSegmentPath(path)
    .split(/[|,;]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function pathPresence(rawSegments: readonly string[] | null | undefined, path: string | null | undefined): boolean {
  const alternatives = segmentPathAlternatives(path)
  if (alternatives.length === 0) return false

  return alternatives.some((candidate) => {
    if (candidate.startsWith('CCI++')) {
      const qualifier = candidate.match(/^CCI\+\+([A-Z0-9]+)/)?.[1]
      return qualifier ? hasCci(rawSegments, qualifier) : false
    }

    if (candidate.includes('+')) {
      const prefix = candidate.includes('/') ? candidate.split('/')[0] : candidate
      if (!prefix) return false
      return (rawSegments ?? []).some((segment) => {
        const upper = segment.toUpperCase()
        return upper === prefix || upper.startsWith(`${prefix}+`) || upper.startsWith(`${prefix}:`)
      })
    }

    const tag = candidate.split('/')[0]
    return Boolean(tag && hasSegmentTag(rawSegments, tag))
  })
}

function firstValueForPath(rawSegments: readonly string[] | null | undefined, path: string | null | undefined): string | null {
  const candidate = segmentPathAlternatives(path)[0]
  if (!candidate) return null

  if (candidate.startsWith('CCI++')) {
    const qualifier = candidate.match(/^CCI\+\+([A-Z0-9]+)/)?.[1]
    return qualifier ? valueAfterCci(rawSegments, qualifier) : null
  }

  const prefix = candidate.includes('/') ? candidate.split('/')[0] : candidate
  const segment = first(rawSegments, prefix.includes('+') ? prefix : `${prefix}+`)
  if (!segment) return null
  return components(element(segment, 1))[0]?.toUpperCase() ?? null
}

// U25 pp50–54,62. Empty components retain their position. SG2 ends
// before IDE, so a transaction party cannot satisfy a header requirement.
function utiltsHeaderValue(rule: RulebookFieldRule, input: FieldMatrixEvaluationInput): string | undefined {
  if (rule.family !== 'UTILTS' || rule.scope !== 'header') return undefined
  const una = input.una ?? parseUna(null)
  const field = rule.fieldNumber
  let started = false
  for (const raw of input.rawSegments ?? []) {
    const tag = raw.split(una.dataElementSeparator, 1)[0].trim().toUpperCase()
    if (tag === 'IDE' || tag === 'UNT' || tag === 'UNZ' || (started && tag === 'UNH')) break
    if (tag === 'UNH') started = true
    const part = (element: number, component = 0) =>
      segmentComposite({ tag, raw, elements: [], index: 0 }, element, una)[component]?.trim() ?? ''
    if (tag === 'UNB' && field === '311') return part(7)
    if (tag === 'UNH' && field === '312') return part(2, 4)
    if (tag === 'BGM') {
      if (field === '202') return part(1)
      if (field === '203') return part(2)
      if (field === '204') return part(3)
      if (field === '313') return part(4)
    }
    if (tag === 'MKS' && field === '501') return part(1)
    if (tag === 'MKS' && field === '502') return part(2)
    if (tag === 'DTM' && field === '205' && part(1) === '137') return part(1, 1)
    if (tag === 'DTM' && field === '206' && part(1) === '735') {
      // Legacy segment arrays without UNA may already have decoded the positive sign.
      if (!input.una && raw.startsWith('DTM+735:+')) return parseEdifactTimezoneOffsetFromSegments([raw])?.raw ?? ''
      return part(1, 1)
    }
    if (tag === 'NAD') {
      const role = part(1)
      if ((field === '207' && role === 'MS') || (field === '208' && role === 'MR')) return part(2)
      if (field === '509' && UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS.ancillaryRoles.includes(role)) return role
    }
  }
  // Message fragments can be supplied separately from the decoded envelope.
  if (field === '311') return input.applicationReference?.trim() ?? ''
  return UTILTS_COMMON.some(row => row.fieldNumber === field) ? '' : undefined
}

function fieldValuesForRule(rule: RulebookFieldRule, input: FieldMatrixEvaluationInput): string[] {
  const header = utiltsHeaderValue(rule, input)
  if (header !== undefined) return header ? [normalize(header)] : []
  const rawSegments = input.rawSegments ?? []
  const date = normalize(rule.family) === 'PRODAT' ? prodatDateField(rule.fieldNumber ?? rule.fieldKey) : null
  if (date) { const value = prodatDateValue(date.fieldNumber, rawSegments, input.una); return value ? [value] : [] }
  const party = normalize(rule.family) === 'PRODAT' ? prodatPartyField(rule.fieldNumber ?? rule.fieldKey) : null
  if (party) return prodatPartyState(party.fieldNumber, rawSegments, input.una).values.map(normalize)
  const document = normalize(rule.family) === 'PRODAT' ? prodatDocumentField(rule.fieldNumber ?? rule.fieldKey) : null
  if (document) {
    const value = prodatDocumentValue(document.fieldNumber, rawSegments, input.una)
    // P26.A BGM/4343 is the literal AB/NA code. Do not turn a lowercase
    // source value into an accepted code while the ACK guard rejects it.
    return value ? [document.fieldNumber === '313' ? value : normalize(value)] : []
  }
  const reference = normalize(rule.family) === 'PRODAT' ? prodatReferenceField(rule.fieldNumber ?? rule.fieldKey) : null
  if (reference) return prodatReferenceValues(reference.fieldNumber, rawSegments, input.una).map(normalize)
  const characteristic = normalize(rule.family) === 'PRODAT' ? prodatCharacteristicField(rule.fieldNumber ?? rule.fieldKey) : null
  if (characteristic) return prodatCharacteristicValues(characteristic.fieldNumber, rawSegments, input.una).map(normalize)
  const value = (() => {
    switch (rule.fieldKey) {
      case 'application_reference':
        return input.applicationReference ?? null
      case 'message_code':
        return bgmCode(rawSegments)
      case 'association_assigned_code':
        return components(element(first(rawSegments, 'UNH+'), 2))[4] ?? null
      case 'document_identifier':
        return element(first(rawSegments, 'BGM+'), 2)
      case 'message_function':
        return element(first(rawSegments, 'BGM+'), 3)
      case 'request_acknowledgement':
        return element(first(rawSegments, 'BGM+'), 4)
      case 'phase_domain':
        return components(element(first(rawSegments, 'MKS+'), 2))[0] ?? null
      case 'reason_for_transaction':
        return valueAfterCci(rawSegments, 'Z13')
      case 'reporting_frequency':
        return valueAfterCci(rawSegments, 'Z12')
      case 'energy_product':
        return valueAfterCci(rawSegments, 'Z14')
      case 'installation_direction':
        return valueAfterCci(rawSegments, 'Z22')
      case 'permission_purpose':
        return valueAfterCci(rawSegments, 'Z24')
      case 'permission_status':
        return valueAfterCci(rawSegments, 'Z23')
      case 'permission_end_reason':
        return valueAfterCci(rawSegments, 'Z25')
      default:
        return firstValueForPath(rawSegments, rule.segmentPath)
    }
  })()

  return value ? [normalize(value)] : []
}

function dependencyApplies(rule: RulebookFieldRule, input: FieldMatrixEvaluationInput): boolean {
  if (rule.requirement !== 'dependent') return false
  const any = rule.dependency?.anySegmentPresent ?? []
  const all = rule.dependency?.allSegmentPresent ?? []
  if (any.length === 0 && all.length === 0) {
    return rule.source === 'registry' ? false : input.mode === 'send'
  }
  if (any.length > 0 && any.some((path) => pathPresence(input.rawSegments, path))) return true
  if (all.length > 0 && all.every((path) => pathPresence(input.rawSegments, path))) return true
  return false
}

const PRODAT_CODES = ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z08', 'Z09', 'Z10', 'Z13', 'Z14', 'Z15', 'Z18'] as const
const UTILTS_CODES = ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'ERR'] as const

const PRODAT_COMMON: RulebookFieldRule[] = [
  { family: 'PRODAT', code: '*', fieldKey: 'application_reference', label: 'Application Reference', segmentPath: 'UNB/S005/0026', requirement: 'required', errorCodeIfMissing: 'APPLICATION_REFERENCE_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'message_code', label: 'PRODAT-funktion', segmentPath: 'BGM/C002/1001', requirement: 'required', errorCodeIfMissing: 'BGM_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'sender_ediel_id', label: 'Avsändare Ediel-id', segmentPath: 'UNB/S002', requirement: 'required', errorCodeIfMissing: 'SENDER_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'receiver_ediel_id', label: 'Mottagare Ediel-id', segmentPath: 'UNB/S003', requirement: 'required', errorCodeIfMissing: 'RECEIVER_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'document_date', label: 'Dokumentdatum', segmentPath: 'DTM+137', requirement: 'required', errorCodeIfMissing: 'DOCUMENT_DATE_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'timezone', label: 'Tidszon', segmentPath: 'DTM+ZZZ', requirement: 'required', errorCodeIfMissing: 'TIMEZONE_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'party_fr', label: 'Avsändande part', segmentPath: 'NAD+FR', requirement: 'required', errorCodeIfMissing: 'NAD_FR_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'party_do', label: 'Mottagande part', segmentPath: 'NAD+DO', requirement: 'required', errorCodeIfMissing: 'NAD_DO_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'line_item', label: 'Transaktionsrad/anläggning', segmentPath: 'LIN', requirement: 'required', errorCodeIfMissing: 'LIN_MISSING' },
  { family: 'PRODAT', code: '*', fieldKey: 'line_reference', label: 'Ärende-/transaktionsreferens', segmentPath: 'RFF+LI', requirement: 'required', errorCodeIfMissing: 'RFF_LI_MISSING' },
]

const PRODAT_CODE_SPECIFIC: RulebookFieldRule[] = [
  { family: 'PRODAT', code: 'Z01', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z02', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z03', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z04', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z05', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z06', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z09', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z10', fieldKey: 'reason_for_transaction', label: 'Transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'agreement_reference', label: 'Referens till avtal/fullmakt', segmentPath: 'RFF+ANJ', requirement: 'required', errorCodeIfMissing: 'AGREEMENT_REFERENCE_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'reason_for_transaction', label: 'Tillståndsbegäran/transaktionstyp', segmentPath: 'CCI++Z13/CAV', requirement: 'required', errorCodeIfMissing: 'PRODAT_PERMISSION_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'reporting_frequency', label: 'Rapporteringsfrekvens', segmentPath: 'CCI++Z12/CAV', requirement: 'required', errorCodeIfMissing: 'REPORTING_FREQUENCY_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'energy_product', label: 'Energiprodukt', segmentPath: 'CCI++Z14/CAV', requirement: 'required', errorCodeIfMissing: 'ENERGY_PRODUCT_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'installation_direction', label: 'Riktning/typ av anläggning', segmentPath: 'CCI++Z22/CAV', requirement: 'required', errorCodeIfMissing: 'INSTALLATION_DIRECTION_MISSING' },
  { family: 'PRODAT', code: 'Z13', fieldKey: 'permission_purpose', label: 'Tillståndets syfte', segmentPath: 'CCI++Z24/CAV', requirement: 'required', errorCodeIfMissing: 'PERMISSION_PURPOSE_MISSING' },
  { family: 'PRODAT', code: 'Z14', fieldKey: 'permission_status', label: 'Tillståndets status', segmentPath: 'CCI++Z23/CAV', requirement: 'required', errorCodeIfMissing: 'PERMISSION_STATUS_MISSING' },
  { family: 'PRODAT', code: 'Z15', fieldKey: 'permission_status', label: 'Tillståndets status', segmentPath: 'CCI++Z23/CAV', requirement: 'required', errorCodeIfMissing: 'PERMISSION_STATUS_MISSING' },
  { family: 'PRODAT', code: 'Z15', fieldKey: 'permission_end_reason', label: 'Orsak till tillståndets upphörande', segmentPath: 'CCI++Z25/CAV', requirement: 'required', errorCodeIfMissing: 'PERMISSION_END_REASON_MISSING' },
  { family: 'PRODAT', code: 'Z18', fieldKey: 'permission_end_reason', label: 'Orsak till rapporteringens avslut', segmentPath: 'CCI++Z25/CAV', requirement: 'dependent', condition: 'Krävs när avslutsorsak finns i affärsflödet', errorCodeIfMissing: 'PERMISSION_END_REASON_MISSING', severity: 'warning' },
]

const UTILTS_COMMON: RulebookFieldRule[] = [
  { family: 'UTILTS', code: '*', fieldNumber: '311', scope: 'header', fieldKey: 'application_reference', label: 'Application Reference', segmentPath: 'UNB/0026', requirement: 'required', errorCodeIfMissing: 'APPLICATION_REFERENCE_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '312', scope: 'header', fieldKey: 'association_assigned_code', label: 'Association assigned code', segmentPath: 'UNH/S009/0057', requirement: 'required', allowedValues: ['E5SE5A'], errorCodeIfMissing: 'UTILTS_ASSOCIATION_MISSING', errorCodeIfInvalid: 'UTILTS_ASSOCIATION_INVALID' },
  { family: 'UTILTS', code: '*', fieldNumber: '202', scope: 'header', fieldKey: 'message_code', label: 'Document name code', segmentPath: 'BGM/C002/1001', requirement: 'required', allowedValues: [...UTILTS_CODES], errorCodeIfMissing: 'BGM_MISSING', errorCodeIfInvalid: 'UTILTS_CODE_NOT_ALLOWED' },
  { family: 'UTILTS', code: '*', fieldNumber: '203', scope: 'header', fieldKey: 'document_identifier', label: 'Document identifier', segmentPath: 'BGM/C106/1004', requirement: 'required', errorCodeIfMissing: 'UTILTS_DOCUMENT_IDENTIFIER_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '204', scope: 'header', fieldKey: 'message_function', label: 'Message function', segmentPath: 'BGM/1225', requirement: 'required', allowedValues: ['5', '9'], errorCodeIfMissing: 'UTILTS_MESSAGE_FUNCTION_MISSING', errorCodeIfInvalid: 'UTILTS_MESSAGE_FUNCTION_INVALID' },
  { family: 'UTILTS', code: '*', fieldNumber: '313', scope: 'header', fieldKey: 'request_acknowledgement', label: 'Request for acknowledgement', segmentPath: 'BGM/4343', requirement: 'required', allowedValues: ['AB', 'NA'], errorCodeIfMissing: 'UTILTS_ACK_REQUEST_MISSING', errorCodeIfInvalid: 'UTILTS_ACK_REQUEST_INVALID' },
  { family: 'UTILTS', code: '*', fieldNumber: '205', scope: 'header', fieldKey: 'document_date', label: 'Message date', segmentPath: 'DTM+137', requirement: 'required', errorCodeIfMissing: 'DOCUMENT_DATE_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '206', scope: 'header', fieldKey: 'timezone', label: 'Time zone', segmentPath: 'DTM+735', requirement: 'required', errorCodeIfMissing: 'TIMEZONE_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '501', scope: 'header', fieldKey: 'market', label: 'Market/Sector Area', segmentPath: 'MKS/7293', requirement: 'required', allowedValues: ['23', '27'], errorCodeIfMissing: 'MKS_MISSING', errorCodeIfInvalid: 'UTILTS_MARKET_INVALID' },
  { family: 'UTILTS', code: '*', fieldNumber: '502', scope: 'header', fieldKey: 'phase_domain', label: 'Phase/Domain', segmentPath: 'MKS/C332/3496', requirement: 'required', allowedValues: ['E02', 'E03', 'E04'], errorCodeIfMissing: 'UTILTS_PHASE_MISSING', errorCodeIfInvalid: 'UTILTS_PHASE_INVALID' },
  { family: 'UTILTS', code: '*', fieldNumber: '207', scope: 'header', fieldKey: 'sender_party', label: 'Sender', segmentPath: 'NAD+MS/C082/3039', requirement: 'required', errorCodeIfMissing: 'NAD_MS_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '208', scope: 'header', fieldKey: 'receiver_party', label: 'Recipient', segmentPath: 'NAD+MR/C082/3039', requirement: 'required', errorCodeIfMissing: 'NAD_MR_MISSING' },
  { family: 'UTILTS', code: '*', fieldNumber: '509', scope: 'header', fieldKey: 'ancillary_role', label: 'Ancillary Role', segmentPath: UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS.ancillaryRoles.map(role => 'NAD+' + role).join('|'), requirement: 'required', errorCodeIfMissing: 'UTILTS_ANCILLARY_ROLE_MISSING' },
]

type PlanningFieldDefinition = {
  fieldNumber: string
  fieldKey: string
  label: string
  segmentPath: string
}

const UTILTS_PLANNING_FIELDS: PlanningFieldDefinition[] = [
  { fieldNumber: '505', fieldKey: 'transaction_identity', label: 'Transaction id', segmentPath: 'IDE+24' },
  { fieldNumber: '209', fieldKey: 'metering_point', label: 'Metering point', segmentPath: 'LOC+172' },
  { fieldNumber: '260a', fieldKey: 'net_area', label: 'Metering grid area', segmentPath: 'LOC+239' },
  { fieldNumber: '262', fieldKey: 'balance_responsible', label: 'Balance responsible', segmentPath: 'NAD+DDK' },
  { fieldNumber: '510', fieldKey: 'balance_supplier', label: 'Balance supplier', segmentPath: 'NAD+DDQ' },
  { fieldNumber: '506', fieldKey: 'product_id', label: 'Product id', segmentPath: 'LIN/C212/7140' },
  { fieldNumber: '511', fieldKey: 'time_series_product', label: 'Time-series product', segmentPath: 'PIA+1' },
  { fieldNumber: '245', fieldKey: 'delivery_period', label: 'Delivery period', segmentPath: 'DTM+324' },
  { fieldNumber: '532', fieldKey: 'latest_update_date', label: 'Latest update date', segmentPath: 'DTM+368' },
  { fieldNumber: '508', fieldKey: 'resolution', label: 'Resolution', segmentPath: 'DTM+354' },
  { fieldNumber: '223', fieldKey: 'reason_for_transaction', label: 'Reason for transaction', segmentPath: 'STS+7' },
  { fieldNumber: '264', fieldKey: 'unit', label: 'Unit', segmentPath: 'MEA+AAZ' },
  { fieldNumber: '226', fieldKey: 'prodat_transaction_reference', label: 'PRODAT transaction reference', segmentPath: 'RFF+LI' },
  { fieldNumber: '254', fieldKey: 'settlement_method', label: 'Settlement method', segmentPath: 'CCI++E02/CAV' },
  { fieldNumber: '513', fieldKey: 'metering_point_type', label: 'Metering point type', segmentPath: 'CCI++E12/CAV' },
  { fieldNumber: '507a', fieldKey: 'default_metering_point_count', label: 'Default metering point count', segmentPath: 'CCI++Z01/CAV' },
  { fieldNumber: '514', fieldKey: 'observation_id', label: 'Observation id', segmentPath: 'SEQ/C286/1050' },
  { fieldNumber: '515', fieldKey: 'planned_periodic_quantity', label: 'Planned periodic quantity', segmentPath: 'QTY+135' },
  { fieldNumber: '520', fieldKey: 'quantity_quality', label: 'Quantity quality', segmentPath: 'STS+8' },
  { fieldNumber: '507b', fieldKey: 'diverging_metering_point_count', label: 'Diverging metering point count', segmentPath: 'CCI++Z01/CAV' },
]

const UTILTS_PLANNING_REQUIREMENTS = {
  S02: ['R', 'R', 'R', 'X', 'X', 'R', 'X', 'R', 'R', 'R', 'R', 'R', 'O', 'X', 'X', 'X', 'R', 'R', 'D', 'X'],
  S03: ['R', 'X', 'R', 'D', 'D', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'X', 'R', 'R', 'D', 'R', 'R', 'X', 'D'],
  S04: ['R', 'X', 'R', 'D', 'X', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'X', 'X', 'X', 'X', 'R', 'R', 'X', 'X'],
} as const

function planningRequirement(value: 'R' | 'D' | 'O' | 'X'): EdielRulebookRequirement {
  if (value === 'R') return 'required'
  if (value === 'D') return 'dependent'
  if (value === 'X') return 'forbidden'
  return 'optional'
}

const UTILTS_PLANNING_RULES: RulebookFieldRule[] = Object.entries(UTILTS_PLANNING_REQUIREMENTS).flatMap(([code, requirements]) =>
  UTILTS_PLANNING_FIELDS.map((field, index) => ({
    family: 'UTILTS',
    code,
    fieldNumber: field.fieldNumber,
    scope: 'transaction' as const,
    fieldKey: field.fieldKey,
    label: field.label,
    segmentPath: field.segmentPath,
    requirement: planningRequirement(requirements[index]!),
    condition: requirements[index] === 'D' ? '25-A-3 product-, actor- och transaktionsberoende regel' : null,
    errorCodeIfMissing: `UTILTS_FIELD_${field.fieldNumber.toUpperCase()}_MISSING`,
    errorCodeIfInvalid: requirements[index] === 'X' ? `UTILTS_FIELD_${field.fieldNumber.toUpperCase()}_FORBIDDEN` : null,
  })),
)

const UTILTS_CODE_SPECIFIC: RulebookFieldRule[] = [
  { family: 'UTILTS', code: 'E66', fieldKey: 'transaction_identity', label: 'Transaktionsidentitet', segmentPath: 'IDE+24', requirement: 'required', errorCodeIfMissing: 'IDE_24_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'metering_point', label: 'Mätpunkt', segmentPath: 'LOC+172', requirement: 'required', errorCodeIfMissing: 'LOC_172_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'net_area', label: 'Nätområde', segmentPath: 'LOC+239', requirement: 'required', errorCodeIfMissing: 'LOC_239_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'delivery_period', label: 'Leveransperiod', segmentPath: 'DTM+324', requirement: 'required', errorCodeIfMissing: 'DTM_324_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'registration_time', label: 'Registreringstidpunkt', segmentPath: 'DTM+597', requirement: 'dependent', condition: 'Krävs för E66-profiler där registreringstidpunkt ingår, särskilt kvart/tim.', errorCodeIfMissing: 'UTILTS_DTM_597_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'resolution', label: 'Tidsupplösning', segmentPath: 'DTM+354', requirement: 'required', errorCodeIfMissing: 'DTM_354_MISSING' },
  { family: 'UTILTS', code: 'E66', fieldKey: 'quantity', label: 'Mätvärde/energi', segmentPath: 'QTY', requirement: 'required', errorCodeIfMissing: 'QTY_MISSING' },
  { family: 'UTILTS', code: 'E31', fieldKey: 'transaction_identity', label: 'Transaktionsidentitet', segmentPath: 'IDE+24', requirement: 'required', errorCodeIfMissing: 'IDE_24_MISSING' },
  { family: 'UTILTS', code: 'E31', fieldKey: 'net_area', label: 'Nätområde', segmentPath: 'LOC+239', requirement: 'required', errorCodeIfMissing: 'LOC_239_MISSING' },
  { family: 'UTILTS', code: 'E31', fieldKey: 'quantity', label: 'Andelstal/aggregerat värde', segmentPath: 'QTY', requirement: 'required', errorCodeIfMissing: 'QTY_MISSING' },
  { family: 'UTILTS', code: 'S02', fieldKey: 'transaction_identity', label: 'Transaktionsidentitet', segmentPath: 'IDE+24', requirement: 'required', errorCodeIfMissing: 'IDE_24_MISSING' },
  { family: 'UTILTS', code: 'S03', fieldKey: 'transaction_identity', label: 'Transaktionsidentitet', segmentPath: 'IDE+24', requirement: 'required', errorCodeIfMissing: 'IDE_24_MISSING' },
  { family: 'UTILTS', code: 'S01', fieldKey: 'quantity', label: 'Avräkningsvärde', segmentPath: 'QTY', requirement: 'required', errorCodeIfMissing: 'QTY_MISSING' },
  { family: 'UTILTS', code: 'S04', fieldKey: 'quantity', label: 'Plan-/andelstal', segmentPath: 'QTY', requirement: 'required', errorCodeIfMissing: 'QTY_MISSING' },
]

const ACK_RULES: RulebookFieldRule[] = [
  { family: 'APERAK', code: 'APERAK', fieldKey: 'application_status', label: 'Applikationsstatus', segmentPath: 'ERC', requirement: 'required', errorCodeIfMissing: 'ERC_MISSING' },
  { family: 'APERAK', code: 'APERAK', fieldKey: 'application_text', label: 'Applikationstext', segmentPath: 'FTX', requirement: 'required', errorCodeIfMissing: 'FTX_MISSING' },
  { family: 'CONTRL', code: 'CONTRL', fieldKey: 'syntax_status', label: 'Syntaxstatus', segmentPath: 'UCI', requirement: 'required', errorCodeIfMissing: 'UCI_MISSING' },
  { family: 'UTILTS_ERR', code: 'UTILTS_ERR', fieldKey: 'error_message', label: 'UTILTS_ERR BGM', segmentPath: 'BGM+ERR', requirement: 'required', errorCodeIfMissing: 'UTILTS_ERR_BGM_MISSING' },
  { family: 'UTILTS_ERR', code: 'UTILTS_ERR', fieldKey: 'functional_status', label: 'Funktionsfel', segmentPath: 'STS+E01', requirement: 'required', errorCodeIfMissing: 'STS_E01_MISSING' },
  { family: 'UTILTS_ERR', code: 'UTILTS_ERR', fieldKey: 'source_reference', label: 'Referens till källmeddelande/transaktion', segmentPath: 'RFF', requirement: 'required', errorCodeIfMissing: 'RFF_MISSING' },
]

export const STATIC_FIELD_RULES: RulebookFieldRule[] = [
  ...PRODAT_COMMON,
  ...PRODAT_CODE_SPECIFIC,
  ...UTILTS_COMMON,
  ...UTILTS_PLANNING_RULES,
  ...UTILTS_CODE_SPECIFIC,
  ...ACK_RULES,
]

export function fieldRulesForMessage(family: string | null | undefined, code: string | null | undefined): RulebookFieldRule[] {
  const f = normalize(family)
  const c = normalize(code)
  return STATIC_FIELD_RULES.filter((rule) => rule.family === f && (rule.code === '*' || rule.code === c))
}

/** Resolve only mapped NAD rules; other rule families retain their own scope. */
function partyRoleForRule(rule: RulebookFieldRule) {
  if (normalize(rule.family) !== 'PRODAT') return null
  const groups = { END_USER_GROUP: 'UD', INSTALLATION_GROUP: 'IT', INVOICEE_GROUP: 'IV', party_fr: 'FR', party_do: 'DO' } as const
  return prodatPartyField(rule.fieldNumber ?? rule.fieldKey)?.partyQualifier
    ?? groups[(rule.fieldNumber ?? rule.fieldKey) as keyof typeof groups] ?? null
}

export function fieldRulePresent(rule: RulebookFieldRule, input: FieldMatrixEvaluationInput): boolean {
  const scopes = normalize(rule.family) === 'PRODAT' ? prodatRegisterRuleScopes(rule.fieldNumber ?? rule.fieldKey, input.rawSegments ?? [], input.una, input.code) : null
  if (!scopes) return fieldRulePresentInScope(rule, input)
  const values = scopes.map(scope => fieldRulePresentInScope(rule, { ...input, rawSegments: scope.map(row => row.raw) }))
  return ['forbidden', 'not_used'].includes(rule.requirement) ? values.some(Boolean) : values.every(Boolean)
}

function fieldRulePresentInScope(rule: RulebookFieldRule, input: FieldMatrixEvaluationInput): boolean {
  const header = utiltsHeaderValue(rule, input)
  if (header !== undefined) return Boolean(header)
  const rawSegments = input.rawSegments ?? []
  const applicationReference = input.applicationReference ?? null
  const freeText = normalize(rule.family) === 'PRODAT' ? prodatFreeTextField(rule.fieldNumber ?? rule.fieldKey) : null
  if (freeText) return prodatFreeTextPresent(freeText, rawSegments, { una: input.una, code: input.code, forbidden: ['forbidden', 'not_used'].includes(rule.requirement) })
  const register = normalize(rule.family) === 'PRODAT' ? prodatRegisterFieldState(rule.fieldNumber ?? rule.fieldKey, rawSegments, input.una) : null
  if (register) return ['forbidden','not_used'].includes(rule.requirement) ? register.present : Boolean(register.value) && !register.malformed
  const date = normalize(rule.family) === 'PRODAT' ? prodatDateField(rule.fieldNumber ?? rule.fieldKey) : null
  if (date) {
    const states = prodatDateRuleScopes(date.fieldNumber, rawSegments, input.una).map(scope => prodatDateState(date.fieldNumber, scope, input.una))
    return ['forbidden', 'not_used'].includes(rule.requirement) ? states.some(state => state.present) : states.every(state => Boolean(state.value))
  }
  const partyRole = partyRoleForRule(rule)
  if (partyRole) {
    const party = prodatPartyField(rule.fieldNumber ?? rule.fieldKey)
    const forbidden = rule.requirement === 'forbidden' || rule.requirement === 'not_used'
    const present = prodatPartyRuleScopes(partyRole, rawSegments, input.una).map(scope => {
      if (!party) return Boolean(prodatPartySegmentFromSource(partyRole, scope, input.una))
      const state = prodatPartyState(party.fieldNumber, scope, input.una)
      return forbidden ? state.present : Boolean(state.value)
    })
    return forbidden ? present.some(Boolean) : present.every(Boolean)
  }
  const document = normalize(rule.family) === 'PRODAT' ? prodatDocumentField(rule.fieldNumber ?? rule.fieldKey) : null
  if (document) {
    const state = prodatDocumentState(document.fieldNumber, rawSegments, input.una)
    return rule.requirement === 'forbidden' || rule.requirement === 'not_used' ? state.present : Boolean(state.value)
  }
  const reference = normalize(rule.family) === 'PRODAT' ? prodatReferenceField(rule.fieldNumber ?? rule.fieldKey) : null
  if (reference) return prodatReferencePresent(reference.fieldNumber, rawSegments, {
    una: input.una, forbidden: rule.requirement === 'forbidden' || rule.requirement === 'not_used',
  })
  const characteristic = normalize(rule.family) === 'PRODAT' ? prodatCharacteristicField(rule.fieldNumber ?? rule.fieldKey) : null
  if (characteristic) return prodatCharacteristicPresent(characteristic.fieldNumber, rawSegments, {
    una: input.una, forbidden: rule.requirement === 'forbidden' || rule.requirement === 'not_used',
  })

  // The canonical PRODAT 26-A matrix is field-level, while several rows share
  // the same EDIFACT segment. Segment-level presence therefore cannot be used
  // for those rows: a normal LIN does not imply a sub-line number, and the
  // mandatory NAD+FR party identity does not imply field 315 (organisation no).
  // Resolve the shared-segment cells explicitly before the generic field-key
  // switch so PRODAT names such as net_area also cannot collide with UTILTS.
  if (normalize(rule.family) === 'PRODAT' && rule.source === 'static') {
    const una = input.una ?? parseUna(null)
    const source = rawSegments.map((raw, index) => ({ raw, index, tag: raw.split(una.dataElementSeparator)[0].toUpperCase(), elements: [] }))
    switch (rule.fieldNumber) {
      case '312':
        return Boolean(segmentComposite(source.find(segment => segment.tag === 'UNH'), 2, una)[4]?.trim())
      default:
        break
    }
  }

  switch (rule.fieldKey) {
    case 'application_reference':
      return Boolean(applicationReference)
    case 'message_code':
      return Boolean(bgmCode(rawSegments))
    case 'association_assigned_code':
      return Boolean(components(element(first(rawSegments, 'UNH+'), 2))[4])
    case 'document_identifier':
      return Boolean(element(first(rawSegments, 'BGM+'), 2))
    case 'message_function':
      return Boolean(element(first(rawSegments, 'BGM+'), 3))
    case 'request_acknowledgement':
      return Boolean(element(first(rawSegments, 'BGM+'), 4))
    case 'phase_domain':
      return Boolean(components(element(first(rawSegments, 'MKS+'), 2))[0])
    case 'sender_ediel_id':
      return Boolean(element(first(rawSegments, 'UNB+'), 2))
    case 'receiver_ediel_id':
      return Boolean(element(first(rawSegments, 'UNB+'), 3))
    case 'document_date':
      return hasPrefix(rawSegments, 'DTM+137:')
    case 'timezone':
      return hasPrefix(rawSegments, 'DTM+ZZZ:') || hasPrefix(rawSegments, 'DTM+735:')
    case 'party_fr':
      return hasAnyNad(rawSegments, 'FR')
    case 'party_do':
      return hasAnyNad(rawSegments, 'DO')
    case 'line_item':
      return hasPrefix(rawSegments, 'LIN+')
    case 'line_reference':
      return hasPrefix(rawSegments, 'RFF+LI:')
    case 'reason_for_transaction':
      return hasCciWithFollowingCav(rawSegments, 'Z13')
    case 'agreement_reference':
      return hasPrefix(rawSegments, 'RFF+ANJ:')
    case 'reporting_frequency':
      return hasCciWithFollowingCav(rawSegments, 'Z12')
    case 'energy_product':
      return hasCciWithFollowingCav(rawSegments, 'Z14')
    case 'installation_direction':
      return hasCciWithFollowingCav(rawSegments, 'Z22')
    case 'permission_purpose':
      return hasCciWithFollowingCav(rawSegments, 'Z24')
    case 'permission_status':
      return hasCciWithFollowingCav(rawSegments, 'Z23')
    case 'permission_end_reason':
      return hasCciWithFollowingCav(rawSegments, 'Z25')
    case 'market':
      return hasPrefix(rawSegments, 'MKS+')
    case 'sender_party':
      return hasAnyNad(rawSegments, 'MS')
    case 'receiver_party':
      return hasAnyNad(rawSegments, 'MR')
    case 'transaction_identity':
      return hasPrefix(rawSegments, 'IDE+24')
    case 'metering_point':
      return hasPrefix(rawSegments, 'LOC+172')
    case 'net_area':
      return hasPrefix(rawSegments, 'LOC+239')
    case 'delivery_period':
      return hasPrefix(rawSegments, 'DTM+324:')
    case 'registration_time':
      return hasPrefix(rawSegments, 'DTM+597:')
    case 'resolution':
      return hasPrefix(rawSegments, 'DTM+354:')
    case 'quantity':
      return hasPrefix(rawSegments, 'QTY+')
    case 'application_status':
      return hasPrefix(rawSegments, 'ERC+')
    case 'application_text':
      return hasPrefix(rawSegments, 'FTX+')
    case 'syntax_status':
      return hasPrefix(rawSegments, 'UCI+')
    case 'error_message':
      return bgmCode(rawSegments) === 'ERR'
    case 'functional_status':
      return hasPrefix(rawSegments, 'STS+E01')
    case 'source_reference':
      return hasPrefix(rawSegments, 'RFF+')
    default:
      return pathPresence(rawSegments, rule.segmentPath)
  }
}

export function validateFieldMatrixPayload(
  input: FieldMatrixEvaluationInput,
  fieldRules?: readonly RulebookFieldRule[] | null
): EdielRulebookIssue[] {
  const family = normalize(input.family)
  const code = normalize(input.code)
  const rawSegments = input.rawSegments ?? []
  const issues: EdielRulebookIssue[] = []
  const rules = fieldRules ?? fieldRulesForMessage(family, code)

  const familyKnown = family === 'PRODAT' || family === 'UTILTS' || family === 'APERAK' || family === 'CONTRL' || family === 'UTILTS_ERR'
  if (!familyKnown) return issues

  if (family === 'PRODAT' && code && !(PRODAT_CODES as readonly string[]).includes(code)) {
    issues.push(issue({ severity: 'error', code: 'PRODAT_CODE_NOT_ALLOWED', title: 'PRODAT-kod saknar fältmatris', description: `${code} finns inte i PRODAT 26A-matrisen.`, fieldPath: 'BGM/C002/1001' }))
  }

  if (family === 'UTILTS' && code && !(UTILTS_CODES as readonly string[]).includes(code)) {
    issues.push(issue({ severity: 'error', code: 'UTILTS_CODE_NOT_ALLOWED', title: 'UTILTS-kod saknar profil', description: `${code} finns inte i UTILTS E5SE5A-profilerna.`, fieldPath: 'BGM/C002/1001' }))
  }

  if (family === 'PRODAT') {
    const { groups, problems } = prodatRegisterGroups(prodatRegisterMessageSegments(rawSegments, input.una), input.una, code)
    // R44.3 P121: an extra X field alone cannot trigger a negative APERAK.
    // Preserve malformed values, missing identities, repeated registers and the independent 323 hold.
    const unusedSequence = input.direction === 'inbound' && ['Z02', 'Z14', 'Z15'].includes(code) &&
      rules.some(rule => rule.fieldNumber === '258' && (rule.requirement === 'forbidden' || rule.requirement === 'not_used'))
    // Z14N excludes both 209 and 258. Only the extra C829 creates the derivative
    // identity requirement here. Never infer N from another LIN or a missing reason.
    const extraSequence = 'single_register_must_omit_C829'
    const identityRequired = 'register_requires_explicit_object_identity'
    const derivative = new Set<number>()
    const invalidLines = new Set<number>()
    for (const problem of problems) {
      if (problem.reason === extraSequence) continue
      const group = groups[problem.lineIndex]
      const reason = group?.segments.findIndex(token =>
        token.tag === 'CCI' && segmentComposite(token, 2, input.una)[0] === 'Z13')
      if (unusedSequence && code === 'Z14' && problem.reason === identityRequired &&
          group?.registerCount === 1 && segmentComposite(group.segments[0], 3, input.una).length === 1 && group.itemId === null &&
          reason >= 0 && segmentComposite(group.segments[reason + 1], 1, input.una)[0] === 'Z96' &&
          prodatEndUserWireSubtype(code, group.segments, input.una ?? parseUna(null)) === 'N') {
        derivative.add(problem.lineIndex)
      } else invalidLines.add(problem.lineIndex)
    }
    for (const problem of problems) {
      // A malformed C829 on Z14N is as unused as a correct one, so it does not ask for an installation either (GR.15).
      if (unusedSequence && (problem.reason === extraSequence ? !invalidLines.has(problem.lineIndex)
          : problem.reason === identityRequired && derivative.has(problem.lineIndex)
            && problems.every(other => other.lineIndex !== problem.lineIndex || other.fieldNumber === '258' || other === problem))) {
        // The normal forbidden-field branch below records the exact ignored occurrence.
        continue
      }
      // Ett medskickat C829 i ett meddelande där 258 inte används ignoreras vid mottagning (registerregel, T 24.A r7 §7.5).
      if (input.direction === 'inbound' && problem.reason === 'single_register_must_omit_C829' && input.ignoreradeExtraFalt?.includes(problem.fieldNumber)) {
        recordIgnoredProdatField(input, problem.fieldNumber, [], 'register', problem.lineIndex)
        continue
      }
      const rule = rules.find(rule => rule.fieldNumber === problem.fieldNumber)
      // GR.15: outside Z04, Z06 and Z10 a repeated identity is no register number error. The guide
      // names no response for it, so a received message is held for review instead of rejected.
      const repeatedObject = input.direction === 'inbound' && problem.fieldNumber === '258'
        && !['Z04','Z06','Z10'].includes(code) && (groups[problem.lineIndex]?.registerCount ?? 1) > 1
      if (rule) issues.push(issue({scope:'prodat_register', severity:'error', code:'PRODAT_REGISTER_STRUCTURE_INVALID', title:'Ogiltig PRODAT-registerstruktur',
        prodatDiagnostic: repeatedObject ? prodatLocalDiagnostic('internal', 'PRODAT26A:P47/114–116', 'The same object identity is repeated in a message without registers') : prodatFieldDiagnostic(problem.fieldNumber, prodatRegisterFieldState(problem.fieldNumber, prodatRegisterGroups(prodatRegisterMessageSegments(rawSegments,input.una),input.una,code).groups[problem.lineIndex]?.segments ?? [],input.una)?.present ? 'invalid' : 'missing', input, [], 'PRODAT26A:P47/114–116', problem.lineIndex),
        description:`Fält ${problem.fieldNumber}, LIN ${problem.lineIndex + 1}: ${problem.reason} (P26.A s.47,114–116).`, fieldPath:rule.segmentPath}))
    }
    // Scope errors cannot disappear just because an optional field is sought
    // in its correct scope. Only evaluate fields present in the selected rules.
    for (const failure of prodatDateSyntaxIssues(rawSegments, input.una).filter(value => value.kind === 'scope')) {
      const rule = rules.find(value => value.fieldNumber === failure.fieldNumber)
      if (rule) issues.push(issue({ severity: 'error', code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_FORMAT_INVALID',
        prodatDiagnostic: prodatFieldDiagnostic(rule.fieldNumber,'invalid',input,[],'PRODAT26A:P43/49–52',undefined,'header'),
        title: `${rule.label} finns i fel segmentgrupp`, description: 'DTM måste tillhöra sitt eget meddelandehuvud eller LIN-objekt enligt P26.A s.43,49–52.', fieldPath: rule.segmentPath }))
    }
  }

  for (const baseRule of rules) {
    const role = partyRoleForRule(baseRule)
    const date = family === 'PRODAT' ? prodatDateField(baseRule.fieldNumber ?? baseRule.fieldKey) : null
    const registerScopes = family === 'PRODAT' ? prodatRegisterRuleScopes(baseRule.fieldNumber ?? baseRule.fieldKey, rawSegments, input.una, code) : null
    const scopes = registerScopes ? registerScopes.map(scope => scope.map(row => row.raw))
      : role ? prodatPartyRuleScopes(role, rawSegments, input.una).map(scope => scope.map(row => row.raw))
      : date ? prodatDateRuleScopes(date.fieldNumber, rawSegments, input.una).map(scope => scope.map(row => row.raw)) : [rawSegments]
    for (const scopedSegments of scopes) {
      // Read field223 only from this LIN object. A renderer's omission is not
      // validation: an explicitly supplied inapplicable date must be rejected.
      const excludedDate = date?.dateScope === 'line' && prodatCharacteristicValues('223', scopedSegments, input.una)
        .some(reason => prodatDateExcludedBySubtype(code, reason, date.fieldNumber))
      const sourceSubtype = family === 'PRODAT' && input.direction === 'inbound'
        ? prodatEndUserWireSubtype(code, prodatRegisterTokens(scopedSegments, input.una), input.una ?? parseUna(null)) : null
      const sourceRequirement = sourceSubtype && prodatSourceSubtypeRule(code, baseRule.fieldNumber ?? '')
        ? resolveProdatSourceSubtypeRequirement({messageCode:code, fieldNumber:baseRule.fieldNumber ?? '', subtype:sourceSubtype, market:prodatProductMarket(input)}) : null
      const inactiveParent = sourceSubtype && isProdatFieldInInapplicableParent({messageCode:code,subtype:sourceSubtype,fieldNumber:baseRule.fieldNumber})
      const rule: RulebookFieldRule = excludedDate || inactiveParent || sourceRequirement === 'forbidden'
        ? { ...baseRule, requirement:'forbidden' }
        : family === 'PRODAT' && code === 'Z14' && input.direction === 'inbound' && sourceRequirement === 'required'
          ? { ...baseRule, requirement:'required' } : baseRule
      const scopedInput = { ...input, rawSegments: scopedSegments }
      const emit = (finding: Omit<EdielRulebookIssue, 'blocking'>, kind: 'missing' | 'invalid' = 'invalid',failureEvidence?:ProdatFailureEvidence) => issues.push(issue({...finding, ...(family === 'PRODAT' ? {prodatDiagnostic:prodatFieldDiagnostic(rule.fieldNumber,kind,input,scopedSegments,`PRODAT26A:§2.2:${code}:${rule.fieldNumber}`,undefined,undefined,failureEvidence)} : {})}))
      // P26.A r3 p119: resolve national applicability BEFORE reading contents.
      // Full syntax remains an earlier gate; gray dates retain their separately
      // prescribed format check. No negative APERAK merely for extra X/D-false.
      if (family === 'PRODAT' && input.direction === 'inbound'
        && (rule.requirement === 'forbidden' || rule.requirement === 'not_used')) {
        recordIgnoredProdatField(input, rule.fieldNumber, scopedSegments)
        const ignoredDate = date ? prodatDateState(date.fieldNumber, scopedSegments, input.una) : null
        if (ignoredDate?.malformed) emit({severity:'error',code:rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_FORMAT_INVALID',
          title:`${rule.label} har ogiltigt datum eller format`,
          description:`${rule.segmentPath}: kontrollera C507-format och kalender enligt P26.A s.43,49–52 och bilaga4 s.119.`,fieldPath:rule.segmentPath})
        continue
      }
      const present = fieldRulePresentInScope(rule, scopedInput)
      if (rule.requirement === 'forbidden' || rule.requirement === 'not_used') {
        if (!present) continue
        emit({
          severity: 'error',
          code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT',
          title: `${rule.label} får inte skickas`,
          description: excludedDate
            ? `${rule.segmentPath ?? rule.fieldKey} får inte skickas för objektets transaktionstyp i ${family} ${code} enligt P26.A §2.2.`
            : `${rule.segmentPath ?? rule.fieldKey} är markerat som - för ${family} ${code} och blockeras.`,
          fieldPath: rule.segmentPath,
        })
        continue
      }

      const registerState = family === 'PRODAT' ? prodatRegisterFieldState(rule.fieldNumber ?? rule.fieldKey, scopedSegments, input.una) : null
      if (registerState?.malformed) {
        // Saknat anläggnings-id i obligatoriskt 209 har en egen felkod även när kodlistan finns kvar.
        const saknas = input.direction === 'inbound' && ['Z02','Z04','Z05','Z15'].includes(code) && rule.fieldNumber === '209' && rule.requirement === 'required' && !registerState.value
        emit(saknas
          ? {severity:'error',code:rule.errorCodeIfMissing ?? 'FIELD_MATRIX_REQUIRED_FIELD_MISSING',title:`${rule.label} saknas`,
            description:`${rule.segmentPath ?? rule.fieldKey} saknar värde i C212/7140 (P26.A §2.2 s.17, §3.3 s.93).`,fieldPath:rule.segmentPath}
          : {severity:'error',code:rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_FORMAT_INVALID',title:`${rule.label} har ogiltig registerstruktur`,
            description:'Kontrollera LIN/C829, QTY/C186 och registerlokala CCI/CAV enligt P26.A s.47,54–58,67,114–116.',fieldPath:rule.segmentPath},saknas?'missing':'invalid')
        continue
      }
      const dateState = date ? prodatDateState(date.fieldNumber, scopedSegments, input.una) : null
      if (dateState?.malformed && input.direction === 'inbound' && rule.fieldNumber === '327' && prodatDateIsInterval('327', scopedSegments, input.una)) {
        // R5.22: a period where field 327 expects one point in time is application error 40/109.
        issues.push(issue({ severity: 'error', code: 'PRODAT_PERIOD_WHERE_POINT_EXPECTED', title: `${rule.label} anger en period`,
          description: `${rule.segmentPath}: en period anges där en tidpunkt förväntas (P26.A §3.3).`, fieldPath: rule.segmentPath,
          prodatDiagnostic: prodatApplicationDiagnostic('109', input, scopedSegments, `PRODAT26A:§3.3:${code}:327`) }))
        continue
      }
      if (dateState?.malformed) {
        emit({ severity: 'error', code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_FORMAT_INVALID',
          title: `${rule.label} har ogiltigt datum eller format`,
          description: `${rule.segmentPath}: kontrollera C507, format, kalender, tidszon och entydighet enligt P26.A s.43,49–52.`, fieldPath: rule.segmentPath })
        continue
      }
      const party = family === 'PRODAT' ? prodatPartyField(rule.fieldNumber ?? rule.fieldKey) : null
      const partyState = party ? prodatPartyState(party.fieldNumber, scopedSegments, input.una) : null
      // Z13 checks each UD in this LIN. Keep each diagnostic tied to its own
      // C082 without changing the customer chosen by the business flow.
      const customers = party?.fieldNumber === '227' && code === 'Z13'
        && prodatPartySegmentFromSource('UD', scopedSegments, input.una)
        ? prodatPartyRuleScopes('UD', scopedSegments, input.una)[0]?.filter(row => {
          if (row.tag !== 'NAD') return false
          const role = segmentComposite(row, 1, input.una)
          return role.length === 1 && role[0]?.trim() === 'UD'
        })
        : undefined
      let invalidParty = false
      if (party && partyState) for (const [index, row] of (customers?.length ? customers : [null]).entries()) {
        const state = row && index > 0 ? prodatPartyState(party.fieldNumber, [row], input.una) : partyState
        const components = row ? segmentComposite(row, 2, input.una) : []
        const forbiddenDateOfBirth = components[1]?.trim() === '1'
        const invalidPostcode = input.direction === 'outbound' && party.fieldNumber === '235' && state.present &&
          /\s/.test(segmentComposite(prodatPartySegmentFromSource('IT', scopedSegments, input.una), 8, input.una)[0])
        if (!invalidPostcode && !state.malformed && !state.tooLong && !forbiddenDateOfBirth) continue
        invalidParty = true
        const evidence = row && forbiddenDateOfBirth
          ? prodatComponentEvidence(row.raw, 'NAD/C082', components, !state.malformed && !state.tooLong ? [1] : undefined)
          : row ? state.failureEvidence : undefined
        emit({
          severity: rule.severity ?? 'error',
          code: rule.errorCodeIfInvalid ?? (state.tooLong ? 'FIELD_MATRIX_FIELD_LENGTH_INVALID' : 'FIELD_MATRIX_FIELD_FORMAT_INVALID'),
          title: `${rule.label} följer inte NAD-fältets struktur`,
          description: `${rule.segmentPath}: kontrollera komponent, kodlista, längd och part enligt PRODAT 26.A s.45–46,79–83.`,
          fieldPath: rule.segmentPath,
        }, 'invalid', evidence)
      }
      if (invalidParty) continue
      const document = family === 'PRODAT' ? prodatDocumentField(rule.fieldNumber ?? rule.fieldKey) : null
      const documentState = document ? prodatDocumentState(document.fieldNumber, scopedSegments, input.una) : null
      if (documentState?.malformed) {
        emit({
          severity: rule.severity ?? 'error',
          code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_FORMAT_INVALID',
          title: `${rule.label} har fel struktur`,
          description: `${rule.segmentPath} följer inte dokumentets element-/komponentstruktur (PRODAT 26.A s.42).`,
          fieldPath: rule.segmentPath,
        })
        continue
      }
      if (document?.fieldNumber === '203' && documentState?.value && documentState.value.length > 35) {
        emit({
          severity: rule.severity ?? 'error',
          code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_FIELD_LENGTH_INVALID',
          title: `${rule.label} är för långt`,
          description: 'PRODAT BGM/1004 är an..35 (26.A s.42); escapetecken räknas inte dubbelt.',
          fieldPath: rule.segmentPath,
        })
        continue
      }
      const requiredByDependency = dependencyApplies(rule, scopedInput)
      const shouldEvaluate = rule.requirement === 'required' || requiredByDependency
        || (rule.requirement === 'optional' && Boolean(documentState?.present))
        || Boolean(partyState?.present) || Boolean(dateState?.present)
      if (!shouldEvaluate) {
        // GR.01–GR.22: a grey field that was sent but cannot be read is noted, never answered.
        if (family === 'PRODAT' && input.direction === 'inbound' && !present && PRODAT_GREY_FIELDS.has(rule.fieldNumber ?? '')
          && fieldRulePresentInScope({ ...rule, requirement: 'forbidden' }, scopedInput)) emit({
          severity: 'warning',
          code: 'FIELD_MATRIX_FIELD_FORMAT_INVALID',
          title: `${rule.label} kan inte läsas`,
          description: `${rule.segmentPath ?? rule.fieldKey} saknar giltigt innehåll. Fältet kontrolleras inte vid mottagning och noteras bara internt.`,
          fieldPath: rule.segmentPath,
        })
        continue
      }
      if (!present) {
        const severity = rule.severity ?? (requiredByDependency ? 'error' : rule.requirement === 'dependent' ? 'warning' : 'error')
        emit({
          severity,
          code: rule.errorCodeIfMissing ?? 'FIELD_MATRIX_REQUIRED_FIELD_MISSING',
          title: `${rule.label} saknas`,
          description: `${rule.segmentPath ?? rule.fieldKey} krävs för ${family} ${code}${rule.condition ? ` (${rule.condition})` : ''}.`,
          fieldPath: rule.segmentPath,
        }, 'missing')
        continue
      }

      const allowedValues = (rule.allowedValues ?? []).map(normalize).filter(Boolean)
      if (allowedValues.length === 0) continue
      const actualValues = fieldValuesForRule(rule, scopedInput)
      if (actualValues.length === 0 || actualValues.some((value) => !allowedValues.includes(value))) {
        emit({
          severity: rule.severity ?? 'error',
          code: rule.errorCodeIfInvalid ?? 'FIELD_MATRIX_CODE_LIST_INVALID',
          title: `${rule.label} har otillåtet värde`,
          description: `${rule.segmentPath ?? rule.fieldKey} måste vara ett av ${allowedValues.join(', ')}.`,
          fieldPath: rule.segmentPath,
        })
      }
    }
  }

  if (family === 'PRODAT') {
    const bgm = prodatDocumentValue('202', rawSegments, input.una)?.toUpperCase() ?? null
    if (bgm && /^Z\d{2}[A-Z]+$/.test(bgm)) {
      issues.push(issue({ severity: 'error', prodatDiagnostic:prodatFieldDiagnostic('202','invalid',input,rawSegments,'PRODAT26A:P42'), code: 'PRODAT_COMPOSITE_BGM_CODE', title: 'Fel PRODAT BGM', description: 'BGM ska vara huvudfunktion, t.ex. Z13. Undertyp/status ska ligga i CCI/CAV.', fieldPath: 'BGM/C002/1001' }))
    }
    if (input.expectedApplicationReference && input.applicationReference && normalize(input.expectedApplicationReference) !== normalize(input.applicationReference)) {
      issues.push(issue({ severity: 'error', code: 'APPLICATION_REFERENCE_MISMATCH', title: 'Fel Application Reference', description: `${code} ska använda ${input.expectedApplicationReference}, men payload har ${input.applicationReference}.`, fieldPath: 'UNB/S005/0026' }))
    }
  }

  if (family === 'APERAK') {
    const ercs = ercCodes(rawSegments)
    if (ercs.includes('100') && !ftxHasOk(rawSegments)) {
      issues.push(issue({ severity: 'error', code: 'APERAK_POSITIVE_OK_MISSING', title: 'Positiv APERAK saknar OK', description: 'APERAK med ERC+100 ska ha FTX-text OK.', fieldPath: 'FTX' }))
    }
    if (ercs.some((erc) => erc !== '100') && !hasPrefix(rawSegments, 'FTX+')) {
      issues.push(issue({ severity: 'error', code: 'APERAK_NEGATIVE_FTX_MISSING', title: 'Negativ APERAK saknar FTX', description: 'Varje negativ APERAK måste innehålla kort mottagarvänlig feltext.', fieldPath: 'ERC/FTX' }))
    }
  }

  if (family === 'CONTRL' && hasPrefix(rawSegments, 'BGM+')) {
    issues.push(issue({ severity: 'error', code: 'CONTRL_MUST_NOT_HAVE_BGM', title: 'CONTRL innehåller BGM', description: 'CONTRL är syntaxkvittens och ska inte innehålla BGM.', fieldPath: 'BGM' }))
  }

  if (family === 'UTILTS_ERR' && bgmCode(rawSegments) !== 'ERR') {
    issues.push(issue({ severity: 'error', code: 'UTILTS_ERR_BGM_NOT_ERR', title: 'UTILTS_ERR ska ha BGM+ERR', description: 'Funktionsfel i UTILTS ska byggas som UTILTS med BGM+ERR.', fieldPath: 'BGM' }))
  }

  const tagList = tags(rawSegments)
  if (input.mode === 'send' && tagList.includes('UNB') && tagList.includes('UNH')) {
    const unbIndex = tagList.indexOf('UNB')
    const unhIndex = tagList.indexOf('UNH')
    if (unhIndex < unbIndex) {
      issues.push(issue({ severity: 'error', code: 'SEGMENT_ORDER_UNH_BEFORE_UNB', title: 'Fel segmentordning', description: 'UNB ska komma före UNH.', fieldPath: 'UNB/UNH' }))
    }
  }

  return issues
}
