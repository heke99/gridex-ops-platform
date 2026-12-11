import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { param, rulesForStage } from '@/lib/ediel/rules/registry'

import { EDIEL_ENERGY_SHARING_CAPABILITY } from '@/lib/ediel/rulebook/canonicalEdielFacade'
export { EDIEL_ENERGY_SHARING_CAPABILITY } from '@/lib/ediel/rulebook/canonicalEdielFacade'

export type EdielRequestedCapability = 'energy_sharing'

/** This is recognition of a request and can only tighten a hold. Wire S17
 * alone also describes established data sharing and cannot identify this scope. */
export function requestedEdielCapability(message: Pick<EdielMessageRow, 'message_intent' | 'parsed_payload'>): EdielRequestedCapability | null {
  return message.message_intent === 'energy_sharing' || message.parsed_payload?.requestedCapability === 'energy_sharing'
    ? 'energy_sharing' : null
}

const ENERGIDELNING_REGEL = 'PRODAT-ENERGIDELNING-FORMAGA'

/**
 * Energidelning som syns på tråden: transaktionstypen i fält 223 (S19) eller varianten
 * (Z13S, Z14S, Z15S, Z18S) som regelregistret anger för datumet (PRODAT-ENERGIDELNING-FORMAGA).
 * Före P 27.A anger registret ingen sådan kod, eftersom S17 också är vanlig datadelning.
 * Förmågan kan bara skärpa en hållning, aldrig aktivera energidelning.
 */
export function wireEdielCapability(input: { messageCode: string | null | undefined; subtypeOrReasonCode: string | null | undefined; referenceDate: string }): EdielRequestedCapability | null {
  const at = `${String(input.referenceDate).slice(0, 10)}T12:00:00Z`
  const code = String(input.messageCode ?? '').trim().toUpperCase()
  // Regeln gäller vid datumet och omfattar meddelandet (Z13, Z14, Z15, Z18); annars är koden inte energidelning.
  const regel = rulesForStage('mottagning', { familj: 'PRODAT', meddelande: `PRODAT ${code}`, ursprung: 'handskriven' }, at).find((rule) => rule.id === ENERGIDELNING_REGEL)
  if (!regel) return null
  const token = String(input.subtypeOrReasonCode ?? '').trim().toUpperCase()
  if (!token) return null
  const typer = param(ENERGIDELNING_REGEL, 'transaktionstyper', at) as readonly string[]
  const varianter = param(ENERGIDELNING_REGEL, 'varianter', at) as readonly string[]
  return typer.includes(token) || varianter.includes(token) || varianter.includes(`${code}${token}`) ? 'energy_sharing' : null
}

/** Förmågespärren (steg 13): energidelning som DGI släpps först när bolagets
 * DGI-roll är verifierad och ikraftträdandet har passerats. Utan verifierad
 * roll gäller spärren som förut; datumet ensamt släpper aldrig. */
export type EdielCapabilityActivation = { dgiRoleVerified: boolean }

export function assertEdielFutureCapabilityHeld(
  capability: EdielRequestedCapability | null | undefined,
  admissionDate: string,
  activation?: EdielCapabilityActivation | null,
): void {
  if (capability !== 'energy_sharing') return
  const beforeEffective = admissionDate < EDIEL_ENERGY_SHARING_CAPABILITY.effectiveFrom
  if (!beforeEffective && activation?.dgiRoleVerified === true) return
  const reason = beforeEffective ? 'before_effective_date' : 'activation_evidence_missing'
  // No metadata flag or passage of time can substitute for those separate
  // legal/process/register owners. New national reason codes remain undefined.
  throw new EdielExecutionFailure({ kind: 'unsupported_capability', code: 'EDIEL_ENERGY_SHARING_HELD' }, `ediel_energy_sharing_activation_held:${reason}`)
}
