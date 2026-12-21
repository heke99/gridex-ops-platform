import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
//app/api/v1/customer-portal/sync/route.ts
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  ApiInputError,
  claimPortalWriteIdempotency,
  completePortalWriteIdempotency,
  failPortalWriteIdempotency,
  readJsonObject,
  requireIdempotencyKey,
} from '@/lib/api/strictRequest'
import { supabaseService } from '@/lib/supabase/service'
import { assertPortalIdentityTransitionAllowed } from '@/lib/customer-portal/identityTransition'
import { canonicalPortalCustomer, portalCustomerCanLink } from '@/lib/customer-portal/customerLifecycle'
import { publicReference } from '@/lib/integrations/publicReferences'
import {
  logIntegrationApiRequest,
  requireIntegrationApiAccess,
} from '@/lib/integrations/apiAuth'
import {
  customerPortalJson,
  normalizeDigits,
  normalizeEmail,
  normalizeFacility,
} from '@/lib/customer-portal/externalApi'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SyncPayloadSchema = z.object({
  external_customer_id: z.string().trim().min(1),
  external_account_id: z.string().trim().min(1).optional(),
  customer_portal_user_id: z.string().uuid(),
  auth_user_id: z.string().uuid(),
  email: z.string().email().optional(),
  personal_number: z.string().trim().min(1).optional(),
  organization_number: z.string().trim().min(1).optional(),
  customer_number: z.string().trim().min(1).optional(),
  facility_id: z.string().trim().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict().superRefine((value, context) => {
  if (value.customer_portal_user_id !== value.auth_user_id) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['customer_portal_user_id'],
      message: 'customer_portal_user_id and auth_user_id must be identical',
    })
  }
})

type SyncPayload = z.infer<typeof SyncPayloadSchema>

type CustomerCandidate = {
  id: string
  company_id: string
  customer_number: string | null
  email: string | null
  personal_number: string | null
  org_number: string | null
  status?: string | null
  merged_into_customer_id?: string | null
}

type PortalIdentityDbStatus = 'active' | 'pending_review' | 'rejected' | 'disabled'
type PortalIdentityApiStatus = 'linked' | 'pending_review' | 'rejected'
type PortalIdentityMatchStrength = 'strong' | 'weak' | 'manual'

async function canonicalExistingCustomer(companyId: string, customerId: string) {
  const load = async (id: string) => {
    const result = await tenantSelect(companyId, 'customers', 'id,company_id,customer_number,status,merged_into_customer_id').eq('id', id).maybeSingle()
    if (result.error) throw result.error
    return result.data as Record<string, unknown> | null
  }
  const customer = await load(customerId)
  return customer ? canonicalPortalCustomer({ companyId, customer, allowMergedAlias: true, load }) : null
}

function ambiguousCustomerMatch(): never {
  throw new ApiInputError('Kunduppgifterna kan inte matchas entydigt. Kontakta kundtjänst.', 'ambiguous_customer_match', 409)
}

function missingSchema(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: string } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function serializePortalSyncError(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== 'object') {
    return { message: String(error ?? 'Okänt fel') }
  }

  const record = error as Record<string, unknown>
  return {
    name: error instanceof Error ? error.name : undefined,
    message: error instanceof Error ? error.message : record.message,
    code: record.code,
    details: record.details,
    hint: record.hint,
  }
}

function strongMatch(input: {
  emailMatched: boolean
  customerNumberMatched: boolean
  identifierMatched: boolean
  facilityMatched: boolean
}) {
  return (
    (input.emailMatched && input.customerNumberMatched) ||
    (input.emailMatched && input.identifierMatched) ||
    (input.customerNumberMatched && input.facilityMatched) ||
    (input.identifierMatched && input.facilityMatched)
  )
}

