// r4456: TR.07, TR.09, TR.11, NY.54, NY.68, U-02, V55-BESLUT-UTILTS-SMIME
// Vägen ut ur karantänen för UTILTS-rutter, mot hela databasschemat. Alla id och adresser är påhittade. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { approveFully, begin, CLIENT_A, CLIENT_B, decide, EDIEL_ID, GRIDEX, OUTSIDER, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { CERTIFICATE, createQuarantineDatabase, NETWORK, NETWORK_ACTOR, NETWORK_ADDRESS, PROFILE, profileRow, QUARANTINE, registerSource, REGISTRY_ROUTE, release, ROUTE } from './helpers/quarantinedUtiltsRoutes'

let db: PGlite
beforeAll(async () => { db = await createQuarantineDatabase() }, 300_000)
afterAll(() => db?.close())
beforeEach(() => begin(db))
afterEach(() => rollback(db))
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0].v
const live = (company: string) => seed(db, `insert into ediel_production_state(company_id,state) values ('${company}','live') on conflict (company_id) do update set state='live'`)

describe('the migration', () => {
  it('leaves every closed route as it was', async () => {
    for (const company of [GRIDEX, CLIENT_A, CLIENT_B]) expect(await profileRow(db, company)).toMatchObject({ is_enabled: false, application_reference: '23-DDQ-PRODAT', encryption_mode: 'none', route_version: 1, metadata: { quarantineReason: QUARANTINE } })
  })
})

describe('a route that is right', () => {
  it('is opened encrypted, without a reference and without subaddresses', async () => {
    expect(await release(db, GRIDEX)).toEqual({ status: 'opened', blockers: [] })
    const row = await profileRow(db, GRIDEX)
    expect(row).toMatchObject({ is_enabled: true, application_reference: null, encryption_mode: 'smime', certificate_required: true, allow_unencrypted_production: false, receiver_certificate_id: CERTIFICATE[GRIDEX],
      sender_ediel_id: '54321', receiver_ediel_id: NETWORK, receiver_email: NETWORK_ADDRESS, sender_sub_address: null, sender_subaddress: null, own_subaddress: null, receiver_sub_address: null,
      production_mode: 'disabled', is_production_ready: false })
    expect(row.metadata).toMatchObject({ releasedQuarantineReason: QUARANTINE }); expect(row.metadata).not.toHaveProperty('quarantineReason')
    expect(await one<number>("select count(*)::int v from audit_logs where action='ediel.utilts_route_released' and company_id=$1", [GRIDEX])).toBe(1)
    expect((await refusal(db, () => release(db, GRIDEX)))?.message).toBe('ediel_utilts_route_not_quarantined')
  })
  it('that carried the code of an answer can carry the request', async () => {
    await seed(db, `update ediel_route_profiles set message_code='E66',business_code='S02' where id='${PROFILE[GRIDEX]}'`)
    expect(await release(db, GRIDEX)).toMatchObject({ status: 'opened' }); expect(await profileRow(db, GRIDEX)).toMatchObject({ message_code: null, business_code: null })
  })
  it('creates no message, changes no counterparty address and keeps the approved actor test', async () => {
    const outside = () => one(`select jsonb_build_object('m',(select count(*) from ediel_messages),'o',(select count(*) from ediel_outbox),'r',(select jsonb_agg(to_jsonb(r) order by id) from communication_routes r),
      'p',(select jsonb_agg(to_jsonb(p) order by id) from platform_actor_routes p),'t',(select jsonb_agg(to_jsonb(t) order by id) from tenant_counterparty_relations t),
      'c',(select jsonb_agg(to_jsonb(c) order by id) from ediel_certificates c)) v`)
    const before = await outside(); await release(db, GRIDEX)
    expect(await outside()).toEqual(before)
    expect(await decide(db, GRIDEX, { family: 'UTILTS' })).toMatchObject({ status: 'approved' })
    expect(await one<number>('select count(*)::int v from ediel_retest_invalidations')).toBe(0)
  })
  it('keeps the approval also when the sender setting has its own subaddress for PRODAT', async () => {
    await seed(db, `insert into ediel_actor_settings(company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name,sender_subaddress_prodat) values ('${GRIDEX}','production',true,'electricity_supplier','electricity_supplier','54321','54321','Gridex','PRODAT')`)
    expect(await release(db, GRIDEX)).toMatchObject({ status: 'opened' })
    expect(await decide(db, GRIDEX, { family: 'UTILTS' })).toMatchObject({ status: 'approved' })
  })
})

