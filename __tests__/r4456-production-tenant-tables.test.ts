// r4456: NY.68, NY.41
// Bolagens åtskillnad i databasen, mottagna original utan bolag, bolag med bara energitjänst och avstängda bolag (1.16e).
// De riktiga åtgärderna och databasfunktionerna körs i PGlite mot hela schemat. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, outboundMessage, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, approve, register, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '', before: null as null | ((name: string) => Promise<void>) }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) }, unstable_rethrow: (error: { url?: string }) => { if (error?.url) throw error } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => ({ transaction: inOrder, query: (sql: string, params: unknown[]) => io.db.query(sql, params) }) as unknown as PGlite)
  return { supabaseService: { from: client.from, rpc: async (name: string, args: Record<string, unknown>) => { await io.before?.(name); return client.rpc(name, args) } } }
})
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }), isPlatformAdminContext: () => true }))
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

const [A] = AGENT_CLIENTS
let db: PGlite
beforeAll(async () => {
  Object.assign(process.env, BUILD)
  db = await createProductionActivationDatabase(); io.db = db
  await prepareAgentClients(db)
  await import('@/app/admin/platform/go-live/approval-actions'); await import('@/app/admin/platform/go-live/actions')
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { io.user = APPROVER; io.before = null; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })

const quiet = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
async function submit(action: (data: FormData) => Promise<unknown>, values: Record<string, string>) {
  const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value)
  try { await action(data) } catch (error) {
    if (!(error as { url?: string }).url) throw error
    const url = new URL((error as { url: string }).url, 'https://x.test'); return { status: url.searchParams.get('status'), message: url.searchParams.get('message') ?? '' }
  }
  throw Error('ingen omdirigering')
}
const press = async (capability = 'supplier|PRODAT|Z03', c = A) => submit((await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction, { company_id: c.company, capability, route_profile_id: c.route })
const attempt = async (sql: string, params: unknown[] = []) => {
  await db.exec('savepoint direkt')
  try { await db.query(sql, params); return 'gick' } catch (error) { await db.exec('rollback to savepoint direkt'); return (error as Error).message }
}

const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0].value
const measure = () => one<{ passed: boolean; faults: string[] }>('select gridex_ediel_readiness.measure_tenant_integrity_v1() as value')
const as = async (role: string, sql: string) => { await db.exec(`savepoint roll; grant usage on schema auth to anon,authenticated; set local row_security=on; set local role ${role}`); const result = await attempt(sql); await db.exec('reset role; set local row_security=off; release savepoint roll'); return result }
const TABLES = ['customers', 'customer_sites', 'metering_points', 'customer_contracts', 'ediel_messages', 'ediel_outbox', 'metering_values', 'billing_underlays', 'customer_invoices', 'grid_owner_information_requests', 'manual_email_outbox']
const SERVER_ONLY = ['ediel_messages', 'ediel_outbox', 'metering_values', 'billing_underlays', 'customer_invoices']

describe('databasen uppfyller mätningen utan undantag', () => {
  it('mätningen är godkänd på det riktiga schemat och de elva tabellerna har tvingande radskydd', async () => {
    expect(await measure()).toMatchObject({ passed: true, faults: [] })
    expect((await db.query('select relname from pg_class where relnamespace=$1::regnamespace and relname=any($2) and relrowsecurity and relforcerowsecurity', ['public', TABLES])).rows).toHaveLength(11)
  })

  it.each(SERVER_ONLY)('%s: inloggade och anonyma kan inte skriva, läsrätten är som förut och servern kan skriva', async table => {
    for (const role of ['anon', 'authenticated']) for (const sql of [`delete from ${table}`, `insert into ${table} default values`, `update ${table} set company_id=company_id`]) expect(await as(role, sql)).toBe(`permission denied for table ${table}`)
    // Kön har inloggade aldrig fått läsa.
    expect(await as('authenticated', `select id from ${table}`)).toBe(table === 'ediel_outbox' ? 'permission denied for table ediel_outbox' : 'gick')
    expect(await as('service_role', `delete from ${table} where false`)).toBe('gick')
  })

  it('de andra tabellerna har kvar sina rättigheter', async () => {
    for (const table of TABLES.filter(name => !SERVER_ONLY.includes(name))) for (const right of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect([table, right, await one('select has_table_privilege($1,$2,$3) as value', ['authenticated', table, right])]).toEqual([table, right, true])
    }
  })

  it('manual_email_outbox är stängd för anonyma', async () => {
    expect(await as('anon', 'select * from manual_email_outbox')).toBe('permission denied for table manual_email_outbox')
    expect(await as('service_role', 'select * from manual_email_outbox')).toBe('gick')
  })

  it('en funktion som ägs av en roll med BYPASSRLS ser raderna även när tabellen ägs av samma roll och radskyddet är tvingande', async () => {
    await db.exec(`create role prov_agare nosuperuser bypassrls; create role prov_utan nosuperuser nobypassrls;
      create table prov_rad(a int); insert into prov_rad values (1); alter table prov_rad enable row level security; alter table prov_rad force row level security; grant select on prov_rad to prov_utan;
      create function prov_las() returns bigint language sql security definer as 'select count(*) from public.prov_rad'; create function prov_las_utan() returns bigint language sql security definer as 'select count(*) from public.prov_rad';
      alter table prov_rad owner to prov_agare; alter function prov_las() owner to prov_agare; alter function prov_las_utan() owner to prov_utan; set local row_security=on; set local role prov_utan`)
    expect([await one('select public.prov_las()::int as value'), await one('select public.prov_las_utan()::int as value')]).toEqual([1, 0])
    await db.exec('reset role')
  })
})

