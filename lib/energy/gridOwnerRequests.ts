import { supabaseService } from '@/lib/supabase/service'
import type { GridOwnerInformationRequestInput, GridOwnerInformationRequestResult, PriceArea } from '@/lib/energy/types'
import { normaliseGridAreaCode } from '@/lib/energy/resolver'
import { evaluateGridOwnerBusinessApproval } from '@/lib/ediel/gridOwnerBusinessApproval'
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import { currentGridRegistryDate, intakeGridOwnerEdielId } from '@/lib/grid-owners/platformGridOwnerResolver'

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function missingSchema(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: string } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function normalisePriceArea(value: unknown): PriceArea | null {
  const area = clean(value)?.toUpperCase()
  return area === 'SE1' || area === 'SE2' || area === 'SE3' || area === 'SE4' ? area : null
}

function compactRecord(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
}

// Intake verifies tenant eligibility. Also check the current site and area:
// the registry key is a platform UUID, while the request holds the OPS UUID.
export async function gridOwnerMatchesFacility(
  input: GridOwnerInformationRequestInput, ownerId: string, edielId: string,
): Promise<boolean> {
  let code = normaliseGridAreaCode(input.gridAreaCode)
  if (input.customerSiteId) {
    const { data: site, error } = await supabaseService.from('customer_sites')
      .select('id,company_id,customer_id,grid_owner_id,grid_owner_ediel_id,grid_area_code,facility_data_verified_at,resolution_status')
      .eq('company_id', input.companyId)
      .eq('id', input.customerSiteId)
      .maybeSingle()
    if (error || !site || site.company_id !== input.companyId || site.id !== input.customerSiteId ||
      (input.customerId && site.customer_id !== input.customerId) ||
      (site.grid_owner_id && site.grid_owner_id !== ownerId) ||
      (site.grid_owner_ediel_id && clean(site.grid_owner_ediel_id) !== edielId)) return false
    const siteCode = normaliseGridAreaCode(site.grid_area_code)
    if (code && siteCode && code !== siteCode) return false
    code ??= siteCode
    if (!site.grid_owner_id && (site.facility_data_verified_at ||
        ['manual_verified', 'facility_verified'].includes(site.resolution_status ?? ''))) return false
  }
  if (!code) return true
  const { data, error, count } = await supabaseService.from('platform_grid_areas')
    .select('grid_area_code,grid_owner_id,valid_from,valid_to,is_active,platform_grid_owners(id,is_active,ops_grid_owner_id,ediel_id)', { count: 'exact' })
    .eq('grid_area_code', code)
    .eq('is_active', true)
  if (error || !data || count !== data.length) return false
  const today = currentGridRegistryDate()
  const current = data.filter(row => row.is_active && row.grid_area_code === code &&
    (!row.valid_from || row.valid_from <= today) && (!row.valid_to || row.valid_to >= today))
  if (current.length !== 1) return false
  const area = current[0]
  const mapped = area.platform_grid_owners as unknown as {
    id: string; is_active: boolean; ops_grid_owner_id: string | null; ediel_id: string | null
  } | null
  return Boolean(mapped && mapped.is_active && mapped.id === area.grid_owner_id &&
    mapped.ops_grid_owner_id === ownerId && mapped.ediel_id === edielId)
}

async function patchRequestCanonicalContext(input: {
  requestId: string
  companyId: string
  gridOwnerId?: string | null
  gridAreaCode?: string | null
  priceArea?: PriceArea | null
  manual?: { siteId: string; ownerId: string; updatedAt: string; status: string }
}) {
  const patch = compactRecord({
    grid_owner_id: clean(input.gridOwnerId) ?? undefined,
    grid_area_code: normaliseGridAreaCode(input.gridAreaCode) ?? undefined,
    price_area: input.priceArea ?? undefined,
    updated_at: new Date().toISOString(),
  })
  if (Object.keys(patch).length <= 1) return
  let query = supabaseService
    .from('grid_owner_information_requests')
    .update(patch)
    .eq('id', input.requestId)
    .eq('company_id', input.companyId)
  if (input.manual) {
    query = query.eq('customer_site_id', input.manual.siteId)
      .eq('channel', 'manual_email').eq('status', input.manual.status)
      .eq('grid_owner_id', input.manual.ownerId).eq('updated_at', input.manual.updatedAt)
      .is('sent_at', null).is('dispatch_attempted_at', null)
      .is('outbound_request_id', null).is('ediel_message_id', null)
      .in('dispatch_status', ['not_started', 'ready'])
  }
  await query.then(() => undefined, () => undefined)
}

