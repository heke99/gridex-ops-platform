// r4456: NY.68, NY.41. 24.2a. A godkändes innan migreringen, B prövas från spärrat läge.
// De har samma ombud. Bara inloggningen, regelutgåvan och Nexts omdirigering ersätts.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, installHistoricalAttestationReader, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, PLATFORM_ADMIN, SHARED_ADDRESS, approve, refusal, register, seed } from './helpers/newBusinessGateDatabase'
import { isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => ({ transaction: inOrder, query: (sql: string, params: unknown[]) => io.db.query(sql, params) }) as unknown as PGlite) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))

// PGlite har en anslutning. Två samtidiga formulär delar den, en PostgREST-transaktion i taget.
let last: Promise<unknown> = Promise.resolve()
function inOrder(work: (tx: PGlite) => Promise<unknown>) {
  const run = last.then(async () => {
    await io.db.exec('savepoint step')
    try { const result = await work(io.db); await io.db.exec('reset role; release savepoint step'); return result }
    catch (error) { await io.db.exec('rollback to savepoint step; release savepoint step'); throw error }
  })
  last = run.catch(() => undefined)
  return run
}

type Client = (typeof AGENT_CLIENTS)[number]
const [A, B] = AGENT_CLIENTS
let db: PGlite
async function press(c: Client, complete = false, capability = 'supplier|PRODAT|Z03') {
  const actions = await import('@/app/admin/platform/go-live/approval-actions')
  const data = new FormData()
  data.set('company_id', c.company)
  data.set('capability', capability)
  data.set('route_profile_id', c.route)
  try {
    await (complete ? actions.completeCompanyProductionApprovalAction : actions.approveCompanyProductionAction)(data)
  } catch (error) {
    if (!(error as { url?: string }).url) throw error
    const params = new URL((error as { url: string }).url, 'https://x.test').searchParams
    return { status: params.get('status'), message: params.get('message') }
  }
  throw Error('ingen omdirigering')
}

const profiles = async () => (await db.query('select * from ediel_actor_settings order by id')).rows
const opened = async () => (await db.query(`select id from ediel_actor_settings where first_production_send_approved or not production_send_lock_enabled order by id`)).rows
const live = async (c: Client) => { const result = await press(c); expect(result.status, result.message ?? '').toBe('live') }
const decisions = async (c: Client) => (await db.query<{ id: string }>(`select id from canonical_domain_events where company_id=$1 and event_type='EDIEL_FIRST_LIVE_SEND_APPROVED'`, [c.company])).rows
let beforeMigration: unknown[]
const retired = 'public.gridex_approve_first_production_send(uuid,uuid,uuid,text)'
async function retiredAccess() {
  const { rows } = await db.query(`select
      has_function_privilege(p.proowner,p.oid,'execute') as owner,
      has_function_privilege('anon',p.oid,'execute') as anon,
      has_function_privilege('authenticated',p.oid,'execute') as authenticated,
      has_function_privilege('service_role',p.oid,'execute') as service,
      exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        where acl.grantee<>p.proowner and acl.privilege_type='EXECUTE') as other
    from pg_proc p where p.oid=$1::regprocedure`, [retired])
  return rows
}
let priorAccess: Awaited<ReturnType<typeof retiredAccess>>

