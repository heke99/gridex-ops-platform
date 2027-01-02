// 91. Efter att behörigheten är avgjord gör tjänsten sina anrop med BYPASSRLS.
// Provet använder båda bolagens riktiga tabeller även på nekade vägar.
import { NextRequest } from 'next/server'
import { GET as contractsGet } from '@/app/api/v1/customer/contracts/route'
import { GET as eventsGet } from '@/app/api/v1/events/route'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { tenantDelete, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { getPortalInvoice, listPortalContracts, listPortalDocuments, portalContextFromResolved } from '@/lib/customer-portal/apiData'
import { createFullCanonicalDatabase } from '../helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations, ROWS } from '../helpers/companyIsolationDatabase'
import { pgliteServiceClient, prepareServiceRole } from '../helpers/pgliteServiceClient'
import { insertMigrationReferenceRows } from '../helpers/migrationReferenceRows'
import { COMPANY, MARK, seedTwoCompanyGraph, type SeedGraph, type Side } from '../helpers/twoCompanySeedGraph'

const port = vi.hoisted(() => ({ company: '', customer: '', client: null as ReturnType<typeof pgliteServiceClient> | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
// Den här kontrollen börjar efter beslutet om åtkomst. Inga filer hämtas.
vi.mock('@/lib/ediel/retention/customerRecordClasses', async original => ({
  ...await original<typeof import('@/lib/ediel/retention/customerRecordClasses')>(),
  requirePortalRetentionAccess: async () => undefined,
}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({ ok: true, context: { companyId: port.company },
    client: { id: 'prov', company_id: port.company, scopes: ['events.read'], metadata: {} } }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({ ok: true, client: { company_id: port.company, id: 'prov' },
    identity: { customer_id: port.customer }, startedAt: Date.now() }),
  logCustomerPortalSuccess: async () => undefined,
}))
let db: PGlite
let graph: SeedGraph
const tables = ['customers', 'customer_contracts', 'meter_reading_values', 'normalized_metering_values',
  'customer_invoices', 'customer_cases', 'customer_documents', 'manual_email_outbox'] as const
const snapshot = async (table: typeof tables[number]) =>
  (await db.query(`select to_jsonb(t) row from public.${table} t order by id`)).rows
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyPendingMigrations(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  graph = await seedTwoCompanyGraph(db, {
    ...ROWS,
    'public.companies': (side, seed) => ({ ...ROWS['public.companies'](side, seed), external_tenant_reference: 'tenant-' + side }),
    'public.customer_contracts': side => ({ contract_name: MARK[side] + ' elavtal' }),
    'public.domain_events': side => ({ event_type: 'customer.created', aggregate_type: 'customer',
      payload: { customer_number: MARK[side] + '-1001', status: 'active' } }),
    'public.customer_invoices': () => ({ status: 'issued' }),
    'public.customer_documents': side => ({ title: MARK[side], document_type: 'customer_document' }),
    'public.manual_email_outbox': side => ({ subject: MARK[side], to_email: side + '@prov.invalid' }),
  })
  // Precis som i createIsolationDatabase ska de två provkunderna vara aktiva.
  // Standardgrafen lade även in en gallringsmarkering för varje provkund.
  await db.exec(`begin; set local session_replication_role = replica;
    delete from gridex_ediel_retention.customer_tombstones where customer_id in (select id from public.customers);
    commit;`)
  expect((await db.query('show session_replication_role')).rows).toEqual([{ session_replication_role: 'origin' }])
  port.client = pgliteServiceClient(() => db)
}, 240_000)
afterAll(async () => { await db?.close() })

for (const side of ['A', 'B'] as const) {
  const other: Side = side === 'A' ? 'B' : 'A'
  const company = COMPANY[side]
  it.each(tables)('bolag ' + side + ' läser bara sin rad och ändrar ingen hos ' + other + ' i %s', async table => {
    const own = graph.id(table, side)
    const foreign = graph.id(table, other)
    const before = await snapshot(table)
    expect(before).toHaveLength(2)
    expect(await tenantSelect(company, table, 'id,company_id')).toMatchObject({
      error: null, data: [{ id: own, company_id: company }],
    })
    expect(await tenantSelect(company, table).eq('id', foreign)).toMatchObject({ error: null, data: [] })
    expect(await tenantUpdate(company, table, { id: own }).eq('id', foreign).select('id'))
      .toMatchObject({ error: null, data: [] })
    expect(await tenantDelete(company, table).eq('id', foreign).select('id'))
      .toMatchObject({ error: null, data: [] })
    expect(await snapshot(table)).toEqual(before)
  })
  it('bolag ' + side + ' får kundens egna avtal, faktura och dokument genom portalens läsare', async () => {
    const ctx = (who: Side) => portalContextFromResolved({ companyId: company, customerId: graph.id('customers', who) })
    const bundle = '/api/v1/customer/portal-bundle'
    const contracts = await listPortalContracts(ctx(side), bundle)
    expect(contracts.map(c => c.id)).toEqual([graph.id('customer_contracts', side)])
    expect(await listPortalContracts(ctx(other), bundle)).toEqual([])
    expect(await getPortalInvoice(ctx(side), graph.id('customer_invoices', side), bundle))
      .toMatchObject({ id: graph.id('customer_invoices', side) })
    for (const customer of [side, other]) {
      expect(await getPortalInvoice(ctx(customer), graph.id('customer_invoices', other), bundle)).toBeNull()
    }
    const docs = await listPortalDocuments(ctx(side), bundle)
    expect(docs.map(row => row.id)).toContain(graph.id('customer_documents', side))
    expect(JSON.stringify(docs)).not.toContain(MARK[other])
    expect(await listPortalDocuments(ctx(other), bundle)).toEqual([])
  })
  it('bolag ' + side + ' uppdaterar sin kund och läser tillbaka ändringen utan att ändra den andra kunden', async () => {
    const own = graph.id('customers', side)
    const foreign = graph.id('customers', other)
    const readOther = async () => (await db.query('select to_jsonb(c) row from public.customers c where id=$1', [foreign])).rows
    const before = await readOther()
    expect(before).toHaveLength(1)
    const name = MARK[side] + ' Uppdaterad'
    expect(await tenantUpdate(company, 'customers', { name }).eq('id', own).select('id'))
      .toMatchObject({ error: null, data: [{ id: own }] })
    expect(await tenantSelect(company, 'customers', 'name').eq('id', own).single())
      .toMatchObject({ error: null, data: { name } })
    expect(await readOther()).toEqual(before)
  })
  it('bolag ' + side + ' får bara sina egna poster i det publika kund-API:t och händelseflödet för maskiner', async () => {
    port.company = company
    port.customer = graph.id('customers', side)
    for (const [get, path, expected] of [
      [contractsGet, 'customer/contracts', MARK[side] + ' elavtal'],
      [eventsGet, 'events', MARK[side] + '-1001'],
    ] as const) {
      const response = await get(new NextRequest('https://api.prov.invalid/api/v1/' + path))
      expect(response.status).toBe(200)
      const json = await response.json()
      expect(json.data).toHaveLength(1)
      expect(JSON.stringify(json)).toContain(expected)
      expect(JSON.stringify(json)).not.toContain(MARK[other])
    }
  })
}
