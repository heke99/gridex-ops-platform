// Riktiga XML-, verifierings- och öppningsfunktioner i hela det lokala schemat.
// Två påhittade elhandlare delar ombud. Inga kataloganrop eller utskick.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readdirSync } from 'node:fs'
import { applyForwardMigration } from './helpers/forwardMigration'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, prepareAgentClients } from './helpers/productionActivationDatabase'
import { APPROVER, OUTSIDER, PLATFORM_ADMIN, SHARED_ADDRESS, seed } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, calls: [] as string[], user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault({ kind, target }) { if (kind === 'rpc') io.calls.push(target) },
}) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.user }) }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: vi.fn() }))
vi.mock('@/lib/ediel/mailReadiness', async actual => ({
  ...await actual<object>(), assertEdielSmtpReadiness: () => ({ from: SHARED_ADDRESS, user: SHARED_ADDRESS, host: 'smtp.example.invalid', port: 587 }),
}))
vi.mock('@/lib/ediel/ruleEditionReadiness', async actual => ({
  ...await actual<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }),
}))

let db: PGlite
beforeAll(async () => {
  for (const [key, value] of Object.entries(BUILD)) vi.stubEnv(key, value)
  db = io.db = await createProductionActivationDatabase()
  await prepareAgentClients(db)
  for (const file of readdirSync('supabase/migrations').filter(name => /^202701206790(8[3-9]|9[0-7])_/.test(name)).sort()) {
    await applyForwardMigration(db, file)
  }
  await seed(db, 'delete from ediel_agt_readiness; delete from ediel_retest_invalidations')
  await seed(db, AGENT_CLIENTS.map(c => `
    update companies set ediel_shared_transport_mode='shared_platform_mailbox' where id='${c.company}';
    insert into tenant_message_capabilities(company_id,environment,message_family,message_code,direction,is_enabled,valid_from)
    values ('${c.company}','production','UTILTS','E73','outbound',true,'2026-01-01');`).join('\n'))
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

const xml = `<CompanyListMessage><Market Code="EL" Country="SE">
  <Company><Name>Vinterbergets Elnät</Name><Role>Netowner</Role>
    <Identifiers><Key Type="EdielId">32681</Key><Key Type="OrgNo">5560011234</Key></Identifiers>
    <EDIFACTDetails Type="UTILTS"><PartyId>32681</PartyId><InterchangePartyId>32681</InterchangePartyId>
      <CommunicationAddress Type="SMTP">matning@example.invalid</CommunicationAddress>
    </EDIFACTDetails>
  </Company></Market></CompanyListMessage>`

it('från importerad nätägare till två bolags egna TLS-vägar i den första fullständiga körningen', async () => {
  const { importActorRegistryXml } = await import('@/lib/actor-registry/importActorRegistry')
  const result = await importActorRegistryXml({ xml, uploadedBy: APPROVER })
  expect(result).toMatchObject({ errors: 0, created: 1 })
  const { rows: [{ id }] } = await db.query<{ id: string }>('select ui_run_id id from gridex_registry_import.batches where import_run_id=$1', [result.importRunId])
  const { verifyImportedGridOwnersAction } = await import('@/app/admin/ediel/actors/actions')
  async function verifyImportedGridOwners(_previous: null, form: FormData) {
    const state = await verifyImportedGridOwnersAction({}, form)
    return state.report ?? { error: state.error ?? 'missing_report' }
  }
  const form = new FormData()
  form.set('uiRunId', id)
  form.delete('previewDigest')
  form.set('mode', 'preview')
  io.user = OUTSIDER
  expect(await verifyImportedGridOwners(null, form)).toHaveProperty('error')
  io.user = APPROVER
  const preview = await verifyImportedGridOwners(null, form)
  expect(preview).toMatchObject({ applied: false, eligible: 1, blocked: 0 })
  expect((await db.query('select 1 from grid_owners')).rows).toEqual([])
  form.set('mode', 'apply')
  if ('error' in preview) throw Error(preview.error)
  form.set('previewDigest', preview.previewDigest)
  form.set('confirmOwners', 'GODKÄNN')
  io.user = PLATFORM_ADMIN
  expect(await verifyImportedGridOwners(null, form)).toHaveProperty('error')
  expect((await db.query('select 1 from grid_owners')).rows).toEqual([])
  io.user = APPROVER
  expect(await verifyImportedGridOwners(null, form)).toMatchObject({ applied: true, eligible: 1 })
  expect(await verifyImportedGridOwners(null, form)).toHaveProperty('error')
  expect((await db.query("select actor_user_id from audit_logs where action='imported_grid_owners_verified'")).rows)
    .toEqual([{ actor_user_id: APPROVER }])
  expect((await db.query('select is_verified,auto_send_allowed from platform_actor_routes')).rows)
    .toEqual([{ is_verified: true, auto_send_allowed: false }])
  const { readProductionAttestation } = await import('@/lib/ediel/productionAttestation')
  const { attestCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  for (const { company } of AGENT_CLIENTS) {
    const view = await readProductionAttestation(company, APPROVER)
    const approval = new FormData()
    approval.set('company_id', company)
    approval.set('digest', `v2:${view.digest}`)
    approval.set('attest', 'yes')
    approval.set('selection', 'supplier|UTILTS')
    await expect(attestCompanyProductionAction(approval)).rejects.toMatchObject({ url: expect.stringContaining('status=prepared') })
  }
  expect((await db.query("select 1 from ediel_route_profiles where message_family='UTILTS' and receiver_ediel_id='32681'")).rows).toEqual([])
  io.calls.length = 0
  const { runFullActorAutoReadiness } = await import('@/lib/ediel/operations/actorAutoReadiness')
  const full = runFullActorAutoReadiness
  const run = await full()
  expect(io.calls).toContain('gridex_refresh_actor_certificate_statuses')
  expect(io.calls.indexOf('gridex_refresh_actor_certificate_statuses')).toBeLessThan(io.calls.indexOf('gridex_apply_actor_auto_send_readiness'))
  expect(io.calls.indexOf('gridex_apply_actor_auto_send_readiness')).toBeLessThan(io.calls.indexOf('ediel_verified_grid_owner_routes_v1'))
  // Aktivering öppnar redan förberedda vägar. Slutkontrollen räknar bara nya.
  expect(io.calls.filter(name => name === 'ediel_open_verified_grid_owner_route_v1').length).toBeGreaterThanOrEqual(2)
  expect(run).toMatchObject({ ok: true, approvals: { activated: 2 }, gridOwnerRoutes: { failed: 0, remaining: 0 } })
  expect((await db.query(`select company_id,sender_ediel_id,production_mode,tls_required,encryption_mode,receiver_certificate_id
    from ediel_route_profiles where message_family='UTILTS' and receiver_ediel_id='32681' order by company_id`)).rows)
    .toEqual(AGENT_CLIENTS.map(c => ({ company_id: c.company, sender_ediel_id: c.ediel, production_mode: 'live',
      tls_required: true, encryption_mode: 'none', receiver_certificate_id: null })))
  expect((await db.query(`select company_id from ediel_route_profiles where message_family='EDIEL_ACK'
    and receiver_ediel_id='32681' and is_enabled and is_production_ready order by company_id`)).rows)
    .toEqual(AGENT_CLIENTS.map(c => ({ company_id: c.company })))

  // Ett nytt nät kräver inget nytt bolagsintyg. En lokal spärr i B gäller bara B.
  const [a, b] = AGENT_CLIENTS
  const second = xml.replaceAll('32681', '32682').replace('5560011234', '5560011235')
    .replace('Vinterbergets', 'Höstbergets').replace('matning@', 'mattal@')
  const next = await importActorRegistryXml({ xml: second, uploadedBy: APPROVER })
  const { rows: [newRun] } = await db.query<{ id: string }>('select ui_run_id id from gridex_registry_import.batches where import_run_id=$1', [next.importRunId])
  form.delete('previewDigest')
  form.set('mode', 'preview')
  form.set('uiRunId', newRun.id)
  const fresh = await verifyImportedGridOwners(null, form)
  if ('error' in fresh) throw Error(fresh.error)
  form.set('mode', 'apply')
  form.set('previewDigest', fresh.previewDigest)
  expect(await verifyImportedGridOwners(null, form)).toMatchObject({ applied: true, eligible: 1 })
  await db.query(`insert into actor_registry_conflicts(company_id,actor_id,conflict_type,severity,status,title,message)
    select $1,platform_market_actor_id,'contact','blocking','acknowledged','Manuell spärr','Ej kontrollerad adress'
    from grid_owners where ediel_id='32682'`, [b.company])
  expect(await full()).toMatchObject({ gridOwnerRoutes: { opened: 1 } })
  expect((await db.query("select company_id from ediel_route_profiles where message_family='UTILTS' and receiver_ediel_id='32682'")).rows)
    .toEqual([{ company_id: a.company }])
  await db.query("update communication_routes set is_active=false where company_id=$1 and counterparty_ediel_id='32682' and route_scope='meter_values'", [a.company])
  expect(await full()).toMatchObject({ gridOwnerRoutes: { opened: 0 } })
  expect((await db.query("select company_id,is_active from communication_routes where counterparty_ediel_id='32682' and route_scope='meter_values'")).rows)
    .toEqual([{ company_id: a.company, is_active: false }])
  // Ett nät med PRODAT utan mottagarcertifikat ligger kvar för granskning.
  const unsigned = xml.replaceAll('32681', '32683').replace('5560011234', '5560011236')
    .replace('Vinterbergets', 'Sommarbergets').replace('UTILTS', 'PRODAT').replace('matning@', 'avtal@')
  const noCert = await importActorRegistryXml({ xml: unsigned, uploadedBy: APPROVER })
  const { rows: [last] } = await db.query<{ id: string }>('select ui_run_id id from gridex_registry_import.batches where import_run_id=$1', [noCert.importRunId])
  form.delete('previewDigest')
  form.set('mode', 'preview')
  form.set('uiRunId', last.id)
  expect(await verifyImportedGridOwners(null, form)).toMatchObject({
    applied: false, eligible: 0, blocked: 1, items: [{ edielId: '32683', reason: 'certificate' }],
  })
  expect((await db.query("select 1 from grid_owners where ediel_id='32683'")).rows).toEqual([])
  expect((await import('@/lib/ediel/security/expisoftCertificateDirectory')).fetchReceiverCertificatesFromExpisoft).not.toHaveBeenCalled()
  for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests']) {
    expect((await db.query('select 1 from ' + table)).rows, table).toEqual([])
  }
}, 300_000)

it('öppnar inga vägar om den sista kontrollen misslyckas eller saknar kvitto', async () => {
  const { finishVerifiedGridOwnerReadiness } = await import('@/lib/ediel/verifiedGridOwnerRoutes')
  const step = { ok: true, run_id: APPROVER }
  const blankSubaddresses = { ok: true, source: 'nightly_backfill', actor_id: null, routes_confirmed: 0,
    prodat_routes_confirmed: 0, utilts_routes_confirmed: 0, grid_owner_prodat_rows_updated: 0, grid_owner_utilts_rows_updated: 0 }
  const full = { ok: true, blankSubaddresses, backfill: step, autoSend: step, routeProfiles: { errors: [] },
    certificates: { ...step, external_certificate_lookup: { failed: 0 } } }
  io.calls.length = 0
  for (const change of [
    { blankSubaddresses: { ok: true } },
    { blankSubaddresses: { ...blankSubaddresses, skipped: true } },
    { blankSubaddresses: { ...blankSubaddresses, actor_id: APPROVER } },
    { blankSubaddresses: { ...blankSubaddresses, source: 'manual' } },
    { blankSubaddresses: { ...blankSubaddresses, routes_confirmed: -1 } },
    { backfill: { ...step, ok: false } }, { autoSend: { ok: true } },
    { certificates: { ...step, external_certificate_lookup: { failed: 1 } } },
    { routeProfiles: { errors: ['kontrollen är inte klar'] } },
  ]) {
    expect(await finishVerifiedGridOwnerReadiness({ ...full, ...change })).toMatchObject({
      ok: false, approvals: null, gridOwnerRoutes: null,
    })
  }
  expect(io.calls).toEqual([])
})