async function findOperationalRouteReadiness(input: GridOwnerInformationRequestInput) {
  if (!input.gridOwnerId) return null
  try {
    const approval = await evaluateGridOwnerBusinessApproval({
      companyId: input.companyId,
      gridOwnerId: input.gridOwnerId,
      process: 'facility_lookup',
      environment: 'production',
    })
    if (!approval.businessProductionApproved) return { approval, ready: false }
    return { approval, ready: true }
  } catch (error) {
    if (missingSchema(error)) return null
    throw error
  }
}

function metadataWithOperationalRoute(input: {
  base?: Record<string, unknown> | null
  approval: NonNullable<Awaited<ReturnType<typeof findOperationalRouteReadiness>>>['approval']
}) {
  return {
    ...(input.base ?? {}),
    auto_send_allowed: input.approval.businessProductionApproved,
    production_guard: 'switch_blocked_until_facility_verified',
    route_source: input.approval.businessProductionApproved ? 'company_operational_routes' : 'manual',
    communication_route_id: input.approval.communicationRouteId,
    ediel_route_profile_id: input.approval.edielRouteProfileId,
    technical_send_ready: input.approval.technicalSendReady,
    business_production_approved: input.approval.businessProductionApproved,
    actor_scope: input.approval.actorScope,
    process_relevant: input.approval.processRelevant,
    route_warnings: input.approval.warnings,
    route_blockers: input.approval.blockers,
  }
}

async function findContactRoute(input: GridOwnerInformationRequestInput, ownerId: string) {
  const gridAreaCode = normaliseGridAreaCode(input.gridAreaCode)
  const query = supabaseService
    .from('grid_owner_contact_routes')
    .select('id,company_id,grid_owner_id,grid_area_code,template_id,channel,requires_poa,auto_send_allowed', { count: 'exact' })
    .eq('status', 'active')
    .eq('request_type', input.requestType ?? 'facility_lookup')
    .eq('grid_owner_id', ownerId)
    .or(`company_id.is.null,${postgrestEq('company_id',input.companyId)}`)

  const { data, error, count } = await query
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }

  // The result limit may hide a competing route. Never infer the recipient
  // from priority, area alone or the first row of a partial result.
  if (!data || count !== data.length) return 'ambiguous' as const
  const matches = data.filter(row => row.grid_owner_id === ownerId &&
    (row.company_id === null || row.company_id === input.companyId) &&
    (row.grid_area_code === null || (gridAreaCode && normaliseGridAreaCode(row.grid_area_code) === gridAreaCode)))
  if (matches.length > 1) return 'ambiguous' as const
  return matches[0] ?? null
}

async function findActorRoute(edielId: string) {
  const identifier = await supabaseService
    .from('platform_actor_identifiers')
    .select('actor_id')
    .eq('identifier_type', 'EdielId')
    .eq('identifier_value', edielId)
    .eq('is_verified', true)
    .maybeSingle()

  if (identifier.error) {
    if (missingSchema(identifier.error)) return null
    throw identifier.error
  }
  if (!identifier.data?.actor_id) return null

  const route = await supabaseService
    .from('platform_actor_routes')
    .select('id,message_family,subaddress,communication_address,status,is_verified,auto_send_allowed,requires_poa')
    .eq('actor_id', identifier.data.actor_id)
    .eq('message_family', 'PRODAT')
    .eq('environment', 'production')
    .eq('registry_market', 'EL')
    .eq('party_id', edielId)
    .eq('interchange_party_id', edielId)
    .eq('status', 'active')
    .eq('is_verified', true)
    .limit(2)

  if (route.error) {
    if (missingSchema(route.error)) return null
    throw route.error
  }

  return route.data?.length === 1 ? route.data[0] : null
}


