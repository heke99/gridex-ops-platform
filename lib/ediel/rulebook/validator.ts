import type {ReceivedZ02EndUserAddressContext} from '@/lib/ediel/prodat/receivedZ02EndUserAddressContext'
import {qualifyAssignedProdatHeaderNegativeAck} from '@/lib/ediel/ack/prodatAssignedHeaderNegativeAckValidation'
import {requiresBilateralProdatOutboundOwner,qualifyPersistedBilateralProdatOutboundOriginal,bilateralProdatOutboundDraftQualified,type QualifiedBilateralProdatOutboundDraft} from '@/lib/ediel/production/bilateralProdatOutboundDraft'
import {technicalSyntaxAckQualification,readPersistedEdielTechnicalContrlBasis,type TechnicalSyntaxAckEvidence} from '@/lib/ediel/ack/technicalSyntaxAuthority'
import {commonHeaderOriginalSource,prodatCommonHeaderRejectionQualification,readPersistedProdatCommonHeaderNegativeAckBasis,type ProdatCommonHeaderRejectionEvidence} from '@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {readSourceBoundAckRulePackEvidence,readPersistedOutboundAckRulePackEvidence,sourceQualifiedOutboundAck,sourceBoundAckCanonicalPolicy,type SourceQualifiedOutboundAck} from '@/lib/ediel/core/ackSourceRulePackEvidence'
import { isProdatCalendarMinute } from '@/lib/ediel/prodat/render/dates'
import {validateCanonicalAckGuide} from './ackGuidePolicy'
import { prodatSharingHold, requestedEdielCapability, type EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import { canonicalAdmissionDate, resolveCanonicalMessagePolicy, resolveEdielMessageTimeAnchors } from '@/lib/ediel/core/messagePolicy'
import { stockholmBusinessDate } from '@/lib/ediel/core/executionContext'
import { prodatInterchangeFreeTextSendIssues } from '@/lib/ediel/prodat/prodatFreeText'
import {gasApplicabilitySendIssue} from '@/lib/ediel/prodat/prodatGasAuthority'
import {validateProdatGasApplicability} from './prodatGasApplicabilityPolicy'
import type {GasSerialChangeSelection} from '@/lib/ediel/prodat/prodatGasApplicability'
import {deathStatusSendIssue,assertDeathStatusContextMatches,type DeathStatusValidationContext} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {validateProdatDeathStatus} from './prodatDeathStatusPolicy'
import type {DeathSelection} from '@/lib/ediel/prodat/prodatDeathStatus'
import type {MeterChangeSelection} from '@/lib/ediel/prodat/prodatMeterChangeFacts'
import {meterChangeSendIssue} from '@/lib/ediel/prodat/prodatMeterChangeAuthority'
import {validateProdatMeterChange} from './prodatMeterChangePolicy'
import {evaluateProdatTransactionReason} from '@/lib/ediel/prodat/prodatTransactionReason'
import {reportingAuthorityIssue} from '@/lib/ediel/prodat/prodatReportingPermissionAuthority'
import type {ExpectedContext} from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import {validateProdatReportingPermission} from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import {prodatDateEventAuthorityIssue} from '@/lib/ediel/prodat/prodatDateEventAuthority'
import {validateProdatDateEvents} from './prodatDateEventPolicy'
import type {ProdatDateEventRow,ProdatDateEventValidationContext} from '@/lib/ediel/prodat/prodatDateEventAuthority'
import {validateProdatInvoicee} from '@/lib/ediel/rulebook/prodatInvoiceePolicy'
import {validateProdatEndUserAddress} from './prodatEndUserAddressPolicy'
import { validateProdatRegisterPayload } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import { prodatSendMessageScopeIssue } from '@/lib/ediel/prodat/prodatSendMessageScope'
import { validateProdatSubtypePayload } from '@/lib/ediel/rulebook/prodatSubtypePolicy'
import { readProdatRegisterEvidence } from '@/lib/ediel/prodat/prodatRegisterEvidence'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna } from '@/lib/ediel/core/una'
import type { CreateEdielMessageInput, EdielDirection, EdielMessageRow } from '@/lib/ediel/types'
import {isRequestedChangeBasisQualified,requestedChangeRegisterFacts,requestedChangeWireDeathSelection,type RequestedChangeBasis} from '@/lib/ediel/production/requestedChangeSource'
import { parseRulebookMessage, type ParsedRulebookMessage } from '@/lib/ediel/rulebook/messageParser'
import { parseRulebookWirePayload } from './messageFormatParser'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import { resolveCanonicalEdielPolicy, isCanonicalProdatOwnWireDependentCondition, type CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { raiseRuleReserveHoldAlarm } from '@/lib/ediel/ruleReserveHoldAlarm'
import type { RegelUtfall } from '@/lib/ediel/prodat/mottagning/registerregler'
import { usesUtiltsAperakProfile } from '@/lib/ediel/aperakEngine'
import { resolveCanonicalRulePack } from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { edielSendVersion, edielVersionFamilyForAssociation, frozenEdielGuideMatchesRegistered, prodatInboundVersionRule, resolveEdielGuideAcceptance } from '@/lib/ediel/rulebook/guideRegistry'
import type { RegistryRulePackSnapshot } from '@/lib/ediel/rulebook/fieldRuleRegistry'
import { fieldRulesForMessage, validateFieldMatrixPayload, type RulebookFieldRule } from '@/lib/ediel/rulebook/fieldMatrix'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { getRulebookRule, normalizeRulebookToken, processGroupForMessage } from '@/lib/ediel/rulebook/rulebook'
import { validateProdatApplicationReference } from '@/lib/ediel/rulebook/prodatRulebook'
import { canonicalProdatProfileForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { canonicalProdatSubtypeAlias } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import type { ProdatDependentConditionEvaluation } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type {CustomerMasterdataValidationContext} from '@/lib/ediel/production/customerMasterdataSource'
import {customerMasterdataSendIssue,customerMasterdataRenderingIssue,type CustomerMasterdataSourceRow,type CustomerMasterdataRenderingSource} from '@/lib/ediel/prodat/customerMasterdataAuthority'

// ---------------------------------------------------------------------------
// Den grundläggande valideringen för familjer utan kanonisk motor (tidigare
// validatorLegacy.ts, inflyttad i steg 6). Nås bara genom validatorn nedan.
// ---------------------------------------------------------------------------

type LegacyRulebookValidationInput = {
  family?: string | null
  code?: string | null
  processGroup?: string | null
  routeScope?: string | null
  applicationReference?: string | null
  rawPayload?: string | null
  parsed?: ParsedRulebookMessage | null
  mode?: 'send' | 'parse' | 'test'
  roleCode?: string | null
  direction?: EdielDirection | 'both' | null
  environment?: EdielEnvironment | 'all' | null
  version?: string | null
  companyId?: string | null
  businessDate?: string | null
  fieldRules?: readonly RulebookFieldRule[] | null
  fieldRuleSource?: 'static' | 'registry'
  rulePackSnapshot?: RegistryRulePackSnapshot | null
}

type LegacyRulebookValidationResult = {
  ok: boolean
  blocking: boolean
  family: string | null
  code: string | null
  processGroup: string
  expectedApplicationReference: string | null
  parsed: ParsedRulebookMessage | null
  issues: EdielRulebookIssue[]
  fieldRuleSource: 'static' | 'registry'
  rulePackSnapshot: RegistryRulePackSnapshot | null
}

function legacyIssue(input: EdielRulebookIssue): EdielRulebookIssue {
  return { blocking: input.severity === 'error', ...input }
}

function detectCompositeBgmCode(code: string | null): boolean {
  return Boolean(code && /^Z\d{2}[A-Z]+$/i.test(code))
}

function normalizeProcessGroupAlias(value: string | null | undefined): string {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'customer_masterdata' || normalized.includes('customer_masterdata') || normalized.includes('customer_info') || normalized.includes('data_request') || normalized.includes('facility_contract')) return 'customer_masterdata'
  if (normalized === 'supplier_switch' || normalized.includes('supplier_switch') || normalized.includes('switch') || normalized === 'move_in' || normalized.includes('supply_termination')) return 'supplier_switch'
  if (normalized === 'metering_access' || normalized.includes('metering_access') || normalized.includes('permission')) return 'metering_access'
  if (normalized === 'meter_values' || normalized.includes('meter_value') || normalized.includes('utilts')) return 'meter_values'
  if (normalized === 'ediel_ack' || normalized.includes('ack')) return 'ediel_ack'
  if (normalized === 'ai_list' || normalized.includes('ai_list') || normalized.includes('bi_list')) return 'ai_list'
  return normalized
}

function normalizeProcessGroupInput(value: string | null | undefined, family: string | null, code: string | null): string {
  if (family === 'PRODAT') {
    return canonicalProdatProfileForMessage(code)?.processGroup ?? 'unknown'
  }
  const normalized = normalizeProcessGroupAlias(value)
  return normalized || processGroupForMessage(family, code)
}

function deriveEdielRoleCode(input: {
  family?: string | null
  code?: string | null
  applicationReference?: string | null
  roleCode?: string | null
}): string | null {
  const explicit = normalizeRulebookToken(input.roleCode)
  if (explicit === 'DDQ' || explicit === 'DGI') return explicit

  if (normalizeRulebookToken(input.family) === 'PRODAT') {
    const canonical = canonicalProdatProfileForMessage(input.code)
    if (!canonical) return null
    return canonical.applicationReference.includes('DGI') ? 'DGI' : 'DDQ'
  }

  const reference = normalizeRulebookToken(input.applicationReference)
  if (reference.includes('DGI')) return 'DGI'
  if (reference.includes('DDQ')) return 'DDQ'
  return null
}

function ensureNoMixedProdatFunctions(rawPayload: string | null | undefined, issues: EdielRulebookIssue[]) {
  if (!rawPayload) return
  const bgmCodes = Array.from(new Set(Array.from(rawPayload.matchAll(/BGM\+([A-Z0-9]+)/gi)).map((match) => match[1]?.toUpperCase()).filter(Boolean)))
  const prodatCodes = bgmCodes.filter((code) => /^Z\d{2}$/.test(code))
  if (prodatCodes.length > 1) {
    issues.push(legacyIssue({ severity: 'error', code: 'PRODAT_MIXED_FUNCTIONS', title: 'Flera PRODAT-funktioner i samma payload', description: `Payload innehåller ${prodatCodes.join(', ')}. PRODAT-funktioner får inte blandas i samma överföring.` }))
  }
}

function stockholmDate(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function normalizeBusinessDate(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const digits = raw.replace(/\D/g, '')
  if (digits.length >= 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  return null
}

function businessDateForRulePack(input: LegacyRulebookValidationInput, parsed: ParsedRulebookMessage | null): string {
  const explicit = normalizeBusinessDate(input.businessDate)
  if (explicit) return explicit
  const documentDate = parsed?.rawSegments
    .find((segment) => /^DTM\+137:/i.test(segment))
    ?.replace(/^DTM\+137:/i, '')
    .split(':')[0]
  return normalizeBusinessDate(documentDate) ?? stockholmDate()
}

export function validateLegacyRulebookMessage(input: LegacyRulebookValidationInput): LegacyRulebookValidationResult {
  const parsed = input.rawPayload ? parseRulebookWirePayload({rawPayload:input.rawPayload,family:input.family}) : input.parsed ?? null
  const family = normalizeRulebookToken(input.family ?? parsed?.family ?? null) || null
  const code = normalizeRulebookToken(input.code ?? parsed?.code ?? null) || null
  const canonicalProdat = family === 'PRODAT' ? canonicalProdatProfileForMessage(code) : null
  const processGroup = normalizeProcessGroupInput(input.processGroup ?? input.routeScope ?? parsed?.processGroup, family, code)
  const expectedApplicationReference = canonicalProdat?.applicationReference ?? null
  const actualApplicationReference = input.applicationReference ?? parsed?.applicationReference ?? null
  const issues: EdielRulebookIssue[] = [...(parsed?.errors ?? []).map((description) => legacyIssue({ severity: 'error', code: 'PARSER_ERROR', title: 'Parserfel', description }))]
  for (const warning of parsed?.warnings ?? []) issues.push(legacyIssue({ severity: 'warning', code: 'PARSER_WARNING', title: 'Parser-varning', description: warning }))

  const rule = getRulebookRule(family, code)
  if (!rule && family && code) {
    issues.push(legacyIssue({ severity: family === 'PRODAT' ? 'error' : 'warning', code: 'RULEBOOK_RULE_MISSING', title: 'Regel saknas', description: `Ingen canonical regel hittades för ${family} ${code}.` }))
  }

  if (family === 'PRODAT') {
    if (!canonicalProdat) {
      issues.push(legacyIssue({ severity: 'error', code: 'PRODAT_CANONICAL_PROFILE_MISSING', title: 'Canonical PRODAT-profil saknas', description: `${code ?? 'saknad kod'} ingår inte i den verifierade source-controlled PRODAT-katalogen.` }))
    }
    if (detectCompositeBgmCode(code)) {
      issues.push(legacyIssue({ severity: 'error', code: 'PRODAT_COMPOSITE_BGM_CODE', title: 'Fel BGM-kod', description: `${code} får inte användas som BGM-värde. BGM ska vara t.ex. Z03 och undertyp ska ligga separat i CCI/CAV.` }))
    }

    const suppliedProcess = normalizeProcessGroupAlias(input.processGroup ?? input.routeScope ?? parsed?.processGroup)
    if (canonicalProdat && suppliedProcess && suppliedProcess !== canonicalProdat.processGroup) {
      issues.push(legacyIssue({ severity: 'error', code: 'PRODAT_PROCESS_GROUP_MISMATCH', title: 'PRODAT-funktion i fel process', description: `${code} tillhör canonical process ${canonicalProdat.processGroup}, men anropet anger ${suppliedProcess}.` }))
    }

    if (canonicalProdat) {
      const appRef = validateProdatApplicationReference({
        messageCode: canonicalProdat.messageCode,
        applicationReference: actualApplicationReference,
      })
      if (!appRef.ok) {
        issues.push(legacyIssue({ severity: 'error', code: 'APPLICATION_REFERENCE_MISMATCH', title: 'Fel Application Reference', description: appRef.reason ?? `${code} har fel Application Reference.` }))
      }
      if (!actualApplicationReference && input.mode === 'send') {
        issues.push(legacyIssue({ severity: 'error', code: 'APPLICATION_REFERENCE_MISSING', title: 'Application Reference saknas', description: `${code} kräver canonical ${canonicalProdat.applicationReference}.` }))
      }
    }
    ensureNoMixedProdatFunctions(input.rawPayload, issues)
  }

  if ((family === 'AI_LIST' || family === 'BI_LIST') && input.rawPayload) {
    if (!input.rawPayload.includes(';')) {
      issues.push(legacyIssue({ severity: 'warning', code: 'AI_BI_DELIMITER_WARNING', title: 'Kontrollera separator', description: 'AI/BI-listor ska vara semikolonseparerade även när filändelsen är .csv.' }))
    }
  }

  const fieldRules = input.fieldRules ?? fieldRulesForMessage(family, code)
  if (input.mode === 'send') {
    for (const fieldRule of fieldRules.filter((fieldRule) => fieldRule.requirement === 'required')) {
      if (fieldRule.fieldKey === 'application_reference' && expectedApplicationReference && !actualApplicationReference) {
        issues.push(legacyIssue({ severity: 'error', code: fieldRule.errorCodeIfMissing ?? 'REQUIRED_FIELD_MISSING', title: `${fieldRule.label} saknas`, description: `${fieldRule.segmentPath} krävs för ${family} ${code}.`, fieldPath: fieldRule.segmentPath }))
      }
    }
  }

  const fieldMatrixIssues = validateFieldMatrixPayload({
    family,
    code,
    rawSegments: parsed?.rawSegments ?? [],
    applicationReference: actualApplicationReference,
    expectedApplicationReference,
    mode: input.mode ?? 'send',
  }, fieldRules)

  issues.push(...fieldMatrixIssues)

  const blocking = issues.some((item) => item.severity === 'error' || item.blocking)
  return {
    ok: !blocking,
    blocking,
    family,
    code,
    processGroup,
    expectedApplicationReference,
    parsed,
    issues,
    fieldRuleSource: input.fieldRuleSource ?? 'static',
    rulePackSnapshot: input.rulePackSnapshot ?? null,
  }
}

async function validateLegacyRulebookMessageWithRegistry(input: LegacyRulebookValidationInput): Promise<LegacyRulebookValidationResult> {
  const parsed = input.rawPayload ? parseRulebookWirePayload({rawPayload:input.rawPayload,family:input.family}) : input.parsed ?? null
  const family = normalizeRulebookToken(input.family ?? parsed?.family ?? null) || null
  const code = normalizeRulebookToken(input.code ?? parsed?.code ?? null) || null
  const processGroup = normalizeProcessGroupInput(input.processGroup ?? input.routeScope ?? parsed?.processGroup, family, code)
  const applicationReference = input.applicationReference ?? parsed?.applicationReference ?? null
  const roleCode = deriveEdielRoleCode({
    family,
    code,
    applicationReference,
    roleCode: input.roleCode,
  })

  let canonicalProfileIssue: EdielRulebookIssue | null = null
  let canonicalProfileSnapshot: RegistryRulePackSnapshot | null = null

  // Source-controlled profile/subtype/direction is resolved before the DB call.
  // The DB resolver may only prove activation/evidence for that decision.
  if (family === 'PRODAT' && code && input.direction && input.direction !== 'both') {
    const canonicalProfile = canonicalProdatProfileForMessage(code)
    const subtype = canonicalProdatSubtypeAlias(parsed?.subtype, code)
    if (!canonicalProfile) {
      canonicalProfileIssue = legacyIssue({
        severity: 'error',
        code: 'PRODAT_CANONICAL_PROFILE_MISSING',
        title: 'Canonical PRODAT-profil saknas',
        description: `${code} finns inte i source-controlled PRODAT-katalogen.`,
      })
    } else if (!subtype) {
      canonicalProfileIssue = legacyIssue({
        severity: 'error',
        code: 'PRODAT_CANONICAL_SUBTYPE_MISSING',
        title: 'PRODAT-transaktionstyp saknas',
        description: `${code} kan inte valideras mot den aktiva 26.A-profilen utan transaktionstyp/subtype.`,
      })
    } else {
      const expectedDirection: EdielDirection = canonicalProfile.direction === 'actor_to_portal' ? 'outbound' : 'inbound'
      if (input.direction !== expectedDirection) {
        canonicalProfileIssue = legacyIssue({
          severity: 'error',
          code: 'PRODAT_CANONICAL_DIRECTION_NOT_ALLOWED',
          title: 'PRODAT-riktningen är inte tillåten',
          description: `${code} är canonical ${expectedDirection} för aktuell marknadsroll, inte ${input.direction}.`,
        })
      } else {
        try {
          const { resolveCanonicalRulePack } = await import('@/lib/ediel/rulebook/canonicalRulePackRegistry')
          const resolved = await resolveCanonicalRulePack({
            family: 'PRODAT',
            messageCode: code,
            transactionSubtype: subtype,
            direction: input.direction,
            businessDate: businessDateForRulePack(input, parsed),
            requireBuilder: input.direction === 'outbound' && input.mode === 'send',
            requireStateMachine: true,
          })
          canonicalProfileSnapshot = {
            profileKey: resolved.profileKey,
            profileVersionId: resolved.messageProfileId,
            version: `${resolved.guideVersion}:r${resolved.guideRevision}`,
            checksum: resolved.sourceHash,
          }
        } catch (error) {
          canonicalProfileIssue = legacyIssue({
            severity: 'error',
            code: 'PRODAT_CANONICAL_EVIDENCE_NOT_ACTIVE',
            title: 'Canonical PRODAT-profil saknar giltig runtime-evidence',
            description: `${code}${subtype} är source-valid men saknar en exakt matchande aktiv evidence/activation för direction=${input.direction}. Meddelandet blockeras.`,
          })
        }
      }
    }
  }

  // Hit kommer bara familjer utan kanonisk motor. Källkodens fältregler finns bara för de
  // kanoniska familjerna, så registrets laddning gav alltid ediel_canonical_field_rules_missing här.
  if (family && code) throw new Error(`ediel_canonical_field_rules_missing:${family}:${code}`)
  const result = validateLegacyRulebookMessage({
    ...input,
    parsed,
    processGroup,
    applicationReference,
    roleCode,
    fieldRules: input.fieldRules,
    fieldRuleSource: 'static',
    rulePackSnapshot: canonicalProfileSnapshot ?? null,
  })

  if (!canonicalProfileIssue) return result
  return {
    ...result,
    ok: false,
    blocking: true,
    issues: [...result.issues, canonicalProfileIssue],
    rulePackSnapshot: canonicalProfileSnapshot ?? result.rulePackSnapshot,
  }
}

// ---------------------------------------------------------------------------

export type RulebookValidationInput = LegacyRulebookValidationInput & {
  /** Explicit local assessment time; sender DTM137 never admits a guide. */
  admissionAt?: string | Date
  messageRow?: EdielMessageRow
  receivedZ02EndUserAddressContext?:ReceivedZ02EndUserAddressContext
  /** Current authenticated server executor; a retained creator is source history. */
  executionActorUserId?: string
  /** Actual private source RPC capability; caller JSON supplies no authority. */
  bilateralDraftQualification?:QualifiedBilateralProdatOutboundDraft|null
  bilateralDraft?:CreateEdielMessageInput
  bilateralDraftActorUserId?:string
  requestedChangeBasis?:RequestedChangeBasis
  requestedChangeRow?:CreateEdielMessageInput|EdielMessageRow
  /** Protected actual-original port for a pre-persistence reverse ACK draft. */
  ackSourceQualification?:SourceQualifiedOutboundAck
  /** Protected syntax-only endpoint authority; never a business rule pack. */
  technicalSyntaxAckEvidence?:TechnicalSyntaxAckEvidence
  /** Source-only common-header national rejection, never a code profile. */
  prodatCommonHeaderRejectionEvidence?:ProdatCommonHeaderRejectionEvidence
  /** Explicit pure receiver knowledge, never incoming parsed metadata. */
  gasSerialChange?:GasSerialChangeSelection
  deathStatus?:DeathSelection
  deathStatusContext?:DeathStatusValidationContext
  customerMasterdataContext?:CustomerMasterdataValidationContext
  validationPurpose?:'render'|'outbound_original'|'send'
  customerMasterdataRenderingSource?:CustomerMasterdataRenderingSource
  customerMasterdataRow?:CustomerMasterdataSourceRow
  deathStatusRow?:Parameters<typeof assertDeathStatusContextMatches>[0]
  meterChange?:MeterChangeSelection
  /** Draft metadata from the canonical renderer. Used to verify that production
   * PRODAT D-conditions were already resolved with the original business facts. */
  dateEventRow?:ProdatDateEventRow
  dateEventContext?:ProdatDateEventValidationContext
  reportingContext?:ExpectedContext
  parsedPayload?: Record<string, unknown> | null
}

function qualifiedLifeEventContext(input:RulebookValidationInput):DeathStatusValidationContext|undefined{
  const context=input.deathStatusContext
  if(!context)return undefined
  const row=input.deathStatusRow??input.messageRow??{...input.dateEventRow,raw_payload:input.rawPayload,
    message_code:input.code,company_id:input.companyId,environment:input.environment,direction:input.direction}
  assertDeathStatusContextMatches(row,context)
  return context
}

function sourceQualifiedProdatFacts(input:RulebookValidationInput,code:string,rawSegments:string[],una:ReturnType<typeof parseUna>){
  const facts=input.mode==='send'?protectedRegisterFacts(input,code,rawSegments,una)

    :{meterChange:input.meterChange,deathStatus:input.deathStatus,gasSerialChange:input.gasSerialChange}
  const context=qualifiedLifeEventContext(input)
  return context?{...facts,deathStatus:context.selection,businessContext:context.businessContext}:facts
}

export type RulebookValidationResult = Omit<LegacyRulebookValidationResult,'fieldRuleSource'> & { canonicalPolicy?: CanonicalEdielPolicy; /** Registrets fältregler (PRODAT): utfall med regel-id och utgåva; läget logg mäts här. */ prodatRegelutfall?: readonly RegelUtfall[]; fieldRuleSource:'static'|'registry'|'technical_source'|'common_header_source';technicalSyntaxAckEvidence?:TechnicalSyntaxAckEvidence;prodatCommonHeaderRejectionEvidence?:ProdatCommonHeaderRejectionEvidence }

type ActiveCanonicalFamily = 'PRODAT' | 'UTILTS' | 'UTILTS_ERR' | 'APERAK' | 'CONTRL'
type BusinessRulePackFamily = 'PRODAT' | 'UTILTS'
type SourceBoundAckFamily = 'UTILTS_ERR' | 'APERAK' | 'CONTRL'

const ACTIVE_CANONICAL_FAMILIES: readonly ActiveCanonicalFamily[] = [
  'PRODAT',
  'UTILTS',
  'UTILTS_ERR',
  'APERAK',
  'CONTRL',
] as const

function normalize(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

function normalizeIdentifier(value: unknown): string {
  return String(value ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase()
}

function issue(input: Omit<EdielRulebookIssue, 'blocking'> & { blocking?: boolean }): EdielRulebookIssue {
  return { ...input, blocking: input.blocking ?? input.severity === 'error' }
}

function parse(input: RulebookValidationInput): ParsedRulebookMessage | null {
  if (!input.rawPayload) return input.parsed ?? null
  return parseRulebookWirePayload({rawPayload:input.rawPayload,family:input.family})
}

/** A real PRODAT header selects the policy before any row/cached metadata.
 * Reparse its bytes rather than trusting a caller's parsed code or family. Other
 * formats and genuinely detached/structured inputs keep their existing path.
 */
function sourceBoundProdatInput(input: RulebookValidationInput): { input: RulebookValidationInput; failure?: RulebookValidationResult } {
  if (!input.rawPayload || !/^(?:UNA|UNB|UNH)/.test(input.rawPayload.trimStart())) return { input }
  const tokens = tokenizeEdifact(input.rawPayload)
  const scopeFailure = input.mode === 'send' ? prodatSendMessageScopeIssue(tokens) : null
  if (scopeFailure) return { input, failure: {
    ok: false, blocking: true, family: 'PRODAT', code: null, processGroup: 'unknown',
    expectedApplicationReference: null, parsed: null, issues: [scopeFailure],
    fieldRuleSource: 'static', rulePackSnapshot: null,
  } }
  const header = tokens.segments.find(segment => segment.tag === 'UNH')
  if (segmentComposite(header, 2, tokens.una)[0]?.trim().toUpperCase() !== 'PRODAT') return { input }
  const parsed = parseRulebookMessage(input.rawPayload)
  return { input: { ...input, family: 'PRODAT', code: parsed.code, parsed } }
}

// S-läget (granskning av delivery2, punkt 2): bolagets eget aktiveringsbevis, läst ur bolagets
// lagrade post i registervalideringen. Nyckeln är modulprivat, så ingen anropare kan sätta beviset.
const COMPANY_ACTIVATION = Symbol('companyEnergySharingActivation')
type WithCompanyActivation = { [COMPANY_ACTIVATION]?: EdielCapabilityActivation }
function companyActivation(input: RulebookValidationInput): EdielCapabilityActivation | null {
  return (input as RulebookValidationInput & WithCompanyActivation)[COMPANY_ACTIVATION] ?? null
}
async function withCompanyEnergySharingActivation(input: RulebookValidationInput): Promise<RulebookValidationInput> {
  const family = normalize(input.family ?? input.messageRow?.message_family)
  const code = normalize(input.code ?? input.messageRow?.message_code)
  const companyId = input.messageRow?.company_id ?? input.companyId
  const environment = input.messageRow?.environment ?? input.environment
  if (family !== 'PRODAT' || !['Z13', 'Z14', 'Z15', 'Z18'].includes(code) || !companyId
    || (input.companyId && input.companyId !== companyId) || (environment !== 'test' && environment !== 'production')) return input
  // Bara en energidelningsbegäran (F223 = S19 eller uttalad förmåga) läser beviset.
  const sharing = /(^|')CAV\+S19(?=['+:]|$)/.test(String(input.rawPayload ?? ''))
    || requestedEdielCapability({ message_intent: input.messageRow?.message_intent ?? null, parsed_payload: input.parsedPayload ?? {} }) === 'energy_sharing'
  if (!sharing) return input
  const { loadCompanyEnergySharingActivation } = await import('@/lib/ediel/energySharing/companyActivation')
  const activation = await loadCompanyEnergySharingActivation({ companyId: String(companyId), environment, admissionDate: admissionDate(input) })
  return Object.assign({ ...input }, { [COMPANY_ACTIVATION]: activation })
}

function admissionDate(input: RulebookValidationInput): string {
  if (input.messageRow) return canonicalAdmissionDate(input.messageRow, { admissionAt: input.admissionAt })
  // Detached validation has no physical receipt. Its local assessment instant
  // is captured once, independently from the sender's document/business date.
  const value = input.admissionAt ?? new Date()
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('ediel_admission_time_invalid')
  return stockholmBusinessDate(date)
}

function captureAdmission(input: RulebookValidationInput): RulebookValidationInput {
  if (input.admissionAt) return input
  return { ...input, admissionAt: input.messageRow
    ? resolveEdielMessageTimeAnchors(input.messageRow).admissionAt
    : new Date().toISOString() }
}

function isActiveCanonicalFamily(family: string): family is ActiveCanonicalFamily {
  return (ACTIVE_CANONICAL_FAMILIES as readonly string[]).includes(family)
}

function isBusinessRulePackFamily(family: ActiveCanonicalFamily): family is BusinessRulePackFamily {
  return family === 'PRODAT' || family === 'UTILTS'
}

function isSourceBoundAckFamily(family: ActiveCanonicalFamily): family is SourceBoundAckFamily {
  return family === 'UTILTS_ERR' || family === 'APERAK' || family === 'CONTRL'
}

function direction(input: RulebookValidationInput): EdielDirection | null {
  if (input.direction === 'inbound' || input.direction === 'outbound') return input.direction

  // A send validation is an outbound transport operation by definition. This is
  // the only safe implicit direction: parse/test payloads may represent either
  // side and therefore remain fail-closed unless the caller supplies direction.
  if (input.mode === 'send') return 'outbound'
  return null
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function requestedChangeRow(input:RulebookValidationInput) {
 const row=input.messageRow??input.requestedChangeRow
 return row?{...row,raw_payload:input.rawPayload,message_code:input.code,message_family:input.family}:{raw_payload:input.rawPayload,message_code:input.code,message_family:input.family,parsed_payload:input.parsedPayload}
}

function protectedRegisterFacts(input:RulebookValidationInput,code:string,rawSegments:string[],una:ReturnType<typeof parseUna>) {
 const facts=readProdatRegisterEvidence({dateEventRow:input.dateEventRow,dateEventContext:input.dateEventContext,reportingContext:input.reportingContext,customerMasterdataContext:input.customerMasterdataContext,customerMasterdataRenderingSource:input.validationPurpose==='render'&&!input.messageRow?input.customerMasterdataRenderingSource:undefined,code,rawSegments,una,parsedPayload:input.parsedPayload,companyId:input.companyId,runId:typeof input.parsedPayload?.testRunId==='string'?input.parsedPayload.testRunId:null,stepNo:typeof input.parsedPayload?.stepNo==='number'?input.parsedPayload.stepNo:null})
 if(input.requestedChangeBasis){
  if(!isRequestedChangeBasisQualified(input.requestedChangeBasis,requestedChangeRow(input)))throw Error('requested_change_protected_basis_scope_invalid')
  return {...facts,...requestedChangeRegisterFacts(input.requestedChangeBasis),deathStatus:requestedChangeWireDeathSelection(input.requestedChangeBasis,input.rawPayload??'')}
 }
 return facts
}

function renderedDependentSnapshot(input: RulebookValidationInput): unknown[] | null {
  const payload = record(input.parsedPayload)
  const engine = record(payload?.prodatEngine)
  const direct = engine?.dependentConditionStatuses ?? payload?.prodatDependentConditions
  return Array.isArray(direct) ? direct : null
}

function canonicalizeRenderedDependentSnapshot(input: {
  policy: CanonicalEdielPolicy
  snapshot: unknown[] | null
}): ProdatDependentConditionEvaluation[] | null {
  if (!input.snapshot) return null
  const byId = new Map<string, Record<string, unknown>>()
  for (const value of input.snapshot) {
    const row = record(value)
    const id = String(row?.id ?? '').trim()
    if (!id || byId.has(id)) return null
    byId.set(id, row ?? {})
  }
  if (byId.size !== input.policy.prodatDependentConditions.length) return null

  const results: ProdatDependentConditionEvaluation[] = []
  for (const canonical of input.policy.prodatDependentConditions) {
    const row = byId.get(canonical.id)
    if (!row) return null
    const status = String(row.status ?? '')
    if (status !== 'required' && status !== 'not_required' && status !== 'undetermined') return null
    if (String(row.fieldNumber ?? '') !== canonical.fieldNumber) return null
    results.push({
      ...canonical,
      status,
    })
  }
  return results
}

function parsedAssociationAssignedCode(parsed: ParsedRulebookMessage): string | null {
  const una = parsed.una ?? parseUna(null)
  const tokens = tokenizeEdifact(`${una.raw}${parsed.rawSegments.join(una.segmentTerminator)}${una.segmentTerminator}`)
  const messageType = segmentComposite(tokens.segments.find(segment => segment.tag === 'UNH'), 2, una)
  const association = normalizeIdentifier(messageType[4])
  return association || null
}

function associationAssignedCodeForPolicy(input: {
  family: ActiveCanonicalFamily
  code: string
  providedVersion: string | null | undefined
  referenceDate: string
  sourceBoundAck: boolean
  sourceMessageFamily?: string | null
}): string | null {
  const providedRaw = String(input.providedVersion ?? '').trim()
  const provided = normalizeIdentifier(providedRaw)

  if (input.sourceBoundAck) {
    if (input.family !== 'APERAK') return null

    const sourceFamily = normalize(input.sourceMessageFamily)
    // Versionen ur regelregistret (PRODAT-VERSION-SAND, UTILTS-VERSION) vid referensdagen.
    if (sourceFamily === 'PRODAT') return edielSendVersion('PRODAT', input.referenceDate)
    if (usesUtiltsAperakProfile(sourceFamily)) return edielSendVersion('UTILTS', input.referenceDate)

    // Inbound APERAK and raw-payload preflight do not necessarily carry our
    // internal source metadata. The actual UNH association is still sufficient
    // to select the source-bound guide. Legacy 16B is deliberately not accepted.
    if (provided && edielVersionFamilyForAssociation(provided, input.referenceDate)) return provided
    throw new Error(`canonical_aperak_source_profile_required:${sourceFamily || provided || 'missing'}`)
  }

  if (!providedRaw) return null
  if (input.family !== 'PRODAT') return providedRaw

  // PRODAT persists the human guide revision (for example 26A) as the runtime
  // message version, while the UNH association-assigned code is E2SE6A. Do not
  // feed a guide revision into the association-code selector. Unknown versions
  // are deliberately returned unchanged so canonical policy still fails closed.
  const selection = selectRulebookVersion({
    family: 'PRODAT',
    code: input.code,
    referenceDate: input.referenceDate,
  })
  const selectedVersion = normalizeIdentifier(selection.selectedVersion)
  const guideRevision = normalizeIdentifier(selection.guideRevision)
  if (provided === selectedVersion || provided === guideRevision) return null
  return providedRaw
}

function assertAckFamilyRuntimeVersion(input: {
  family: SourceBoundAckFamily
  providedVersion: string | null | undefined
  referenceDate: string
  policy: CanonicalEdielPolicy
  sourceMessageFamily?: string | null
}): void {
  const provided = normalizeIdentifier(input.providedVersion)
  if (!provided) return

  let sourceFamily = normalize(input.sourceMessageFamily)
  if (input.family === 'APERAK' && !sourceFamily) {
    sourceFamily = edielVersionFamilyForAssociation(provided, input.referenceDate) ?? ''
  }

  const selection = selectRulebookVersion({
    family: input.family,
    code: input.policy.code,
    referenceDate: input.referenceDate,
    sourceMessageFamily: input.family === 'APERAK' ? sourceFamily : null,
  })
  const accepted = new Set([
    normalizeIdentifier(selection.selectedVersion),
    normalizeIdentifier(input.policy.guide.guideRevision),
    normalizeIdentifier(input.policy.guide.associationAssignedCode),
    ...(input.family === 'APERAK' && usesUtiltsAperakProfile(sourceFamily) ? [edielSendVersion('UTILTS', input.referenceDate)] : []),
    ...(input.family === 'APERAK' && sourceFamily === 'PRODAT' ? prodatInboundVersionRule(input.referenceDate).versioner : []),
  ].filter(Boolean))

  if (!accepted.has(provided)) {
    throw new Error(
      `canonical_ediel_version_not_allowed:${input.family}:${provided}:${[...accepted].join(',')}`,
    )
  }
}

function policyForValidation(input: RulebookValidationInput, parsed: ParsedRulebookMessage): CanonicalEdielPolicy {
  const familyValue = normalize(input.family ?? parsed.family)
  if (!isActiveCanonicalFamily(familyValue)) {
    throw new Error(`canonical_policy_family_required:${familyValue || 'missing'}`)
  }
  const code = canonicalMessageCode(familyValue, normalize(input.code ?? parsed.code))
  const dir = direction(input)
  if (!dir) throw new Error(`canonical_policy_direction_required:${familyValue}:${code}`)
  if (familyValue === 'UTILTS' && dir === 'inbound' && input.messageRow) {
    const retained = resolveCanonicalMessagePolicy(input.messageRow, undefined, { admissionAt: input.admissionAt, capabilityActivation: companyActivation(input) })
    if (!retained) throw new Error('canonical_policy_family_required:UTILTS')
    return retained
  }
  const referenceDate = admissionDate(input)
  const sourceBoundAck = isSourceBoundAckFamily(familyValue)
  const sourceMessageFamily = record(input.parsedPayload)?.canonicalSourceMessageFamily as string | null | undefined
  const wireVersion = familyValue === 'APERAK' ? parsedAssociationAssignedCode(parsed) : null
  const providedVersion = input.version ?? wireVersion
  const associationAssignedCode = associationAssignedCodeForPolicy({
    family: familyValue,
    code,
    providedVersion,
    referenceDate,
    sourceBoundAck,
    sourceMessageFamily,
  })

  // An inbound P-APERAK may use the previous UNH association during the
  // registered overlap. Never substitute the outbound version for that wire.
  const inboundGuide = dir === 'inbound' && familyValue === 'APERAK' && wireVersion
    && normalize(sourceMessageFamily) === 'PRODAT'
    && wireVersion !== associationAssignedCode
    && prodatInboundVersionRule(referenceDate).striktaVersioner.includes(wireVersion)
    && wireVersion === normalizeIdentifier(providedVersion)
    ? resolveEdielGuideAcceptance({ family: 'APERAK', referenceDate, associationAssignedCode: wireVersion })
      .acceptedInbound.find(guide => guide.associationAssignedCode === wireVersion)
    : undefined
  const policy = resolveCanonicalEdielPolicy({
    family: familyValue,
    requestedCapability: requestedEdielCapability({ message_intent: input.messageRow?.message_intent ?? null, parsed_payload: input.parsedPayload ?? {} })
      ?? prodatSharingHold({ family: familyValue, messageCode: code, referenceDate, rawSegments: parsed.rawSegments, una: parsed.una,
        receivedAssociation: dir === 'inbound' ? () => parsedAssociationAssignedCode(parsed) : undefined }),
    messageCode: code,
    subtypeOrReasonCode: parsed.subtype,
    prodatDependentFacts: sourceQualifiedProdatFacts(input,code,parsed.rawSegments,parseUna(input.rawPayload)),
    capabilityActivation: companyActivation(input),
    businessContext:qualifiedLifeEventContext(input)?.businessContext,
    direction: dir,
    referenceDate,
    // Runtime guide aliases such as PRODAT 26A and CONTRL aliases are not UNH
    // association codes. APERAK is the exception: its source-bound association
    // is required to select the correct P- or U-family guide.
    associationAssignedCode: inboundGuide?.associationAssignedCode ?? associationAssignedCode,
    selectedGuideRevision: inboundGuide?.guideRevision,
    applicationReference: input.applicationReference ?? parsed.applicationReference ?? null,
    bilateralCapabilityVerified:qualifiedLifeEventContext(input)?.bilateralCapabilityVerified||(input.bilateralDraft&&input.bilateralDraftActorUserId?bilateralProdatOutboundDraftQualified({draft:input.bilateralDraft,actorUserId:input.bilateralDraftActorUserId,qualification:input.bilateralDraftQualification}):false),
    mode:input.mode==='send'&&input.bilateralDraftQualification?'parse':input.mode==='send'?'catalog_evidence':'parse',
  })

  if (sourceBoundAck) {
    assertAckFamilyRuntimeVersion({
      family: familyValue,
      providedVersion,
      referenceDate,
      policy,
      sourceMessageFamily,
    })
    if(input.ackSourceQualification){
      const qualification=sourceQualifiedOutboundAck({qualification:input.ackSourceQualification,companyId:input.companyId,environment:input.environment})
      if(!qualification||dir!=='outbound')throw new Error('ack_source_qualification_required')
      return sourceBoundAckCanonicalPolicy({qualification,policy})
    }
  }

  if (familyValue !== 'PRODAT' || input.mode !== 'send') return policy
  const snapshot = canonicalizeRenderedDependentSnapshot({
    policy,
    snapshot: renderedDependentSnapshot(input),
  })
  const production = input.environment === 'production'
  if (!snapshot) {
    if (production) throw new Error(`prodat_canonical_policy_snapshot_missing:${code}`)
    return policy
  }
  if (production && snapshot.some((condition) => condition.status === 'undetermined'&&!isCanonicalProdatOwnWireDependentCondition(condition))) {
    const ids = snapshot.filter((condition) => condition.status === 'undetermined'&&!isCanonicalProdatOwnWireDependentCondition(condition)).map((condition) => condition.id)
    throw new Error(`prodat_dependent_condition_undetermined:${ids.join(',')}`)
  }
  return { ...policy, prodatDependentConditions: snapshot }
}

// P26/P27 A901 is optional. Every transmitted arrival must be a real format-203 minute.
function prodatAperakArrivalIssues(parsed: ParsedRulebookMessage): EdielRulebookIssue[] {
  const una = parsed.una ?? parseUna(null)
  const wire = tokenizeEdifact(`${una.raw}${parsed.rawSegments.join(una.segmentTerminator)}${una.segmentTerminator}`)
  for (const segment of wire.segments) {
    if (segment.tag !== 'DTM') continue
    const parts = segmentComposite(segment, 1, wire.una)
    if (parts[0] !== '178') continue
    if (parts.length !== 3 || parts[2] !== '203' || !isProdatCalendarMinute(parts[1] ?? '')) {
      return [issue({
        severity: 'error', code: 'FIELD_MATRIX_FIELD_FORMAT_INVALID', fieldPath: 'DTM/A901',
        title: 'Ogiltig ankomsttid i PRODAT-APERAK',
        description: 'DTM+178 ska innehålla ett giltigt kalenderdatum och klockslag i format 203.',
      })]
    }
  }
  return []
}

function canonicalValidation(input: RulebookValidationInput, inheritedAckPolicy?:CanonicalEdielPolicy): RulebookValidationResult {
  const parsed = parse(input)
  const family = normalize(input.family ?? parsed?.family)
  const code = normalize(input.code ?? parsed?.code)
  const parserIssues: EdielRulebookIssue[] = [
    ...(parsed?.errors ?? []).map((description) => issue({ severity: 'error', code: 'PARSER_ERROR', title: 'Parserfel', description })),
    ...(parsed?.warnings ?? []).map((description) => issue({ severity: 'warning', code: 'PARSER_WARNING', title: 'Parser-varning', description })),
  ]
  // Raw admission shares the source-owned0062 bound and0035 test marker
  // with envelope validation. These service diagnostics never select a guide.
  if (input.rawPayload && parsed?.rawSegments.some(segment => segment.startsWith('UNH'))) {
    parserIssues.push(...validateEdifactEnvelope(input.rawPayload).issues
      .filter(entry => entry.code === 'message_reference_length_invalid' || entry.code === 'unb_test_indicator_invalid')
      .map(entry => issue({ severity: entry.severity, code: entry.code, title: entry.code === 'unb_test_indicator_invalid' ? 'EDIFACT-testindikator' : 'EDIFACT-meddelandereferens', description: entry.message })))
  }

  if (!parsed) {
    const issues = [...parserIssues, issue({ severity: 'error', code: 'CANONICAL_PAYLOAD_REQUIRED', title: 'Payload saknas', description: `${family} ${code} kan inte valideras utan payload.` })]
    return { ok: false, blocking: true, family: family || null, code: code || null, processGroup: 'unknown', expectedApplicationReference: null, parsed: null, issues, fieldRuleSource: 'static', rulePackSnapshot: null }
  }

  try {
    const policy = inheritedAckPolicy ?? policyForValidation(input, parsed)
    if (input.processGroup && policy.processGroup && String(input.processGroup).trim() !== policy.processGroup) {
      parserIssues.push(issue({
        severity: 'error',
        code: 'CANONICAL_PROCESS_GROUP_MISMATCH',
        title: 'Processgrupp matchar inte canonical policy',
        description: `${family} ${code} tillhör ${policy.processGroup}, men anropet anger ${input.processGroup}.`,
      }))
    }

    const regelutfall: { utfall?: readonly RegelUtfall[] } = {}
    let fieldIssues = validateCanonicalPolicyFields({onRegelutfall:(utfall)=>{regelutfall.utfall=utfall},sourceMessage:input.messageRow,receivedZ02EndUserAddressContext:input.receivedZ02EndUserAddressContext,reportingContext:input.reportingContext, policy, rawPayload:input.rawPayload,rawSegments: parsed.rawSegments, una: parseUna(input.rawPayload) })
    if (policy.family === 'APERAK' && policy.guide.documentName.includes('PRODAT')) {
      fieldIssues.push(...prodatAperakArrivalIssues(parsed))
    }
    if(input.ackSourceQualification&&isSourceBoundAckFamily(policy.family as ActiveCanonicalFamily)){
      const qualification=sourceQualifiedOutboundAck({qualification:input.ackSourceQualification,companyId:input.companyId,environment:input.environment})
      if(!qualification)throw new Error('ack_source_qualification_required')
      fieldIssues.push(...validateCanonicalAckGuide({policy,rawPayload:input.rawPayload,rawSegments:parsed.rawSegments,una:parsed.una,sourceRawPayload:qualification.sourceMessage.raw_payload}))
    }
    if (input.mode === 'send' && input.environment !== 'production') {
      fieldIssues = fieldIssues.map((entry) =>
        entry.code === 'PRODAT_DEPENDENT_CONDITION_UNDETERMINED' && entry.scope !== 'prodat_register' && entry.scope !== 'prodat_dependent'
          ? { ...entry, severity: 'warning' as const, blocking: false }
          : entry,
      )
    }
    if(input.mode==='send'&&policy.family==='PRODAT')fieldIssues.push(...validateProdatReportingPermission({code:policy.code,rawSegments:parsed.rawSegments,una:parseUna(input.rawPayload),facts:policy.prodatDependentFacts,requireAuthority:true,reportingContext:input.reportingContext}))
    if(input.mode==='send'&&policy.family==='PRODAT')fieldIssues.push(...validateProdatDateEvents({code:policy.code,rawSegments:parsed.rawSegments,una:parseUna(input.rawPayload),facts:policy.prodatDependentFacts,requireAuthority:true,dateEventContext:input.dateEventContext}))
    const issues = [...parserIssues, ...fieldIssues]
    const blocking = issues.some((entry) => entry.severity === 'error' || entry.blocking)
    return {
      ok: !blocking,
      blocking,
      family: policy.family,
      code: policy.code,
      processGroup: policy.processGroup ?? 'unknown',
      expectedApplicationReference: policy.applicationReference,
      canonicalPolicy: policy,
      parsed,
      issues,
      ...(regelutfall.utfall ? { prodatRegelutfall: regelutfall.utfall } : {}),
      fieldRuleSource: 'static',
      rulePackSnapshot: null,
    }
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error)
    const transactionReasonIssues=family==='PRODAT'
      ? evaluateProdatTransactionReason({code:parsed.code??code,rawSegments:parsed.rawSegments,una:parsed.una??parseUna(input.rawPayload)}).issues : []
    // Missing/invalid root policy metadata must not hide source-derived D
    // defects behind the legacy intentional-invalid-test escape hatch.
    const protectedDependentIssues = family === 'PRODAT' && input.mode === 'send'
      ? validateProdatSubtypePayload({family, code, rawSegments:parsed.rawSegments, una:parsed.una ?? parseUna(input.rawPayload)}) : []
    // A missing/stale production snapshot cannot bypass the same protected
    // register structure and policy used on the normal path. Body-bound facts are re-read;
    // snapshot statuses and intentional-invalid labels supply no authority.
    const gasIssues=family==='PRODAT'?validateProdatGasApplicability({code:parsed.code??code,rawSegments:parsed.rawSegments,una:parsed.una??parseUna(input.rawPayload),direction:input.mode==='send'?'outbound':'inbound',facts:{gasSerialChange:input.gasSerialChange}}):[]
    const deathIssues = family==='PRODAT'?validateProdatDeathStatus({code:parsed.code??code,rawSegments:parsed.rawSegments,una:parsed.una??parseUna(input.rawPayload),direction:input.mode==='send'?'outbound':'inbound',facts:{deathStatus:qualifiedLifeEventContext(input)?.selection??input.deathStatus}}):[]
    const protectedRegisterIssues: EdielRulebookIssue[] = input.mode==='parse'&&family==='PRODAT'?validateProdatMeterChange({code:parsed.code??code,rawSegments:parsed.rawSegments,una:parsed.una??parseUna(input.rawPayload),direction:'inbound',applicationReference:parsed.applicationReference,facts:{meterChange:input.meterChange}}):[]
    if (family === 'PRODAT' && input.mode === 'send' && !description.startsWith('prodat_register_evidence_')) {
      try {
        const wireCode = parsed.code ?? code
        const una = parsed.una ?? parseUna(input.rawPayload)
        const facts = sourceQualifiedProdatFacts(input,wireCode,parsed.rawSegments,una)
        protectedRegisterIssues.push(...validateProdatReportingPermission({code:wireCode,rawSegments:parsed.rawSegments,una,facts,requireAuthority:true,reportingContext:input.reportingContext}))
        protectedRegisterIssues.push(...validateProdatDateEvents({code:wireCode,rawSegments:parsed.rawSegments,una,facts,requireAuthority:true,dateEventContext:input.dateEventContext}))
        protectedRegisterIssues.push(...validateProdatInvoicee({code:wireCode,rawSegments:parsed.rawSegments,una,facts}))
        protectedRegisterIssues.push(...validateProdatEndUserAddress({code:wireCode,rawSegments:parsed.rawSegments,una,facts}))
        protectedRegisterIssues.push(...validateProdatRegisterPayload({code:wireCode,rawSegments:parsed.rawSegments,una,facts,
          applicationReference:parsed.applicationReference ?? input.applicationReference,requireConditions:true}))
      } catch {
        protectedRegisterIssues.push({scope:'prodat_register',severity:'error',blocking:true,code:'PRODAT_REGISTER_EVIDENCE_INVALID',
          title:'Ogiltigt registerunderlag',description:'Registerfakta kunde inte knytas till det aktuella meddelandet.'})
      }
    }
    const authorityIssue=reportingAuthorityIssue(error)??prodatDateEventAuthorityIssue(error)
    const issues = [...parserIssues, ...transactionReasonIssues, ...gasIssues, ...deathIssues, ...protectedDependentIssues, ...protectedRegisterIssues, ...(authorityIssue?[authorityIssue]:[]), issue({
      severity: 'error',
      code: description.startsWith('prodat_register_evidence_') ? 'PRODAT_REGISTER_EVIDENCE_INVALID' : 'CANONICAL_POLICY_VALIDATION_FAILED',
      ...(description.startsWith('prodat_register_evidence_') ? {scope:'prodat_register' as const} : {}),
      title: 'Canonical Ediel-policy blockerade validering',
      description,
    })]
    return { ok: false, blocking: true, family: family || null, code: code || null, processGroup: 'unknown', expectedApplicationReference: null, parsed, issues, fieldRuleSource: 'static', rulePackSnapshot: null }
  }
}

/** One shared guide path for safely prescribed technical responses. This
 * authority grants only the protected syntax reply; legal/business approval
 * and a business pack are deliberately absent. Native provider-entry repeats
 * the exact immutable original/global-correlation/current-endpoint checks. */
function qualifyTechnicalContrl(input:RulebookValidationInput,result:RulebookValidationResult):RulebookValidationResult {
  const evidence=input.environment==='test'||input.environment==='production' ? technicalSyntaxAckQualification({evidence:input.technicalSyntaxAckEvidence,companyId:input.companyId ?? '',environment:input.environment}) : null
  const unavailable=()=>({...result,ok:false,blocking:true,issues:[...result.issues,issue({severity:'error',code:'CANONICAL_TECHNICAL_ACK_SOURCE_REQUIRED',title:'Skyddat tekniskt ursprung saknas',description:'CONTRL kräver den faktiska oföränderliga syntaxauktoriteten för samma företag och miljö.'})],rulePackSnapshot:null})
  if(!evidence||input.direction!=='outbound'||input.mode!=='send'||result.family!=='CONTRL'||!result.canonicalPolicy||!input.rawPayload||!result.parsed)return unavailable()
  const envelope=validateEdifactEnvelope(input.rawPayload)
  const syntaxIssues=envelope.issues.map(entry=>issue({severity:entry.severity,code:entry.code,title:'EDIFACT-kuvert',description:entry.message}))
  const own=validateCanonicalAckGuide({policy:result.canonicalPolicy,rawPayload:input.rawPayload,rawSegments:result.parsed.rawSegments,una:result.parsed.una,technicalOriginal:evidence})
  const issues=[...result.issues,...syntaxIssues,...own],blocking=issues.some(entry=>entry.blocking||entry.severity==='error')
  return {...result,ok:!blocking,blocking,issues,fieldRuleSource:'technical_source',rulePackSnapshot:null,technicalSyntaxAckEvidence:evidence}
}

function qualifyCommonHeaderNegativeAck(input:RulebookValidationInput,result:RulebookValidationResult):RulebookValidationResult {
  const evidence=input.environment==='test'||input.environment==='production'?prodatCommonHeaderRejectionQualification({evidence:input.prodatCommonHeaderRejectionEvidence,companyId:input.companyId??'',environment:input.environment}):null
  const unavailable=()=>({...result,ok:false,blocking:true,rulePackSnapshot:null,issues:[...result.issues,issue({severity:'error',code:'CANONICAL_COMMON_HEADER_SOURCE_REQUIRED',title:'Skyddat nationellt meddelandehuvud saknas',description:'En fält202-kvittens kräver den prospektivt frysta originalauktoriteten och faktiskt fastställd syntax.'})]})
  if(!evidence||input.direction!=='outbound'||input.mode!=='send'||result.family!=='APERAK'||!input.rawPayload||!result.parsed)return unavailable()
  const extended=qualifyAssignedProdatHeaderNegativeAck(input,result,evidence)
  if(extended)return extended
  if(!evidence.field202)return unavailable()
  const source=commonHeaderOriginalSource(evidence)
  if(!source?.raw_payload)return unavailable()
  const referenceDate=stockholmBusinessDate(new Date(evidence.sourceReceivedAt))
  const template=resolveCanonicalEdielPolicy({family:'APERAK',messageCode:'APERAK',direction:'outbound',referenceDate,associationAssignedCode:evidence.guide.associationAssignedCode,applicationReference:evidence.identities.applicationReference,mode:'parse'})
  const policy=Object.freeze({...template,guide:evidence.guide})
  if(!frozenEdielGuideMatchesRegistered({...template.guide,family:'PRODAT'},evidence.guide,referenceDate))return unavailable()
  const wire=tokenizeEdifact(input.rawPayload),errors=wire.segments.filter(t=>t.tag==='ERC'),texts=wire.segments.filter(t=>t.tag==='FTX'),bgms=wire.segments.filter(t=>t.tag==='BGM')
  const exact=errors.length===1&&texts.length===1&&bgms.length===1&&segmentComposite(bgms[0],3,wire.una)[0]==='27'
    &&JSON.stringify(segmentComposite(errors[0],1,wire.una))===JSON.stringify([evidence.field202.ercCode,'','260'])
    &&JSON.stringify(segmentComposite(texts[0],3,wire.una))===JSON.stringify(['202','','260'])
    &&JSON.stringify(segmentComposite(texts[0],4,wire.una))===JSON.stringify([evidence.field202.text])
  const syntax=validateEdifactEnvelope(input.rawPayload).issues.map(entry=>issue({severity:entry.severity,code:entry.code,title:'EDIFACT-kuvert',description:entry.message}))
  const guide=validateCanonicalAckGuide({policy,rawPayload:input.rawPayload,rawSegments:result.parsed.rawSegments,una:result.parsed.una,sourceRawPayload:source.raw_payload})
  const issues=[...result.issues,...syntax,...guide,...(exact?[]:[issue({severity:'error',code:'CANONICAL_COMMON_HEADER_NEGATIVE_SCOPE_INVALID',title:'Nationellt fält202-utfall avviker',description:'Den enda ERC/FTX-gruppen måste återge originalets fastställda header202-fel i en helt avvisande APERAK.'})])]
  const blocking=issues.some(entry=>entry.blocking||entry.severity==='error')
  return {...result,ok:!blocking,blocking,issues,canonicalPolicy:policy,fieldRuleSource:'common_header_source',rulePackSnapshot:null,prodatCommonHeaderRejectionEvidence:evidence}
}

export function validateRulebookMessage(input: RulebookValidationInput): RulebookValidationResult {
  input = captureAdmission(input)
  const freeText = input.mode === 'send' && input.direction !== 'inbound' ? prodatInterchangeFreeTextSendIssues({ raw_payload: input.rawPayload, message_family: input.family, message_code: input.code }) : []
  const gasBoundary=input.mode==='send'&&input.direction!=='inbound'?gasApplicabilitySendIssue({message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,parsed_payload:input.parsedPayload,application_reference:input.applicationReference}):null
  const deathBoundary=input.mode==='send'?deathStatusSendIssue(input.requestedChangeBasis?requestedChangeRow(input):(input.deathStatusRow??input.messageRow??{...input.dateEventRow,message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,parsed_payload:input.parsedPayload,company_id:input.companyId,environment:input.environment,direction:input.direction}),input.deathStatusContext,input.requestedChangeBasis):null
  const masterdataBoundary=input.mode==='send'?input.customerMasterdataRenderingSource?customerMasterdataRenderingIssue({rawPayload:input.validationPurpose==='render'&&!input.messageRow?input.rawPayload:null,companyId:input.companyId,environment:input.environment,family:input.family,code:input.code,source:input.customerMasterdataRenderingSource}):customerMasterdataSendIssue({...input.messageRow??input.customerMasterdataRow??input.dateEventRow,message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,company_id:input.companyId,environment:input.environment,direction:direction(input)},input.customerMasterdataContext):null
  const protect=(result:RulebookValidationResult):RulebookValidationResult=>deathBoundary||gasBoundary||masterdataBoundary||freeText.length?{...result,ok:false,blocking:true,issues:[...result.issues,...freeText.filter(entry => !result.issues.some(old => old.code === entry.code && old.description === entry.description)),...(deathBoundary?[deathBoundary]:[]),...(gasBoundary?[gasBoundary]:[]),...(masterdataBoundary?[masterdataBoundary]:[])]}:result

  const meterBoundary=input.mode==='send'?meterChangeSendIssue({message_code:input.code,message_family:input.family,raw_payload:input.rawPayload}):null
  if(meterBoundary)return protect({ok:false,blocking:true,family:'PRODAT',code:'Z10',processGroup:'unknown',expectedApplicationReference:null,parsed:null,issues:[meterBoundary],fieldRuleSource:'static',rulePackSnapshot:null})
  const source = sourceBoundProdatInput(input)
  if (source.failure) return protect(source.failure)
  input = source.input
  const parsed = parse(input)
  const family = normalize(input.family ?? parsed?.family)
  if (!isActiveCanonicalFamily(family)) return protect(validateLegacyRulebookMessage(input))
  const result=canonicalValidation({ ...input, parsed })
  return protect(input.prodatCommonHeaderRejectionEvidence?qualifyCommonHeaderNegativeAck(input,result):input.technicalSyntaxAckEvidence ? qualifyTechnicalContrl(input,result) : result)
}

export async function validateRulebookMessageWithRegistry(input: RulebookValidationInput): Promise<RulebookValidationResult> {
  input = captureAdmission(input)
  input = await withCompanyEnergySharingActivation(input)
  if (input.mode === 'send' && input.direction !== 'inbound' && prodatInterchangeFreeTextSendIssues({ raw_payload: input.rawPayload, message_family: input.family, message_code: input.code }).length) return validateRulebookMessage(input)
  const gasBoundary=input.mode==='send'&&input.direction!=='inbound'?gasApplicabilitySendIssue({message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,parsed_payload:input.parsedPayload,application_reference:input.applicationReference}):null
  const deathBoundary=input.mode==='send'?deathStatusSendIssue(input.requestedChangeBasis?requestedChangeRow(input):(input.deathStatusRow??input.messageRow??{...input.dateEventRow,message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,parsed_payload:input.parsedPayload,company_id:input.companyId,environment:input.environment,direction:input.direction}),input.deathStatusContext,input.requestedChangeBasis):null
  const masterdataBoundary=input.mode==='send'?input.customerMasterdataRenderingSource?customerMasterdataRenderingIssue({rawPayload:input.validationPurpose==='render'&&!input.messageRow?input.rawPayload:null,companyId:input.companyId,environment:input.environment,family:input.family,code:input.code,source:input.customerMasterdataRenderingSource}):customerMasterdataSendIssue({...input.messageRow??input.customerMasterdataRow??input.dateEventRow,message_code:input.code,message_family:input.family,raw_payload:input.rawPayload,company_id:input.companyId,environment:input.environment,direction:direction(input)},input.customerMasterdataContext):null
  if(deathBoundary||gasBoundary||masterdataBoundary)return validateRulebookMessage(input) // Preserve existing protected diagnostics without registry I/O.

  const meterBoundary=input.mode==='send'?meterChangeSendIssue({message_code:input.code,message_family:input.family,raw_payload:input.rawPayload}):null
  if(meterBoundary)return {ok:false,blocking:true,family:'PRODAT',code:'Z10',processGroup:'unknown',expectedApplicationReference:null,parsed:null,issues:[meterBoundary],fieldRuleSource:'static',rulePackSnapshot:null}
  if(input.mode==='send'&&input.messageRow?.direction==='outbound'&&input.messageRow.message_family==='PRODAT'&&requiresBilateralProdatOutboundOwner({rawPayload:input.messageRow.raw_payload??''})){
    const qualified=await qualifyPersistedBilateralProdatOutboundOriginal(input.messageRow,input.executionActorUserId)
    input={...input,bilateralDraft:qualified.draft,bilateralDraftActorUserId:qualified.actorUserId,bilateralDraftQualification:qualified.qualification}
  }
  const source = sourceBoundProdatInput(input)
  if (source.failure) return source.failure
  input = source.input
  const parsed = parse(input)
  const familyValue = normalize(input.family ?? parsed?.family)
  if (!isActiveCanonicalFamily(familyValue)) return validateLegacyRulebookMessageWithRegistry(input)

  const result = canonicalValidation({ ...input, parsed })
  // Reservplanen: en regel i läget logg med reserv håller meddelandet (blockerande, utan nationell diagnos) med larm.
  await raiseRuleReserveHoldAlarm({ companyId: input.companyId, environment: input.environment, messageId: input.messageRow?.id ?? null, issues: result.issues }).catch(() => false)
  if(input.prodatCommonHeaderRejectionEvidence)return qualifyCommonHeaderNegativeAck(input,result)
  // Supplied evidence qualifies only fresh preparation. A persisted CONTRL send
  // always re-reads its private chain with the actual sender's current SEND phase.
  if(input.technicalSyntaxAckEvidence&&!(familyValue==='CONTRL'&&input.mode==='send'&&input.messageRow))return qualifyTechnicalContrl(input,result)
  // A source-bound response's national guide comes from the protected original.
  // Today's reason catalogue must not reject a genuine retained-guide reply
  // before that original is read. The same parser/guide checks run on the
  // inherited policy below; business-family blocking behavior is unchanged.
  if (!parsed || (result.blocking&&!isSourceBoundAckFamily(familyValue)) || !result.canonicalPolicy) return result
  const dir = direction(input)
  if (!dir) return { ...result, ok: false, blocking: true, issues: [...result.issues, issue({ severity: 'error', code: 'CANONICAL_EVIDENCE_DIRECTION_REQUIRED', title: 'Riktning saknas', description: 'Rule-pack evidence kräver explicit inbound/outbound-riktning.' })] }

  if(familyValue==='CONTRL'&&input.mode==='send'&&input.messageRow){
    try{
      if(!input.companyId||(input.environment!=='test'&&input.environment!=='production')||!input.rawPayload)throw new Error('ediel_technical_ack_basis_required')
      const {evidence}=await readPersistedEdielTechnicalContrlBasis({companyId:input.companyId,environment:input.environment,ackMessageId:input.messageRow.id,expectedRawPayload:input.rawPayload,actorUserId:input.executionActorUserId??'',phase:'send'})
      return qualifyTechnicalContrl({...input,technicalSyntaxAckEvidence:evidence},result)
    }catch(error){
      return {...result,ok:false,blocking:true,rulePackSnapshot:null,issues:[...result.issues,issue({severity:'error',code:'CANONICAL_TECHNICAL_ACK_SOURCE_REQUIRED',title:'Skyddat tekniskt ursprung saknas',description:error instanceof Error?error.message:String(error)})]}
    }
  }

  const executionSnapshot=input.messageRow?.execution_context_snapshot
  const commonHeaderWitness=executionSnapshot&&typeof executionSnapshot==='object'&&!Array.isArray(executionSnapshot)
    ? (executionSnapshot as Record<string,unknown>).prodatCommonHeaderNegativeWitnessId : null
  if(familyValue==='APERAK'&&input.mode==='send'&&input.messageRow&&commonHeaderWitness){
    try{
      if(!input.companyId||(input.environment!=='test'&&input.environment!=='production')||!input.rawPayload)throw Error('ediel_common_header_negative_witness_required')
      const {evidence}=await readPersistedProdatCommonHeaderNegativeAckBasis({companyId:input.companyId,environment:input.environment,ackMessageId:input.messageRow.id,expectedRawPayload:input.rawPayload})
      return qualifyCommonHeaderNegativeAck({...input,prodatCommonHeaderRejectionEvidence:evidence},result)
    }catch(error){return {...result,ok:false,blocking:true,rulePackSnapshot:null,issues:[...result.issues,issue({severity:'error',code:'CANONICAL_COMMON_HEADER_SOURCE_REQUIRED',title:'Skyddat nationellt meddelandehuvud saknas',description:error instanceof Error?error.message:String(error)})]}}
  }

  if (isSourceBoundAckFamily(familyValue)) {
    // ACK/error messages do not choose a second business rule pack. Outbound
    // ACKs inherit the exact activation/evidence snapshot from the source
    // business message. Inbound parsing is fully source-controlled and does not
    // require a mutable DB row to define protocol meaning.
    if (input.mode !== 'send') {
      if (!input.messageRow) return result
      try {
        const qualification=await readSourceBoundAckRulePackEvidence(input.messageRow),{sourceMessage,evidence}=qualification
        const policy=sourceBoundAckCanonicalPolicy({qualification,policy:result.canonicalPolicy!})
        const own=validateCanonicalAckGuide({policy,rawPayload:input.rawPayload,rawSegments:parsed.rawSegments,una:parsed.una,sourceRawPayload:sourceMessage.raw_payload})
        const inherited=canonicalValidation({...input,parsed},policy)
        const issues=[...inherited.issues,...own],blocking=issues.some(entry=>entry.blocking||entry.severity==='error')
        return {...inherited,canonicalPolicy:policy,ok:!blocking,blocking,issues,fieldRuleSource:'registry',rulePackSnapshot:{profileKey:evidence.profileKey,profileVersionId:evidence.messageProfileId,version:evidence.version,checksum:evidence.sourceHash}}
      }catch(error){
        const issues=[...result.issues,issue({severity:'error',code:'CANONICAL_ACK_SOURCE_EVIDENCE_UNAVAILABLE',title:'Fryst kvittensursprung saknas',description:error instanceof Error?error.message:String(error)})]
        return {...result,ok:false,blocking:true,issues,fieldRuleSource:'static',rulePackSnapshot:null}
      }
    }
    try {
      const qualification=input.messageRow
        ? await readPersistedOutboundAckRulePackEvidence(input.messageRow)
        : sourceQualifiedOutboundAck({qualification:input.ackSourceQualification,companyId:input.companyId,environment:input.environment})
      if(!qualification)throw new Error('ack_source_qualification_required')
      const {sourceMessage,evidence}=qualification
      const policy=sourceBoundAckCanonicalPolicy({qualification,policy:result.canonicalPolicy!})
      const own=validateCanonicalAckGuide({policy,rawPayload:input.rawPayload,rawSegments:parsed.rawSegments,una:parsed.una,sourceRawPayload:sourceMessage.raw_payload})
      const inherited=canonicalValidation({...input,parsed},policy)
      const issues=[...inherited.issues,...own],blocking=issues.some(entry=>entry.blocking||entry.severity==='error')
      return {...inherited,canonicalPolicy:policy,ok:!blocking,blocking,issues,fieldRuleSource:'registry',rulePackSnapshot:{profileKey:evidence.profileKey,profileVersionId:evidence.messageProfileId,version:evidence.version,checksum:evidence.sourceHash}}
    }catch(error){
      const issues = [...result.issues, issue({
        severity: 'error',
        code: 'CANONICAL_ACK_SOURCE_RULE_PACK_EVIDENCE_REQUIRED',
        title: 'Källmeddelandets canonical rule-pack saknas',
        description: error instanceof Error?error.message:String(error),
      })]
      return { ...result, ok: false, blocking: true, issues, fieldRuleSource: 'static', rulePackSnapshot: null }
    }
  }

  if (!isBusinessRulePackFamily(familyValue)) {
    throw new Error(`canonical_rule_pack_family_unreachable:${familyValue}`)
  }

  try {
    const policy = result.canonicalPolicy ?? policyForValidation({ ...input, parsed }, parsed)
    const evidence = await resolveCanonicalRulePack({
      family: familyValue,
      messageCode: policy.code,
      transactionSubtype: policy.subtype,
      applicationReference: policy.applicationReference,
      direction: dir,
      businessDate: policy.referenceDate,
      canonicalPolicy: policy,
      requireBuilder: dir === 'outbound' && input.mode === 'send',
      requireStateMachine: true,
    })
    const snapshot: RegistryRulePackSnapshot = {
      profileKey: evidence.databaseProfileKey ?? evidence.profileKey,
      profileVersionId: evidence.messageProfileId,
      version: evidence.originalVersion,
      originalWitness: evidence.originalSnapshot,
      checksum: evidence.sourceHash,
    }
    return { ...result, fieldRuleSource: 'registry', rulePackSnapshot: snapshot }
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error)
    const issues = [...result.issues, issue({
      severity: 'error',
      code: 'CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE',
      title: 'Canonical runtime-evidence saknas',
      description,
    })]
    return { ...result, ok: false, blocking: true, issues, fieldRuleSource: 'registry', rulePackSnapshot: null }
  }
}

/**
 * Stable synchronous compatibility API used by transport send guards. Every
 * canonical EDIFACT family is validated by this file's policy-first path;
 * legacy validation is reserved for non-canonical formats/families only.
 */
export function validateEdielMessageRowWithRulebook(
  message: EdielMessageRow,
  mode: 'send' | 'parse' | 'test' = 'send',
  dateEventContext?:ProdatDateEventValidationContext,
  reportingContext?:ExpectedContext,
  ackSourceQualification?:SourceQualifiedOutboundAck,
  deathStatusContext?:DeathStatusValidationContext,
  prodatCommonHeaderRejectionEvidence?:ProdatCommonHeaderRejectionEvidence,
  customerMasterdataContext?:CustomerMasterdataValidationContext,
  requestedChangeBasis?:RequestedChangeBasis,
): RulebookValidationResult {
  return validateRulebookMessage({
    messageRow:message,dateEventRow:message,dateEventContext,reportingContext,ackSourceQualification,deathStatusContext,prodatCommonHeaderRejectionEvidence,customerMasterdataContext,requestedChangeBasis,

    family: message.message_family,
    code: String(message.message_code ?? ''),
    processGroup: message.process_type ?? message.route_scope ?? null,
    routeScope: message.route_scope ?? null,
    applicationReference: message.application_reference,
    rawPayload: message.raw_payload,
    parsedPayload: message.parsed_payload ?? null,
    mode,
    direction: message.direction,
    environment: message.environment,
    version: message.message_version,
    companyId: message.company_id,
  })
}
import {canonicalMessageCode} from '@/lib/ediel/core/messageIdentity'
