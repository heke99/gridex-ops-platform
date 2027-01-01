import { readAllRows, readByIds } from '@/lib/db/completeRead'
import { readCompanyCounts, type CompanyCounts } from '@/lib/platform/companyCounts'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { isMissingRelationError } from '@/lib/tenant/scope'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import type { EdielTestRunStatus, EdielTestSuite } from '@/lib/ediel/types'

export type ActorTestStatus = 'not_started' | 'running' | 'passed' | 'failed' | 'blocked' | 'manual_verified'
export type ActorTestPackageKey = 'PRODAT_SUPPLIER' | 'UTILTS_METERING'
export type ActorTestDirection = 'actor_to_portal' | 'portal_to_actor'
export type ActorTestingScope = 'platform' | 'whitelabel' | 'company'

export type ActorTestCaseDefinition = {
  key: string
  packageKey: ActorTestPackageKey
  packageLabel: string
  label: string
  testId: string | null
  suite: EdielTestSuite
  messageFamily: 'PRODAT' | 'UTILTS'
  messageCode: string
  direction: ActorTestDirection
  required: boolean
  description: string
}

export type ActorTestResultRow = {
  is_stale?: boolean
  id: string
  company_id: string
  test_key: string
  test_name: string | null
  test_id: string | null
  package_key: ActorTestPackageKey | string | null
  message_family: string | null
  message_code: string | null
  direction: ActorTestDirection | string | null
  status: ActorTestStatus | string | null
  latest_run_at: string | null
  passed_at: string | null
  failure_reason: string | null
  portal_status: string | null
  raw_payload: string | null
  contrl_message_id?: string | null
  aperak_message_id?: string | null
  utilts_err_message_id?: string | null
  evidence: Record<string, unknown> | null
  ediel_test_run_id: string | null
  created_at: string | null
  updated_at: string | null
  created_by: string | null
  updated_by: string | null
}

export type ActorTestingCompanyRow = {
  id: string
  name: string
  slug: string | null
  org_number: string | null
  status: string | null
  primary_contact_email: string | null
  primary_contact_name: string | null
  support_email: string | null
  billing_contact_email: string | null
  ediel_id: string | null
  actor_role: string | null
  sender_sub_address: string | null
  ediel_mailbox: string | null
  operating_environment: string | null
  white_label_platform_id: string | null
  market_role: string | null
  brp_name: string | null
  brp_ediel_id: string | null
  brp_status: string | null
  esett_status: string | null
  technical_contact_name: string | null
  technical_contact_email: string | null
  production_status: string | null
  live_ediel_enabled: boolean | null
  live_approved_at: string | null
  live_blocked_reason: string | null
  test_ediel_id: string | null
  production_ediel_id: string | null
  test_sender_sub_address: string | null
  production_sender_sub_address: string | null
  test_mailbox: string | null
  production_mailbox: string | null
  test_application_reference: string | null
  production_application_reference: string | null
  test_counterparty_ediel_id: string | null
  production_counterparty_ediel_id: string | null
  created_at: string | null
  updated_at: string | null
}

export type ActorTestingSummary = {
  company: ActorTestingCompanyRow
  results: ActorTestResultRow[]
  prodatPassed: number
  prodatTotal: number
  utiltsPassed: number
  utiltsTotal: number
  totalPassed: number
  totalRequired: number
  blockedTests: number
  latestRunAt: string | null
  hasActiveActorProfile: boolean
  hasProductionActorProfile: boolean
  hasTestRoute: boolean
  hasProductionRoute: boolean
  hasVerifiedMailbox: boolean
  missingSetup: string[]
  goLiveBlockers: string[]
  routeValidationIssues: string[]
  actorTestStatus: 'not_ready' | 'ready_for_tests' | 'in_progress' | 'approved' | 'blocked'
  productionReadiness: 'not_ready' | 'ready' | 'live' | 'blocked'
}

