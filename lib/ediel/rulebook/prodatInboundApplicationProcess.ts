import { PRODAT_CANONICAL_PROFILES } from '@/lib/ediel/rulebook/prodatRulebook'
import { PRODAT_SUBTYPE_RULES, type ProdatSubtype } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import type { ProdatApplicationReference } from '@/lib/ediel/rulebook/prodatApplicationReference'

export type InboundProdatApplicationProcess = Readonly<{
  code: string
  subtype: ProdatSubtype
  transactionReasonCode: string
  receiverRole: 'supplier' | 'esco'
  actorRole: 'electricity_supplier' | 'energy_service_company'
  applicationReference: ProdatApplicationReference
}>

/**
 * SV.02: den kod som skulle ha stått i fält 311 i en mottagen PRODAT, ur meddelandets egen kod och
 * undertyp (fält 223). Hör undertypen inte till meddelandet finns inget svar. Rollen gissas aldrig.
 * Databasens tvilling är gridex_ediel_header_negative_birth.application_process_v1.
 */
export function inboundProdatApplicationProcess(code: unknown, reason: unknown): InboundProdatApplicationProcess | null {
  const profile = PRODAT_CANONICAL_PROFILES.find((entry) => entry.messageCode === code && entry.direction === 'portal_to_actor')
  const rule = PRODAT_SUBTYPE_RULES.find((entry) => entry.transactionReasonCode === reason)
  // Z04 med orsak Z26 går till handläggare som förut. Att besvara 311 där är ett eget beslut.
  if (code === 'Z04' && reason === 'Z26') return null
  if (!profile || !rule?.allowedMessageCodes.includes(profile.messageCode) || profile.receiverRole === 'grid_owner') return null
  return {
    code: profile.messageCode,
    subtype: rule.subtype,
    transactionReasonCode: rule.transactionReasonCode,
    receiverRole: profile.receiverRole,
    actorRole: profile.receiverRole === 'esco' ? 'energy_service_company' : 'electricity_supplier',
    applicationReference: profile.applicationReference,
  }
}

/**
 * Ett ifyllt fält 311 som säkert är fel. En kod för en annan marknad (27-) eller ett värde som inte går
 * att återge i svaret lämnas till handläggare.
 */
export function isWrongInboundProdatApplicationReference(value: string, expected: ProdatApplicationReference): boolean {
  return value !== expected && /^[0-9A-Za-z-]{1,14}$/.test(value)
    && !(/^[0-9]{2}-/.test(value) && value.slice(0, 3) !== expected.slice(0, 3))
}
