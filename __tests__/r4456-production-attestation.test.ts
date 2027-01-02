// r4456: NY.68. 25.14: superadmin intygar aktörstesterna utan bilaga och godkänner för produktion.
// Två påhittade bolag med samma ombud, hela databasschemat och de riktiga formulären. Bara inloggningen,
// regelutgåvan, certifikatkatalogen och Nexts omdirigering ersätts. Inga meddelanden finns.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, outboundMessage, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, PLATFORM_ADMIN, SHARED_ADDRESS, approve, decide, refusal, register, saveSystem, seed } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration, applyMigrationsAfterCapture } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '', later: [] as Array<() => Promise<unknown>> }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) } }))
vi.mock('next/server', async original => ({ ...await original<object>(), after: (work: () => Promise<unknown>) => { io.later.push(work) } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => ({ transaction: inOrder, query: (sql: string, params: unknown[]) => io.db.query(sql, params) }) as unknown as PGlite) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: async () => ({ certificatesFound: 0 }) }))

let last: Promise<unknown> = Promise.resolve()
function inOrder(work: (tx: PGlite) => Promise<unknown>) {
  const run = last.then(async () => {
    await io.db.exec('savepoint step')
    // Rollerna prövas när en transaktion är klar. Provets yttre transaktion blir aldrig klar, så det görs per steg.
    try { const result = await work(io.db); await io.db.exec('reset role; set constraints all immediate; set constraints all deferred; release savepoint step'); return result }
    catch (error) { await io.db.exec('rollback to savepoint step; release savepoint step'); throw error }
  })
  last = run.catch(() => undefined)
  return run
}

type Client = (typeof AGENT_CLIENTS)[number]
const [A, B] = AGENT_CLIENTS
const FAMILY = 'supplier|PRODAT'
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

