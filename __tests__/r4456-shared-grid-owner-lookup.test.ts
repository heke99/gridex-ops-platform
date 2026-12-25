// r4456: 24.11
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, route: vi.fn(), read: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: io.route }))
vi.mock('@/lib/ediel/production/requestedChangeSource', () => ({ readRequestedChangeSource: io.read }))
vi.mock('@/lib/ediel/intent/lifeEventGateway', () => ({ renderAndQueueRequestedChange: vi.fn() }))

import { getGridOwnerById } from '@/lib/masterdata/db'
import { getGridOwnerIdByGridArea } from '@/lib/ediel/inboundCases'
import { prepareAndQueueProdatRequestedChange } from '@/lib/ediel/flows/prodatRequestedChange'

const companyId = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const lookup = () => getGridOwnerIdByGridArea(companyId, 'TES', { registryArea: false, environment: 'test' })
const request = () => prepareAndQueueProdatRequestedChange({ companyId, eventId: 'event', actorUserId: 'operator' })
const seed = (id: string, company: string | null, env = 'test', active = true) => io.db.query(
  "insert into grid_owners values ($1,$2,$3,$4,'TES','12345','Synthetic')", [id, company, env, active])

beforeAll(async () => {
  io.db = new PGlite()
  await io.db.exec(`create role service_role;
    create table grid_owners(id text primary key, company_id uuid, environment text, is_active boolean,
      owner_code text, ediel_id text, name text);
    grant select on grid_owners to service_role;`)
}, 60000)
afterAll(async () => { await io.db?.close() })
beforeEach(async () => {
  io.route.mockReset().mockRejectedValue(Error('stop at route selection'))
  io.read.mockResolvedValue({ status: 'ready', companyId, environment: 'test', legalReceiverId: '12345' })
  await io.db.exec('delete from grid_owners')
  await seed('foreign', other)
  await seed('production', companyId, 'production')
  await seed('other environment', null, 'production')
  await seed('inactive', companyId, 'test', false)
})

it('only resolves a shared owner for a matching environment and preserves its ID', async () => {
  expect(await lookup()).toBeNull()
  await seed('shared', null)
  expect(await lookup()).toBe('shared')
  await expect(request()).rejects.toThrow('stop at route selection')
  expect(io.route.mock.calls[0][0].gridOwner.id).toBe('shared')
})

it('prefers the company even when the shared registry is ambiguous', async () => {
  await seed('shared', null)
  await seed('duplicate', null)
  await seed('own', companyId)
  expect(await lookup()).toBe('own')
  await expect(request()).rejects.toThrow('stop at route selection')
  expect(io.route.mock.calls[0][0].gridOwner.id).toBe('own')
})

it.each([null, companyId])('stops duplicate owners in the preferred scope %s', async company => {
  await seed('one', company)
  await seed('two', company)
  if (company) await seed('shared', null)
  await expect(lookup()).rejects.toThrow('prodat_object_batch_grid_namespace_ambiguous')
  await expect(request()).rejects.toThrow('requested_change_grid_owner_ambiguous')
  expect(io.route).not.toHaveBeenCalled()
})

it('requires the exact linked owner for a masterdata read even when the code also matches another company', async () => {
  const client = pgliteServiceClient(() => io.db) as unknown as Parameters<typeof getGridOwnerById>[0]
  await seed('shared', null)
  await seed('own', companyId)
  expect(await getGridOwnerById(client, 'foreign', companyId)).toBeNull()
  expect(await getGridOwnerById(client, 'shared', companyId)).toMatchObject({ id: 'shared' })
  expect(await getGridOwnerById(client, 'own', companyId)).toMatchObject({ id: 'own' })
})

it('resolves a switch without an environment column from company approval and the actual route', async () => {
  const { listEdielProdatProductionCandidates } = await import('@/lib/ediel/prodatContext')
  await seed('shared', null)
  await seed('own', companyId)
  await io.db.exec(`create table companies(id uuid, operating_environment text, ediel_production_status text,
      ediel_production_enabled boolean, live_ediel_enabled boolean, live_approved_at timestamptz);
    create table supplier_switch_requests(id text, company_id uuid, grid_owner_id text, communication_route_id text, created_at timestamptz);
    create table communication_routes(id text, company_id uuid, grid_owner_id text, is_active boolean default true,
      route_scope text default 'supplier_switch', environment_type text, target_system text, target_email text, updated_at timestamptz);
    grant select on companies, supplier_switch_requests, communication_routes to service_role;
    insert into companies values ('${companyId}','test','live',true,true,now());
    insert into supplier_switch_requests values ('switch','${companyId}','shared',null,now());
    insert into communication_routes(id,company_id,grid_owner_id,environment_type) values
      ('other','${other}','shared','tgt_test'), ('wrong','${companyId}','shared','production'),
      ('test','${companyId}','shared','bilateral_test'), ('live','${companyId}','production','production')`)
  const client = {
    ...pgliteServiceClient(() => io.db),
    auth: { getUser: async () => ({ data: { user: null } }) },
  } as unknown as Parameters<typeof listEdielProdatProductionCandidates>[0]
  const read = async () => (await listEdielProdatProductionCandidates(client))[0]
  expect(await read()).toMatchObject({ gridOwnerName: 'Synthetic', communicationRouteId: 'test' })
  await io.db.exec("update supplier_switch_requests set communication_route_id='wrong'")
  expect((await read()).communicationRouteId).toBeNull()
  await io.db.exec("update companies set operating_environment='production'; update supplier_switch_requests set communication_route_id='test'")
  expect((await read()).communicationRouteId).toBe('test')
  await io.db.exec("update supplier_switch_requests set communication_route_id=null")
  expect(await read()).toMatchObject({ gridOwnerName: null, communicationRouteId: null })
  await io.db.exec("update supplier_switch_requests set grid_owner_id='production'")
  expect((await read()).communicationRouteId).toBe('live')
  await io.db.exec("update companies set ediel_production_enabled=false")
  expect((await read()).communicationRouteId).toBeNull()
})
