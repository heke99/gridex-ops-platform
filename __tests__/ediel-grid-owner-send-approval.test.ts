// Superadmins beslut om vilka nätägarvägar som får användas för sändning, på hela schemat med riktiga funktioner.
// Certifikatens granskning ersätts här av ett styrbart svar. Hela kedjan med riktig granskning provas för sig.
import { readFileSync } from 'node:fs'
import { isCaptured, topLevelStatements } from './helpers/forwardMigration'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { APPROVER, CLIENT_A, PLATFORM_ADMIN, REGISTRAR, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
const guard = () => ({ userId: io.user, isPlatformAdmin: true, roles: [], companyId: null })
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => guard(), requirePlatformAdminAccess: async () => guard() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => ({
  query: (sql: string, args: unknown[]) => io.db.query(sql, args), exec: (sql: string) => io.db.exec(sql),
  transaction: async (work: (tx: PGlite) => Promise<unknown>) => {
    await io.db.exec('savepoint step')
    try { const result = await work(io.db); await io.db.exec('reset role; release savepoint step'); return result }
    catch (error) { await io.db.exec('rollback to savepoint step; release savepoint step'); throw error }
  },
}) as unknown as PGlite) }))

let db: PGlite
type Item = { receiver: string; family: string; name: string; state: string; reason: string | null }
type Review = { planId: string; listSha256: string; items: Item[]; last: { approvedBy: string; count: number } | null }
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const owner = (n: number) => ({ actor: uid(7000 + n), id: String(34000 + n), prodat: uid(7200 + n), utilts: uid(7600 + n) })

async function addOwner(n: number) {
  const x = owner(n)
  await seed(db, `
    insert into platform_market_actors(id,name,status,match_status,visible_to_tenants) values ('${x.actor}','Nät ${n}','active','verified',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${x.actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${x.actor}','EdielId','${x.id}',true);
    ${(['PRODAT', 'UTILTS'] as const).map(family => `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market,subaddress,metadata)
      values ('${family === 'PRODAT' ? x.prodat : x.utilts}','${x.actor}','production','${family}','active',true,false,'smtp','nat${n}@motpart.example','${x.id}','${x.id}','EL',null,'{"subaddress_status":"not_required_confirmed"}');`).join('')}
    insert into platform_actor_certificates(actor_id,ediel_id,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      values ('${x.actor}','${x.id}','valid','${n.toString(16).padStart(64, '0')}',now()-interval '2 days',now()+interval '1 month','syntetiskt prov');
    insert into prov_bevis values ('${x.prodat}','${n.toString(16).padStart(64, 'a')}',null);`)
}

/** En publicerad registerfil med de angivna nätägarna. */
async function publish(edition: number, owners: number[], extra: { edielId: string; family: string }[] = []) {
  const sha = edition.toString(16).padStart(64, 'b'), plan = uid(8000 + edition), decision = uid(8100 + edition)
  const actors = owners.map(n => `'${owner(n).actor}'`).join(',')
  await seed(db, `
    insert into gridex_registry_import.xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
      values ('${decision}','${uid(8200 + edition)}','${APPROVER}','${sha}',repeat('c',64),repeat('d',64),now()-interval '1 hour');
    insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select id,'EL','${sha}' from platform_market_actors where id in (${actors})
      on conflict (actor_id,market) do update set source_sha256=excluded.source_sha256;
    insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL','${sha}',repeat('e',64),gridex_registry_import.route_tuple_v1(r) from platform_actor_routes r where r.actor_id in (${actors});
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select id,'${sha}' from platform_actor_routes where actor_id in (${actors})
      on conflict (route_id) do update set source_sha256=excluded.source_sha256;
    insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256)
      select '${plan}','${decision}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex') from (select jsonb_build_object('version',1,
        'entries',(select jsonb_agg(jsonb_build_object('edielId',party_id,'role','grid_owner','status','candidate','reasons','[]'::jsonb)) from platform_actor_routes where message_family='PRODAT' and actor_id in (${actors})),
        'routes',(select jsonb_agg(jsonb_build_object('edielId',r.party_id,'family',r.message_family,'status','candidate','reason',null,
          'routeSha256',gridex_certificate_trust.ca_route_digest_v1(r.party_id,r))) from platform_actor_routes r where r.actor_id in (${actors}))
          || '${JSON.stringify(extra.map(item => ({ ...item, status: 'candidate', reason: null, routeSha256: 'f'.repeat(64) })))}'::jsonb) p) x;
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by) values ('${plan}',now()-interval '1 day'+interval '${edition} minutes','${APPROVER}')`)
  return plan
}

