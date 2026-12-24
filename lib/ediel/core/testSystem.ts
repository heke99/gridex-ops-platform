import addressparser from 'nodemailer/lib/addressparser'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'

// NY.68, NY.34, IN.02: the national test system. A company takes its actor test in the production environment, so the test
// system's messages arrive in the ordinary mailbox without a test flag. They are stored and answered like any other, but they
// never become business. Our own business messages never go there from the production runtime; only the answers do.
export const TEST_SYSTEM_EDIEL_ID = '91100'
export const TEST_SYSTEM_EMAIL = '91100@ediel.se'
const TEST_SYSTEM_PARTIES = [TEST_SYSTEM_EDIEL_ID, '91109']

type Wire = { transportSender: string | null; transportReceiver: string | null; legalSenders: string[] }

function readParties(rawPayload: string): Wire | null {
  try {
    const { segments, una } = tokenizeEdifact(rawPayload)
    const read = (raw: (typeof segments)[number], index: number) => segmentComposite(raw, index, una)[0]?.trim() || null
    const unb = segments.filter(segment => segment.tag === 'UNB')
    return {
      transportSender: unb.length === 1 ? read(unb[0], 2) : null,
      transportReceiver: unb.length === 1 ? read(unb[0], 3) : null,
      legalSenders: segments.filter(segment => segment.tag === 'NAD' && ['FR', 'MS'].includes(read(segment, 1) ?? ''))
        .flatMap(segment => read(segment, 2) ?? []),
    }
  } catch { return null }
}

const mentionsTestSystem = (rawPayload: unknown): rawPayload is string =>
  typeof rawPayload === 'string' && TEST_SYSTEM_PARTIES.some(party => rawPayload.includes(party))

/** The sender in the envelope or the legal sender is the test system. Either is enough: the answer only removes effects. */
export function isFromTestSystem(rawPayload: unknown): boolean {
  if (!mentionsTestSystem(rawPayload)) return false
  const wire = readParties(rawPayload)
  return wire !== null && [wire.transportSender, ...wire.legalSenders].some(party => party !== null && TEST_SYSTEM_PARTIES.includes(party))
}

/** The envelope's sender is the test system's own id, so an answer to it goes to the test system. */
export function isSentByTestSystem(rawPayload: unknown): boolean {
  return mentionsTestSystem(rawPayload) && readParties(rawPayload)?.transportSender === TEST_SYSTEM_EDIEL_ID
}

export function isTestSystemEmail(value: string | null | undefined): boolean {
  const addresses = addressparser(String(value ?? '').trim(), { flatten: true }).map(mailbox => mailbox.address.toLowerCase())
  return addresses.length === 1 && addresses[0] === TEST_SYSTEM_EMAIL
}

/**
 * CONTRL, APERAK or UTILTS-ERR back to the test system: the family, the bound original, the envelope and the address must all
 * agree. This is the only traffic from the production runtime that may reach it. That the original itself came from the test
 * system is read from the database before anything is sent.
 */
export function isTestSystemReply(message: { direction?: string | null; message_family?: string | null; message_code?: string | null
  related_message_id?: string | null; receiver_ediel_id?: string | null; receiver_email?: string | null; raw_payload?: string | null }): boolean {
  return message.direction === 'outbound' && isPrescribedEdielResponse(message) && Boolean(message.related_message_id?.trim())
    && message.receiver_ediel_id?.trim() === TEST_SYSTEM_EDIEL_ID && isTestSystemEmail(message.receiver_email)
    && mentionsTestSystem(message.raw_payload) && readParties(message.raw_payload)?.transportReceiver === TEST_SYSTEM_EDIEL_ID
    && !isFromTestSystem(message.raw_payload)
}
