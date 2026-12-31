import { prodatSemanticMessageSegments } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { prodatRegisterGroups, type ProdatRegisterGroup } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { prodatDateValuesByQualifier } from '@/lib/ediel/prodat/prodatDateFields'
import { prodatDocumentSegment, prodatDocumentValue } from '@/lib/ediel/prodat/prodatDocumentFields'
import { prodatReferenceEntries } from '@/lib/ediel/prodat/prodatReferenceFields'
import { prodatCharacteristicCodes } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { canonicalUtiltsTransactions, type CanonicalUtiltsTransaction } from '@/lib/ediel/utilts/canonicalObservationScope'
import {
  observeCompletedEdifactSegments,
  segmentComposite,
  segmentSourceSpan,
  tokenizeEdifact,
  type EdifactTokenizedSegment,
} from '@/lib/ediel/core/edifactTokenizer'
import { DEFAULT_UNA, parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'

export type CanonicalEdifactLineGroup = Partial<Omit<ProdatRegisterGroup, 'lineIndex' | 'lineNumber' | 'itemId' | 'segments'>> & {
  lineIndex: number
  lineNumber: string | null
  itemId: string | null
  segments: EdifactTokenizedSegment[]
  references: Record<string, string[]>
  cciCavCodes: Record<string, string[]>
}

export type CanonicalEdifactMessage = {
  messageIndex: number
  segments: EdifactTokenizedSegment[]
  family: string | null
  messageReference: string | null
  messageCode: string | null
  documentReference: string | null
  lineGroups: CanonicalEdifactLineGroup[]
  /** Actual UTILTS wire occurrences only; no inferred inventory or validity. */
  utiltsTransactions?: CanonicalUtiltsTransaction[]
}

export type CanonicalEdifactAst = {
  una: EdifactServiceStringAdvice
  segments: EdifactTokenizedSegment[]
  messages: CanonicalEdifactMessage[]
  senderEdielId: string | null
  receiverEdielId: string | null
  interchangeReference: string | null
  applicationReference: string | null
  scalarTokens: Set<string>
}

function clean(value: string | null | undefined): string | null {
  const trimmed = String(value ?? '').trim()
  return trimmed ? trimmed : null
}

function normalizedMimeText(value: string): string {
  return value
    .replace(/=\r?\n/g, '')
    .replace(/=27/gi, "'")
    .replace(/=2B/gi, '+')
    .replace(/=3A/gi, ':')
    .replace(/=0D=0A/gi, '\n')
}

function interchangeStart(source: string): number {
  for (const marker of source.matchAll(/\b(?:UNA|UNB)/gi)) {
    const start = marker.index
    if (marker[0].toUpperCase() === 'UNB') {
      const syntaxPrefix = source.slice(start + 3, start + 11)
      // A non-default delimiter with a physical syntax composite still marks
      // a source to preserve. The syntax validator owns the actual delimiters.
      if (syntaxPrefix[0] === DEFAULT_UNA.dataElementSeparator
        || /^[\p{P}\p{S}]UNO[A-Z][\p{P}\p{S}]\d(?=$|[\p{P}\p{S}\s])/iu.test(syntaxPrefix)) return start
      continue
    }

    const adviceEnd = start + DEFAULT_UNA.raw.length
    const advice = source.slice(start, adviceEnd)
    if (advice.length !== DEFAULT_UNA.raw.length) continue
    const following = source.slice(adviceEnd).trimStart()
    // Only the repetition position may be a space. Padding after a plain
    // UNA label is not evidence of advice preceding the actual UNB.
    const hasServiceCharacters = /^[\p{P}\p{S}]{4}[\p{P}\p{S} ][\p{P}\p{S}]$/u.test(advice.slice(3))
    if (!following && hasServiceCharacters) return start
    if (!/^UNB(?=$|[\p{P}\p{S}\s])/iu.test(following)) continue
    // Keep real advice with a conflicting UNB separator for syntax review.
    const declaredSeparator = parseUna(advice).dataElementSeparator
    if (hasServiceCharacters
      || (following[3] === declaredSeparator && /^[\p{P}\p{S}]$/u.test(declaredSeparator))) return start
  }
  return -1
}

function trimInterchangePostamble(payload: string): string {
  let trailerEnd: number | undefined
  try {
    const trailer = observeCompletedEdifactSegments(payload).segments.findLast(segment => segment.tag === 'UNZ')
    trailerEnd = trailer ? segmentSourceSpan(trailer)?.endOffset : undefined
  } catch {
    // Preserve malformed wire for the ordinary syntax decision.
    return payload
  }
  if (trailerEnd === undefined) return payload

  const end = trailerEnd + 1
  // A later envelope, including an unfinished one, belongs to syntax handling.
  return interchangeStart(payload.slice(end)) >= 0 ? payload : payload.slice(0, end)
}

/**
 * Sole EDIFACT payload extractor for text/mail surfaces.
 * Extraction is UNA-aware and does not assume the default apostrophe terminator.
 */
export function extractCanonicalEdifactPayload(input: string | null | undefined): string | null {
  const raw = clean(input)
  if (!raw) return null

  for (const candidate of [raw, normalizedMimeText(raw)]) {
    const start = interchangeStart(candidate)
    if (start >= 0) return trimInterchangePostamble(candidate.slice(start).trim())
  }

  return null
}

export function canonicalElement(
  segment: EdifactTokenizedSegment | null | undefined,
  index: number,
): string | null {
  return clean(segment?.elements[index] ?? null)
}

export function canonicalComposite(
  segment: EdifactTokenizedSegment | null | undefined,
  index: number,
  una: EdifactServiceStringAdvice,
): string[] {
  return segmentComposite(segment, index, una)
}

export function canonicalFirstComponent(
  segment: EdifactTokenizedSegment | null | undefined,
  index: number,
  una: EdifactServiceStringAdvice,
): string | null {
  return clean(canonicalComposite(segment, index, una)[0] ?? null)
}

function referenceMap(
  segments: readonly EdifactTokenizedSegment[],
  una: EdifactServiceStringAdvice,
  family: string | null,
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  if (family === 'PRODAT') {
    for (const entry of prodatReferenceEntries(segments, una)) result[entry.qualifier] = [...(result[entry.qualifier] ?? []), entry.value]
    return result
  }
  for (const segment of segments) {
    if (segment.tag !== 'RFF') continue
    const parts = canonicalComposite(segment, 1, una)
    const qualifier = clean(parts[0] ?? null)?.toUpperCase() ?? null
    const value = clean(parts.slice(1).join(una.componentDataElementSeparator))
    if (!qualifier || !value) continue
    result[qualifier] = [...(result[qualifier] ?? []), value]
  }
  return result
}

function cciCavMap(
  segments: readonly EdifactTokenizedSegment[],
  una: EdifactServiceStringAdvice,
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  let current: string | null = null

  for (const segment of segments) {
    if (segment.tag === 'CCI') {
      current =
        canonicalFirstComponent(segment, 2, una)?.toUpperCase() ??
        canonicalFirstComponent(segment, 3, una)?.toUpperCase() ??
        null
      continue
    }
    if (segment.tag !== 'CAV' || !current) continue
    // C889 positions are part of the wire contract. An omitted first value
    // cannot acquire a later code/list/free-text component's meaning.
    const value = canonicalFirstComponent(segment, 1, una)?.toUpperCase() ?? null
    if (value) result[current] = [...(result[current] ?? []), value]
  }

  return result
}

/**
 * The segments from each start up to the next one. The segments are read once,
 * in the order that the file has them. A search through the whole file for
 * each start took four times as long for twice as many messages.
 */
function segmentsFrom(segments: readonly EdifactTokenizedSegment[], starts: readonly EdifactTokenizedSegment[]): EdifactTokenizedSegment[][] {
  const parts: EdifactTokenizedSegment[][] = starts.map(() => [])
  let part = -1
  for (const segment of segments) {
    while (part + 1 < starts.length && segment.index >= starts[part + 1].index) part += 1
    if (part >= 0) parts[part].push(segment)
  }
  return parts
}

function buildLineGroups(
  segments: readonly EdifactTokenizedSegment[],
  una: EdifactServiceStringAdvice,
  family: string | null,
): CanonicalEdifactLineGroup[] {
  if (family === 'PRODAT') return prodatRegisterGroups(segments, una).groups.map(group => ({
    ...group, references: referenceMap(group.effectiveSegments, una, family),
    cciCavCodes: prodatCharacteristicCodes(group.effectiveSegments, una),
  }))
  const starts = segments.filter((segment) => segment.tag === 'LIN')
  const groups = segmentsFrom(segments, starts)
  return starts.map((line, index) => {
    const group = groups[index]
    return {
      lineIndex: index,
      lineNumber: canonicalElement(line, 1),
      itemId: canonicalFirstComponent(line, 3, una),
      segments: group,
      references: referenceMap(group, una, family),
      cciCavCodes: family === 'PRODAT' ? prodatCharacteristicCodes(group, una) : cciCavMap(group, una),
    }
  })
}

function messageSlices(segments: readonly EdifactTokenizedSegment[]): EdifactTokenizedSegment[][] {
  const starts = segments.filter((segment) => segment.tag === 'UNH')
  if (!starts.length) return [segments.slice()]
  return segmentsFrom(segments, starts)
}

function scalarTokenSet(
  segments: readonly EdifactTokenizedSegment[],
  una: EdifactServiceStringAdvice,
): Set<string> {
  const tokens = new Set<string>()
  for (const segment of segments) {
    tokens.add(segment.tag.toUpperCase())
    for (let index = 1; index < segment.elements.length; index += 1) {
      for (const component of segmentComposite(segment, index, una)) {
        const token = clean(component)?.toUpperCase()
        if (token) tokens.add(token)
      }
    }
  }
  return tokens
}

export function parseCanonicalEdifactAst(rawPayload: string | null | undefined): CanonicalEdifactAst {
  const tokenized = tokenizeEdifact(rawPayload)
  const unb = tokenized.segments.find((segment) => segment.tag === 'UNB') ?? null
  const sender = canonicalComposite(unb, 2, tokenized.una)
  const receiver = canonicalComposite(unb, 3, tokenized.una)

  const messages = messageSlices(tokenized.segments).map((segments, messageIndex) => {
    const unh = segments.find((segment) => segment.tag === 'UNH') ?? null
    const family = canonicalFirstComponent(unh, 2, tokenized.una)?.toUpperCase().replace('-', '_') ?? null
    const bgm = family === 'PRODAT' ? prodatDocumentSegment(segments, tokenized.una) : segments.find(segment => segment.tag === 'BGM') ?? null
    return {
      messageIndex,
      segments,
      family,
      messageReference: canonicalElement(unh, 1),
      messageCode: family === 'PRODAT' ? prodatDocumentValue('202', segments, tokenized.una)?.toUpperCase() ?? null : canonicalFirstComponent(bgm, 1, tokenized.una)?.toUpperCase() ?? null,
      documentReference: family === 'PRODAT' ? prodatDocumentValue('203', segments, tokenized.una) : canonicalElement(bgm, 2),
      lineGroups: buildLineGroups(segments, tokenized.una, family),
      ...(family === 'UTILTS' ? { utiltsTransactions: canonicalUtiltsTransactions(segments, tokenized.una, messageIndex) } : {}),
    }
  })

  return {
    una: tokenized.una,
    segments: tokenized.segments,
    messages,
    senderEdielId: clean(sender[0] ?? null),
    receiverEdielId: clean(receiver[0] ?? null),
    interchangeReference: canonicalElement(unb, 5),
    applicationReference: canonicalElement(unb, 7),
    scalarTokens: scalarTokenSet(tokenized.segments, tokenized.una),
  }
}

export function canonicalMessageFacts(rawPayload: string | null | undefined): {
  family: string | null
  messageCode: string | null
  applicationReference: string | null
  cciCavCodes: Record<string, string[]>
  dtmValues: Record<string, string[]>
  scalarTokens: Set<string>
} {
  const ast = parseCanonicalEdifactAst(rawPayload)
  const message = ast.messages[0] ?? null
  const semantic = message?.family === 'PRODAT' ? prodatSemanticMessageSegments(message.segments,ast.una) : message?.segments ?? ast.segments
  const cciCavCodes = message?.family === 'PRODAT'
    ? prodatCharacteristicCodes(semantic, ast.una)
    : cciCavMap(message?.segments ?? ast.segments, ast.una)
  const dtmValues: Record<string, string[]> = {}

  if (message?.family === 'PRODAT') {
    // P facts include only valid, unambiguous fields in their declared scope.
    // Other families keep their independent date/resolution semantics.
    Object.assign(dtmValues, prodatDateValuesByQualifier(semantic, ast.una))
  } else {
  for (const segment of message?.segments ?? ast.segments) {
    if (segment.tag !== 'DTM') continue
    const parts = canonicalComposite(segment, 1, ast.una)
    const qualifier = clean(parts[0] ?? null)?.toUpperCase() ?? null
    const value = clean(parts[1] ?? null)?.toUpperCase() ?? null
    if (!qualifier || !value) continue
    dtmValues[qualifier] = [...(dtmValues[qualifier] ?? []), value]
  }
  }

  return {
    family: message?.family ?? null,
    messageCode: message?.messageCode ?? null,
    applicationReference: ast.applicationReference,
    cciCavCodes,
    dtmValues,
    scalarTokens: message?.family === 'PRODAT' ? scalarTokenSet([...ast.segments.filter(token => token.tag === 'UNB'),...semantic],ast.una) : ast.scalarTokens,
  }
}

export function hasCanonicalScalarToken(
  facts: Pick<ReturnType<typeof canonicalMessageFacts>, 'scalarTokens'>,
  token: string,
): boolean {
  return facts.scalarTokens.has(String(token).trim().toUpperCase())
}
