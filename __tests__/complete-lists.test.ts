import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryClient, memoryDatabase, type MemoryDatabase } from './fixtures/postgrest-memory'

const io = vi.hoisted(() => ({ db: null as unknown, users: [] as Array<{ id: string; email: string; created_at: string }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerIds: async () => new Set<string>(), maskProtectedCustomers: (row: unknown) => row,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: new Proxy({}, { get: (_, key) => {
    if (key === 'auth') return { admin: { listUsers: async () => ({ data: { users: io.users }, error: null }) } }
    const client = memoryClient(io.db as MemoryDatabase) as unknown as Record<PropertyKey, unknown>
    const value = client[key]
    return typeof value === 'function' ? value.bind(client) : value
  } }),
}))

import { databaseSearch, IncompleteReadError, readAllRows, readByIds } from '@/lib/db/completeRead'
import { getAdminUsers } from '@/lib/rbac/getAdminUsers'
import { listBatch2CDriftQueue } from '@/lib/operations/batch2cAutomation'
import { listAllBillingUnderlays, listAllPartnerExports } from '@/lib/cis/db-data'
import { listCustomersPage } from '@/lib/customers/getCustomers'
import { readContractRegisterPage } from '@/lib/customer-contracts/register'
import { listCompanyGovernanceSummaries } from '@/lib/tenant/governance'
import { listDuplicateCustomerGroups } from '@/lib/customers/duplicates'
import { readCompanyCounts } from '@/lib/platform/companyCounts'
import { readPlatformOverview } from '@/lib/analytics/platformOverview'
import { listActorTestingSummaries } from '@/lib/ediel/actorTesting'
import { readPoaRegister } from '@/lib/customers/poaRegister'
import { runProductionConsistencyChecks } from '@/lib/ops/reconciliation'

const id = (prefix: number, value: number) => `${String(prefix).padStart(8, '0')}-0000-4000-8000-${String(value).padStart(12, '0')}`
const COMPANY = id(1, 1), OTHER = id(1, 2)
const at = (value: number) => new Date(Date.UTC(2026, 0, 1) + value * 1000).toISOString()
const many = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index))
let db: MemoryDatabase
beforeEach(() => { db = memoryDatabase(); io.db = db; io.users = [] })

describe('läsning av hela listor', () => {
  const page = (rows: number[]) => async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null })
  it.each([0, 1, 499, 500, 501, 1001])('läser alla %i rader', async (count) => {
    expect(await readAllRows<number>(page(many(count, index => index)))).toHaveLength(count)
  })
  it('ger fel och ingen kortare lista vid gränsen eller ett läsfel', async () => {
    await expect(readAllRows(page(many(11, index => index)), { pageSize: 5, maxRows: 10 })).rejects.toBeInstanceOf(IncompleteReadError)
    await expect(readAllRows(async (from) => from ? { data: null, error: new Error('bruten') } : { data: [1, 2], error: null }, { pageSize: 2 })).rejects.toThrow('bruten')
  })
  it('delar upp id och läser fler rader än id', async () => {
    const chunks: number[] = []
    const rows = await readByIds<string>(many(201, String), async (ids) => { chunks.push(ids.length); return { data: ids.flatMap(value => [value, `${value}b`]), error: null } })
    expect(chunks).toEqual([100, 100, 1])
    expect(rows).toHaveLength(402)
  })
  it('söker text och påbörjat id i databasen och släpper aldrig igenom hela listan', () => {
    expect(databaseSearch('  ', { texts: ['a'] })).toBeNull()
    expect(databaseSearch('a,b)', { texts: ['namn'] })).toBe('namn.ilike."%a,b)%"')
    expect(databaseSearch('00000001-0000', { ids: ['id'] })).toBe('and(id.gte.00000001-0000-0000-0000-000000000000,id.lte.00000001-0000-ffff-ffff-ffffffffffff)')
    expect(databaseSearch('ej ett id', { ids: ['id'] })).toBe('id.is.null')
  })
})

it('SIM-23: användarlistan visar rätt roll även för användare 1 200', async () => {
  io.users = many(1200, index => ({ id: id(2, index), email: `u${index}@example.test`, created_at: at(index) }))
  db.tables.user_profiles = io.users.map(user => ({ id: user.id, email: user.email, created_at: user.created_at }))
  db.tables.user_roles = io.users.map(user => ({ user_id: user.id, role_id: id(3, 1), is_active: true, status: 'active', roles: { key: 'tenant_admin', name: 'Admin' } }))
  const users = await getAdminUsers()
  expect(users).toHaveLength(1200)
  expect(users.filter(user => user.roles.length === 0)).toEqual([])
}, 30_000)