async function facilityCustomerIds(companyId: string, facilityId: string): Promise<Set<string>> {
  const normalized = normalizeFacility(facilityId)
  if (!normalized) return new Set()

  const variants = Array.from(new Set([facilityId.trim(), normalized].filter(Boolean)))
  const { data, error } = await supabaseService
    .from('customer_sites')
    .select('id,customer_id')
    .eq('company_id', companyId)
    .in('facility_id', variants)
    .limit(21)

  if (error) throw error
  if ((data?.length ?? 0) > 20) ambiguousCustomerMatch()
  const sites = data ?? []
  if (sites.length === 0) return new Set()

  // A site that a website application put on an existing customer proves nothing
  // about the applicant until staff have approved the claim: they wrote it themselves.
  const claims = await supabaseService
    .from('customer_portal_claims')
    .select('matched_site_id')
    .eq('company_id', companyId)
    .eq('claim_type', 'website_application')
    .eq('installation_matched', false)
    .in('status', ['pending', 'rejected'])
    .in('matched_site_id', sites.map((row) => String(row.id)))
  if (claims.error) throw claims.error
  const unproven = new Set((claims.data ?? []).map((row) => String(row.matched_site_id)))
  return new Set(sites.filter((row) => !unproven.has(String(row.id))).map((row) => String(row.customer_id)).filter(Boolean))
}

async function loadCandidates(companyId: string, payload: Required<Pick<SyncPayload, 'email' | 'customer_number' | 'facility_id'>> & { identifier: string }) {
  const customerIds = new Set<string>()
  const candidates: CustomerCandidate[] = []

  const addRows = (rows: CustomerCandidate[] | null | undefined, maxRows?: number) => {
    // Fetch one extra row to detect truncation: a partial candidate set cannot prove uniqueness.
    if (maxRows !== undefined && (rows?.length ?? 0) > maxRows) ambiguousCustomerMatch()
    for (const row of rows ?? []) {
      if (!portalCustomerCanLink(row)) continue
      if (!customerIds.has(row.id)) {
        customerIds.add(row.id)
        candidates.push(row)
      }
    }
  }

  if (payload.customer_number) {
    const { data, error } = await supabaseService
      .from('customers')
      .select('id,company_id,customer_number,email,personal_number,org_number,status,merged_into_customer_id')
      .eq('company_id', companyId)
      .eq('customer_number', payload.customer_number)
      .limit(11)
    if (error) throw error
    addRows(data as CustomerCandidate[], 10)
  }

  if (payload.email) {
    const { data, error } = await supabaseService
      .from('customers')
      .select('id,company_id,customer_number,email,personal_number,org_number,status,merged_into_customer_id')
      .eq('company_id', companyId)
      // Exact match on the generated lower(btrim(email)) column: ILIKE would treat "_"/"%"
      // as wildcards and cannot use the (company_id, normalized_email) index.
      .eq('normalized_email', payload.email)
      .limit(21)
    if (error) throw error
    addRows(data as CustomerCandidate[], 20)
  }

  if (payload.identifier) {
    let result = await supabaseService
      .from('customers')
      .select('id,company_id,customer_number,email,personal_number,org_number,status,merged_into_customer_id')
      .eq('company_id', companyId)
      .or(`personal_number.eq.${payload.identifier},org_number.eq.${payload.identifier},normalized_personal_number.eq.${payload.identifier},normalized_org_number.eq.${payload.identifier}`)
      .limit(21)

    if (result.error && missingSchema(result.error)) {
      result = await supabaseService
        .from('customers')
        .select('id,company_id,customer_number,email,personal_number,org_number,status,merged_into_customer_id')
        .eq('company_id', companyId)
        .or(`personal_number.eq.${payload.identifier},org_number.eq.${payload.identifier}`)
        .limit(21)
    }
    if (result.error) throw result.error
    addRows(result.data as CustomerCandidate[], 20)
  }

  if (payload.facility_id) {
    const siteCustomerIds = await facilityCustomerIds(companyId, payload.facility_id)
    if (siteCustomerIds.size > 0) {
      const { data, error } = await supabaseService
        .from('customers')
        .select('id,company_id,customer_number,email,personal_number,org_number,status,merged_into_customer_id')
        .eq('company_id', companyId)
        .in('id', Array.from(siteCustomerIds))
      if (error) throw error
      addRows(data as CustomerCandidate[])
    }
  }

  return candidates
}

