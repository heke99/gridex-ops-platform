import { UTILTS_25_A_5_SOURCE } from './utilts25A5'
import { editionHash, getRule, param, periodAt, rulesForStage } from '@/lib/ediel/rules/registry'
import { STEG } from '@/lib/ediel/rules/defineRule'

/** Swedish U3 original, independent of the registered English prose witness.
 * The retained planning/operation/request matrix cells match U5: 105 row
 * vectors, with S08 omitted. This authorizes the existing physical R/X slice
 * only. It does not authorize U5 dependent/product rules for U3. */
export const UTILTS_25_A_3_SHARED_MATRIX_SOURCE = Object.freeze({
  guideRevision: '25-A-3', associationAssignedCode: 'E5SE5A', language: 'sv',
  document: '251001_Ediel_UTILTS-APERAK_Anvisning_version_25-A-3',
  sha256: 'a4ae498e5231df22e043ec24b93f97563095bb9880ee296683acf7a0f6973fff',
  effectiveFrom: '2025-06-01',
} as const)

/** P26.A §2.3 p35 defines future constraints, not operational authorization. */
export const EDIEL_ENERGY_SHARING_CAPABILITY = Object.freeze({
  id: 'energy_sharing', effectiveFrom: '2027-01-01', activation: 'held',
  messageCodes: Object.freeze(['Z13', 'Z14', 'Z15', 'Z18']),
  forbiddenTransactionReasons: Object.freeze(['S18']),
  measurementResolution: '15_minutes', measurementMethod: '15_minutes', installationType: 'production',
  source: Object.freeze({ document: '260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B',
    sha256: '83c2f1d2915851d2e670731f6ab404ef06c9b9def282afbafdfa0eda836a6e95', section: '2.3', page: 35 }),
  requiredActivationEvidence: Object.freeze(['legal_authority_decision', 'process_authority_decision', 'versioned_capability_owner_register']),
} as const)


export type EdielGuideFamily = 'PRODAT' | 'UTILTS' | 'APERAK' | 'CONTRL'

export type AuthoritativeEdielGuide = {
  family: EdielGuideFamily
  guideRevision: string
  associationAssignedCode: string | null
  documentName: string
  latestUpdated: string
  effectiveFrom: string
  effectiveTo: string | null
  /** Source correction, distinct from a fabricated historical validity end. */
  supersededFrom?: string
  supersededBy?: string
  primarySource?: typeof UTILTS_25_A_5_SOURCE
  semanticEffectiveFrom?: string
  activationDates?: readonly string[]
  authority: 'Svenska kraftnät'
  certificationScope: 'production_current' | 'future_effective' | 'technical_rules'
  fieldMatrixStatus: 'certified' | 'pending' | 'not_applicable'
}

export type EdielGuideAcceptance = {
  current: AuthoritativeEdielGuide
  acceptedInbound: readonly AuthoritativeEdielGuide[]
  acceptedOutbound: readonly [AuthoritativeEdielGuide]
  previousGuideGraceActive: boolean
}

/**
 * Fältmatrisen för en PRODAT-anvisning är certifierad när versionsregeln anger det
 * (`faltmatris: 'certifierad'`) och registret bär fältdata över bytet: varje handskriven
 * PRODAT-regel som gäller sista dagen före anvisningen har också en period från anvisningens
 * första dag. Saknas en sådan period stoppas sändningen (assertGuideFieldMatrixCertified).
 */
function prodatFaltmatrisStatus(forsta: { params: { faltmatris?: unknown }; giltigFran: string }, foregaendeSlut: string | null): AuthoritativeEdielGuide['fieldMatrixStatus'] {
  if (forsta.params.faltmatris !== 'certifierad') return 'pending'
  if (!foregaendeSlut) return 'certified'
  return prodatFaltdataSaknas(foregaendeSlut, forsta.giltigFran).length ? 'pending' : 'certified'
}

