import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { isValidSwedishFacilityId, normalizeGsrn } from '@/lib/identity/swedish'
import { FACILITY_WAITING_CODE, FACILITY_WAITING_MESSAGE, applyWaitingFacilityClaim } from '@/lib/customers/facilityHolder'
import { getMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { transferMeteringPointToNewCustomer } from '@/lib/metering/meteringPointTransfer'
import { resolveSupplyStartType } from '@/lib/operations/supplyStartType'
import type { MeteringPointRow } from '@/lib/masterdata/types'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
type ScopedUpdate = ReturnType<ReturnType<typeof supabaseService.from>['update']>
type ScopedInsert = ReturnType<ReturnType<typeof supabaseService.from>['insert']>

type JsonRecord = Record<string, unknown>

export type SitePreparationBlocker = { code: string; message: string }

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

/** Any registered identity counts, also one still awaiting normalization: it is never overwritten here. */
function hasPointIdentity(row: JsonRecord): boolean {
  return Boolean(getMeteringPointIdentity(row as unknown as MeteringPointRow) || clean(row.metering_point_id) || clean(row.ediel_metering_point_id))
}

export type FacilityMeteringPointResult = {
  status: 'exists' | 'created' | 'moved' | 'not_applicable' | 'blocked'
  meteringPointId: string | null
  blocker: SitePreparationBlocker | null
}

const TRANSFER_MESSAGES: Record<string, string> = {
  previous_supply_period_not_ended: 'Anläggnings-ID:t är redan en mätpunkt hos en annan kund i bolaget vars leverans inte har slutat. Avsluta den leveransen eller kontrollera anläggnings-ID:t.',
  previous_registration_not_closed: 'Anläggnings-ID:t är redan en mätpunkt hos en annan kund i bolaget vars registrering inte är avslutad. Avsluta den registreringen eller kontrollera anläggnings-ID:t.',
  metering_point_transfer_before_previous_end: 'Mätpunkten kan inte flyttas till en dag före den tidigare kundens leveransslut.',
}

/**
 * N4 (owner decision): an anläggnings-ID without a mätpunkts-ID is the metering
 * point. Creates the point for the exact site, once. A point that belongs to
 * another customer is only moved by the existing transfer rule, never copied.
 * Nothing is marked as verified by the grid owner.
 */
export async function ensureFacilityMeteringPoint(input: {
  companyId: string
  customerId: string
  site: JsonRecord
  actorUserId?: string | null
}): Promise<FacilityMeteringPointResult> {
  const siteId = clean(input.site.id)
  const facilityId = clean(input.site.facility_id)
  const none: FacilityMeteringPointResult = { status: 'not_applicable', meteringPointId: null, blocker: null }
  if (!siteId || !facilityId) return none

  const existing = await (tenantDb(input.companyId).from('metering_points').select('*') as ScopedSelect)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
    .limit(20)
  if (existing.error) throw existing.error
  const rows = (existing.data ?? []) as JsonRecord[]
  const withIdentity = rows.find(hasPointIdentity)
  if (withIdentity) return { status: 'exists', meteringPointId: clean(withIdentity.id), blocker: null }

  const pointId = isValidSwedishFacilityId(facilityId) ? normalizeGsrn(facilityId) : null
  if (!pointId) {
    return { ...none, status: 'blocked', blocker: {
      code: 'facility_id_invalid',
      message: 'Anläggnings-ID:t är inte ett giltigt svenskt id (18 siffror som börjar med 735999). Rätta det på anläggningen så skapas mätpunkten.',
    } }
  }

  const now = new Date().toISOString()
  const identity = { meter_point_id: pointId, metering_point_id: pointId, site_facility_id: facilityId, updated_at: now }
  if (rows.length > 0) {
    // A point without any identity already stands on the site: complete it.
    if (rows.length > 1) {
      return { ...none, status: 'blocked', blocker: { code: 'metering_point_ambiguous', message: 'Anläggningen har flera mätpunkter utan mätpunkts-ID. Fyll i rätt mätpunkts-ID.' } }
    }
    const completed = await (tenantDb(input.companyId).from('metering_points').update(identity) as ScopedUpdate)
      .eq('id', String(rows[0].id)).select('id').maybeSingle()
    if (completed.error && completed.error.code !== '23505') throw completed.error
    if (completed.data?.id) return { status: 'created', meteringPointId: String(completed.data.id), blocker: null }
  } else {
    const inserted = await (tenantDb(input.companyId).from('metering_points').insert({
      customer_id: input.customerId,
      site_id: siteId,
      customer_site_id: siteId,
      ...identity,
      status: 'draft',
      measurement_type: input.site.site_type === 'production' ? 'production' : 'consumption',
      reading_frequency: 'hourly',
      grid_owner_id: clean(input.site.grid_owner_id),
      price_area_code: clean(input.site.price_area_code),
      grid_area_code: clean(input.site.grid_area_code),
      is_settlement_relevant: true,
      metadata: { source: 'facility_id' },
      created_by: clean(input.actorUserId),
      updated_by: clean(input.actorUserId),
    }) as ScopedInsert).select('id').single()
    if (!inserted.error) return { status: 'created', meteringPointId: String(inserted.data.id), blocker: null }
    if (inserted.error.code !== '23505') throw inserted.error
  }

  const moves = resolveSupplyStartType(input.site).type !== 'switch'
  const transfer = await transferMeteringPointToNewCustomer({
    companyId: input.companyId,
    externalMeteringPointId: pointId,
    newCustomerId: input.customerId,
    newCustomerSiteId: siteId,
    effectiveDate: moves ? clean(input.site.move_in_date) : null,
  })
  if (transfer.transferred) return { status: 'moved', meteringPointId: transfer.meteringPointId, blocker: null }
  return { ...none, status: 'blocked', blocker: {
    code: 'metering_point_in_use',
    message: TRANSFER_MESSAGES[transfer.reason]
      ?? 'Anläggnings-ID:t används redan av en annan mätpunkt i bolaget. Kontrollera anläggnings-ID:t eller öppna den tidigare kunden.',
  } }
}

/** True when prepareSiteForSwitch has something to fill in. */
export function siteNeedsPreparation(site: unknown, meteringPoints: readonly unknown[]): boolean {
  const row = record(site)
  if (clean(row.claimed_facility_id)) return true
  const point = record(meteringPoints.find((item) => hasPointIdentity(record(item))))
  if (clean(row.facility_id) && !clean(point.id)) return true
  // The grid owner can only be asked about an address with a stored version.
  if (!clean(row.facility_id) && !clean(point.id) && !clean(row.address_hash) && hasCompleteAddress(row) && row.protected_identity !== true) return true
  return (['grid_owner_id', 'grid_area_code', 'price_area_code'] as const).some((key) => !clean(row[key]) && !clean(point[key]))
}

function hasCompleteAddress(site: JsonRecord): boolean {
  return Boolean(clean(site.street) && /^\d{5}$/.test((clean(site.postal_code) ?? '').replace(/\D/g, '')) && clean(site.city))
}

/**
 * A registration stores the address without its version (hash). The request to
 * the grid owner is bound to that version, so without it staff were told to
 * save an already complete address again. Only the stored address is used; an
 * address somebody verified already has its version.
 */
async function ensureAddressVersion(input: { companyId: string; customerId: string; siteId: string; actorUserId?: string | null }, site: JsonRecord): Promise<boolean> {
  // A protected address is never copied on its own; staff save it by hand.
  if (clean(site.address_hash) || !hasCompleteAddress(site) || site.protected_identity === true) return false
  const claimed = record(site.metadata)
  const { applyCustomerSiteAddressCandidate } = await import('@/lib/customer-sites/addressIntake')
  const result = await applyCustomerSiteAddressCandidate({
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.siteId,
    address: {
      street: clean(site.street),
      postalCode: clean(site.postal_code),
      city: clean(site.city),
      country: clean(site.country) ?? 'SE',
      careOf: clean(site.care_of),
      apartmentNumber: clean(site.apartment_number),
      // The commit writes these keys: keep what the customer or staff stated.
      claimedGridOwnerId: clean(claimed.claimed_grid_owner_id),
      claimedGridAreaCode: clean(claimed.claimed_grid_area_code),
      claimedPriceAreaCode: clean(claimed.claimed_price_area_code),
      metadata: record(claimed.address_candidate_metadata),
      // Unknown origin ranks lowest, exactly as a site without a source is read today.
      source: 'import',
      sourceReference: input.siteId,
      actorUserId: clean(input.actorUserId),
    },
  })
  return result.status === 'updated'
}

/**
 * Fills in what the system can find itself before a switch is judged, for every
 * entry and for the worker: grid owner, grid area and price area from the
 * address (N3) and the metering point from the anläggnings-ID (N4). What cannot
 * be found stays missing and is named by the readiness check that follows.
 */
export async function prepareSiteForSwitch(input: {
  companyId: string
  customerId: string
  siteId: string
  actorUserId?: string | null
  operationId?: string | null
  customerOperationJobId?: string | null
}): Promise<{ blockers: SitePreparationBlocker[] }> {
  const read = async () => {
    const { data, error } = await (tenantDb(input.companyId).from('customer_sites').select('*') as ScopedSelect)
      .eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
    if (error) throw error
    return data ? record(data) : null
  }
  let site = await read()
  if (!site) return { blockers: [] }

  // The facility waits for another customer's supply to end. It is taken over as soon
  // as it is free; until then nothing is asked for and no switch is judged.
  if (clean(site.claimed_facility_id)) {
    await applyWaitingFacilityClaim(input)
    site = await read() ?? site
    if (clean(site.claimed_facility_id)) return { blockers: [{ code: FACILITY_WAITING_CODE, message: FACILITY_WAITING_MESSAGE }] }
  }

  try {
    if (await ensureAddressVersion(input, site)) site = await read() ?? site
  } catch (error) {
    console.error('[customer-operations] address version before switch failed', {
      companyId: input.companyId, siteId: input.siteId, error: error instanceof Error ? error.message : String(error),
    })
  }

  try {
    // What staff chose at registration is recorded before a lookup can replace it.
    const { recordRegisteredGridOwnerChoice } = await import('@/lib/customer-operations/siteGridOwnerChoice')
    if (await recordRegisteredGridOwnerChoice(input)) site = await read() ?? site
  } catch (error) {
    console.error('[customer-operations] recording the chosen grid owner failed', {
      companyId: input.companyId, siteId: input.siteId, error: error instanceof Error ? error.message : String(error),
    })
  }

  const incomplete = !clean(site.grid_owner_id) || !clean(site.grid_area_code) || !clean(site.price_area_code)
  if (incomplete && hasCompleteAddress(site) && site.protected_identity !== true) {
    try {
      const { resolveCustomerSiteGridOwner } = await import('@/lib/customer-operations/automation.part-1')
      await resolveCustomerSiteGridOwner(input)
      site = await read() ?? site
      if (!clean(site.grid_owner_id)) {
        const { resolveSiteGridOwnerByAddress } = await import('@/lib/energy/siteGridOwnerByAddress')
        await resolveSiteGridOwnerByAddress(input)
        site = await read() ?? site
      }
    } catch (error) {
      // The lookup is a help, never a gate: the readiness check names what is missing.
      console.error('[customer-operations] address lookup before switch failed', {
        companyId: input.companyId, siteId: input.siteId, error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const point = await ensureFacilityMeteringPoint({ companyId: input.companyId, customerId: input.customerId, site, actorUserId: input.actorUserId })
  return { blockers: point.blocker ? [point.blocker] : [] }
}
