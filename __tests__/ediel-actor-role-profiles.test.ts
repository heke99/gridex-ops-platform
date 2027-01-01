// masterplan: TEN-01, TEN-02, TEN-05
import {beforeEach,describe,expect,it,vi} from 'vitest'
import { createFakeSupabase, type Row } from './helpers/supabaseMock'
const io = vi.hoisted(() => ({ rows: [] as Row[], from: vi.fn(), identity: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity',async original=>({...await original<Record<string,unknown>>(),resolveCanonicalTenantEdielIdentity:io.identity}))
import {getActiveEdielActorSettings} from '@/lib/ediel/config'
import {resolveCanonicalActorContext} from '@/lib/ediel/core/actorRegistry'
import {pairedProductionProfile, processActorRole} from '@/lib/ediel/core/marketRole'
const company='00000000-0000-4000-8000-000000000001'
const row=(role:string,id:string)=>({id,company_id:company,environment:'test',is_active:true,actor_role:role,ediel_id:'7300000000001',actor_ediel_id:'7300000000001',actor_name:'Synthetic'})
const identity=(roles:string[])=>({companyId:company,environment:'test',legalActorId:'a',legalEdielId:'7300000000001',transportActorId:'a',transportEdielId:'7300000000001',roleCodes:roles,representedByTransportAgent:false,transportRelationId:null})
beforeEach(() => {
  io.from.mockReset().mockImplementation((table: string) =>
    createFakeSupabase({ tables: { ediel_actor_settings: io.rows } }).client.from(table))
  io.rows = [row('supplier', 's'), row('energy_service_company', 'e')]
  io.identity.mockReset().mockResolvedValue(identity(['electricity_supplier', 'energy_service_company']))
})
describe('role-bound actor profiles',()=>{
 it('derives the operational role from the process application reference only',()=>{
  expect(processActorRole('23-DDQ-PRODAT')).toBe('supplier')
  expect(processActorRole('23-DGI-PRODAT')).toBe('energy_service_company')
  expect(processActorRole('23-DDQ-UTILTS')).toBe('supplier')
  for(const value of [null,'','DGI','23-XYZ-PRODAT','x23-DGI-PRODAT'])expect(processActorRole(value)).toBeNull()
 })
 it('selects the separate supplier and ESCO profiles of one tenant by role',async()=>{
  expect((await getActiveEdielActorSettings('test',company,'supplier'))?.id).toBe('s')
  expect((await getActiveEdielActorSettings('test',company,'energy_service_company'))?.id).toBe('e')
 })
 it('still refuses to pick one of several active profiles when no process role is given',async()=>{
  await expect(getActiveEdielActorSettings('test',company)).rejects.toThrow('ambiguous_active_tenant_ediel_actor_setting')
 })
 it('rejects a role profile whose verified tenant identity lacks that market role',async()=>{
  io.identity.mockResolvedValue(identity(['electricity_supplier']))
  await expect(resolveCanonicalActorContext('test',company,'energy_service_company')).rejects.toThrow('canonical_actor_market_role_missing:energy_service_company')
  await expect(resolveCanonicalActorContext('test',company,'supplier')).resolves.toMatchObject({actorRole:'supplier',legalActorEdielId:'7300000000001'})
 })
 it('never resolves a tenant-less global actor context',async()=>{
  await expect(resolveCanonicalActorContext('test',null,'supplier')).rejects.toThrow('canonical_actor_company_required')
  expect(io.identity).not.toHaveBeenCalled()
 })
})

it('selects the stored supplier alias through the scoped query and rejects competing spellings', async () => {
  io.rows = [row('electricity_supplier','alias'), {...row('supplier','other'), company_id:'other'}]
  io.identity.mockResolvedValue(identity(['electricity_supplier']))
  await expect(resolveCanonicalActorContext('test',company,'supplier')).resolves.toMatchObject({actorRole:'supplier'})
  io.rows.push(row('supplier','duplicate'))
  await expect(getActiveEdielActorSettings('test',company,'supplier')).rejects.toThrow('ambiguous_active_tenant_ediel_actor_setting')
})

it('selects only the current tenant profile including both UTC date boundaries', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-03-29T23:30:00Z'))
    io.rows = [
      {...row('supplier','expired'), valid_to:'2026-03-28'},
      {...row('supplier','future'), valid_from:'2026-03-30'},
      {...row('electricity_supplier','current'), valid_from:'2026-03-29',valid_to:'2026-03-29'},
    ]
    await expect(getActiveEdielActorSettings('test',company,'supplier')).resolves.toMatchObject({id:'current'})
    io.rows.pop()
    await expect(getActiveEdielActorSettings('test',company)).resolves.toBeNull()
  } finally { vi.useRealTimers() }
})

it('rejects a truncated profile set before choosing a sender', async () => {
  io.rows = Array.from({length:1001},(_,i)=>({...row('supplier',String(i)),valid_to:i===0?null:'2000-01-01'}))
  await expect(getActiveEdielActorSettings('test',company,'supplier')).rejects.toThrow('incomplete_tenant_ediel_actor_settings')
})

it.each([true, false])('counts filtered rows before limiting the page, head=%s', async head => {
  const db = createFakeSupabase({ tables: { ediel_actor_settings: [
    row('supplier', 'B'), row('supplier', 'A'), { ...row('supplier', 'C'), company_id: 'other' },
  ] } })
  const { data, count } = await db.client.from('ediel_actor_settings')
    .select('*', { count: 'exact', head }).eq('company_id', company).order('id').limit(1)
  expect(data).toEqual(head ? null : [row('supplier', 'A')])
  expect(count).toBe(2)
})

it('does not imply an exact count without requesting one', async () => {
  const db = createFakeSupabase({ tables: { ediel_actor_settings: io.rows } })
  expect((await db.client.from('ediel_actor_settings').select('*').limit(1)).count).toBeNull()
})

it.each(['supplier', 'energy_service_company'] as const)(
  'requires all matching %s profiles before resolving the sender', async role => {
    const stored = role === 'supplier' ? 'electricity_supplier' : role
    io.rows = [
      row(stored, '0000'),
      ...Array.from({ length: 999 }, (_, i) => ({ ...row(role, String(i + 1).padStart(4, '0')), valid_to: '2000-01-01' })),
      { ...row(role, 'foreign'), company_id: 'other' },
      { ...row(role, 'live'), environment: 'production' },
      { ...row(role, 'inactive'), is_active: false },
      row(role === 'supplier' ? 'energy_service_company' : 'supplier', 'other-role'),
    ]
    await expect(resolveCanonicalActorContext('test', company, role)).resolves.toMatchObject({ actorRole: role, actor: { id: '0000' } })
    io.identity.mockClear()
    io.rows.push(row(role, '1000'))
    await expect(resolveCanonicalActorContext('test', company, role)).rejects.toThrow('incomplete_tenant_ediel_actor_settings')
    expect(io.identity).not.toHaveBeenCalled()
  })

it.each([undefined, null, 2])('rejects a missing or inconsistent exact count of %s', async count => {
  const query = {
    select: () => query, eq: () => query, in: () => query, order: () => query,
    limit: () => ({ data: [row('supplier', 'one')], count, error: null }),
  }
  io.from.mockReturnValueOnce(query)
  await expect(resolveCanonicalActorContext('test', company, 'supplier')).rejects.toThrow('incomplete_tenant_ediel_actor_settings')
  expect(io.identity).not.toHaveBeenCalled()
})

describe('samma juridiska aktör med två produktionsprofiler', () => {
  const service = { ...row('energy_service_company', 'e'), environment: 'production' }
  const supplier = { ...row('electricity_supplier', 's'), environment: 'production' }
  const route = { company_id: company, environment: 'production', actor_setting_id: 'e', application_reference: '23-DGI-PRODAT' }
  it.each([true, false])('använder rätt roll även när omvänd ordning är %s', async reversed => {
    const rows = reversed ? [service, supplier] : [supplier, service]
    io.rows = rows
    io.identity.mockResolvedValue({ ...identity(['electricity_supplier', 'energy_service_company']), environment: 'production' })
    expect(pairedProductionProfile(rows, company, { onboarding: true })).toBe(supplier)
    expect(pairedProductionProfile(rows, company, { route })).toBe(service)
    expect(pairedProductionProfile(rows, company, { route: { ...route, actor_setting_id: 's', application_reference: '23-DDQ-E66-S' } })).toBe(supplier)
    await expect(resolveCanonicalActorContext('production', company, 'supplier')).resolves.toMatchObject({ actorRole: 'supplier' })
    await expect(resolveCanonicalActorContext('production', company, 'energy_service_company')).resolves.toMatchObject({ actorRole: 'energy_service_company' })
    await expect(getActiveEdielActorSettings('production', company)).rejects.toThrow('ambiguous_active_tenant_ediel_actor_setting')
  })
  it('stoppar otydlig roll, fel profil, annan juridisk ägare och utgånget datum', () => {
    for (const invalid of [{ actor_role: 'esco' }, { role: 'supplier' }, { id: 's' }, { actor_ediel_id: '12345' },
      { company_id: 'other' }, { environment: 'test' }, { is_active: false }, { valid_to: '2000-01-01' }]) {
      expect(pairedProductionProfile([supplier, { ...service, ...invalid }], company, { route })).toBeNull()
    }
    for (const invalid of [{ actor_setting_id: null }, { actor_setting_id: 's' }, { company_id: 'other' },
      { environment: 'test' }, { application_reference: '23-DDQ-UTILTS' }]) {
      expect(pairedProductionProfile([supplier, service], company, { route: { ...route, ...invalid } })).toBeNull()
    }
    expect(pairedProductionProfile([supplier, service], company, { route, primaryId: 's' })).toBeNull()
    expect(pairedProductionProfile([supplier, service], company, {
      route: { ...route, metadata: { sender_settings_id: 's' } },
    })).toBeNull()
    expect(pairedProductionProfile([supplier, service], company, {
      route: { ...route, actor_setting_id: null, metadata: { sender_settings_id: 'e' } },
    })).toBe(service)
    expect(pairedProductionProfile([supplier, service], company, {
      route: { ...route, actor_setting_id: null, metadata: { actor_setting_id: 'e' } },
    })).toBeNull()
    expect(pairedProductionProfile([supplier, service, supplier], company, { onboarding: true })).toBeNull()
  })
})

it('kunduppgift kräver leverantörens profil även om bolaget har båda roller', async () => {
  const { resolveCustomerInfoOperationEnvironment } = await import('@/lib/ediel/customerInfoEnvironmentResolver')
  const settings = io.rows.map(profile => ({ ...profile, environment: 'production',
    market_roles: ['electricity_supplier', 'energy_service_company'] }))
  const routes: Row[] = [{ id: 'r', company_id: company, message_family: 'PRODAT', message_code: 'Z01',
    is_enabled: true, is_active: true, is_production_route: true, environment: 'production', actor_setting_id: 'e' }]
  io.from.mockImplementation((table: string) => createFakeSupabase({ tables: {
    ediel_actor_settings: settings, ediel_route_profiles: routes,
  } }).client.from(table))
  const resolve = () => resolveCustomerInfoOperationEnvironment({ companyId: company, messageFamily: 'PRODAT', messageCode: 'Z01' })
  await expect(resolve()).resolves.toMatchObject({ status: 'blocked' })
  routes[0].actor_setting_id = null
  routes[0].metadata = { sender_settings_id: 'e' }
  await expect(resolve()).resolves.toMatchObject({ status: 'blocked' })
  routes[0].actor_setting_id = 's'
  await expect(resolve()).resolves.toMatchObject({ status: 'blocked' })
  routes[0].metadata = { sender_settings_id: 's', actor_setting_id: 'e' }
  await expect(resolve()).resolves.toMatchObject({ status: 'blocked' })
  routes[0].metadata = { sender_settings_id: 's', actor_setting_id: 's' }
  await expect(resolve()).resolves.toMatchObject({ status: 'resolved', actorSettingId: 's', routeProfileId: 'r' })
})

it.each([false, true])('vägrar en annan rolls transport innan certifikat används, historisk profil %s', async historical => {
  const { resolveCanonicalRouteContext } = await import('@/lib/ediel/core/routeRegistry')
  io.identity.mockResolvedValue({ ...identity(['electricity_supplier', 'energy_service_company']), environment: 'production' })
  const common = { company_id: company, environment: 'production', communication_route_id: 'route' }
  const profile: Row = { ...common, id: 'current', is_active: true, actor_setting_id: 'e', receiver_certificate_id: 'cert' }
  const view = { ...common, route_profile_id: 'current', application_reference: '23-DDQ-PRODAT', receiver_ediel_id: '51771',
    mailbox: 'supplier@example.invalid', certificate_id: 'cert', receiver_certificate_id: 'cert' }
  // The fake builder returns the first matching row by default. PostgREST
  // returns PGRST116 for two rows before the active-profile retry.
  let attempts = 0
  io.from.mockImplementation((table: string) => createFakeSupabase({
    errorsByTable: historical && table === 'ediel_route_runtime_v' && ++attempts % 2 === 1
      ? { ediel_route_runtime_v: { code: 'PGRST116' } } : undefined,
    tables: {
    ediel_actor_settings: io.rows.map(profile => ({ ...profile, environment: 'production' })),
    communication_routes: [{ id: 'route', company_id: company, is_active: true, environment_type: 'production', target_system: 'production_ediel' }],
    ediel_route_profiles: historical ? [{ ...profile, id: 'old', is_active: false }, profile] : [profile],
    ediel_route_runtime_v: historical ? [{ ...view, route_profile_id: 'old' }, view] : [view],
  } }).client.from(table))
  const resolve = () => resolveCanonicalRouteContext({ companyId: company, requestType: 'supplier_switch',
    environment: 'production', applicationReference: '23-DDQ-PRODAT', preferredRouteId: 'route' })
  await expect(resolve()).rejects.toThrow('ediel_route_profile_inactive')
  profile.actor_setting_id = null
  profile.metadata = { sender_settings_id: 'e' }
  await expect(resolve()).rejects.toThrow('ediel_route_profile_inactive')
  profile.actor_setting_id = 's'
  await expect(resolve()).rejects.toThrow('ediel_route_profile_inactive')
  profile.metadata = { sender_settings_id: 's', actor_setting_id: 'e' }
  await expect(resolve()).rejects.toThrow('ediel_route_profile_inactive')
  profile.metadata = { sender_settings_id: 's', actor_setting_id: 's' }
  await expect(resolve()).resolves.toMatchObject({ actor: { actorRole: 'supplier' }, mailbox: 'supplier@example.invalid',
    routeRuntime: { route_profile_id: 'current', certificate_id: 'cert' } })
})

it('väljer rätt parprofil vid svensk midnatt före UTC-dygnsskiftet', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-12-31T23:10:00Z'))
    const supplier = { ...row('electricity_supplier', 's'), environment:'production', valid_from:'2027-01-01' }
    const service = { ...row('energy_service_company','e'), environment:'production' }
    expect(pairedProductionProfile([supplier, service], company, { onboarding:true })).toBe(supplier)
  } finally { vi.useRealTimers() }
})
