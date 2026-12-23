import { segmentComposite, segmentElementCount, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { PRODAT_26A_FIELD_MATRIX, canonicalProdat26AFieldRules } from './prodatFaltPlacering'
import { prodatRegisterGroups, prodatRegisterMessageSegments } from './prodatRegisterGroups'
import { prodatTokenFieldDiagnostic } from './prodatFieldDiagnostic'
import { prodatRegisterTokens, type ProdatRegisterSegment } from './prodatRegisterFields'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'

export type ProdatFreeTextField = '301' | '303'
export type ProdatFreeTextOccurrence = {
  raw: string
  segmentIndex: number
  field: ProdatFreeTextField | null
  /** The field that belongs at this place, also when the qualifier is another one. */
  place: ProdatFreeTextField | null
  /** Later-register common duplicates stay raw, never become semantic input. */
  semantic: boolean
  values: readonly string[]
  malformed: readonly string[]
}

/** The canonical matrix owns field identity and usage; this reader owns its
 * source-qualified FTX locator, not a second requirements table. */
export function prodatFreeTextField(fieldNumberOrKey: string): ProdatFreeTextField | null {
  const field = PRODAT_26A_FIELD_MATRIX.find(row => row.fieldNumber === fieldNumberOrKey || row.fieldKey === fieldNumberOrKey)
  return field?.fieldNumber === '301' || field?.fieldNumber === '303' ? field.fieldNumber : null
}

/** Select the first actual PRODAT before applying the existing message/register
 * owner. Other leading families and later messages are never FTX authority.
 * Header-free LIN fragments retain the existing scoped-reader behavior. */
function firstProdatFreeTextMessage(source: readonly ProdatRegisterSegment[], una: EdifactServiceStringAdvice): EdifactTokenizedSegment[] {
  const tokens = prodatRegisterTokens(source, una)
  const start = tokens.findIndex(token => token.tag === 'UNH' && segmentComposite(token, 2, una)[0] === 'PRODAT')
  return prodatRegisterMessageSegments(start < 0 ? tokens : tokens.slice(start), una)
}

/** P26.A r3 pp44/53: decode C108 once, after splitting released wire structure.
 * Raw segments are preserved independently; incoming business validation does
 * not promote these local construction findings to national APERAK errors. */
export function readProdatFreeText(source: readonly ProdatRegisterSegment[], una = parseUna(null), code?: string | null): ProdatFreeTextOccurrence[] {
  return inspectFreeText(source, una, code, false)
}

function inspectFreeText(source: readonly ProdatRegisterSegment[], una: EdifactServiceStringAdvice, code: string | null | undefined, outbound: boolean): ProdatFreeTextOccurrence[] {
  const tokens = firstProdatFreeTextMessage(source, una)
  const scope = new Map<EdifactTokenizedSegment, { field: ProdatFreeTextField; semantic: boolean; repeated: boolean }>()
  for (const token of tokens) {
    // FTX301 precedes SG4 NAD and SG8 LIN. A party's data is not header FTX.
    if (['NAD', 'LIN'].includes(token.tag)) break
    if (token.tag === 'FTX') scope.set(token, { field: '301', semantic: true, repeated: scope.size > 0 })
  }
  for (const group of prodatRegisterGroups(tokens, una, code).groups) {
    let seenText = false
    for (const token of group.segments.slice(1)) {
      // SG8 FTX follows its dates, before measurements/characteristics/parties.
      if (!['DTM', 'FTX'].includes(token.tag)) break
      if (token.tag === 'FTX') {
        scope.set(token, { field: '303', semantic: !group.validRegisterChain || group.registerPosition === 1, repeated: seenText })
        seenText = true
      }
    }
  }
  return tokens.filter(token => token.tag === 'FTX').map(token => {
    const own = scope.get(token), qualifier = segmentComposite(token, 1, una)
    const expected = own?.field === '301' ? 'AAI' : own?.field === '303' ? 'ACB' : null
    const field = expected !== null && qualifier.length === 1 && qualifier[0] === expected ? own!.field : null
    const values = segmentComposite(token, 4, una), malformed: string[] = []
    // P26 r4 / P27 r1 p.40. Count physical segments, not literals or inherited register data.
    if (outbound && own?.repeated) malformed.push('max_one_per_parent')
    if (!field) malformed.push('qualifier_or_scope')
    if (!values[0]?.trim()) malformed.push('first_literal_missing')
    if (values.length > 5) malformed.push('too_many_literals')
    if (values.some(value => [...value].length > 70)) malformed.push('literal_too_long')
    if ([2, 3, 5].some(index => segmentComposite(token, index, una).some(value => value !== '')) || segmentElementCount(token, una) > 5) malformed.push('unused_element_supplied')
    return { raw: token.raw, segmentIndex: token.index, field, place: own?.field ?? null, semantic: Boolean(own?.semantic), values, malformed }
  })
}

/** Called inside the existing first-register scopes. Qualifiers, another
 * object/message, and malformed empty text cannot manufacture field presence. */
export function prodatFreeTextPresent(field: ProdatFreeTextField, source: readonly ProdatRegisterSegment[], options: { una?: EdifactServiceStringAdvice; code?: string | null; forbidden?: boolean } = {}): boolean {
  return readProdatFreeText(source, options.una, options.code).some(entry => entry.field === field && entry.semantic && (options.forbidden || entry.malformed.length === 0))
}

/** Outbound conformance only. Appendix4 p119 requires incoming extra X/gray
 * text to be ignored for business rejection; no ERC41/42 mapping is created. */
export function validateProdatFreeText(input: { code: string; rawSegments: readonly ProdatRegisterSegment[]; una?: EdifactServiceStringAdvice }): EdielRulebookIssue[] {
  const rules = canonicalProdat26AFieldRules(input.code)
  return inspectFreeText(input.rawSegments, input.una ?? parseUna(null), input.code, true).flatMap((entry): EdielRulebookIssue[] => {
    const forbidden = entry.field && rules.some(rule => rule.fieldNumber === entry.field && ['forbidden', 'not_used'].includes(rule.requirement))
    if (!forbidden && !entry.malformed.length) return []
    const reason = [...entry.malformed, ...(forbidden ? ['field_unused_for_function'] : [])].join(', ')
    return [{ severity: 'error', blocking: true, code: 'PRODAT_FTX_SEND_CONFORMANCE', title: 'Ogiltig utgående PRODAT-fritext',
      description: `FTX segment ${entry.segmentIndex}: ${reason}.`, fieldPath: entry.field === '301' ? 'FTX[AAI]/C108' : entry.field === '303' ? 'SG8/FTX[ACB]/C108' : 'FTX',
      prodatDiagnostic: { kind: 'internal', sourceRule: 'PRODAT26A:P44/53:local-outbound-conformance', reason } }]
  })
}

/** GR.16, GR.17: a received free text that breaks the guide is an internal note, never an answer. */
export function receivedProdatFreeTextNotes(input: { code: string; rawSegments: readonly string[]; una?: EdifactServiceStringAdvice }): EdielRulebookIssue[] {
  const una = input.una ?? parseUna(null), rules = canonicalProdat26AFieldRules(input.code)
  const tokens = firstProdatFreeTextMessage(input.rawSegments, una)
  return inspectFreeText(input.rawSegments, una, input.code, true).flatMap((entry): EdielRulebookIssue[] => {
    const token = tokens.find(value => value.index === entry.segmentIndex)
    const rule = rules.find(value => value.fieldNumber === entry.place && !['forbidden', 'not_used'].includes(value.requirement))
    if (!token || !rule || !entry.semantic || !entry.malformed.length) return []
    return [{ severity: 'warning', blocking: false, code: 'FIELD_MATRIX_FIELD_FORMAT_INVALID', title: 'Fritext följer inte anvisningen',
      description: `FTX segment ${entry.segmentIndex}: ${entry.malformed.join(', ')}. Fältet kontrolleras inte vid mottagning och noteras bara internt.`,
      fieldPath: rule.segmentPath, prodatDiagnostic: prodatTokenFieldDiagnostic(rule.fieldNumber, { ...input, una }, token, 'PRODAT26A:P44/53') }]
  })
}

type WireInput = { environment?: string | null; raw_payload?: string | null; message_family?: string | null; message_code?: string | null }
/** Select actual wire family/code before stale row labels or format hints can
 * hide a PRODAT send. Unsupported/ambiguous messages retain their other gates. */
export function prodatFreeTextSendIssues(input: WireInput): EdielRulebookIssue[] {
  return wireIssues(input, 'first')
}

export function prodatInterchangeFreeTextSendIssues(input: WireInput): EdielRulebookIssue[] {
  return wireIssues(input, 'all')
}

function wireIssues(input: WireInput, scope: 'first' | 'all' | 'send'): EdielRulebookIssue[] {
  // Without UNA, only '+' introduces an EDIFACT data element. 'UNH;' is a
  // list column, not a header; its literal '?' must never reach this codec.
  // Keep UNA/custom alphabets and real malformed EDIFACT on the existing
  // tokenizer path, independently of row labels or alternate-format hints.
  if (!input.raw_payload || !/^(?:UNA(?:[^a-zA-Z0-9]|$)|(?:UNB|UNH|BGM|LIN|FTX)\+)/.test(input.raw_payload.trimStart())) return []
  const { segments, una } = tokenizeEdifact(input.raw_payload)
  // Reading is scoped to one message. Sending must check every PRODAT in the
  // interchange, keeping each BGM and each header/line occurrence independent.
  const starts = segments.flatMap((segment, index) => segment.tag === 'UNH' ? [index] : [])
  if (!starts.length && input.message_family === 'PRODAT') starts.push(0)
  const issues: EdielRulebookIssue[] = []
  let needsAgreement = false
  for (const [index, start] of starts.entries()) {
    const header = segments[start]
    if (header?.tag === 'UNH' && segmentComposite(header, 2, una)[0] !== 'PRODAT') continue
    const tokens = prodatRegisterMessageSegments(segments.slice(start, starts[index + 1]), una)
    const code = segmentComposite(tokens.find(token => token.tag === 'BGM'), 1, una)[0] || input.message_code || ''
    if (scope === 'send' && input.environment !== 'test' && tokens.some(token => token.tag === 'FTX')) {
      needsAgreement = true
    }
    const current = validateProdatFreeText({ code, rawSegments: tokens, una })
    if (scope === 'first') return current
    for (const issue of current) issues.push(issue)
  }
  // Svensk Elmarknadshandbok 26B p.194. No qualified text-specific agreement
  // source exists yet. Never infer one from a switch agreement or row metadata.
  if (!issues.length && needsAgreement) {
    throw new Error('PRODAT-fritext kräver en styrkt bilateral överenskommelse om fritext.')
  }
  return issues
}

/** Pure pre-I/O hold, independent of intentional-invalid labels and metadata. */
export function assertProdatFreeTextSendBoundary(input: WireInput): void {
  const issues = wireIssues(input, 'send')
  if (issues.length) throw new Error(issues.map(issue => `${issue.code}: ${issue.description}`).join(' | '))
}