export const ACTOR_TEST_CASES: ActorTestCaseDefinition[] = [
  {
    key: 'L1',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L1 PRODAT Z03',
    testId: '388756',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z03',
    direction: 'actor_to_portal',
    required: true,
    description: 'Skapar och skickar leverantörsbyte där aktören är avsändare.',
  },
  {
    key: 'L2',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L2 PRODAT Z04',
    testId: '388764',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z04',
    direction: 'portal_to_actor',
    required: true,
    description: 'Tar emot Z04 från portalen och svarar med korrekt CONTRL/APERAK-kedja.',
  },
  {
    key: 'L3',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L3 PRODAT Z05',
    testId: '388765',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z05',
    direction: 'portal_to_actor',
    required: true,
    description: 'Tar emot Z05 och kopplar svar/kvittenser till tenantens testfall.',
  },
  {
    key: 'L4',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L4 PRODAT Z06',
    testId: '388766',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z06',
    direction: 'portal_to_actor',
    required: true,
    description: 'Tar emot Z06 och sparar beviskedjan per bolag.',
  },
  {
    key: 'L5',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L5 PRODAT Z10',
    testId: '388767',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z10',
    direction: 'portal_to_actor',
    required: true,
    description: 'Tar emot Z10 och validerar negativ/positiv kvittens enligt regelmotor.',
  },
  {
    key: 'L7',
    packageKey: 'PRODAT_SUPPLIER',
    packageLabel: 'Leverantör PRODAT',
    label: 'L7 PRODAT Z09',
    testId: '388809',
    suite: 'PRODAT',
    messageFamily: 'PRODAT',
    messageCode: 'Z09',
    direction: 'actor_to_portal',
    required: true,
    description: 'Skapar och skickar Z09 från aktören med tenantens route och BRP.',
  },
  {
    key: 'UL1',
    packageKey: 'UTILTS_METERING',
    packageLabel: 'UTILTS / mätvärden',
    label: 'UL1 UTILTS S03',
    testId: '388810',
    suite: 'UTILTS',
    messageFamily: 'UTILTS',
    messageCode: 'S03',
    direction: 'portal_to_actor',
    required: true,
    description: 'Hanterar S03-testet och kopplar svar/kvittenser korrekt.',
  },
  {
    key: 'UL2',
    packageKey: 'UTILTS_METERING',
    packageLabel: 'UTILTS / mätvärden',
    label: 'UL2 UTILTS E66-KVART',
    testId: '388811',
    suite: 'UTILTS',
    messageFamily: 'UTILTS',
    messageCode: 'E66',
    direction: 'portal_to_actor',
    required: true,
    description: 'Hanterar kvartsvärden med kontroll av period, upplösning, mätpunkt och dedupe.',
  },
  {
    key: 'UL3',
    packageKey: 'UTILTS_METERING',
    packageLabel: 'UTILTS / mätvärden',
    label: 'UL3 UTILTS E66-SCH',
    testId: '388812',
    suite: 'UTILTS',
    messageFamily: 'UTILTS',
    messageCode: 'E66',
    direction: 'portal_to_actor',
    required: true,
    description: 'Hanterar SCH-värden separat från kvartsvärden.',
  },
  {
    key: 'UL4',
    packageKey: 'UTILTS_METERING',
    packageLabel: 'UTILTS / mätvärden',
    label: 'UL4 UTILTS S02',
    testId: '388813',
    suite: 'UTILTS',
    messageFamily: 'UTILTS',
    messageCode: 'S02',
    direction: 'portal_to_actor',
    required: true,
    description: 'Hanterar S02 enligt aktörstestpaketet.',
  },
  {
    key: 'UL6',
    packageKey: 'UTILTS_METERING',
    packageLabel: 'UTILTS / mätvärden',
    label: 'UL6 UTILTS E31-SCH',
    testId: null,
    suite: 'UTILTS',
    messageFamily: 'UTILTS',
    messageCode: 'E31',
    direction: 'portal_to_actor',
    required: true,
    description: 'Hanterar E31-SCH med tidigare godkända regler: positivt flöde, negativ APERAK vid anvisningsfel och UTILTS_ERR vid funktionsfel.',
  },
]

const STOPPED_COMPANY_STATUSES = new Set(['paused', 'suspended', 'closed', 'archived', 'pending_deletion', 'deleted_test_only'])
const PRODAT_TESTS = ACTOR_TEST_CASES.filter((testCase) => testCase.packageKey === 'PRODAT_SUPPLIER')
const UTILTS_TESTS = ACTOR_TEST_CASES.filter((testCase) => testCase.packageKey === 'UTILTS_METERING')

const COMPANY_SELECT_COLUMNS = [
  'id',
  'name',
  'slug',
  'org_number',
  'status',
  'primary_contact_email',
  'primary_contact_name',
  'support_email',
  'billing_contact_email',
  'ediel_id',
  'actor_role',
  'sender_sub_address',
  'ediel_mailbox',
  'operating_environment',
  'white_label_platform_id',
  'market_role',
  'brp_name',
  'brp_ediel_id',
  'brp_status',
  'esett_status',
  'technical_contact_name',
  'technical_contact_email',
  'production_status',
  'live_ediel_enabled',
  'live_approved_at',
  'live_blocked_reason',
  'test_ediel_id',
  'production_ediel_id',
  'test_sender_sub_address',
  'production_sender_sub_address',
  'test_mailbox',
  'production_mailbox',
  'test_application_reference',
  'production_application_reference',
  'test_counterparty_ediel_id',
  'production_counterparty_ediel_id',
  'created_at',
  'updated_at',
].join(',')

