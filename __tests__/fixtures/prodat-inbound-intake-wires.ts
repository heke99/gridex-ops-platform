import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { PRODAT_CANONICAL_PROFILES } from '@/lib/ediel/rulebook/prodatRulebook'

export type InboundProdatKind = { code: string; subtype: string; reason: string; application: string }

/** Every PRODAT code and subtype the code catalogue lets us receive, with the
 * reason (field 223) and application reference the wire must carry. */
export const inboundProdatKinds: InboundProdatKind[] = PRODAT_CANONICAL_PROFILES
  .filter(profile => profile.direction === 'portal_to_actor')
  .flatMap(profile => profile.subtypeRules.map(rule => ({ code: profile.messageCode, subtype: rule.subtype,
    reason: rule.transactionReasonCode, application: profile.applicationReference })))
  .sort((a, b) => a.code.localeCompare(b.code) || a.subtype.localeCompare(b.subtype))

/** Codes where one installation may take several LIN lines, one per register (field 258). */
export const registerCodes = ['Z04', 'Z06', 'Z10']

/** Synthetic wire with only what selects the rule profile. Every object carries its own reason;
 * with `registers` the installation has a second register line that inherits it.
 * `lines` replaces the LIN numbers (field 314) in wire order. */
export function inboundProdatWire(kind: InboundProdatKind, reasons: readonly string[] = [kind.reason],
  options: { application?: string; association?: string; references?: string[]; registers?: boolean; lines?: readonly string[] } = {}) {
  const number = (position: number) => options.lines?.[position] ?? String(position + 1)
  return EdifactEnvelopeCodec.encode({ sender: '12345', receiver: '54321', senderQualifier: '14', receiverQualifier: '14',
    interchangeReference: 'INTAKE1', acknowledgementRequest: true, environment: 'test',
    applicationReference: options.application ?? kind.application, createdAt: new Date('2026-09-21T10:00:00Z'),
    messages: [{ messageReference: 'MSG1', messageTypeToken: `PRODAT:D:97A:UN:${options.association ?? 'E2SE6A'}`,
      businessSegments: [`BGM+${kind.code}+DOC1+9+AB`, 'DTM+137:202609211000:203', 'DTM+ZZZ:1:805',
        ...reasons.flatMap((reason, index) => [`LIN+${number(index)}++73599900000000000${index + 1}:::9${options.registers ? '+1:1' : ''}`,
          'CCI++Z13', `CAV+${reason}`, ...(options.references ?? [`OWN-${index + 1}`]).map(reference => `RFF+LI:${reference}`)]),
        ...(options.registers ? [`LIN+${number(1)}++735999000000000001:::9+1:2`] : [])] }] })
}