beforeAll(async () => {
  for (const [key, value] of Object.entries(BUILD)) vi.stubEnv(key, value)
  io.user = APPROVER
  const migration = '20270120632001_sender_profile_approval.sql'
  // Behåll föregående databasbild för provet av ett redan godkänt bolag även efter nästa schemaexport.
  const capture = isCaptured(migration) ? '1a85496961ed452d0c0a0f017aa02029b8a6d62a' : undefined
  db = io.db = await createProductionActivationDatabase(capture)
  if (capture) await installHistoricalAttestationReader(db)
  await prepareAgentClients(db)
  for (const company of [GRIDEX, A.company, B.company]) {
    const terms = { termsText: 'Syntetiska mottagningsvillkor', priceModel: { model: 'synthetic' }, validFrom: '2026-01-01', noticeScope: 'none' }
    await db.query("select public.ediel_save_production_terms_v1($1,$2,'receipt_terms',$3)", [company, APPROVER, JSON.stringify(terms)])
  }
  await db.exec('begin')
  await live(A)
  await db.exec('commit')
  beforeMigration = await profiles()
  priorAccess = await retiredAccess()
  await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'))
}, 300000)
beforeEach(async () => { io.user = APPROVER; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

it('lämnar bara ägaren med exekveringsrätt till den äldre godkännandefunktionen', async () => {
  expect(priorAccess).toEqual([{ owner: true, anon: false, authenticated: false, service: true, other: true }])
  expect(await retiredAccess()).toEqual([{ owner: true, anon: false, authenticated: false, service: false, other: false }])
})

it.each(['anon', 'authenticated', 'service_role'])('nekar %s att anropa den äldre funktionen', async role => {
  await db.exec(`set local role ${role}`)
  await expect(db.query('select public.gridex_approve_first_production_send(null::uuid)'))
    .rejects.toMatchObject({ code: '42501', message: expect.stringContaining('permission denied for function gridex_approve_first_production_send') })
})

it('en motstridig andra identitet stoppar driftbeslut även med utpekad primärprofil', async () => {
  await db.query('update companies set ediel_primary_actor_setting_id=$2 where id=$1', [B.company, B.setting])
  await db.query(`insert into ediel_actor_settings(company_id,environment,actor_name,actor_role,actor_ediel_id,is_active)
    values ($1,'production','Inaktiv','supplier',$2,false),($1,'production','Annan roll','esco','11988',true)`, [B.company, B.ediel])
  expect(await press(B)).toMatchObject({ status: 'blocked' })
  expect(await opened()).toEqual([])
  expect(await decisions(B)).toEqual([])
})

it('öppnar inget vid migrering och binder bara den aktiva produktionsprofilen till superadminbeslutet', async () => {
  expect(await profiles()).toEqual(beforeMigration)
  expect(await opened()).toEqual([])
  expect(await decisions(B)).toHaveLength(0)
  await db.query('update companies set ediel_primary_actor_setting_id=$2 where id=$1', [B.company, B.setting])
  // Den äldre bilden skyddar ett id med ett unikt index. Använd 79194:s
  // exakta ersättande tabellskydd i provtransaktionen, där två roller
  // uttryckligen får binda samma bolag och id. Ingen RPC ändras i bilden.
  const statements = topLevelStatements(readFileSync('supabase/migrations/20270120679194_production_actor_profiles_by_role.sql', 'utf8'))
  const pair = statements.filter(sql => /^(LOCK TABLE|ALTER TABLE|CREATE UNIQUE INDEX|DROP INDEX)/.test(sql))
  expect(pair).toHaveLength(4)
  for (const sql of pair) await db.exec(sql)
  await db.query(`insert into ediel_actor_settings(company_id,environment,actor_name,actor_role,role,ediel_id,actor_ediel_id,is_active)
    values ($1,'production','Inaktiv','supplier','supplier',$2,$2,false),
      ($1,'production','Annan roll','energy_service_company','energy_service_company',$2,$2,true)`, [B.company, B.ediel])
  await live(B)
  expect(await opened()).toEqual([{ id: B.setting }])
  expect(await decisions(B)).toHaveLength(1)
  expect((await db.query(`select a.id from ediel_actor_settings a
    join ediel_production_send_approvals p on p.actor_setting_id=a.id and p.company_id=a.company_id and p.status='approved'
    join canonical_domain_events e on e.id::text=p.metadata->>'decisionId' and e.company_id=a.company_id
    join ediel_production_state s on s.company_id=a.company_id
    join ediel_configuration_snapshots cs on cs.id=s.configuration_snapshot_id and cs.company_id=a.company_id
    where a.first_production_send_approved and a.production_send_lock_enabled
      and e.event_type='EDIEL_FIRST_LIVE_SEND_APPROVED' and e.created_by=$1 and p.approved_by=$1
      and p.metadata->>'configurationHash'=cs.configuration_hash and p.metadata->>'edielId'=$2
      and p.metadata->>'actorRole'='supplier' and p.environment='production'`, [APPROVER, B.ediel])).rows).toEqual([{ id: B.setting }])
  for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests']) {
    expect((await db.query('select 1 from ' + table)).rows).toEqual([])
  }
})

it('kräver en ny prövning med samma villkor och ett eget klick för det tidigare godkända bolaget', async () => {
  expect(await decisions(A)).toHaveLength(1)
  expect(await press(A)).toMatchObject({ status: 'blocked' })
  expect(await opened()).toEqual([])
  expect(await press(A, true)).toMatchObject({ status: 'live' })
  expect(await opened()).toEqual([{ id: A.setting }])
  expect(await decisions(A)).toHaveLength(2)
  expect(await press(A, true)).toMatchObject({ status: 'blocked' })
  expect(await decisions(A)).toHaveLength(2)
})

it('låter tjänsten läsa intyg enbart via den skyddade funktionen', async () => {
  const { rows } = await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role') and (
    has_function_privilege(rolname,'public.ediel_production_attestation_view_v1(uuid,uuid)','execute') <> (rolname='service_role')
    or has_table_privilege(rolname,'gridex_ediel_readiness.production_attestations','select,insert,update,delete'))`)
  expect(rows).toEqual([])
})

it('stoppar ett PRODAT-beslut när bolaget har ett väntande UTILTS-intyg utan rätt brevlåda', async ({ onTestFinished }) => {
  const priorSender = process.env.EDIEL_SMTP_FROM
  onTestFinished(() => { vi.stubEnv('EDIEL_SMTP_FROM', priorSender) })
  vi.stubEnv('EDIEL_SMTP_FROM', 'annan@example.invalid')
  await db.query(`insert into gridex_ediel_readiness.production_attestations
      (company_id,actor_role,message_family,attested_by,identity)
    values ($1,'supplier','UTILTS',$2,jsonb_build_object('legalEdielId',$3::text,'approvalFormVersion',2))`, [B.company, APPROVER, B.ediel])
  expect(await press(B)).toMatchObject({ status: 'blocked', message: expect.stringContaining('Kontrollera SMTP-kontot') })
  expect(await decisions(B)).toEqual([])
  expect(await opened()).toEqual([])
})

it('ett fel när profilens bevis sparas rullar tillbaka även bolagsbeslutet', async () => {
  await db.exec(`create function pg_temp.stop() returns trigger language plpgsql as $$begin raise exception 'test_proof_write'; end$$;
    create trigger stop before insert on ediel_production_send_approvals for each row execute function pg_temp.stop()`)
  expect(await press(B)).toMatchObject({ status: 'blocked', message: expect.stringContaining('test_proof_write') })
  expect(await decisions(B)).toEqual([])
  expect(await opened()).toEqual([])
  expect((await db.query('select state from ediel_production_state where company_id=$1', [B.company])).rows).toEqual([{ state: 'blocked' }])
})

it('två samtidiga beslut öppnar en gång och ger ett enda bevis', async () => {
  const results = await Promise.all([press(B), press(B)])
  expect(results.map(r => r.status).sort()).toEqual(['blocked', 'live'])
  expect(await decisions(B)).toHaveLength(1)
  expect(await opened()).toEqual([{ id: B.setting }])
  expect((await db.query('select actor_setting_id from ediel_production_send_approvals')).rows).toEqual([{ actor_setting_id: B.setting }])
})

it.each([B.handler, PLATFORM_ADMIN])('nekar bolagsadmin och vanlig plattformsadmin %s', async user => {
  io.user = user
  expect(await press(B)).toMatchObject({ status: 'blocked' })
  expect(await press(A, true)).toMatchObject({ status: 'blocked' })
  const error = await refusal(db, () => db.query(`select canonical_approve_first_live_send(company_id,readiness_check_id,$1,'direkt')
    from ediel_production_state where company_id=$2`, [user, B.company]))
  expect(error?.message).toBe('actor_not_authorized_for_first_live_send')
  expect(await opened()).toEqual([])
})

it('kontrollerar aktörstestet på nytt vid slutförande', async () => {
  await register(db, A.company, { change: { portalStatus: 'under_test', evidenceReference: 'nytt' } })
  expect(await press(A, true)).toMatchObject({ status: 'blocked' })
  expect(await decisions(A)).toHaveLength(1)
  expect(await opened()).toEqual([])
})

it.each([
  ['profilens ena id ändras', "update ediel_actor_settings set ediel_id='99988' where company_id=$1 and environment='production'"],
  ['profilens ena roll ändras', "update ediel_actor_settings set role='esco' where company_id=$1 and environment='production'"],
  ['profilens subadress ändras', "update ediel_actor_settings set sender_subaddress='NY' where company_id=$1 and environment='production'"],
  ['egna uppgifter ändras', "update companies set production_sender_sub_address='NY' where id=$1"],
  ['bolagets driftsbeslut tas tillbaka', 'update ediel_production_state set approved_at=null where company_id=$1'],
  ['godkännandet dras tillbaka', 'update ediel_production_state set first_live_send_approved_at=null where company_id=$1'],
  ['profilbeslutet tas tillbaka', "update ediel_production_send_approvals set status='revoked' where company_id=$1"],
  ['bolaget spärras', "update ediel_production_state set state='blocked' where company_id=$1"],
])('låser samma profil igen när %s och ett gammalt kvitto inte får öppna på nytt', async (_, sql) => {
  await live(B)
  expect(await opened()).toEqual([{ id: B.setting }])
  await db.query(sql, [B.company])
  // Bolagskortet sparar sin konfigurationsbild efter att fälten har skrivits.
  if (sql.startsWith('update companies')) {
    await db.query("select (public.canonical_capture_ediel_configuration_snapshot($1,null,'bolagskort')).id", [B.company])
  }
  expect(await opened()).toEqual([])
  await db.query(`select canonical_approve_first_live_send(company_id,(request_payload->>'readiness_check_id')::uuid,actor_user_id,idempotency_key)
    from canonical_command_results where company_id=$1 and command_type='ediel.production.first_live_send.approve'`, [B.company])
  expect(await opened()).toEqual([])
  expect(await decisions(B)).toHaveLength(1)
})

it.each([
  ['ett avvikande Ediel-id', "actor_ediel_id='99988'"],
  ['en roll utan eget godkänt test', "actor_role='esco'"],
  ['en utgången profil', "valid_to=current_date-1"],
])('inte ens rätt bolag får öppna med %s', async (_, change) => {
  await db.query('update ediel_actor_settings set ' + change + ' where id=$1', [B.setting])
  expect(await press(B)).toMatchObject({ status: 'blocked' })
  expect(await decisions(B)).toEqual([])
  expect(await opened()).toEqual([])
})

it('visar Slutför för en superadmin och kontrollerar att knappen försvinner efter beslutet', async () => {
  const { readProductionActivationOptions, readProductionBlock } = await import('@/lib/ediel/productionActivation')
  const { ProductionApprovalPanel } = await import('@/components/admin/go-live/ProductionApprovalPanel')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const panel = async () => renderToStaticMarkup(ProductionApprovalPanel({ companyId: A.company, readiness: { blockingIssues: [] } as never,
    options: await readProductionActivationOptions(A.company, APPROVER), block: await readProductionBlock(A.company) }))
  const { approveFirstProductionSend, firstSendCompletionPath } = await import('@/lib/ediel/productionSendApproval')
  const refusal = await approveFirstProductionSend({ actorUserId: APPROVER, companyId: A.company }).catch(error => error)
  expect(firstSendCompletionPath(A.company, refusal)).toMatch(new RegExp('^/admin/platform/go-live/' + A.company + '\\?.*#godkann-bolaget$'))
  expect(await panel()).toMatch(/<button class="[^"]*">Slutför godkännandet/)
  expect(await press(A, true)).toMatchObject({ status: 'live' })
  expect(await panel()).not.toContain('Slutför godkännandet')
})

it('ett aktörstest som återkallas drar in profilens sista godkända rollbevis', async () => {
  await live(B)
  expect(await opened()).toEqual([{ id: B.setting }])
  await register(db, B.company, { change: { portalStatus: 'under_test', evidenceReference: 'omprov' } })
  expect(await opened()).toEqual([])
})

it('en systemändring och testprofilen lämnar beslutet i fred', async () => {
  await live(B)
  await db.query("update ediel_actor_settings set sender_subaddress='NY' where company_id=$1 and environment='test'", [B.company])
  await db.exec("insert into ediel_rule_versions(message_family,message_code,version_code,status) values ('PRODAT','Z03','prov','active')")
  expect(await opened()).toEqual([{ id: B.setting }])
  expect(await decisions(B)).toHaveLength(1)
})

it('två samtidiga slutföranden lämnar bara ett nytt beslut för det gamla bolaget', async () => {
  const results = await Promise.all([press(A, true), press(A, true)])
  expect(results.map(r => r.status).sort()).toEqual(['blocked', 'live'])
  expect(await decisions(A)).toHaveLength(2)
  expect((await db.query('select actor_setting_id from ediel_production_send_approvals')).rows).toEqual([{ actor_setting_id: A.setting }])
  expect(await opened()).toEqual([{ id: A.setting }])
})

it('kan godkännas på nytt efter ändrade egna uppgifter men återanvänder aldrig kvittot', async () => {
  await live(B)
  const [first] = await decisions(B)
  await db.query("update companies set production_mailbox='annan@bolag.test' where id=$1", [B.company])
  await db.query("select (public.canonical_capture_ediel_configuration_snapshot($1,null,'bolagskort')).id", [B.company])
  expect((await db.query('select state,blocked_reason from ediel_production_state where company_id=$1', [B.company])).rows)
    .toEqual([{ state: 'blocked', blocked_reason: 'configuration_changed' }])
  expect(await opened()).toEqual([])
  expect(await press(B)).toMatchObject({ status: 'blocked', message: expect.stringContaining('brevlåda') })
  // Alla klick i PGlites provtransaktion får samma now(). Gör enbart de tidigare
  // körningarna äldre så att den nya, giltiga körningen också blir den senaste.
  await db.query("update ediel_go_live_events set created_at=created_at-interval '1 hour' where company_id=$1 and event_type='production_dry_run'", [B.company])
  await db.query('update companies set production_mailbox=$2 where id=$1', [B.company, SHARED_ADDRESS])
  await live(B)
  expect(await opened()).toEqual([{ id: B.setting }])
  expect(await decisions(B)).toHaveLength(2)
  expect((await db.query(`select status,metadata->>'decisionId' as id from ediel_production_send_approvals where company_id=$1 order by status`, [B.company])).rows)
    .toEqual([{ status: 'approved', id: expect.any(String) }, { status: 'revoked', id: first.id }])
})

it.each([
  ['ett annat bolag', "new.metadata:=jsonb_set(new.metadata,'{previewMetadata,companyId}',to_jsonb('" + A.company + "'::text))"],
  ['en borttagen roll', "new.metadata:=jsonb_set(new.metadata,'{previewMetadata,approvedCapabilities}','[]')"],
  ['ett utbytt aktörsbevis', "new.metadata:=jsonb_set(new.metadata,'{previewMetadata,approvedCapabilities,0,evidenceReference}',to_jsonb('annat'::text))"],
  ['fel fingeravtryck', "new.configuration_hash:=repeat('1',64)"],
])('förkastar en provkörning med %s och lämnar båda bolagen orörda', async (_, change) => {
  await db.exec(`create function pg_temp.change_run() returns trigger language plpgsql as $$begin ${change}; return new; end$$;
    create trigger change_run before insert on ediel_go_live_events for each row
    when (new.event_type='production_dry_run') execute function pg_temp.change_run()`)
  expect(await press(B)).toMatchObject({ status: 'blocked' })
  expect(await decisions(B)).toEqual([])
  expect(await decisions(A)).toHaveLength(1)
  expect(await opened()).toEqual([])
})

it('endast de ordinarie RPC-vägarna kan anropa den interna beslutsfunktionen', async () => {
  const allowed = await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(rolname,'gridex_ediel_readiness.decide_first_send_v2(uuid,uuid,uuid,text,boolean)','execute')`)
  expect(allowed.rows).toEqual([])
})