async function outcome(work: Promise<unknown>) {
  try { await work } catch (error) {
    const url = (error as { url?: string }).url
    if (!url) throw error
    return Object.fromEntries(new URL(url, 'https://x.invalid').searchParams) as { status: string; message: string }
  }
  throw Error('ingen omdirigering')
}
const view = async (c: Client) => (await import('@/lib/ediel/productionAttestation')).readProductionAttestation(c.company, APPROVER)
async function press(c: Client, options: { selection?: string[]; platform?: string[]; digest?: string; attest?: string; fields?: Record<string, string> } = {}) {
  const { attestCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  const data = new FormData()
  data.set('company_id', c.company)
  data.set('digest', options.digest ?? (await view(c)).digest)
  data.set('attest', options.attest ?? 'yes')
  for (const item of options.selection ?? [FAMILY]) data.append('selection', item)
  for (const item of options.platform ?? ['TGT', 'RESTORE_REPLAY']) data.append('platform', item)
  for (const [key, value] of Object.entries(options.fields ?? {})) data.set(key, value)
  return outcome(attestCompanyProductionAction(data))
}
const retry = async (companyId?: string) => (await import('@/lib/ediel/productionAttestation')).retryPendingProductionApprovals({ companyId })
const state = async (c: Client) => (await rows<{ state: string }>('select state from ediel_production_state where company_id=$1', [c.company]))[0].state
const attestations = (c: Client) => rows<{ actor_role: string; message_family: string; identity: Record<string, unknown>; bindings: Array<Record<string, unknown>>; settled_at: string | null; ended_at: string | null; ended_reason: string | null; tested_on: string | null; attested_by: string }>(
  'select * from gridex_ediel_readiness.production_attestations where company_id=$1 order by attested_at,message_family', [c.company])
const status = async (c: Client, family = 'PRODAT') => (await decide(db, c.company, { family })).status
const brpOff = (c: Client) => seed(db, `delete from ediel_brp_settings where company_id='${c.company}'`)
const brpOn = (c: Client) => seed(db, `insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,is_active) values ('${c.company}','production','55555','Balansansvarig',true,true)`)
/** En skrivning som en egen färdig transaktion. */
const commit = (sql: string) => db.exec(`${sql}; set constraints all immediate; set constraints all deferred`)
const nothingSent = async () => { for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests']) expect(await rows(`select 1 from ${table}`), table).toEqual([]) }

beforeAll(async () => {
  for (const [key, value] of Object.entries(BUILD)) vi.stubEnv(key, value)
  db = io.db = await createProductionActivationDatabase()
  await prepareAgentClients(db)
  // Inga bevis alls: varken aktörstest eller plattformens gemensamma prov.
  await seed(db, 'delete from ediel_agt_readiness; delete from ediel_retest_invalidations; delete from gridex_ediel_readiness.platform_evidence')
  const before = await rows('select company_id,state,state_version from ediel_production_state order by 1')
  await applyForwardMigration(db, '20270120655001_production_attestation')
  await applyForwardMigration(db, '20270120655701_attestation_lock_order')
  await applyForwardMigration(db, '20270120679084_verified_grid_owner_routes')
  await applyForwardMigration(db, '20270120679085_optional_attested_system')
  // Bakgrundskörningen avslutar kontrollen av bolaget med funktionen i 20270120679503.
  await applyMigrationsAfterCapture(db)
  expect(await rows('select company_id,state,state_version from ediel_production_state order by 1')).toEqual(before)
  expect(await rows('select 1 from gridex_ediel_readiness.production_attestations')).toEqual([])
}, 300000)
beforeEach(async () => { io.user = APPROVER; io.later = []; await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

it('superadmin intygar utan bilaga: bolaget blir aktivt direkt, inget skickas och inget liknar ett bevis', async () => {
  expect(await status(A)).toBe('not_approved')
  expect(await press(A)).toMatchObject({ status: 'live', message: expect.stringContaining('Elhandlare, Avtalsärenden') })
  expect(await state(A)).toBe('live')
  const [saved] = await attestations(A)
  expect(saved).toMatchObject({ actor_role: 'supplier', message_family: 'PRODAT', attested_by: APPROVER, tested_on: null, ended_at: null, bindings: [],
    identity: { legalEdielId: '11001', unbId: '54321', transportAgentEdielId: '54321', edielAddresses: [SHARED_ADDRESS], systemName: 'Gridex OPS', systemVersion: '1.0' } })
  expect(saved.settled_at).not.toBeNull()
  expect(await decide(db, A.company)).toMatchObject({ status: 'approved', outcome: 'tillåt', proceed: true, basis: 'attested', message: 'Intygat av superadmin utan bilaga.', evidenceReference: expect.stringMatching(/^intyg:/) })
  // Portalens rad är tom, och plattformens prov har varken referens eller datum.
  expect(await rows("select 1 from ediel_agt_readiness where portal_status is not null or evidence_reference is not null or portal_status_at is not null")).toEqual([])
  expect(await rows('select evidence_type,decision,external_reference,document_reference,tested_at from gridex_ediel_readiness.platform_evidence order by 1')).toEqual(
    ['RESTORE_REPLAY', 'TGT'].map(evidence_type => ({ evidence_type, decision: 'attested', external_reference: null, document_reference: null, tested_at: null })))
  const evidence = await (await import('@/lib/ediel/certificationEvidence')).getEdielCertificationEvidenceReadiness(A.company)
  expect(evidence.missing).toEqual([])
  expect(evidence.items.filter(item => item.basis === 'attested').map(item => [item.type, item.testedAt])).toEqual([['TGT', null], ['RESTORE_REPLAY', null]])
  expect(evidence.items.find(item => item.type === 'AGT')?.tests).toEqual([{ actorRole: 'supplier', messageFamily: 'PRODAT', basis: 'attested' }])
  expect(await rows("select action,actor_user_id from audit_logs where action='ediel_production_attested'")).toEqual([{ action: 'ediel_production_attested', actor_user_id: APPROVER }])
  await nothingSent()
  // Varken det andra bolaget, den andra meddelandetypen eller den andra rollen får något.
  expect(await state(B)).toBe('blocked')
  expect(await status(B)).toBe('not_approved')
  expect(await status(A, 'UTILTS')).toBe('not_approved')
  expect((await decide(db, A.company, { role: 'esco', family: 'PRODAT' })).status).toBe('not_approved')
  // De gemensamma proven gäller nästa bolag utan att intygas igen.
  expect((await view(B)).platform).toEqual([{ type: 'TGT', met: true, basis: 'attested' }, { type: 'RESTORE_REPLAY', met: true, basis: 'attested' }])
  expect(await press(B, { platform: [] })).toMatchObject({ status: 'live' })
}, 120000)

it('ett bolag i drift får veta vad som saknas för det nya valet, och länken för provet går till knappen', async () => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  const second = await press(A, { selection: ['supplier|UTILTS'] })
  expect(second.status).toBe('prepared')
  expect(second.message).toContain('bolaget är i drift, men det du valde nu kan inte användas än. Saknas:')
  expect(second.message).toContain('pausa sedan bolaget och återuppta det')
  expect(await state(A)).toBe('live')
  await nothingSent()
  const { approvalGaps } = await import('@/lib/ediel/productionAttestation')
  const options = { capabilities: [], heldDigest: null, heldMessages: 0 } as unknown as Parameters<typeof approvalGaps>[0]['options']
  const readiness = { blockingIssues: [{ code: 'external_certification_and_pilot_missing', area: 'tests', message: 'Prov saknas.' }] } as unknown as Parameters<typeof approvalGaps>[0]['readiness']
  expect(approvalGaps({ companyId: A.company, selection: [], heldDigest: null, options, readiness }).map(gap => gap.href)).toEqual([`/admin/platform/go-live/${A.company}#godkann-for-produktion`])
}, 120000)

it.each([['vanlig plattformsadministratör', PLATFORM_ADMIN], ['bolagsadministratör', A.handler]])('databasen nekar %s att intyga och återta', async (_name, user) => {
  const { digest } = await view(A)
  io.user = user
  expect(await press(A, { digest })).toMatchObject({ status: 'blocked', message: 'Bara en superadmin får godkänna för produktion.' })
  expect((await refusal(db, () => db.query('select public.ediel_withdraw_attestation_v1($1,$2,$3)', [user, A.company, 'nej'])))?.message).toBe('ediel_attestation_requires_super_admin')
  expect(await attestations(A)).toEqual([])
  expect(await state(A)).toBe('blocked')
})

it('inloggade användare når varken tabellen eller funktionerna', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await db.exec(`set local role ${role}`)
    for (const sql of ['select * from gridex_ediel_readiness.production_attestations', `select gridex_ediel_readiness.sync_attestations_v1(null)`]) expect((await refusal(db, () => db.query(sql)))?.code, `${role} ${sql}`).toBe('42501')
    if (role !== 'service_role') expect((await refusal(db, () => db.query('select public.ediel_attest_production_v1(null,null,null,null,null,null,null)')))?.code).toBe('42501')
    await db.exec('reset role')
  }
})

it('kräver kryss, minst en registrerad roll, Ediel-id och uppgifterna som visades', async () => {
  expect(await press(A, { attest: '' })).toMatchObject({ status: 'blocked', message: expect.stringContaining('Kryssa i') })
  expect(await press(A, { selection: [] })).toMatchObject({ message: 'Välj minst en roll.' })
  expect(await press(A, { selection: ['esco|PRODAT'] })).toMatchObject({ message: 'Rollen är inte registrerad för bolaget i produktion.' })
  expect(await press(A, { digest: 'gammal' })).toMatchObject({ message: expect.stringContaining('ändrades medan sidan var öppen') })
  expect(await press(A, { fields: { tested_on: '2999-01-01' } })).toMatchObject({ message: expect.stringContaining('testdatum') })
  await seed(db, `delete from tenant_actor_identifiers where company_id='${A.company}'`)
  expect(await press(A)).toMatchObject({ message: expect.stringContaining('saknar ett entydigt Ediel-id') })
  expect(await attestations(A)).toEqual([])
})

it('en sak som saknas visas med länk och bolaget blir aktivt när den fylls i', async () => {
  await brpOff(A); await brpOff(B)
  expect(await press(A)).toMatchObject({ status: 'prepared', message: expect.stringContaining('En sak återstår') })
  expect(await press(B)).toMatchObject({ status: 'prepared' })
  expect(await state(A)).toBe('blocked')
  const { finishProductionApproval } = await import('@/lib/ediel/productionAttestation')
  expect(await finishProductionApproval({ companyId: A.company, actorUserId: APPROVER, selection: [FAMILY], heldDigest: null })).toEqual({
    status: 'waiting', gaps: [{ text: 'Balansansvarig för produktion saknas eller är inte aktiv.', href: `/admin/companies/${A.company}#brp` }] })
  expect(await retry()).toEqual({ activated: 0, waiting: 2, failed: 0, remaining: 0 })
  await brpOn(A)
  // Den befintliga bakgrundskörningen aktiverar bara bolaget som är klart.
  vi.stubEnv('CRON_SECRET', 'prov')
  const { GET } = await import('@/app/api/internal/tenant-provisioning/cron/route')
  const { NextRequest } = await import('next/server')
  const response = await GET(new NextRequest('https://x.invalid/api', { headers: { authorization: 'Bearer prov' } }))
  expect(await response.json()).toMatchObject({ ok: true, productionApprovals: { activated: 1, waiting: 1, failed: 0 } })
  expect([await state(A), await state(B)]).toEqual(['live', 'blocked'])
  // Sparas uppgiften i formuläret aktiveras bolaget när svaret har skickats.
  await brpOn(B)
  const { retryProductionApprovalAfterSave } = await import('@/lib/ediel/productionApprovalRetry')
  retryProductionApprovalAfterSave(B.company)
  expect(await state(B)).toBe('blocked')
  for (const work of io.later) await work()
  expect(await state(B)).toBe('live')
  await nothingSent()
}, 120000)

it('adress och system som saknades binds till intyget med vem och när, och därefter avslutar en ändring det', async () => {
  await seed(db, `update ediel_mailboxes set is_active=false where company_id is null; update ediel_new_business_gate_settings set prodat_system_name=null,prodat_system_version=null`)
  expect(await press(A)).toMatchObject({ status: 'prepared' })
  expect((await attestations(A))[0].identity).not.toHaveProperty('systemName')
  expect((await attestations(A))[0].identity).not.toHaveProperty('edielAddresses')
  const options = await (await import('@/lib/ediel/productionActivation')).readProductionActivationOptions(A.company, APPROVER)
  expect(options.capabilities.find(item => item.messageFamily === 'PRODAT')).toMatchObject({ basis: 'attested', missing: ['attested_edielAddresses', 'attested_systemName'] })
  await commit(`update ediel_mailboxes set is_active=true,updated_by='${PLATFORM_ADMIN}' where company_id is null and environment='production'`)
  await saveSystem(db)
  const [bound] = await attestations(A)
  expect(bound).toMatchObject({ ended_at: null, identity: { edielAddresses: [SHARED_ADDRESS], systemName: 'Gridex OPS', systemVersion: '1.0' } })
  expect(bound.bindings).toEqual([
    { key: 'edielAddresses', value: [SHARED_ADDRESS], boundAt: expect.any(String), registeredBy: PLATFORM_ADMIN }, { key: 'systemName', value: 'Gridex OPS', boundAt: expect.any(String), registeredBy: PLATFORM_ADMIN }])
  expect(await rows("select actor_user_id from audit_logs where action='ediel_production_attestation_value_bound'")).toHaveLength(2)
  expect(await retry()).toMatchObject({ activated: 1 })
  expect(await state(A)).toBe('live')
  await commit("update ediel_mailboxes set email_address='ny@example.invalid' where company_id is null and environment='production'")
  expect((await attestations(A))[0]).toMatchObject({ ended_reason: 'Ediel-adressen har ändrats. Nytt intyg krävs.' })
  expect(await status(A)).not.toBe('approved')
}, 120000)

// press() utan eget digest motsvarar ett äldre formulär som redan var öppet.
// Läs värdet från exakt det formulär som en superadmin får efter uppdateringen.
async function renderedApproval(c: Client) {
  const { ProductionAttestationPanel } = await import('@/components/admin/go-live/ProductionAttestationPanel')
  const html = renderToStaticMarkup(ProductionAttestationPanel({ companyId: c.company, view: await view(c), options: null, gaps: [], live: false }))
  const digest = html.match(/<input[^>]*name="digest"[^>]*value="([^"]+)"/)?.[1]
  if (!digest) throw Error('Formuläret saknar underlag för godkännandet')
  return { digest, html }
}
const noSystem = () => seed(db, 'update ediel_new_business_gate_settings set prodat_system_name=null,prodat_system_version=null,utilts_system_name=null,utilts_system_version=null')

