// r4456: NY.68, NY.41
// En superadmin häver spärren för ett bolag, eller aktiverar ett nytt, utan sparat meddelande (1.16e). De riktiga
// åtgärderna, kontrollerna och databasfunktionerna körs i PGlite mot hela schemat. Bara inloggning, omdirigering
// och jämförelsen av regelutgåvan är ersatta. Inget skapas som går att köa eller sända.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTOR_SETTING, BUILD, OTHER_ROUTE, PRODAT_ROUTE, TEST_ROUTE, UTILTS_ROUTE, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { APPROVER, CLIENT_A, GRIDEX, OUTSIDER, PLATFORM_ADMIN, approve, register, saveSystem, uid } from './helpers/newBusinessGateDatabase'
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
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }) }))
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

let db: PGlite
beforeAll(async () => {
  Object.assign(process.env, BUILD)
  db = await createProductionActivationDatabase(); io.db = db
  await saveSystem(db, 'PRODAT'); await saveSystem(db, 'UTILTS')
  for (const family of ['PRODAT', 'UTILTS']) {
    await register(db, GRIDEX, { family, change: { evidenceReference: family } }); await approve(db, GRIDEX, { family })
  }
  await import('@/app/admin/platform/go-live/approval-actions')
}, 300_000)
afterAll(async () => { for (const key of Object.keys(BUILD)) delete process.env[key]; await db?.close() })
beforeEach(async () => { io.user = PLATFORM_ADMIN; io.before = null; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })

const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
async function press(change: Record<string, string> = {}) {
  const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  try { await approveCompanyProductionAction(form({ company_id: GRIDEX, capability: 'supplier|PRODAT|Z03', route_profile_id: PRODAT_ROUTE, ...change })) } catch (error) {
    const url = new URL((error as { url: string }).url, 'https://x.test'); return { status: url.searchParams.get('status'), message: url.searchParams.get('message') ?? '' }
  }
  throw Error('ingen omdirigering')
}
const quiet = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
const state = async (company = GRIDEX) => (await db.query<{ state: string; version: number; locked: boolean; live: boolean }>(`select s.state,s.state_version::int as version,l.locked,c.live_ediel_enabled as live
  from ediel_production_state s join companies c on c.id=s.company_id left join ediel_send_locks l on l.company_id=c.id and l.environment='production' where s.company_id=$1`, [company])).rows[0]
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0].n
const nothingToSend = async () => { for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests', 'customers']) expect([table, await count(table)]).toEqual([table, 0]) }
const BLOCKED = { state: 'blocked', version: 7, locked: true, live: false }

describe('häva spärren', () => {
  it('ett spärrat bolag med fullt underlag går i drift, utan att något meddelande skapas', async () => {
    expect(await press()).toEqual({ status: 'live', message: 'Bolaget är godkänt för produktion: Elhandlare, PRODAT; Elhandlare, UTILTS. Inget skickades.' })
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
      .toEqual([{ actor_user_id: PLATFORM_ADMIN, before: 'blocked', after: 'live' }])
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

  it('meddelanden som spärren har stoppat kräver en egen bekräftelse', async () => {
    await quiet(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,rule_profile_version_id,rule_pack_checksum,immutable_payload_hash) values ('${uid(901)}','${GRIDEX}','production','outbound','edifact','PRODAT','Z03','syntetiskt','${uid(310)}','a','${'a'.repeat(64)}');
      insert into ediel_outbox(company_id,ediel_message_id,environment,lock_key,status,last_error) values ('${GRIDEX}','${uid(901)}','production','k','blocked','active_ediel_send_lock')`)
    const status = async () => (await db.query('select status from ediel_outbox')).rows
    expect((await press()).message).toMatch(/stoppat 1 meddelanden/)
    expect((await press({ confirm_held_messages: '2' })).message).toMatch(/stoppat 1 meddelanden/)
    expect(await state()).toEqual(BLOCKED); expect(await status()).toEqual([{ status: 'blocked' }])
    expect(await press({ confirm_held_messages: '1' })).toEqual({ status: 'live', message: expect.stringMatching(/1 meddelanden som spärren hade stoppat har köats igen/) })
    expect(await status()).toEqual([{ status: 'queued' }])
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
    ['rollen har inget godkänt test', async () => undefined, { capability: 'esco|PRODAT|Z13' }, /Energitjänsteföretag, PRODAT.*Saknas/],
    ['bolaget har inte rollen', async () => undefined, { capability: 'grid_owner|PRODAT|Z03' }, /inte den valda rollen/],
    ['bolaget får inte sända koden', async () => undefined, { capability: 'supplier|PRODAT|Z09' }, /får inte sända Z09/],
    ['en testrutt', async () => undefined, { route_profile_id: TEST_ROUTE }, /inte en aktiv produktionsrutt/],
    ['ett annat bolags rutt', async () => undefined, { route_profile_id: OTHER_ROUTE }, /inte en aktiv produktionsrutt/],
    ['rutten hör till en annan meddelandetyp', async () => undefined, { route_profile_id: UTILTS_ROUTE }, /inte en aktiv produktionsrutt/],
    ['driftsättningen är inte verifierad', () => quiet(`update platform_release_receipts set capability_fingerprint='${'9'.repeat(64)}'`), {}, /verifierad driftsättning/],
    ['ett obligatoriskt bevis saknas', () => quiet(`delete from ediel_certification_evidence where evidence_type='RESTORE_REPLAY'`), {}, /RESTORE_REPLAY/],
    ['inget val', async () => undefined, { capability: '' }, /Välj roll/],
  ]
  it.each(refused)('%s', async (_, arrange, change, reason) => {
    await arrange()
    const result = await press(change)
    expect(result).toEqual({ status: 'blocked', message: expect.stringMatching(reason) })
    expect(await state()).toEqual(BLOCKED)
    await nothingToSend()
  })

  it('någon som inte är plattformsadministratör', async () => {
    io.user = OUTSIDER
    expect(await press()).toEqual({ status: 'blocked', message: expect.stringMatching(/Bara en plattformsadministratör/) })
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
    io.before = async (name) => { if (name === 'canonical_transition_ediel_production') { io.before = null; await db.exec(sql) } }
    const result = await press()
    expect(result.status).toBe('blocked'); expect(result.message).toMatch(/Ladda om sidan/)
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
    expect(html).toContain('Elhandlare, PRODAT: omfattas')
    expect(html).toContain('Elhandlare, UTILTS: omfattas inte')
    expect(html).toContain(`/admin/platform/go-live/${GRIDEX}/route-wizard`)
    expect(html).toContain('Inget skickas.')
    expect(html).toContain('Bolaget är spärrat')
    expect(html).not.toContain('message_id')
    expect(html).toMatch(/<button class="[^"]*">Häv spärren och aktivera/)
  })
})

it('kontrollen av varje meddelande är kvar: ett godkänt bolag får inte sända utan meddelandets eget bevis', async () => {
  await press()
  await quiet(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload) values ('${uid(900)}','${GRIDEX}','production','outbound','edifact','PRODAT','Z03','syntetiskt')`)
  await expect(db.query('select ediel_require_scoped_capability_for_message_v1($1,$2)', [GRIDEX, uid(900)])).rejects.toThrow('ediel_scoped_capability_evidence_required')
  await db.exec('rollback; begin')
})
