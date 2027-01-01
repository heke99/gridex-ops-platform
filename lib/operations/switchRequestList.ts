import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OutboundRequestRow } from '@/lib/cis/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { listPowersOfAttorneyByCustomerId, listPowersOfAttorneyByCustomerIds } from './db'
import { evaluateSwitchRequestReadiness, isNormalSwitchRequest, switchPreparation, type SwitchRequest } from './switchRequestReadiness'
import { switchAgreementColumns, type SwitchAgreement } from './switchStartIntent'

/** Fetch by exact source, not a global page of recent deliveries. */
export async function listSwitchOutboundRequests(db: SupabaseClient, companyId: string | null, requests: SwitchRequest[]) {
  if (!requests.length) return []
  let query = db.from('outbound_requests').select('*', { count: 'exact' })
    .eq('request_type', 'supplier_switch').eq('source_type', 'supplier_switch_request').in('source_id', requests.map(request => request.id))
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000)
  if (companyId) query = query.eq('company_id', companyId)
  const { data, error, count } = await query
  if (error) throw error
  if (!Array.isArray(data) || count !== data.length) throw new InvalidReadModelResponseError()
  for (const outbound of data) {
    if (!requests.some(request => request.id === outbound.source_id && request.company_id === outbound.company_id)
      || outbound.source_type !== 'supplier_switch_request' || outbound.request_type !== 'supplier_switch') {
      throw new InvalidReadModelResponseError()
    }
  }
  return data as OutboundRequestRow[]
}

async function listAgreements(db: SupabaseClient, companyId: string | null, requests: SwitchRequest[]) {
  const ids = [...new Set(requests.filter(isNormalSwitchRequest)
    .map(request => request.contract_id ?? request.customer_contract_id).filter((id): id is string => Boolean(id)))]
  const agreements = new Map<string, SwitchAgreement>()
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100)
    let query = db.from('customer_contracts').select(switchAgreementColumns, { count: 'exact' })
      .in('id', batch).eq('status', 'signed').limit(batch.length)
    if (companyId) query = query.eq('company_id', companyId)
    const { data, error, count } = await query
    if (error) throw error
    if (!Array.isArray(data) || count !== data.length) throw new InvalidReadModelResponseError()
    for (const row of data) {
      if (!batch.includes(row.id) || agreements.has(row.id) || (companyId && row.company_id !== companyId)) throw new InvalidReadModelResponseError()
      agreements.set(row.id, row as SwitchAgreement)
    }
  }
  return agreements
}

async function listPowers(db: SupabaseClient, companyId: string | null, sites: CustomerSiteRow[]) {
  const ids = [...new Set(sites.map(site => site.customer_id).filter(Boolean))]
  const powers = new Map<string, Awaited<ReturnType<typeof listPowersOfAttorneyByCustomerId>>>()
  // Keep the detail view's per-customer selection. If a batch fills up, one
  // customer's history must never hide another customer's latest mandate.
  for (let offset = 0; offset < ids.length; offset += 10) {
    const batch = ids.slice(offset, offset + 10)
    const rows = await listPowersOfAttorneyByCustomerIds(db, batch, { companyId, limit: 1000 })
    for (const id of batch) {
      const own = rows.filter(row => row.customer_id === id)
      powers.set(id, rows.length === 1000 && own.length < 100
        ? await listPowersOfAttorneyByCustomerId(db, id, { companyId }) : own.slice(0, 100))
    }
  }
  return powers
}

/** Both switch lists use the detail view's decision for each request. Multiple
 * requests for one site can refer to different agreements and start dates. */
export async function evaluateSwitchList<T extends SwitchRequest>(db: SupabaseClient, input: {
  companyId: string | null
  requests: T[]
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  outboundRequests: OutboundRequestRow[]
  now: Date
}) {
  const { companyId, requests, sites, meteringPoints, outboundRequests, now } = input
  const [agreements, powers] = await Promise.all([
    listAgreements(db, companyId, requests), listPowers(db, companyId, sites),
  ])
  return mapWithConcurrency(requests, 2, async request => {
    const site = sites.find(row => row.id === request.site_id && row.company_id === request.company_id && row.customer_id === request.customer_id)
    const result = site ? await evaluateSwitchRequestReadiness(db, {
      request, site, now, meteringPoints: meteringPoints.filter(point => point.site_id === site.id),
      powersOfAttorney: powers.get(site.customer_id) ?? [],
    }, agreements) : null
    const outbound = outboundRequests.find(row => row.source_type === 'supplier_switch_request'
      && row.source_id === request.id && row.company_id === request.company_id
      && row.customer_id === request.customer_id && row.site_id === request.site_id) ?? null
    const preparation = switchPreparation(request, outbound)
    const recalculatedDate = preparation.initial && result?.plan?.change && result.plan.date !== request.requested_start_date
      ? result.plan.date : null
    return { request, readiness: result?.readiness ?? null, outbound, preparation, recalculatedDate }
  })
}