/** Handskrivna PRODAT-regler som gäller `fore` men saknar period vid `start` (registrets fältdata över ett anvisningsbyte). */
export function prodatFaltdataSaknas(fore: string, start: string): readonly string[] {
  // Urvalet skrivs ut i varje anrop: spårningskontrollen (ediel-rule-route-tracing) kräver att varje
  // rulesForStage utanför fältkraven synligt läser bara handskrivna regler.
  return STEG.flatMap((steg) => {
    const vid = new Set(rulesForStage(steg, { familj: 'PRODAT', ursprung: 'handskriven' }, registerTid(start)).map((rule) => rule.id))
    return rulesForStage(steg, { familj: 'PRODAT', ursprung: 'handskriven' }, registerTid(fore)).filter((rule) => !vid.has(rule.id)).map((rule) => rule.id)
  })
}

/**
 * Anvisning, version (UNH/S009/0057) och giltighet för PRODAT och PRODAT-APERAK läses ur
 * regelregistret (PRODAT-VERSION-SAND): perioderna med samma anvisning ger guidens
 * giltighet, och periodens första version är guidens associationskod. Fältmatrisens status
 * följer också registret (prodatFaltmatrisStatus).
 */
function prodatAnvisning(anvisning: '26-A' | '27-A'): Pick<AuthoritativeEdielGuide, 'guideRevision' | 'associationAssignedCode' | 'effectiveFrom' | 'effectiveTo' | 'fieldMatrixStatus'> {
  const alla = getRule('PRODAT-VERSION-SAND').perioder
  const perioder = alla.filter((period) => period.params.anvisning === anvisning)
  const forsta = perioder.at(0)
  const sista = perioder.at(-1)
  if (!forsta?.giltigFran || !sista) throw new Error(`ediel_guide_version_rule_missing:PRODAT:${anvisning}`)
  const foregaende = alla.at(alla.indexOf(forsta) - 1)
  return {
    guideRevision: anvisning,
    associationAssignedCode: forsta.params.versioner[0],
    effectiveFrom: forsta.giltigFran,
    effectiveTo: sista.giltigTill,
    fieldMatrixStatus: prodatFaltmatrisStatus({ params: forsta.params, giltigFran: forsta.giltigFran }, alla.indexOf(forsta) > 0 ? foregaende?.giltigTill ?? null : null),
  }
}

function freezeGuideRegistry(guides: readonly AuthoritativeEdielGuide[]): readonly AuthoritativeEdielGuide[] {
  for (const guide of guides) {
    if (guide.activationDates) Object.freeze(guide.activationDates)
    Object.freeze(guide)
  }
  return Object.freeze(guides)
}


/**
 * Effective-dated Swedish Ediel source registry.
 *
 * Rules in this file are deliberately limited to dates and identifiers that are
 * explicitly stated in the authoritative Swedish Ediel guides. Never infer a
 * validity date from a file name, Git timestamp or association-assigned code.
 *
 * Important: UNH/S009/0057 is not by itself a guide-revision identifier. The
 * Swedish UTILTS guides 25-A-3/4/5 use E5SE5A. The actual Swedish25-A-5
 * cover establishes 2026-10-01 and supersedes the registered U4 selection.
 * Retained U4 originals remain named U4. Runtime rule selection therefore has
 * to use both the association-assigned code and the business/reference date.
 *
 * APERAK is source-family bound. The 26-A/16-B label in the PRODAT document is
 * the electricity/gas PRODAT scope and must never be modeled as a generic
 * APERAK revision. PRODAT-origin APERAK follows the PRODAT source profile
 * (E2SE6A); UTILTS-origin APERAK follows the corresponding UTILTS guide
 * (E5SE5A). A caller that cannot identify that source profile must fail closed.
 */