async function asService<T>(sql: string, args: unknown[]) {
  await db.exec('savepoint anrop; set local role service_role')
  try { const result = (await rows<{ v: T }>(sql, args))[0].v; await db.exec('reset role; release savepoint anrop'); return result }
  catch (error) { await db.exec('rollback to savepoint anrop; release savepoint anrop'); throw error }
}
const read = (user = APPROVER) => asService<Review>('select public.ediel_grid_owner_send_review_v1($1) v', [user])
const approve = (review: Pick<Review, 'planId' | 'listSha256'>, user = APPROVER) =>
  asService<{ status: string; count: number; repeated: boolean; approvedBy: string }>('select public.ediel_grid_owner_send_approve_v1($1,$2,$3) v', [user, review.planId, review.listSha256])
const nightly = () => rows('select public.gridex_apply_actor_auto_send_readiness()')
const open = async () => (await rows<{ k: string }>(`select party_id||' '||message_family k from platform_actor_routes where auto_send_allowed and registry_market='EL' order by 1`)).map(row => row.k)
const states = (review: Review) => Object.fromEntries(review.items.map(item => [`${item.receiver} ${item.family}`, item.reason ?? item.state]))

beforeAll(async () => {
  db = io.db = await createNewBusinessDatabase()
  // Den tomma schemaexporten innehåller inte migreringens klassificeringsrad.
  const approval = '20270120680241_grid_owner_send_approval.sql'
  if (isCaptured(approval)) {
    const statements = topLevelStatements(readFileSync('supabase/migrations/' + approval, 'utf8'))
      .filter(sql => /INSERT INTO public\.platform_table_classification/i.test(sql))
    expect(statements).toHaveLength(1)
    await db.exec(statements[0])
  }
  await applyPendingMigrations(db, '20270120680646')
  await db.exec(`
    create table public.prov_bevis(route_id uuid primary key,digest text,reason text);
    create table public.prov_godkanda(approval_id uuid,route_id uuid,digest text);
    create table public.prov_listor(klara boolean); insert into public.prov_listor values(true);
    create or replace function gridex_certificate_trust.issuer_lists_ready_v1() returns boolean language sql stable as 'select klara from public.prov_listor';
    create or replace function gridex_certificate_trust.registered_recipient_evidence_v1(p_route_id uuid) returns jsonb language sql stable as $$
      select case when reason is null then jsonb_build_object('status','ready','digest',digest) else jsonb_build_object('status','held','reason',reason) end
      from public.prov_bevis where route_id=p_route_id $$;
    create or replace function gridex_certificate_trust.approve_registered_recipient_v1(p_actor uuid,p_approval_id uuid,p_route_id uuid,p_evidence_digest text) returns uuid language plpgsql as $$
      begin
        if (select digest from public.prov_bevis where route_id=p_route_id and reason is null) is distinct from p_evidence_digest then raise exception 'recipient_evidence_changed'; end if;
        insert into public.prov_godkanda values(p_approval_id,p_route_id,p_evidence_digest); return p_approval_id;
      end $$;`)
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  io.user = APPROVER
  for (const n of [1, 2, 3]) await addOwner(n)
  await db.exec(`update prov_bevis set reason='certificate_missing' where route_id='${owner(3).prodat}'`)
})
afterEach(async () => {
  try { expect(await rows('select id from ediel_messages union all select id from ediel_outbox union all select id from outbound_requests')).toEqual([]) } finally { await db.exec('rollback') }
})
afterAll(async () => { await db?.close() })

it('öppnar först efter beslutet, bara de vägar som är klara, och nattjobbet behåller dem', async () => {
  await publish(1, [1, 2, 3], [{ edielId: '34099', family: 'PRODAT' }])
  await nightly()
  expect(await open()).toEqual([])
  const review = await read()
  expect(states(review)).toEqual({
    '34001 PRODAT': 'ready', '34001 UTILTS': 'ready', '34002 PRODAT': 'ready', '34002 UTILTS': 'ready',
    '34003 PRODAT': 'certificate_missing', '34003 UTILTS': 'ready', '34099 PRODAT': 'address_not_published',
  })
  // Läsningen lämnar inga spår.
  expect(await open()).toEqual([])
  expect(await rows('select 1 from gridex_registry_import.route_versions')).toEqual([])
  expect(await approve(review)).toMatchObject({ status: 'approved', count: 5, repeated: false, approvedBy: APPROVER })
  const opened = ['34001 PRODAT', '34001 UTILTS', '34002 PRODAT', '34002 UTILTS', '34003 UTILTS']
  expect(await open()).toEqual(opened)
  await nightly()
  expect(await open()).toEqual(opened)
  expect(await rows(`select family,evidence_digest is null as tomt,count(*)::int n from gridex_registry_import.send_approvals group by 1,2 order by 1`))
    .toEqual([{ family: 'PRODAT', tomt: false, n: 2 }, { family: 'UTILTS', tomt: true, n: 3 }])
  expect(await rows('select count(*)::int n from prov_godkanda p join gridex_registry_import.send_approvals a on a.id=p.approval_id and a.route_id=p.route_id and a.evidence_digest=p.digest')).toEqual([{ n: 2 }])
  expect(await rows(`select id from ediel_route_profiles where environment='production'`)).toEqual([])
  expect(await rows(`select actor_user_id,company_id from audit_logs where action='grid_owner_routes_approved_for_sending'`)).toEqual([{ actor_user_id: APPROVER, company_id: null }])
}, 60_000)

