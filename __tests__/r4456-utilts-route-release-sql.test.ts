// r4456: TR.07, TR.09, TR.11, NY.54, NY.68, U-02, V55-BESLUT-UTILTS-SMIME
// Vägen ut ur karantänen för UTILTS-rutter, mot hela databasschemat. Alla id och adresser är påhittade. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { approveFully, begin, CLIENT_A, CLIENT_B, decide, EDIEL_ID, GRIDEX, OUTSIDER, PLATFORM_ADMIN, refusal, rollback, seed, SHARED_ADDRESS, uid } from './helpers/newBusinessGateDatabase'
import { CERTIFICATE, createQuarantineDatabase, NETWORK, NETWORK_ACTOR, NETWORK_ADDRESS, OWNER, PROFILE, profileRow, QUARANTINE, registerSource, registerVerifiedNetwork, REGISTRY_ROUTE, release, ROUTE } from './helpers/quarantinedUtiltsRoutes'
import { beforeNetworkTransport, materializer, prepareNetworkTransport } from './helpers/utiltsRouteTransportMigration'

let db: PGlite
beforeAll(async () => { db = await createQuarantineDatabase(); await prepareNetworkTransport(db) }, 300_000)
afterAll(() => db?.close())
beforeEach(() => begin(db))
afterEach(() => rollback(db))
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0].v
const mappings = async (company: string) => (await db.query<Record<string, unknown>>(
  'select * from public.company_market_party_routes where company_id=$1 order by id', [company])).rows
const addMapping = (company: string, id: number, code: string | null = null) => db.query(
  `insert into public.company_market_party_routes(id,company_id,market_party_id,platform_actor_route_id,communication_route_id,
      route_profile_id,environment,message_family,message_code,active) values($1,$2,$3,$4,$5,$6,'production','UTILTS',$7,true)`,
  [uid(id),company,NETWORK_ACTOR,REGISTRY_ROUTE,ROUTE[company],PROFILE[company],code])
const live = (company: string) => seed(db, `insert into ediel_production_state(company_id,state) values ('${company}','live') on conflict (company_id) do update set state='live'`)
const requireE73 = async () => {
  await seed(db, `update platform_actor_routes set metadata=metadata||'{"message_code":"E73"}' where id='${REGISTRY_ROUTE}'`)
  await registerSource(db, true)
}
const readiness = () => one(`select to_jsonb(v) v from public.gridex_company_route_readiness_v v
  where company_id=$1 and platform_actor_route_id=$2 and grid_owner_id=$3 and sender_settings_id=$4`, [CLIENT_A, REGISTRY_ROUTE, OWNER, uid(740)])

