// ParsedInterchange (steg 8, "Tolka en gång"): one memoized interpretation of a
// physical interchange. The tokens are the frozen, memoized result of
// tokenizeEdifact, so every reader in the inbound chain shares one tokenization.
// Each UNH–UNT message is its own post: a multi-message interchange is split per
// UNH and no field of one message can be read from another.
import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { escapeEdifactData, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'

export type ParsedInterchangeMessage = Readonly<{
  /** Zero-based position of the UNH in the interchange. */
  index: number
  reference: string | null
  /** S009 as sent (type, version, release, agency and association). */
  typeToken: string
  family: string | null
  unh: EdifactTokenizedSegment
  unt: EdifactTokenizedSegment | null
  /** UNH through UNT (or to the end when UNT is missing). */
  segments: readonly EdifactTokenizedSegment[]
}>

export type ParsedInterchange = Readonly<{
  raw: string
  una: EdifactServiceStringAdvice
  hasUna: boolean
  segments: readonly EdifactTokenizedSegment[]
  unb: EdifactTokenizedSegment | null
  unz: EdifactTokenizedSegment | null
  messages: readonly ParsedInterchangeMessage[]
}>

const parsedMemo = new WeakMap<readonly EdifactTokenizedSegment[], ParsedInterchange>()

/** Throws exactly like tokenizeEdifact for text that cannot be tokenized. */
export function parseInterchange(rawPayload: string | null | undefined): ParsedInterchange {
  const tokenized = tokenizeEdifact(rawPayload)
  const cached = parsedMemo.get(tokenized.segments)
  if (cached) return cached
  const { segments, una } = tokenized
  const messages: ParsedInterchangeMessage[] = []
  for (let index = 0; index < segments.length; index += 1) {
    const unh = segments[index]
    if (unh.tag !== 'UNH') continue
    let end = index + 1
    while (end < segments.length && !['UNT', 'UNH', 'UNZ'].includes(segments[end].tag)) end += 1
    const unt = segments[end]?.tag === 'UNT' ? segments[end] : null
    const type = segmentComposite(unh, 2, una)
    const reference = segmentComposite(unh, 1, una)
    messages.push(Object.freeze({
      index,
      reference: reference.length === 1 && reference[0] ? reference[0] : null,
      typeToken: type.join(una.componentDataElementSeparator),
      family: type[0] ? type[0].toUpperCase() : null,
      unh,
      unt,
      segments: Object.freeze(segments.slice(index, unt ? end + 1 : end)),
    }))
  }
  const parsed: ParsedInterchange = Object.freeze({
    raw: String(rawPayload ?? ''),
    una,
    hasUna: String(rawPayload ?? '').toUpperCase().startsWith('UNA'),
    segments,
    unb: segments.find(segment => segment.tag === 'UNB') ?? null,
    unz: segments.find(segment => segment.tag === 'UNZ') ?? null,
    messages: Object.freeze(messages),
  })
  parsedMemo.set(segments, parsed)
  return parsed
}

export function splitMessageSegments(message: ParsedInterchangeMessage): string[] {
  // The intake must be able to locate the precise UNH in its parent.
  const code = message.family === 'PRODAT' ? message.segments.find(s => s.tag === 'BGM')?.elements[1] : null
  return message.segments.map(segment => {
    const retain = (code === 'Z14' && segment.tag === 'LIN') ||
      ((code === 'Z04' || code === 'Z14') && segment.tag === 'NAD' && ['UD', 'IT', 'IV', 'FR', 'DO'].includes(segment.elements[1]))
    return retain ? segmentUntrimmedRaw(segment) : segment.raw
  })
}

/**
 * One self-contained interchange text per UNH (UNA + UNB + that message + UNZ
 * with count 1), for a consumer that accepts exactly one message. The original
 * stays the physical evidence; these are derived posts, never new originals.
 */
export function splitInterchangePerMessage(parsed: ParsedInterchange): string[] {
  if (!parsed.unb) return []
  const terminator = parsed.una.segmentTerminator
  const prefix = parsed.hasUna ? parsed.una.raw : ''
  const reference = segmentComposite(parsed.unb, 5, parsed.una)[0] ?? ''
  const separator = parsed.una.dataElementSeparator
  return parsed.messages.map(message => {
    const parts = splitMessageSegments(message)
    return prefix + [parsed.unb!.raw, ...parts,
      `UNZ${separator}1${separator}${escapeEdifactData(reference, parsed.una)}`].join(terminator) + terminator
  })
}
