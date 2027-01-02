// ediel-defect: D-1-METERING-POINT-OWNER-CONFLICT
// metering_points holds one row per company and point id. When the tenant sync
// links a point that another customer of the same company already holds, the
// unique violation must become an operator task (move-in or supplier change),
// not a failed sync and not a silent drop. Time-bound customers per point are step 9.
// Declared ports: in-memory Supabase tables with the point uniqueness index, domain events.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import { parseTenantCustomerSyncPayload } from '@/lib/customer-portal/customerSyncContract'
import { meteringPointOwnerConflictTaskId, syncTenantCustomerRecords, type TenantCustomerSyncPayload } from '@/lib/customer-portal/tenantSync'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, events: [] as Row[], transfers: [] as Row[], transferAllowed: false }))

const normalizedPoint = (value: unknown) => String(value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || null

function query(table: string) {
  if (!Object.hasOwn(database.tables, table)) throw new Error(`Unexpected table: ${table}`)
  const filters: Array<(row: Row) => boolean> = []
  let maximum = Infinity
  let patch: Row | null = null
  let inserted: Row | null = null
  let failure: { code: string; message: string } | null = null
  const matching = () => database.tables[table].filter(row => filters.every(filter => filter(row))).slice(0, maximum)
  const port = {
    select: () => port,
    eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return port },
    is: (field: string, value: unknown) => { filters.push(row => (row[field] ?? null) === value); return port },
    contains: (field: string, value: Row) => {
      filters.push(row => Object.entries(value).every(([key, item]) => (row[field] as Row | undefined)?.[key] === item))
      return port
    },
    order: () => port,
    limit: (value: number) => { maximum = value; return port },
    update: (value: Row) => { patch = value; return port },
    upsert: (value: Row, options: { onConflict: string; ignoreDuplicates?: boolean }) => {
      // ON CONFLICT (id) DO NOTHING: the primary key decides one row per deterministic id.
      expect(options).toEqual({ onConflict: 'id', ignoreDuplicates: true })
      if (!database.tables[table].some(other => other.id === value.id)) database.tables[table].push({ ...value })
      inserted = value
      return port
    },
    insert: (value: Row) => {
      const row: Row = { id: `${table}-${database.tables[table].length + 1}`, ...value }
      if (table === 'metering_points') {
        row.normalized_metering_point_id = normalizedPoint(row.meter_point_id ?? row.metering_point_id)
        // ux_metering_points_company_meter_id / ux_metering_points_company_metering_point_id
        if (database.tables[table].some(other => other.company_id === row.company_id
          && (other.metering_point_id === row.metering_point_id || other.normalized_metering_point_id === row.normalized_metering_point_id))) {
          failure = { code: '23505', message: 'duplicate key value violates unique constraint "ux_metering_points_company_metering_point_id"' }
          return port
        }
      }
      database.tables[table].push(row)
      inserted = row
      return port
    },
    maybeSingle: async () => {
      if (failure) return { data: null, error: failure }
      if (inserted) return { data: { id: inserted.id }, error: null }
      const rows = matching()
      if (patch) rows.forEach(row => Object.assign(row, patch))
      return { data: rows[0] ?? null, error: null }
    },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => {
      if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject)
      if (inserted) return Promise.resolve({ data: null, error: null }).then(resolve, reject)
      const rows = matching()
      if (patch) rows.forEach(row => Object.assign(row, patch))
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }
  return port
}

