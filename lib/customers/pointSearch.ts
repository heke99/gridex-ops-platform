import type { SupabaseClient } from '@supabase/supabase-js'
import { databaseSearch } from '@/lib/db/completeRead'
import { RESTRICTED_CUSTOMER_LABEL } from '@/lib/customers/protectedCustomerMask'

export type CustomerPointOption = {
  key: string
  label: string
  customerId: string
  siteId: string | null
  meteringPointId: string | null
  gridOwnerId: string | null
}
export type PickMode = 'customer' | 'customer_or_point' | 'point'

type Customer = { id: string; customer_number: string | null; full_name: string | null; first_name: string | null; last_name: string | null; company_name: string | null }
type Site = { id: string; customer_id: string; site_name: string | null; street: string | null; city: string | null; facility_id: string | null; grid_owner_id: string | null }
type Point = { id: string; site_id: string; meter_point_id: string | null; ediel_metering_point_id: string | null; grid_owner_id: string | null }

export const PICK_LIMIT = 25
const SITE_LIMIT = 200
const POINT_LIMIT = 500
const OPEN_CUSTOMER = 'status.is.null,status.not.in.(archived,deleted,deleted_test_only,pending_deletion)'
const CUSTOMER_COLUMNS = 'id,customer_number,full_name,first_name,last_name,company_name'
const SITE_COLUMNS = 'id,customer_id,site_name,street,city,facility_id,grid_owner_id'
const POINT_COLUMNS = 'id,site_id,meter_point_id,ediel_metering_point_id,grid_owner_id'

