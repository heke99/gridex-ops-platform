import { isSharedBillingFailure } from '@/lib/billing/monthlyReview'
import { hasOpenMeteringCase } from '@/lib/metering/mailRequest/store'
import { supabaseService } from '@/lib/supabase/service'
import { createGridOwnerDataRequest } from '@/lib/cis/db'
import { ensureAndPrepareUtiltsFromDataRequest } from '@/lib/cis/edielAutomation'
import { findBestCommunicationRoute } from '@/lib/cis/db-routes'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { evaluateMeteringCompletenessForMonth, groupedMeteringCheck } from '@/lib/metering/validation'
import { evaluateMeteringResolutionRequirement, loadMeteringResolutionRequirements } from '@/lib/metering/contractMeteringResolution'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { e73RequestAllowed } from '@/lib/metering/e73Timing'
import { automaticMeteringRequestsEnabled, meteringRequestEnvironment } from '@/lib/metering/requestSettings'

// WAIT: värden saknas men perioden är för nära; E73 köas tidigast fem vardagar efter perioden (G2-E73-TIDPUNKT).
export type MeteringAutopilotDecision = 'AUTO' | 'RETRY' | 'REVIEW' | 'STOP' | 'WAIT'

type MeteringPointRow = {
  product_direction: string | null
  measurement_type: string | null
  reading_frequency: string | null
  id: string
  customer_id: string | null
  site_id: string | null
  customer_site_id: string | null
  grid_owner_id: string | null
  status: string | null
}

export type MeteringAutopilotResult = {
  companyId: string
  billingMonth: string
  checked: number
  complete: number
  requested: number
  review: number
  stopped: number
  failedCustomerIds?: readonly string[]
  decisions: Array<{
    meteringPointId: string
    customerId: string | null
    decision: MeteringAutopilotDecision
    issueCodes: string[]
    dataRequestId?: string | null
    error?: string | null
  }>
}

// Bara våra egna fasta förklaringar får sparas i kunduppgiften och månadskörningen.
class RequestReviewError extends Error {}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function listTenantMeteringPoints(companyId: string): Promise<MeteringPointRow[]> {
  const rows: MeteringPointRow[] = []
  for (let from = 0; ; from += 500) {
    const result = await supabaseService
      .from('metering_points')
      .select('id,customer_id,site_id,customer_site_id,grid_owner_id,status,product_direction,measurement_type,reading_frequency')
      .eq('company_id', companyId)
      .in('status', ['active', 'connected'])
      .order('id', { ascending: true })
      .range(from, from + 499)
    if (result.error) throw result.error
    const page = (result.data ?? []) as MeteringPointRow[]
    rows.push(...page)
    if (page.length < 500) return rows
  }
}

