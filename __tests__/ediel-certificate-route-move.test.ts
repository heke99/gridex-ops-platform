// Flytten av en gammal vägkoppling mot hela schemat. Publiceringens egen kontroll
// är ersatt med ett svar som provet styr. Den har egna prov.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { A, ADMIN, PERSON, id, seed } from './helpers/alarmMailDatabase'

const { rpc, guard } = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: guard }))
import { moveCertificateRoute, readRouteReviews } from '@/lib/ediel/security/certificateRouteMoves'

const actor = id(15), owner = id(16), route = id(17), old = id(18), cert = id(20), receiver = '39901', address = 'nat@example.invalid'
let db: PGlite
const one = async <T>(sql: string, args: unknown[] = []) => (await db.query<{ v: T }>(sql, args)).rows[0]?.v
const certificate = () => one<Record<string, unknown>>('select metadata v from platform_actor_certificates where id=$1', [cert])
const untouched = { routeId: old, note: 'kvar' }
const show = () => readRouteReviews(ADMIN, A)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const m of ['20270120679800_registry_recipient_receipt', '20270120679801_registry_recipient_row', '20270120679802_recipient_call_timeout',
    '20270120679803_empty_certificate_rows', '20270120680220_issuer_crl_lists', '20270120680221_registered_recipient_trust',
    '20270120680222_existing_recipient_receipts', '20270120680225_certificate_route_move']) await applyForwardMigration(db, m)
  await seed(db, `
    ${[ADMIN, PERSON].map((u, i) => `insert into auth.users(id) values('${u}');
      insert into user_profiles(id,email,user_status) values('${u}','user${i}@example.invalid','active');
      insert into admin_users(user_id,role,is_active) values('${u}','${i ? 'platform_admin' : 'super_admin'}',true);`).join('')}
    insert into companies(id,name,status,is_active) values('${A}','Prov A','active',true);
    insert into platform_market_actors(id,name,status,match_status) values('${actor}','Provnät AB','active','verified');
    insert into platform_actor_roles(actor_id,actor_role,is_active) values('${actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values('${actor}','EdielId','${receiver}',true);
    insert into grid_owners(id,name,owner_code,ediel_id,platform_market_actor_id,actor_registry_status,verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow,communication_email)
      values('${owner}','Provnät AB','${receiver}','${receiver}','${actor}','verified',true,true,true,'${address}');
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,
      party_id,interchange_party_id,registry_market,subaddress,metadata) values
      ('${route}','${actor}','production','PRODAT','active',true,false,'smtp','${address}','${receiver}','${receiver}','EL','PRODAT','{"subaddress_status":"known"}'),
      ('${old}','${actor}','production','PRODAT','needs_review',false,false,'smtp','${address}','${receiver}','${receiver}',null,'PRODAT','{}');
    insert into platform_actor_certificates(id,actor_id,ediel_id,status,certificate_type,source,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem,metadata)
      values('${cert}','${actor}','${receiver}','valid','smime','expisoft_ldap',repeat('a',64),now()-interval '1 day',now()+interval '5 days','offentligt','${JSON.stringify(untouched)}');
    with rec as (select jsonb_build_object('edielId','${receiver}','market','EL','countryCode','SE','roles',jsonb_build_array('grid_owner')) record),
    src as (select repeat('b',64) sha,encode(sha256(convert_to(record::text,'UTF8')),'hex') h,record,jsonb_build_array(record) records from rec),
    b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'proof'::bytea,'csv','${ADMIN}','${id(50)}','${id(51)}','{}' from src),
    z as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
    m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select '${actor}','EL',sha,h,record from src),
    c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${actor}','EL',sha from src),
    s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL',sha,h,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r where r.id='${route}' returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s;
    create table public.publication_answer(hold text); insert into public.publication_answer values(null);
    create or replace function gridex_registry_import.published_route_hold_v1(p_company_id uuid,p_route_id uuid,p_owner_id uuid,p_plan_id uuid)
      returns text language sql as $f$ select hold from public.publication_answer $f$;`)
}, 240_000)
beforeEach(async () => {
  await db.exec('begin')
  guard.mockReset().mockResolvedValue({ isAdmin: true, isPlatformAdmin: true, userId: ADMIN, companyId: A })
  rpc.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (!/^ediel_certificate_route_[a-z0-9_]+$/.test(name)) throw Error('unapproved RPC')
    await db.exec('savepoint s; set local role service_role')
    try {
      const keys = Object.keys(args)
      const data = await one(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) v`, Object.values(args))
      await db.exec('reset role; release savepoint s')
      return { data, error: null }
    } catch (error) { await db.exec('rollback to savepoint s; release savepoint s'); return { data: null, error } }
  })
})
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('moves only the link, once, and keeps the old one in an immutable receipt', async () => {
  const { moves, reviews } = await show()
  expect(reviews).toEqual([])
  expect(moves).toEqual([{ receiverEdielId: receiver, key: expect.stringMatching(/^[0-9a-f]{64}$/), certificates: 1 }])
  const routes = await one('select jsonb_agg(to_jsonb(r) order by id) v from platform_actor_routes r')
  await moveCertificateRoute(moves[0])
  await moveCertificateRoute(moves[0])
  expect(await certificate()).toEqual({ routeId: route, previousRouteId: old, note: 'kvar' })
  expect(await one('select jsonb_agg(to_jsonb(r) order by id) v from platform_actor_routes r')).toEqual(routes)
  expect((await db.query('select moved_by,to_route_id,certificates from gridex_certificate_trust.certificate_route_moves')).rows)
    .toEqual([{ moved_by: ADMIN, to_route_id: route, certificates: [{ id: cert, fingerprintSha256: 'a'.repeat(64), fromRouteId: old }] }])
  expect(await one(`select count(*)::int v from audit_logs where action='certificate_route_moved'`)).toBe(1)
  expect((await show()).moves).toEqual([])
  await db.exec('savepoint i')
  await expect(db.exec('delete from gridex_certificate_trust.certificate_route_moves')).rejects.toThrow(/immutable/)
  await db.exec('rollback to i')
})
it.each([
  ['another address', `update platform_actor_routes set communication_address='annan@example.invalid' where id='${old}'`],
  ['another subaddress', `update platform_actor_routes set subaddress='ANNAN' where id='${old}'`],
  ['another actor', `update platform_actor_routes set actor_id='${id(99)}' where id='${old}'`],
  ['another Ediel-id', `update platform_actor_routes set party_id='39902' where id='${old}'`],
  ['an old route that is blocked', `update platform_actor_routes set status='blocked' where id='${old}'`],
  ['an unverified new route', `update platform_actor_routes set is_verified=false,status='needs_review' where id='${route}'`],
  ['a route outside the current publication', `update public.publication_answer set hold='source_changed'`],
  ['a blocked certificate', `update platform_actor_certificates set metadata=metadata||'{"crlStatus":"revoked"}'`],
  ['an expired certificate', `update platform_actor_certificates set valid_to=now()-interval '1 minute'`],
  ['two different old links', `update platform_actor_certificates set metadata=metadata||'{"route_id":"${id(98)}"}'`],
])('never moves on %s, also when it changes after the review', async (_label, sql) => {
  const { moves } = await show()
  await seed(db, sql)
  const before = await certificate()
  expect((await show()).moves).toEqual([])
  await expect(moveCertificateRoute(moves[0])).rejects.toThrow('route_move_not_confirmed')
  expect(await certificate()).toEqual(before)
  expect(await one('select count(*)::int v from gridex_certificate_trust.certificate_route_moves')).toBe(0)
})
it('refuses anyone but a super administrator and closes direct access', async () => {
  const { moves } = await show()
  await expect(readRouteReviews(PERSON, A)).rejects.toThrow('route_reviews_unavailable')
  guard.mockResolvedValueOnce({ isAdmin: true, isPlatformAdmin: false, userId: ADMIN, companyId: A })
  await expect(moveCertificateRoute(moves[0])).rejects.toThrow('route_move_reviewer_required')
  guard.mockResolvedValueOnce({ isAdmin: true, isPlatformAdmin: true, userId: PERSON, companyId: A })
  await expect(moveCertificateRoute(moves[0])).rejects.toThrow('route_move_not_confirmed')
  expect(await certificate()).toEqual(untouched)
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(await one(`select has_table_privilege('${role}','gridex_certificate_trust.certificate_route_moves','select,insert,update,delete,truncate')
      or has_function_privilege('${role}','gridex_certificate_trust.certificate_route_move_state_v1(uuid,text)','execute') v`)).toBe(false)
    expect(await one(`select has_function_privilege('${role}','public.ediel_certificate_route_move_v1(uuid,uuid,text,text)','execute') v`)).toBe(role === 'service_role')
  }
})
it.each<[string, string, string]>([
  ['duplicate', `insert into grid_owners(id,name,owner_code,environment) values('${id(30)}','PROVNÄT aktiebolag','kopia','production')`, 'duplicate'],
  ['address', `update grid_owners set communication_email='gammal@example.invalid'`, 'address'],
  ['subaddress', `update grid_owners set default_prodat_subaddress='GAMMAL'`, 'subaddress'],
  ['both', `update grid_owners set communication_email='gammal@example.invalid',default_prodat_subaddress='GAMMAL'`, 'address_and_subaddress'],
])('explains an unverified route as %s and changes nothing', async (_label, sql, problem) => {
  await seed(db, `update platform_actor_routes set is_verified=false,status='needs_review' where id='${route}'; ${sql}`)
  expect(await show()).toEqual({ moves: [], reviews: [{ receiverEdielId: receiver, problem }] })
  expect(await certificate()).toEqual(untouched)
})