it('nytt intyg utan system och version ger drift för rätt bolag och kräver nytt intyg efter verkligt versionsbyte', async () => {
  await noSystem()
  const form = await renderedApproval(A)
  expect(await press(A, form)).toMatchObject({ status: 'live' })
  expect(form.html).toContain('System och version')
  expect(form.html).toContain('frivilliga')
  expect([await state(A), await state(B)]).toEqual(['live', 'blocked'])
  expect([await status(A), await status(B), await status(A, 'UTILTS')]).toEqual(['approved', 'not_approved', 'not_approved'])
  const [saved] = await attestations(A)
  expect(saved.identity).toMatchObject({ approvalFormVersion: 2, legalEdielId: '11001', edielAddresses: [SHARED_ADDRESS] })
  expect(saved.identity).not.toHaveProperty('systemName')
  expect(saved.identity).not.toHaveProperty('systemVersion')
  expect(await rows("select 1 from ediel_agt_readiness where portal_status is not null")).toEqual([])
  expect(await rows("select new_values->'identity' as identity from audit_logs where action='ediel_production_attested'")).toEqual([{ identity: saved.identity }])
  await saveSystem(db)
  const [bound] = await attestations(A)
  expect(bound.identity).toMatchObject({ systemName: 'Gridex OPS', systemVersion: '1.0' })
  expect(bound.bindings).toEqual([{ key: 'systemName', value: 'Gridex OPS', registeredBy: PLATFORM_ADMIN, boundAt: expect.any(String) }])
  expect(await status(A)).toBe('approved')
  await saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0')
  expect((await attestations(A))[0].ended_at).not.toBeNull()
  expect(await status(A)).not.toBe('approved')
  expect(await rows('select status from ediel_production_send_approvals where company_id=$1', [A.company])).toEqual([{ status: 'revoked' }])
  await nothingSent()
}, 120000)