describe('a route that is wrong stays closed with the reason', () => {
  const profile = (set: string) => () => seed(db, `update ediel_route_profiles set ${set} where id='${PROFILE[GRIDEX]}'`)
  const route = (set: string) => () => seed(db, `update communication_routes set ${set} where id='${ROUTE[GRIDEX]}'`)
  const registry = (set: string) => async () => { await seed(db, `update platform_actor_routes set ${set} where id='${REGISTRY_ROUTE}'`); await registerSource(db) }
  it.each<[string, string, () => Promise<unknown>]>([
    ['another address on the route', 'receiver_address_mismatch', route("target_email='annan@motpart.example'")],
    ['another address on the profile', 'receiver_address_mismatch', profile("smtp_to='annan@motpart.example'")],
    ['another receiver', 'receiver_mismatch', profile("receiver_ediel_id='91102'")],
    ['a receiver subaddress', 'receiver_subaddress_present', profile("receiver_sub_address='UTILTS'")],
    ['a subaddress in the registry', 'receiver_subaddress_present', registry("subaddress='UTILTS'")],
    ['a PRODAT reference in the registry', 'registry_application_reference_wrong', registry("application_reference='23-DDQ-PRODAT'")],
    ['a registry route that is no longer verified', 'registry_route_not_verified', registry('is_verified=false')],
    ['a registry route that may not be sent to automatically', 'registry_auto_send_not_allowed', registry('auto_send_allowed=false')],
    ['a registry route changed after the import', 'registry_route_not_verified', () => seed(db, `update platform_actor_routes set communication_address='ny@motpart.example' where id='${REGISTRY_ROUTE}'`)],
    ['no registry route', 'registry_route_not_verified', profile("metadata=metadata-'platform_actor_route_id'")],
    ['an unreadable registry route', 'registry_route_not_verified', profile(`metadata=metadata||'{"platform_actor_route_id":"x"}'`)],
    ['a foreign sender', 'sender_mismatch', profile("sender_ediel_id='99999'")],
    ['a route without TLS', 'transport_security_unverified', profile('tls_required=false')],
    ['a PRODAT code', 'message_code_wrong', profile("message_code='Z03'")],
    ['an inactive route', 'route_settings_wrong', route('is_active=false')],
    ['a receipt route', 'route_shared', route("route_scope='ediel_ack'")],
    ['an ended certificate', 'receiver_certificate_missing', () => seed(db, `update ediel_certificates set valid_to=now()-interval '1 day' where id='${CERTIFICATE[GRIDEX]}'`)],
    ['a revoked certificate', 'receiver_certificate_missing', () => seed(db, `update ediel_certificates set status='revoked' where id='${CERTIFICATE[GRIDEX]}'`)],
    ['an inactive company', 'company_not_active', () => seed(db, `update companies set is_active=false where id='${GRIDEX}'`)],
  ])('%s: %s', async (_name, reason, change) => {
    await change()
    const before = await profileRow(db, GRIDEX), result = await release(db, GRIDEX), after = await profileRow(db, GRIDEX)
    expect(result.status).toBe('held'); expect(result.blockers).toContain(reason)
    expect(after.metadata).toMatchObject({ utiltsRouteBlockers: result.blockers })
    const same = (row: Record<string, unknown>) => ({ ...row, metadata: null, updated_at: null, updated_by: null, route_version: null })
    expect(same(after)).toEqual(same(before))
  })
  it('no certificate, and it opens when one has been checked', async () => {
    expect(await release(db, GRIDEX, { certificate: null })).toEqual({ status: 'held', blockers: ['receiver_certificate_missing'] })
    expect((await profileRow(db, GRIDEX)).metadata).toMatchObject({ receiver_certificate_status: 'blocked', receiver_certificate_problem: 'missing' })
    expect(await release(db, GRIDEX)).toMatchObject({ status: 'opened' })
  })
  it('a route changed after it was read is not judged', async () => {
    expect(await release(db, GRIDEX, { version: 99 })).toMatchObject({ status: 'changed' }); expect(await profileRow(db, GRIDEX)).toMatchObject({ is_enabled: false })
  })
  it('only a platform administrator can try', async () => {
    expect((await refusal(db, () => release(db, GRIDEX, { by: OUTSIDER })))?.code).toBe('42501')
    for (const role of ['anon', 'authenticated']) expect(await one<boolean>("select has_function_privilege($1,'public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text)','execute') v", [role])).toBe(false)
  })
})

