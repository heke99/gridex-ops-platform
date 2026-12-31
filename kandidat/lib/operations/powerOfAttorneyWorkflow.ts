import { supabaseService } from '@/lib/supabase/service'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'
import { powerOfAttorneyValidityHasEnded, stockholmDayOf, stockholmDayStart } from '@/lib/customers/poaReadiness'

function isMissingRelationError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(
    maybe &&
      (maybe.code === '42P01' ||
        maybe.code === '42703' ||
        maybe.code === 'PGRST205' ||
        /does not exist|schema cache|relation .* does not exist|could not find/i.test(maybe.message ?? ''))
  )
}

export type PowerOfAttorneyCoverage = {
  coversGridOwnerData: boolean
  coversCurrentSupplierContract: boolean
  coversMeteringData: boolean
}

export function powerOfAttorneyCoverageFromScopes(scopes: readonly string[]): PowerOfAttorneyCoverage {
  const normalized = new Set(scopes.map((scope) => scope.trim().toLowerCase()).filter(Boolean))
  const supplierSwitch = normalized.has('supplier_switch')
  const facilityLookup = normalized.has('facility_information_lookup')
  return {
    coversGridOwnerData:
      normalized.has('grid_owner_data') || facilityLookup || supplierSwitch,
    coversCurrentSupplierContract:
      normalized.has('current_supplier_contract') || supplierSwitch,
    coversMeteringData:
      normalized.has('metering_data') || facilityLookup,
  }
}

type ScopeDays = { validFrom: string; validTo: string | null }

