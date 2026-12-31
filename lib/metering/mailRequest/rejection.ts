import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

/** Vad ett nej på en begäran om mätvärden betyder för nästa steg.
 * mejla: nätägaren kan inte eller vill inte ta emot begäran den vägen.
 * ratta_forst: felet ligger i våra uppgifter, ett mejl skulle upprepa det.
 * oklart: orsaken är inte säkert känd, en medarbetare läser svaret. */
export type RejectionDecision = 'mejla' | 'ratta_forst' | 'oklart'
export type Rejection = { decision: RejectionDecision; reason: string }

const OURS = 'ratta_forst' as const
// Bara betydelser som finns i regelregistret (lib/ediel/rules). Övriga koder blir ett ärende.
const STATUS_REASONS: Record<string, Rejection> = {
  E10: { decision: OURS, reason: 'Nätägaren känner inte igen anläggningen.' },
  E16: { decision: OURS, reason: 'Nätägaren har inte oss som elleverantör för anläggningen.' },
  E18: { decision: OURS, reason: 'Nätägaren har en annan balansansvarig för anläggningen.' },
  E49: { decision: OURS, reason: 'Nätägaren känner inte igen nätområdet.' },
  E50: { decision: OURS, reason: 'Perioden godtogs inte.' },
  E55: { decision: OURS, reason: 'Begäran gick till fel nätägare.' },
}
const FIELD_REASONS: Record<string, Rejection> = {
  '207': { decision: OURS, reason: 'Uppgiften om avsändaren godtogs inte.' },
  '209': { decision: OURS, reason: 'Anläggnings-id godtogs inte.' },
  '245': { decision: OURS, reason: 'Perioden godtogs inte.' },
  '260': { decision: OURS, reason: 'Nätområdet godtogs inte.' },
  '202': { decision: 'mejla', reason: 'Nätägaren tar inte emot den här typen av begäran.' },
  '503': { decision: 'mejla', reason: 'Nätägaren tar inte emot den här typen av begäran.' },
}
const TEXT_REASONS: Record<string, Rejection> = {
  '105': { decision: OURS, reason: 'Nätägaren känner inte igen anläggningen.' },
  '107': { decision: OURS, reason: 'Nätägaren har inte oss kopplade till anläggningen.' },
}
const UNKNOWN: Rejection = { decision: 'oklart', reason: 'Orsaken går inte att avgöra säkert. Läs svaret från nätägaren.' }

const first = (value: string | undefined) => (value ?? '').split(':')[0].trim().toUpperCase()

export function classifyRejection(answer: { family: string | null; raw: string | null }): Rejection {
  let segments: ReturnType<typeof tokenizeEdifact>['segments']
  try { segments = tokenizeEdifact(answer.raw ?? '').segments } catch { return UNKNOWN }
  if (!segments.length) return UNKNOWN
  const found: Rejection[] = []
  if (answer.family === 'CONTRL') {
    // UCI bär utfallet för hela sändningen, UCM för meddelandet. 4 = avvisat.
    if (segments.some(s => (s.tag === 'UCI' && first(s.elements[4]) === '4') || (s.tag === 'UCM' && first(s.elements[3]) === '4'))) {
      found.push({ decision: 'mejla', reason: 'Nätägarens system kunde inte läsa begäran.' })
    }
  } else if (answer.family === 'UTILTS_ERR') {
    for (const s of segments) if (s.tag === 'STS' && first(s.elements[1]) === 'E01') found.push(STATUS_REASONS[first(s.elements[3])] ?? UNKNOWN)
  } else if (answer.family === 'APERAK') {
    for (let i = 0; i < segments.length; i += 1) {
      if (segments[i].tag !== 'ERC') continue
      const error = first(segments[i].elements[1])
      if (error === '100') continue
      const text = segments[i + 1]?.tag === 'FTX' ? segments[i + 1] : null
      const field = first(text?.elements[3])
      found.push((error === '41' || error === '42' ? FIELD_REASONS[field] : error === '40' ? TEXT_REASONS[field] : undefined) ?? UNKNOWN)
    }
  }
  if (!found.length) return UNKNOWN
  // Ett enda fel hos oss räcker för att först rätta. Ett okänt fel räcker för att en människa ska läsa.
  const decision: RejectionDecision = found.some(r => r.decision === OURS) ? OURS : found.some(r => r.decision === 'oklart') ? 'oklart' : 'mejla'
  return { decision, reason: [...new Set(found.map(r => r.reason))].join(' ') }
}