export async function runMeteringMarketDataAutopilot(input: {
  companyId: string
  billingMonth: string
  actorUserId: string
  // Trusted point-specific routes only. When omitted, the grid owner's own route is looked up. Billing-provider settings cannot select an Ediel lane.
  communicationRouteByPoint?: ReadonlyMap<string, string>
  internalDrafts?: boolean
  now?: Date
}): Promise<MeteringAutopilotResult> {
  if (input.internalDrafts && input.communicationRouteByPoint) {
    throw new Error('Interna utkast får inte ange en sändningsväg.')
  }
  const bounds = stockholmMonthBounds(input.billingMonth)
  const points = await listTenantMeteringPoints(input.companyId)
  const windows = input.internalDrafts && points.length
    ? await (await import('@/lib/billing/monthlyMeteringWindows')).internalMeteringWindows(input.companyId, input.billingMonth, points)
    : undefined
  // Ett bolag med fakturafil kontrolleras för samma leveransperioder som fakturaunderlaget.
  const deliveries = !input.internalDrafts && points.length
    ? await (await import('@/lib/billing/deliveryMeteringPeriods')).deliveryMeteringPeriods(input.companyId, input.billingMonth, points)
    : undefined
  const remaining = points.filter(point => !windows?.has(point.id) && !deliveries?.get(point.id)?.every(delivery => delivery.requirement))
  const requirements = await loadMeteringResolutionRequirements({
    companyId: input.companyId,
    meteringPointIds: remaining.map((point) => point.id),
    customerByPoint: new Map(remaining.map((point) => [point.id, text(point.customer_id)])),
    onDate: `${input.billingMonth}-01`,
  })
  const decisions: MeteringAutopilotResult['decisions'] = []

  // Without explicit point routes, only the company's own active route to exactly this
  // grid owner counts. A general route never replaces it, and two candidates stop the request.
  // The route must belong to the company's own operating mode, test or production.
  let companyEnvironment: ReturnType<typeof meteringRequestEnvironment> | undefined
  let sendingEnabled: Promise<boolean> | undefined
  const ownerRoutes = new Map<string, Promise<string | null>>()
  const ownerRoute = (gridOwnerId: string) => {
    let route = ownerRoutes.get(gridOwnerId)
    if (!route) {
      companyEnvironment ??= meteringRequestEnvironment(input.companyId)
      route = companyEnvironment
        .then(environment => findBestCommunicationRoute({ companyId: input.companyId, requestType: 'meter_values', gridOwnerId, environment }))
        .then(found => found?.grid_owner_id === gridOwnerId ? found.id : null)
      ownerRoutes.set(gridOwnerId, route)
    }
    return route
  }

  // Vid kundbyte prövas varje kunds leverans för sig. Den nuvarande kunden prövas först, eftersom bara den kan begära värden.
  const customersOf = (point: MeteringPointRow): (string | null)[] => {
    const current = text(point.customer_id)
    const customers = [...new Set(deliveries?.get(point.id)?.map(delivery => delivery.customerId) ?? [current])]
    return customers.sort((a, b) => Number(b === current) - Number(a === current))
  }
  // Mätpunkter där den nuvarande kunden redan har en begäran, eller en uppgift om att göra den.
  const requestByPoint = new Map<string, string | null>()

  const checks = new Map<string, typeof evaluateMeteringCompletenessForMonth>()
  // Only share absence during the waiting period. A later request or draft
  // review must always have its own fresh read for the individual point.
  const canWait = points.length >= 8 && !input.internalDrafts && !e73RequestAllowed(bounds.end, input.now ?? new Date())
  for (let offset = 0; canWait && offset < points.length; offset += 250) {
    const ids = points.slice(offset, offset + 250).map(point => point.id)
    if (ids.length < 8) continue
    const check = groupedMeteringCheck(ids)
    for (const id of ids) checks.set(id, check)
  }
  const checkPoint = async (point: MeteringPointRow, customerId: string | null) => {
    const former = customerId !== text(point.customer_id)
    const siteId = text(point.customer_site_id) ?? text(point.site_id)
    const gridOwnerId = text(point.grid_owner_id)
    // Anläggningen hör till den nuvarande kunden och får inte stå på en tidigare kunds uppgift.
    const taskSiteId = former ? null : siteId

    if (!customerId || !siteId || !gridOwnerId) {
      if (customerId) {
        await createCustomerDataTask({
          companyId: input.companyId,
          customerId,
          customerSiteId: taskSiteId,
          meteringPointId: point.id,
          taskType: gridOwnerId ? 'missing_metering_point' : 'missing_grid_owner',
          priority: 'high',
          description: 'Mätvärdesautopiloten kan inte fortsätta eftersom tenant-, anläggnings- eller nätägarkopplingen är ofullständig.',
          actorUserId: input.actorUserId,
        })
      }
      decisions.push({ meteringPointId: point.id, customerId, decision: 'STOP', issueCodes: ['unsafe_metering_scope'] })
      return
    }

    const window = windows?.get(point.id)
    if (window === null) {
      await createCustomerDataTask({
        companyId: input.companyId, customerId, customerSiteId: siteId, meteringPointId: point.id,
        taskType: 'invoice_review_required', priority: 'high', matchDescription: true, requirePersisted: true,
        description: `Kontrollera kund, avtal och leveransperiod för ${input.billingMonth} innan fakturaunderlaget används.`,
        actorUserId: input.actorUserId,
      })
      decisions.push({ meteringPointId: point.id, customerId, decision: 'STOP', issueCodes: ['unsafe_metering_scope'] })
      return
    }
    const periods = window ? [{ ...window, customerId }] : deliveries?.get(point.id)?.filter(period => period.customerId === customerId)
    // En tidigare kunds krav får aldrig läsas ur den nya kundens avtal. Är avtalet okänt gäller den finaste upplösning mätaren ger.
    const fallback = former ? evaluateMeteringResolutionRequirement({ meteringPointId: point.id, readingFrequency: point.reading_frequency, contract: null })
      : requirements.get(point.id)
    const requirement = periods?.find(period => period.requirement)?.requirement ?? fallback
    const productionPoint = (point.product_direction ?? point.measurement_type) === 'production'
    const waiting = canWait && !e73RequestAllowed(bounds.end, input.now ?? new Date())
    const check = waiting
      ? checks.get(point.id) ?? evaluateMeteringCompletenessForMonth
      : evaluateMeteringCompletenessForMonth
    const completeness = await check({
      companyId: input.companyId,
      billingMonth: input.billingMonth,
      meteringPoints: (periods ?? [{ customerId, expectedPeriod: undefined, requirement: undefined }]).map(period => {
        const needed = period.requirement ?? fallback
        return {
          meteringPointId: point.id,
          expectedCustomerId: period.customerId,
          ...(period.expectedPeriod ? { expectedPeriod: period.expectedPeriod } : {}),
          productionPoint,
          requiredResolution: needed?.contractResolution ?? null,
          meterCannotDeliver: needed?.meterCannotDeliver ?? false,
        }
      }),
      allowEstimatedValues: false,
    })
    const issueCodes = [...new Set(completeness.issues.map((issue) => issue.code))]
    if (window && completeness.status !== 'complete') {
      // A review can block an internal draft even before the earliest E73 date.
      // No request is made. Historical data for estimates is a separate task.
      const reason = issueCodes.includes('unsafe_metering_scope') ? 'Mätvärdena kan inte kopplas säkert till kunden'
        : issueCodes.includes('metering_resolution_insufficient') || issueCodes.includes('metering_point_resolution_mismatch')
          ? 'Mätvärdenas upplösning stämmer inte med avtalet'
          : issueCodes.includes('metering_overlap') ? 'Mätvärden överlappar'
          : issueCodes.includes('metering_estimated') ? 'Mätvärden behöver verifieras'
          : 'Mätvärden saknas för leveransperioden'
      await createCustomerDataTask({
        companyId: input.companyId, customerId, customerSiteId: siteId, meteringPointId: point.id,
        taskType: 'invoice_review_required', priority: 'high', matchDescription: true, requirePersisted: true,
        description: `${reason} för ${input.billingMonth}. Kontrollera mätvärden och avtal på kundkortet innan fakturering.`,
        actorUserId: input.actorUserId,
      })
      decisions.push({ meteringPointId: point.id, customerId, decision: issueCodes.includes('unsafe_metering_scope') ? 'STOP' : 'REVIEW', issueCodes })
      return
    }
    if (issueCodes.includes('unsafe_metering_scope')) {
      decisions.push({ meteringPointId: point.id, customerId, decision: 'STOP', issueCodes })
      return
    }
    // Values too coarse for the contract are requested again at the contract's resolution.
    const missing = issueCodes.some((code) =>
      code === 'metering_values_missing' || code === 'metering_gap' || code === 'metering_resolution_insufficient')
    // Fel upplösning kräver en åtgärd även när en extern leverantör fakturerar.
    const unsafeForBilling = issueCodes.some((code) => code === 'metering_overlap' || code === 'metering_estimated'
      || code === 'metering_point_resolution_mismatch')

    if (!missing && !unsafeForBilling) {
      decisions.push({ meteringPointId: point.id, customerId, decision: 'AUTO', issueCodes })
      return
    }

    if (requirement?.meterCannotDeliver) {
      // Asking the grid owner again cannot help: the meter only reports monthly.
      await createCustomerDataTask({
        companyId: input.companyId,
        customerId,
        customerSiteId: taskSiteId,
        meteringPointId: point.id,
        taskType: 'contact_grid_owner',
        priority: 'high',
        description: `Avtalet kräver ${requirement.contractResolution === 'hour' ? 'timvärden' : 'kvartsvärden'} men mätpunkten rapporteras per månad. Kontrollera avtalstypen eller begär intervallavläsning hos nätägaren.`,
        actorUserId: input.actorUserId,
      })
      decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes })
      return
    }

    if (missing && (waiting || !e73RequestAllowed(bounds.end, input.now ?? new Date()))) {
      decisions.push({ meteringPointId: point.id, customerId, decision: 'WAIT', issueCodes })
      return
    }

    if (missing && former) {
      // Nätägaren får högst en begäran för mätpunkten och månaden, och aldrig i den nya kundens namn för den tidigare kundens värden.
      const dataRequestId = requestByPoint.get(point.id) ?? null
      const asked = requestByPoint.has(point.id) || await hasOpenMeteringCase(input.companyId, point.id, bounds)
      await createCustomerDataTask({
        companyId: input.companyId, customerId, customerSiteId: null, meteringPointId: point.id, actorUserId: input.actorUserId,
        taskType: 'contact_grid_owner', matchDescription: true, requirePersisted: true, priority: 'high',
        description: asked
          ? `Mätvärden för ${input.billingMonth} saknas för kundens leveransperiod. Begäran görs en gång för mätpunkten och månaden. Begär inte värdena igen.`
          : `Begär mätvärden för ${input.billingMonth}. Värden saknas för kundens leveransperiod. Mätpunkten har bytt kund, så begäran görs inte automatiskt.`,
      })
      decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes, ...(dataRequestId ? { dataRequestId } : {}) })
      return
    }

    // Ett öppet ärende betyder att nätägaren har nekat eller att värdena begärs via mejl. En ny likadan begäran skulle nekas igen.
    if (missing && await hasOpenMeteringCase(input.companyId, point.id, bounds)) {
      decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes })
      return
    }

    if (missing) {
      requestByPoint.set(point.id, null)
      const automationKey = `meter-values:${input.companyId}:${point.id}:${input.billingMonth}`
      // Interna utkast skickar aldrig något, även när bolaget har slagit på automatisk utsändning.
      // Annars skickas bara när bolaget har slagit på den. Personalen begär värdena själv.
      if (input.internalDrafts || !await (sendingEnabled ??= automaticMeteringRequestsEnabled(input.companyId))) {
        await createCustomerDataTask({
          companyId: input.companyId, customerId, customerSiteId: siteId, meteringPointId: point.id, actorUserId: input.actorUserId,
          taskType: 'contact_grid_owner', matchDescription: true, requirePersisted: true, priority: 'high',
          description: `Begär mätvärden för ${input.billingMonth}. Värden saknas från nätägaren. ${input.internalDrafts ? 'Månadens interna utkast skickar ingen begäran.' : 'Automatisk begäran är avstängd för bolaget.'}`,
        })
        decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes })
        return
      }
      try {
        // Staff bulk and the autopilot share this month's key. Do not reserve
        // it if preparation would immediately stop for lack of an Ediel lane.
        const communicationRouteId = text(input.communicationRouteByPoint
          ? input.communicationRouteByPoint.get(point.id) : await ownerRoute(gridOwnerId))
        if (!communicationRouteId) {
          throw new RequestReviewError('environment_not_resolved: Välj Ediel-miljö och kommunikationsväg för mätpunkten innan begäran skapas.')
        }
        const { resolveOutboundRuntimeEnvironment } = await import('@/lib/ediel/flows/shared')
        const environment = await resolveOutboundRuntimeEnvironment({
          companyId: input.companyId, preferredRouteId: communicationRouteId,
        })
        // Avtal och fullmakt prövas före sparandet. En sparad begäran som inte kan skickas
        // skulle annars spärra personalens begäran för samma månad.
        const { staffE73Document } = await import('@/lib/ediel/utilts/e73LocationReview')
        const authorizationDocumentId = await staffE73Document({
          companyId: input.companyId, actorUserId: input.actorUserId, environment,
          customerId, siteId, pointId: point.id, ownerId: gridOwnerId, start: bounds.start, end: bounds.end,
        }).catch((error: unknown) => {
          if (!(error instanceof Error) || error.message !== 'utilts_e73_agreement_required') throw error
          throw new RequestReviewError('Ett giltigt avtal med nätägaren eller en giltig fullmakt saknas. Komplettera det och begär mätvärdena igen.')
        })
        const request = await createGridOwnerDataRequest({
          actorUserId: input.actorUserId,
          authorizationDocumentId,
          customerId,
          siteId,
          meteringPointId: point.id,
          gridOwnerId,
          requestScope: 'meter_values',
          requestedPeriodStart: bounds.start,
          requestedPeriodEnd: bounds.end,
          automationOrigin: 'metering_market_data_autopilot_v1',
          automationKey,
          notes: `Automatisk begäran om saknade validerade mätvärden för ${input.billingMonth}.`,
          requestPayload: {
            billing_month: input.billingMonth,
            ediel_environment: environment,
            communication_route_id: communicationRouteId,
            issue_codes: issueCodes,
            time_zone: bounds.timeZone,
            requested_resolution: requirement?.requestResolution ?? null,
            requested_resolution_source: requirement?.source ?? null,
          },
        })
        if (request.automation_origin !== 'metering_market_data_autopilot_v1' ||
          request.automation_key !== automationKey ||
          request.request_payload?.ediel_environment !== environment ||
          request.authorization_document_id !== authorizationDocumentId ||
          request.request_payload?.communication_route_id !== communicationRouteId) {
          throw new RequestReviewError('Den befintliga mätvärdesbegäran har ett annat ursprung, annan miljö eller annan kommunikationsväg.')
        }
        await ensureAndPrepareUtiltsFromDataRequest({
          environment,
          communicationRouteId,
          actorUserId: input.actorUserId,
          dataRequestId: request.id,
          utiltsCode: 'E73',
          periodStart: bounds.start,
          periodEnd: bounds.end,
        })
        requestByPoint.set(point.id, request.id)
        decisions.push({ meteringPointId: point.id, customerId, decision: 'RETRY', issueCodes, dataRequestId: request.id })
      } catch (error) {
        if (isSharedBillingFailure(error)) throw error
        const message = error instanceof RequestReviewError ? error.message
          : error instanceof Error && error.message === 'utilts_e73_delivery_period_invalid' ? 'utilts_e73_delivery_period_invalid'
          : 'Kontrollera begäran och kommunikationsvägen innan du försöker igen.'
        await createCustomerDataTask({
          companyId: input.companyId,
          customerId,
          customerSiteId: siteId,
          meteringPointId: point.id,
          taskType: 'contact_grid_owner',
          priority: 'high',
          description: `Automatisk begäran om saknade mätvärden kunde inte köas: ${message}`,
          actorUserId: input.actorUserId,
        })
        decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes, error: message })
      }
      return
    }

    await createCustomerDataTask({
      companyId: input.companyId,
      customerId,
      customerSiteId: taskSiteId,
      meteringPointId: point.id,
      taskType: 'invoice_review_required',
      // An open review of a different month must not hide this period.
      matchDescription: true,
      requirePersisted: true,
      priority: 'high',
      description: `Mätvärden för ${input.billingMonth} kräver granskning innan fakturering: ${issueCodes.join(', ')}.`,
      actorUserId: input.actorUserId,
    })
    decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes })
  }

  let taskFailure: Error | undefined
  const failedCustomers = new Set<string>()
  for (const { point, customerId } of points.flatMap(point => customersOf(point).map(customerId => ({ point, customerId })))) {
    try {
      await checkPoint(point, customerId)
    } catch (error) {
      // A broken page cursor, schema or permission is a shared failure. Never
      // decide on partial pages, nor substitute a market request for a review.
      if (!customerId || isSharedBillingFailure(error)) throw error
      failedCustomers.add(customerId)
      const description = `Kontrollera mätvärden för ${input.billingMonth}. Månadskontrollen kunde inte slutföras för mätpunkten.`
      try {
        await createCustomerDataTask({
          companyId: input.companyId, customerId,
          customerSiteId: customerId === text(point.customer_id) ? text(point.customer_site_id) ?? text(point.site_id) : null,
          meteringPointId: point.id, actorUserId: input.actorUserId, taskType: 'invoice_review_required',
          description, matchDescription: true, requirePersisted: true, priority: 'high',
        })
      } catch {
        taskFailure = new Error('Handläggningsuppgiften kunde inte sparas.')
      }
      decisions.push({ meteringPointId: point.id, customerId, decision: 'REVIEW', issueCodes: [], error: description })
    }
  }
  if (taskFailure) throw taskFailure

  return {
    companyId: input.companyId,
    billingMonth: input.billingMonth,
    ...(failedCustomers.size ? { failedCustomerIds: [...failedCustomers] } : {}),
    checked: decisions.length,
    complete: decisions.filter((row) => row.decision === 'AUTO').length,
    requested: decisions.filter((row) => row.decision === 'RETRY').length,
    review: decisions.filter((row) => row.decision === 'REVIEW').length,
    stopped: decisions.filter((row) => row.decision === 'STOP').length,
    decisions,
  }
}
