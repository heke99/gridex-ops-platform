// r4456: NY.68, NY.41, NY.54, NY.58
// masterplan: TEN-02
// Bolag A och B sänder genom samma ombud, med samma id i UNB och samma brevlåda (1.16e, ägarens krav om ombud).
// De riktiga åtgärderna och databasfunktionerna körs i PGlite mot hela schemat. Inget sänds. Varje prov körs åt båda hållen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, outboundMessage, prepareAgentClients, PRODAT_ROUTE } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, OUTSIDER, PLATFORM_ADMIN, approve, register, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) }, unstable_rethrow: (error: { url?: string }) => { if (error?.url) throw error } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => ({ transaction: inOrder, query: (sql: string, params: unknown[]) => io.db.query(sql, params) }) as unknown as PGlite) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/ediel/actionAccess', async original => ({ ...await original<object>(), requireEdielProductionPauseActionAccess: async () => ({ userId: io.user }) }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))

let last: Promise<unknown> = Promise.resolve()
function inOrder(work: (tx: PGlite) => Promise<unknown>) {
  const run = last.then(async () => {
    await io.db.exec('savepoint step')
    try { const result = await work(io.db); await io.db.exec('reset role; release savepoint step'); return result } catch (error) { await io.db.exec('rollback to savepoint step; reset role'); throw error }
  })
  last = run.catch(() => undefined)
  return run
}