export const AUTHORITATIVE_EDIEL_GUIDES: readonly AuthoritativeEdielGuide[] = freezeGuideRegistry([
  {
    family: 'UTILTS',
    guideRevision: '25-A-3',
    associationAssignedCode: 'E5SE5A',
    documentName: '251001_Ediel_UTILTS-APERAK_User_Guide_Version_25-A-3',
    latestUpdated: '2025-10-01',
    effectiveFrom: '2025-06-01',
    effectiveTo: '2026-09-30',
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'UTILTS',
    guideRevision: '25-A-4',
    associationAssignedCode: 'E5SE5A',
    documentName: '260331_Ediel_UTILTS-APERAK_User_Guide_Version_25-A-4',
    latestUpdated: '2026-08-05',
    effectiveFrom: '2026-10-01',
    effectiveTo: null,
    supersededFrom: '2026-10-01',
    supersededBy: '25-A-5',
    authority: 'Svenska kraftnät',
    certificationScope: 'future_effective',
    // The active-message field matrix is the certified 25-A-3 base plus the
    // explicit 25-A-4 overlay in utilts25A4.ts. Removed S08-only fields and
    // processability/code-list changes are versioned there; no duplicated
    // independent matrix is allowed.
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'UTILTS',
    guideRevision: '25-A-5',
    associationAssignedCode: 'E5SE5A',
    documentName: UTILTS_25_A_5_SOURCE.document,
    latestUpdated: UTILTS_25_A_5_SOURCE.published,
    effectiveFrom: UTILTS_25_A_5_SOURCE.effectiveFrom,
    effectiveTo: null,
    primarySource: UTILTS_25_A_5_SOURCE,
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    // Qualified shared active-field matrix plus the Swedish U5 policy overlay.
    // Runtime/registry activation still requires the actual named source witness.
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'PRODAT',
    ...prodatAnvisning('26-A'),
    // P 26.A revision 4 (2026-11-04) är gällande 26.A (V02). Dokumentnamnet här är källspårets
    // identitet: databasens projektioner (teknisk förväntan, kvittens- och svarsguide) binder
    // sourceTrace till exakt detta namn och avvisar annars med
    // ediel_technical_expectation_source_trace_required. Namnet byts först tillsammans med en
    // migrering som bygger om projektionerna (fältmatrisen, steg 7).
    documentName: '260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B',
    latestUpdated: '2026-06-30',
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    // 77 fields x 13 message functions are materialized immutably in
    // lib/ediel/prodat/prodatFaltPlacering.ts. DB rows are projections only.
    // fieldMatrixStatus följer registret (prodatAnvisning).
  },
  {
    family: 'APERAK',
    ...prodatAnvisning('26-A'),
    // Samma källspårsidentitet som PRODAT 26-A ovan.
    documentName: '260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B',
    latestUpdated: '2026-06-30',
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    // This is the PRODAT-origin APERAK profile. 16-B in the source document is
    // the GAS PRODAT profile, not an APERAK guide revision.
  },
  {
    family: 'APERAK',
    guideRevision: '25-A-3',
    associationAssignedCode: 'E5SE5A',
    documentName: '251001_Ediel_UTILTS-APERAK_User_Guide_Version_25-A-3',
    latestUpdated: '2025-10-01',
    effectiveFrom: '2025-06-01',
    effectiveTo: '2026-09-30',
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'APERAK',
    guideRevision: '25-A-4',
    associationAssignedCode: 'E5SE5A',
    documentName: '260331_Ediel_UTILTS-APERAK_User_Guide_Version_25-A-4',
    latestUpdated: '2026-08-05',
    effectiveFrom: '2026-10-01',
    effectiveTo: null,
    supersededFrom: '2026-10-01',
    supersededBy: '25-A-5',
    authority: 'Svenska kraftnät',
    certificationScope: 'future_effective',
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'APERAK',
    guideRevision: '25-A-5',
    associationAssignedCode: 'E5SE5A',
    documentName: UTILTS_25_A_5_SOURCE.document,
    latestUpdated: UTILTS_25_A_5_SOURCE.published,
    effectiveFrom: UTILTS_25_A_5_SOURCE.effectiveFrom,
    effectiveTo: null,
    primarySource: UTILTS_25_A_5_SOURCE,
    authority: 'Svenska kraftnät',
    certificationScope: 'production_current',
    fieldMatrixStatus: 'certified',
  },
  {
    family: 'CONTRL',
    guideRevision: '24-A-6',
    associationAssignedCode: null,
    documentName: '260220_Ediel-anvisning-generella_tekniska_regler_version_24-A-6',
    latestUpdated: '2026-02-20',
    effectiveFrom: '2024-04-01',
    activationDates: ['2024-04-01', '2024-10-01'],
    effectiveTo: null,
    authority: 'Svenska kraftnät',
    certificationScope: 'technical_rules',
    fieldMatrixStatus: 'not_applicable',
  },
  // P 27.A r1 (E2SE7A) från 2027-04-01 (V03). Fältmatrisen är certifierad via registret
  // (steg 7): versionsregeln anger det och alla handskrivna PRODAT-regler har 27.A-perioder.
  // Saknas en period blir guiden `pending`, och sändning med den stoppas.
  {
    family: 'PRODAT',
    ...prodatAnvisning('27-A'),
    documentName: '261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B',
    latestUpdated: '2026-11-04',
    authority: 'Svenska kraftnät',
    certificationScope: 'future_effective',
  },
  {
    family: 'APERAK',
    ...prodatAnvisning('27-A'),
    documentName: '261104_Ediel_PRODAT_APERAK_Anvisning_version_27-A_16-B',
    latestUpdated: '2026-11-04',
    authority: 'Svenska kraftnät',
    certificationScope: 'future_effective',
  },
])