it('ger ett beslut vid dubbelklick och när två superadministratörer godkänner samma lista', async () => {
  await publish(1, [1, 2])
  const review = await read(), other = await read(REGISTRAR)
  expect(other.listSha256).toBe(review.listSha256)
  await approve(review)
  for (const user of [APPROVER, REGISTRAR]) expect(await approve(other, user)).toMatchObject({ status: 'approved', count: 4, repeated: true, approvedBy: APPROVER })
  expect(await rows('select count(distinct batch_id)::int b,count(*)::int n from gridex_registry_import.send_approvals')).toEqual([{ b: 1, n: 4 }])
  expect((await read()).items.every(item => item.state === 'approved')).toBe(true)
}, 60_000)

it.each([
  ['nytt certifikat', () => `update prov_bevis set digest=repeat('9',64) where route_id='${owner(1).prodat}'`],
  ['spärrat certifikat', () => `update prov_bevis set reason='certificate_revoked' where route_id='${owner(1).prodat}'`],
  ['ändrad adress', () => `update platform_actor_routes set communication_address='ny@motpart.example' where id='${owner(1).utilts}'`],
  ['nätägaren är inte längre kontrollerad', () => `update platform_market_actors set match_status='needs_review' where id='${owner(1).actor}'`],
])('godkänner inget när listan har ändrats efter granskningen: %s', async (_name, change) => {
  await publish(1, [1, 2])
  const review = await read()
  await db.exec(change())
  expect(await approve(review)).toEqual({ status: 'changed' })
  expect(await open()).toEqual([])
  expect(await rows('select id from gridex_registry_import.send_approvals')).toEqual([])
}, 60_000)

it('kräver nytt beslut bara för den ändrade raden, även efter en ny registerfil', async () => {
  await publish(1, [1, 2])
  const first = await read()
  await approve(first)
  await db.exec(`update prov_bevis set digest=repeat('9',64) where route_id='${owner(1).prodat}'`)
  expect(states(await read())).toEqual({ '34001 PRODAT': 'ready', '34001 UTILTS': 'approved', '34002 PRODAT': 'approved', '34002 UTILTS': 'approved' })
  // Kontrollen av en ny registerfil stänger den ändrade vägen.
  await db.exec(`update platform_actor_routes set auto_send_allowed=false,communication_address='ny@motpart.example' where id='${owner(2).utilts}'`)
  await publish(2, [1, 2])
  expect(await approve({ ...first, listSha256: 'a'.repeat(64) })).toEqual({ status: 'changed' })
  const second = await read()
  expect(states(second)).toEqual({ '34001 PRODAT': 'ready', '34001 UTILTS': 'approved', '34002 PRODAT': 'approved', '34002 UTILTS': 'ready' })
  expect(await approve(second)).toMatchObject({ status: 'approved', count: 2, repeated: false })
  // En väg som stängs utan att uppgifterna ändras kräver också ett nytt beslut. Det gamla kan inte användas igen.
  await db.exec(`update platform_actor_routes set auto_send_allowed=false where id='${owner(2).utilts}'`)
  const third = await read()
  expect(third.listSha256).not.toBe(second.listSha256)
  expect(await approve(third)).toMatchObject({ count: 1, repeated: false })
}, 60_000)

