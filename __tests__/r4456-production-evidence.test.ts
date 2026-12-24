// r4456: NY.68, NY.41
// Var bevisen för produktion kommer ifrån (1.16e, ägarens beslut). Varje bevis prövas när det gäller, saknas, har gått ut
// och när det hör till ett annat bolag. De riktiga åtgärderna och databasfunktionerna körs i PGlite mot hela schemat.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, outboundMessage, platformEvidence, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, PLATFORM_ADMIN, register, uid } from './helpers/newBusinessGateDatabase'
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

const [A, B] = AGENT_CLIENTS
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
const press = async (c = A) => submit((await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction, { company_id: c.company, capability: 'supplier|PRODAT|Z03', route_profile_id: c.route })
const state = async (c = A) => (await db.query<{ state: string }>('select state from ediel_production_state where company_id=$1', [c.company])).rows[0].state
type Item = { type: string; status: string; source: string; faults: string[] }
const evidence = async (c = A) => {
  const e = (await db.query<{ e: { ready: boolean; missing: string[]; items: Item[] } }>('select canonical_ediel_production_evidence_readiness($1) as e', [c.company])).rows[0].e
  return { ...e, of: (type: string) => e.items.find(item => item.type === type)! }
}
const attempt = async (sql: string, params: unknown[] = []) => {
  await db.exec('savepoint direkt')
  try { await db.query(sql, params); return 'gick' } catch (error) { await db.exec('rollback to savepoint direkt'); return (error as Error).message }
}
/** Precis före övergången, när kontrollen och provkörningen redan är godkända och sparade. */
const beforeTransition = (sql: () => Promise<unknown>) => { io.before = async name => { if (name === 'ediel_activate_company_production_v1') { io.before = null; await sql() } } }
const companyRow = (type: string, company = A.company) => `insert into ediel_certification_evidence(company_id,environment,evidence_type,status,engine_schema_version,external_reference,evidence_document_reference,tested_at,approved_at,approved_by,valid_until)
  values ('${company}','production','${type}','passed',canonical_current_ediel_engine_schema_version(),'ref','dok','2026-09-01','2026-09-01','${APPROVER}','2099-01-01')`

describe('alla bevis gäller', () => {
  it('bolaget går i drift, källan syns och mätningen sparas med godkännandet', async () => {
    expect(await press()).toMatchObject({ status: 'live' })
    const now = await evidence()
    expect(now.items.map(item => [item.type, item.status, item.source])).toEqual([['TGT', 'met', 'platform'], ['RESTORE_REPLAY', 'met', 'platform'], ['AGT', 'met', 'actor_test'], ['SHADOW_PRODUCTION', 'met', 'dry_run'], ['LIVE_TENANT_INTEGRITY', 'met', 'measured']])
    const saved = (await db.query<{ company_id: string; actor_user_id: string; metadata: { passed: boolean; evidence: Item[] } }>(`select company_id,actor_user_id,metadata from ediel_go_live_events where event_type='production_tenant_integrity_measured'`)).rows
    expect(saved).toHaveLength(1); expect(saved[0]).toMatchObject({ company_id: A.company, actor_user_id: APPROVER, metadata: { passed: true } }); expect(saved[0].metadata.evidence).toHaveLength(5)
  })

  it('sidan visar källan för varje bevis och inget krav på pilot', async () => {
    const { getEdielCertificationEvidenceReadiness } = await import('@/lib/ediel/certificationEvidence')
    const { CertificationEvidencePanel } = await import('@/components/admin/go-live/CertificationEvidencePanel')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup(CertificationEvidencePanel({ companyId: A.company, evidence: await getEdielCertificationEvidenceReadiness(A.company) } as never))
    for (const text of ['hela plattformen', 'aktörstest', 'rovkörning', 'mät']) expect(html).toContain(text)
    expect(html).not.toContain('LIMITED_PILOT')
  })
})

describe.each(['TGT', 'RESTORE_REPLAY'])('%s gäller hela plattformen', type => {
  it.each([
    ['saknas', `delete from gridex_ediel_readiness.platform_evidence where evidence_type='${type}'`, 'missing'],
    ['har gått ut', platformEvidence(type, `now()-interval '1 minute'`), 'expired'],
    ['är återkallat', platformEvidence(type, 'null', 'revoked'), 'revoked'],
    ['gäller en äldre version av motorn', `update gridex_ediel_readiness.platform_evidence set engine_schema_version='gammal' where evidence_type='${type}'`, 'missing'],
    ['finns bara sparat för bolaget', `delete from gridex_ediel_readiness.platform_evidence where evidence_type='${type}';${companyRow(type)}`, 'missing'],
    ['finns bara sparat för ett annat bolag', `delete from gridex_ediel_readiness.platform_evidence where evidence_type='${type}';${companyRow(type, B.company)}`, 'missing'],
  ])('stopp när det %s', async (_, sql, status) => {
    await quiet(sql)
    expect((await evidence()).of(type).status).toBe(status); expect((await evidence(B)).of(type).status).toBe(status)
    expect(await press()).toMatchObject({ status: 'blocked', message: expect.stringContaining(type) }); expect(await state()).toBe('blocked')
  })

  it('en superadmin registrerar det en gång för alla bolag, ingen annan kan, och raden går inte att ändra', async () => {
    await quiet(`delete from gridex_ediel_readiness.platform_evidence where evidence_type='${type}'`)
    const { savePlatformEvidenceAction } = await import('@/app/admin/platform/go-live/actions')
    const values = { company_id: A.company, evidence_type: type, external_reference: 'ref', evidence_document_reference: 'dok', tested_at: '2026-09-01T10:00', confirmation: 'APPROVE EVIDENCE' }
    for (const user of [PLATFORM_ADMIN, A.handler]) { io.user = user; expect((await submit(savePlatformEvidenceAction, values)).message).toBe('Bara en superadmin får godkänna plattformens bevis. Inget ändrades.') }
    expect((await evidence()).of(type).status).toBe('missing')
    io.user = APPROVER; expect((await submit(savePlatformEvidenceAction, values)).message).toBe(`${type} är godkänt för hela plattformen.`)
    for (const c of [A, B]) expect((await evidence(c)).of(type).status).toBe('met')
    for (const sql of [`update gridex_ediel_readiness.platform_evidence set valid_until='2099-01-01'`, 'delete from gridex_ediel_readiness.platform_evidence']) expect(await attempt(sql)).toBe('platform_evidence_is_append_only')
  })
})

it('plattformens bevis kan inte registreras för något som gäller ett bolag, och ersätter inget sådant', async () => {
  for (const type of ['AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY', 'LIMITED_PILOT']) expect(await attempt(`select ediel_register_platform_evidence_v1($1,$2,'approved','r','d',now()-interval '1 day',null,null)`, [APPROVER, type])).toMatch(/platform_evidence_evidence_type_check/)
  await quiet(`delete from ediel_agt_readiness where company_id='${A.company}'; alter table ediel_messages no force row level security`)
  expect((await evidence()).missing).toEqual(['AGT', 'LIVE_TENANT_INTEGRITY', 'SHADOW_PRODUCTION'])
})

describe('AGT är bolagets eget godkända aktörstest', () => {
  it.each([
    ['saknas', `delete from ediel_agt_readiness where company_id='${A.company}'`],
    ['är inte godkänt av en superadmin', `update ediel_agt_readiness set evidence_approved_at=null,evidence_approved_by=null where company_id='${A.company}'`],
    ['måste göras om', `update ediel_agt_readiness set needs_retest=true,portal_status='not_approved',evidence_approved_at=null,evidence_approved_by=null where company_id='${A.company}'`],
    ['finns bara som gammalt bevis', `delete from ediel_agt_readiness where company_id='${A.company}';${companyRow('AGT')}`],
  ])('stopp när testet %s, men inte för det andra bolaget', async (_, sql) => {
    await quiet(sql)
    expect((await evidence()).of('AGT').status).toBe('missing'); expect((await evidence(B)).of('AGT').status).toBe('met')
    expect((await press()).status).toBe('blocked'); expect((await press(B)).status).toBe('live')
  })

  it('i drift stoppas affärsmeddelanden när testet måste göras om, men kvittenser får sändas', async () => {
    await press()
    const id = await outboundMessage(db, 900, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route })
    const gate = () => attempt('select ediel_require_scoped_capability_for_message_v1($1,$2)', [A.company, id])
    expect(await gate()).toBe('gick')
    await register(db, A.company, { change: { evidenceReference: 'nytt', portalStatus: 'under_test' } })
    expect(await gate()).toBe('ediel_scoped_capability_evidence_required')
    expect((await evidence()).of('AGT')).toMatchObject({ status: 'met', faults: ['actor_test_must_be_renewed'] })
    expect((await db.query<{ allowed: boolean }>(`select allowed from canonical_tenant_operation_decision($1,'ediel.production.send')`, [A.company])).rows).toEqual([{ allowed: true }])
  })
})