function normalizeDate(value: string): string {
  const normalized = String(value ?? '').trim().slice(0, 10)
  // Keep the existing date-prefix contract; do not reinterpret a caller's
  // timestamp in the server timezone. Reject dates JS would silently roll over.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || normalized.startsWith('0000-')) {
    throw new Error('ediel_guide_reference_date_invalid')
  }
  const date = new Date(`${normalized}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new Error('ediel_guide_reference_date_invalid')
  }
  return normalized
}

/**
 * Jämför en guide som frystes i en publicerad databasutgåva (till exempel det nationella
 * meddelandehuvudets källutgåva) med den registrerade guiden för referensdagen. Varje fält ska
 * vara lika. Ett undantag: slutdatumet. En utgåva som frystes innan regelregistret gav guiden
 * ett slutdatum bär effectiveTo null; den gäller fortfarande så länge referensdagen ligger inom
 * den registrerade guidens giltighet. Ett fruset slutdatum som avviker, eller en referensdag
 * efter det registrerade slutdatumet, är ingen matchning.
 */
export function frozenEdielGuideMatchesRegistered(
  registered: Readonly<Record<string, unknown>>,
  frozen: Readonly<Record<string, unknown>>,
  referenceDate: string,
): boolean {
  if (JSON.stringify(Object.keys(registered).sort()) !== JSON.stringify(Object.keys(frozen).sort())) return false
  return Object.entries(registered).every(([key, value]) => {
    const other = Object.hasOwn(frozen, key) ? frozen[key] : undefined
    if (JSON.stringify(value) === JSON.stringify(other)) return true
    return key === 'effectiveTo' && other === null && typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate) && referenceDate <= value
  })
}

export function resolveAuthoritativeEdielGuide(input: {
  family: EdielGuideFamily
  referenceDate: string
  associationAssignedCode?: string | null
}): AuthoritativeEdielGuide {
  const date = normalizeDate(input.referenceDate)
  const association = String(input.associationAssignedCode ?? '').trim().toUpperCase()
  const candidates = AUTHORITATIVE_EDIEL_GUIDES.filter((guide) => {
    if (guide.family !== input.family) return false
    if (guide.effectiveFrom > date) return false
    if (guide.effectiveTo && guide.effectiveTo < date) return false
    if (guide.supersededFrom && guide.supersededFrom <= date) return false
    if (association && guide.associationAssignedCode?.toUpperCase() !== association) return false
    return true
  })

  if (candidates.length !== 1) {
    if (candidates.length === 0 && input.family === 'UTILTS') {
      const firstCompatibleGuide = AUTHORITATIVE_EDIEL_GUIDES
        .filter((guide) => {
          if (guide.family !== 'UTILTS') return false
          if (association && guide.associationAssignedCode?.toUpperCase() !== association) return false
          return true
        })
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null
      if (firstCompatibleGuide && date < firstCompatibleGuide.effectiveFrom) {
        throw new Error(`utilts_profile_not_effective:${date}`)
      }
    }
    throw new Error(`ediel_guide_resolution_${candidates.length === 0 ? 'missing' : 'ambiguous'}:${input.family}:${date}:${association || 'none'}`)
  }
  return candidates[0]
}

/** Tidpunkt mitt på dagen (UTC) för registrets uppslag av ett kalenderdatum. */
function registerTid(date: string): string {
  return `${date}T12:00:00Z`
}

export type EdielInboundVersionRule = Readonly<{
  ruleId: 'PRODAT-VERSION-MOTTAG'
  editionHash: string
  lage: 'logg' | 'aktiv' | 'manuell'
  /** Versioner som tas emot vid datumet (i läge logg också föregående periods). */
  versioner: readonly string[]
  /** Versioner som regeln själv tillåter vid datumet. */
  striktaVersioner: readonly string[]
}>

/**
 * Tillåtna versioner vid mottagning av PRODAT och PRODAT-APERAK (PRODAT-VERSION-MOTTAG).
 * I läge logg styr regeln ännu inte avvisning: det som den föregående perioden tog emot
 * tas fortfarande emot, och regelns striktare lista lämnas ut för loggning.
 */
export function prodatInboundVersionRule(referenceDate: string): EdielInboundVersionRule {
  const date = normalizeDate(referenceDate)
  const id = 'PRODAT-VERSION-MOTTAG' as const
  const period = periodAt(id, registerTid(date))
  const perioder = getRule(id).perioder as readonly (typeof period)[]
  const strikta = [...(period.params.versioner as readonly string[])]
  const foregaende = perioder.at(perioder.indexOf(period) - 1)
  const versioner = period.lage === 'logg' && perioder.indexOf(period) > 0 && foregaende
    ? [...new Set([...strikta, ...(foregaende.params.versioner as readonly string[])])]
    : strikta
  return Object.freeze({ ruleId: id, editionHash: editionHash(), lage: period.lage, versioner: Object.freeze(versioner), striktaVersioner: Object.freeze(strikta) })
}

/** UNH/S009/0057 som sänds för familjen vid datumet, ur regelregistret. */
export function edielSendVersion(family: 'PRODAT' | 'UTILTS' | 'CONTRL', referenceDate: string): string {
  const at = registerTid(normalizeDate(referenceDate))
  const versioner: readonly string[] = family === 'PRODAT' ? param('PRODAT-VERSION-SAND', 'versioner', at)
    : family === 'UTILTS' ? param('UTILTS-VERSION', 'versioner', at)
      : param('CONTRL-VERSION', 'versioner', at)
  const version = versioner.at(0)
  if (!version) throw new Error(`ediel_send_version_missing:${family}:${referenceDate}`)
  return version
}

/** Familjen vars versionsregler gäller en associationskod (PRODAT eller UTILTS), annars null. */
export function edielVersionFamilyForAssociation(association: string, referenceDate: string): 'PRODAT' | 'UTILTS' | null {
  const code = String(association ?? '').trim().toUpperCase()
  if (!code) return null
  const at = registerTid(normalizeDate(referenceDate))
  const prodat = getRule('PRODAT-VERSION-SAND').perioder.some((period) => (period.params.versioner as readonly string[]).includes(code))
  if (prodat) return 'PRODAT'
  return (param('UTILTS-VERSION', 'versioner', at) as readonly string[]).includes(code) ? 'UTILTS' : null
}

/**
 * Mottagning: under två veckor från och med att en ny anvisning börjar gälla hanteras
 * också den närmast föregående giltiga anvisningen (BD-01). Vilka anvisningar som tas
 * emot ett visst datum står i regelregistret: PRODAT-VERSION-MOTTAG för PRODAT och
 * PRODAT-APERAK, UTILTS-VERSION för UTILTS och UTILTS-APERAK. Sändning använder alltid
 * den gällande anvisningen.
 */
export function resolveEdielGuideAcceptance(input: {
  family: EdielGuideFamily
  referenceDate: string
  associationAssignedCode?: string | null
}): EdielGuideAcceptance {
  const date = normalizeDate(input.referenceDate)
  const association = String(input.associationAssignedCode ?? '').trim().toUpperCase()
  const current = prodatForegaendeVersion(input.family, association, date)
    ? resolveAuthoritativeEdielGuide({ family: input.family, referenceDate: date, associationAssignedCode: input.family === 'APERAK' ? edielSendVersion('PRODAT', date) : null })
    : resolveAuthoritativeEdielGuide({ family: input.family, referenceDate: date, associationAssignedCode: association || null })

  const versionFamily = input.family === 'APERAK'
    ? edielVersionFamilyForAssociation(current.associationAssignedCode ?? '', date)
    : input.family === 'CONTRL' ? null : input.family
  const sammaFamilj = (guide: AuthoritativeEdielGuide) => guide.family === current.family && guide !== current
  const tidigare = versionFamily === 'PRODAT'
    ? AUTHORITATIVE_EDIEL_GUIDES.filter((guide) => sammaFamilj(guide)
      && prodatInboundVersionRule(date).versioner.includes(guide.associationAssignedCode ?? ''))
    : versionFamily === 'UTILTS'
      ? AUTHORITATIVE_EDIEL_GUIDES.filter((guide) => sammaFamilj(guide)
        && (!association || guide.associationAssignedCode?.toUpperCase() === association)
        && (param('UTILTS-VERSION', 'mottagAnvisningar', registerTid(date)) as readonly string[]).includes(guide.guideRevision))
      : []
  const previousGuideGraceActive = tidigare.length > 0

  return {
    current,
    acceptedInbound: Object.freeze([current, ...tidigare]),
    acceptedOutbound: [current],
    previousGuideGraceActive,
  }
}

/**
 * En mottagen PRODAT- eller PRODAT-APERAK-version som inte är den gällande men som
 * versionsregeln tar emot vid datumet (BD-01: E2SE6A 2027-04-01–04-14). Den gällande guiden är
 * då dagens, och den föregående guiden ingår bland de godtagna (acceptedInbound).
 */
function prodatForegaendeVersion(family: EdielGuideFamily, association: string, date: string): boolean {
  if (!association || (family !== 'PRODAT' && family !== 'APERAK')) return false
  // Utan PRODAT-period vid datumet (före 26.A) gäller guideregistrets vanliga, felstängda uppslag.
  if (!rulesForStage('validering', { familj: 'PRODAT', ursprung: 'handskriven' }, registerTid(date)).some((rule) => rule.id === 'PRODAT-VERSION-MOTTAG')) return false
  if (edielVersionFamilyForAssociation(association, date) !== 'PRODAT') return false
  if (association === edielSendVersion('PRODAT', date)) return false
  return prodatInboundVersionRule(date).versioner.includes(association)
}

export function resolveAcceptedInboundEdielGuides(input: {
  family: EdielGuideFamily
  referenceDate: string
  associationAssignedCode?: string | null
}): readonly AuthoritativeEdielGuide[] {
  return resolveEdielGuideAcceptance(input).acceptedInbound
}

export function getCurrentUtiltsGuide(referenceDate: string): AuthoritativeEdielGuide {
  return resolveAuthoritativeEdielGuide({
    family: 'UTILTS',
    referenceDate,
    associationAssignedCode: 'E5SE5A',
  })
}

/** PRODAT-associationskoderna (UNH/S009/0057) i registret, i giltighetsordning: E2SE6A, E2SE7A. */
export function prodatAssociationCodes(): readonly string[] {
  return [...new Set(AUTHORITATIVE_EDIEL_GUIDES.filter((guide) => guide.family === 'PRODAT')
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    .map((guide) => guide.associationAssignedCode).filter((code): code is string => Boolean(code)))]
}

export function assertGuideFieldMatrixCertified(guide: AuthoritativeEdielGuide): void {
  if (guide.fieldMatrixStatus !== 'certified') {
    throw new Error(`ediel_guide_field_matrix_not_certified:${guide.family}:${guide.guideRevision}`)
  }
}

import aiListSourceManifest from '@/docs/ediel/masterplan-v2/registers/source_manifest.json'
/** AI14.A.3 is a separate technical list source, not an UNH guide family.
 * Frozen annex/register source controls its format switch and identifiers;
 * transport/readiness codecs expose this profile without choosing other dates. */
export const AUTHORITATIVE_AI_LIST_PROFILE = Object.freeze({
  sourceId:'AI',guideRevision:'14.A.3',technicalVersion:'Ver20140401',
  sourceSha256:aiListSourceManifest.find(source=>source.id==='AI')!.sha256,
  validFrom:'2025-10-01',format:'CSV',supplierOutboundType:'AI',
} as const)