describe('ediel_messages utan bolag', () => {
  /** Ett original som mottagningen håller utan bolag. Mottagningens register är riktigt, raderna är påhittade. */
  const held = async (n: number, register = true) => {
    const raw = `UNB+UNOC:3+91101:14+54321:14+261224:1200+H${n}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOC${n}+9'UNT+3+1'UNZ+1+H${n}'`
    await quiet(`insert into ediel_messages(id,company_id,environment,direction,status,message_standard,message_family,message_code,raw_payload,message_received_at,inbound_email_message_id,mailbox_message_id,execution_context_snapshot)
      values ('${uid(n)}',null,'production','inbound','received','edifact','PRODAT','Z04',$w$${raw}$w$,'2026-12-01','${uid(n + 1)}','${uid(n + 1)}','{}')`)
    if (register) await quiet(`insert into gridex_unattributed_intake.technical_births(source_message_id,inbound_email_message_id,parse_result_id,payload_hash,environment,received_at,physical_envelope,message_family,message_code,actor_user_id,birth_transaction)
      select id,inbound_email_message_id,'${uid(n + 2)}',gridex_unattributed_intake.sha_v1(raw_payload),environment,message_received_at,gridex_ediel_technical_ack.envelope(raw_payload),'PRODAT','Z04','${APPROVER}',1 from ediel_messages where id='${uid(n)}'`)
    return uid(n)
  }
  const erase = (id: string, change = '') => quiet(`insert into gridex_unattributed_intake.wrong_recipient_erasures(inbound_email_message_id,source_message_id,is_copy,ack_message_id,ack_sent_at,payload_sha256)
    select inbound_email_message_id,source_message_id,false,'${uid(999)}',now(),payload_hash from gridex_unattributed_intake.technical_births where source_message_id='${id}'; ${change}; update ediel_messages set raw_payload=null where id='${id}'`)
  const FAULT = { passed: false, faults: expect.arrayContaining(['tenantless_rows:ediel_messages']) }
  const rows = () => one<number>('select tenantless_operational_rows::int as value from gridex_runtime_operational_integrity_v3')

  it('en registrerad rad stoppar inget bolag, varken före eller efter tömningen', async () => {
    const id = await held(950)
    expect(await measure()).toMatchObject({ passed: true }); expect(await rows()).toBe(0)
    await erase(id)
    expect(await measure()).toMatchObject({ passed: true }); expect(await rows()).toBe(0)
    expect(await press()).toMatchObject({ status: 'live' })
  })

  it('en rad som inte är registrerad räknas, och bolaget godkänns inte', async () => {
    await held(950); await held(960, false)
    expect(await measure()).toMatchObject(FAULT); expect(await rows()).toBe(1)
    expect((await press()).status).toBe('blocked')
  })

  it.each([
    ['innehållet är ändrat', async (id: string) => quiet(`update ediel_messages set raw_payload=raw_payload||' ' where id='${id}'`)],
    ['raden är utgående', async (id: string) => quiet(`update ediel_messages set direction='outbound' where id='${id}'`)],
    ['raden har en kund', async (id: string) => quiet(`update ediel_messages set customer_id='${uid(998)}' where id='${id}'`)],
    ['innehållet är borta utan kvitto', async (id: string) => quiet(`update ediel_messages set raw_payload=null where id='${id}'`)],
    ['kvittot gäller en kopia', async (id: string) => erase(id, `update gridex_unattributed_intake.wrong_recipient_erasures set is_copy=true`)],
    ['kvittot gäller ett annat innehåll', async (id: string) => erase(id, `update gridex_unattributed_intake.wrong_recipient_erasures set payload_sha256='${'e'.repeat(64)}'`)],
  ])('en registrerad rad räknas när %s', async (_, change) => {
    const id = await held(950); await change(id)
    expect(await measure()).toMatchObject(FAULT); expect(await rows()).toBe(1)
  })

  it('bara servern får räkna, och ingen får fråga om en enskild rad', async () => {
    expect(await as('service_role', 'select gridex_unattributed_intake.unregistered_tenantless_messages_v1()')).toBe('gick')
    for (const role of ['anon', 'authenticated']) expect(await as(role, 'select gridex_unattributed_intake.unregistered_tenantless_messages_v1()')).toMatch(/permission denied/)
  })
})

