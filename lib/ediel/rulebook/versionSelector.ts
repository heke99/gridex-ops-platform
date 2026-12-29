import {
  AUTHORITATIVE_EDIEL_GUIDES,
  edielSendVersion,
  edielVersionFamilyForAssociation,
  prodatAssociationCodes,
  prodatInboundVersionRule,
  resolveAuthoritativeEdielGuide,
  resolveEdielGuideAcceptance,
  type EdielGuideFamily,
  type EdielInboundVersionRule,
} from '@/lib/ediel/rulebook/guideRegistry'
import { evaluateRule, type RegelResultat } from '@/lib/ediel/rules/registry'

export type RulebookVersionSelection = {
  selectedVersion: string
  previousVersion: string | null
  acceptedVersions: string[]
  messageTypeToken: string
  guideRevision: string
  effectiveFrom: string
  effectiveTo: string | null
  sourceDocument: string
  /** Mottagningsregeln för PRODAT och PRODAT-APERAK (läge och regelns egen lista); annars null. */
  inboundVersionRule: EdielInboundVersionRule | null
}

function stockholmIsoDate(date: Date): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function normalizeGuideRevision(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

function normalizeFamily(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase()
}

function canonicalGuideFamily(family: string): EdielGuideFamily | null {
  if (family === 'UTILTS_ERR') return 'UTILTS'
  if (family === 'PRODAT' || family === 'UTILTS' || family === 'APERAK' || family === 'CONTRL') {
    return family
  }
  return null
}

/** För fristående filer och regelrader utan original. En känd familj är
 * inte ett versionsgodkännande. Riktning och datum prövas av selectRulebookVersion. */
export function aperakSourceForAssociation(
  association: string | null | undefined,
  referenceDate: string,
): 'PRODAT' | 'UTILTS' | null {
  const code = normalizeFamily(association)
  if (!code || !AUTHORITATIVE_EDIEL_GUIDES.some(guide =>
    guide.family === 'APERAK' && guide.associationAssignedCode === code)) return null
  return edielVersionFamilyForAssociation(code, referenceDate)
}

/** APERAK följer originalets familj: PRODAT-APERAK och UTILTS-APERAK har var sin versionsregel. */
function aperakVersionFamily(sourceMessageFamily: string | null | undefined): 'PRODAT' | 'UTILTS' {
  const sourceFamily = normalizeFamily(sourceMessageFamily)
  if (sourceFamily === 'PRODAT') return 'PRODAT'
  if (sourceFamily === 'UTILTS' || sourceFamily === 'UTILTS_ERR') return 'UTILTS'
  throw new Error(`ediel_aperak_source_family_required:${sourceFamily || 'missing'}`)
}

/**
 * Den version som sparas som meddelandets version: PRODAT sparar anvisningen (t.ex. 26A),
 * UTILTS och APERAK associationskoden (UNH/S009/0057) och CONTRL regelregistrets version.
 */
function runtimeVersionForGuide(family: string, guide: ReturnType<typeof resolveAuthoritativeEdielGuide>, referenceDate: string): string {
  if (family === 'PRODAT') return normalizeGuideRevision(guide.guideRevision)
  if (family === 'UTILTS' || family === 'UTILTS_ERR' || family === 'APERAK') {
    if (!guide.associationAssignedCode) throw new Error(`ediel_runtime_version_association_missing:${family}:${guide.guideRevision}`)
    return guide.associationAssignedCode
  }
  if (family === 'CONTRL') return edielSendVersion('CONTRL', referenceDate)
  throw new Error(`ediel_runtime_version_family_unsupported:${family || 'missing'}`)
}

function messageTypeTokenFor(family: string, guide: ReturnType<typeof resolveAuthoritativeEdielGuide>, selectedVersion: string, sourceMessageFamily?: string | null): string {
  if (family === 'PRODAT') {
    if (!guide.associationAssignedCode) throw new Error(`ediel_runtime_version_association_missing:${family}:${guide.guideRevision}`)
    return `PRODAT:D:97A:UN:${guide.associationAssignedCode}`
  }
  if (family === 'APERAK') {
    return aperakVersionFamily(sourceMessageFamily) === 'PRODAT'
      ? `APERAK:D:96A:UN:${selectedVersion}`
      : `APERAK:D:04A:UN:${selectedVersion}`
  }
  if (family === 'CONTRL') return `CONTRL:2:2:UN:${selectedVersion}`
  if (family === 'UTILTS' || family === 'UTILTS_ERR') return `UTILTS:D:02B:UN:${selectedVersion}`
  return `${family}:${selectedVersion}`
}

/**
 * Source-controlled, effective-dated Ediel version selection.
 *
 * Versions are read from the Ediel rule registry (category version): PRODAT-VERSION-SAND,
 * PRODAT-VERSION-MOTTAG, UTILTS-VERSION and CONTRL-VERSION. Runtime selection never reads
 * route defaults or mutable DB message-rule rows, and has no date comparisons of its own.
 * Missing or ambiguous coverage throws instead of guessing latest. APERAK is never a
 * standalone version family: it must be resolved from the message family being acknowledged.
 */
export function selectRulebookVersion(input: {
  family: string | null | undefined
  code?: string | null
  asOf?: Date
  referenceDate?: string | null
  sourceMessageFamily?: string | null
}): RulebookVersionSelection {
  const family = normalizeFamily(input.family)
  const guideFamily = canonicalGuideFamily(family)
  if (!guideFamily) throw new Error(`ediel_runtime_version_family_unsupported:${family || 'missing'}`)

  const referenceDate = input.referenceDate?.trim() || stockholmIsoDate(input.asOf ?? new Date())
  const associationAssignedCode = family === 'APERAK'
    ? edielSendVersion(aperakVersionFamily(input.sourceMessageFamily), referenceDate)
    : null
  const acceptance = resolveEdielGuideAcceptance({ family: guideFamily, referenceDate, associationAssignedCode })
  const guide = acceptance.current
  const selectedVersion = runtimeVersionForGuide(family, guide, referenceDate)
  if (family === 'UTILTS_ERR' && selectedVersion !== edielSendVersion('UTILTS', referenceDate)) {
    throw new Error('utilts_err_version_guide_mismatch')
  }
  const acceptedVersions = [...new Set(acceptance.acceptedInbound.map((accepted) => runtimeVersionForGuide(family, accepted, referenceDate)))]
  const previousVersion = acceptedVersions.find((version) => version !== selectedVersion) ?? null
  const prodatScoped = family === 'PRODAT' || (family === 'APERAK' && aperakVersionFamily(input.sourceMessageFamily) === 'PRODAT')

  return {
    selectedVersion,
    previousVersion,
    acceptedVersions,
    messageTypeToken: messageTypeTokenFor(family, guide, selectedVersion, input.sourceMessageFamily),
    guideRevision: guide.guideRevision,
    effectiveFrom: guide.effectiveFrom,
    effectiveTo: guide.effectiveTo,
    sourceDocument: guide.documentName,
    inboundVersionRule: prodatScoped ? prodatInboundVersionRule(referenceDate) : null,
  }
}

/**
 * Regelregistrets beslut om versionen (UNH/S009/0057, fält 312) i ett mottaget PRODAT
 * eller PRODAT-APERAK vid mottagningsdagen (PRODAT-VERSION-MOTTAG). Utfallet fail bär
 * regelns vidFel (ERC 42, A904 312); i läge logg loggas beslutet men styr inte behandlingen.
 */
export function prodatInboundVersionDecision(input: { version: string | null | undefined; referenceDate: string }): RegelResultat {
  return evaluateRule('PRODAT-VERSION-MOTTAG', { version: String(input.version ?? '').trim().toUpperCase() }, `${input.referenceDate}T12:00:00Z`)
}

/** UNB/S004 (YYMMDD eller CCYYMMDD) som ISO-datum: dagen då interchangen skickades, annars null.
 * Ett sexsiffrigt datum (syntaxversion 3) läses som 20YY. */
export function edifactInterchangeIsoDate(s004Date: string | null | undefined): string | null {
  const value = String(s004Date ?? '').trim()
  const match = /^(\d{2})?(\d{2})(\d{2})(\d{2})$/.exec(value)
  if (!match) return null
  const iso = `${match[1] ?? '20'}${match[2]}-${match[3]}-${match[4]}`
  return Number.isFinite(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).toISOString().startsWith(iso) ? iso : null
}

/** Den tidigare fasta PRODAT-identiteten: registrets första associationskod (oförändrat beteende). */
const prodatUnhUtanPeriod = () => `PRODAT:D:97A:UN:${prodatAssociationCodes()[0] ?? ''}`

/**
 * Om ett mottaget UNH/S009 (PRODAT:D:97A:UN:<version>) tas emot vid datumet enligt
 * PRODAT-VERSION-MOTTAG (BD-01). I läge logg godtas också föregående periods versioner
 * (regelns `versioner`); strikt avvisning gäller först när perioden är aktiv. Saknas datum
 * eller period gäller den tidigare fasta kontrollen (första anvisningens version).
 */
export function prodatInboundUnhAccepted(unhType: readonly string[], referenceDate: string | null): boolean {
  let versioner: readonly string[] | null = null
  if (referenceDate) {
    try { versioner = prodatInboundVersionRule(referenceDate).versioner } catch { versioner = null }
  }
  if (!versioner) return unhType.join(':') === prodatUnhUtanPeriod()
  return unhType.length === 5 && unhType.slice(0, 4).join(':') === 'PRODAT:D:97A:UN' && versioner.includes(unhType[4])
}

/**
 * Datumet som fältkraven läses vid för ett mottaget PRODAT: den mottagna versionens anvisning
 * (UNH/S009) när den finns i registret, annars meddelandets datum. Inom övergångsfönstret får
 * föregående versions meddelande därmed föregående anvisnings fältkrav. Utan datum, eller före första anvisningen: null
 * (anroparens referensdatum gäller).
 */
export function prodatFieldRuleDate(unhVersion: string | null | undefined, referenceDate: string | null): string | null {
  if (!referenceDate) return null
  const guides = AUTHORITATIVE_EDIEL_GUIDES.filter((guide) => guide.family === 'PRODAT')
  const guide = guides.find((g) => g.associationAssignedCode === String(unhVersion ?? '').trim().toUpperCase())
  if (!guide) return guides.some((g) => g.effectiveFrom <= referenceDate) ? referenceDate : null
  if (referenceDate < guide.effectiveFrom) return guide.effectiveFrom
  if (guide.effectiveTo && referenceDate > guide.effectiveTo) return guide.effectiveTo
  return referenceDate
}
