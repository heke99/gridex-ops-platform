import { z } from 'zod'

// Fristående servervy. Båda argumenten måste hämtas serverinternt efter behörighetskontroll.
// Visa inga beslut, interna id:n eller adresser. Ändra aldrig ProductionCapability eller valda rader.
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const id = z.uuid()
const identity = {
  companyId: id,
  actorRole: z.enum(['supplier','esco']),
  environment: z.literal('production'),
  messageFamily: z.literal('UTILTS'),
  capabilityFingerprint: hash,
  stateDigest: hash, // aktuellt underlag per bolag/roll, inkl intyg, ombud, källor och spärrar
}
const codes = z.array(z.string().regex(/^[A-Z][A-Z0-9_-]*$/))
const target = { registryRouteId: id, receiverKey: hash, replyProfileId: id, routeDigest: hash }
const contextSchema = z.strictObject({
  ...identity, nowMs: z.int().positive(),
  requiredChecks: codes.min(1), // rollens fullständiga urval från aktuell utgåva
  expectedReplies: z.array(z.strictObject(target)).min(1), // oberoende mållista, inte bara befintliga vägar
})
const proofSchema = z.strictObject({
  ...identity, checkedAtMs: z.int().positive(), expiresAtMs: z.int().positive(),
  source: z.literal('server_recheck_v1'), beforeStart: z.boolean(),
  prodatReady: z.boolean(), actorTestApproved: z.boolean(), mandatoryChecksPassed: z.boolean(),
  inboundMailboxVerified: z.boolean(), senderUnambiguous: z.boolean(),
  verifiedChecks: codes, configuredOutbound: codes, codes, missing: z.array(z.string()),
  outgoingRoutesAbsent: z.boolean(), e73Locked: z.boolean(),
  replies: z.array(z.strictObject({
    ...identity, ...target,
    routeFamily: z.literal('EDIEL_ACK'), replyFamily: z.literal('UTILTS'),
    liveUniqueVerified: z.boolean(), tlsVerified: z.boolean(), replyVerified: z.boolean(),
  })),
})
const unique = (values: string[]) => new Set(values).size === values.length
const same = (values: string[], expected: string[]) =>
  unique(values) && unique(expected) && values.length === expected.length && values.every(v => expected.includes(v))
type Scope = z.infer<typeof contextSchema>
const matches = (scope: Scope, proof: Pick<Scope, keyof typeof identity>) =>
  scope.companyId === proof.companyId && scope.actorRole === proof.actorRole &&
  scope.capabilityFingerprint === proof.capabilityFingerprint && scope.stateDigest === proof.stateDigest
const replyMatch = (scope: Scope, proof: z.infer<typeof proofSchema>) => {
  const targets = scope.expectedReplies
  if (proof.replies.length !== targets.length ||
    !unique(targets.map(t => t.registryRouteId)) || !unique(targets.map(t => t.receiverKey)) ||
    !unique(targets.map(t => t.replyProfileId))) return false
  const byRegistry = new Map(proof.replies.map(r => [r.registryRouteId, r]))
  return targets.every(t => {
    const r = byRegistry.get(t.registryRouteId)
    return r && matches(scope, r) && t.receiverKey === r.receiverKey &&
      t.replyProfileId === r.replyProfileId && t.routeDigest === r.routeDigest &&
      r.liveUniqueVerified && r.tlsVerified && r.replyVerified
  })
}
export type InboundText = Readonly<{ reception: string; questions: string; notice: string }>
const notice = 'Visningen ändrar inget godkännande eller sändlås.'
const hold = (reason: string): InboundText => ({
  reception: 'Mottagning och svar behöver kontrolleras. ' + reason,
  questions: 'E73 är en separat, frivillig begäran om mätvärden. Kontrollera sändläget separat.', notice,
})
export function describeInbound(serverScope: unknown, serverRows: unknown): InboundText {
  const scope = contextSchema.safeParse(serverScope)
  if (!scope.success) return hold('Aktuellt underlag för bolaget, rollen och alla svarsmottagare saknas.')
  const proofs = z.array(proofSchema).length(1).safeParse(serverRows)
  const p = proofs.success && proofs.data[0]
  if (!p) return hold('Det saknas ett entydigt serverbesked om mottagningen och svarsvägarna.')
  const s = scope.data
  if (!matches(s,p) || p.checkedAtMs > s.nowMs || p.expiresAtMs <= s.nowMs || !p.beforeStart)
    return hold('Gör en ny kontroll för rätt bolag, roll och version före driftstart.')
  if (!p.prodatReady || !p.actorTestApproved || !p.mandatoryChecksPassed)
    return hold('Kontrollera PRODAT, aktörstester och övriga obligatoriska krav.')
  if (!p.inboundMailboxVerified || !p.senderUnambiguous || !same(p.verifiedChecks,s.requiredChecks))
    return hold('Kontrollera brevlåda, avsändare och alla mottagningsprov för rollen.')
  if (!replyMatch(s,p)) return hold('Kontrollera att varje mottagare har en entydig, provad svarsväg med TLS.')
  const e73Only = same(p.configuredOutbound,['E73']) && same(p.codes,['E73']) && same(p.missing,['production_route_missing'])
  const none = !p.configuredOutbound.length && !p.codes.length && same(p.missing,['message_code_missing','production_route_missing'])
  if (!(none || e73Only) || !p.outgoingRoutesAbsent || !p.e73Locked)
    return hold('Kontrollera aktiva koder, utgående vägar och återstående hinder i den vanliga kontrollen.')
  return {
    reception: 'Mottagning och svar för UTILTS är kontrollerade för rollen.',
    questions: 'E73 är stängd. Det är frivilligt att begära mätvärden.', notice,
  }
}
