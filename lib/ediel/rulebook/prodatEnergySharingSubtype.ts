// R44.3 rad 128 och 145–149 (J10, D43.1–D43.5): P 27.A-undertypen för energidelning i den
// kanoniska policyn. prodatSubtypeRegistry.ts är ägaren för P 26.A och lämnas orörd; S19
// löses bara här, bara den dag registret (PRODAT-ENERGIDELNING-FORMAGA) anger S19 för
// meddelandet, och bara med bolagets eget gällande aktiveringsbevis för dagen
// (edielEnergySharingEvidenceOpens). Före 2027-04-01 finns ingen S-undertyp.
import {
  edielEnergySharingEvidenceOpens, wireEdielCapability, type EdielCapabilityActivation,
} from '@/lib/ediel/core/futureCapabilityPolicy'
import { getRule, param } from '@/lib/ediel/rules/registry'
import type { CanonicalEdielBusinessSemantics } from './businessSemantics'

const RULE = 'PRODAT-ENERGIDELNING-FORMAGA'
/** Gridex-token för S-profilerna (Z13S, Z14S, Z15S, Z18S); fält 223 bär transaktionstypen. */
export const PRODAT_ENERGY_SHARING_SUBTYPE = 'S'
const CODES = ['Z13', 'Z14', 'Z15', 'Z18'] as const

const normalize = (value: unknown) => String(value ?? '').trim().toUpperCase()

function token(code: string, value: unknown): string {
  const raw = normalize(value)
  return code && raw.startsWith(code) && raw.length > code.length ? raw.slice(code.length) : raw
}

/** Sant när värdet avser energidelning: S-token eller en transaktionstyp som registret någon gång anger. */
export function isProdatEnergySharingToken(messageCode: string | null | undefined, value: string | null | undefined): boolean {
  const code = normalize(messageCode)
  const t = token(code, value)
  if (!t || !(CODES as readonly string[]).includes(code)) return false
  return t === PRODAT_ENERGY_SHARING_SUBTYPE
    || getRule(RULE).perioder.some(period => ((period.params.transaktionstyper ?? []) as readonly string[]).includes(t))
}

/** Sant när originalets egen utgåva (UNH) känner energidelning i meddelandet. Mottagningsdagen avgör inte. */
export function prodatEditionKnowsEnergySharing(association: string, messageCode: string | null | undefined): boolean {
  const edition = getRule('PRODAT-VERSION-SAND').perioder.find(period =>
    (period.params.versioner as readonly string[]).includes(association))
  return Boolean(edition?.giltigFran && wireEdielCapability({
    messageCode, subtypeOrReasonCode: 'S19', referenceDate: edition.giltigFran,
  }) === 'energy_sharing')
}

export type ProdatEnergySharingSubtypeResolution = Readonly<{
  ok: true
  subtype: typeof PRODAT_ENERGY_SHARING_SUBTYPE
  transactionReasonCode: string
  bilateralRequired: false
  reason: null
  source: Readonly<{ rule: string, giltigFran: string, dokument: string, avsnitt: string }>
}>

/**
 * null när värdet inte är energidelning (P 26.A-ägaren prövar det). Annars kastar den om
 * registret inte anger S19 för meddelandet vid datumet (prodat_subtype_not_effective) eller om
 * bolagets eget bevis inte gäller vid datumet (ediel_energy_sharing_activation_held).
 */
export function resolveProdatEnergySharingSubtype(input: {
  messageCode: string | null | undefined
  subtypeOrReasonCode: string | null | undefined
  referenceDate: string
  activation?: EdielCapabilityActivation | null
}): ProdatEnergySharingSubtypeResolution | null {
  const code = normalize(input.messageCode)
  if (!isProdatEnergySharingToken(code, input.subtypeOrReasonCode)) return null
  const day = String(input.referenceDate).slice(0, 10)
  const at = `${day}T12:00:00Z`
  let types: readonly string[] = []
  try { types = param(RULE, 'transaktionstyper', at) as readonly string[] } catch { types = [] }
  const transactionReasonCode = types[0]
  if (!transactionReasonCode || types.length !== 1
    || wireEdielCapability({ messageCode: code, subtypeOrReasonCode: transactionReasonCode, referenceDate: day }) !== 'energy_sharing') {
    throw new Error(`prodat_subtype_not_effective:${code}:${PRODAT_ENERGY_SHARING_SUBTYPE}`)
  }
  const requested = token(code, input.subtypeOrReasonCode)
  if (requested !== PRODAT_ENERGY_SHARING_SUBTYPE && requested !== transactionReasonCode) {
    throw new Error(`prodat_subtype_not_effective:${code}:${requested}`)
  }
  if (!edielEnergySharingEvidenceOpens(input.activation, day)) {
    throw new Error('ediel_energy_sharing_activation_held:activation_evidence_missing')
  }
  const period = getRule(RULE).perioder.find(candidate =>
    ((candidate.params.transaktionstyper ?? []) as readonly string[]).includes(transactionReasonCode))!
  return Object.freeze({
    ok: true, subtype: PRODAT_ENERGY_SHARING_SUBTYPE, transactionReasonCode, bilateralRequired: false, reason: null,
    source: Object.freeze({ rule: RULE, giltigFran: String(period.giltigFran), dokument: period.kalla.dokument, avsnitt: period.kalla.avsnitt }),
  })
}

/**
 * Affärssemantik för S-profilen: samma process, roller och kvittenser som V-profilen för
 * meddelandet (rapporteringstillstånd), med S19 och svar i S-profilen. Ingen ny process uppfinns.
 */
export function prodatEnergySharingSemantics(
  base: CanonicalEdielBusinessSemantics,
  resolution: ProdatEnergySharingSubtypeResolution,
): CanonicalEdielBusinessSemantics {
  const responses = base.expectedBusinessResponses.map(response => response.replace(/:V$/, `:${PRODAT_ENERGY_SHARING_SUBTYPE}`))
  return Object.freeze({
    ...base,
    subtype: resolution.subtype,
    transactionReasonCode: resolution.transactionReasonCode,
    officialMeaning: `${base.officialMeaning} Energidelning (${resolution.transactionReasonCode}, ${resolution.source.rule}).`,
    expectedBusinessResponses: Object.freeze(responses),
    source: Object.freeze({ document: resolution.source.dokument, pageOrSection: resolution.source.avsnitt }),
  }) as CanonicalEdielBusinessSemantics
}