it('nekar alla utom en aktiv superadministratör via tjänsten och låser kvittot', async () => {
  await publish(1, [1])
  const review = await read()
  for (const user of [PLATFORM_ADMIN, uid(14), uid(99), CLIENT_A]) {
    expect(await refusal(db, () => read(user))).toMatchObject({ code: '42501' })
    expect(await refusal(db, () => approve(review, user))).toMatchObject({ code: '42501' })
  }
  await db.exec(`update admin_users set is_active=false where user_id='${APPROVER}'`)
  expect(await refusal(db, () => read())).toMatchObject({ code: '42501' })
  expect(await refusal(db, () => approve(review))).toMatchObject({ code: '42501' })
  await approve(review, REGISTRAR)
  for (const sql of ['update gridex_registry_import.send_approvals set approved_at=now()', 'delete from gridex_registry_import.send_approvals', 'truncate gridex_registry_import.send_approvals'])
    expect(await refusal(db, () => db.exec(sql))).not.toBeNull()
  expect(await rows(`select r.rolname from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (
      has_table_privilege(r.oid,'gridex_registry_import.send_approvals','select,insert,update,delete')
      or (r.rolname<>'service_role' and (has_function_privilege(r.oid,'public.ediel_grid_owner_send_review_v1(uuid)','execute')
        or has_function_privilege(r.oid,'public.ediel_grid_owner_send_approve_v1(uuid,uuid,text)','execute')))
      or has_function_privilege(r.oid,'gridex_registry_import.send_review_v1()','execute'))`)).toEqual([])
  expect(await rows(`select kind from platform_table_classification where table_name='gridex_registry_import.send_approvals'`)).toEqual([{ kind: 'platform_shared' }])
}, 60_000)

it('är stängt tills båda spärrlistorna är hämtade och kontrollerade, även för en lista som redan har visats', async () => {
  await publish(1, [1, 2])
  const review = await read()
  for (const value of ['false', 'null']) {
    await db.exec(`update prov_listor set klara=${value}`)
    const closed = await read()
    expect(new Set(Object.values(states(closed)))).toEqual(new Set(['issuer_lists_missing']))
    for (const list of [review, closed]) expect(await approve(list)).toEqual({ status: 'changed' })
    expect(await open()).toEqual([])
  }
  await db.exec('update prov_listor set klara=true')
  expect(await approve(review)).toMatchObject({ status: 'approved', count: 4 })
  // Ett tidigare beslut visas fortfarande som godkänt när en lista saknas.
  await db.exec('update prov_listor set klara=false')
  expect((await read()).items.every(item => item.state === 'approved')).toBe(true)
}, 60_000)

it('ångrar hela beslutet om certifikatets del inte går igenom', async () => {
  await publish(1, [1, 2])
  const review = await read()
  await db.exec(`create or replace function gridex_certificate_trust.approve_registered_recipient_v1(p_actor uuid,p_approval_id uuid,p_route_id uuid,p_evidence_digest text) returns uuid language sql as 'select null::uuid'`)
  expect(await refusal(db, () => approve(review))).toMatchObject({ message: 'grid_owner_send_approval_incomplete' })
  expect(await open()).toEqual([])
  expect(await rows('select id from gridex_registry_import.send_approvals')).toEqual([])
}, 60_000)

it('visar listan på enkel svenska och godkänner exakt det som visades', async () => {
  const panel = async () => renderToStaticMarkup(await (await import('@/app/admin/ediel/certificate-trust/platform/SendApprovalPanel')).default())
  const { approveSendingAction } = await import('@/app/admin/ediel/certificate-trust/platform/send-actions')
  expect(await panel()).toContain('Ingen registerfil är publicerad ännu.')
  await publish(1, [1, 3])
  // Före migreringen syns allt som saknas. Ett läsfel får aldrig dölja en nätägare.
  expect(await panel()).toContain('Det gick inte att läsa nätägarnas kanaler.')
  await db.exec('savepoint kanal')
  if (!isCaptured('20270120680770_grid_owner_channels.sql')) await db.exec(readFileSync('supabase/migrations/20270120680770_grid_owner_channels.sql', 'utf8').replace(/^(BEGIN|COMMIT);$/gm, ''))
  const listed = await panel()
  expect(listed).toContain('Alla 2 elnätägare'); expect(listed).toContain('Nätägaren har inget kontrollerat certifikat ännu.'); expect(listed).not.toContain('kanalen mejl (')
  // Filen godtar inte längre nätägare 3. Den räknas då inte som saknad, men finns kvar i registret.
  await seed(db, `update gridex_registry_import.publication_plans set (publication,publication_sha256)=(select p,encode(sha256(convert_to(p::text,'UTF8')),'hex') from (select jsonb_set(publication,'{entries}',(select jsonb_agg(case when e->>'edielId'='34003' then e||'{"status":"held"}' else e end) from jsonb_array_elements(publication->'entries') e)) p) x)`)
  const without = await panel()
  expect(without).toContain('Elnätägaren i den senaste registerfilen är godkänd'); expect(without).not.toContain('Nät 3')
  await db.exec('rollback to savepoint kanal')
  const html = await panel()
  expect(html).toContain('Nätägare klara för sändning')
  expect(html).toContain('Nät 1 · Ediel-id 34001 · Avtal och leverantörsbyten')
  expect(html).toContain('Nätägaren har inget kontrollerat certifikat ännu. Systemet söker automatiskt, se läget ovan.')
  expect(html).toContain('Godkänn vägarna för sändning')
  expect(html).not.toMatch(/PRODAT|UTILTS|certificate_|auto_send|sha256/i)
  const { planId, listSha256 } = await read()
  expect(await approveSendingAction({ planId, listSha256, actor: REGISTRAR })).toEqual({ status: 'unavailable' })
  expect(await approveSendingAction({ planId, listSha256 })).toEqual({ status: 'approved', count: 3, repeated: false })
  const after = await panel()
  expect(after).toContain('Det finns inga nya vägar att godkänna just nu.')
  expect(after).toContain('gällde 3 vägar')
  io.user = PLATFORM_ADMIN
  expect(await panel()).toContain('role="alert"')
  expect(await approveSendingAction({ planId, listSha256 })).toEqual({ status: 'unavailable' })
}, 60_000)