type Client = (typeof AGENT_CLIENTS)[number]
const [A, B] = AGENT_CLIENTS
const HELD = 'ediel_scoped_capability_evidence_required', NOT_AGENT = 'ediel_transport_agent_not_current', OTHER = 'ediel_message_uses_other_company'
let db: PGlite
// Varje prov godkänner två bolag från början till slut.
vi.setConfig({ testTimeout: 30_000 })
beforeAll(async () => {
  Object.assign(process.env, BUILD)
  db = await createProductionActivationDatabase(); io.db = db
  await prepareAgentClients(db)
  // PB.04 (20261229100000) requires receipt terms for each supplier independently.
  for (const company of [GRIDEX, A.company, B.company]) {
    await db.query("select public.ediel_save_production_terms_v1($1,$2,'receipt_terms',$3)", [company, APPROVER,
      JSON.stringify({ termsText: 'Syntetiska mottagningsvillkor', priceModel: { model: 'synthetic' }, validFrom: '2026-01-01', noticeScope: 'none' })])
  }
  await import('@/app/admin/platform/go-live/approval-actions'); await import('@/app/admin/platform/actor-testing/actions')
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { io.user = APPROVER; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })

// NY.58: the exclusive end is a working day. Use today/tomorrow when possible,
// otherwise the nearest permitted day on the same side of now.
async function closeAgent(future: boolean) {
  const result = await db.query(`with day as (select (now() at time zone 'Europe/Stockholm')::date d),
    boundary as (select case when $3 then
      (public.gridex_withdrawal_business_day_end_v1((d+1)::timestamp at time zone 'Europe/Stockholm') at time zone 'Europe/Stockholm')::date
      else gridex_ediel_readiness.workday_before_v1(d+1) end as stop from day)
    update tenant_counterparty_relations set valid_to=stop::timestamp at time zone 'Europe/Stockholm',
      agent_notice_on=stop-14,agent_handover='Överlämnat i provet',agent_closed_at=now(),agent_closed_by=$4
    from boundary where company_id=$1 and id=$2 returning valid_to > now() as current`, [A.company,A.relation,future,APPROVER])
  expect(result.rows).toEqual([{ current: future }])
  const boundary = await db.query(`select gridex_ediel_responses.agent_at_receipt_v1(jsonb_build_object(
    'companyId',r.company_id,'environment',r.environment,'transportActorId',r.counterparty_actor_id,
    'transportEdielId',i.identifier_value,'facts',jsonb_build_object('transportRelation',to_jsonb(r)),
    'assignmentAt',r.valid_to-delta)) as active
    from tenant_counterparty_relations r join platform_actor_identifiers i on i.actor_id=r.counterparty_actor_id and i.identifier_type='EdielId'
    cross join (values (interval '1 microsecond'), (interval '0')) moments(delta)
    where r.company_id=$1 and r.id=$2 order by delta desc`,[A.company,A.relation])
  expect(boundary.rows).toEqual([{ active: true },{ active: false }])
}

const quiet = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
async function submit(action: (data: FormData) => Promise<unknown>, values: Record<string, string>) {
  const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value)
  try { await action(data) } catch (error) {
    if (!(error as { url?: string }).url) throw error
    const url = new URL((error as { url: string }).url, 'https://x.test'); return { status: url.searchParams.get('status'), message: url.searchParams.get('message') ?? '' }
  }
  throw Error('ingen omdirigering')
}
const press = async (c: Client, change: Record<string, string> = {}) => submit((await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction,
  { company_id: c.company, capability: 'supplier|PRODAT|Z03', route_profile_id: c.route, ...change })
const pause = async (c: Client) => submit((await import('@/app/admin/platform/actor-testing/actions')).pauseProductionEdielAction, { company_id: c.company, reason: 'Prov' })
const live = async (...clients: Client[]) => { for (const c of clients) { const result = await press(c); expect([result.status, result.message]).toEqual(['live', expect.any(String)]) } }
const attempt = async (sql: string, params: unknown[] = []) => {
  await db.exec('savepoint direkt')
  try { await db.query(sql, params); return 'gick' } catch (error) { await db.exec('rollback to savepoint direkt'); return (error as Error).message }
}
/** Allt som avgör om bolaget får sända, utom meddelandet. */
const picture = async (c: Client) => (await db.query(`select s.state,s.state_version::int as version,s.dry_run_id,s.readiness_check_id,s.configuration_snapshot_id,s.first_live_send_approved_at,l.locked,l.locked_reason,c.live_ediel_enabled,
  (select count(*)::int from ediel_go_live_events e where e.company_id=c.id) as events,(select count(*)::int from ediel_production_readiness_checks e where e.company_id=c.id) as checks,
  (select count(*)::int from ediel_configuration_snapshots e where e.company_id=c.id) as snapshots,(select count(*)::int from canonical_audit_events e where e.company_id=c.id) as audit,
  (select jsonb_agg(to_jsonb(a) order by a.id) from ediel_agt_readiness a where a.company_id=c.id) as tests
  from companies c join ediel_production_state s on s.company_id=c.id join ediel_send_locks l on l.company_id=c.id where c.id=$1`, [c.company])).rows[0]
const wire = (n: number, legal: string, sender = '54321') => `UNB+UNOC:3+${sender}:ZZ+91101:ZZ+261224:1200+I${n}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC${n}+9'NAD+FR+${legal}:SVK:260'NAD+DO+91101:SVK:260'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+I${n}'`
const business = (c: Client, n: number, change: { legal?: string; route?: string; sender?: string } = {}) => outboundMessage(db, n, { family: 'PRODAT', code: 'Z03', company: c.company, route: change.route ?? c.route, sender: change.sender, raw: wire(n, change.legal ?? c.ediel, change.sender) })
const gate = (c: Client, id: string) => attempt('select ediel_require_scoped_capability_for_message_v1($1,$2)', [c.company, id])
async function receipt(c: Client, n: number, family: 'CONTRL' | 'APERAK' | 'UTILTS_ERR', sender = '54321', application = '23-DDQ-PRODAT') {
  await quiet(`insert into ediel_messages(id,company_id,environment,direction,status,message_standard,message_family,message_code,sender_ediel_id,receiver_ediel_id,raw_payload,route_profile_id)
    values ('${uid(n)}','${c.company}','production','outbound','prepared','edifact','${family}','${family === 'UTILTS_ERR' ? 'ERR' : family}','${sender}','91101',$w$UNB+UNOC:3+${sender}:ZZ+91101:ZZ+261224:1200+K${n}++${application}'UNH+1+${family}:D:96A:UN:X'UNT+2+1'UNZ+1+K${n}'$w$,'${c.route}')`)
  return uid(n)
}

describe.each([['A', A, B], ['B', B, A]] as Array<[string, Client, Client]>)('det som görs för bolag %s', (_, one, other) => {
  it('ändrar inget för det andra: test, provkörning, bevis, godkännande, paus och sändlås', async () => {
    const before = await picture(other)
    await live(one)
    const mine = await business(one, 900), theirs = await business(other, 901)
    expect(await gate(one, mine)).toBe('gick'); expect(await gate(other, theirs)).toBe(HELD)
    expect(await picture(other)).toEqual(before)
    // Det egna beviset för provkörningen och aktörstestet räknas bara för bolaget självt.
    const evidence = async (c: Client) => (await db.query<{ missing: string[] }>(`select canonical_ediel_production_evidence_readiness($1)->'missing' as missing`, [c.company])).rows[0].missing
    expect(await evidence(one)).toEqual([]); expect(await evidence(other)).toEqual(['SHADOW_PRODUCTION'])
    await quiet(`delete from ediel_agt_readiness where company_id='${other.company}'`)
    expect(await evidence(other)).toEqual(['AGT', 'SHADOW_PRODUCTION'])
  })

  it('stoppar inte det andra när båda är i drift', async () => {
    await live(one, other)
    const mine = await business(one, 900), theirs = await business(other, 901), before = await picture(other)
    const stopped = async (change: () => Promise<unknown>) => {
      await db.exec('savepoint fall'); await change()
      expect(await gate(one, mine)).toBe(HELD); expect(await gate(other, theirs)).toBe('gick'); expect(await picture(other)).toEqual(before)
      await db.exec('rollback to savepoint fall')
    }
    await stopped(() => pause(one))
    await stopped(() => db.exec(`update ediel_send_locks set locked=true where company_id='${one.company}'`))
    await stopped(() => db.exec(`update ediel_actor_settings set sender_subaddress='NY' where id='${one.setting}'`))
    await stopped(() => register(db, one.company, { change: { evidenceReference: 'nytt', portalStatus: 'under_test' } }))
    await stopped(() => quiet(`delete from ediel_agt_readiness where company_id='${one.company}'`))
  })

  it('kan inte använda det andra bolagets kontroll, provkörning, rutt eller bekräftelse', async () => {
    await live(other)
    const theirs = (await db.query<Record<string, string>>('select configuration_snapshot_id as s,readiness_check_id as r,dry_run_id as d from ediel_production_state where company_id=$1', [other.company])).rows[0]
    expect(await attempt(`select canonical_transition_ediel_production($1,'live',null,$2,$3,$4,'prov',$5,'nyckel')`, [one.company, theirs.s, theirs.r, theirs.d, APPROVER])).not.toBe('gick')
    expect((await press(one, { route_profile_id: other.route })).status).toBe('blocked')
    expect(await picture(one)).toMatchObject({ state: 'blocked', locked: true })
  })

  it.each([
    ['saknas', `delete from tenant_counterparty_relations where id=$id`],
    ['är avstängd', `update tenant_counterparty_relations set is_enabled=false where id=$id`],
    ['är avslutad', `update tenant_counterparty_relations set valid_to=now()-interval '1 minute' where id=$id`],
    ['gäller inte ännu', `update tenant_counterparty_relations set valid_from=now()+interval '1 day' where id=$id`],
    ['saknar avtalsreferens', `update tenant_counterparty_relations set edi_agreement_reference=null where id=$id`],
    ['saknar avtalsdatum', `update tenant_counterparty_relations set edi_agreement_signed_on=null where id=$id`],
    ['har ett avtalsdatum framåt', `update tenant_counterparty_relations set edi_agreement_signed_on=current_date+5 where id=$id`],
    ['saknar Svenska kraftnäts godkännande', `update tenant_counterparty_relations set svk_approved_on=null where id=$id`],
    ['har ett godkännande framåt', `update tenant_counterparty_relations set svk_approved_on=current_date+5 where id=$id`],
    ['har ingen fullmakt', `update tenant_counterparty_relations set mandate_roles='{}' where id=$id`],
    ['har fullmakt för en annan roll', `update tenant_counterparty_relations set mandate_roles=array['energy_service_company'] where id=$id;insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ($company,'production',$actor,'energy_service_company','2026-01-01')`],
    ['pekar på ett annat ombud', `update tenant_counterparty_relations set counterparty_actor_id='${uid(29)}' where id=$id`],
  ])('ombudsrelationen %s: bolagets köade meddelanden och kvittenser stoppas, inte det andra bolagets', async (_, sql) => {
    await live(one, other)
    const mine = [await business(one, 900), await receipt(one, 910, 'CONTRL'), await receipt(one, 911, 'APERAK'), await receipt(one, 912, 'UTILTS_ERR')]
    const theirs = [await business(other, 901), await receipt(other, 920, 'CONTRL'), await receipt(other, 921, 'APERAK'), await receipt(other, 922, 'UTILTS_ERR')]
    for (const id of mine) expect(await gate(one, id)).toBe('gick')
    await quiet(sql.replaceAll('$id', `'${one.relation}'`).replaceAll('$company', `'${one.company}'`).replaceAll('$actor', `'${one.actor}'`))
    expect(await Promise.all([gate(one, mine[0])])).toEqual([HELD])
    for (const id of mine.slice(1)) expect(await gate(one, id)).toBe(NOT_AGENT)
    for (const id of theirs) expect(await gate(other, id)).toBe('gick')
  })

  it('ombudets eget godkända test ersätter inte bolagets', async () => {
    await register(db, GRIDEX); await approve(db, GRIDEX)
    await quiet(`delete from ediel_agt_readiness where company_id='${one.company}'`)
    expect(await press(one)).toMatchObject({ status: 'blocked', message: expect.stringMatching(/Godkänd är inte registrerad/) })
    await live(other)
    expect(await gate(other, await business(other, 901))).toBe('gick')
  })
})

describe('meddelandet hör till rätt bolag', () => {
  it.each([
    ['den juridiska avsändaren är det andra bolaget', () => business(A, 900, { legal: B.ediel }), OTHER],
    ['den juridiska avsändaren är ombudet', () => business(A, 900, { legal: '54321' }), OTHER],
    ['avsändaren i UNB är bolaget självt fast ombudet sänder', () => business(A, 900, { sender: A.ediel }), HELD],
    ['rutten är det andra bolagets', () => business(A, 900, { route: B.route }), OTHER],
    ['rutten använder det andra bolagets certifikat', async () => { await quiet(`insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,environment,source) values ('${uid(251)}','${B.company}','AB','x','production','manual');update ediel_route_profiles set receiver_certificate_id='${uid(251)}' where id='${A.route}'`); return business(A, 900) }, OTHER],
    ['rutten använder det andra bolagets brevlåda', async () => { await quiet(`insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active) values ('${uid(252)}','${B.company}','production','B','b@bolag.test',false);update ediel_route_profiles set mailbox_id='${uid(252)}' where id='${A.route}'`); return business(A, 900) }, OTHER],
  ] as Array<[string, () => Promise<string>, string]>)('stopp: %s', async (_, arrange, reason) => {
    await live(A, B)
    expect(await gate(A, await arrange())).toBe(reason)
    expect(await gate(B, await business(B, 901))).toBe('gick')
  })

  it('det delade certifikatet och den delade brevlådan får användas av båda, men en kvittens via fel rutt stoppas', async () => {
    await live(A, B)
    await quiet(`insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,environment,source) values ('${uid(251)}',null,'AB','x','production','manual');update ediel_route_profiles set receiver_certificate_id='${uid(251)}' where id in ('${A.route}','${B.route}')`)
    expect(await gate(A, await business(A, 900))).toBe('gick'); expect(await gate(B, await business(B, 901))).toBe('gick')
    const id = await receipt(A, 910, 'APERAK'); await quiet(`update ediel_messages set route_profile_id='${B.route}' where id='${id}'`)
    expect(await gate(A, id)).toBe(OTHER)
  })

  it('ett meddelande kan inte sändas i det andra bolagets namn', async () => {
    await live(A, B)
    expect(await gate(B, await business(A, 900))).toBe(HELD)
  })

  it('kvittenser med bolagets eget id påverkas inte av ombudet, och fullmakten prövas för rollen i filen', async () => {
    await live(A)
    const own = await receipt(A, 910, 'APERAK', A.ediel), esco = await receipt(A, 911, 'APERAK', '54321', '23-DGI-PRODAT'), none = await receipt(A, 912, 'CONTRL', '54321', '')
    expect(await gate(A, esco)).toBe(NOT_AGENT); expect(await gate(A, none)).toBe('gick')
    await quiet(`delete from tenant_counterparty_relations where id='${A.relation}'`)
    expect(await gate(A, own)).toBe('gick'); expect(await gate(A, none)).toBe(NOT_AGENT)
  })
})

describe('omedelbart före sändningen', () => {
  /** Transportens egen funktion, som körs när meddelandet lämnar kön. Bindningen är tom, så inget kan sändas. */
  const transport = (c: Client, id: string, actor = c.handler) => attempt('select gridex_ediel_transport.mutate_before_service_origin_v1($1)', [JSON.stringify({
    companyId: c.company, environment: 'production', messageId: id, actorUserId: actor, attemptId: uid(990), action: 'prepare', owner: { kind: 'direct' }, binding: {} })])
  const seal = (id: string) => quiet(`update ediel_messages set immutable_rendered_at=now(),immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') where id='${id}'`)

  it('en ändring av fullmakten stoppar redan köade meddelanden för A men inte för B', async () => {
    await live(A, B)
    const mine = await business(A, 900), reply = await receipt(A, 910, 'APERAK'), theirs = await business(B, 901)
    for (const id of [mine, reply, theirs]) await seal(id)
    // Provet når förbi spärren och stannar på den tomma bindningen.
    const past = await transport(B, theirs)
    expect(past).toMatch(/^ediel_transport_/); expect(past).not.toBe('ediel_transport_actor_not_authorized')
    expect(await transport(A, mine)).toBe(past)
    const replyPast = await transport(A, reply); expect(replyPast).not.toBe(NOT_AGENT)
    expect(await attempt("update tenant_counterparty_relations set valid_to=now()-interval '1 minute' where company_id=$1 and id=$2", [A.company,A.relation])).toBe('agent_handover_required')
    await closeAgent(false)
    expect(await transport(A, mine)).toBe(HELD); expect(await transport(A, reply)).toBe(NOT_AGENT)
    expect(await transport(B, theirs)).toBe(past)
  })

  it('en handläggare i A kan inte sända för B, och en superadmin utan medlemskap sänder inte i bolagets namn', async () => {
    await live(A, B)
    const theirs = await business(B, 901); await seal(theirs)
    expect(await transport(B, theirs, A.handler)).toBe('ediel_transport_actor_not_authorized')
    expect(await transport(B, theirs, APPROVER)).toBe('ediel_transport_actor_not_authorized')
  })
})

describe('NY.58: uppdragets slut', () => {
  const G = { company: GRIDEX, ediel: '54321', route: PRODAT_ROUTE } as Client
  async function all() {
    await register(db, GRIDEX); await approve(db, GRIDEX); await live(A, B, G)
    // Spärren för nya affärer (NY.68) är av. Stoppet får inte bero på den.
    expect((await db.query('select gridex_ediel_readiness.new_business_gate_enabled_v1() as v')).rows).toEqual([{ v: false }])
    return [await business(A, 900), await business(B, 901), await business(G, 902)]
  }
  it('sista dagen går affärer från alla tre, och från slutdagen stoppas bara det avslutade bolagets', async () => {
    const [a, b, g] = await all()
    await db.exec('savepoint framtid')
    await closeAgent(true)
    expect([await gate(A, a), await gate(B, b), await gate(G, g)]).toEqual(['gick', 'gick', 'gick'])
    await db.exec('rollback to savepoint framtid')
    await closeAgent(false)
    expect([await gate(A, a), await gate(B, b), await gate(G, g)]).toEqual([HELD, 'gick', 'gick'])
  })
  it('ett aktörstest med ombudets id kan inte registreras efter slutet och öppnar inget', async () => {
    const [a, b, g] = await all()
    await closeAgent(false)
    await db.exec('savepoint prov')
    await expect(register(db, A.company, { change: { evidenceReference: 'efter-slutet' } })).rejects.toThrow('ediel_portal_evidence_identity_mismatch')
    await db.exec('rollback to savepoint prov')
    expect([await gate(A, a), await gate(B, b), await gate(G, g)]).toEqual([HELD, 'gick', 'gick'])
  })
  it('bolaget kan inte gå runt slutet med sitt eget id i UNB', async () => {
    await all(); await closeAgent(false)
    expect(await gate(A, await business(A, 903, { sender: A.ediel }))).toBe(HELD)
  })
})

describe('behörighet', () => {
  const PAUSE = `select canonical_transition_ediel_production($1,'paused',null,null,null,null,'prov',$2,gen_random_uuid()::text)`
  it('en handläggare i A kan pausa A men inte pausa, förbereda, godkänna eller aktivera B', async () => {
    await live(A, B)
    const before = await picture(B)
    expect(await attempt(PAUSE, [B.company, A.handler])).toBe('actor_not_authorized_for_ediel_production_transition')
    expect(await attempt(PAUSE.replace(`'paused'`, `'prepared'`), [B.company, A.handler])).toBe('actor_not_authorized_for_ediel_production_transition')
    expect(await attempt(PAUSE.replace(`'paused'`, `'live'`), [B.company, A.handler])).toBe('actor_not_authorized_for_ediel_production_transition')
    await expect(register(db, B.company, { by: A.handler, change: { evidenceReference: 'nytt' } })).rejects.toThrow()
    await db.exec('rollback; begin'); await live(A, B)
    expect(await attempt(`select ediel_approve_portal_status_v1($1,$2,'supplier','PRODAT',now())`, [B.company, A.handler])).not.toBe('gick')
    expect(await attempt(`select ediel_register_platform_evidence_v1($1,'TGT','approved','r','d',now(),null,null)`, [A.handler])).toBe('ediel_platform_evidence_forbidden')
    expect((await picture(B) as { tests: unknown }).tests).toEqual((before as { tests: unknown }).tests)
    expect(await picture(B)).toMatchObject({ state: 'live', locked: false })
    expect(await attempt(PAUSE, [A.company, A.handler])).toBe('gick')
    expect(await picture(A)).toMatchObject({ state: 'paused', locked: true }); expect(await picture(B)).toMatchObject({ state: 'live', locked: false })
  })

  it('en handläggare i A läser bara A, i varje tabell som sidan bygger på', async () => {
    await live(A, B); await business(A, 900); await business(B, 901)
    await db.exec(`grant usage on schema public,auth to authenticated; select set_config('request.jwt.claims','{"sub":"${A.handler}","role":"authenticated"}',true),set_config('request.jwt.claim.sub','${A.handler}',true),set_config('request.jwt.claim.role','authenticated',true)`)
    const seen: Record<string, string[] | string> = {}
    for (const table of ['ediel_production_state', 'ediel_messages', 'ediel_go_live_events', 'ediel_production_readiness_checks', 'ediel_configuration_snapshots', 'ediel_send_locks', 'ediel_agt_readiness']) {
      await db.exec('savepoint las; set local row_security=on; set local role authenticated')
      try { seen[table] = (await db.query<{ c: string }>(`select distinct company_id as c from ${table} where company_id is not null order by 1`)).rows.map(row => row.c) } catch (error) { seen[table] = /^permission denied/.test((error as Error).message) ? 'nekad' : (error as Error).message }
      await db.exec('rollback to savepoint las')
    }
    const own = [A.company]
    expect(seen).toEqual({ ediel_production_state: own, ediel_messages: own, ediel_go_live_events: own, ediel_production_readiness_checks: own, ediel_configuration_snapshots: own, ediel_send_locks: 'nekad', ediel_agt_readiness: 'nekad' })
    await db.exec('savepoint las; set local row_security=on; set local role authenticated')
    await expect(db.query('select ediel_production_activation_options_v1($1,$2,$3)', [A.handler, B.company, 'x'])).rejects.toMatchObject({ code: '42501' })
    await db.exec('rollback to savepoint las')
  })

  it('bara en superadmin sätter flera bolag i drift, och varje händelse i loggen bär rätt bolag', async () => {
    for (const user of [PLATFORM_ADMIN, OUTSIDER, A.handler]) { io.user = user; for (const c of [A, B]) expect(await press(c)).toMatchObject({ status: 'blocked', message: expect.stringMatching(/Bara en superadmin/) }) }
    io.user = APPROVER; await live(A, B); await pause(B)
    const rows = (await db.query(`select company_id as c,event_type as e,actor_user_id as a from canonical_audit_events where event_type in ('EDIEL_PRODUCTION_ACTIVATED','EDIEL_PRODUCTION_PAUSED') order by company_id,event_type`)).rows
    expect(rows).toEqual([{ c: A.company, e: 'EDIEL_PRODUCTION_ACTIVATED', a: APPROVER }, { c: B.company, e: 'EDIEL_PRODUCTION_ACTIVATED', a: APPROVER }, { c: B.company, e: 'EDIEL_PRODUCTION_PAUSED', a: APPROVER }])
  })
})

it('en mottagen fil till ombudets delade id hör till bolaget som meddelandet gäller', async () => {
  // NY.54: svaret går från den delade adressen, men originalet hör till bolaget i meddelandet, också för bolaget som
  // själv har id:t. Ett bolag som inte använder adressen får inget: filen hålls.
  // Bara den del av mottagningen som avgör den tekniska mottagaren körs här.
  await db.exec('alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger ediel_capture_technical_source')
  const receive = async (n: number, company: string) => {
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,status) values ($1,$2,'production','inbound','edifact','PRODAT','Z04',$3,'received')`,
      [uid(n), company, `UNB+UNOC:3+91101:ZZ+54321:ZZ+261224:1200+I${n}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+D+9'UNT+3+1'UNZ+1+I${n}'`])
    return (await db.query(`select status,reason,company_id as company from gridex_ediel_technical_ack.sources where source_message_id=$1`, [uid(n)])).rows
  }
  for (const [index, client] of [A.company, B.company, GRIDEX].entries()) expect(await receive(930 + index, client)).toEqual([{ status: 'ready', reason: null, company: client }])
  await db.query(`update tenant_counterparty_relations set is_enabled = false where company_id = $1`, [B.company])
  expect(await receive(940, B.company)).toEqual([{ status: 'held', reason: 'ediel_technical_endpoint_unqualified', company: null }])
})