describe('elhandlarkraven gäller bara när elhandlarrollen ingår', () => {
  const readiness = () => one<{ supplier_required: boolean; blockers: string[] }>('select gridex_company_go_live_readiness($1) as value', [A.company])
  const esco = () => press('esco|PRODAT|Z13')
  const gate = (id: string) => attempt('select ediel_require_scoped_capability_for_message_v1($1,$2)', [A.company, id])
  const escoTest = async () => { await register(db, A.company, { role: 'esco', at: new Date(Date.now() - 30_000).toISOString(), change: { evidenceReference: 'esco' } }); await approve(db, A.company, { role: 'esco' }) }
  const profile = `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${A.company}','production','${A.actor}','energy_service_company','2026-01-01') on conflict do nothing;
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from) values ('${A.company}','production','PRODAT','Z13','outbound',true,'2026-01-01');
    update tenant_counterparty_relations set mandate_roles=array['electricity_supplier','energy_service_company'] where id='${A.relation}'`
  /** Bara energitjänst: ingen elhandlarprofil, ingen balansansvarig och ingen eSett. */
  const onlyEsco = async () => {
    await quiet(`delete from ediel_agt_readiness where company_id='${A.company}'; ${profile}; delete from tenant_actor_roles where company_id='${A.company}' and role_code like '%supplier';
      update ediel_actor_settings set role='esco',actor_role='esco' where company_id='${A.company}'; update canonical_ediel_profile_identities set actor_role='esco' where company_id='${A.company}';
      delete from ediel_brp_settings where company_id='${A.company}'; update companies set esett_status='missing',brp_ediel_id=null where id='${A.company}'`)
    await escoTest()
  }
  const noBrp = () => quiet(`delete from ediel_brp_settings where company_id='${A.company}'; update companies set esett_status='missing' where id='${A.company}'`)

  it('bara energitjänst: bolaget går i drift utan balansansvarig och eSett, och kontrollen säger inte att de är klara', async () => {
    await onlyEsco()
    expect(await readiness()).toMatchObject({ supplier_required: false, blockers: [] })
    expect(await esco()).toMatchObject({ status: 'live' })
    const passed = (await one<Array<{ code: string }>>('select passed_checks as value from ediel_production_readiness_checks where company_id=$1 order by created_at desc limit 1', [A.company])).map(item => item.code)
    expect(passed).toContain('supplier_requirements_not_applicable'); expect(passed).not.toContain('brp_active'); expect(passed).not.toContain('esett_ready')
  })

  it('bara energitjänst: kraven på den egna rollen finns kvar', async () => {
    await onlyEsco(); await quiet(`update ediel_actor_settings set role='supplier',actor_role='supplier' where company_id='${A.company}' and environment='production'`)
    expect((await readiness()).blockers).toEqual(expect.arrayContaining(['Aktiv energitjänst-produktionsaktörsprofil saknas']))
    expect((await esco()).status).toBe('blocked')
  })

  it('bara elhandlare: balansansvarig och eSett krävs som förut', async () => {
    expect(await readiness()).toMatchObject({ supplier_required: true, blockers: [] })
    await noBrp()
    expect((await readiness()).blockers).toHaveLength(2)
    expect((await press()).status).toBe('blocked')
  })

  it('båda rollerna: elhandlarkraven gäller, också när kontrollen görs för energitjänst', async () => {
    await quiet(profile); await escoTest()
    expect(await readiness()).toMatchObject({ supplier_required: true })
    await db.exec('savepoint utan'); await noBrp(); expect((await esco()).status).toBe('blocked'); await last; await db.exec('rollback to savepoint utan')
    expect(await press()).toMatchObject({ status: 'live' })
  })

  it('utan godkända test gäller elhandlarkraven', async () => {
    await quiet(`delete from ediel_agt_readiness where company_id='${A.company}'`)
    expect((await readiness()).supplier_required).toBe(true)
  })

  it('ett elhandlartest som godkänns senare öppnar inte elhandlarens meddelanden förrän bolaget har godkänts på nytt', async () => {
    await onlyEsco(); await esco()
    await quiet(`insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${A.company}','production','${A.actor}','electricity_supplier','2026-01-01')`)
    await register(db, A.company, { change: { evidenceReference: 'senare' } }); await approve(db, A.company)
    const id = await outboundMessage(db, 900, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route, raw: `UNB+UNOC:3+54321:ZZ+91101:ZZ+261224:1200+I900++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC900+9'NAD+FR+${A.ediel}:SVK:260'NAD+DO+91101:SVK:260'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+I900'` })
    expect(await gate(id)).toBe('ediel_scoped_capability_evidence_required')
    const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
    expect(JSON.stringify(await readProductionActivationOptions(A.company, APPROVER))).toContain('supplier_requirements_not_approved')
    // Samma meddelande går igenom när kontrollen bakom godkännandet har prövat elhandlarkraven.
    await quiet(`update ediel_production_readiness_checks set passed_checks=passed_checks||'[{"code":"brp_active"},{"code":"esett_ready"}]' where company_id='${A.company}'`)
    expect(await gate(id)).toBe('gick')
  })
})