/** Sök på namn, kundnummer eller anläggnings-id i det valda bolaget. Personalen behöver aldrig ett internt id. */
export async function searchCustomersAndPoints(
  client: Pick<SupabaseClient, 'from'>,
  input: { companyId: string; query: string; mode: PickMode; protectedIds: ReadonlySet<string>; canReadCustomer: boolean },
): Promise<{ options: CustomerPointOption[]; more: boolean }> {
  const { companyId, mode, protectedIds, canReadCustomer } = input
  const query = input.query.trim()
  // Utan läsrätt till kunder söks och visas bara anläggnings-id.
  if (query.length < 2 || (mode === 'customer' && !canReadCustomer)) return { options: [], more: false }
  const rows = async <T>(read: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
    const { data, error } = await read
    if (error) throw error
    return (data ?? []) as T[]
  }
  const text = (...texts: string[]) => databaseSearch(query, { texts })!
  const wantsPoints = mode !== 'customer'
  const [customers, matchedSites, matchedPoints] = await Promise.all([
    canReadCustomer ? rows<Customer>(client.from('customers').select(CUSTOMER_COLUMNS).eq('company_id', companyId)
      .or(OPEN_CUSTOMER)
      .or(text('full_name', 'company_name', 'customer_number', 'first_name', 'last_name')).order('id').limit(PICK_LIMIT + 1)) : [],
    wantsPoints ? rows<Site>(client.from('customer_sites').select(SITE_COLUMNS).eq('company_id', companyId)
      .or(canReadCustomer ? text('facility_id', 'street') : text('facility_id')).order('id').limit(PICK_LIMIT + 1)) : [],
    wantsPoints ? rows<Point>(client.from('metering_points').select(POINT_COLUMNS).eq('company_id', companyId)
      .or(text('meter_point_id', 'ediel_metering_point_id', 'metering_point_id')).order('id').limit(PICK_LIMIT + 1)) : [],
  ])
  // En skyddad kund får bara hittas med hela sitt kundnummer.
  const named = customers.filter((customer) => !protectedIds.has(customer.id) || customer.customer_number === query)
  const nameOf = (customer: Customer) => [
    protectedIds.has(customer.id) ? RESTRICTED_CUSTOMER_LABEL
      : customer.company_name || customer.full_name || [customer.first_name, customer.last_name].filter(Boolean).join(' ') || 'Namn saknas',
    customer.customer_number,
  ].filter(Boolean).join(' · ')
  const finish = (options: CustomerPointOption[], cut = false) => ({
    options: options.sort((left, right) => left.label.localeCompare(right.label, 'sv')).slice(0, PICK_LIMIT),
    more: cut || options.length > PICK_LIMIT,
  })
  let cut = [customers, matchedSites, matchedPoints].some((list) => list.length > PICK_LIMIT)
  if (!wantsPoints) {
    return finish(named.map((customer) => ({ key: customer.id, label: nameOf(customer), customerId: customer.id, siteId: null, meteringPointId: null, gridOwnerId: null })), cut)
  }

  const [customerSites, pointSites] = await Promise.all([
    named.length ? rows<Site>(client.from('customer_sites').select(SITE_COLUMNS).eq('company_id', companyId).in('customer_id', named.map((row) => row.id)).order('id').limit(SITE_LIMIT + 1)) : [],
    matchedPoints.length ? rows<Site>(client.from('customer_sites').select(SITE_COLUMNS).eq('company_id', companyId).in('id', matchedPoints.map((row) => row.site_id)).order('id')) : [],
  ])
  if (customerSites.length > SITE_LIMIT) cut = true
  const wholeSites = new Map([...customerSites.slice(0, SITE_LIMIT), ...matchedSites].map((site) => [site.id, site]))
  const sites = new Map([...wholeSites, ...pointSites.map((site) => [site.id, site] as const)])
  const [sitePoints, otherCustomers] = await Promise.all([
    wholeSites.size ? rows<Point>(client.from('metering_points').select(POINT_COLUMNS).eq('company_id', companyId).in('site_id', [...wholeSites.keys()]).order('id').limit(POINT_LIMIT + 1)) : [],
    sites.size ? rows<Customer>(client.from('customers').select(CUSTOMER_COLUMNS).eq('company_id', companyId).or(OPEN_CUSTOMER).in('id', [...new Set([...sites.values()].map((site) => site.customer_id))]).order('id')) : [],
  ])
  if (sitePoints.length > POINT_LIMIT) cut = true
  const customerById = new Map([...named, ...otherCustomers].map((customer) => [customer.id, customer]))
  const points = new Map([...matchedPoints, ...sitePoints].map((point) => [point.id, point]))
  // Adressen är också skyddad. Bara anläggnings-id visas då.
  const place = (site: Site) => protectedIds.has(site.customer_id) ? null : [site.street, site.city].filter(Boolean).join(', ') || site.site_name
  const visible = (site: Site) => customerById.has(site.customer_id)
    && (!protectedIds.has(site.customer_id) || named.some((customer) => customer.id === site.customer_id)
      || site.facility_id === query || [...points.values()].some((point) => point.site_id === site.id && [point.meter_point_id, point.ediel_metering_point_id].includes(query)))
  const label = (site: Site, facility: string | null) => [
    ...(canReadCustomer ? [nameOf(customerById.get(site.customer_id)!), place(site)] : []), facility ?? 'Anläggnings-id saknas',
  ].filter(Boolean).join(' · ')
  const options: CustomerPointOption[] = []
  for (const point of points.values()) {
    const site = sites.get(point.site_id)
    if (!site || !visible(site)) continue
    options.push({
      key: point.id, customerId: site.customer_id, siteId: site.id, meteringPointId: point.id, gridOwnerId: point.grid_owner_id ?? site.grid_owner_id,
      label: label(site, point.meter_point_id ?? point.ediel_metering_point_id),
    })
  }
  if (mode === 'customer_or_point') {
    const sitesWithPoint = new Set(options.map((option) => option.siteId))
    for (const site of wholeSites.values()) if (!sitesWithPoint.has(site.id) && visible(site)) options.push({
      key: site.id, customerId: site.customer_id, siteId: site.id, meteringPointId: null, gridOwnerId: site.grid_owner_id,
      label: label(site, site.facility_id),
    })
    const listed = new Set(options.map((option) => option.customerId))
    for (const customer of named) if (!listed.has(customer.id)) options.push({
      key: customer.id, customerId: customer.id, siteId: null, meteringPointId: null, gridOwnerId: null, label: `${nameOf(customer)} · ingen anläggning`,
    })
  }
  return finish(options, cut)
}