it('en profil där låset redan var avstängt ändrar inte bolagets vanliga prövning', async () => {
  await db.query('update ediel_actor_settings set production_send_lock_enabled=false where id=$1', [B.setting])
  const existing = await profiles()
  await live(B)
  expect(await profiles()).toEqual(existing)
  expect(await decisions(B)).toHaveLength(1)
})

it('öppnar inget om beviset uteblir även utan kastat fel', async () => {
  await db.exec(`create function pg_temp.skip_receipt() returns trigger language plpgsql as $$begin return null; end$$;
    create trigger skip_receipt before insert on ediel_production_send_approvals for each row execute function pg_temp.skip_receipt()`)
  expect(await press(B)).toMatchObject({ status: 'blocked' })
  expect(await decisions(B)).toEqual([])
  expect(await opened()).toEqual([])
})

it('enbart energitjänst ger ett eget beslut för ESCO utan elhandlarbehörighet', async () => {
  // Utgå från samma energitjänstbolag som provet av elhandlarkraven i 1.16e.
  await seed(db, `delete from ediel_agt_readiness where company_id='${B.company}';
    delete from tenant_actor_roles where company_id='${B.company}' and role_code like '%supplier';
    insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${B.company}','production','${B.actor}','energy_service_company','2026-01-01');
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
      values ('${B.company}','production','PRODAT','Z13','outbound',true,'2026-01-01');
    update tenant_counterparty_relations set mandate_roles=array['energy_service_company'] where id='${B.relation}';
    update ediel_actor_settings set role='esco',actor_role='esco' where company_id='${B.company}';
    update canonical_ediel_profile_identities set actor_role='esco' where company_id='${B.company}';
    delete from ediel_brp_settings where company_id='${B.company}';
    update companies set esett_status='missing',brp_ediel_id=null where id='${B.company}'`)
  await register(db, B.company, { role: 'esco', at: new Date(Date.now() - 30000).toISOString(), change: { evidenceReference: 'esco' } })
  await approve(db, B.company, { role: 'esco' })
  const result = await press(B, false, 'esco|PRODAT|Z13')
  expect(result.status, result.message ?? '').toBe('live')
  expect(await opened()).toEqual([{ id: B.setting }])
  expect((await db.query("select metadata->>'actorRole' as role from ediel_production_send_approvals")).rows).toEqual([{ role: 'esco' }])
})