it('visar samma beslut och listsumma som den låsta prövningen även för dubbletter och ändrade källor', async () => {
  const sql = readFileSync('supabase/migrations/20270120680241_grid_owner_send_approval.sql', 'utf8')
  const original = topLevelStatements(sql).find(s => s.startsWith('CREATE FUNCTION public.ediel_grid_owner_send_review_v1('))!
  const compare = async () => {
    const current = await read()
    await db.exec('savepoint original')
    try {
      await db.exec(original.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
      expect(current).toEqual(await read())
    } finally { await db.exec('rollback to savepoint original; release savepoint original') }
    return current
  }
  expect(await compare()).toBeNull()
  await publish(1, [1, 2, 3], [{ edielId: '34003', family: 'UTILTS' }, { edielId: '34099', family: 'PRODAT' }])
  await db.exec(`update platform_actor_routes set communication_address='andrad@prov.example.invalid' where id='${owner(2).prodat}'`)
  const first = await compare()
  expect(states(first)).toMatchObject({
    '34001 PRODAT': 'ready', '34002 PRODAT': 'register_changed', '34003 UTILTS': 'address_ambiguous',
    '34003 PRODAT': 'certificate_missing', '34099 PRODAT': 'address_not_published',
  })
  expect(await approve(first)).toMatchObject({ status: 'approved', count: 3 })
  expect((await compare()).last).toMatchObject({ approvedBy: APPROVER, count: 3 })
}, 60_000)

// Körs på en riktig PostgreSQL 17 av scripts/r4456-owner-routes-native.sh. PGlite har bara en session.
if (process.env.OWNER_ROUTES_NATIVE) it('två sessioner: två superadministratörer trycker samtidigt och får samma beslut', async () => {
  const { secondSession, waitsForLock } = await import('../scripts/helpers/ownerRoutesPglite')
  await publish(1, [1, 2])
  const review = await read()
  await db.exec('commit')
  const [one, two] = [await secondSession(), await secondSession()], pid = (await two.query<{ pid: number }>('select pg_backend_pid() pid')).rows[0].pid
  const press = async (session: typeof one, user: string) => (await session.query<{ v: Record<string, unknown> }>('select public.ediel_grid_owner_send_approve_v1($1,$2,$3) v', [user, review.planId, review.listSha256])).rows[0].v
  for (const session of [one, two]) await session.query('begin; set local role service_role')
  // Läsningen är avslutad men transaktionen är fortfarande öppen. Eventuella
  // tabellås ligger då kvar och skulle stoppa den andra sessionen.
  await two.query("savepoint beslut; set local lock_timeout='2s'")
  expect((await one.query('select public.ediel_grid_owner_send_review_v1($1) v', [APPROVER])).rows).toEqual([{ v: review }])
  expect((await two.query("select public.ediel_list_ca_root_decisions_v1($1,'production') v", [REGISTRAR])).rows).toEqual([{ v: [] }])
  await two.query('rollback to savepoint beslut; release savepoint beslut')
  expect(await press(one, APPROVER)).toMatchObject({ status: 'approved', count: 4, repeated: false })
  const late = press(two, REGISTRAR)
  await waitsForLock(db, pid)
  await one.query('commit')
  expect(await late).toMatchObject({ status: 'approved', count: 4, repeated: true, approvedBy: APPROVER })
  await two.query('commit')
  expect(await rows('select count(distinct batch_id)::int b,count(*)::int n from gridex_registry_import.send_approvals')).toEqual([{ b: 1, n: 4 }])
}, 120_000)
