import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { poaValidityStatus, type PoaValidityState } from '@/lib/customers/poaValidityStatus'
import { poaPurposeLabels, storedPoaScopes } from '@/lib/customers/poaPurposes'
import { PoaRevocationError, revokePowerOfAttorney, type PoaRevocationResult } from '@/lib/customers/poaRevocation'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

// Samlad åtgärdsplan 2026-12-19, row 13v: the customer sees their fullmakter
// in the portal (Mina fullmakter) with the same status as staff
// (poaValidityStatus) and can revoke one through the shared revocation command
// (poaRevocation, actor customer). Every read is bound to the portal session's
// single company and its customers; revoking also requires an active owner
// account for the fullmakt's customer (the same rule as move-out and
// withdrawal), checked here before the command is called.

type Row = Record<string, unknown>
type PortalScope = Pick<CustomerPortalContext, 'companyId' | 'customerIds' | 'requestResponseCustomerIds'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LIST_LIMIT = 50
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

/** States a customer can still revoke; the command refuses every other ending. */
const REVOCABLE: ReadonlySet<PoaValidityState> = new Set(['valid', 'upcoming', 'not_yet_valid', 'awaiting_signature'])

export type PortalPowerOfAttorney = {
  id: string
  customerId: string
  reference: string | null
  siteLabel: string | null
  state: PoaValidityState
  stateLabel: string
  periodLabel: string
  revokedAt: string | null
  purposes: string[]
  canRevoke: boolean
}

function siteLabel(site: Row | undefined): string | null {
  if (!site) return null
  const address = [clean(site.street), clean(site.city)].filter(Boolean).join(', ')
  const facility = clean(site.facility_id)
  return [clean(site.site_name), address || null, facility ? `anläggnings-id ${facility}` : null].filter(Boolean).join(' · ') || null
}

/** The fullmakter of the portal customers in the session's company, newest first. */
export async function listPortalPowersOfAttorney(context: PortalScope, now: Date = new Date()): Promise<PortalPowerOfAttorney[]> {
  const companyId = clean(context.companyId)
  const customerIds = context.customerIds.filter((id) => UUID.test(id))
  if (!companyId || customerIds.length === 0) return []
  const owners = new Set(context.requestResponseCustomerIds ?? [])
  const { data, error } = await tenantSelect(companyId, 'powers_of_attorney',
    'id,company_id,customer_id,customer_site_id,site_id,status,signed_at,accepted_at,legal_text_version_id,valid_from,valid_to,valid_until,expires_at,revoked_at,signed_scope_snapshot,scope_summary,power_of_attorney_reference,created_at')
    .in('customer_id', customerIds).order('created_at', { ascending: false }).limit(LIST_LIMIT)
  if (error) throw error
  const rows = ((data ?? []) as Row[]).filter((row) => row.company_id === companyId && customerIds.includes(String(row.customer_id)))
  const siteIds = Array.from(new Set(rows.map((row) => clean(row.customer_site_id) ?? clean(row.site_id)).filter((id): id is string => Boolean(id))))
  const sites = new Map<string, Row>()
  if (siteIds.length) {
    const read = await tenantSelect(companyId, 'customer_sites', 'id,customer_id,site_name,street,city,facility_id')
      .in('customer_id', customerIds).in('id', siteIds)
    if (read.error) throw read.error
    for (const site of (read.data ?? []) as Row[]) sites.set(String(site.id), site)
  }
  return rows.map((row) => {
    const status = poaValidityStatus(row, now)
    const customerId = String(row.customer_id)
    const site = sites.get(clean(row.customer_site_id) ?? clean(row.site_id) ?? '')
    return {
      id: String(row.id),
      customerId,
      reference: clean(row.power_of_attorney_reference),
      siteLabel: site && site.customer_id === customerId ? siteLabel(site) : null,
      state: status.state,
      stateLabel: status.label,
      periodLabel: status.periodLabel,
      revokedAt: clean(row.revoked_at),
      purposes: poaPurposeLabels(storedPoaScopes(row)),
      canRevoke: owners.has(customerId) && REVOCABLE.has(status.state),
    }
  })
}

/**
 * Revokes one fullmakt for the signed-in portal owner. The fullmakt must belong
 * to a customer the session owns in its company; otherwise poa_not_found, so
 * another customer's or company's fullmakt is never revealed or touched.
 */
export async function revokePortalPowerOfAttorney(input: {
  context: PortalScope
  portalUserId: string
  powerOfAttorneyId: string
  reason?: string | null
}, revoke: typeof revokePowerOfAttorney = revokePowerOfAttorney): Promise<PoaRevocationResult> {
  const companyId = clean(input.context.companyId)
  const owners = (input.context.requestResponseCustomerIds ?? [])
    .filter((id) => UUID.test(id) && input.context.customerIds.includes(id))
  if (!companyId || !owners.length || !UUID.test(input.powerOfAttorneyId) || !UUID.test(input.portalUserId)) {
    throw new PoaRevocationError('poa_not_found')
  }
  const { data, error } = await tenantSelect(companyId, 'powers_of_attorney', 'id,company_id,customer_id')
    .eq('id', input.powerOfAttorneyId).in('customer_id', owners).maybeSingle()
  if (error) throw new PoaRevocationError('poa_revocation_failed')
  const row = (data ?? null) as Row | null
  if (!row || row.company_id !== companyId || !owners.includes(String(row.customer_id))) throw new PoaRevocationError('poa_not_found')
  return revoke({
    companyId,
    customerId: String(row.customer_id),
    powerOfAttorneyId: input.powerOfAttorneyId,
    actor: { kind: 'customer', portalUserId: input.portalUserId, reason: input.reason ?? null },
    requestId: `portal-poa-revocation:${input.powerOfAttorneyId}`,
  })
}