describe('the migration', () => {
  it.each(['anon', 'authenticated', 'service_role'])('keeps mailbox resolution private for %s', async role => {
    expect(await one("select has_function_privilege($1,'gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(uuid,uuid)','execute') v", [role])).toBe(false)
  })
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
      update communication_routes set grid_owner_id='${uid(741)}',auth_config='{"platform_actor_route_id":"${REGISTRY_ROUTE}"}' where grid_owner_id is null and route_scope<>'ediel_ack' and id='${ROUTE[company]}'`)
    // The readiness view, with one row that waits to be created.
    const columns = await db.query<{ n: string; t: string }>(`select attname n,format_type(atttypid,atttypmod) t from pg_attribute where attrelid='${VIEW}'::regclass and attnum>0`)
    const values: Record<string, string> = { company_id: company, sender_settings_id: uid(740), platform_actor_route_id: REGISTRY_ROUTE, grid_owner_id: uid(741), grid_owner_name: 'Syntetiskt nät', grid_owner_ediel_id: NETWORK,
      environment: 'production', message_family: family, production_send_lock_status: 'locked', operational_route_ready: 'false', platform_route_ready: 'true', blocker_code: 'platform_route_exists_but_not_materialized' }
    await db.exec(`alter view ${VIEW} rename to readiness_original; create table ${VIEW} as select ${columns.rows.map(({ n, t }) => `${values[n] === undefined ? 'null' : `'${values[n]}'`}::${t} as ${n}`).join(',')}`)
    await db.query('select * from public.gridex_materialize_company_operational_routes($1,$2,$3,$4,$5,null,false)', [company, 'production', family, uid(741), REGISTRY_ROUTE])
    return (await db.query<Record<string, unknown>>('select * from ediel_route_profiles where company_id=$1 order by created_at desc, id', [company])).rows
  }
  describe('20270102212000 before the network transport change', () => {
    beforeEach(async () => {
      const current = await one<string>('select pg_get_functiondef($1::regprocedure) v', [materializer])
      await db.exec(beforeNetworkTransport(current))
    })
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

  it('creates a TLS profile only for a verified current grid owner and awaits production approval', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `delete from ediel_route_profiles where company_id='${CLIENT_A}'; delete from communication_routes where company_id='${CLIENT_A}'`)
    const rows = await materialize(CLIENT_A)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ company_id: CLIENT_A, sender_ediel_id: EDIEL_ID[CLIENT_A], receiver_ediel_id: NETWORK,
      mailbox: SHARED_ADDRESS, mailbox_id: uid(41), is_production_route: true,
      smtp_to: NETWORK_ADDRESS, receiver_email: NETWORK_ADDRESS, application_reference: null, sender_subaddress: null,
      metadata: { receiver_subaddress_status: 'not_required_confirmed' },
      encryption_mode: 'none', signing_mode: 'none', tls_required: true, transport_security_mode: 'unencrypted',
      certificate_required: false, receiver_certificate_id: null, certificate_id: null, allow_unencrypted_production: false,
      production_mode: 'disabled', is_production_ready: false })
  })
  it('creates a separate E73 profile beside a registered receipt and keeps the receipt intact', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update communication_routes set route_scope='ediel_ack',grid_owner_id=null,
        market_party_role=null,route_group=null,auth_config='{"platform_actor_route_id":"${REGISTRY_ROUTE}","replyFamily":"UTILTS"}'
        where id='${ROUTE[CLIENT_A]}';
      update ediel_route_profiles set message_family='EDIEL_ACK',application_reference=null,is_enabled=true,
        metadata='{"platform_actor_route_id":"${REGISTRY_ROUTE}","replyFamily":"UTILTS","materialized_from":"ediel_reply_routes"}'
        where id='${PROFILE[CLIENT_A]}'`)
    const receipt = () => one('select jsonb_build_array(to_jsonb(p),to_jsonb(r)) v from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id where p.id=$1', [PROFILE[CLIENT_A]])
    const before = await receipt()
    const rows = await materialize(CLIENT_A)
    expect(await receipt()).toEqual(before)
    expect(rows).toHaveLength(2)
    const business = rows.find(row => row.message_family === 'UTILTS')
    expect(business).toMatchObject({ tls_required: true, is_production_ready: false, production_mode: 'disabled', encryption_mode: 'none',
      metadata: { receiver_subaddress_status: 'not_required_confirmed' } })
    expect(await mappings(CLIENT_A)).toMatchObject([{ active: true, message_family: 'UTILTS', route_profile_id: business?.id,
      communication_route_id: business?.communication_route_id, platform_actor_route_id: REGISTRY_ROUTE, market_party_id: NETWORK_ACTOR }])
  })
  const pending = async (extra = '') => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update communication_routes set auth_config=auth_config||'{"materialized_from":"gridex_materialize_company_operational_routes"}'
        where id='${ROUTE[CLIENT_A]}';
      update ediel_route_profiles set is_enabled=true,application_reference=null,${extra}
        metadata=(metadata-'quarantineReason')||'{"platform_market_actor_id":"${NETWORK_ACTOR}","sender_settings_id":"${uid(740)}"}'
        where id='${PROFILE[CLIENT_A]}'`)
  }
  it('repairs only a missing link of an active automatic profile awaiting approval', async () => {
    await pending(`mailbox='${SHARED_ADDRESS}',mailbox_id='${uid(41)}',is_production_route=true,actor_setting_id='${uid(740)}',
      smtp_to='${NETWORK_ADDRESS}',receiver_email='${NETWORK_ADDRESS}',transport_security_mode='unencrypted',`)
    const before = await profileRow(db, CLIENT_A)
    expect(await materialize(CLIENT_A)).toEqual([before])
    expect(await mappings(CLIENT_A)).toMatchObject([{ communication_route_id: ROUTE[CLIENT_A], route_profile_id: PROFILE[CLIENT_A],
      market_party_id: NETWORK_ACTOR, platform_actor_route_id: REGISTRY_ROUTE, environment: 'production', message_family: 'UTILTS', active: true }])
  })
  it('normalizes the verified sender address when only its capitalization differs', async () => {
    await pending(`mailbox='${SHARED_ADDRESS.toUpperCase()}',mailbox_id='${uid(41)}',is_production_route=true,actor_setting_id='${uid(740)}',
      smtp_to='${NETWORK_ADDRESS}',receiver_email='${NETWORK_ADDRESS}',transport_security_mode='unencrypted',`)
    expect(await materialize(CLIENT_A)).toMatchObject([{ mailbox: SHARED_ADDRESS, mailbox_id: uid(41) }])
    expect(await mappings(CLIENT_A)).toHaveLength(1)
  })
  it('does not complete a pending link that records a different actor setting', async () => {
    await pending()
    await seed(db, `update ediel_route_profiles set metadata=metadata||'{"actor_setting_id":"${uid(739)}"}' where id='${PROFILE[CLIENT_A]}'`)
    const before = await profileRow(db, CLIENT_A)
    expect(await materialize(CLIENT_A)).toEqual([before])
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it.each([false, true])('fills only missing details on the same pending automatic route, live=%s', async active => {
    await pending()
    if (active) await live(CLIENT_A)
    const before = await profileRow(db, CLIENT_A)
    const other = await profileRow(db, CLIENT_B)
    const rows = await materialize(CLIENT_A)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ ...before, updated_at: expect.anything(), route_version: expect.any(Number),
      mailbox: SHARED_ADDRESS, mailbox_id: active ? null : uid(41), is_production_route: true, actor_setting_id: uid(740),
      smtp_to: NETWORK_ADDRESS, receiver_email: NETWORK_ADDRESS, transport_security_mode: 'unencrypted' })
    expect(await mappings(CLIENT_A)).toMatchObject([{ communication_route_id: ROUTE[CLIENT_A], route_profile_id: PROFILE[CLIENT_A], active: true }])
    expect(await profileRow(db, CLIENT_B)).toEqual(other)
  })
  it.each(["mailbox='other@example.invalid'", `mailbox_id='${uid(42)}'`, 'is_production_route=false'])('never changes the pending route with %s', async changed => {
    await pending(`${changed},`)
    const before = await profileRow(db, CLIENT_A)
    expect(await materialize(CLIENT_A)).toEqual([before])
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it.each(["application_reference='23-DGI-E66-S'", "metadata=metadata-'subaddress_status'",
    `metadata=metadata||'{"requires_certificate":true}'`, `metadata=metadata||'{"requiresCertificate":"yes"}'`,
    `metadata=metadata||'{"certificate_required":false,"requires_certificate":"1"}'`,
    `metadata=metadata||'{"blank_subaddress_requires_review":true}'`])('requires explicit proof for the address and reference %s', async change => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `delete from ediel_route_profiles where company_id='${CLIENT_A}'; delete from communication_routes where company_id='${CLIENT_A}';
      update platform_actor_routes set ${change} where id='${REGISTRY_ROUTE}'`)
    await registerSource(db, true)
    expect(await materialize(CLIENT_A)).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it('refuses to create a new profile when the source has no grid-owner role', async () => {
    await seed(db, `delete from ediel_route_profiles where company_id='${CLIENT_A}'; delete from communication_routes where company_id='${CLIENT_A}'`)
    expect(await materialize(CLIENT_A)).toEqual([])
    expect(await one('select count(*)::int v from communication_routes where company_id=$1', [CLIENT_A])).toBe(0)
  })
  it('leaves quarantine intact and never reactivates a disabled channel', async () => {
    await registerVerifiedNetwork(db, GRIDEX)
    await seed(db, `update communication_routes set is_active=false where id='${ROUTE[GRIDEX]}'`)
    const before = await profileRow(db, GRIDEX)
    expect(await materialize(GRIDEX)).toEqual([before])
    expect(await one('select is_active v from communication_routes where id=$1', [ROUTE[GRIDEX]])).toBe(false)
  })
})

describe('stored sender and register code through the real readiness view', () => {
  const create = async (code: string | null = null) => (await db.query<Record<string, unknown>>(
    'select * from public.gridex_materialize_company_operational_routes($1,$2,$3,$4,$5,$6,false)',
    [CLIENT_A, 'production', 'UTILTS', OWNER, REGISTRY_ROUTE, code])).rows
  const anotherRole = () => seed(db, `insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,
      actor_name,production_send_lock_enabled,first_production_send_approved)
    values ('${uid(739)}','${CLIENT_A}','production',true,'energy_service_company','energy_service_company','66001','66001','Annan roll',false,true)`)
  beforeEach(async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `delete from ediel_route_profiles where company_id='${CLIENT_A}';
      delete from communication_routes where company_id='${CLIENT_A}';
      update ediel_actor_settings set application_reference='23-DDQ-PRODAT',default_application_reference='23-DDQ-PRODAT'
       where id='${uid(740)}'`)
  })
  it.each([null, 'E73'])('prepares %s once without touching either Z01 record', async code => {
    if (code) await requireE73()
    await seed(db, `insert into outbound_requests(id,company_id,customer_id,grid_owner_id,request_type,status)
       values ('${uid(871)}','${CLIENT_A}','${uid(870)}','${OWNER}','customer_masterdata','queued');
      insert into customer_info_requests(id,company_id,customer_id,grid_owner_id,status,blocker_code)
       values ('${uid(872)}','${CLIENT_A}','${uid(870)}','${OWNER}','route_missing','operational_route_missing')`)
    const z01 = () => one(`select jsonb_build_array(to_jsonb(o),to_jsonb(c)) v from outbound_requests o,customer_info_requests c
      where o.id=$1 and c.id=$2`, [uid(871),uid(872)])
    const before = await z01()
    expect(await create(code === null ? 'E73' : null)).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
    const result = await create(code)
    expect(result).toMatchObject([{ result_status: 'materialized', message_code: code,
      repaired_outbound_count: 0, repaired_customer_info_count: 0 }])
    expect(await z01()).toEqual(before)
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      actor_setting_id: uid(740), company_id: CLIENT_A, sender_ediel_id: EDIEL_ID[CLIENT_A], application_reference: null,
      message_code: code, environment: 'production', tls_required: true, certificate_required: false, default_test_flag: 0,
      security_policy_status: 'not_checked', production_mode: 'disabled', is_production_ready: false,
      metadata: { sender_settings_id: uid(740), receiver_subaddress_status: 'not_required_confirmed' },
    })
    expect(await mappings(CLIENT_A)).toMatchObject([{ message_code: code, active: true, route_profile_id: result[0].ediel_route_profile_id }])
    expect(await readiness()).toMatchObject({ operational_route_ready: true, message_code: code, ediel_route_profile_id: result[0].ediel_route_profile_id })
    expect(await create(code)).toEqual([])
    expect(await z01()).toEqual(before)
  })
  it('uses the exact company mailbox ahead of a different shared address, never an address from another tenant', async () => {
    await seed(db, `insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox)
      values ('${uid(42)}','${CLIENT_A}','production','Egen','A@example.invalid',true,false),
             ('${uid(43)}','${CLIENT_B}','production','Annan','a@example.invalid',true,false);
      update companies set production_mailbox='a@example.invalid',ediel_shared_transport_mode='company_specific_mailbox'
        where id='${CLIENT_A}';
      update ediel_actor_settings set mailbox='A@example.invalid' where id='${uid(740)}'`)
    const result = await create()
    expect(result).toMatchObject([{ result_status: 'materialized' }])
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      mailbox: 'a@example.invalid', mailbox_id: uid(42), is_production_route: true, is_production_ready: false,
    })
  })
  it('binds the shared address without adding a new company-owned mailbox id in live mode', async () => {
    await live(CLIENT_A)
    const result = await create()
    expect(result).toMatchObject([{ result_status: 'materialized' }])
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      mailbox: SHARED_ADDRESS, mailbox_id: null, is_production_route: true, is_production_ready: false, production_mode: 'disabled',
    })
  })
  it.each([
    "update ediel_mailboxes set is_active=false",
    "update ediel_mailboxes set is_shared_platform_mailbox=false",
    `update ediel_mailboxes set company_id='${CLIENT_B}'`,
    "update ediel_mailboxes set environment='test'",
    "update ediel_mailboxes set email_address='invalid'",
    `update ediel_mailboxes set email_address='${NETWORK_ADDRESS}'`,
    `update ediel_actor_settings set mailbox='other@example.invalid' where company_id='${CLIENT_A}'`,
    `update companies set production_mailbox='other@example.invalid' where id='${CLIENT_A}'`,
    `update companies set ediel_shared_transport_mode='disabled' where id='${CLIENT_A}'`,
    `update companies set ediel_shared_transport_mode='company_specific_mailbox' where id='${CLIENT_A}'`,
    ...[SHARED_ADDRESS.toUpperCase(), 'other@example.invalid'].map(address =>
      `insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox)
        values ('${uid(42)}',null,'production','Dubblett','${address}',true,true)`),
  ])('refuses to materialize without a unique eligible mailbox, %s', async change => {
    await seed(db, change)
    expect(await create()).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
    expect(await one('select count(*)::int v from communication_routes where company_id=$1', [CLIENT_A])).toBe(0)
  })
  it('binds a generic route to the supplier when the company also has the energy service role', async () => {
    await anotherRole()
    const result = await create()
    expect(result).toMatchObject([{ result_status: 'materialized', details: { production_send_lock_status: 'locked', send_ready: false } }])
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      actor_setting_id: uid(740), sender_ediel_id: EDIEL_ID[CLIENT_A],
    })
    expect(await mappings(CLIENT_A)).toHaveLength(1)
  })
  it('binds DDQ to the supplier only', async () => {
    await anotherRole()
    await seed(db, `update platform_actor_routes set application_reference='23-DDQ-E66-T' where id='${REGISTRY_ROUTE}'`)
    await registerSource(db, true)
    const result = await create()
    expect(result).toMatchObject([{ result_status: 'materialized', details: { production_send_lock_status: 'locked', send_ready: false } }])
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      actor_setting_id: uid(740), sender_ediel_id: EDIEL_ID[CLIENT_A], application_reference: '23-DDQ-E66-T',
    })
    expect(await readiness()).toMatchObject({ operational_route_ready: true, sender_settings_id: uid(740) })
  })
  it.each(["role='energy_service_company'", "environment='test'", 'valid_to=current_date-1', 'valid_from=current_date+1',
    "actor_ediel_id='54321'", "actor_ediel_id='54321',ediel_id='54321'", 'is_active=false'])('refuses a sender with %s', async change => {
    if (change === "actor_ediel_id='54321'") {
      // 79194 stoppar motstridiga id redan vid skrivning. Prova även vägens
      // egen spärr med ett äldre aktörskort där bara actor_ediel_id finns.
      const error = await refusal(db, () => seed(db, `update ediel_actor_settings set ${change} where id='${uid(740)}'`))
      expect(error).toMatchObject({ code: '23514', constraint: 'ediel_active_production_id_consistent' })
      await seed(db, `update ediel_actor_settings set ediel_id=null where id='${uid(740)}'`)
    }
    await seed(db, `update ediel_actor_settings set ${change} where id='${uid(740)}'`)
    expect(await create()).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
    expect(await one('select count(*)::int v from communication_routes where company_id=$1', [CLIENT_A])).toBe(0)
  })
  it('refuses a missing canonical binding, even for an active sender', async () => {
    await seed(db, `delete from canonical_ediel_profile_identities where company_id='${CLIENT_A}'`)
    expect(await create()).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it('selects the confirmed energy service role for DGI', async () => {
    await seed(db, `update ediel_actor_settings set actor_role='energy_service_company',role='energy_service_company' where id='${uid(740)}';
      update canonical_ediel_profile_identities set actor_role='energy_service_company' where profile_id='${uid(740)}';
      update tenant_actor_roles set role_code='energy_service_company' where company_id='${CLIENT_A}';
      update tenant_counterparty_relations set mandate_roles=array['energy_service_company'] where company_id='${CLIENT_A}';
      update platform_actor_routes set application_reference='23-DGI-E66-T' where id='${REGISTRY_ROUTE}'`)
    await registerSource(db, true)
    const result = await create()
    expect(result).toMatchObject([{ result_status: 'materialized' }])
    expect(await one('select to_jsonb(p) v from ediel_route_profiles p where p.id=$1', [result[0].ediel_route_profile_id])).toMatchObject({
      actor_setting_id: uid(740), sender_ediel_id: EDIEL_ID[CLIENT_A], application_reference: '23-DGI-E66-T',
      security_policy_status: 'not_checked', production_mode: 'disabled', is_production_ready: false,
    })
  })
  it('does not use a supplier setting for DGI', async () => {
    await seed(db, `update platform_actor_routes set application_reference='23-DGI-E66-T' where id='${REGISTRY_ROUTE}'`)
    await registerSource(db, true)
    expect(await create()).toEqual([])
    expect(await mappings(CLIENT_A)).toEqual([])
  })
})

describe('release of verified EL routes without a bilateral agreement', () => {
  const tryRoute = (company: string) => one<{ status: string; blockers: string[] }>(
    'select public.ediel_release_utilts_route_v1($1,$2,id,route_version,null,null) v from ediel_route_profiles where id=$3',
    [PLATFORM_ADMIN, company, PROFILE[company]])

  it.each([GRIDEX, CLIENT_A])('binds only the verified route of %s, leaving dispatch disabled', async company => {
    await registerVerifiedNetwork(db, company)
    const other = await profileRow(db, CLIENT_B)
    expect(await tryRoute(company)).toEqual({ status: 'opened', blockers: [] })
    expect(await profileRow(db, company)).toMatchObject({ company_id: company, sender_ediel_id: EDIEL_ID[company],
      mailbox: SHARED_ADDRESS, mailbox_id: uid(41), is_production_route: true,
      receiver_ediel_id: NETWORK, smtp_to: NETWORK_ADDRESS, receiver_email: NETWORK_ADDRESS, message_family: 'UTILTS',
      is_enabled: true, application_reference: null, encryption_mode: 'none', tls_required: true, transport_security_mode: 'unencrypted',
      certificate_required: false, receiver_certificate_id: null, certificate_id: null, allow_unencrypted_production: false,
      production_mode: 'disabled', is_production_ready: false, metadata: { releasedQuarantineReason: QUARANTINE } })
    expect(await profileRow(db, CLIENT_B)).toEqual(other)
    expect(await mappings(company)).toMatchObject([{ communication_route_id: ROUTE[company], route_profile_id: PROFILE[company],
      market_party_id: NETWORK_ACTOR, platform_actor_route_id: REGISTRY_ROUTE, environment: 'production', message_family: 'UTILTS', active: true }])
    expect(await one('select count(*)::int v from ediel_messages')).toBe(0)
    expect(await one('select count(*)::int v from ediel_outbox')).toBe(0)
  })
  it.each([null, uid(41)])('preserves the approved mailbox id %s at release for a live company', async id => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await live(CLIENT_A)
    if (id) await seed(db, `update ediel_route_profiles set mailbox_id='${id}' where id='${PROFILE[CLIENT_A]}'`)
    expect(await tryRoute(CLIENT_A)).toEqual({ status: 'opened', blockers: [] })
    expect(await profileRow(db, CLIENT_A)).toMatchObject({ mailbox: SHARED_ADDRESS, mailbox_id: id,
      is_production_route: true, production_mode: 'disabled', is_production_ready: false })
  })
  it.each([
    `update ediel_mailboxes set company_id='${CLIENT_B}'`,
    `update ediel_mailboxes set is_active=false`,
    `insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox)
       values ('${uid(42)}','${CLIENT_A}','production','Dubblett','${SHARED_ADDRESS}',true,false)`,
    `update ediel_route_profiles set mailbox_id='${uid(42)}' where id='${PROFILE[CLIENT_A]}'`,
    `update ediel_route_profiles set mailbox='other@example.invalid' where id='${PROFILE[CLIENT_A]}'`,
    `update ediel_route_profiles set is_production_route=false where id='${PROFILE[CLIENT_A]}'`,
  ])('preserves quarantine on conflicting mailbox or production flag, %s', async change => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, change)
    const before = await profileRow(db, CLIENT_A)
    expect((await tryRoute(CLIENT_A)).status).toBe('held')
    expect(await profileRow(db, CLIENT_A)).toMatchObject({
      mailbox_id: before.mailbox_id, mailbox: before.mailbox, is_production_route: before.is_production_route, is_enabled: false,
      metadata: { quarantineReason: QUARANTINE } })
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it('keeps one exact existing link and needs no metadata on that row', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await requireE73()
    await addMapping(CLIENT_A, 850, 'E73')
    const before = await mappings(CLIENT_A)
    expect(await tryRoute(CLIENT_A)).toEqual({ status: 'opened', blockers: [] })
    expect(await mappings(CLIENT_A)).toEqual(before)
  })
  it.each([null, 'E73'])('uses register code %s on a missing link independently of the profile code', async code => {
    await registerVerifiedNetwork(db, CLIENT_A)
    if (code) await requireE73()
    else await seed(db, `update ediel_route_profiles set message_code='E73' where id='${PROFILE[CLIENT_A]}'`)
    expect(await tryRoute(CLIENT_A)).toEqual({ status: 'opened', blockers: [] })
    expect(await mappings(CLIENT_A)).toMatchObject([{ message_code: code, active: true, route_profile_id: PROFILE[CLIENT_A] }])
    expect(await readiness()).toMatchObject({ operational_route_ready: true, message_code: code, ediel_route_profile_id: PROFILE[CLIENT_A] })
    expect(await profileRow(db, CLIENT_A)).toMatchObject({ actor_setting_id: uid(740), metadata: { sender_settings_id: uid(740) } })
  })
  it.each([null, 'E73'])('never opens against a link that is missing in the view for register code %s', async code => {
    await registerVerifiedNetwork(db, CLIENT_A)
    if (code) await requireE73()
    await addMapping(CLIENT_A, 850, code === null ? 'E73' : null)
    const before = await mappings(CLIENT_A)
    expect(await readiness()).toMatchObject({ company_market_party_route_id: null, operational_route_ready: false })
    expect((await tryRoute(CLIENT_A)).blockers).toContain('registry_route_not_verified')
    expect(await mappings(CLIENT_A)).toEqual(before)
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
  })
  it('respects the effective code read from link metadata by the view', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await addMapping(CLIENT_A, 850)
    await seed(db, `update company_market_party_routes set metadata='{"message_code":"E73"}' where id='${uid(850)}'`)
    expect(await readiness()).toMatchObject({ company_market_party_route_id: null })
    expect((await tryRoute(CLIENT_A)).status).toBe('held')
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
  })
  it.each(['sender_settings_id','actor_setting_id'])('does not reassign an existing sender via %s, even with a valid current role', async key => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update ediel_route_profiles set metadata=metadata||'{"${key}":"${uid(739)}"}' where id='${PROFILE[CLIENT_A]}'`)
    expect((await tryRoute(CLIENT_A)).blockers).toContain('sender_identity_unresolved')
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it('refuses to infer a missing link on a manual route', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update ediel_route_profiles set metadata=metadata-'materialized_from' where id='${PROFILE[CLIENT_A]}'`)
    expect((await tryRoute(CLIENT_A)).status).toBe('held')
    expect(await mappings(CLIENT_A)).toEqual([])
  })
  it('keeps both rows intact and holds the route if generic and E73 mappings coexist', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await addMapping(CLIENT_A, 850)
    await addMapping(CLIENT_A, 851, 'E73')
    const before = await mappings(CLIENT_A)
    expect((await tryRoute(CLIENT_A)).status).toBe('held')
    expect(await mappings(CLIENT_A)).toEqual(before)
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
  })
  it.each(['active=false', "message_code='ERR'", "environment='test'", "message_family='PRODAT'",
    `communication_route_id='${ROUTE[CLIENT_B]}'`, `route_profile_id='${PROFILE[CLIENT_B]}'`,
    `platform_actor_route_id='${uid(852)}'`, `market_party_id='${uid(853)}'`])('never rewires a conflicting mapping with %s', async change => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await addMapping(CLIENT_A, 850)
    await seed(db, `update company_market_party_routes set ${change} where id='${uid(850)}'`)
    const before = await mappings(CLIENT_A)
    expect((await tryRoute(CLIENT_A)).status).toBe('held')
    expect(await mappings(CLIENT_A)).toEqual(before)
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
  })
  it('never counts or changes another company’s link for the same recipient', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await addMapping(CLIENT_B, 850)
    const other = await mappings(CLIENT_B)
    expect((await tryRoute(CLIENT_A)).status).toBe('opened')
    expect(await mappings(CLIENT_B)).toEqual(other)
    expect(await mappings(CLIENT_A)).toMatchObject([{ active: true, route_profile_id: PROFILE[CLIENT_A] }])
  })
  it('keeps the exact registered application when supplied', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update platform_actor_routes set application_reference='23-DDQ-E66-T' where id='${REGISTRY_ROUTE}'`)
    await registerSource(db, true)
    expect((await tryRoute(CLIENT_A)).status).toBe('opened')
    expect((await profileRow(db, CLIENT_A)).application_reference).toBe('23-DDQ-E66-T')
  })
  it.each(['tls_required=false', "signing_mode='smime'", "encryption_mode='smime'", 'certificate_required=true',
    "transport_security_mode='needs_verification'", "receiver_email='annan@motpart.example'", 'default_test_flag=1',
    "receiver_sub_address='EL'", "business_code='ERR'", "application_reference='23-DGI-E66-S'", "sender_ediel_id='99999'"])('holds a conflicting profile with %s', async change => {
    await registerVerifiedNetwork(db, GRIDEX)
    await seed(db, `update ediel_route_profiles set ${change} where id='${PROFILE[GRIDEX]}'`)
    const before = await profileRow(db, GRIDEX)
    expect((await tryRoute(GRIDEX)).status).toBe('held')
    const after = await profileRow(db, GRIDEX)
    expect(after).toMatchObject({ is_enabled: false, metadata: { quarantineReason: QUARANTINE },
      encryption_mode: before.encryption_mode, receiver_email: before.receiver_email, tls_required: before.tls_required })
  })
  it.each(['manual_review_required=true', 'is_active=false', 'not_seen_in_latest_import=true', 'utilts_ready_for_metering_flow=false'])('respects %s on the owner', async change => {
    await registerVerifiedNetwork(db, GRIDEX)
    await seed(db, `update grid_owners set ${change} where id='${OWNER}'`)
    expect((await tryRoute(GRIDEX)).blockers).toContain('registry_route_not_verified')
    expect((await profileRow(db, GRIDEX)).is_enabled).toBe(false)
  })
  it('cannot release by supplying another certificate id or losing the binding', async () => {
    await registerVerifiedNetwork(db, GRIDEX)
    expect((await release(db, GRIDEX, { certificate: CERTIFICATE[CLIENT_A] })).blockers).toContain('transport_security_unverified')
    await seed(db, `update communication_routes set grid_owner_id=null where id='${ROUTE[GRIDEX]}'`)
    expect((await tryRoute(GRIDEX)).blockers).toContain('registry_route_not_verified')
    expect((await profileRow(db, GRIDEX)).is_enabled).toBe(false)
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