// Steg 9: gridex_transfer_metering_point_customer_v1 flyttar punkten bara när den
// tidigare kundens leverans har slutat före bytesdagen; annars blir det en uppgift.
async function rpc(fn: string, args: Row) {
  if (fn === 'gridex_commit_customer_site_address') {
    expect(args).not.toHaveProperty('p_facility_id')
    const site = database.tables.customer_sites.find(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id && row.id === args.p_site_id)!
    Object.assign(site, { street: args.p_street, address_hash: args.p_address_hash })
    return { data: null, error: null }
  }
  if (fn !== 'gridex_transfer_metering_point_customer_v1') throw new Error(`Unexpected rpc: ${fn}`)
  database.transfers.push(args)
  if (!database.transferAllowed) return { data: null, error: { code: '23514', message: 'previous_supply_period_not_ended' } }
  const point = database.tables.metering_points.find(row => row.id === args.p_metering_point_id && row.company_id === args.p_company_id)!
  const previous = point.customer_id
  Object.assign(point, { customer_id: args.p_new_customer_id, site_id: args.p_new_customer_site_id, customer_site_id: args.p_new_customer_site_id })
  return { data: { transferred: true, previousCustomerId: previous, customerId: args.p_new_customer_id }, error: null }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc } }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async (event: Row) => { database.events.push(event) } }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: vi.fn() }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueCustomerDataRequestAutomation: vi.fn() }))
vi.mock('@/lib/customer-portal/customerResolver', () => ({ isMissingPortalSchemaError: () => false }))

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000a2'
const PREVIOUS_CUSTOMER = '00000000-0000-4000-8000-0000000000a3'
const SITE = '00000000-0000-4000-8000-0000000000a4'
const PREVIOUS_SITE = '00000000-0000-4000-8000-0000000000a5'
const THIRD_CUSTOMER = '00000000-0000-4000-8000-0000000000a6'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000000a7'
const POINT = '735999000000000013'
const client = { id: 'synthetic-client', company_id: COMPANY } as IntegrationApiClient
const identity = {
  id: null, company_id: COMPANY, customer_id: CUSTOMER, external_customer_id: 'synthetic-external', email: null,
  customer_number: 'synthetic-number', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
  match_method: 'external_customer_id', provider: null, customer: { id: CUSTOMER, company_id: COMPANY, status: 'active' },
} as unknown as LinkedPortalIdentity
const payload = (point = POINT) => parseTenantCustomerSyncPayload({
  external_customer_id: 'synthetic-external',
  facility_data: [{ facility_reference: 'facility_synthetic_reference_01', metering_point_id: point }],
}) as TenantCustomerSyncPayload

beforeEach(() => {
  database.events = []
  database.transfers = []
  database.transferAllowed = false
  database.tables = {
    customer_contracts: [],
    website_customer_applications: [],
    customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, facility_reference: 'facility_synthetic_reference_01' }],
    metering_points: [{
      id: 'point-of-previous-customer', company_id: COMPANY, customer_id: PREVIOUS_CUSTOMER, site_id: PREVIOUS_SITE,
      customer_site_id: PREVIOUS_SITE, metering_point_id: POINT, meter_point_id: POINT, normalized_metering_point_id: POINT,
    }],
    customer_operation_tasks: [],
  }
})