it('ett äldre formulär och ett väntande intyg måste godkännas på nytt för start utan systemuppgifter', async () => {
  await noSystem()
  expect(await press(A)).toMatchObject({ status: 'prepared' })
  expect((await attestations(A))[0].identity).not.toHaveProperty('approvalFormVersion')
  expect(await retry()).toEqual({ activated: 0, waiting: 1, failed: 0, remaining: 0 })
  expect(await state(A)).toBe('blocked')
  const form = await renderedApproval(A)
  expect(form.html).toContain('Godkänn igen')
  expect(form.html).not.toContain('Allt är ifyllt')
  expect(await press(A, form)).toMatchObject({ status: 'live' })
  const [old, current] = await attestations(A)
  expect(old.ended_at).not.toBeNull()
  expect(old.identity).not.toHaveProperty('approvalFormVersion')
  expect(current.identity).toMatchObject({ approvalFormVersion: 2 })
  await nothingSent()
}, 120000)

it('tomt system vid nytt intyg tar inte bort kravet på adress eller gemensamma prov', async () => {
  await noSystem()
  await seed(db, 'update ediel_mailboxes set is_active=false where company_id is null')
  expect(await press(A, { ...await renderedApproval(A), platform: [] })).toMatchObject({ status: 'prepared' })
  const options = await (await import('@/lib/ediel/productionActivation')).readProductionActivationOptions(A.company, APPROVER)
  expect(options.capabilities.find(item => item.messageFamily === 'PRODAT')).toMatchObject({ basis: 'attested', missing: ['attested_edielAddresses'] })
  await commit(`update ediel_mailboxes set is_active=true,updated_by='${PLATFORM_ADMIN}' where company_id is null and environment='production'`)
  expect(await retry()).toMatchObject({ activated: 0, waiting: 1 })
  expect(await state(A)).toBe('blocked')
  expect((await view(A)).platform).toEqual([{ type: 'TGT', met: false, basis: null }, { type: 'RESTORE_REPLAY', met: false, basis: null }])
  expect(await press(A, await renderedApproval(A))).toMatchObject({ status: 'live' })
  await nothingSent()
}, 120000)

