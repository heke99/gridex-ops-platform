// r4456: NY.68, NY.41
// En superadmin häver spärren för ett bolag, eller aktiverar ett nytt, utan sparat meddelande (1.16e). De riktiga
// åtgärderna, kontrollerna och databasfunktionerna körs i PGlite mot hela schemat. Bara inloggning, omdirigering
// och jämförelsen av regelutgåvan är ersatta. Inget skapas som går att köa eller sända.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTOR_SETTING, BUILD, FINGERPRINT, OTHER_ROUTE, PRODAT_ROUTE, TEST_ROUTE, UTILTS_ROUTE, createProductionActivationDatabase, outboundMessage } from './helpers/productionActivationDatabase'
import { APPROVER, CLIENT_A, GRIDEX, OUTSIDER, PLATFORM_ADMIN, approve, register, saveSystem, uid } from './helpers/newBusinessGateDatabase'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { prepareFirstZ03Principal } from './helpers/firstZ03PrincipalFixture'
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
vi.mock('@/lib/ediel/actionAccess', async original => ({ ...await original<object>(), requireEdielProductionActivateActionAccess: async () => ({ userId: io.user }), requireEdielProductionPauseActionAccess: async () => ({ userId: io.user }) }))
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

let db: PGlite, e73 = ''
beforeAll(async () => {
  Object.assign(process.env, BUILD)
  db = await createProductionActivationDatabase(); io.db = db
  await saveSystem(db, 'PRODAT'); await saveSystem(db, 'UTILTS')
  for (const family of ['PRODAT', 'UTILTS']) {
    await register(db, GRIDEX, { family, change: { evidenceReference: family } }); await approve(db, GRIDEX, { family })
  }
  await import('@/app/admin/platform/go-live/approval-actions')
  await import('@/app/admin/platform/actor-testing/actions')
  const { buildUtiltsOutboundDraft } = await import('@/lib/ediel/utilts')
  e73 = (await buildUtiltsOutboundDraft({
    code: 'E73', environment: 'production', routeDefaultMessageVersion: 'E5SE5A', applicationReference: '23-DDQ-E66-T', senderEdielId: '54321', receiverEdielId: '91101',
    gridOwnerDataRequestId: uid(5), externalReference: 'E735', transactionReference: 'T735',
    payload: { requestedMessageCode: 'E66', legalSenderEdielId: '54321', legalReceiverEdielId: '91101', meterPointId: '735999260731000007', gridAreaId: 'TES', periodStart: '2026-11-01T00:00:00+01:00',
      periodEnd: '2026-11-02T00:00:00+01:00', siteType: 'consumption', productId: '8716867000030', measurementMethod: 'Z04', resolution: '15', readingFrequency: 'D' },
  })).rawPayload!
}, 300_000)
afterAll(async () => { for (const key of Object.keys(BUILD)) delete process.env[key]; await db?.close() })
beforeEach(async () => { io.user = APPROVER; io.before = null; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })

