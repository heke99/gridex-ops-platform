import { parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'

export type EdifactTokenizedSegment = {
  index: number
  tag: string
  raw: string
  // Legacy decoded element strings. Use segmentComposite for structured access:
  // an escaped component separator cannot be distinguished after decoding.
  elements: string[]
}

export type EdifactTokenizeResult = {
  una: EdifactServiceStringAdvice
  segments: EdifactTokenizedSegment[]
}

// Private evidence only: no public token field or serialized metadata. Legacy
// raw/elements keep their established trimmed representation. The evidence
// stays bound to the exact token; the memo below hands out those same frozen
// tokens for the identical input text, so no copy can inherit it.
const untrimmedSegments = new WeakMap<EdifactTokenizedSegment, string>()

/** Read pre-trim segment text after existing CR/LF normalization. Only the exact
 * unchanged token can retrieve retained text; copies or mutated raw use own raw.
 * This is observational evidence, not original MIME bytes or input authority. */
export function segmentUntrimmedRaw(segment: EdifactTokenizedSegment): string {
  const retained = untrimmedSegments.get(segment)
  return retained !== undefined && trimUnreleased(retained, retainedRelease.get(segment) ?? '?') === segment.raw ? retained : segment.raw
}

const retainedRelease = new WeakMap<EdifactTokenizedSegment, string>()

/** Trim whitespace framing a segment, but never a released (escaped) trailing
 * character: `ABC? '` carries the data value `ABC ` (finding 004 / track4/2). */
function trimUnreleased(source: string, releaseCharacter: string): string {
  const start = source.trimStart()
  let end = start.length
  while (end > 0 && /\s/.test(start[end - 1])) {
    let releases = 0
    while (end - 2 - releases >= 0 && start[end - 2 - releases] === releaseCharacter) releases += 1
    if (releases % 2 === 1) break
    end -= 1
  }
  return start.slice(0, end)
}

export type EdifactSourceSpan = Readonly<{
  startOffset: number
  endOffset: number
  /** Text offsets, never fabricated MIME/UTF8 byte offsets. */
  unit: 'utf16_code_unit'
}>

const originalSources = new WeakMap<EdifactTokenizedSegment, { raw: string; originalRaw: string; span: EdifactSourceSpan }>()

/** Original input text is observational evidence attached to the exact token.
 * Copies and changed raw text cannot inherit its provenance. */
export function segmentSourceSpan(segment: EdifactTokenizedSegment): EdifactSourceSpan | null {
  const source = originalSources.get(segment)
  return source?.raw === segment.raw ? source.span : null
}

export function segmentOriginalRaw(segment: EdifactTokenizedSegment): string | null {
  const source = originalSources.get(segment)
  return source?.raw === segment.raw ? source.originalRaw : null
}

function originalSegmentSlices(raw: string, una: EdifactServiceStringAdvice, completedOnly=false): Array<{ source: string; startOffset: number; endOffset: number }> {
  const slices: Array<{ source: string; startOffset: number; endOffset: number }> = []
  let startOffset = raw.toUpperCase().startsWith('UNA') ? 9 : 0
  let current = ''
  let released = false
  for (let index = startOffset; index < raw.length; index += 1) {
    const char = raw[index]
    // Preserve established parsing normalization while retaining original spans.
    if (char === '\r' && raw[index + 1] === '\n') { index += 1; continue }
    if (char === '\n') continue
    if (released) { current += char; released = false; continue }
    if (char === una.releaseCharacter) { current += char; released = true; continue }
    if (char === una.segmentTerminator) {
      if (current.trim()) slices.push({ source: current, startOffset, endOffset: index })
      current = ''
      startOffset = index + 1
      continue
    }
    current += char
  }
  if (released && !completedOnly) throw new Error('edifact_dangling_release_character')
  if (!completedOnly && current.trim()) slices.push({ source: current, startOffset, endOffset: raw.length })
  return slices
}

function splitReleased(
  value: string,
  separator: string,
  releaseCharacter: string,
  options: { preserveReleaseSequence?: boolean } = {},
): string[] {
  const result: string[] = []
  let current = ''
  let released = false

  for (const char of value) {
    if (released) {
      if (options.preserveReleaseSequence) current += releaseCharacter
      current += char
      released = false
      continue
    }

    if (char === releaseCharacter) {
      released = true
      continue
    }

    if (char === separator) {
      result.push(current)
      current = ''
      continue
    }

    current += char
  }

  if (released) throw new Error('edifact_dangling_release_character')

  result.push(current)
  return result
}

function tokenizeSegments(rawPayload:string|null|undefined,completedOnly:boolean):EdifactTokenizeResult {
  const una = parseUna(rawPayload)
  const original = String(rawPayload ?? '')
  const rawSegments = originalSegmentSlices(original, una, completedOnly)

  return {
    una,
    segments: rawSegments.map(({ source, startOffset, endOffset }, index) => {
      // A UNA not at offset 0 (after junk or a prior interchange) ends its own
      // segment with service advice, not data; keep the legacy trim so it is
      // still rejected instead of being read as a released space.
      const raw = /UNA[\s\S]{5}$/i.test(source) ? source.trim() : trimUnreleased(source, una.releaseCharacter)
      const elements = splitReleased(raw, una.dataElementSeparator, una.releaseCharacter)
      const token: EdifactTokenizedSegment = {
        index,
        tag: String(elements[0] ?? '').toUpperCase(),
        raw,
        elements,
      }
      if (source !== raw) { untrimmedSegments.set(token, source); retainedRelease.set(token, una.releaseCharacter) }
      originalSources.set(token, { raw, originalRaw: original.slice(startOffset, endOffset),
        span: Object.freeze({ startOffset, endOffset, unit: 'utf16_code_unit' }) })
      return token
    }),
  }
}

// Steg 8 (ParsedInterchange): one tokenization per physical interchange in the
// inbound chain. The result for an identical input text is memoized and deeply
// frozen, so every caller reads the same immutable tokens. Bounded by entries
// and by retained input text (single-segment lookups cannot evict the
// interchange being processed); a failed tokenization is never cached.
const TOKENIZE_MEMO_ENTRIES = 512
const TOKENIZE_MEMO_MAX_CHARACTERS = 16 * 1024 * 1024
const tokenizeMemo = new Map<string, EdifactTokenizeResult>()
let tokenizeMemoCharacters = 0
const tokenizerStats = { requests: 0, tokenizations: 0 }
// Per-input counters exist only while a measurement records them.
let recordedInputs: Map<string, { requests: number; tokenizations: number }> | null = null
function countInput(key: string, tokenized: boolean): void {
  if (!recordedInputs) return
  const entry = recordedInputs.get(key) ?? { requests: 0, tokenizations: 0 }
  entry.requests += 1
  if (tokenized) entry.tokenizations += 1
  recordedInputs.set(key, entry)
}

function rememberTokenization(key: string, result: EdifactTokenizeResult): void {
  if (key.length > TOKENIZE_MEMO_MAX_CHARACTERS / 4) return
  tokenizeMemo.set(key, result)
  tokenizeMemoCharacters += key.length
  while (tokenizeMemo.size > TOKENIZE_MEMO_ENTRIES || tokenizeMemoCharacters > TOKENIZE_MEMO_MAX_CHARACTERS) {
    const oldest = tokenizeMemo.keys().next().value as string
    tokenizeMemo.delete(oldest)
    tokenizeMemoCharacters -= oldest.length
  }
}

function freezeResult(result: EdifactTokenizeResult): EdifactTokenizeResult {
  for (const segment of result.segments) { Object.freeze(segment.elements); Object.freeze(segment) }
  Object.freeze(result.segments)
  Object.freeze(result.una)
  return Object.freeze(result)
}

export function tokenizeEdifact(rawPayload:string|null|undefined):EdifactTokenizeResult{
  tokenizerStats.requests += 1
  const key = String(rawPayload ?? '')
  const cached = tokenizeMemo.get(key)
  countInput(key, !cached)
  if (cached) {
    tokenizeMemo.delete(key)
    tokenizeMemo.set(key, cached)
    return cached
  }
  tokenizerStats.tokenizations += 1
  const result = freezeResult(tokenizeSegments(rawPayload,false))
  rememberTokenization(key, result)
  return result
}

/** Measurement only (tests and diagnostics): tokenize requests and actual
 * tokenizations, in total or for one exact input while recording. */
export function edifactTokenizerStats(input?: string): Readonly<{ requests: number; tokenizations: number }> {
  if (input === undefined) return { ...tokenizerStats }
  return { ...(recordedInputs?.get(input) ?? { requests: 0, tokenizations: 0 }) }
}

/** Measurement only: resets the counters, empties the memo and optionally records per input. */
export function resetEdifactTokenizerStats(options: { recordInputs?: boolean } = {}): void {
  tokenizerStats.requests = 0
  tokenizerStats.tokenizations = 0
  tokenizeMemo.clear()
  tokenizeMemoCharacters = 0
  recordedInputs = options.recordInputs ? new Map() : null
}
/** Technical-header observation only. Uses the same framing and decoding, but
 * returns exclusively complete terminated segments. An incomplete tail is not
 * business syntax, a national guide result or permission to apply any data. */
export function observeCompletedEdifactSegments(rawPayload:string|null|undefined):EdifactTokenizeResult{
  // The memoized full tokenization serves when its last segment is terminated:
  // it then has no incomplete tail and its segments are the completed ones.
  const text = String(rawPayload ?? '')
  let full: EdifactTokenizeResult | null = null
  try { full = tokenizeEdifact(rawPayload) } catch { full = null }
  const last = full?.segments.at(-1)
  const span = last ? segmentSourceSpan(last) : null
  if (full && (!last || (span && span.endOffset < text.length && text.slice(span.endOffset + 1).trim() === ''))) return full
  tokenizerStats.tokenizations += 1
  countInput(text, true)
  return tokenizeSegments(rawPayload,true)
}

export function splitComposite(value: string | null | undefined, una: EdifactServiceStringAdvice = parseUna(null)): string[] {
  return splitReleased(String(value ?? ''), una.componentDataElementSeparator, una.releaseCharacter)
}

export function firstCompositeComponent(value: string | null | undefined, una?: EdifactServiceStringAdvice): string | null {
  const first = splitComposite(value, una)[0]?.trim() ?? ''
  return first.length > 0 ? first : null
}

/**
 * Decode a composite from its wire segment, retaining release sequences through
 * the outer data-element split. Splitting already-decoded `elements` would turn
 * literal component separators into structure and decode question marks twice.
 */
export function segmentComposite(
  segment: EdifactTokenizedSegment | null | undefined,
  index: number,
  una: EdifactServiceStringAdvice = parseUna(null),
): string[] {
  if (!segment) return ['']
  const wireElements = splitReleased(segment.raw, una.dataElementSeparator, una.releaseCharacter, {
    preserveReleaseSequence: true,
  })
  return splitComposite(wireElements[index], una)
}

/** Count wire data elements before decoding. Empty trailing elements still count;
 * release-escaped separators are literal content, not extra structure. */
export function segmentElementCount(segment: Pick<EdifactTokenizedSegment, 'raw'>, una: EdifactServiceStringAdvice = parseUna(null)): number {
  return splitReleased(segment.raw, una.dataElementSeparator, una.releaseCharacter, { preserveReleaseSequence: true }).length - 1
}