it('det nya formuläret kräver fortfarande superadmin, samma bolag och aktuella systemuppgifter', async () => {
  await noSystem()
  const form = await renderedApproval(A)
  io.user = PLATFORM_ADMIN
  expect(await press(A, form)).toMatchObject({ status: 'blocked', message: expect.stringContaining('superadmin') })
  io.user = APPROVER
  expect(await press(B, form)).toMatchObject({ status: 'blocked', message: expect.stringContaining('ändrades medan sidan var öppen') })
  for (const digest of ['v2:', `v2:${form.digest}`, `v3:${(await view(A)).digest}`]) {
    expect(await press(A, { digest })).toMatchObject({ status: 'blocked', message: expect.stringContaining('ändrades medan sidan var öppen') })
  }
  await saveSystem(db)
  expect(await press(A, form)).toMatchObject({ status: 'blocked', message: expect.stringContaining('ändrades medan sidan var öppen') })
  const registered = await renderedApproval(A)
  await saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0')
  expect(await press(A, registered)).toMatchObject({ status: 'blocked', message: expect.stringContaining('ändrades medan sidan var öppen') })
  expect(await attestations(A)).toEqual([])
  expect(await attestations(B)).toEqual([])
  expect(await press(A, await renderedApproval(A))).toMatchObject({ status: 'live' })
  expect((await attestations(A))[0].identity).toMatchObject({ approvalFormVersion: 2, systemName: 'Gridex OPS', systemVersion: '2.0' })
  await nothingSent()
}, 120000)

it('frivilliga systemuppgifter gäller bara intyget och lämnar kraven på portalbevis kvar', async () => {
  await noSystem()
  expect((await refusal(db, () => register(db, A.company, { change: { systemName: '', systemVersion: '' } })))?.message).toBe('ediel_portal_identity_unresolved')
  expect((await refusal(db, () => saveSystem(db, 'PRODAT', 'Gridex OPS', '')))?.message).toBe('ediel_portal_system_invalid')
  expect(await press(A, { ...await renderedApproval(A), selection: ['supplier|UTILTS'] })).toMatchObject({ status: 'prepared' })
  expect(await decide(db, A.company, { family: 'UTILTS' })).toMatchObject({ status: 'approved', basis: 'attested' })
  expect(await state(A)).toBe('blocked')
  expect(await status(A)).toBe('not_approved')
  await nothingSent()
}, 120000)