describe('two companies with the same transport agent', () => {
  it('each is judged by its own actor test', async () => {
    expect(await release(db, CLIENT_A)).toMatchObject({ status: 'opened' })
    expect(await release(db, CLIENT_B)).toEqual({ status: 'held', blockers: ['actor_test_not_approved'] })
    expect(await profileRow(db, CLIENT_B)).toMatchObject({ is_enabled: false, application_reference: '23-DDQ-PRODAT' })
  })
  it("the route keeps the company's own id as sender, and the agent's id on a route is refused", async () => {
    await release(db, CLIENT_A)
    expect(await profileRow(db, CLIENT_A)).toMatchObject({ is_enabled: true, sender_ediel_id: '11001', own_ediel_id: '11001' }); expect((await profileRow(db, CLIENT_B)).sender_ediel_id).toBe('11002')
    expect(await decide(db, CLIENT_A, { family: 'UTILTS' })).toMatchObject({ status: 'approved' })
    await approveFully(db, [CLIENT_B], 'UTILTS'); await seed(db, `update ediel_route_profiles set sender_ediel_id='54321' where id='${PROFILE[CLIENT_B]}'`)
    expect((await release(db, CLIENT_B)).blockers).toContain('sender_mismatch')
  })
  it('in a live company the route is opened, but its own subaddress is not changed', async () => {
    await live(CLIENT_A); await live(GRIDEX); expect(await release(db, GRIDEX)).toMatchObject({ status: 'opened' })
    await seed(db, `update ediel_route_profiles set sender_subaddress='X' where id='${PROFILE[CLIENT_A]}'`)
    expect(await release(db, CLIENT_A)).toEqual({ status: 'held', blockers: ['sender_change_requires_new_approval'] }); expect(await profileRow(db, CLIENT_A)).toMatchObject({ sender_subaddress: 'X', is_enabled: false })
  })
  it("one company cannot use another company's route or certificate", async () => {
    expect((await refusal(db, () => release(db, CLIENT_A, { profile: PROFILE[CLIENT_B] })))?.message).toBe('ediel_utilts_route_not_quarantined')
    expect(await release(db, CLIENT_A, { certificate: CERTIFICATE[CLIENT_B] })).toEqual({ status: 'held', blockers: ['receiver_certificate_missing'] })
  })
  it('an agent without an unambiguous id stops the release', async () => {
    await seed(db, `insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values ('${uid(705)}','${uid(21)}','EdielId','54322',true)`)
    const result = await release(db, CLIENT_A); expect(result.status).toBe('held')
  })
})