async function upsertIdentity(input: {
  companyId: string
  customerId: string | null
  externalCustomerId: string
  externalAccountId: string | null
  authUserId: string
  email: string | null
  status: PortalIdentityApiStatus
  dbStatus: PortalIdentityDbStatus
  matchStrength: PortalIdentityMatchStrength
  matchMethod: string
  metadata: Record<string, unknown>
}) {
  const existing = await tenantSelect(input.companyId, 'customer_portal_identities', 'id,status,customer_id,auth_user_id,customer_portal_user_id')
    .eq('provider', 'gridex_website')
    .eq('external_customer_id', input.externalCustomerId)
    .maybeSingle()
  if (existing.error) throw existing.error
  assertPortalIdentityTransitionAllowed(existing.data as Record<string, unknown> | null, input)

  const now = new Date().toISOString()
  const payload = {
    company_id: input.companyId,
    customer_id: input.customerId,
    provider: 'gridex_website',
    external_customer_id: input.externalCustomerId,
    external_account_id: input.externalAccountId,
    auth_user_id: input.authUserId,
    customer_portal_user_id: input.authUserId,
    email: input.email,
    status: input.dbStatus,
    match_strength: input.matchStrength,
    match_method: input.matchMethod,
    linked_at: input.status === 'linked' ? now : null,
    metadata: input.metadata,
    updated_at: now,
  }

  const { data, error } = await supabaseService
    .from('customer_portal_identities')
    .upsert(payload, { onConflict: 'company_id,provider,external_customer_id' })
    .select('id,status,customer_id,match_strength,match_method')
    .single()

  if (error) {
    if ((error as { message?: string }).message === 'customer_merged_write_conflict') {
      throw new ApiInputError('Kundkopplingen har ändrats. Försök igen med aktuella kunduppgifter.', 'portal_identity_customer_conflict', 409)
    }
    throw error
  }
  return data
}

 async function profiledPOST(request: NextRequest) {
  const startedAt = Date.now()
  let idempotencyRecordId: string | null = null
  const auth = await requireIntegrationApiAccess(request, ['customer_sync.write'])

  if (!auth.ok) {
    await logIntegrationApiRequest({ client: auth.client ?? null, request, statusCode: auth.status, startedAt, errorCode: auth.errorCode })
    return customerPortalJson({ error: auth.error }, { status: auth.status })
  }

  try {
    const idempotencyKey = requireIdempotencyKey(request)
    const parsed = SyncPayloadSchema.safeParse(await readJsonObject(request))
    if (!parsed.success) {
      return customerPortalJson({
        error: 'Ogiltig strikt portal sync-request.',
        code: 'portal_sync_validation_error',
        details: parsed.error.issues,
      }, { status: 422 })
    }
    const body = parsed.data
    const portalUserIdHeader = request.headers
      .get('x-gridex-customer-portal-user-id')
      ?.trim()
    const authUserIdHeader = request.headers
      .get('x-gridex-auth-user-id')
      ?.trim()
    if (
      !portalUserIdHeader ||
      !authUserIdHeader ||
      portalUserIdHeader !== authUserIdHeader ||
      portalUserIdHeader !== body.customer_portal_user_id ||
      authUserIdHeader !== body.auth_user_id
    ) {
      return customerPortalJson({
        error: 'Portalidentiteten i headers och payload måste vara komplett och identisk.',
        code: 'portal_identity_mismatch',
      }, { status: 422 })
    }
    const externalCustomerId = body.external_customer_id
    const externalAccountId = String(body.external_account_id ?? '').trim() || null
    const email = normalizeEmail(body.email)
    const customerNumber = String(body.customer_number ?? '').trim()
    const identifier = normalizeDigits(body.personal_number ?? body.organization_number)
    const facilityId = String(body.facility_id ?? '').trim()
    const claim = await claimPortalWriteIdempotency({
      companyId: auth.context.companyId,
      clientId: auth.client.id,
      customerId: null,
      operation: '/api/v1/customer-portal/sync',
      idempotencyKey,
      payload: body,
    })
    idempotencyRecordId = claim.recordId
    if (claim.replay) {
      return customerPortalJson(claim.responseBody, {
        status: claim.statusCode ?? 200,
        headers: { 'Idempotency-Replayed': 'true' },
      })
    }

    const identityFactors = [email, customerNumber, identifier, facilityId].filter(Boolean).length
    if (identityFactors < 2) {
      const identity = await upsertIdentity({
        companyId: auth.context.companyId,
        customerId: null,
        externalCustomerId,
        externalAccountId,
        authUserId: body.auth_user_id,
        email: email || null,
        status: 'rejected',
        dbStatus: 'rejected',
        matchStrength: 'manual',
        matchMethod: 'insufficient_identity_factors',
        metadata: {
          reason: 'E-post eller en ensam uppgift räcker inte för åtkomst.',
          received_factors: { email: Boolean(email), customer_number: Boolean(customerNumber), identifier: Boolean(identifier), facility_id: Boolean(facilityId) },
          source_payload: body.metadata ?? {},
        },
      })
      await logIntegrationApiRequest({ client: auth.client, request, statusCode: 200, startedAt, metadata: { outcome: 'rejected', identity_id: identity.id } })
      const responseBody = { data: { outcome: 'rejected', status: 'rejected', access_granted: false, reason: 'insufficient_identity_factors' } }
      await completePortalWriteIdempotency({ recordId: claim.recordId, companyId: auth.context.companyId, statusCode: 200, responseBody })
      return customerPortalJson(responseBody, { headers: { 'Idempotency-Replayed': 'false' } })
    }

    // A legitimate merge can change the canonical customer number. Re-report
    // this exact already verified subject without re-linking or downgrading it.
    const existing = await tenantSelect(auth.context.companyId, 'customer_portal_identities', 'id,customer_id,status,auth_user_id,customer_portal_user_id')
      .eq('provider', 'gridex_website').eq('external_customer_id', externalCustomerId).maybeSingle()
    if (existing.error) throw existing.error
    const linked = existing.data as Record<string, unknown> | null
    if (linked?.status === 'active' && linked.customer_id && linked.auth_user_id === body.auth_user_id && linked.customer_portal_user_id === body.customer_portal_user_id) {
      const customer = await canonicalExistingCustomer(auth.context.companyId, String(linked.customer_id))
      if (!customer) throw new ApiInputError('Kundkopplingen kan inte användas. Kontakta kundtjänst.', 'portal_identity_customer_conflict', 409)
      const account = await tenantSelect(auth.context.companyId, 'customer_portal_accounts', 'customer_id,role,status,is_active')
        .eq('portal_user_id', body.customer_portal_user_id).maybeSingle()
      if (account.error) throw account.error
      const row = account.data as Record<string, unknown> | null
      if (row) {
        const accountStatus = typeof row.status === 'string' ? row.status.trim().toLowerCase() || null : null
        if (row.is_active === false || (accountStatus && !['active', 'confirmed', 'enabled'].includes(accountStatus))) {
          throw new ApiInputError('Kundkopplingen är spärrad.', 'portal_identity_blocked', 409)
        }
        const accountCustomer = row.customer_id ? await canonicalExistingCustomer(auth.context.companyId, String(row.customer_id)) : null
        if (!accountCustomer || accountCustomer.id !== customer.id) throw new ApiInputError('Motstridig kundkoppling.', 'portal_identity_customer_conflict', 409)
      }
      const responseBody = { data: {
        status: 'linked', customer_reference: publicReference('customer', auth.context.companyId, String(customer.id)),
        customer_number: customer.customer_number ?? null, external_customer_id: externalCustomerId,
        customer_portal_user_id: body.customer_portal_user_id, auth_user_id: body.auth_user_id,
        portal_role: row?.role ?? 'owner', created: false, access_granted: true,
      } }
      await logIntegrationApiRequest({ client: auth.client, request, statusCode: 200, startedAt, metadata: { outcome: 'linked', identity_id: linked.id, customer_id: customer.id, existing_verified_binding: true } })
      await completePortalWriteIdempotency({ recordId: claim.recordId, companyId: auth.context.companyId, statusCode: 200, responseBody })
      return customerPortalJson(responseBody, { headers: { 'Idempotency-Replayed': 'false' } })
    }

    const candidates = await loadCandidates(auth.context.companyId, {
      email,
      customer_number: customerNumber,
      facility_id: facilityId,
      identifier,
    })

    const facilityMatches = facilityId ? await facilityCustomerIds(auth.context.companyId, facilityId) : new Set<string>()

    let best: { customer: CustomerCandidate; flags: Record<string, boolean>; isStrong: boolean } | null = null
    let strongMatches = 0
    for (const customer of candidates) {
      const flags = {
        emailMatched: Boolean(email && normalizeEmail(customer.email) === email),
        customerNumberMatched: Boolean(customerNumber && customer.customer_number === customerNumber),
        identifierMatched: Boolean(identifier && (normalizeDigits(customer.personal_number) === identifier || normalizeDigits(customer.org_number) === identifier)),
        facilityMatched: Boolean(facilityId && facilityMatches.has(customer.id)),
      }
      const isStrong = strongMatch(flags)
      if (isStrong) {
        strongMatches += 1
        if (strongMatches > 1) ambiguousCustomerMatch()
        best = { customer, flags, isStrong }
      }
      if (!best && Object.values(flags).filter(Boolean).length > 0) {
        best = { customer, flags, isStrong: false }
      }
    }

    if (best?.isStrong) {
      const identity = await upsertIdentity({
        companyId: auth.context.companyId,
        customerId: best.customer.id,
        externalCustomerId,
        externalAccountId,
        authUserId: body.auth_user_id,
        email: email || best.customer.email,
        status: 'linked',
        dbStatus: 'active',
        matchStrength: 'strong',
        matchMethod: Object.entries(best.flags).filter(([, ok]) => ok).map(([key]) => key).join('+'),
        metadata: {
          matched_customer_id: best.customer.id,
          flags: best.flags,
          source_payload: body.metadata ?? {},
        },
      })
      await logIntegrationApiRequest({ client: auth.client, request, statusCode: 200, startedAt, metadata: { outcome: 'linked', identity_id: identity.id, customer_id: best.customer.id } })
      const responseBody = { data: {
        status: 'linked',
        customer_reference: publicReference('customer', auth.context.companyId, best.customer.id),
        customer_number: best.customer.customer_number,
        external_customer_id: externalCustomerId,
        customer_portal_user_id: body.customer_portal_user_id,
        auth_user_id: body.auth_user_id,
        portal_role: 'owner',
        created: false,
        access_granted: true,
      } }
      await completePortalWriteIdempotency({ recordId: claim.recordId, companyId: auth.context.companyId, statusCode: 200, responseBody })
      return customerPortalJson(responseBody, { headers: { 'Idempotency-Replayed': 'false' } })
    }

    const identity = await upsertIdentity({
      companyId: auth.context.companyId,
      customerId: best?.customer.id ?? null,
      externalCustomerId,
      externalAccountId,
      authUserId: body.auth_user_id,
      email: email || best?.customer.email || null,
      status: 'pending_review',
      dbStatus: 'pending_review',
      matchStrength: best ? 'weak' : 'manual',
      matchMethod: best ? 'partial_match' : 'no_match',
      metadata: {
        candidate_customer_id: best?.customer.id ?? null,
        flags: best?.flags ?? {},
        source_payload: body.metadata ?? {},
      },
    })

    const outcome = best ? 'pending_review' : 'lead_created'
    await logIntegrationApiRequest({ client: auth.client, request, statusCode: 200, startedAt, metadata: { outcome, identity_id: identity.id } })
    const responseBody = { data: { outcome, status: 'pending_review', access_granted: false } }
    await completePortalWriteIdempotency({ recordId: claim.recordId, companyId: auth.context.companyId, statusCode: 200, responseBody })
    return customerPortalJson(responseBody, { headers: { 'Idempotency-Replayed': 'false' } })
  } catch (error) {
    const controlled = error instanceof ApiInputError
    const status = controlled ? error.status : 500
    const errorCode = controlled ? error.code : 'portal_sync_failed'
    const clientMessage = controlled ? error.message : 'Kundlänkning kunde inte behandlas.'
    const errorMetadata = serializePortalSyncError(error)
    if (idempotencyRecordId) {
      await failPortalWriteIdempotency({
        recordId: idempotencyRecordId,
        companyId: auth.context.companyId,
        errorCode,
      }).catch(() => undefined)
    }
    await logIntegrationApiRequest({
      client: auth.client,
      request,
      statusCode: status,
      startedAt,
      errorCode,
      metadata: { portal_sync_error: errorMetadata },
    })
    return customerPortalJson({
      error: clientMessage,
      code: errorCode,
      ...(controlled && error.field ? { field: error.field } : {}),
    }, { status })
  }
}

export const POST = withApiContractRepresentation(['customer', 'website'], profiledPOST)
