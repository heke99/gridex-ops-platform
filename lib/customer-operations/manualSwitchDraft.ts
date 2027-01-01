import { createHash } from 'node:crypto'
import { getMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { getGridOwnerFacilityVerification } from '@/lib/grid-owners/verification'
import { normalSupplierSwitch } from '@/lib/grid-owners/verifiedSupplierSwitch'
import { isValidSwedishFacilityId } from '@/lib/identity/swedish'
import { findCustomerSiteById, listMeteringPointsForSite, listPowersOfAttorneyByCustomerId } from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'
import { loadSupplierSwitchPolicy } from '@/lib/operations/supplierSwitchScheduler'
import { InvalidSwitchStart, planSwitchStart, signedSwitchStart } from '@/lib/operations/switchStartIntent'
import { supabaseService as db } from '@/lib/supabase/service'
import { hasCanonicalGeographicGridOwner } from './requestMissingFacilityInformation'
import { assessSwitchWithdrawal } from './switchWithdrawal'

const manualOwners = new Set(['44300', '44600', '52300', '64920', '16405'])
export function manualSwitchOwner(id: string | null | undefined) {
  return typeof id === 'string' && manualOwners.has(id.trim())
}

export type SwitchMailScope = {
  companyId: string; customerId: string; siteId: string; pointId: string; contractId: string; gridOwnerId: string
}
export type SwitchMailDraft = SwitchMailScope & {
  addressHash: string; facilityId: string; start: string; poaId: string; binding: string
}

// Läs samma underlag vid köning och före överlämning. Ett nytt datum,
// en ersatt fullmakt eller ett annat avtal kräver ett nytt beslut.
export async function switchMailDraft(scope: SwitchMailScope): Promise<SwitchMailDraft | null> {
  const { companyId, customerId, siteId, pointId, contractId, gridOwnerId } = scope
  if (![companyId, customerId, siteId, pointId, contractId, gridOwnerId].every(Boolean)) return null
  const site = await findCustomerSiteById(db, siteId) as
    (Awaited<ReturnType<typeof findCustomerSiteById>> & {address_hash?: string; resolution_status?: string}) | null
  if (!site || site.company_id !== companyId || site.customer_id !== customerId || site.grid_owner_id !== gridOwnerId ||
      !site.address_hash || !site.facility_id || !isValidSwedishFacilityId(site.facility_id) ||
      !hasCanonicalGeographicGridOwner(site) || site.move_in_date || !normalSupplierSwitch(null, site)) return null
  const owner = await getGridOwnerFacilityVerification(gridOwnerId, companyId)
  if (!manualSwitchOwner(owner?.edielId)) return null
  const intent = await signedSwitchStart(db, scope).catch(error => {
    if (error instanceof InvalidSwitchStart) return null
    throw error
  })
  if (!intent || !normalSupplierSwitch(null, site, intent.contract) ||
      await findActiveSwitchLifecycleBlock(db, { ...scope, meteringPointId: pointId })) return null
  const [meteringPoints, powersOfAttorney, policy] = await Promise.all([
    listMeteringPointsForSite(db, siteId, companyId),
    listPowersOfAttorneyByCustomerId(db, customerId, { companyId }),
    loadSupplierSwitchPolicy(companyId, 'production'),
  ])
  const point = meteringPoints.find(row => row.id === pointId)
  if (!point || !getMeteringPointIdentity(point) || (point.grid_owner_id && point.grid_owner_id !== gridOwnerId) ||
      (point.site_facility_id && point.site_facility_id !== site.facility_id)) return null
  const ready = evaluateSiteSwitchReadiness({ site, meteringPoints, powersOfAttorney, contractId,
    meteringPointId: intent.contract.metering_point_id })
  const poaId = ready.latestPowerOfAttorneyId
  if (ready.candidateMeteringPointId !== pointId || !poaId ||
      ready.issues.some(issue => issue.code !== 'move_in_date_missing')) return null
  const { data: floor, error } = await db.rpc('gridex_manual_supplier_start_floor_v1', {
    p_company_id: companyId, p_customer_id: customerId, p_site_id: siteId,
  })
  if (error) throw error
  const plan = planSwitchStart({ requestType: 'switch', marketLeadDays: policy.marketLeadDays,
    noticePeriod: site.current_supplier_notice_period, contractEndDate: site.current_supplier_contract_end_date,
    earliestSupplierStartDate: floor }, intent)
  if (plan.review || assessSwitchWithdrawal(intent.contract, plan.date)?.blocked) return null
  const binding = createHash('sha256').update(JSON.stringify([companyId, customerId, siteId, pointId, contractId,
    gridOwnerId, owner?.edielId, site.address_hash, site.facility_id, plan.date, poaId, intent.contract.signature_snapshot_sha256])).digest('hex')
  return { ...scope, facilityId: site.facility_id, addressHash: site.address_hash, start: plan.date, poaId, binding }
}