it('nytt intyg utan system kräver ändå rätt ombudsroll och återtas vid nytt negativt besked från portalen', async () => {
  await noSystem()
  await seed(db, `update tenant_counterparty_relations set mandate_roles=array['energy_service_company'] where company_id='${A.company}'`)
  expect(await press(A, await renderedApproval(A))).toMatchObject({ status: 'prepared' })
  expect(await state(A)).toBe('blocked')
  expect(await status(A)).not.toBe('approved')
  await commit(`update tenant_counterparty_relations set mandate_roles=array['electricity_supplier'] where company_id='${A.company}'`)
  expect(await retry()).toMatchObject({ activated: 1 })
  expect(await status(A)).toBe('approved')
  expect((await attestations(A))[0].identity).not.toHaveProperty('systemName')
  await register(db, A.company, { change: { portalStatus: 'not_approved', evidenceReference: 'nej' } })
  expect((await attestations(A))[0].ended_reason).toBe('Edielportalen visar Ej godkänd.')
  expect(await status(A)).toBe('not_approved')
  await nothingSent()
}, 120000)

it.each([
  ['Ediel-id', `update tenant_actor_identifiers set identifier_value='11999' where company_id='${A.company}'`],
  ['adress', "update ediel_mailboxes set email_address='ny@example.invalid' where company_id is null and environment='production'"],
  ['roll', `update tenant_actor_roles set valid_to=now() where company_id='${A.company}' and environment='production'`],
  ['ombud', `update tenant_counterparty_relations set is_enabled=false where company_id='${A.company}'`],
  ['subadress i drift', `update ediel_actor_settings set sender_subaddress='NY' where company_id='${A.company}' and environment='production'`],
])('ändrad uppgift i drift kräver nytt intyg: %s', async (_name, change) => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  expect(await press(B, { platform: [] })).toMatchObject({ status: 'live' })
  await commit(change)
  expect((await attestations(A))[0].ended_reason).toMatch(/Nytt intyg krävs|finns inte längre/)
  expect(await status(A)).not.toBe('approved')
  // Avsändarens godkännande byggde på intyget. Kvittenser får fortsätta.
  expect(await rows("select status from ediel_production_send_approvals where company_id=$1", [A.company])).toEqual([{ status: 'revoked' }])
  expect(await rows("select e->>'status' as status,e->'faults' as faults from jsonb_array_elements(gridex_ediel_readiness.production_evidence_v1($1,false)) e where e->>'type'='AGT'", [A.company])).toEqual([{ status: 'met', faults: ['actor_test_must_be_renewed'] }])
  expect(await retry()).toMatchObject({ activated: 0 })
  if (_name !== 'adress') expect(await status(B)).toBe('approved')
}, 120000)

it('systemuppdateringar avslutar aldrig ett intyg, bara en människa som ändrar system eller version', async () => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  // Ny motorversion, ny regelutgåva, ny driftsättning och en migrering som skriver i registret.
  await db.exec(`create or replace function public.canonical_current_ediel_engine_schema_version() returns text language sql immutable as $$select '99990101000000-ny'$$`)
  await seed(db, `update ediel_rule_packs set source_hash='${'9'.repeat(64)}',guide_version='99'; update platform_release_receipts set release_sha='${'e'.repeat(40)}',capability_fingerprint='${'f'.repeat(64)}'`)
  await commit("update ediel_new_business_gate_settings set prodat_system_version='9.9'")
  await db.exec('select gridex_ediel_readiness.reconcile_portal_identity_v1(null,true)')
  await commit("update ediel_new_business_gate_settings set prodat_system_name=null,prodat_system_version=null")
  await db.exec('select gridex_ediel_readiness.reconcile_portal_identity_v1(null,true)')
  expect((await attestations(A))[0].ended_at).toBeNull()
  expect(await status(A)).toBe('approved')
  const evidence = await (await import('@/lib/ediel/certificationEvidence')).getEdielCertificationEvidenceReadiness(A.company)
  expect(evidence.items.filter(item => item.status !== 'met')).toEqual([])
  await commit("update ediel_new_business_gate_settings set prodat_system_name='Gridex OPS',prodat_system_version='0.9'")
  // Samma värde som intygades avslutar inget. Den andra meddelandetypen berör inte heller PRODAT.
  await saveSystem(db); await saveSystem(db, 'UTILTS', 'Annat', '7')
  expect((await attestations(A))[0].ended_at).toBeNull()
  const overview = await (await import('@/lib/tenant/edielPortalStatus')).readNewBusinessOverview(APPROVER)
  expect(overview?.settings.attested).toEqual({ PRODAT: 1, UTILTS: 0 })
  const Section = (await import('@/app/admin/ediel/readiness/NewBusinessSection')).default
  expect(renderToStaticMarkup(Section({ overview, testCompanies: null, feedback: null })).replace(/\s+/g, ' ')).toContain('Ett intyg från superadmin gäller det här systemet och den här versionen. Ändrar du något av dem avslutas det')
  expect(await saveSystem(db, 'PRODAT', 'Gridex OPS', '2.0')).toBeGreaterThan(0)
  expect((await attestations(A))[0]).toMatchObject({ ended_by: PLATFORM_ADMIN, ended_reason: 'Systemet eller versionen har ändrats. Nytt intyg krävs.' })
  expect(await status(A)).not.toBe('approved')
}, 120000)

