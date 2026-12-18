import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { validUtiltsEdielIdentity } from './headerIdentityGuide'

type Reply = Pick<EdielMessageRow, 'company_id' | 'environment' | 'direction' | 'message_family'
  | 'message_code' | 'raw_payload' | 'application_reference'>

/**
 * T §5.2.4, U F311 and F509. The sent period reader binds this projection
 * to its one accepted E73. Never supply it from a message's parsed payload.
 * A match grants no mandate, market permission, consumption or billing right.
 */
export function matchesSentE73Reply(reply: Reply, requestId: string, binding: unknown): boolean {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return false
  const proof = binding as Record<string, unknown>
  const app = proof.applicationReference
  if (!reply.raw_payload || !reply.company_id || !requestId || reply.direction !== 'inbound'
    || reply.message_family !== 'UTILTS' || reply.message_code !== 'E66'
    || !['production', 'test'].includes(reply.environment)
    || proof.companyId !== reply.company_id || proof.requestId !== requestId || proof.environment !== reply.environment
    || typeof proof.sourceId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(proof.sourceId)
    || typeof proof.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(proof.sourceHash)
    || typeof proof.legalSender !== 'string' || !validUtiltsEdielIdentity(proof.legalSender)
    || typeof proof.legalReceiver !== 'string' || !validUtiltsEdielIdentity(proof.legalReceiver)
    || typeof app !== 'string' || reply.application_reference !== app
    || (proof.role !== 'DDQ' && proof.role !== 'DGI') || app.split('-')[1] !== proof.role) return false

  try {
    if (resolveVerifiedUtiltsApplicationReference({
      messageCode: 'E73', requestedMessageCode: 'E66', applicationReference: app,
    }) !== app) return false
    const { segments, una } = tokenizeEdifact(reply.raw_payload)
    const [unb, unh] = segments
    // Match values as transmitted, including trailing characters that
    // canonical tokenization would otherwise remove from the last field.
    const field = (segment: typeof unb, position: number) =>
      segmentComposite({ ...segment, raw: segmentUntrimmedRaw(segment) }, position, una)
    const ide = segments.findIndex(s => s.tag === 'IDE')
    const unt = segments.at(-2)
    if (ide < 3 || unb.tag !== 'UNB' || unh.tag !== 'UNH' || unt?.tag !== 'UNT' || segments.at(-1)?.tag !== 'UNZ'
      || segments.slice(2, -2).some(s => ['UNB','UNH','UNT','UNZ'].includes(s.tag))
      || field(unh, 2)[0] !== 'UTILTS') return false
    const bgm = segments.filter(s => s.tag === 'BGM')
    if (bgm.length !== 1 || bgm[0].index >= ide || field(bgm[0], 1)[0] !== 'E66') return false

    const reference = field(unb, 7)
    const flag = field(unb, 11)
    if (reference.length !== 1 || reference[0] !== app || unb.elements.length > 12
      || flag.length !== 1 || flag[0] !== (reply.environment === 'test' ? '1' : '')) return false

    // UNB addresses can be agents. Only SG2 identifies the legal counterparties.
    const parties = segments.filter(s => s.tag === 'NAD')
    if (parties.length !== 3 || parties.some(s => s.index <= bgm[0].index || s.index >= ide)) return false
    const [ms, mr, role] = parties
    const party = (s: typeof ms, kind: string, id: string) => {
      const qualifier = field(s, 1)
      const identity = field(s, 2)
      return s.elements.length === 3 && qualifier.length === 1 && qualifier[0] === kind && identity.length === 3
        && identity[0] === id && identity[1] === 'SVK' && identity[2] === '260'
    }
    const code = field(role, 1)
    return party(ms, 'MS', proof.legalReceiver) && party(mr, 'MR', proof.legalSender)
      && role.elements.length === 2 && code.length === 1 && code[0] === proof.role
  } catch {
    return false
  }
}