describe('SHADOW_PRODUCTION är den egna provkörningen', () => {
  const DRY = `event_type='production_dry_run'`
  it.each([
    ['saknas', `delete from ediel_go_live_events where ${DRY}`, 'missing'],
    ['har gått ut', `update ediel_go_live_events set expires_at=now()-interval '1 minute' where ${DRY}`, 'expired'],
    ['är inaktuell', `update ediel_go_live_events set is_stale=true where ${DRY}`, 'expired'],
    ['är underkänd', `update ediel_go_live_events set to_status='blocked' where ${DRY}`, 'failed'],
    ['gäller ett annat bolag', `update ediel_go_live_events set company_id='${B.company}' where ${DRY}`, 'missing'],
  ])('stopp när den %s', async (_, sql, status) => {
    let seen = ''
    beforeTransition(async () => { await quiet(sql); seen = (await evidence()).of('SHADOW_PRODUCTION').status })
    expect((await press()).status).toBe('blocked'); expect(seen).toBe(status); expect(await state()).toBe('blocked')
  })

  it('i drift gäller provkörningen från godkännandet, även när den är äldre än ett dygn', async () => {
    await press()
    await quiet(`update ediel_go_live_events set expires_at=now()-interval '9 days',created_at=created_at-interval '9 days' where ${DRY}`)
    expect((await evidence()).ready).toBe(true)
  })
})

