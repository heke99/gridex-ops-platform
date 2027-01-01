import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { resolveSwitchRuntimeEnvironment } from '@/lib/ediel/flows/switchEnvironment'
import {readQualifiedCustomerStructure,type QualifiedCustomerStructure} from '@/lib/ediel/sources/qualifiedCustomerStructure'
import {isEvidenceUuid} from '@/lib/ediel/utilts/durableSourceDiscovery'
import type { SupabaseClient } from '@supabase/supabase-js'
import { powerOfAttorneyValidityHasEnded } from '@/lib/customers/poaReadiness'

type AnyRow = Record<string, unknown>

export type EdielProdatCandidateIssueSeverity = 'error' | 'warning' | 'info'

export type EdielProdatCandidateIssue = {
  severity: EdielProdatCandidateIssueSeverity
  code: string
  title: string
  description: string
}

export type EdielProdatProductionCandidate = {
  switchRequestId: string
  switchStatus: string
  requestType: string
  requestedStartDate: string | null
  externalReference: string | null
  customerId: string | null
  customerLabel: string
  customerIdentifier: string | null
  customerEmail: string | null
  customerPhone: string | null
  siteId: string | null
  siteLabel: string
  facilityId: string | null
  siteAddress: string | null
  annualConsumptionKwh: number | null
  meteringPointDbId: string | null
  meteringPointId: string | null
  currentStructure:QualifiedCustomerStructure
  meteringMethod: string | null
  portalMeteringMethod: string | null
  portalReasonForTransaction: string | null
  portalCustomerIdCodeListQualifier: string | null
  readingFrequency: string | null
  gridOwnerId: string | null
  gridOwnerName: string | null
  gridOwnerEdielId: string | null
  communicationRouteId: string | null
  communicationRouteName: string | null
  communicationRouteType: string | null
  powerOfAttorneyId: string | null
  powerOfAttorneyReference: string | null
  powerOfAttorneyStatus: string | null
  canCreateZ03: boolean
  canCreateZ04: boolean
  readyForPortalOrProduction: boolean
  issues: EdielProdatCandidateIssue[]
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function objectValue(value: unknown): AnyRow {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRow) : {}
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function rowById(rows: AnyRow[]): Map<string, AnyRow> {
  return new Map(rows.map((row) => [String(row.id), row]))
}

function customerLabel(customer: AnyRow | null | undefined, customerId: string | null): string {
  if (!customer) return customerId ? `Kund ${customerId.slice(0, 8)}` : 'Okänd kund'
  return (
    asString(customer.full_name) ??
    asString(customer.company_name) ??
    [asString(customer.first_name), asString(customer.last_name)].filter(Boolean).join(' ').trim() ??
    asString(customer.customer_number) ??
    `Kund ${String(customer.id).slice(0, 8)}`
  ) || `Kund ${String(customer.id).slice(0, 8)}`
}

function customerIdentifier(customer: AnyRow | null | undefined): string | null {
  return asString(customer?.personal_number) ?? asString(customer?.org_number) ?? null
}

function siteLabel(site: AnyRow | null | undefined, siteId: string | null): string {
  if (!site) return siteId ? `Anläggning ${siteId.slice(0, 8)}` : 'Okänd anläggning'
  return asString(site.site_name) ?? asString(site.facility_id) ?? `Anläggning ${String(site.id).slice(0, 8)}`
}

function siteAddress(site: AnyRow | null | undefined): string | null {
  if (!site) return null
  const parts = [asString(site.street), asString(site.postal_code), asString(site.city)].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : null
}

/** Bara fullmakten för ärendets eget avtal och egen anläggning. En fullmakt utan avtal eller anläggning räknas inte. */
export function matchingSwitchPoa(poas: AnyRow[], switchRow: AnyRow): AnyRow | null {
  const contractId = asString(switchRow.customer_contract_id) ?? asString(switchRow.contract_id)
  const siteId = asString(switchRow.site_id)
  const pointId = asString(switchRow.metering_point_id)
  if (!contractId || !siteId) return null
  const agrees = (values: unknown[], expected: string) => {
    const present = values.map(asString).filter(Boolean)
    return present.length > 0 && present.every(value => value === expected)
  }
  const matching = poas.filter(poa => poa.company_id === switchRow.company_id &&
    asString(poa.customer_id) === asString(switchRow.customer_id) &&
    agrees([poa.customer_contract_id, poa.contract_id], contractId) &&
    agrees([poa.customer_site_id, poa.site_id], siteId) &&
    (!asString(poa.metering_point_id) || poa.metering_point_id === pointId) &&
    asString(poa.scope) === 'supplier_switch')
  const switchPoaId = asString(switchRow.power_of_attorney_id)
  if (switchPoaId) return matching.find(poa => asString(poa.id) === switchPoaId) ?? null
  return matching.find(poa => asString(poa.status) === 'signed') ?? null
}

function routeForGridOwner(routes: AnyRow[], companyId: string, environment: 'test' | 'production',
  gridOwnerId: string, preferredRouteId: string | null): AnyRow | null {
  const eligible = routes.filter(route => route.company_id === companyId && route.is_active === true &&
    route.route_scope === 'supplier_switch' && (!preferredRouteId || route.id === preferredRouteId) &&
    (environment === 'production' ? route.environment_type === 'production'
      : ['tgt_test', 'agt_test', 'bilateral_test'].includes(asString(route.environment_type) ?? '')))
  const exact = eligible.filter(route => route.grid_owner_id === gridOwnerId)
  const preferred = exact.length ? exact : eligible.filter(route => route.grid_owner_id === null &&
    ['ediel_partner', 'email_manual', 'file_export'].includes(asString(route.route_type) ?? ''))
  return preferred.length === 1 ? preferred[0] : null
}

function addIssue(
  issues: EdielProdatCandidateIssue[],
  severity: EdielProdatCandidateIssueSeverity,
  code: string,
  title: string,
  description: string
) {
  issues.push({ severity, code, title, description })
}

export function validateCandidate(input: {
  switchRow: AnyRow
  customer: AnyRow | null
  site: AnyRow | null
  meteringPoint: AnyRow | null
  gridOwner: AnyRow | null
  route: AnyRow | null
  poa: AnyRow | null
}): EdielProdatCandidateIssue[] {
  const issues: EdielProdatCandidateIssue[] = []

  if (!input.customer) addIssue(issues, 'error', 'customer_missing', 'Kund saknas', 'Switchärendet är inte kopplat till en kund.')
  if (input.customer && !customerIdentifier(input.customer)) addIssue(issues, 'error', 'customer_identifier_missing', 'Personnummer/orgnummer saknas', 'PRODAT får inte skapas utan säker kundidentifiering.')
  if (input.customer && !asString(input.customer.email) && !asString(input.customer.phone)) addIssue(issues, 'error', 'customer_contact_missing', 'Kontaktuppgift saknas', 'Outbound-valideringen kräver minst e-post eller telefon på kunden innan PRODAT-utkast får skapas.')
  if (!input.site) addIssue(issues, 'error', 'site_missing', 'Anläggning saknas', 'Switchärendet måste vara kopplat till en anläggning.')
  if (!asString(input.site?.facility_id)) addIssue(issues, 'error', 'facility_id_missing', 'Anläggnings-ID saknas', 'Anläggnings-ID krävs för Z03/Z04.')
  if (!input.meteringPoint) addIssue(issues, 'error', 'metering_point_missing', 'Mätpunkt saknas', 'Switchärendet måste vara kopplat till en mätpunkt.')
  if (!asString(input.meteringPoint?.meter_point_id)) addIssue(issues, 'error', 'metering_point_id_missing', 'Mätpunkts-ID saknas', 'Mätpunkts-ID krävs innan Ediel kan skickas.')
  if (!asString(input.switchRow.requested_start_date)) addIssue(issues, 'error', 'start_date_missing', 'Startdatum saknas', 'Avtalets startdatum måste vara satt.')
  if (!input.gridOwner) addIssue(issues, 'error', 'grid_owner_missing', 'Nätägare saknas', 'Nätägare behövs för routing och mottagare.')
  if (input.gridOwner && !asString(input.gridOwner.ediel_id)) addIssue(issues, 'error', 'grid_owner_ediel_missing', 'Nätägarens Ediel-ID saknas', 'Mottagarens Ediel-ID måste finnas på nätägaren.')
  if (!input.route) addIssue(issues, 'error', 'route_missing', 'Ediel-route saknas', 'Det finns ingen aktiv route för leverantörsbyte till nätägaren.')
  if (!input.poa) addIssue(issues, 'error', 'poa_missing', 'Signerad fullmakt saknas', 'Systemet spärrar Z03/Z04 tills signerad fullmakt eller komplett avtal finns.')
  if (input.poa && asString(input.poa.status) !== 'signed') addIssue(issues, 'error', 'poa_not_signed', 'Fullmakten är inte signerad', 'Endast signerad fullmakt får användas som underlag.')
  if (input.poa && asString(input.poa.status) === 'signed' && powerOfAttorneyValidityHasEnded(input.poa, new Date())) addIssue(issues, 'error', 'poa_expired', 'Fullmakten har gått ut', 'Fullmaktens giltighetstid har passerat. Begär en ny fullmakt innan Z03/Z04 skapas.')
  if (input.poa && !asString(input.poa.reference)) addIssue(issues, 'warning', 'poa_reference_missing', 'Fullmaktsreferens saknas', 'Lägg in referens så filen kan spåras mot avtal/fullmakt.')
  if (!asNumber(input.site?.annual_consumption_kwh)) addIssue(issues, 'warning', 'annual_consumption_missing', 'Årsförbrukning saknas', 'Rekommenderas för bättre PRODAT-underlag och färre manuella kompletteringar.')
  if (!asString(input.meteringPoint?.reading_frequency)) addIssue(issues, 'warning', 'reading_frequency_missing', 'Rapporteringsfrekvens saknas', 'Lägg in frekvens när nätägaren kräver det.')

  return issues
}

export async function listEdielProdatProductionCandidates(
  supabase: SupabaseClient,
  limit = 30
): Promise<EdielProdatProductionCandidate[]> {
  const { data: switches, error: switchesError } = await supabase
    .from('supplier_switch_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (switchesError) throw switchesError

  const switchRows = (switches ?? []) as AnyRow[]
  if (switchRows.length === 0) return []

  const customerIds = unique(switchRows.map((row) => asString(row.customer_id)))
  const siteIds = unique(switchRows.map((row) => asString(row.site_id)))
  const meteringPointIds = unique(switchRows.map((row) => asString(row.metering_point_id)))
  const gridOwnerIds = unique(switchRows.map((row) => asString(row.grid_owner_id)))

  const [customersRaw, sitesRaw, meteringPointsRaw, gridOwnersRaw, poasRaw, routesRaw] = await Promise.all([
    customerIds.length > 0
      ? supabase.from('customers').select('id,customer_type,status,first_name,last_name,full_name,company_name,personal_number,org_number,email,phone,customer_number').in('id', customerIds)
      : Promise.resolve({ data: [], error: null }),
    siteIds.length > 0
      ? supabase.from('customer_sites').select('*').in('id', siteIds)
      : Promise.resolve({ data: [], error: null }),
    meteringPointIds.length > 0
      ? supabase.from('metering_points').select('*').in('id', meteringPointIds)
      : Promise.resolve({ data: [], error: null }),
    gridOwnerIds.length > 0
      ? supabase.from('grid_owners').select('*').in('id', gridOwnerIds)
      : Promise.resolve({ data: [], error: null }),
    customerIds.length > 0
      ? supabase.from('powers_of_attorney').select('*').in('customer_id', customerIds).order('created_at', { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase.from('communication_routes').select('*').eq('route_scope', 'supplier_switch').order('updated_at', { ascending: false }),
  ])

  for (const result of [customersRaw, sitesRaw, meteringPointsRaw, gridOwnersRaw, poasRaw, routesRaw]) {
    if (result.error) throw result.error
  }

  const customersById = rowById((customersRaw.data ?? []) as AnyRow[])
  const sitesById = rowById((sitesRaw.data ?? []) as AnyRow[])
  const meteringPointsById = rowById((meteringPointsRaw.data ?? []) as AnyRow[])
  const gridOwnersById = rowById((gridOwnersRaw.data ?? []) as AnyRow[])
  const poas = (poasRaw.data ?? []) as AnyRow[]
  const routes = (routesRaw.data ?? []) as AnyRow[]

  const {data:auth}=await supabase.auth.getUser()
  const actorUserId=auth.user?.id
  // The switch has no environment column. Use the same company and saved
  // route decision as Z03 preparation, once per distinct combination.
  const environments = new Map<string, Promise<'test' | 'production' | null>>()
  function environmentFor(companyId: string, preferredRouteId: string | null) {
    const key = JSON.stringify([companyId, preferredRouteId])
    const known = environments.get(key)
    if (known) return known
    const resolved = resolveSwitchRuntimeEnvironment({ companyId, preferredRouteId }).catch(() => null)
    environments.set(key, resolved)
    return resolved
  }
  return mapWithConcurrency(switchRows, 1, async (switchRow) => {
    const customerId = asString(switchRow.customer_id)
    const siteId = asString(switchRow.site_id)
    const meteringPointDbId = asString(switchRow.metering_point_id)
    const gridOwnerId = asString(switchRow.grid_owner_id)
    const customer = customerId ? customersById.get(customerId) ?? null : null
    const site = siteId ? sitesById.get(siteId) ?? null : null
    const meteringPoint = meteringPointDbId ? meteringPointsById.get(meteringPointDbId) ?? null : null
    const companyId = asString(switchRow.company_id)
    const preferredRouteId = asString(switchRow.communication_route_id)
    const environment = companyId ? await environmentFor(companyId, preferredRouteId) : null
    const linked = gridOwnerId ? gridOwnersById.get(gridOwnerId) : null
    const gridOwner = linked && environment && linked.environment === environment &&
      (linked.company_id === null || linked.company_id === companyId) ? linked : null
    const route = gridOwner && companyId && environment && gridOwnerId
      ? routeForGridOwner(routes, companyId, environment, gridOwnerId, preferredRouteId) : null
    const poa = matchingSwitchPoa(poas, switchRow)
    const validationSnapshot = objectValue(switchRow.validation_snapshot)
    const portalData = objectValue(validationSnapshot.portalData)
    const portalOverrides = objectValue(portalData.testCaseOverrides)
    const portalMeteringMethod = asString(portalOverrides.meteringMethod) ?? asString(portalData.meteringMethod)
    const portalReasonForTransaction = asString(portalOverrides.reasonForTransaction) ?? asString(portalData.reasonForTransaction)
    const portalCustomerIdCodeListQualifier =
      asString(portalOverrides.customerIdCodeListQualifier) ?? asString(portalData.customerIdCodeListQualifier)
    let currentStructure:QualifiedCustomerStructure={status:'unavailable',reason:'dated_structure_request_scope_missing'}
    const at = asString(switchRow.requested_start_date)
    if(isEvidenceUuid(actorUserId)&&isEvidenceUuid(companyId)&&isEvidenceUuid(customerId)&&isEvidenceUuid(siteId)&&isEvidenceUuid(meteringPointDbId)&&at&&(environment==='test'||environment==='production')){
      try{currentStructure=await readQualifiedCustomerStructure({companyId,actorUserId,environment,customerId,siteId,meteringPointId:meteringPointDbId,periodStart:at,periodEnd:at})}
      catch{currentStructure={status:'unavailable',reason:'dated_structure_read_unconfirmed'}}
    }
    const issues = validateCandidate({ switchRow, customer, site, meteringPoint, gridOwner, route, poa })
    const hasBlockingError = issues.some((issue) => issue.severity === 'error')
    const status = asString(switchRow.status) ?? 'unknown'
    const canCreate = !hasBlockingError && !['completed', 'cancelled'].includes(status)

    return {
      switchRequestId: String(switchRow.id),
      switchStatus: status,
      requestType: asString(switchRow.request_type) ?? 'switch',
      requestedStartDate: asString(switchRow.requested_start_date),
      externalReference: asString(switchRow.external_reference),
      customerId,
      customerLabel: customerLabel(customer, customerId),
      customerIdentifier: customerIdentifier(customer),
      customerEmail: asString(customer?.email),
      customerPhone: asString(customer?.phone),
      siteId,
      siteLabel: siteLabel(site, siteId),
      facilityId: asString(site?.facility_id),
      siteAddress: siteAddress(site),
      annualConsumptionKwh: asNumber(site?.annual_consumption_kwh),
      meteringPointDbId,
      meteringPointId: asString(meteringPoint?.meter_point_id),
      currentStructure,
      meteringMethod: currentStructure.status==='selected'?currentStructure.fields.measurementMethod:null,
      portalMeteringMethod,
      portalReasonForTransaction,
      portalCustomerIdCodeListQualifier,
      readingFrequency: currentStructure.status==='selected'?currentStructure.fields.reportingFrequency:null,
      gridOwnerId,
      gridOwnerName: asString(gridOwner?.name),
      gridOwnerEdielId: asString(gridOwner?.ediel_id),
      communicationRouteId: asString(route?.id),
      communicationRouteName: asString(route?.route_name),
      communicationRouteType: asString(route?.route_type),
      powerOfAttorneyId: asString(poa?.id),
      powerOfAttorneyReference: asString(poa?.reference),
      powerOfAttorneyStatus: asString(poa?.status),
      canCreateZ03: canCreate,
      canCreateZ04: canCreate,
      readyForPortalOrProduction: canCreate,
      issues,
    }
  })
}