// Canonical replay intentionally omits white-label schema, while legacy
// installations still display this field. Retry only that optional projection;
// rebuilding the same query preserves every company/white-label predicate.
async function queryActorTestingCompanies(query: (columns: string) => PromiseLike<{
  data: unknown
  error: { code?: string; message?: string } | null
}>) {
  const result = await query(COMPANY_SELECT_COLUMNS)
  if (result.error?.code !== '42703'
    || !/column (?:companies\.)?"?white_label_platform_id"? does not exist/.test(result.error.message ?? '')) {
    return result
  }
  const canonicalColumns = COMPANY_SELECT_COLUMNS.split(',')
    .filter((column) => column !== 'white_label_platform_id').join(',')
  return query(canonicalColumns)
}

function normalizeStatus(status: string | null | undefined): ActorTestStatus {
  if (
    status === 'running' ||
    status === 'passed' ||
    status === 'failed' ||
    status === 'blocked' ||
    status === 'manual_verified'
  ) {
    return status
  }
  return 'not_started'
}

function isApprovedStatus(status: string | null | undefined): boolean {
  const normalized = normalizeStatus(status)
  return normalized === 'passed' || normalized === 'manual_verified'
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function latestDate(values: Array<string | null | undefined>): string | null {
  const dates = values
    .filter((value): value is string => nonEmpty(value))
    .map((value) => ({ value, time: Date.parse(value) }))
    .filter((item) => !Number.isNaN(item.time))
    .sort((a, b) => b.time - a.time)

  return dates[0]?.value ?? null
}

async function safeCount(table: string, filters: Array<{ column: string; value: string | boolean | string[]; op?: 'eq' | 'in' }> = []): Promise<number> {
  try {
    let query: unknown = supabaseService.from(table).select('id', { count: 'exact', head: true })
    for (const filter of filters) {
      const builder = query as { eq: (column: string, value: string | boolean) => unknown; in: (column: string, value: string[]) => unknown }
      if (filter.op === 'in') query = builder.in(filter.column, Array.isArray(filter.value) ? filter.value : [])
      else query = builder.eq(filter.column, Array.isArray(filter.value) ? filter.value.join(',') : filter.value)
    }
    const { count, error } = (await query) as { count: number | null; error: unknown }
    if (error) return 0
    return count ?? 0
  } catch {
    return 0
  }
}

// Columns without the potentially large raw_payload blob. Multi-company list
// views never render raw payloads; only the per-company evidence view does.
const ACTOR_TEST_RESULT_LIST_COLUMNS =
  'id,company_id,test_key,test_name,test_id,package_key,message_family,message_code,direction,status,is_stale,latest_run_at,passed_at,failure_reason,portal_status,contrl_message_id,aperak_message_id,utilts_err_message_id,evidence,ediel_test_run_id,created_at,updated_at'

async function listResultsForCompanies(
  companyIds: string[],
  options: { includeRawPayload?: boolean } = {}
): Promise<ActorTestResultRow[]> {
  if (companyIds.length === 0) return []

  try {
    const rows = await readByIds<ActorTestResultRow>(companyIds, (ids, from, to) => supabaseService
      .from('actor_test_results')
      .select(options.includeRawPayload ? '*' : ACTOR_TEST_RESULT_LIST_COLUMNS)
      .in('company_id', ids)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to))
    if (options.includeRawPayload) return rows
    return rows.map((row) => ({ ...row, raw_payload: row.raw_payload ?? null }))
  } catch (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
}

async function countActiveActorProfiles(companyId: string, environment?: 'test' | 'production'): Promise<number> {
  const filters: Array<{ column: string; value: string | boolean | string[]; op?: 'eq' | 'in' }> = [
    { column: 'company_id', value: companyId },
    { column: 'is_active', value: true },
  ]
  if (environment) filters.push({ column: 'environment', value: environment })
  return safeCount('ediel_actor_settings', filters)
}

async function countEnabledRoutes(companyId: string, environment: 'test' | 'production'): Promise<number> {
  return safeCount('ediel_route_profiles', [
    { column: 'company_id', value: companyId },
    { column: 'environment', value: environment },
    { column: 'is_enabled', value: true },
  ])
}


type RouteProfileLite = {
  id: string
  communication_route_id: string | null
  is_enabled: boolean | null
  sender_ediel_id: string | null
  sender_sub_address: string | null
  receiver_ediel_id: string | null
  receiver_sub_address: string | null
  application_reference: string | null
  mailbox: string | null
  environment: string | null
  message_standard: string | null
  payload_format: string | null
  encryption_mode: string | null
  message_family?: string | null
  receiver_source?: string | null
  dynamic_receiver_strategy?: string | null
  mailbox_id?: string | null
  transport_mode?: string | null
}

const ROUTE_PROFILE_COLUMNS =
  'id,communication_route_id,is_enabled,sender_ediel_id,sender_sub_address,receiver_ediel_id,receiver_sub_address,application_reference,mailbox,environment,message_standard,payload_format,encryption_mode,message_family,receiver_source,dynamic_receiver_strategy,mailbox_id,transport_mode'

async function listRouteProfilesForCompany(companyId: string, environment: 'test' | 'production'): Promise<RouteProfileLite[]> {
  try {
    const { data, error } = await supabaseService
      .from('ediel_route_profiles')
      .select(ROUTE_PROFILE_COLUMNS)
      .eq('company_id', companyId)
      .eq('environment', environment)
      .order('updated_at', { ascending: false })

    if (error) {
      if (isMissingRelationError(error)) return []
      if (error.code === '42703') {
        const fallback = await supabaseService
          .from('ediel_route_profiles')
          .select('id,communication_route_id,is_enabled,sender_ediel_id,sender_sub_address,receiver_ediel_id,receiver_sub_address,application_reference,mailbox,environment,message_standard,payload_format,encryption_mode')
          .eq('company_id', companyId)
          .eq('environment', environment)
          .order('updated_at', { ascending: false })
        if (fallback.error) {
          if (isMissingRelationError(fallback.error) || fallback.error.code === '42703') return []
          throw fallback.error
        }
        return (fallback.data ?? []) as unknown as RouteProfileLite[]
      }
      throw error
    }

    return (data ?? []) as unknown as RouteProfileLite[]
  } catch (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
}


type ProductionBrpSetting = { brpEdielId: string | null; brpName: string | null }

function selectProductionBrp(candidates: Array<Record<string, unknown>>): ProductionBrpSetting | null {
  const rows = candidates.slice(0, 10).filter((row) => {
    const disabled = row.is_active === false || row.is_enabled === false
    return !disabled && nonEmpty(String(row.brp_ediel_id ?? ''))
  })
  const row = rows.find((item) => item.is_default !== false) ?? rows[0] ?? null
  return row
    ? {
        brpEdielId: String(row.brp_ediel_id ?? '').trim() || null,
        brpName: String(row.brp_name ?? '').trim() || null,
      }
    : null
}

async function getProductionBrpSetting(companyId: string): Promise<ProductionBrpSetting | null> {
  try {
    const { data, error } = await supabaseService
      .from('ediel_brp_settings')
      .select('*')
      .eq('company_id', companyId)
      .eq('environment', 'production')
      .order('is_default', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(10)

    if (error) {
      if (isMissingRelationError(error) || error.code === '42703') return null
      throw error
    }

    return selectProductionBrp((data ?? []) as Array<Record<string, unknown>>)
  } catch (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
}

function isDynamicProductionProfile(profile: RouteProfileLite): boolean {
  const source = normalizeToken(profile.receiver_source)
  const strategy = normalizeToken(profile.dynamic_receiver_strategy)
  if (!source && !strategy) return false
  return source !== 'FIXED_COUNTERPARTY' && source !== 'MANUAL_SUPERADMIN_ONLY'
}

function normalizeToken(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase()
}

async function getDeepRouteValidationIssues(company: ActorTestingCompanyRow, routes?: RouteProfileLite[]): Promise<string[]> {
  const issues: string[] = []
  const [testProfiles, productionProfiles] = routes ? [
    routes.filter((route) => route.environment === 'test'),
    routes.filter((route) => route.environment === 'production'),
  ] : await Promise.all([
    listRouteProfilesForCompany(company.id, 'test'),
    listRouteProfilesForCompany(company.id, 'production'),
  ])

  const testEdielId = normalizeToken(company.test_ediel_id ?? company.ediel_id)
  const productionEdielId = normalizeToken(company.production_ediel_id ?? company.ediel_id)
  const testApplicationReference = normalizeToken(company.test_application_reference)
  const productionApplicationReference = normalizeToken(company.production_application_reference)
  const testCounterparty = normalizeToken(company.test_counterparty_ediel_id)
  const productionCounterparty = normalizeToken(company.production_counterparty_ediel_id)
  const testMailbox = normalizeToken(company.test_mailbox ?? company.ediel_mailbox)
  const productionMailbox = normalizeToken(company.production_mailbox ?? company.ediel_mailbox)

  if (testProfiles.length === 0) {
    issues.push('Djup route-kontroll: test-routeprofil saknas')
  }
  if (productionProfiles.length === 0) {
    issues.push('Djup route-kontroll: produktionsrouteprofil saknas')
  }

  for (const profile of testProfiles) {
    if (!profile.is_enabled) issues.push('Djup route-kontroll: test-routeprofil är avstängd')
    if (normalizeToken(profile.environment) !== 'TEST') issues.push('Djup route-kontroll: test-routeprofil har inte environment=test')
    if (testEdielId && normalizeToken(profile.sender_ediel_id) && normalizeToken(profile.sender_ediel_id) !== testEdielId) {
      issues.push(`Djup route-kontroll: test-route sender ${profile.sender_ediel_id} matchar inte bolagets test Ediel-id ${testEdielId}`)
    }
    if (normalizeToken(profile.receiver_ediel_id) && normalizeToken(profile.receiver_ediel_id) !== '91100' && testCounterparty === '91100') {
      issues.push('Djup route-kontroll: AGT-test-route ska peka mot Edielportalen 91100')
    }
  }

  for (const profile of productionProfiles) {
    if (!profile.is_enabled) issues.push('Djup route-kontroll: produktionsrouteprofil är avstängd')
    if (normalizeToken(profile.environment) !== 'PRODUCTION') issues.push('Djup route-kontroll: produktionsrouteprofil har inte environment=production')
    if (productionEdielId && normalizeToken(profile.sender_ediel_id) && normalizeToken(profile.sender_ediel_id) !== productionEdielId) {
      issues.push(`Djup route-kontroll: produktionsroute sender ${profile.sender_ediel_id} matchar inte bolagets produktions Ediel-id ${productionEdielId}`)
    }
    if (normalizeToken(profile.receiver_ediel_id) === '91100' || productionCounterparty === '91100') {
      issues.push('Djup route-kontroll: produktionsroute får inte peka mot Edielportalen 91100')
    }
    if (!normalizeToken(profile.receiver_ediel_id) && !productionCounterparty && !isDynamicProductionProfile(profile)) {
      issues.push('Djup route-kontroll: produktionsroute saknar dynamisk receiver_source eller fast mottagande Ediel-id')
    }
    if (!normalizeToken(profile.application_reference)) {
      issues.push('Djup route-kontroll: produktionsroute saknar Application Reference')
    }
    if (!normalizeToken(profile.mailbox) && !normalizeToken(profile.mailbox_id) && !normalizeToken(profile.transport_mode) && !productionMailbox) {
      issues.push('Djup route-kontroll: produktionsroute saknar mailbox/transport')
    }
  }

  const testRouteIds = new Set(testProfiles.map((profile) => profile.communication_route_id).filter(Boolean))
  const reusedRoute = productionProfiles.some((profile) => profile.communication_route_id && testRouteIds.has(profile.communication_route_id))
  if (reusedRoute) issues.push('Djup route-kontroll: samma communication_route används för test och produktion')

  if (testApplicationReference && productionApplicationReference && testApplicationReference === productionApplicationReference) {
    issues.push('Djup route-kontroll: test och produktion får inte dela Application Reference')
  }
  if (testCounterparty && productionCounterparty && testCounterparty === productionCounterparty) {
    issues.push('Djup route-kontroll: test och produktion har samma motpart')
  }
  if (testMailbox && productionMailbox && testMailbox === productionMailbox && productionCounterparty !== '91100') {
    issues.push('Djup route-kontroll: test och produktion delar mailbox; verifiera separat produktionsmailbox innan live')
  }

  return Array.from(new Set(issues))
}

function missingSetupForCompany(company: ActorTestingCompanyRow, hasActiveActorProfile: boolean, hasTestRoute: boolean): string[] {
  const missing: string[] = []
  if (!nonEmpty(company.org_number)) missing.push('Orgnummer saknas')
  if (!nonEmpty(company.market_role ?? company.actor_role)) missing.push('Marknadsroll saknas')
  if (!nonEmpty(company.test_ediel_id ?? company.ediel_id)) missing.push('Test Ediel-id saknas')
  if (!nonEmpty(company.technical_contact_email ?? company.primary_contact_email)) missing.push('Teknisk kontakt saknas')
  if (!nonEmpty(company.brp_ediel_id)) missing.push('BRP Ediel-id saknas')
  if (!nonEmpty(company.test_mailbox ?? company.ediel_mailbox)) missing.push('Test mailbox/SMTP saknas')
  if (!hasActiveActorProfile) missing.push('Aktiv Ediel-aktörsprofil saknas')
  if (!hasTestRoute) missing.push('Test-route saknas')
  if (STOPPED_COMPANY_STATUSES.has(String(company.status ?? '').toLowerCase())) missing.push('Bolaget är pausat eller blockerat')
  return missing
}

function goLiveBlockersForCompany(params: {
  company: ActorTestingCompanyRow
  hasActiveActorProfile: boolean
  hasProductionActorProfile: boolean
  hasProductionRoute: boolean
  hasVerifiedMailbox: boolean
  prodatPassed: number
  prodatTotal: number
  utiltsPassed: number
  utiltsTotal: number
  routeValidationIssues?: string[]
}): string[] {
  const { company } = params
  const blockers: string[] = []

  if (!nonEmpty(company.org_number)) blockers.push('Orgnummer saknas')
  if (!nonEmpty(company.production_ediel_id ?? company.ediel_id)) blockers.push('Produktions Ediel-id saknas')
  if (!nonEmpty(company.market_role ?? company.actor_role)) blockers.push('Marknadsroll saknas')
  if (!nonEmpty(company.brp_ediel_id)) blockers.push('BRP Ediel-id saknas')
  if (String(company.brp_status ?? '').toLowerCase() !== 'active') blockers.push('BRP är inte markerad som aktiv')
  if (String(company.esett_status ?? '').toLowerCase() !== 'ready') blockers.push('eSett-status är inte klar')
  if (!params.hasActiveActorProfile) blockers.push('Aktiv Ediel-aktörsprofil saknas')
  if (!params.hasProductionActorProfile) blockers.push('Aktiv produktionsaktörsprofil saknas')
  if (!params.hasProductionRoute) blockers.push('Produktionsroute saknas')
  if (!params.hasVerifiedMailbox) blockers.push('Produktionsmailbox/SMTP saknas')
  if (params.prodatPassed < params.prodatTotal) blockers.push(`PRODAT-tester ej kompletta (${params.prodatPassed}/${params.prodatTotal})`)
  if (params.utiltsPassed < params.utiltsTotal) blockers.push(`UTILTS-tester ej kompletta (${params.utiltsPassed}/${params.utiltsTotal})`)
  if (STOPPED_COMPANY_STATUSES.has(String(company.status ?? '').toLowerCase())) blockers.push('Bolaget är pausat eller blockerat')
  if (!nonEmpty(company.production_mailbox ?? company.ediel_mailbox) && !params.hasVerifiedMailbox) blockers.push('Produktionsmailbox/transport saknas')
  for (const issue of params.routeValidationIssues ?? []) blockers.push(issue)

  const testEdiel = company.test_ediel_id ?? company.ediel_id
  const productionEdiel = company.production_ediel_id ?? company.ediel_id
  if (nonEmpty(testEdiel) && nonEmpty(productionEdiel) && testEdiel === productionEdiel && company.operating_environment === 'production') {
    blockers.push('Test- och produktionsidentitet måste vara explicit granskad innan live')
  }

  return blockers
}

type CompanySetup = { counts: CompanyCounts; brpRows: Array<Record<string, unknown>>; routes: RouteProfileLite[] }

/** Räkningar, balansansvar och meddelandevägar för alla bolag i listan, i några få anrop. */
async function readSharedSetup(companyIds: string[]): Promise<Map<string, CompanySetup> | null> {
  const counts = await readCompanyCounts(companyIds, 'actors')
  if (!counts) return null
  const [brpRows, routes] = await Promise.all([
    // Listan läser avsiktligt flera bolag på en gång, men bara de som anroparen får se.
    readByIds<Record<string, unknown>>(companyIds, (ids, from, to) => tenantDb(ids[0]).unscoped().from('ediel_brp_settings').select('*')
      .in('company_id', ids).eq('environment', 'production')
      .order('is_default', { ascending: false }).order('updated_at', { ascending: false }).order('id').range(from, to)),
    readByIds<RouteProfileLite & { company_id: string }>(companyIds, (ids, from, to) => tenantDb(ids[0]).unscoped().from('ediel_route_profiles')
      .select(`company_id,${ROUTE_PROFILE_COLUMNS}`).in('company_id', ids).in('environment', ['test', 'production'])
      .order('updated_at', { ascending: false }).order('id').range(from, to)),
  ])
  // Ett bolag som var för tungt för den samlade räkningen läses för sig.
  return new Map(companyIds.filter((id) => counts.has(id)).map((id) => [id, {
    counts: counts.get(id)!,
    brpRows: brpRows.filter((row) => row.company_id === id),
    routes: routes.filter((row) => row.company_id === id),
  }]))
}

async function buildSummary(company: ActorTestingCompanyRow, results: ActorTestResultRow[], shared?: CompanySetup): Promise<ActorTestingSummary> {
  const productionBrp = shared ? selectProductionBrp(shared.brpRows) : await getProductionBrpSetting(company.id)
  const companyForSummary: ActorTestingCompanyRow = {
    ...company,
    white_label_platform_id: company.white_label_platform_id ?? null,
    brp_ediel_id: productionBrp?.brpEdielId ?? null,
    brp_name: productionBrp?.brpName ?? null,
    brp_status: productionBrp?.brpEdielId ? 'active' : null,
  }
  const role = String(company.market_role ?? company.actor_role ?? '').trim().toLowerCase()
  const esco = role === 'energy_service_company' || role === 'esco'
  const prodatKeys = esco ? ['E3', 'E4', 'E5', 'E6', 'E7', 'E8'] : PRODAT_TESTS.map(test => test.key)
  const utiltsKeys = esco ? ['UE1', 'UE2'] : UTILTS_TESTS.map(test => test.key)
  const requiredKeys = esco ? [...prodatKeys, ...utiltsKeys] : ACTOR_TEST_CASES.filter(test => test.required).map(test => test.key)
  // Historiken visas oförändrad. Bara aktuella resultat räknas för bolagets roll.
  const resultsByKey = new Map(results.filter(row => !row.is_stale).map(row => [row.test_key, row]))
  const approved = (key: string) => isApprovedStatus(resultsByKey.get(key)?.status)
  const prodatPassed = prodatKeys.filter(approved).length
  const utiltsPassed = utiltsKeys.filter(approved).length
  const totalPassed = requiredKeys.filter(approved).length
  const blockedTests = requiredKeys.filter(key => ['blocked', 'failed'].includes(normalizeStatus(resultsByKey.get(key)?.status))).length
  const hasRunning = requiredKeys.some(key => normalizeStatus(resultsByKey.get(key)?.status) === 'running')
  const latestRunAt = latestDate(results.map((result) => result.latest_run_at ?? result.updated_at ?? result.created_at))

  const [actorProfiles, productionActorProfiles, testRoutes, productionRoutes] = shared ? [
    shared.counts.count('actorProfiles'), shared.counts.count('productionActorProfiles'),
    shared.counts.count('testRoutes'), shared.counts.count('productionRoutes'),
  ] : await Promise.all([
    countActiveActorProfiles(companyForSummary.id),
    countActiveActorProfiles(companyForSummary.id, 'production'),
    countEnabledRoutes(companyForSummary.id, 'test'),
    countEnabledRoutes(companyForSummary.id, 'production'),
  ])

  const hasActiveActorProfile = actorProfiles > 0 || nonEmpty(companyForSummary.ediel_id)
  const hasProductionActorProfile = productionActorProfiles > 0
  const hasTestRoute = testRoutes > 0
  const hasProductionRoute = productionRoutes > 0
  const hasVerifiedMailbox = nonEmpty(companyForSummary.production_mailbox ?? companyForSummary.ediel_mailbox)
  const missingSetup = missingSetupForCompany(companyForSummary, hasActiveActorProfile, hasTestRoute)
  const routeValidationIssues = await getDeepRouteValidationIssues(companyForSummary, shared?.routes)
  const goLiveBlockers = goLiveBlockersForCompany({
    company: companyForSummary,
    hasActiveActorProfile,
    hasProductionActorProfile,
    hasProductionRoute,
    hasVerifiedMailbox,
    prodatPassed,
    prodatTotal: prodatKeys.length,
    utiltsPassed,
    utiltsTotal: utiltsKeys.length,
    routeValidationIssues,
  })

  const actorTestStatus: ActorTestingSummary['actorTestStatus'] =
    missingSetup.length > 0
      ? 'not_ready'
      : blockedTests > 0
        ? 'blocked'
        : totalPassed === requiredKeys.length
          ? 'approved'
          : hasRunning || totalPassed > 0
            ? 'in_progress'
            : 'ready_for_tests'

  const productionReadiness: ActorTestingSummary['productionReadiness'] =
    STOPPED_COMPANY_STATUSES.has(String(companyForSummary.status ?? '').toLowerCase())
      ? 'blocked'
      : companyForSummary.live_ediel_enabled
        ? 'live'
        : goLiveBlockers.length === 0
          ? 'ready'
          : 'not_ready'

  return {
    company: companyForSummary,
    results,
    prodatPassed,
    prodatTotal: prodatKeys.length,
    utiltsPassed,
    utiltsTotal: utiltsKeys.length,
    totalPassed,
    totalRequired: requiredKeys.length,
    blockedTests,
    latestRunAt,
    hasActiveActorProfile,
    hasProductionActorProfile,
    hasTestRoute,
    hasProductionRoute,
    hasVerifiedMailbox,
    missingSetup,
    goLiveBlockers,
    routeValidationIssues,
    actorTestStatus,
    productionReadiness,
  }
}

export function getActorTestCase(testKey: string): ActorTestCaseDefinition | null {
  const normalized = testKey.trim().toUpperCase()
  return ACTOR_TEST_CASES.find((testCase) => testCase.key === normalized) ?? null
}

export function getActorTestStatusLabel(status: string | null | undefined): string {
  const normalized = normalizeStatus(status)
  const labels: Record<ActorTestStatus, string> = {
    not_started: 'Ej startad',
    running: 'Pågår',
    passed: 'Godkänd',
    failed: 'Nekad',
    blocked: 'Blockerad',
    manual_verified: 'Manuellt verifierad',
  }
  return labels[normalized]
}

export function getActorTestStatusTone(status: string | null | undefined): string {
  const normalized = normalizeStatus(status)
  if (normalized === 'passed' || normalized === 'manual_verified') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (normalized === 'running') return 'border-amber-200 bg-amber-50 text-amber-800'
  if (normalized === 'failed' || normalized === 'blocked') return 'border-red-200 bg-red-50 text-red-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

export function getActorTestingStatusLabel(status: ActorTestingSummary['actorTestStatus']): string {
  const labels: Record<ActorTestingSummary['actorTestStatus'], string> = {
    not_ready: 'Ej konfigurerad',
    ready_for_tests: 'Redo för aktörstest',
    in_progress: 'Aktörstest pågår',
    approved: 'Aktörstest godkänt',
    blocked: 'Blockerad',
  }
  return labels[status]
}

export function getProductionReadinessLabel(status: ActorTestingSummary['productionReadiness']): string {
  const labels: Record<ActorTestingSummary['productionReadiness'], string> = {
    not_ready: 'Ej redo',
    ready: 'Redo för live-kontroll',
    live: 'Live',
    blocked: 'Blockerad',
  }
  return labels[status]
}

export function groupActorTestsByPackage() {
  return [
    {
      key: 'PRODAT_SUPPLIER' as const,
      label: 'Leverantör PRODAT',
      tests: PRODAT_TESTS,
    },
    {
      key: 'UTILTS_METERING' as const,
      label: 'UTILTS / mätvärden',
      tests: UTILTS_TESTS,
    },
  ]
}

export async function listActorTestingSummaries(options: {
  scope: ActorTestingScope
  companyIds?: string[]
  whiteLabelPlatformId?: string | null
}): Promise<ActorTestingSummary[]> {
  const companies = await readAllRows<ActorTestingCompanyRow>((from, to) => queryActorTestingCompanies((columns) => {
    let query = supabaseService
      .from('companies')
      .select(columns)
      .neq('status', 'deleted_test_only')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)

    if (options.companyIds && options.companyIds.length > 0) {
      query = query.in('id', options.companyIds)
    }

    if (options.scope === 'whitelabel' && options.whiteLabelPlatformId) {
      query = query.eq('white_label_platform_id', options.whiteLabelPlatformId)
    }

    return query
  }))
  const results = await listResultsForCompanies(companies.map((company) => company.id))
  const resultsByCompany = new Map<string, ActorTestResultRow[]>()
  for (const result of results) {
    const list = resultsByCompany.get(result.company_id) ?? []
    list.push(result)
    resultsByCompany.set(result.company_id, list)
  }

  const shared = await readSharedSetup(companies.map((company) => company.id))
  return mapWithConcurrency(companies, 1, (company) =>
    buildSummary(company, resultsByCompany.get(company.id) ?? [], shared?.get(company.id))
  )
}

export async function getActorTestingSummary(companyId: string): Promise<ActorTestingSummary | null> {
  const { data, error } = await queryActorTestingCompanies((columns) => supabaseService
    .from('companies')
    .select(columns)
    .eq('id', companyId)
    .maybeSingle())

  if (error) throw error
  if (!data) return null

  // Single-company view: keep raw payloads for the evidence page.
  const results = await listResultsForCompanies([companyId], { includeRawPayload: true })
  return buildSummary(data as unknown as ActorTestingCompanyRow, results)
}

/** Läsrollen får se bolagen men aldrig ändra något. */
export async function listWhiteLabelPlatformIdsForUser(userId: string, access: 'read' | 'manage' = 'read'): Promise<string[]> {
  try {
    const { data, error } = await supabaseService
      .from('white_label_platform_memberships')
      .select('white_label_platform_id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .in('membership_role', access === 'read' ? ['owner', 'admin', 'viewer'] : ['owner', 'admin'])

    if (error) {
      if (isMissingRelationError(error)) return []
      throw error
    }

    return ((data ?? []) as Array<{ white_label_platform_id?: string | null }>)
      .map((row) => row.white_label_platform_id)
      .filter((value): value is string => nonEmpty(value))
  } catch (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
}

export async function userCanManageActorTestingForCompany(userId: string, companyId: string, isPlatformAdmin: boolean): Promise<boolean> {
  if (isPlatformAdmin) return true
  const platformIds = await listWhiteLabelPlatformIdsForUser(userId, 'manage')
  if (platformIds.length === 0) return false

  const { data, error } = await supabaseService
    .from('companies')
    .select('id, white_label_platform_id')
    .eq('id', companyId)
    .maybeSingle()

  if (error) throw error
  const platformId = (data as { white_label_platform_id?: string | null } | null)?.white_label_platform_id
  return nonEmpty(platformId) && platformIds.includes(platformId)
}

export function buildActorTestResultEvidence(params: {
  testCase: ActorTestCaseDefinition
  status: ActorTestStatus
  portalStatus?: string | null
  rawPayload?: string | null
  failureReason?: string | null
  actorUserId: string
}) {
  return {
    testKey: params.testCase.key,
    testName: params.testCase.label,
    testId: params.testCase.testId,
    messageFamily: params.testCase.messageFamily,
    messageCode: params.testCase.messageCode,
    direction: params.testCase.direction,
    portalStatus: params.portalStatus ?? null,
    failureReason: params.failureReason ?? null,
    rawPayloadSaved: nonEmpty(params.rawPayload),
    updatedBy: params.actorUserId,
    updatedAt: new Date().toISOString(),
  }
}

export function mapTestStatusToRunStatus(status: ActorTestStatus): EdielTestRunStatus {
  if (status === 'passed' || status === 'manual_verified') return 'passed'
  if (status === 'failed' || status === 'blocked') return 'failed'
  if (status === 'running') return 'running'
  return 'draft'
}