describe('a route created from the registry', () => {
  const VIEW = 'public.gridex_company_route_readiness_v'
  async function materialize(company: string, family = 'UTILTS') {
    await seed(db, `insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name,sender_subaddress) values ('${uid(740)}','${company}','production',true,'electricity_supplier','electricity_supplier','${EDIEL_ID[company]}','${EDIEL_ID[company]}','Bolag','GENERELL') on conflict do nothing;
      insert into grid_owners(id,owner_code,name,ediel_id,platform_market_actor_id,environment,is_active) values ('${uid(741)}','SYN','Syntetiskt nät','${NETWORK}','${NETWORK_ACTOR}','production',true) on conflict do nothing;
      update communication_routes set grid_owner_id='${uid(741)}',auth_config='{"platform_actor_route_id":"${REGISTRY_ROUTE}"}' where id='${ROUTE[company]}'`)
    // The readiness view, with one row that waits to be created.
    const columns = await db.query<{ n: string; t: string }>(`select attname n,format_type(atttypid,atttypmod) t from pg_attribute where attrelid='${VIEW}'::regclass and attnum>0`)
    const values: Record<string, string> = { company_id: company, sender_settings_id: uid(740), platform_actor_route_id: REGISTRY_ROUTE, grid_owner_id: uid(741), grid_owner_name: 'Syntetiskt nät', grid_owner_ediel_id: NETWORK,
      environment: 'production', message_family: family, production_send_lock_status: 'locked', operational_route_ready: 'false', platform_route_ready: 'true', blocker_code: 'platform_route_exists_but_not_materialized' }
    await db.exec(`alter view ${VIEW} rename to readiness_original; create table ${VIEW} as select ${columns.rows.map(({ n, t }) => `${values[n] === undefined ? 'null' : `'${values[n]}'`}::${t} as ${n}`).join(',')}`)
    await db.query('select * from public.gridex_materialize_company_operational_routes($1,$2,$3,$4,$5,null,false)', [company, 'production', family, uid(741), REGISTRY_ROUTE])
    return (await db.query<Record<string, unknown>>('select * from ediel_route_profiles where company_id=$1 order by created_at desc, id', [company])).rows
  }
  it('has no reference and no subaddress for UTILTS', async () => {
    await seed(db, `delete from ediel_route_profiles where company_id='${CLIENT_A}'; delete from communication_routes where company_id='${CLIENT_A}'`)
    const rows = await materialize(CLIENT_A)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ message_family: 'UTILTS', application_reference: null, sender_sub_address: null, sender_subaddress: null, own_subaddress: null, encryption_mode: 'smime', receiver_ediel_id: NETWORK, sender_ediel_id: '11001' })
  })
  it('never opens a quarantined route', async () => {
    const rows = await materialize(GRIDEX)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: PROFILE[GRIDEX], updated_at: expect.anything(), application_reference: null, is_enabled: false, metadata: { quarantineReason: QUARANTINE } })
  })
  it('keeps the company as sender and the route open', async () => {
    await release(db, CLIENT_A); await materialize(CLIENT_A)
    expect(await profileRow(db, CLIENT_A)).toMatchObject({ sender_ediel_id: '11001', own_ediel_id: '11001', sender_subaddress: null, is_enabled: true, application_reference: null })
  })
})

describe('the registry source at dispatch', () => {
  const dispatch = (application: string | null) => one<{ selectedApplicationReference: string }>('select gridex_registry_import.dispatch_source_v1($1,$2,$3,$4,$5,$6) v', [GRIDEX, ROUTE[GRIDEX], PROFILE[GRIDEX], 'production', 'UTILTS', application])
  it('accepts exactly the references a supplier or an ESCO can request, as in the rulebook', async () => {
    await release(db, GRIDEX)
    const own = [...UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES.E66, ...UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES.S02].filter(value => /^23-(DDQ|DGI)-/.test(value))
    for (const reference of Object.values(UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES).flat()) {
      if (own.includes(reference)) expect((await dispatch(reference)).selectedApplicationReference).toBe(reference)
      else expect((await refusal(db, () => dispatch(reference)))?.message, reference).toBe('ediel_registry_route_dispatch_source_mismatch')
    }
    for (const wrong of ['23-DDQ-PRODAT', '23-DDQ-UTILTS', null]) expect((await refusal(db, () => dispatch(wrong)))?.message).toBe(wrong ? 'ediel_registry_route_dispatch_source_mismatch' : undefined)
  })
  it('a reference on the route still binds', async () => {
    await release(db, GRIDEX); await seed(db, `update ediel_route_profiles set application_reference='23-DDQ-E66-S' where id='${PROFILE[GRIDEX]}'`)
    expect((await dispatch('23-DDQ-E66-S')).selectedApplicationReference).toBe('23-DDQ-E66-S')
    expect((await refusal(db, () => dispatch('23-DDQ-E66-T')))?.message).toBe('ediel_registry_route_dispatch_source_mismatch')
  })
})