it('ett bolag som stängs av (suspended) kan inte sända, fast produktionsläget står kvar som live', async () => {
  await press()
  const id = await outboundMessage(db, 900, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route, raw: `UNB+UNOC:3+54321:ZZ+91101:ZZ+261224:1200+I900++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC900+9'NAD+FR+${A.ediel}:SVK:260'NAD+DO+91101:SVK:260'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+I900'` })
  await quiet(`update ediel_messages set immutable_rendered_at=now(),immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') where id='${id}'; insert into ediel_outbox(id,company_id,ediel_message_id,environment,lock_key,status) values ('${uid(901)}','${A.company}','${id}','production','k','queued')`)
  const decision = () => one<{ allowed: boolean; reason_code: string }>(`select to_jsonb(d) as value from canonical_tenant_operation_decision($1,'ediel.production.send') d`, [A.company])
  const transport = () => attempt('select gridex_ediel_transport.mutate_before_service_origin_v1($1)', [JSON.stringify({ companyId: A.company, environment: 'production', messageId: id, actorUserId: A.handler, attemptId: uid(990), action: 'prepare', owner: { kind: 'direct' }, binding: {} })])
  expect(await decision()).toMatchObject({ allowed: true }); expect(await transport()).not.toBe('ediel_transport_actor_not_authorized')
  await quiet(`update companies set status='suspended',is_active=false where id='${A.company}'`)
  expect(await one('select state as value from ediel_production_state where company_id=$1', [A.company])).toBe('live')
  // Transportens sista kontroll före SMTP, och kön.
  expect(await decision()).toMatchObject({ allowed: false, reason_code: 'tenant_suspended' }); expect(await transport()).toBe('ediel_transport_actor_not_authorized')
  const { claimEdielOutboxItems } = await import('@/lib/ediel/outbox/claimOutboxItems')
  expect(await claimEdielOutboxItems({ workerId: 'prov', environment: 'production', companyId: A.company })).toEqual([])
  expect((await db.query('select status,blocked_reason from ediel_outbox where id=$1', [uid(901)])).rows).toEqual([{ status: 'blocked_tenant_state', blocked_reason: 'tenant_suspended' }])
})