describe('LIVE_TENANT_INTEGRITY mäts när bolaget godkänns', () => {
  it.each([
    ['tvingande radskydd saknas', `alter table customers no force row level security`, 'rls_missing:customers'],
    ['radskyddet är avstängt', `alter table ediel_outbox disable row level security`, 'rls_missing:ediel_outbox'],
    ['inloggade får skriva', `grant update on metering_values to authenticated`, 'broad_grant:metering_values'],
    ['en rad saknar bolag', `alter table billing_underlays alter column company_id drop not null; set local session_replication_role=replica; insert into billing_underlays select (jsonb_populate_record(null::billing_underlays,'{"id":"${uid(950)}"}')).*; set local session_replication_role=origin`, 'tenantless_rows:billing_underlays'],
    ['mätningen går inte att köra', `drop view gridex_runtime_schema_capabilities_v3 cascade`, 'could_not_run'],
  ])('stopp när %s', async (_, sql, fault) => {
    if (fault.startsWith('tenantless')) await db.exec(`do $$ declare r record; begin for r in select a.attname from pg_attribute a where a.attrelid='billing_underlays'::regclass and a.attnum>0 and a.attnotnull and not a.attisdropped and a.attname<>'id' loop execute format('alter table billing_underlays alter column %I drop not null',r.attname); end loop; end $$`)
    let seen: Item | null = null
    beforeTransition(async () => { await db.exec(sql); seen = (await evidence()).of('LIVE_TENANT_INTEGRITY') })
    expect((await press()).status).toBe('blocked'); expect(seen).toMatchObject({ status: 'failed', faults: expect.arrayContaining([fault]) }); expect(await state()).toBe('blocked')
  })

  it('ett sparat bevis ersätter inte mätningen, och en annans mätning räknas inte', async () => {
    await press(B)
    await quiet(companyRow('LIVE_TENANT_INTEGRITY')); await db.exec('alter table customers no force row level security')
    expect((await evidence()).of('LIVE_TENANT_INTEGRITY').status).toBe('failed')
    // Bolag B är i drift med mätningen från sitt eget godkännande.
    expect((await evidence(B)).of('LIVE_TENANT_INTEGRITY').status).toBe('met')
    expect((await press()).status).toBe('blocked')
  })
})

it('LIMITED_PILOT krävs inte, inte heller för ett bolag som redan har sänt', async () => {
  const sent = await outboundMessage(db, 900, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route }); await quiet(`update ediel_messages set status='sent' where id='${sent}'`)
  expect(await press()).toMatchObject({ status: 'live' })
  expect((await evidence()).items.map(item => item.type)).not.toContain('LIMITED_PILOT')
})