it.each([0, 199, 200, 201])('OPS-160: tjugo luckor syns bakom %i nyare fakturaspärrar', async (blocked) => {
  db.tables.gridex_batch_2c_drift_queue_v = [
    ...many(20, index => ({ queue_type: 'metering_period_gap', source_id: id(4, index), company_id: COMPANY, updated_at: at(index) })),
    ...many(blocked, index => ({ queue_type: 'billing_export_item', source_id: id(5, index), company_id: COMPANY, updated_at: at(1000 + index) })),
    { queue_type: 'metering_period_gap', source_id: id(4, 99), company_id: OTHER, updated_at: at(1) },
  ]
  const rows = await listBatch2CDriftQueue(COMPANY, 'metering_period_gap')
  expect(rows.filter(row => row.queue_type === 'metering_period_gap')).toHaveLength(20)
  expect(rows.every(row => row.company_id === COMPANY)).toBe(true)
})

it('OPS-114: sökningen hittar underlag och export på plats 201 och bara i det egna bolaget', async () => {
  const target = id(77, 7)
  const rows = many(201, index => ({ id: id(6, index), company_id: COMPANY, customer_id: index === 0 ? target : id(7, index), status: 'pending', created_at: at(index) }))
  db.tables.billing_underlays = [...rows, { ...rows[0], id: id(6, 900), company_id: OTHER }]
  db.tables.partner_exports = db.tables.billing_underlays
  for (const list of [listAllBillingUnderlays, listAllPartnerExports]) {
    expect((await list({ companyId: COMPANY, query: target, limit: 200 })).map(row => row.id)).toEqual([id(6, 0)])
    expect(await list({ companyId: COMPANY, query: 'finns inte', limit: 200 })).toEqual([])
  }
})

describe('kundlistan', () => {
  const customer = (index: number, extra: Record<string, unknown> = {}) => ({
    id: id(8, index), company_id: COMPANY, status: 'active', customer_type: 'private', full_name: `Kund ${index}`, created_at: at(index), source: 'manual', is_test_data: false, ...extra,
  })
  it('OPS-002: hittar en kund bland 20 001 och visar fler än tjugotusen filtrerade', async () => {
    db.tables.customers = many(20_001, index => customer(index, index === 0 ? { full_name: null, first_name: 'Åsa', last_name: 'Ek' } : {}))
    const found = await listCustomersPage({ companyId: COMPANY, query: 'Åsa Ek' })
    expect(found.rows.map(row => row.id)).toEqual([id(8, 0)])
    expect(found.total).toBe(1)
  }, 30_000)
  it('OPS-076: räknar alla anläggningar och mätpunkter när svaret är längre än 1 000 rader', async () => {
    db.tables.customers = [customer(1)]
    db.tables.customer_sites = many(1101, index => ({ id: id(9, index), company_id: COMPANY, customer_id: id(8, 1), status: 'active', grid_owner_id: 'g' }))
    db.tables.metering_points = db.tables.customer_sites.map((site, index) => ({ id: id(10, index), site_id: site.id, status: 'active' }))
    const found = await listCustomersPage({ companyId: COMPANY, query: 'Kund' })
    expect(found.rows[0]).toMatchObject({ site_count: 1101, metering_point_count: 1101 })
  }, 30_000)
  it('OPS-009: kunder med samma tid kommer en gång var över sidorna', async () => {
    db.tables.customers = many(150, index => customer(index, { created_at: at(0) })).reverse()
    db.rpc.gridex_customer_status_counts_v1 = () => ({ all_count: 150 })
    const pages = await Promise.all([1, 2].map(page => listCustomersPage({ companyId: COMPANY, page })))
    expect(pages.flatMap(page => page.rows.map(row => row.id))).toEqual(many(150, index => id(8, index)))
  })
})

