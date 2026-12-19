// lib/customer-operations/poaFacilityCoverage.ts
//
// Owner decision 2026-12-19 (multi-facility fullmakt): a fullmakt within the
// same company and customer covers ALL of that customer's facilities. It is not
// sent to review merely because it covers several facilities. Every outgoing
// use is still bound to ONE facility of that same customer and company, chosen
// from the case, and the evidence records which facility the use was for.
//
// How the facility link of a powers_of_attorney row is read (one rule for the
// manual mail selection, the final send check and the site process context;
// the database guard 20261219210000 applies the same rule):
//
//   * site_id and customer_site_id both set and different      -> contradictory
//   * the frozen acceptance record (evidence_payload.acceptance_parties,
//     20261219130000) names another facility than the row      -> contradictory
//   * site_id or customer_site_id set (they agree)             -> that site only
//   * no site link but a metering_point_id                      -> point-bound
//     without a facility: not customer-wide, never used
//   * no site link and no metering point                        -> customer-wide
//
// A customer-wide fullmakt covers a facility only when the fullmakt belongs to
// the same company and customer as the case. The caller must also prove that
// the facility belongs to that company and customer at the time of use (a
// tenant- and customer-scoped read of customer_sites); this module performs
// no I/O.

type JsonRecord = Record<string, unknown>

export type PoaFacilityLinkKind = 'site' | 'customer_wide' | 'metering_point_only' | 'contradictory'

export type PoaFacilityCoverageIssueCode =
  | 'poa_company_mismatch'
  | 'poa_customer_mismatch'
  | 'poa_facility_unbound'
  | 'poa_facility_fields_contradict'
  | 'poa_facility_mismatch'

export type PoaFacilityCoverage =
  | { ok: true; coverage: 'site' | 'customer_wide'; siteId: string }
  | { ok: false; code: PoaFacilityCoverageIssueCode; detail: JsonRecord }

function id(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

/** The facility frozen at acceptance, when the database trigger recorded one. */
function frozenFacility(poa: JsonRecord): { recorded: boolean; siteId: string | null } {
  const parties = record(record(poa.evidence_payload).acceptance_parties)
  if (parties.schema !== 'gridex_poa_acceptance_parties_v1') return { recorded: false, siteId: null }
  const facility = record(parties.facility)
  return { recorded: true, siteId: id(facility.site_id) }
}

export function poaFacilityLink(poa: JsonRecord): { kind: PoaFacilityLinkKind; siteId: string | null; detail: JsonRecord } {
  const site = id(poa.site_id)
  const customerSite = id(poa.customer_site_id)
  const meteringPoint = id(poa.metering_point_id)
  const frozen = frozenFacility(poa)
  const detail: JsonRecord = {
    poa_site_id: site,
    poa_customer_site_id: customerSite,
    poa_metering_point_id: meteringPoint,
    ...(frozen.recorded ? { poa_accepted_site_id: frozen.siteId } : {}),
  }
  if (site && customerSite && site !== customerSite) return { kind: 'contradictory', siteId: null, detail }
  const bound = site ?? customerSite
  if (frozen.recorded && frozen.siteId !== bound) return { kind: 'contradictory', siteId: null, detail }
  if (bound) return { kind: 'site', siteId: bound, detail }
  if (meteringPoint) return { kind: 'metering_point_only', siteId: null, detail }
  return { kind: 'customer_wide', siteId: null, detail }
}

/**
 * Does this fullmakt cover the facility of the case? Company and customer are
 * always compared; a missing value on the fullmakt never matches.
 */
export function poaCoversFacility(poa: JsonRecord, target: { companyId: string; customerId: string | null; siteId: string | null }): PoaFacilityCoverage {
  const siteId = id(target.siteId)
  const link = poaFacilityLink(poa)
  const detail: JsonRecord = { request_site_id: siteId, ...link.detail, coverage: link.kind }
  if (!id(target.companyId) || id(poa.company_id) !== id(target.companyId)) return { ok: false, code: 'poa_company_mismatch', detail }
  if (!id(target.customerId) || id(poa.customer_id) !== id(target.customerId)) return { ok: false, code: 'poa_customer_mismatch', detail }
  if (!siteId) return { ok: false, code: 'poa_facility_unbound', detail }
  if (link.kind === 'contradictory') return { ok: false, code: 'poa_facility_fields_contradict', detail }
  if (link.kind === 'metering_point_only') return { ok: false, code: 'poa_facility_unbound', detail }
  if (link.kind === 'site') {
    return link.siteId === siteId ? { ok: true, coverage: 'site', siteId } : { ok: false, code: 'poa_facility_mismatch', detail }
  }
  return { ok: true, coverage: 'customer_wide', siteId }
}

/**
 * Evidence recorded on every queued use: which fullmakt, how it covers the
 * facility, and the one facility (and metering point, when the case names one)
 * the use is for.
 */
export function poaFacilityUseEvidence(input: {
  poa: JsonRecord
  coverage: 'site' | 'customer_wide'
  customerSiteId: string
  meteringPointId?: string | null
}): JsonRecord {
  return {
    schema: 'gridex_poa_facility_use_v1',
    poa_id: id(input.poa.id),
    coverage: input.coverage,
    customer_site_id: id(input.customerSiteId),
    metering_point_id: typeof input.meteringPointId === 'string' && input.meteringPointId.trim() ? input.meteringPointId.trim() : null,
  }
}