it('återtaget före driften aktiverar inget, återtaget i drift stoppar affärsmeddelanden', async () => {
  await brpOff(A)
  expect(await press(A)).toMatchObject({ status: 'prepared' })
  const { withdrawProductionAttestationAction } = await import('@/app/admin/platform/go-live/approval-actions')
  const withdraw = (reason: string) => { const data = new FormData(); data.set('company_id', A.company); data.set('reason', reason); return outcome(withdrawProductionAttestationAction(data)) }
  expect(await withdraw(' ')).toMatchObject({ status: 'blocked', message: 'Skriv varför godkännandet tas tillbaka.' })
  expect(await withdraw('Fel bolag')).toMatchObject({ status: 'prepared' })
  await brpOn(A)
  expect(await retry()).toEqual({ activated: 0, waiting: 0, failed: 0, remaining: 0 })
  expect(await state(A)).toBe('blocked')
  expect(await press(A)).toMatchObject({ status: 'live' })
  expect(await withdraw('Testet gäller inte')).toMatchObject({ status: 'prepared' })
  expect(await status(A)).toBe('not_approved')
  expect((await attestations(A)).at(-1)).toMatchObject({ ended_reason: 'Återtaget: Testet gäller inte' })
  expect(await withdraw('igen')).toMatchObject({ status: 'blocked', message: expect.stringContaining('inget godkännande') })
}, 120000)

it('en paus efter att bolaget gått i drift avslutas aldrig av bakgrundskörningen', async () => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  await seed(db, `update ediel_production_state set state='blocked' where company_id='${A.company}'`)
  expect(await retry()).toEqual({ activated: 0, waiting: 0, failed: 0, remaining: 0 })
  expect(await state(A)).toBe('blocked')
}, 120000)

it('ett riktigt bevis går att registrera ovanpå intyget, och Ej godkänd i portalen avslutar det', async () => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  // Bevisvägen har kvar sina krav.
  expect((await refusal(db, () => register(db, A.company, { change: { evidenceReference: null } })))?.message).not.toBeUndefined()
  expect((await refusal(db, () => db.query("select public.ediel_register_portal_status_v1($1,$2,'supplier','PRODAT',$3)", [A.company, APPROVER, JSON.stringify({ portalStatus: 'approved', portalStatusAt: '2026-10-01' })])))?.message).toBe('ediel_portal_evidence_required')
  await register(db, A.company)
  expect(await status(A)).toBe('approved')
  await approve(db, A.company)
  expect(await status(A)).toBe('approved')
  await register(db, A.company, { change: { portalStatus: 'not_approved', evidenceReference: 'nej' } })
  expect((await attestations(A))[0].ended_reason).toBe('Edielportalen visar Ej godkänd.')
  expect(await status(A)).toBe('not_approved')
}, 120000)

it('ombudets fullmakt kan fyllas i efter intyget', async () => {
  const mandate = (role: string) => `update tenant_counterparty_relations set mandate_roles=array['${role}'] where company_id='${A.company}' and environment='production'`
  await seed(db, mandate('energy_service_company'))
  expect(await press(A)).toMatchObject({ status: 'prepared' })
  expect((await attestations(A))[0].identity).not.toHaveProperty('unbId')
  await commit(mandate('electricity_supplier'))
  expect(await retry()).toMatchObject({ activated: 1 })
  expect((await attestations(A))[0]).toMatchObject({ ended_at: null, identity: { transportAgentEdielId: '54321', unbId: '54321' } })
}, 120000)