describe('OPS-010: avtalsregistret', () => {
  const read = (page: number, search = 'Andersson', status: string | null = null) => readContractRegisterPage(memoryClient(db), { companyId: COMPANY, search, status, page, pageSize: 50 })
  beforeEach(() => {
    db.tables.customers = many(301, index => ({ id: id(8, index), company_id: COMPANY, full_name: `Andersson ${index}` }))
    db.tables.customer_contracts = [
      ...many(301, index => ({ id: id(11, index), company_id: COMPANY, customer_id: id(8, index), contract_name: 'Rörligt', status: index ? 'active' : 'signed', created_at: at(index) })),
      { id: id(11, 900), company_id: OTHER, customer_id: id(8, 1), contract_name: 'Andersson', status: 'active', created_at: at(900) },
    ]
  })
  it('hittar avtal för alla 301 kunder och bläddrar till det sista', async () => {
    expect((await read(1)).total).toBe(301)
    expect((await read(7)).rows.map(row => row.id)).toEqual([id(11, 0)])
    expect((await read(1, 'Andersson', 'signed')).rows.map(row => row.id)).toEqual([id(11, 0)])
  })
  it('hittar avtalets namn en gång och ger tom lista utan träff', async () => {
    expect((await read(1, 'Rörligt')).total).toBe(301)
    expect(await read(1, 'Saknas')).toEqual({ rows: [], total: 0 })
  })
})

describe('OPS-007: bolagsöversikten', () => {
  beforeEach(() => { db.tables.companies = many(230, index => ({ id: id(12, index), name: `Bolag ${index}`, status: 'active', created_at: at(index) })) })
  it('visar alla 230 bolag med ett fåtal anrop', async () => {
    db.rpc.gridex_platform_company_counts_v1 = () => ({ [id(12, 0)]: { customers: 3 } })
    const companies = await listCompanyGovernanceSummaries()
    expect(companies).toHaveLength(230)
    expect(companies.find(company => company.id === id(12, 0))).toMatchObject({ customers: 3, canHardDelete: false })
    expect(db.requests.length).toBeLessThanOrEqual(6)
  })
  it('kallar aldrig ett bolag raderbart när antalet inte kan läsas', async () => {
    db.tables.companies = db.tables.companies.slice(0, 1)
    db.errors.customer_contracts = { code: '57014', message: 'timeout' }
    expect(await listCompanyGovernanceSummaries()).toMatchObject([{ customers: null, customerContracts: null, missingEdielProfile: null, canHardDelete: false }])
    db.errors.customer_contracts = { code: '42501', message: 'nekad' }
    await expect(listCompanyGovernanceSummaries()).rejects.toBeTruthy()
  })
})

describe('möjliga kunddubbletter', () => {
  const customer = (index: number, extra: Record<string, unknown> = {}) => ({ id: id(7, index), company_id: COMPANY, full_name: `Provkund nummer ${index}`, email: `k${index}@example.test`, merged_into_customer_id: null, created_at: at(index), ...extra })
  it.each([1000, 1001, 1201])('OPS-157: hittar äldsta och nyaste kunden med samma e-post bland %i', async (count) => {
    db.tables.customers = many(count, index => customer(index, index === 0 || index === count - 1 ? { email: 'samma@example.test' } : {}))
    const groups = await listDuplicateCustomerGroups(COMPANY, 'operator')
    expect(groups.map(group => group.candidates.map(row => row.id).sort())).toEqual([[id(7, 0), id(7, count - 1)]])
  })
  it('OPS-157: en namngrupp finns kvar bakom 100 e-postgrupper och bolag blandas aldrig', async () => {
    db.tables.customers = [
      ...many(200, index => customer(index, { email: `par${index % 100}@example.test` })),
      customer(300, { full_name: 'Samma Provnamn' }), customer(301, { full_name: 'Samma Provnamn' }),
      customer(400, { email: 'k300@example.test', company_id: OTHER }),
    ]
    const groups = await listDuplicateCustomerGroups(null, 'operator')
    expect(groups).toHaveLength(101)
    expect(groups.at(-1)?.reason).toBe('Samma namn')
  })
  it('OPS-158: ett sammanslaget kort föreslås inte igen', async () => {
    db.tables.customers = [customer(1, { email: 'samma@example.test' }), customer(2, { email: 'samma@example.test', merged_into_customer_id: id(7, 1) })]
    expect(await listDuplicateCustomerGroups(COMPANY, 'operator')).toEqual([])
    db.tables.customers[1].merged_into_customer_id = null
    expect(await listDuplicateCustomerGroups(COMPANY, 'operator')).toHaveLength(1)
  })
})