describe('tenant sync of a point another customer in the company already holds', () => {
  it('moves the point to the new customer when the previous supply has ended (step 9)', async () => {
    database.transferAllowed = true
    const result = await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(result.summary.facility_data).toMatchObject({ processed: 1, metering_point_created: 0 })
    expect(database.tables.metering_points).toHaveLength(1)
    expect(database.tables.metering_points[0]).toMatchObject({ id: 'point-of-previous-customer', customer_id: CUSTOMER, site_id: SITE })
    expect(database.transfers).toEqual([expect.objectContaining({ p_company_id: COMPANY, p_metering_point_id: 'point-of-previous-customer',
      p_new_customer_id: CUSTOMER, p_new_customer_site_id: SITE })])
    expect(database.tables.customer_operation_tasks).toEqual([])
  })

  it('opens one operator task for a move or supplier change and completes the sync', async () => {
    const result = await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(result.summary.facility_data).toMatchObject({ processed: 1, metering_point_created: 0 })
    expect(database.tables.metering_points).toHaveLength(1)
    expect(database.tables.metering_points[0].customer_id).toBe(PREVIOUS_CUSTOMER)
    expect(database.tables.customer_operation_tasks).toEqual([expect.objectContaining({
      company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, status: 'open', priority: 'high',
      task_type: 'metering_point_owner_conflict',
      title: 'Mätpunkten finns redan hos annan kund i bolaget',
      metadata: expect.objectContaining({
        api_client_id: client.id, reason: 'metering_point_owned_by_other_customer', metering_point_external_id: POINT,
        existing_metering_point_id: 'point-of-previous-customer', existing_customer_id: PREVIOUS_CUSTOMER,
      }),
    })])
    expect(String(database.tables.customer_operation_tasks[0].description))
      .toMatch(/^Verifiera anspråket\. Mätpunkten 735999000000000013 finns redan hos annan kund i bolaget; vid bekräftat byte eller flytt /)
    expect(database.events.map(event => event.eventType)).toEqual(['facility_data.received'])

    // A retried sync keeps the one task.
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(database.tables.customer_operation_tasks).toHaveLength(1)
  })

  it('creates one task for concurrent syncs of the same claim', async () => {
    await Promise.all([1, 2, 3].map(() => syncTenantCustomerRecords({ client, identity, payload: payload() })))
    expect(database.tables.customer_operation_tasks).toHaveLength(1)
    expect(database.tables.customer_operation_tasks[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('binds the task id to the company, the claiming customer, the point and the current holder', () => {
    const id = meteringPointOwnerConflictTaskId(COMPANY, CUSTOMER, 'point-1', PREVIOUS_CUSTOMER)
    expect(meteringPointOwnerConflictTaskId(COMPANY, CUSTOMER, 'point-1', PREVIOUS_CUSTOMER)).toBe(id)
    expect(meteringPointOwnerConflictTaskId(OTHER_COMPANY, CUSTOMER, 'point-1', PREVIOUS_CUSTOMER)).not.toBe(id)
    expect(meteringPointOwnerConflictTaskId(COMPANY, PREVIOUS_CUSTOMER, 'point-1', PREVIOUS_CUSTOMER)).not.toBe(id)
    expect(meteringPointOwnerConflictTaskId(COMPANY, CUSTOMER, 'point-2', PREVIOUS_CUSTOMER)).not.toBe(id)
    expect(meteringPointOwnerConflictTaskId(COMPANY, CUSTOMER, 'point-1', THIRD_CUSTOMER)).not.toBe(id)
  })

  it('opens a new task when another customer holds the point after the old task was closed', async () => {
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    const [first] = database.tables.customer_operation_tasks
    first.status = 'done'
    // The same holder again: the closed task stays closed.
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(database.tables.customer_operation_tasks).toEqual([expect.objectContaining({ id: first.id, status: 'done' })])
    // The point has moved on to a third customer: that is a new conflict to verify.
    database.tables.metering_points[0].customer_id = THIRD_CUSTOMER
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(database.tables.customer_operation_tasks).toHaveLength(2)
    expect(database.tables.customer_operation_tasks[1]).toMatchObject({
      status: 'open', customer_id: CUSTOMER, metadata: expect.objectContaining({ existing_customer_id: THIRD_CUSTOMER }),
    })
    expect(database.tables.customer_operation_tasks[1].id).not.toBe(first.id)
  })

  it('finds the holder through the normalized point id', async () => {
    await syncTenantCustomerRecords({ client, identity, payload: payload(`${POINT.slice(0, 6)} ${POINT.slice(6)}`) })
    expect(database.tables.customer_operation_tasks).toEqual([expect.objectContaining({
      task_type: 'metering_point_owner_conflict', metadata: expect.objectContaining({ existing_customer_id: PREVIOUS_CUSTOMER }),
    })])
  })

  it('still fails a unique violation that is not another customer\'s point', async () => {
    database.tables.metering_points[0].customer_id = CUSTOMER
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toMatchObject({ code: '23505' })
    expect(database.tables.customer_operation_tasks).toEqual([])
  })

  it('creates a free point for the customer as before', async () => {
    database.tables.metering_points = []
    const result = await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(result.summary.facility_data).toMatchObject({ metering_point_created: 1 })
    expect(database.tables.metering_points).toEqual([expect.objectContaining({ customer_id: CUSTOMER, site_id: SITE, metering_point_id: POINT })])
    expect(database.tables.customer_operation_tasks).toEqual([])
  })

  it('sets the Ediel id on a free point and refuses a wrong check digit before any write', async () => {
    database.tables.metering_points = []
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload(POINT.slice(0, 17) + '9') }))
      .rejects.toThrow('METERING_POINT_CHECK_DIGIT_INVALID')
    expect(database.tables.metering_points).toEqual([])
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(database.tables.metering_points[0]).toMatchObject({ meter_point_id: POINT, ediel_metering_point_id: POINT })
    database.tables.metering_points[0].ediel_metering_point_id = null
    await syncTenantCustomerRecords({ client, identity, payload: payload() })
    expect(database.tables.metering_points[0].ediel_metering_point_id).toBe(POINT)
  })
})

describe('partnern upprepar ett redan sparat id med fel kontrollsiffra', () => {
  const bad = POINT.slice(0, 17) + '9'
  const otherBad = POINT.slice(0, 17) + '8'
  const sync = (ids: Row) => syncTenantCustomerRecords({ client, identity, payload: parseTenantCustomerSyncPayload({
    external_customer_id: 'synthetic-external',
    facility_data: [{ facility_reference: 'facility_synthetic_reference_01', move_in_date: '2027-02-01', ...ids }],
  }) as TenantCustomerSyncPayload })

  beforeEach(() => {
    database.tables.customer_sites[0].facility_id = bad
    database.tables.metering_points = [{ id: 'legacy', company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE,
      metering_point_id: bad, meter_point_id: bad, normalized_metering_point_id: bad }]
    database.tables.website_customer_applications = [{ id: 'app', company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, metering_point_id: 'legacy' }]
  })

  it.each([{ facility_id: bad }, { metering_point_id: bad }, { facility_id: bad, metering_point_id: bad }])('synkar övriga fält utan att sprida $facility_id / $metering_point_id', async ids => {
    const before = structuredClone(database.tables.metering_points)
    const result = await sync(ids)
    expect(result.summary.facility_data).toMatchObject({ processed: 1, updated: 1, metering_point_created: 0 })
    expect(database.tables.customer_sites[0]).toMatchObject({ facility_id: bad, move_in_date: '2027-02-01' })
    expect(database.tables.metering_points).toEqual(before)
    expect(database.tables.website_customer_applications[0].metering_point_id).toBe('legacy')
    expect(database.events).toHaveLength(1)
    expect(database.transfers).toEqual([])
  })

  it.each([{ facility_id: otherBad, metering_point_id: bad }, { facility_id: bad, metering_point_id: otherBad }])('nekar ändrad kontrollsiffra före skrivning', async ids => {
    const before = structuredClone(database.tables)
    await expect(sync(ids)).rejects.toThrow('METERING_POINT_CHECK_DIGIT_INVALID')
    expect(database.tables).toEqual(before)
    expect(database.events).toEqual([])
  })

  it.each([{ company_id: OTHER_COMPANY }, { customer_id: PREVIOUS_CUSTOMER }, { site_id: PREVIOUS_SITE }])('nekar mätpunkt utanför vald anläggning %j', async scope => {
    Object.assign(database.tables.metering_points[0], scope)
    await expect(sync({ metering_point_id: bad })).rejects.toThrow('METERING_POINT_CHECK_DIGIT_INVALID')
    expect(database.transfers).toEqual([])
    expect(database.tables.customer_sites[0].move_in_date).toBeUndefined()
  })

  it('uppdaterar adressen på samma anläggning utan att nollställa det gamla id:t', async () => {
    await sync({ facility_id: bad, metering_point_id: bad, address: { street: 'Provvägen 4', postal_code: '12345', city: 'Provort' } })
    expect(database.tables.customer_sites).toEqual([expect.objectContaining({ id: SITE, facility_id: bad, street: 'Provvägen 4' })])
    expect(database.tables.metering_points[0].metering_point_id).toBe(bad)
  })

  it('nytt giltigt mätpunkts-id kan sparas utan att kopiera gammalt anläggnings-id', async () => {
    await sync({ facility_id: bad, metering_point_id: POINT })
    expect(database.tables.metering_points[1]).toMatchObject({ metering_point_id: POINT, ediel_metering_point_id: POINT })
    expect(database.tables.metering_points[1].site_facility_id).toBeUndefined()
  })
})