it('ett verkligt meddelande omfattas bara av intyget för rätt bolag, avsändare och adress', async () => {
  expect(await press(A)).toMatchObject({ status: 'live' })
  const proof = async (c: Client, id: string) => (await rows<{ id: string | null }>("select gridex_ediel_readiness.actor_test_send_proof_v1($1,$2,'supplier','PRODAT','Z03','L') as id", [c.company, id]))[0].id
  const own = await outboundMessage(db, 901, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route, sender: '54321' })
  const foreign = await outboundMessage(db, 902, { family: 'PRODAT', code: 'Z03', company: A.company, route: A.route, sender: '99999' })
  const other = await outboundMessage(db, 903, { family: 'PRODAT', code: 'Z03', company: B.company, route: B.route, sender: '54321' })
  expect(await proof(A, own)).toBe((await rows<{ id: string }>('select id from gridex_ediel_readiness.production_attestations'))[0].id)
  expect([await proof(A, foreign), await proof(B, other), await proof(B, own)]).toEqual([null, null, null])
  const decision = async (message: Record<string, string>) => (await rows<{ d: { status: string; reasonCode: string } }>("select gridex_ediel_readiness.new_business_status_v1($1,'supplier','PRODAT',$2) as d", [A.company, JSON.stringify(message)]))[0].d
  expect(await decision({ unbSender: '54321', smtpFrom: `Avsändare <${SHARED_ADDRESS}>` })).toMatchObject({ status: 'approved' })
  expect(await decision({ unbSender: '54321', smtpFrom: 'annan@example.invalid' })).toMatchObject({ status: 'not_approved', reasonCode: 'sender_address_differs_from_evidence' })
  expect(await decision({ unbSender: '54321', smtpFrom: '' })).toMatchObject({ status: 'not_approved', reasonCode: 'sender_address_missing' })
  await db.query('select public.ediel_withdraw_attestation_v1($1,$2,$3)', [APPROVER, A.company, 'prov'])
  expect(await proof(A, own)).toBeNull()
}, 120000)

it('stoppade meddelanden köas bara om just de har bekräftats', async () => {
  const { approvalGaps } = await import('@/lib/ediel/productionAttestation')
  const options = { companyId: A.company, capabilities: [{ actorRole: 'supplier' as const, messageFamily: 'PRODAT' as const, actorTestApproved: true, actorTestMessage: '', evidenceReference: null, approvedAt: null, codes: ['Z03'], routes: [], missing: [], ready: true }], heldMessages: 2, heldDigest: 'nu', ownChanges: [], mayActivate: true }
  const gaps = (heldDigest: string | null) => approvalGaps({ companyId: A.company, selection: [FAMILY], heldDigest, options, readiness: null })
  expect(gaps('nu')).toEqual([])
  for (const digest of [null, 'förut']) expect(gaps(digest)).toEqual([{ text: expect.stringContaining('stoppat 2 meddelanden'), href: expect.stringContaining('#godkann-for-produktion') }])
})

it('intyget kan inte skrivas om i efterhand', async () => {
  await press(A)
  for (const change of ["attested_by=gen_random_uuid()", "attested_at=now()-interval '1 day'", "tested_on='2026-01-01'", `identity=identity||'{"legalEdielId":"99999"}'`, "identity=identity-'edielAddresses'", 'settled_at=null']) {
    expect((await refusal(db, () => db.query(`update gridex_ediel_readiness.production_attestations set ${change}`)))?.message, change).toBe('ediel_attestation_locked')
  }
}, 60000)

it('sidan visar uppgifterna, den ärliga märkningen och listan med länkar', async () => {
  const { ProductionAttestationPanel } = await import('@/components/admin/go-live/ProductionAttestationPanel')
  const render = async (gaps: Array<{ text: string; href: string }>, live = false) => renderToStaticMarkup(ProductionAttestationPanel({ companyId: A.company, view: await view(A), options: null, gaps, live }))
  const before = await render([])
  for (const text of ['Godkänn för produktion', '11001', '54321', SHARED_ADDRESS, 'Gridex OPS, 1.0', 'Jag intygar att systemtestet (TGT) är godkänt.']) expect(before).toContain(text)
  expect(before).not.toMatch(/name="(?:legalEdielId|edielAddress|systemName|systemVersion)"/)
  expect(before.match(/<input[^>]*name="(?:reference|tested_on|note)"[^>]*>/g)?.some(input => input.includes('required'))).toBe(false)
  await brpOff(A)
  await press(A)
  const waiting = await render([{ text: 'Balansansvarig saknas.', href: '/x#brp' }])
  expect(waiting).toContain('intygat av superadmin utan bilaga')
  expect(waiting).toContain('href="/x#brp"')
  expect(waiting).toContain('Person tva')
  const other = renderToStaticMarkup(ProductionAttestationPanel({ companyId: A.company, view: await (await import('@/lib/ediel/productionAttestation')).readProductionAttestation(A.company, PLATFORM_ADMIN), options: null, gaps: [], live: false }))
  expect(other).not.toContain('<form')
}, 60000)