describe('OPS-155: avstämning av prisvillkor', () => {
  const missing = async () => (await runProductionConsistencyChecks({ companyId: COMPANY })).checks.find(check => check.key === 'active_contracts_missing_price_snapshot')!
  beforeEach(() => {
    db.tables.customer_contracts = many(501, index => ({ id: id(8, index), company_id: COMPANY, customer_id: id(7, index), customer_site_id: id(9, index), status: 'active' }))
    // Avtal 500 saknar pris på riktigt.
    db.tables.contract_price_snapshots = many(1500, index => ({ id: id(10, index), company_id: COMPANY, contract_id: id(8, Math.floor(index / 3)) }))
  })
  it('pekar bara ut avtalet som saknar pris', async () => {
    expect(await missing()).toMatchObject({ count: 1, sampleIds: [id(8, 500)] })
  }, 20_000) // Först i sin grupp: räknar med inläsningen av modulen under mätning av täckning.
  it('visar ett läsfel som fel och inte som 501 saknade priser', async () => {
    db.errors.contract_price_snapshots = { code: '42P01', message: 'relation does not exist' }
    expect(await missing()).toMatchObject({ count: 0, error: 'schema_missing' })
  })
})

it('OPS-062: fullmaktsregistret kan filtreras på bolag 1 001', async () => {
  db.tables.companies = many(1001, index => ({ id: id(1, index), name: `Bolag ${String(index).padStart(4, '0')}` }))
  const register = await readPoaRegister(memoryClient(db), { isPlatformAdmin: true, companyId: null } as Parameters<typeof readPoaRegister>[1], {})
  expect(register.companies).toHaveLength(1001)
})

describe('ett tungt bolag fäller inte de andra', () => {
  const heavy = id(12, 7)
  const company = (index: number) => ({ id: id(12, index), name: `Bolag ${index}`, status: 'active', created_at: at(index) })
  const counts = (code?: string) => (args: Record<string, unknown>) => {
    const ids = args.p_company_ids as string[]
    if (code && ids.includes(heavy)) throw { code, message: 'avbruten' }
    return Object.fromEntries(ids.map(value => [value, { customers: 4 }]))
  }
  it('halverar gruppen och lämnar bara det tunga bolaget utan antal', async () => {
    db.rpc.gridex_platform_company_counts_v1 = counts('57014')
    const ids = many(60, index => id(12, index))
    const read = (await readCompanyCounts(ids, 'overview'))!
    expect(ids.filter(value => !read.has(value))).toEqual([heavy])
    expect(read.get(ids[59])!.count('customers')).toBe(4)
    db.rpc.gridex_platform_company_counts_v1 = counts('42501')
    await expect(readCompanyCounts(ids, 'overview')).rejects.toMatchObject({ code: '42501' })
  })
  it('översikten visar okänt för det tunga bolaget och läsbart för de andra', async () => {
    db.tables.companies = many(9, company)
    db.errors.customers = { code: '57014', message: 'avbruten' }
    db.rpc.gridex_platform_company_counts_v1 = counts('57014')
    const rows = (await readPlatformOverview('2026-12'))!
    expect(rows.find(row => row.companyId === heavy)!.customers).toBeNull()
    expect(rows.filter(row => row.customers === 4)).toHaveLength(8)
  })
  it('översikten döljer inget annat fel bakom den äldre läsningen', async () => {
    db.tables.companies = many(9, company)
    db.rpc.gridex_platform_company_counts_v1 = counts('42501')
    expect(await readPlatformOverview('2026-12')).toBeNull()
  })
})

it('aktörstesten läser fler än tusen bolag', async () => {
  db.tables.companies = many(1101, index => ({ id: id(12, index), name: `Bolag ${index}`, status: 'active', created_at: at(index) }))
  db.rpc.gridex_platform_company_counts_v1 = () => ({})
  expect(await listActorTestingSummaries({ scope: 'platform' })).toHaveLength(1101)
}, 60_000)

describe('PROD-237: läsfel för mätpunkter vid avstämning av leverantörsbyten', () => {
  const check = async () => (await runProductionConsistencyChecks({ companyId: COMPANY })).checks.find(row => row.key === 'open_switches_missing_prerequisites')!
  beforeEach(() => {
    db.tables.supplier_switch_requests = [{ id: id(20, 1), company_id: COMPANY, customer_site_id: id(9, 1), status: 'draft' }]
    db.tables.customer_sites = [{ id: id(9, 1), company_id: COMPANY, grid_owner_id: 'g' }]
    db.tables.metering_points = [{ id: id(10, 1), site_id: id(9, 1) }]
  })
  it('visas som fel i kontrollen och inte som ett trasigt byte', async () => {
    db.errors.metering_points = { code: '57014', message: 'timeout' }
    expect(await check()).toMatchObject({ count: 0, sampleIds: [], error: expect.any(String) })
  })
  it('en mätpunkt som verkligen saknas räknas', async () => {
    expect(await check()).toMatchObject({ count: 0 })
    db.tables.metering_points = []
    expect(await check()).toMatchObject({ count: 1, sampleIds: [id(20, 1)] })
  })
})