const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
async function submit(action: (data: FormData) => Promise<unknown>, values: Record<string, string>) {
  try { await action(form({ company_id: GRIDEX, ...values })) } catch (error) {
    if (!(error as { url?: string }).url) throw error
    const url = new URL((error as { url: string }).url, 'https://x.test'); return { status: url.searchParams.get('status'), message: url.searchParams.get('message') ?? '' }
  }
  throw Error('ingen omdirigering')
}
const CHOICE = { capability: 'supplier|PRODAT|Z03', route_profile_id: PRODAT_ROUTE }
const press = async (change: Record<string, string> = {}) => submit((await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction, { ...CHOICE, ...change })
const resume = async (change: Record<string, string> = {}) => submit((await import('@/app/admin/platform/go-live/approval-actions')).resumeCompanyProductionAction, { ...CHOICE, confirmation: 'RESUME PRODUCTION', ...change })
const pause = async (reason = 'Prov') => submit((await import('@/app/admin/platform/actor-testing/actions')).pauseProductionEdielAction, { reason })
/** Klockan står still i transaktionen. Det som redan är sparat görs äldre, så att den senaste raden är entydig. */
const age = () => quiet(`update ediel_go_live_events set created_at=created_at-interval '1 hour'; update ediel_production_readiness_checks set checked_at=checked_at-interval '1 hour',created_at=created_at-interval '1 hour'`)
const digest = async (company = GRIDEX) => (await (await import('@/lib/ediel/productionActivation')).readProductionActivationOptions(company, APPROVER)).heldDigest ?? ''
const held = (n: number, company = GRIDEX) => quiet(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,rule_profile_version_id,rule_pack_checksum,immutable_payload_hash) values ('${uid(n)}','${company}','production','outbound','edifact','PRODAT','Z03','syntetiskt','${uid(310)}','a','${'a'.repeat(64)}');
  insert into ediel_outbox(company_id,ediel_message_id,environment,lock_key,status,last_error) values ('${company}','${uid(n)}','production','k${n}','blocked','active_ediel_send_lock')`)
const outbox = async () => (await db.query<{ status: string }>('select status from ediel_outbox order by ediel_message_id')).rows.map(row => row.status)
const quiet = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
const state = async (company = GRIDEX) => (await db.query<{ state: string; version: number; locked: boolean; live: boolean }>(`select s.state,s.state_version::int as version,l.locked,c.live_ediel_enabled as live
  from ediel_production_state s join companies c on c.id=s.company_id left join ediel_send_locks l on l.company_id=c.id and l.environment='production' where s.company_id=$1`, [company])).rows[0]
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0].n
const nothingToSend = async () => { for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests', 'customers']) expect([table, await count(table)]).toEqual([table, 0]) }
const BLOCKED = { state: 'blocked', version: 7, locked: true, live: false }

describe('häva spärren', () => {
  it('ett spärrat bolag med fullt underlag går i drift, utan att något meddelande skapas', async () => {
    expect(await press()).toEqual({ status: 'live', message: 'Bolaget är godkänt för produktion: Elhandlare, Avtalsärenden; Elhandlare, Mätvärden. Inget skickades.' })
    expect(await state()).toMatchObject({ state: 'live', locked: false, live: true })
    await nothingToSend()
    const { resolveSwitchRuntimeEnvironment } = await import('@/lib/ediel/flows/switchEnvironment')
    expect(await resolveSwitchRuntimeEnvironment({ companyId: GRIDEX } as never)).toBe('production')
    const dryRun = (await db.query<{ metadata: { previewMetadata: Record<string, unknown>; edifactPreview: unknown } }>(`select metadata from ediel_go_live_events where event_type='production_dry_run'`)).rows
    expect(dryRun).toHaveLength(1)
    expect(dryRun[0].metadata.edifactPreview).toBeNull()
    // Energitjänsten har inget godkänt test och följer inte med.
    expect((dryRun[0].metadata.previewMetadata.approvedCapabilities as Array<{ actorRole: string }>).map(item => item.actorRole)).toEqual(['supplier', 'supplier'])
    expect(dryRun[0].metadata.previewMetadata.excludedCapabilities).toEqual([expect.objectContaining({ actorRole: 'esco', messageFamily: 'PRODAT' }), expect.objectContaining({ actorRole: 'esco', messageFamily: 'UTILTS' })])
    expect((await db.query(`select actor_user_id,before_state->>'state' as before,after_state->>'state' as after from canonical_audit_events where event_type='EDIEL_PRODUCTION_ACTIVATED'`)).rows)
      .toEqual([{ actor_user_id: APPROVER, before: 'blocked', after: 'live' }])
    expect((await db.query(`select enforcement_enabled from ediel_new_business_gate_settings`)).rows).toEqual([{ enforcement_enabled: false }])
  })

  it('ett nytt bolag går genom förberett till drift', async () => {
    await quiet(`delete from ediel_production_state; update companies set ediel_production_status='not_ready',live_approved_at=null where id='${GRIDEX}'`)
    expect((await press()).status).toBe('live')
    expect((await db.query<{ e: string }>(`select event_type as e from canonical_audit_events where aggregate_type='ediel_production' order by state_version,created_at`)).rows.map(row => row.e))
      .toEqual(['EDIEL_PRODUCTION_PREPARED', 'EDIEL_PRODUCTION_ACTIVATED', 'EDIEL_FIRST_LIVE_SEND_APPROVED'])
    await nothingToSend()
  })

  it('guidens rutt utan miljö på kommunikationsrutten går att välja', async () => {
    await quiet(`update communication_routes set environment_type=null where company_id='${GRIDEX}'`)
    expect((await press()).status).toBe('live')
  })

  it('meddelanden som spärren har stoppat kräver en egen bekräftelse av exakt de raderna', async () => {
    await held(901)
    expect((await press()).message).toMatch(/stoppat 1 meddelanden/)
    expect((await press({ confirm_held_messages: '1' })).message).toMatch(/inte är bekräftade/)
    expect(await state()).toEqual(BLOCKED); expect(await outbox()).toEqual(['blocked'])
    expect(await press({ confirm_held_messages: await digest() })).toEqual({ status: 'live', message: expect.stringMatching(/1 meddelanden som spärren hade stoppat har köats igen/) })
    expect(await outbox()).toEqual(['queued'])
  })

  it('ett annat meddelande som stoppas efter bekräftelsen hindrar aktiveringen, även när antalet är detsamma', async () => {
    await held(901)
    const confirmed = await digest()
    io.before = async (name) => { if (name === 'ediel_activate_company_production_v1') { io.before = null; await quiet(`delete from ediel_outbox where ediel_message_id='${uid(901)}'`); await held(902) } }
    expect(await press({ confirm_held_messages: confirmed })).toEqual({ status: 'blocked', message: expect.stringMatching(/inte är bekräftade.*Bolaget är inte i drift\. Inget skickades\./) })
    expect(await state()).toEqual(BLOCKED); expect(await outbox()).toEqual(['blocked'])
  })

  it('ett andra klick ändrar inget', async () => {
    await press()
    const after = await state()
    expect(await press()).toEqual({ status: 'blocked', message: 'Bolaget är redan i drift. Inget ändrades. Inget skickades.' })
    expect(await state()).toEqual(after)
  })

  it('två klick samtidigt aktiverar en gång', async () => {
    const results = await Promise.all([press(), press()])
    expect(results.map(result => result.status).sort()).toEqual(['blocked', 'live'])
    expect((await db.query(`select 1 from canonical_audit_events where event_type='EDIEL_PRODUCTION_ACTIVATED'`)).rows).toHaveLength(1)
  })
})

describe('nekas', () => {
  const refused: Array<[string, () => Promise<unknown>, Record<string, string>, RegExp]> = [
    ['aktörstestet är inte godkänt av en superadmin', () => quiet(`update ediel_agt_readiness set evidence_approved_at=null,evidence_approved_by=null where message_family='PRODAT'`), {}, /inte godkänt av en superadmin/],
    ['aktörstestet saknas', () => quiet(`delete from ediel_agt_readiness`), {}, /Godkänd är inte registrerad/],
    ['portalen visar Under test', () => quiet(`update ediel_agt_readiness set portal_status='under_test',evidence_approved_at=null,evidence_approved_by=null where message_family='PRODAT'`), {}, /Under test/],
    ['rollen har inget godkänt test', async () => undefined, { capability: 'esco|PRODAT|Z13' }, /Energitjänsteföretag, Avtalsärenden.*Saknas/],
    ['bolaget har inte rollen', async () => undefined, { capability: 'grid_owner|PRODAT|Z03' }, /inte den valda rollen/],
    ['bolaget får inte sända koden', async () => undefined, { capability: 'supplier|PRODAT|Z09' }, /får inte sända Z09/],
    ['en testrutt', async () => undefined, { route_profile_id: TEST_ROUTE }, /den valda sändningsvägen är inte aktiv i drift/],
    ['ett annat bolags rutt', async () => undefined, { route_profile_id: OTHER_ROUTE }, /den valda sändningsvägen är inte aktiv i drift/],
    ['rutten hör till en annan meddelandetyp', async () => undefined, { route_profile_id: UTILTS_ROUTE }, /den valda sändningsvägen är inte aktiv i drift/],
    ['driftsättningen är inte verifierad', () => quiet(`update platform_release_receipts set capability_fingerprint='${'9'.repeat(64)}'`), {}, /verifierad driftsättning/],
    ['ett obligatoriskt bevis saknas', () => quiet(`delete from gridex_ediel_readiness.platform_evidence where evidence_type='RESTORE_REPLAY'`), {}, /RESTORE_REPLAY/],
    ['inget val', async () => undefined, { capability: '' }, /Välj roll/],
  ]
  it.each(refused)('%s', async (_, arrange, change, reason) => {
    await arrange()
    const result = await press(change)
    expect(result).toEqual({ status: 'blocked', message: expect.stringMatching(reason) })
    expect(await state()).toEqual(BLOCKED)
    await nothingToSend()
  })

  it.each([['någon utan behörighet', OUTSIDER], ['en plattformsadministratör som inte är superadmin', PLATFORM_ADMIN]])('%s', async (_, user) => {
    io.user = user
    expect(await press()).toEqual({ status: 'blocked', message: 'Bara en superadmin får sätta bolaget i drift. Inget ändrades. Inget skickades.' })
    expect(await state()).toEqual(BLOCKED)
  })

  it('ett annat bolags aktörstest räknas inte', async () => {
    await quiet(`insert into ediel_production_state(company_id,state) values ('${CLIENT_A}','blocked')`)
    expect((await press({ company_id: CLIENT_A, route_profile_id: OTHER_ROUTE })).message).toMatch(/Godkänd är inte registrerad/)
    expect((await state(CLIENT_A)).state).toBe('blocked')
    expect(await state()).toEqual(BLOCKED)
  })

  // Ändringen görs precis före övergången, när kontrollen och provkörningen redan är sparade.
  it.each([
    ['uppgifterna har ändrats efter kontrollen', `update ediel_actor_settings set ediel_id='54322',actor_ediel_id='54322' where id='${ACTOR_SETTING}'`],
    ['provkörningen har gått ut', `set local session_replication_role=replica; update ediel_go_live_events set expires_at=now()-interval '1 minute'; set local session_replication_role=origin`],
    ['bolaget pausas under tiden', `update ediel_production_state set state='paused',state_version=state_version+1`],
  ])('%s', async (_, sql) => {
    io.before = async (name) => { if (name === 'ediel_activate_company_production_v1') { io.before = null; await db.exec(sql) } }
    const result = await press()
    expect(result.status).toBe('blocked'); expect(result.message).toMatch(/Ladda om sidan/)
    expect(result.message).toMatch(/Bolaget är inte i drift\. Inget skickades\.$/)
    expect((await state()).live).toBe(false)
    expect((await db.query(`select 1 from canonical_audit_events where event_type='EDIEL_PRODUCTION_ACTIVATED'`)).rows).toHaveLength(0)
  })

  it('ett pausat bolag förblir pausat', async () => {
    await quiet(`update ediel_production_state set state='paused',pause_reason='Prov'; update companies set ediel_production_status='paused' where id='${GRIDEX}'`)
    expect((await press()).message).toMatch(/Bolaget är pausat\. Använd Återuppta/)
    expect((await state()).state).toBe('paused')
  })
})

describe('sidan', () => {
  it('visar UTILTS-rutten som saknas och hur den skapas', async () => {
    await quiet(`update ediel_route_profiles set is_enabled=false where id='${UTILTS_ROUTE}'`)
    const { readProductionActivationOptions, readProductionBlock } = await import('@/lib/ediel/productionActivation')
    const { ProductionApprovalPanel } = await import('@/components/admin/go-live/ProductionApprovalPanel')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const options = await readProductionActivationOptions(GRIDEX, APPROVER)
    const html = renderToStaticMarkup(ProductionApprovalPanel({ companyId: GRIDEX, readiness: { blockingIssues: [] } as never, options, block: await readProductionBlock(GRIDEX) }))
    expect(html).toContain('Elhandlare, Avtalsärenden: omfattas')
    expect(html).toContain('Elhandlare, Mätvärden: omfattas inte')
    expect(html).toContain(`/admin/platform/go-live/${GRIDEX}/route-wizard`)
    expect(html).toContain('Inget skickas.')
    expect(html).toContain('Bolaget är spärrat')
    expect(html).not.toContain('message_id')
    expect(html).toMatch(/<button class="[^"]*">Häv spärren och aktivera/)
  })
})

describe('sändspärren efter godkännandet', () => {
  /** Köar och prövar meddelandet som orkestreraren och transporten gör. Sändningen är låtsad. */
  async function send(id: string, company = GRIDEX) {
    const { supabaseService } = await import('@/lib/supabase/service')
    const { createOutboxItem } = await import('@/lib/ediel/outbox/createOutboxItem')
    const { assertCompanyCanSendProductionEdiel } = await import('@/lib/ediel/productionReadiness.part-3')
    const { data } = await supabaseService.from('ediel_messages').select('*').eq('id', id).single()
    const queued = await createOutboxItem({ actorUserId: APPROVER, message: data as EdielMessageRow, status: 'queued' })
    expect(queued).toMatchObject({ status: 'queued' })
    await assertCompanyCanSendProductionEdiel({ companyId: company, message: data as EdielMessageRow })
    const gate = await supabaseService.rpc('ediel_require_scoped_capability_for_message_v1', { p_company_id: company, p_message_id: id })
    if (gate.error) throw gate.error
    return 'låtsat sänd'
  }
  /** Databasens spärr ensam, som transporten frågar omedelbart före sändning. */
  const gate = async (id: string, company = GRIDEX) => {
    await db.exec('savepoint gate')
    try { await db.query('select ediel_require_scoped_capability_for_message_v1($1,$2)', [company, id]); return 'öppen' } catch (error) { await db.exec('rollback to savepoint gate'); return (error as Error).message }
  }
  const HELD = 'ediel_scoped_capability_evidence_required'
  const prodat = (change = {}) => outboundMessage(db, 900, { family: 'PRODAT', code: 'Z03', ...change })
  const utilts = () => outboundMessage(db, 902, { family: 'UTILTS', code: 'E73', raw: e73 })
  const live = async () => { expect((await press()).status).toBe('live') }

  // Endast i PGlite. Använd aktiveringens egna ögonblicksbild och beslut.
  // Ägaren väljer en enda kund och ett osignerat avtal före signeringen.
  async function permitFirstZ03(id: string) {
    const [request, site, point, intent] = [uid(9800), uid(9801), uid(9802), uid(9803)]
    await quiet(`
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;
      update auth.users set email_confirmed_at=now() where id='${APPROVER}';`)
    // Fångsten saknar private. Läs in samma riktiga prisfunktion som i signeringsproven.
    const pricing = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
    await db.exec(pricing.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
    const { customer_id: customer, contract_id: draft } = await prepareFirstZ03Principal(db, GRIDEX)
    await db.exec(`set local request.jwt.claims='{"role":"authenticated","sub":"${APPROVER}"}'`)
    expect((await db.query(`select gridex_confirm_first_z03_v1(company_id,id,$1,$2,true) as ok
      from gridex_first_z03.owner_bindings where company_id=$3 and owner_user_id=$4`, [customer, draft, GRIDEX, APPROVER])).rows).toEqual([{ ok: true }])
    // Som i first-z03-owner-consent.test.ts är signeringsunderlaget syntetiskt
    // och själva ägarspärren aktiv även medan provraderna läggs upp.
    await db.exec('alter table customer_contracts enable always trigger first_z03_before_contract')
    await quiet(`
      update customer_contracts set status='signed',signed_at=clock_timestamp() where id='${draft}' and company_id='${GRIDEX}';
      insert into supplier_switch_requests(id,company_id,customer_contract_id,customer_id,incoming_supplier_name,site_id,metering_point_id)
        values ('${request}','${GRIDEX}','${draft}','${customer}','Provbolag','${site}','${point}');
      insert into ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,
        sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,
        interchange_reference,message_reference,idempotency_key,created_by,validation_status,created_at)
        select '${intent}',company_id,environment,message_family,message_code,'supplier_switch',
          sender_ediel_id,receiver_ediel_id,application_reference,'${customer}','${site}','${request}','I900','1','${intent}','${APPROVER}','validated',clock_timestamp()
          from ediel_messages where id='${id}' and company_id='${GRIDEX}';`)
    await db.exec(`set local request.jwt.claims='{"role":"service_role"}'`)
    expect((await db.query('select gridex_register_z03_origin_v1($1,$2,$3,$4,$5,false) as ok',
      [GRIDEX, draft, request, intent, APPROVER])).rows).toEqual([{ ok: true }])
    await db.exec('reset request.jwt.claims')
    await quiet(`update ediel_messages set intent_id='${intent}',customer_id='${customer}',site_id='${site}',metering_point_id='${point}',
      switch_request_id='${request}' where id='${id}' and company_id='${GRIDEX}'`)
    expect((await db.query('select gridex_first_z03_allowed_v1($1,null,$2) as ok', [GRIDEX, id])).rows).toEqual([{ ok: true }])
    expect(await outbox()).toEqual([])
  }

  it('ett godkänt bolag utan första ja får inte köa Z03', async () => {
    await live()
    const id = await prodat()
    expect(await gate(id)).toBe('öppen')
    await expect(send(id)).rejects.toMatchObject({ message: 'first_z03_owner_consent_required' })
    expect(await outbox()).toEqual([])
    for (const table of ['decisions', 'first_messages', 'receipts']) expect(await count('gridex_first_z03.' + table)).toBe(0)
  })

  it('ett nyss godkänt bolag får köa och sända PRODAT och UTILTS för den godkända rollen', async () => {
    const id = await prodat(), id2 = await utilts()
    expect(await gate(id)).toBe(HELD)
    await expect(send(id)).rejects.toThrow()
    await db.exec('delete from ediel_outbox'); await live()
    await permitFirstZ03(id)
    expect(await send(id)).toBe('låtsat sänd')
    expect((await db.query('select message_id from gridex_first_z03.first_messages')).rows).toEqual([{ message_id: id }])
    expect(await count('gridex_first_z03.receipts')).toBe(0)
    expect(await send(id2)).toBe('låtsat sänd')
    expect(await count('gridex_ediel_readiness.evidence')).toBe(0)
  })

  it('utan godkännandet är spärren stängd för båda', async () => {
    expect(await gate(await prodat())).toBe(HELD); expect(await gate(await utilts())).toBe(HELD)
  })

  it.each([
    ['typen saknar godkänt test', () => quiet(`delete from ediel_agt_readiness where message_family='PRODAT'`), true],
    ['superadmins godkännande saknas', () => quiet(`update ediel_agt_readiness set evidence_approved_at=null,evidence_approved_by=null where message_family='PRODAT'`), true],
    ['testet är underkänt', () => quiet(`update ediel_agt_readiness set portal_status='not_approved',evidence_approved_at=null,evidence_approved_by=null where message_family='PRODAT'`), true],
    ['testet gäller en annan roll', () => quiet(`update ediel_agt_readiness set actor_role='esco' where message_family='PRODAT'`), true],
    ['beviset ersätts av ett som inte är godkänt', () => register(db, GRIDEX, { family: 'PRODAT', change: { evidenceReference: 'nytt', portalStatus: 'under_test' } }), true],
    ['ett nytt system registreras', () => saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0'), true],
    ['beviset gäller ett annat Ediel-id', () => quiet(`update ediel_agt_readiness set portal_legal_ediel_id='54322' where message_family='PRODAT'`), true],
    ['beviset gäller ett annat ombud', () => quiet(`update ediel_agt_readiness set portal_transport_agent_ediel_id='11001' where message_family='PRODAT'`), true],
    ['beviset gäller en annan adress', () => quiet(`update ediel_agt_readiness set portal_ediel_address='annan@plattform.test' where message_family='PRODAT'`), true],
    ['bolagets egna uppgifter ändras', () => db.exec(`update ediel_actor_settings set sender_subaddress='NY' where id='${ACTOR_SETTING}'`), false],
    ['bolaget pausas', () => db.exec(`update ediel_production_state set state='paused'`), false],
    ['sändlåset sätts', () => db.exec(`update ediel_send_locks set locked=true`), false],
    ['sändlåset saknas', () => quiet(`delete from ediel_send_locks`), false],
    ['den första sändningen är inte godkänd', () => db.exec(`update ediel_production_state set first_live_send_approved_at=null`), false],
    ['bolaget stängs av', () => quiet(`update companies set status='suspended' where id='${GRIDEX}'`), false],
    ['driftsättningen är en annan', () => quiet(`update platform_release_receipts set capability_fingerprint='${'9'.repeat(64)}',ci_run_id=''`), false],
    ['regelpaketet är inte längre aktivt', () => quiet(`update ediel_rule_packs set status='retired'`), false],
    ['bolaget får inte längre sända koden', () => quiet(`update tenant_message_capabilities set is_enabled=false`), false],
    ['rutten stängs av', () => quiet(`update ediel_route_profiles set is_enabled=false`), false],
  ] as Array<[string, () => Promise<unknown>, boolean]>)('stängd när %s', async (_, change, utiltsStaysOpen) => {
    await live()
    const id = await prodat(), id2 = await utilts()
    expect(await gate(id)).toBe('öppen'); expect(await gate(id2)).toBe('öppen')
    await change()
    expect(await gate(id)).toBe(HELD)
    // Beviset för UTILTS är ett eget och påverkas inte av det för PRODAT.
    expect(await gate(id2)).toBe(utiltsStaysOpen ? 'öppen' : HELD)
  })

  it('stängd för en annan avsändare, ett annat bolag och en kod med egen överenskommelse', async () => {
    await live()
    await quiet(`insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from) values ('${CLIENT_A}','production','PRODAT','Z03','outbound',true,'2026-01-01')`)
    expect(await gate(await prodat({ sender: '54322' }))).toBe(HELD)
    // Meddelandet pekar på Gridex rutt.
    expect(await gate(await outboundMessage(db, 903, { family: 'PRODAT', code: 'Z03', company: CLIENT_A }), CLIENT_A)).toBe('ediel_message_uses_other_company')
    expect(await gate(await outboundMessage(db, 904, { family: 'PRODAT', code: 'Z03' }), CLIENT_A)).toBe(HELD)
    expect(await gate(await outboundMessage(db, 905, { family: 'PRODAT', code: 'Z03', reason: 'Z25' }))).toBe(HELD)
    // Samma filer, med koden Z22, är öppna. Det är alltså koden som stoppar.
    expect(await gate(await outboundMessage(db, 906, { family: 'PRODAT', code: 'Z03' }))).toBe('öppen')
  })

  it('ett bevis per kod duger fortfarande, utan aktörstest', async () => {
    await live()
    const id = await prodat()
    await quiet('delete from ediel_agt_readiness')
    expect(await gate(id)).toBe(HELD)
    await db.query(`insert into gridex_ediel_readiness.evidence(company_id,scope,dependency_hash,dependencies,certification_records,expires_at)
      select $1,r->'scope',r->>'dependencyHash',r->'dependencies','[]','2099-01-01' from (select ediel_scoped_capability_readiness_v1($1,$2,(select actor_id from tenant_actor_identifiers where company_id=$1),'electricity_supplier','PRODAT','Z03','L',null,$3,$4) as r) x`,
      [GRIDEX, id, FINGERPRINT, '1'.repeat(64)])
    expect(await gate(id)).toBe('öppen')
    expect(await gate(await utilts())).toBe(HELD)
  })

  it('testmiljöns bevis öppnar inte produktionen', async () => {
    await live()
    await quiet(`delete from ediel_agt_readiness; update ediel_certification_evidence set environment='test'`)
    await quiet(`insert into actor_test_results(company_id,package_key,test_key,status) values ('${GRIDEX}','PRODAT_SUPPLIER','prov','passed')`)
    expect(await gate(await prodat())).toBe(HELD); expect(await gate(await utilts())).toBe(HELD)
  })

  it('listan över koder med egen överenskommelse följer regelverket i koden', async () => {
    const { canonicalBusinessSemanticsProjection } = await import('@/lib/ediel/rulebook/canonicalEdielFacade')
    const rows = (await db.query<{ family: 'PRODAT'; code: string; subtype: string | null; own: boolean }>(`select p->>'family' as family,p->>'code' as code,p->>'subtype' as subtype,
      gridex_ediel_readiness.requires_own_agreement_v1(p->>'family',p->>'code',p->>'subtype') as own from (select catalog from gridex_ediel_readiness.source_editions order by recorded_at desc,source_version limit 1) e,
      jsonb_array_elements(e.catalog) p where p->>'direction' in ('outbound','both') and p->>'family' in ('PRODAT','UTILTS') and p->>'code'<>'ERR'`)).rows
    expect(rows.length).toBeGreaterThan(15)
    for (const row of rows) {
      const policy = canonicalBusinessSemanticsProjection(row)?.bilateralPolicy
      expect([row.code, row.subtype, row.own]).toEqual([row.code, row.subtype, policy !== 'none' && row.code !== 'E73'])
    }
  })
})

describe('paus och återuppta', () => {
  it('ett pausat bolag går i drift igen med samma prövning, och får sända', async () => {
    await press(); expect((await pause()).status).toBe('blocked')
    expect(await state()).toMatchObject({ state: 'paused', locked: true, live: false })
    await age()
    expect(await resume()).toEqual({ status: 'live', message: 'Bolaget är i drift igen: Elhandlare, Avtalsärenden; Elhandlare, Mätvärden. Inget skickades.' })
    expect(await state()).toMatchObject({ state: 'live', locked: false, live: true })
  })

  it('samma orsak går att använda för varje paus, och kontrollen behöver inte fungera', async () => {
    for (let n = 0; n < 2; n += 1) {
      await press(); await age()
      io.before = async (name) => { if (name === 'canonical_capture_ediel_configuration_snapshot') throw Error('kontrollen är nere') }
      expect((await pause('Samma orsak')).message).toMatch(/pausades/)
      io.before = null
      expect(await state()).toMatchObject({ state: 'paused', locked: true })
      if (n === 0) expect((await resume()).status).toBe('live')
      await age()
    }
  })

  it('en administratör som inte är superadmin får pausa men inte återuppta', async () => {
    await press(); io.user = PLATFORM_ADMIN
    expect((await pause()).message).toMatch(/pausades/)
    await age()
    expect((await resume()).message).toBe('Bara en superadmin får sätta bolaget i drift. Inget ändrades. Inget skickades.')
    expect((await state()).state).toBe('paused')
  })

  it('stoppade meddelanden visas och måste bekräftas även vid Återuppta', async () => {
    await press(); await pause(); await age(); await held(901)
    expect((await resume()).message).toMatch(/stoppat 1 meddelanden/)
    expect((await state()).state).toBe('paused'); expect(await outbox()).toEqual(['blocked'])
    const { readProductionActivationOptions, readProductionBlock } = await import('@/lib/ediel/productionActivation')
    const { ProductionApprovalPanel } = await import('@/components/admin/go-live/ProductionApprovalPanel')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup(ProductionApprovalPanel({ companyId: GRIDEX, readiness: { blockingIssues: [] } as never, options: await readProductionActivationOptions(GRIDEX, APPROVER), block: await readProductionBlock(GRIDEX) }))
    expect(html).toContain('Jag har kontrollerat de 1 stoppade meddelandena'); expect(html).toContain('RESUME PRODUCTION'); expect(html).toMatch(/<button class="[^"]*">Återuppta/)
    expect((await resume({ confirm_held_messages: await digest() })).message).toMatch(/1 meddelanden som spärren hade stoppat har köats igen/)
    expect(await outbox()).toEqual(['queued'])
  })

  it.each([
    ['utan bekräftelsetexten', async () => undefined, { confirmation: '' }, /Skriv RESUME PRODUCTION/],
    ['ett hinder', () => quiet(`delete from gridex_ediel_readiness.platform_evidence where evidence_type='TGT'`), {}, /TGT/],
    ['rollen har inte längre ett godkänt test', () => quiet(`update ediel_agt_readiness set evidence_approved_at=null,evidence_approved_by=null where message_family='PRODAT'`), {}, /inte godkänt av en superadmin/],
    ['bolaget är inte pausat', () => quiet(`update ediel_production_state set state='blocked'`), {}, /inte pausat/],
  ] as Array<[string, () => Promise<unknown>, Record<string, string>, RegExp]>)('förblir stoppat: %s', async (_, arrange, change, reason) => {
    await press(); await pause(); await age(); await arrange()
    const before = await state()
    expect(await resume(change)).toEqual({ status: 'blocked', message: expect.stringMatching(reason) })
    expect(await state()).toEqual(before)
  })

  it('en egen ändring under pausen visas innan bolaget återupptas', async () => {
    await press(); await pause(); await age()
    await db.exec(`insert into ediel_certificates(company_id,certificate_fingerprint,secret_reference,environment,source,has_private_material) values ('${GRIDEX}','AB','x','production','manual',true)`)
    const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
    expect((await readProductionActivationOptions(GRIDEX, APPROVER)).ownChanges).toEqual(['certificates'])
    expect((await resume()).status).toBe('live')
    expect((await readProductionActivationOptions(GRIDEX, APPROVER)).ownChanges).toEqual([])
  })
})

describe('allt eller inget', () => {
  it('misslyckas godkännandet av den första sändningen är bolaget inte i drift', async () => {
    await db.exec(`create function pg_temp.stopp() returns trigger language plpgsql as $$ begin raise exception 'prov av fel'; end $$;
      create trigger prov before update of first_live_send_approved_at on ediel_production_state for each row when (new.first_live_send_approved_at is not null) execute function pg_temp.stopp()`)
    expect(await press()).toEqual({ status: 'blocked', message: 'prov av fel. Bolaget är inte i drift. Inget skickades.' })
    expect(await state()).toEqual(BLOCKED)
  })

  it('går svaret förlorat efter aktiveringen säger sidan att bolaget är i drift', async () => {
    const service = (await import('@/lib/supabase/service')).supabaseService as unknown as { rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }> }
    const real = service.rpc
    service.rpc = async (name, args) => { const result = await real(name, args); return name === 'ediel_activate_company_production_v1' ? { data: null, error: { message: 'anslutningen bröts' } } : result }
    try { expect(await press()).toEqual({ status: 'blocked', message: 'anslutningen bröts. Bolaget är i drift nu. Kontrollera läget på sidan innan du gör något mer.' }) } finally { service.rpc = real }
    expect((await state()).state).toBe('live')
  })
})

describe('databasen, utan sidan', () => {
  const attempt = async (sql: string, params: unknown[] = []) => {
    await db.exec('savepoint direkt')
    try { await db.query(sql, params); return 'gick' } catch (error) { await db.exec('rollback to savepoint direkt'); return (error as Error).message }
  }
  const TRANSITION = `select canonical_transition_ediel_production($1,$2,null,s.configuration_snapshot_id,s.readiness_check_id,s.dry_run_id,'prov',$3,gen_random_uuid()::text) from ediel_production_state s where company_id=$1`
  const blockedAfterLive = async () => {
    await press()
    await db.query(TRANSITION, [GRIDEX, 'blocked', APPROVER])
  }

  it('bara en superadmin går i drift och godkänner första sändningen, men paus kräver bara behörigheten', async () => {
    await blockedAfterLive()
    expect(await attempt(TRANSITION, [GRIDEX, 'live', PLATFORM_ADMIN])).toBe('actor_not_authorized_for_ediel_production_transition')
    expect(await attempt(TRANSITION, [GRIDEX, 'live', APPROVER])).toBe('gick')
    await quiet('update ediel_production_state set first_live_send_approved_at=null')
    const first = `select canonical_approve_first_live_send($1,s.readiness_check_id,$2,gen_random_uuid()::text) from ediel_production_state s where company_id=$1`
    expect(await attempt(first, [GRIDEX, PLATFORM_ADMIN])).toBe('actor_not_authorized_for_first_live_send')
    expect(await attempt(first, [GRIDEX, APPROVER])).toBe('gick')
    expect(await attempt(TRANSITION, [GRIDEX, 'paused', PLATFORM_ADMIN])).toBe('gick')
  })

  it('varje väg som släpper låset kräver att exakt de stoppade raderna är bekräftade', async () => {
    await blockedAfterLive(); await held(901); await held(902)
    const confirmed = await digest()
    expect(await attempt(TRANSITION, [GRIDEX, 'live', APPROVER])).toBe('ediel_production_held_messages_unconfirmed')
    expect(await state()).toMatchObject({ state: 'blocked', locked: true }); expect(await outbox()).toEqual(['blocked', 'blocked'])
    await quiet(`update ediel_production_state set state='live'`)
    expect(await attempt(`update ediel_send_locks set locked=false,status='released'`)).toBe('ediel_production_held_messages_unconfirmed')
    await db.query(`select set_config('gridex.ediel_held_messages_confirmed',$1,true)`, [`${CLIENT_A}:${confirmed}`])
    expect(await attempt(`update ediel_send_locks set locked=false,status='released'`)).toBe('ediel_production_held_messages_unconfirmed')
    await db.query(`select set_config('gridex.ediel_held_messages_confirmed',$1,true)`, [`${GRIDEX}:${confirmed}`])
    expect(await attempt(`update ediel_send_locks set locked=false,status='released'`)).toBe('gick')
    expect(await outbox()).toEqual(['queued', 'queued'])
  })

  it('läget kan inte skrivas till drift direkt, och den gamla återställningen är stängd', async () => {
    expect(await attempt(`update ediel_production_state set state='live'`)).toBe('ediel_production_live_requires_approval')
    expect(await attempt(`insert into ediel_production_state(company_id,state) values ('${CLIENT_A}','live')`)).toBe('ediel_production_live_requires_approval')
    expect((await db.query(`select has_function_privilege('service_role','canonical_restore_pre_engine_live_ediel_approval(uuid,uuid,text)','execute') as may`)).rows).toEqual([{ may: false }])
  })

  it('ett bolag med bara energitjänstetestet behöver den rollens profil, inte elhandlarens', async () => {
    const blockers = async () => (await db.query<{ b: string[] }>(`select canonical_company_readiness($1)->'blockers' as b`, [GRIDEX])).rows[0].b.filter(code => code.startsWith('production_profile'))
    expect(await blockers()).toEqual([])
    await quiet(`update ediel_agt_readiness set actor_role='esco'`)
    expect(await blockers()).toEqual(['production_profile_identity_ambiguous'])
    await quiet(`update ediel_actor_settings set role='esco',actor_role='esco' where id='${ACTOR_SETTING}'; update canonical_ediel_profile_identities set actor_role='esco'`)
    expect(await blockers()).toEqual([])
    // Utan godkända test, eller med ett elhandlartest, krävs elhandlarprofilen som förut.
    await quiet(`update ediel_agt_readiness set actor_role='supplier' where message_family='PRODAT'`); expect(await blockers()).toEqual(['production_profile_identity_ambiguous'])
    await quiet('delete from ediel_agt_readiness'); expect(await blockers()).toEqual(['production_profile_identity_ambiguous'])
  })
})