// Use the exact calendar days represented by the stored mandate. A partial
// Stockholm day cannot be represented by authorization_scopes' date columns.
function recoveryDays(row: Record<string, unknown>): ScopeDays | null {
  function day(value: unknown, end: boolean): string | null {
    if (typeof value !== 'string') return null
    if (stockholmDayStart(value)) return value
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.0{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null
    const at = Date.parse(value)
    if (!Number.isFinite(at)) return null
    const date = stockholmDayOf(new Date(at - (end ? 1 : 0)).toISOString())
    return stockholmDayStart(date, end ? 1 : 0)?.getTime() === at ? date : null
  }
  const validFrom = day(row.valid_from, false)
  if (!validFrom) return null
  let validTo: string | null = null
  for (const bound of [row.valid_to, row.valid_until, row.expires_at]) {
    if (bound === null) continue
    const limit = day(bound, true)
    if (!limit || limit < validFrom) return null
    if (validTo === null || limit < validTo) validTo = limit
  }
  return { validFrom, validTo }
}

export async function getSignedPowerOfAttorneyCoverage(params: {
  companyId: string
  customerId: string
  powerOfAttorneyId: string
}): Promise<{ coverage: PowerOfAttorneyCoverage; signedScopes: string[]; scopeDays: ScopeDays | null } | null> {
  const { data, error } = await supabaseService
    .from('powers_of_attorney')
    .select('id,company_id,customer_id,status,revoked_at,valid_from,valid_to,valid_until,expires_at,scope_summary,signed_scope_snapshot')
    .eq('company_id', params.companyId)
    .eq('customer_id', params.customerId)
    .eq('id', params.powerOfAttorneyId)
    .maybeSingle()
  if (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
  if (!data || data.company_id !== params.companyId || data.customer_id !== params.customerId) return null
  if (!['signed', 'accepted', 'active'].includes(String(data.status ?? '').toLowerCase())) return null
  // Coverage is never derived from a revoked POA or one whose validity has
  // ended (same boundary as reads). A future valid_from is carried by the
  // scope's own valid_from and checked when the scope is used.
  if (data.revoked_at || powerOfAttorneyValidityHasEnded(data as Record<string, unknown>, new Date())) return null

  const immutable = Array.isArray(data.signed_scope_snapshot)
    ? data.signed_scope_snapshot.map(String).filter(Boolean)
    : []
  const summary = data.scope_summary as { scopes?: unknown } | null
  const legacy = Array.isArray(summary?.scopes) ? summary.scopes.map(String).filter(Boolean) : []
  const signedScopes = immutable.length > 0 ? immutable : legacy
  if (signedScopes.length === 0) return null
  return { coverage: powerOfAttorneyCoverageFromScopes(signedScopes), signedScopes, scopeDays: recoveryDays(data) }
}

export async function getLatestSignedPowerOfAttorneyForCustomer(params: {
  companyId: string
  customerId: string
  siteId?: string | null
}): Promise<PowerOfAttorneyRow | null> {
  const query = supabaseService
    .from('powers_of_attorney')
    .select('*')
    .eq('company_id', params.companyId)
    .eq('customer_id', params.customerId)
    .eq('status', 'signed')
    .order('signed_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(25)

  const { data, error } = await query
  if (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }

  const rows = (data ?? []) as PowerOfAttorneyRow[]
  if (!params.siteId) return rows[0] ?? null

  return rows.find((row) => row.site_id === params.siteId) ?? rows.find((row) => !row.site_id) ?? rows[0] ?? null
}

export async function ensureAuthorizationScopeFromPowerOfAttorney(params: {
  companyId: string
  actorUserId?: string | null
  customerId: string
  powerOfAttorneyId?: string | null
  authorizationDocumentId?: string | null
  coverage: PowerOfAttorneyCoverage
  signedScopes?: string[]
  validFrom?: string | null
  validTo?: string | null
  preserveExistingBounds?: boolean
  evidenceNote?: string | null
}): Promise<string | null> {
  try {
    // A document's scope row may be a draft: the website chain creates it as
    // draft while its fullmakt awaits verification. That row is the one the
    // verified fullmakt activates; no second row is inserted for the document.
    let existingQuery = supabaseService
      .from('authorization_scopes')
      .select('*')
      .eq('company_id', params.companyId)
      .eq('customer_id', params.customerId)
      .order('created_at', { ascending: false })
      .limit(10)

    // Recovery must distinguish a missing row from a blocked or revoked one.
    if (!params.preserveExistingBounds) {
      existingQuery = existingQuery
        .in('status', params.authorizationDocumentId ? ['active', 'draft'] : ['active'])
        .is('revoked_at', null)
    } else if (!params.authorizationDocumentId || !params.powerOfAttorneyId) return null

    if (params.authorizationDocumentId) {
      existingQuery = existingQuery.eq('authorization_document_id', params.authorizationDocumentId)
    } else {
      existingQuery = existingQuery.eq('scope_type', 'supplier_switch_data')
    }

    const { data: existingRows, error: existingError } = await existingQuery
    if (existingError) {
      if (isMissingRelationError(existingError)) return null
      throw existingError
    }

    if (params.preserveExistingBounds && (!Array.isArray(existingRows)
      || existingRows.some(row => !row || typeof row !== 'object'))) return null
    const candidates = (existingRows ?? []) as Array<{ id: string; status?: string | null }>
    if (params.preserveExistingBounds && candidates.length > 1) return null
    const existing = (candidates.find((row) => row.status === 'active') ?? candidates[0]) as {
      id: string
      company_id: string
      customer_id: string
      authorization_document_id: string
      scope_type: string
      status: string
      revoked_at: string | null
      covers_grid_owner_data?: boolean
      covers_current_supplier_contract?: boolean
      covers_metering_data?: boolean
      signed_scope_snapshot?: unknown
      metadata?: Record<string, unknown> | null
      valid_from?: string | null
      valid_to?: string | null
    } | undefined
    const links = {
      powerOfAttorneyId: params.powerOfAttorneyId,
      power_of_attorney_id: params.powerOfAttorneyId,
      authorizationDocumentId: params.authorizationDocumentId,
      authorization_document_id: params.authorizationDocumentId,
    }
    if (params.preserveExistingBounds && existing && (
      typeof existing.id !== 'string' || !existing.id.trim() ||
      existing.company_id !== params.companyId || existing.customer_id !== params.customerId ||
      existing.authorization_document_id !== params.authorizationDocumentId ||
      existing.scope_type !== 'supplier_switch_data' ||
      !existing.metadata || typeof existing.metadata !== 'object' || Array.isArray(existing.metadata) ||
      Object.entries(links).some(([key, id]) => existing.metadata?.[key] != null && existing.metadata[key] !== id) ||
      !['draft', 'active'].includes(existing.status) || existing.revoked_at !== null ||
      existing.valid_from === undefined || existing.valid_to === undefined
    )) return null
    const requestedSignedScopes = Array.from(
      new Set(
        (params.signedScopes ?? [])
          .map((scope) => scope.trim().toLowerCase())
          .filter(Boolean),
      ),
    ).sort()
    const existingSignedScopes = Array.isArray(existing?.signed_scope_snapshot)
      ? Array.from(
          new Set(
            existing.signed_scope_snapshot
              .map(String)
              .map((scope) => scope.trim().toLowerCase())
              .filter(Boolean),
          ),
        ).sort()
      : []
    if (existingSignedScopes.length === 0 && requestedSignedScopes.length === 0) {
      throw new Error('Signerad fullmakt saknar oföränderligt scope-snapshot. Behörighet kan inte skapas eller breddas automatiskt.')
    }
    if (
      existingSignedScopes.length > 0 &&
      requestedSignedScopes.length > 0 &&
      (existingSignedScopes.length !== requestedSignedScopes.length ||
        existingSignedScopes.some(
          (scope, index) => scope !== requestedSignedScopes[index],
        ))
    ) {
      throw new Error('Begärda scopes matchar inte den redan skapade behörighetens signerade scope-snapshot.')
    }
    const immutableScopes = existingSignedScopes.length > 0 ? existingSignedScopes : requestedSignedScopes
    const immutableCoverage = powerOfAttorneyCoverageFromScopes(immutableScopes)
    const requestedCoverage = powerOfAttorneyCoverageFromScopes(requestedSignedScopes)
    if (requestedSignedScopes.length > 0 && (
      requestedCoverage.coversGridOwnerData !== params.coverage.coversGridOwnerData ||
      requestedCoverage.coversCurrentSupplierContract !== params.coverage.coversCurrentSupplierContract ||
      requestedCoverage.coversMeteringData !== params.coverage.coversMeteringData
    )) {
      throw new Error('Begärd fullmaktscoverage matchar inte signerade scopes.')
    }
    const metadata = {
      ...(existing?.metadata ?? {}),
      powerOfAttorneyId: params.powerOfAttorneyId ?? (existing?.metadata?.powerOfAttorneyId as string | undefined) ?? null,
      authorizationDocumentId: params.authorizationDocumentId ?? null,
      updatedFrom: 'power_of_attorney_workflow',
      updatedAt: new Date().toISOString(),
    }

    if (existing?.id) {
      let validFrom = params.validFrom ?? existing.valid_from ?? null
      let validTo = params.validTo ?? existing.valid_to ?? null
      if (params.preserveExistingBounds) {
        if (existing.valid_from && (!validFrom || existing.valid_from > validFrom)) validFrom = existing.valid_from
        if (existing.valid_to && (!validTo || existing.valid_to < validTo)) validTo = existing.valid_to
        if (validFrom && validTo && validFrom > validTo) return null
      }
      let update = supabaseService
        .from('authorization_scopes')
        .update({
          status: 'active',
          covers_grid_owner_data: immutableCoverage.coversGridOwnerData,
          covers_current_supplier_contract: immutableCoverage.coversCurrentSupplierContract,
          covers_metering_data: immutableCoverage.coversMeteringData,
          signed_scope_snapshot: immutableScopes,
          valid_from: validFrom,
          valid_to: validTo,
          evidence_note: params.evidenceNote ?? 'Signerad fullmakt verifierad i kundkortet.',
          metadata,
          updated_by: params.actorUserId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)

      if (params.preserveExistingBounds && params.authorizationDocumentId) {
        // Keep a concurrent shortening or decision. The caller rechecks coverage.
        update = update.eq('company_id', params.companyId).eq('customer_id', params.customerId)
          .eq('authorization_document_id', params.authorizationDocumentId)
          .eq('status', existing.status).is('revoked_at', null)
        for (const field of ['valid_from', 'valid_to'] as const) {
          const prior = existing[field]
          update = prior == null ? update.is(field, null) : update.eq(field, prior)
        }
        // A corrected reference must not be overwritten between read and activation.
        update = update.eq('scope_type', existing.scope_type)
        for (const [key, id] of Object.entries(links)) {
          if (!id) return null
          const field = 'metadata->>' + key
          update = existing.metadata?.[key] == null ? update.is(field, null) : update.eq(field, id)
        }
        const { data: saved, error } = await update.select('id,status').maybeSingle()
        if (error) throw error
        return saved?.status === 'active' && saved.id === existing.id ? existing.id : null
      }
      const { error: updateError } = await update
      if (updateError) throw updateError
      return existing.id
    }

    const { data, error } = await supabaseService
      .from('authorization_scopes')
      .insert({
        company_id: params.companyId,
        customer_id: params.customerId,
        authorization_document_id: params.authorizationDocumentId ?? null,
        scope_type: 'supplier_switch_data',
        status: 'active',
        covers_grid_owner_data: immutableCoverage.coversGridOwnerData,
        covers_current_supplier_contract: immutableCoverage.coversCurrentSupplierContract,
        covers_metering_data: immutableCoverage.coversMeteringData,
        signed_scope_snapshot: immutableScopes,
        valid_from: params.validFrom ?? null,
        valid_to: params.validTo ?? null,
        evidence_note: params.evidenceNote ?? 'Signerad fullmakt verifierad i kundkortet.',
        metadata,
        created_by: params.actorUserId ?? null,
        updated_by: params.actorUserId ?? null,
      })
      .select('id,status')
      .single()

    if (error) throw error
    if (params.preserveExistingBounds && data?.status !== 'active') return null
    return typeof data?.id === 'string' && data.id.trim() ? data.id : null
  } catch (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
}

/**
 * Requeue the website application continuation held for this fullmakt's
 * verification. The continuation stopped as needs_review with reason
 * power_of_attorney_pending_verification; once the fullmakt is signed it runs
 * again and continues the workflow from manual_review. Company scoped.
 */
export async function requeueCustomerApplicationContinuationAfterVerifiedPowerOfAttorney(params: {
  companyId: string
  powerOfAttorneyId: string
}): Promise<string[]> {
  const now = new Date().toISOString()
  const { data, error } = await tenantUpdate(params.companyId, 'customer_operation_jobs', {
    status: 'queued',
    run_after: now,
    locked_at: null,
    locked_by: null,
    lock_token: null,
    completed_at: null,
    last_error: null,
    last_error_code: null,
    last_error_message: null,
    updated_at: now,
  })
    .eq('job_type', 'customer_application_continuation')
    .eq('status', 'needs_review')
    .eq('payload->>power_of_attorney_id', params.powerOfAttorneyId)
    .eq('result->>reason_code', 'power_of_attorney_pending_verification')
    .select('id')
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return ((data ?? []) as Array<{ id: unknown }>).map((row) => String(row.id))
}

export async function resolveCustomerBlockersAfterSignedPowerOfAttorney(params: {
  companyId: string
  actorUserId: string
  customerId: string
  siteId?: string | null
  powerOfAttorneyId?: string | null
  authorizationDocumentId?: string | null
}): Promise<{ resolved: number }> {
  try {
    let query = supabaseService
      .from('customer_blockers')
      .update({
        status: 'resolved',
        resolved_by: params.actorUserId,
        resolved_at: new Date().toISOString(),
        metadata: {
          resolvedBySignedPowerOfAttorney: true,
          powerOfAttorneyId: params.powerOfAttorneyId ?? null,
          authorizationDocumentId: params.authorizationDocumentId ?? null,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('company_id', params.companyId)
      .eq('customer_id', params.customerId)
      .in('status', ['open', 'pending_review'])
      .in('blocker_type', ['missing_power_of_attorney', 'pending_power_of_attorney', 'missing_authorization'])

    if (params.siteId) {
      query = query.or(`customer_site_id.eq.${params.siteId},customer_site_id.is.null`)
    }

    const { data, error } = await query.select('id')
    if (error) {
      if (isMissingRelationError(error)) return { resolved: 0 }
      throw error
    }

    return { resolved: (data ?? []).length }
  } catch (error) {
    if (isMissingRelationError(error)) return { resolved: 0 }
    throw error
  }
}

export async function createMissingPowerOfAttorneyBlocker(params: {
  companyId: string
  actorUserId: string
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  title?: string
  description?: string
  metadata?: Record<string, unknown>
}): Promise<string | null> {
  try {
    let existingQuery = supabaseService
      .from('customer_blockers')
      .select('id')
      .eq('company_id', params.companyId)
      .eq('customer_id', params.customerId)
      .eq('blocker_type', 'missing_power_of_attorney')
      .in('status', ['open', 'pending_review'])
      .limit(1)

    if (params.siteId) {
      existingQuery = existingQuery.or(`customer_site_id.eq.${params.siteId},customer_site_id.is.null`)
    }

    const { data: existing, error: existingError } = await existingQuery
    if (existingError) {
      if (isMissingRelationError(existingError)) return null
      throw existingError
    }

    const existingId = (existing ?? [])[0]?.id
    if (existingId) return String(existingId)

    const { data, error } = await supabaseService
      .from('customer_blockers')
      .insert({
        company_id: params.companyId,
        customer_id: params.customerId,
        customer_site_id: params.siteId ?? null,
        metering_point_id: params.meteringPointId ?? null,
        blocker_type: 'missing_power_of_attorney',
        severity: 'blocking',
        status: 'open',
        title: params.title ?? 'Saknar signerad fullmakt',
        description:
          params.description ??
          'Kunden är sparad, men uppgiftsbegäran och leverantörsbyte får inte skickas innan signerad fullmakt finns.',
        metadata: params.metadata ?? {},
        created_by: params.actorUserId,
      })
      .select('id')
      .single()

    if (error) throw error
    return String(data.id)
  } catch (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
}