async function existingOpenRequest(input: GridOwnerInformationRequestInput) {
  if (!input.customerSiteId && !input.customerApplicationId) return null
  const query = supabaseService
    .from('grid_owner_information_requests')
    .select('*')
    .eq('company_id', input.companyId)
  if (input.customerSiteId) query.eq('customer_site_id', input.customerSiteId)
  else if (input.customerApplicationId) query.is('customer_site_id', null).eq('customer_application_id', input.customerApplicationId)
  if (input.customerId) query.eq('customer_id', input.customerId)
  const { data, error } = await query
    .eq('request_type', input.requestType ?? 'facility_lookup')
    .in('status', ['draft', 'ready_to_send', 'sent', 'waiting_response', 'needs_review'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  return data ?? null
}

// Detects an open MANUAL grid-owner information request for the same site. The
// manual e-mail pipeline (requestMissingFacilityInformation) uses the request
// type `facility_identifier_lookup` / channel `manual_email`. When such a
// request is already open we must NOT create a parallel Ediel request for the
// same facility lookup, otherwise the site would have two competing open
// requests with different statuses.
async function existingOpenManualRequest(input: GridOwnerInformationRequestInput) {
  if (!input.companyId || !input.customerSiteId) return null
  const { data, error, count } = await supabaseService
    .from('grid_owner_information_requests')
    .select('id,status,channel,company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,price_area,updated_at,sent_at,dispatch_status,dispatch_attempted_at,outbound_request_id,ediel_message_id', { count: 'exact' })
    .eq('company_id', input.companyId)
    .eq('customer_site_id', input.customerSiteId)
    .eq('channel', 'manual_email')
    .in('status', [
      'draft', 'ready_to_send', 'ready_to_send_manual_email', 'manual_email_queued',
      'manual_email_sent', 'waiting_manual_response', 'manual_response_received', 'needs_review',
    ])
    .order('created_at', { ascending: false })
    .limit(2)

  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  if (!data?.length) return null
  return count === 1 && data.length === 1 ? data[0] : 'ambiguous' as const
}

export async function ensureGridOwnerInformationRequest(input: GridOwnerInformationRequestInput): Promise<GridOwnerInformationRequestResult> {
  const warnings: string[] = []
  const gridAreaCode = normaliseGridAreaCode(input.gridAreaCode)
  const priceArea = normalisePriceArea(input.priceArea)

  const ownerId = clean(input.gridOwnerId)
  // Missing-facility lookups belong to the manual e-mail pipeline. If a manual
  // request is already open for this site, do not create a parallel Ediel
  // request — the manual flow owns the conversation with the grid owner.
  const manualOpen = await existingOpenManualRequest(input)
  if (manualOpen) {
    if (manualOpen !== 'ambiguous' && ownerId && input.customerSiteId &&
        manualOpen.company_id === input.companyId && manualOpen.customer_site_id === input.customerSiteId &&
        (!input.customerId || manualOpen.customer_id === input.customerId) &&
        manualOpen.channel === 'manual_email' && manualOpen.grid_owner_id === ownerId &&
        ['draft', 'ready_to_send', 'ready_to_send_manual_email'].includes(manualOpen.status) &&
        ['not_started', 'ready'].includes(manualOpen.dispatch_status) &&
        !manualOpen.sent_at && !manualOpen.dispatch_attempted_at && !manualOpen.outbound_request_id &&
        !manualOpen.ediel_message_id && manualOpen.updated_at &&
        (!manualOpen.grid_area_code || !gridAreaCode || normaliseGridAreaCode(manualOpen.grid_area_code) === gridAreaCode)) {
      // The manual request remains in charge even if verification is unavailable.
      const verified = await intakeGridOwnerEdielId(input.companyId, ownerId).catch(() => null)
      if (verified && await gridOwnerMatchesFacility({
        ...input, customerId: manualOpen.customer_id ?? input.customerId,
        gridAreaCode: normaliseGridAreaCode(manualOpen.grid_area_code) ?? gridAreaCode,
      }, ownerId, verified)) {
        await patchRequestCanonicalContext({
          requestId: manualOpen.id,
          companyId: input.companyId,
          gridAreaCode: manualOpen.grid_area_code ? null : gridAreaCode,
          priceArea: manualOpen.price_area ? null : priceArea,
          manual: { siteId: input.customerSiteId, ownerId, updatedAt: manualOpen.updated_at, status: manualOpen.status },
        })
      }
    }
    return {
      requestId: null,
      status: 'skipped',
      channel: 'manual',
      nextStep: 'En manuell nätägarbegäran pågår redan för anläggningen. Hantera den manuella förfrågan i stället för att skapa en Ediel-begäran.',
      warnings: ['manual_request_in_progress'],
    }
  }

  if (!input.companyId || (!gridAreaCode && !input.gridOwnerId)) {
    return {
      requestId: null,
      status: 'skipped',
      channel: null,
      nextStep: 'Nätområde eller nätägare saknas. Kör Energy Resolver eller granska ansökan manuellt först.',
      warnings: ['missing_grid_owner_context'],
    }
  }

  const edielId = ownerId ? await intakeGridOwnerEdielId(input.companyId, ownerId) : null
  const review = (reason: string): GridOwnerInformationRequestResult => ({
    requestId: null, status: 'needs_review', channel: 'manual',
    nextStep: 'Kontrollera nätägaren, nätområdet och kontaktvägen innan en förfrågan skapas.',
    warnings: [reason],
  })
  if (!ownerId || !edielId) return review('grid_owner_not_verified')
  if (!await gridOwnerMatchesFacility(input, ownerId, edielId)) return review('grid_owner_facility_mismatch')
  const operationalRoute = await findOperationalRouteReadiness(input)
  const binding = operationalRoute?.approval.routeReadiness
  if ((operationalRoute?.ready && !binding) || (binding && (binding.company_id !== input.companyId ||
      binding.grid_owner_id !== ownerId || binding.grid_owner_ediel_id !== edielId))) return review('grid_owner_route_mismatch')
  async function reuseRequest(existing: NonNullable<Awaited<ReturnType<typeof existingOpenRequest>>>, verifiedOwnerId: string, verifiedEdielId: string): Promise<GridOwnerInformationRequestResult> {
    if ((existing.grid_owner_id && existing.grid_owner_id !== verifiedOwnerId) ||
        (existing.grid_area_code && gridAreaCode && normaliseGridAreaCode(existing.grid_area_code) !== gridAreaCode)) {
      return review('grid_owner_request_mismatch')
    }
    if (existing.contact_route_id && !['sent', 'waiting_response'].includes(existing.status)) {
      const current = await findContactRoute(input, verifiedOwnerId)
      if (!current || current === 'ambiguous' || current.id !== existing.contact_route_id) {
        return review('grid_owner_contact_route_changed')
      }
    }
    if (existing.channel === 'ediel' && existing.status === 'ready_to_send' && !operationalRoute?.ready) {
      return review('grid_owner_route_not_ready')
    }
    if (existing.grid_area_code && !gridAreaCode && !await gridOwnerMatchesFacility({
      ...input, gridAreaCode: existing.grid_area_code,
    }, verifiedOwnerId, verifiedEdielId)) return review('grid_owner_facility_mismatch')
    if (!['sent', 'waiting_response'].includes(existing.status)) await patchRequestCanonicalContext({
      requestId: String(existing.id),
      companyId: input.companyId,
      gridOwnerId: clean(existing.grid_owner_id) ?? input.gridOwnerId,
      gridAreaCode: normaliseGridAreaCode(existing.grid_area_code) ?? gridAreaCode,
      priceArea: normalisePriceArea(existing.price_area) ?? priceArea,
    })
    if (operationalRoute?.ready && !['sent', 'waiting_response', 'received', 'completed'].includes(String(existing.status ?? ''))) {
      const now = new Date().toISOString()
      const metadata = metadataWithOperationalRoute({
        base: (existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata))
          ? existing.metadata as Record<string, unknown>
          : {},
        approval: operationalRoute.approval,
      })
      const update = await supabaseService
        .from('grid_owner_information_requests')
        .update({
          status: 'ready_to_send',
          channel: 'ediel',
          grid_owner_id: clean(existing.grid_owner_id) ?? clean(input.gridOwnerId),
          grid_area_code: normaliseGridAreaCode(existing.grid_area_code) ?? gridAreaCode,
          price_area: normalisePriceArea(existing.price_area) ?? priceArea,
          template_id: 'facility_lookup.prodat_z01',
          actor_route_id: operationalRoute.approval.routeReadiness?.platform_actor_route_id ?? existing.actor_route_id ?? null,
          communication_route_id: operationalRoute.approval.communicationRouteId,
          ediel_route_profile_id: operationalRoute.approval.edielRouteProfileId,
          dispatch_status: 'ready',
          dispatch_error_code: null,
          dispatch_error_message: null,
          metadata,
          updated_at: now,
        })
        .eq('id', existing.id)
        .eq('company_id', input.companyId)
        .select('id,status,channel,contact_route_id,actor_route_id,communication_route_id,ediel_route_profile_id,outbound_request_id,ediel_message_id,operation_id,dispatch_status,metadata')
        .maybeSingle()
      if (update.error && !missingSchema(update.error)) throw update.error
      const upgraded = update.data ?? existing
      return {
        requestId: upgraded.id as string,
        status: upgraded.status,
        channel: upgraded.channel,
        routeId: upgraded.communication_route_id ?? operationalRoute.approval.communicationRouteId ?? upgraded.contact_route_id ?? upgraded.actor_route_id ?? null,
        communicationRouteId: upgraded.communication_route_id ?? operationalRoute.approval.communicationRouteId ?? null,
        edielRouteProfileId: upgraded.ediel_route_profile_id ?? operationalRoute.approval.edielRouteProfileId ?? null,
        outboundRequestId: upgraded.outbound_request_id ?? null,
        edielMessageId: upgraded.ediel_message_id ?? null,
        operationId: upgraded.operation_id ?? null,
        dispatchStatus: upgraded.dispatch_status ?? null,
        nextStep: 'Nätägarbegäran är kopplad till produktionsklar Ediel-route och kan skickas automatiskt.',
        warnings,
      }
    }
    return {
      requestId: existing.id as string,
      status: existing.status,
      channel: existing.channel,
      routeId: existing.communication_route_id ?? operationalRoute?.approval.communicationRouteId ?? existing.contact_route_id ?? existing.actor_route_id ?? null,
      communicationRouteId: existing.communication_route_id ?? operationalRoute?.approval.communicationRouteId ?? null,
      edielRouteProfileId: existing.ediel_route_profile_id ?? operationalRoute?.approval.edielRouteProfileId ?? null,
      outboundRequestId: existing.outbound_request_id ?? null,
      edielMessageId: existing.ediel_message_id ?? null,
      operationId: existing.operation_id ?? null,
      dispatchStatus: existing.dispatch_status ?? null,
      nextStep: existing.status === 'waiting_response'
        ? 'Invänta svar från nätägaren och markera anläggningsuppgifter mottagna när svaret kommit.'
        : operationalRoute?.ready
          ? 'Nätägarbegäran är redo att skickas automatiskt via godkänd produktionsroute.'
          : 'Granska och skicka/hantera befintlig nätägarbegäran.',
      warnings: operationalRoute && !operationalRoute.ready ? [...warnings, ...operationalRoute.approval.blockers.map((b) => b.code)] : warnings,
    }
  }

  const existing = await existingOpenRequest(input)
  if (existing) return reuseRequest(existing, ownerId, edielId)

  const contactRoute = operationalRoute?.ready ? null : await findContactRoute(input, ownerId)
  if (contactRoute === 'ambiguous') return review('grid_owner_contact_route_ambiguous')
  const actorRoute = contactRoute || operationalRoute?.ready ? null : await findActorRoute(edielId)
  if (!contactRoute && !actorRoute && !operationalRoute?.ready) warnings.push('grid_owner_contact_route_missing')
  if (actorRoute && (!actorRoute.is_verified || actorRoute.status !== 'active')) warnings.push('actor_route_needs_verification')
  if (operationalRoute && !operationalRoute.ready) warnings.push(...operationalRoute.approval.blockers.map((b) => b.code))

  const channel = (operationalRoute?.ready ? 'ediel' : contactRoute?.channel ?? (actorRoute ? 'ediel' : 'manual')) as 'email' | 'ediel' | 'portal' | 'manual'
  // A directory entry cannot establish this company's Ediel sending permission.
  const routeIsSendReady = Boolean(operationalRoute?.ready) || Boolean(contactRoute && channel !== 'manual' && channel !== 'ediel')
  const status = routeIsSendReady ? 'ready_to_send' : actorRoute || channel === 'ediel' ? 'needs_review' : 'draft'
  const now = new Date().toISOString()
  const routeMetadata = operationalRoute
    ? metadataWithOperationalRoute({ approval: operationalRoute.approval })
    : {
        auto_send_allowed: Boolean(routeIsSendReady && contactRoute?.auto_send_allowed),
        production_guard: 'switch_blocked_until_facility_verified',
        route_source: contactRoute ? 'grid_owner_contact_routes' : actorRoute ? 'platform_actor_routes' : 'manual',
      }

  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .insert({
      company_id: input.companyId,
      customer_id: clean(input.customerId),
      customer_site_id: clean(input.customerSiteId),
      customer_application_id: clean(input.customerApplicationId),
      resolution_id: clean(input.resolutionId),
      grid_owner_id: clean(input.gridOwnerId),
      grid_area_code: gridAreaCode,
      price_area: priceArea,
      request_type: input.requestType ?? 'facility_lookup',
      ...(!input.customerSiteId && input.customerApplicationId ? {
        idempotency_key: ['website-application', input.companyId, input.customerApplicationId, input.requestType ?? 'facility_lookup'].join(':'),
      } : {}),
      status,
      channel,
      template_id: clean(contactRoute?.template_id) ?? (actorRoute || operationalRoute?.ready ? 'facility_lookup.prodat_z01' : 'facility_lookup.default'),
      contact_route_id: clean(contactRoute?.id),
      actor_route_id: clean(actorRoute?.id) ?? operationalRoute?.approval.routeReadiness?.platform_actor_route_id ?? null,
      communication_route_id: operationalRoute?.approval.communicationRouteId ?? null,
      ediel_route_profile_id: operationalRoute?.approval.edielRouteProfileId ?? null,
      dispatch_status: operationalRoute?.ready ? 'ready' : 'not_started',
      dispatch_error_code: null,
      dispatch_error_message: null,
      requires_poa: contactRoute?.requires_poa ?? actorRoute?.requires_poa ?? true,
      created_by: clean(input.createdBy),
      metadata: {
        created_from: 'energy_resolver',
        ...routeMetadata,
      },
      updated_at: now,
    })
    .select('id,status,channel,contact_route_id,actor_route_id,communication_route_id,ediel_route_profile_id,outbound_request_id,ediel_message_id,operation_id,dispatch_status')
    .single()

  if (error) {
    // The existing unique open-request indexes serialize concurrent first use.
    if (error.code === '23505') {
      const winner = await existingOpenRequest(input)
      if (winner) return reuseRequest(winner, ownerId, edielId)
    }
    if (missingSchema(error)) {
      return {
        requestId: null,
        status: 'skipped',
        channel: null,
        nextStep: 'Kör migrationen för grid_owner_information_requests innan nätägarbegäran kan skapas.',
        warnings: [...warnings, 'grid_owner_information_requests_schema_missing'],
      }
    }
    throw error
  }

  if (input.resolutionId) {
    const resolutionResult = await supabaseService
      .from('customer_site_resolution')
      .update({ resolution_status: 'facility_data_requested', updated_at: now })
      .eq('id', input.resolutionId)
      .eq('company_id', input.companyId)
    if (resolutionResult.error && !missingSchema(resolutionResult.error)) throw resolutionResult.error
  }


  return {
    requestId: data.id as string,
    status: data.status,
    channel: data.channel,
    routeId: data.communication_route_id ?? operationalRoute?.approval.communicationRouteId ?? data.contact_route_id ?? data.actor_route_id ?? null,
    communicationRouteId: data.communication_route_id ?? operationalRoute?.approval.communicationRouteId ?? null,
    edielRouteProfileId: data.ediel_route_profile_id ?? operationalRoute?.approval.edielRouteProfileId ?? null,
    outboundRequestId: data.outbound_request_id ?? null,
    edielMessageId: data.ediel_message_id ?? null,
    operationId: data.operation_id ?? null,
    dispatchStatus: data.dispatch_status ?? null,
    nextStep: operationalRoute?.ready
      ? 'Nätägarbegäran är redo att skickas via produktionsklar Ediel-route. Leverantörsbyte är blockerat tills anläggningsuppgifter är mottagna.'
      : contactRoute
        ? 'Kontrollera kontaktvägen och fullmakten före nästa steg.'
        : actorRoute
          ? 'Verifiera importerad Ediel-route/subadress innan sändning. Leverantörsbyte är blockerat tills route och anläggningsuppgifter är gröna.'
          : 'Komplettera kontaktväg eller hantera nätägarbegäran manuellt. Leverantörsbyte är blockerat tills anläggningsuppgifter är mottagna.',
    warnings,
  }
}

// The legacy markFacilityDataReceived helper was removed: facility completion
// has exactly one implementation — completeFacilityLookup in
// lib/facility/facilityLookupWorkflow.ts (via completeFacilityLookupAndRunNextSteps).
