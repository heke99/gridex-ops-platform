// r4456: TR.07, TR.09, TR.11, TR.12, TR.15, U-02, V55-BESLUT-UTILTS-SMIME
// Ett bolags stängda produktionsrutter prövas och öppnas på en administratörs order, mot hela databasschemat.
// Certifikatets egen kontroll och katalogen är ersatta: de har egna prov. Alla id och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown, resolve: vi.fn(), search: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => (io.client as { from: (t: string) => unknown }).from(table),
  rpc: (name: string, args: unknown) => (io.client as { rpc: (n: string, a: unknown) => unknown }).rpc(name, args) } }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async original => ({ ...await original<object>(), resolveOutboundRecipientCertificate: io.resolve }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.search }))

import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { openCompanyProductionRoutes } from '@/lib/ediel/productionRouteOpening'
import { loadProductionRouteOverview } from '@/lib/ediel/productionRouteOverview'
import { approveRouteProfileForProduction, evaluateRouteProfileProductionReadiness } from '@/lib/ediel/routeProfileProductionReadiness'
import { begin, CLIENT_A, CLIENT_B, EDIEL_ID, GRIDEX, PLATFORM_ADMIN, rollback, seed, SHARED_ADDRESS, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { CERTIFICATE, createQuarantineDatabase, NETWORK, NETWORK_ADDRESS, PROFILE, profileRow, registerVerifiedNetwork, ROUTE } from './helpers/quarantinedUtiltsRoutes'

import { prepareNetworkTransport } from './helpers/utiltsRouteTransportMigration'

let db: PGlite
const SETTING: Record<string, string> = { [GRIDEX]: uid(751), [CLIENT_A]: uid(752) }
const PRODAT = uid(761), PRODAT_ROUTE = uid(762), PRODAT_ADDRESS = 'prodat@motpart.example'
beforeAll(async () => {
  db = await createQuarantineDatabase(); await prepareNetworkTransport(db); await prepareServiceRole(db)
  await seed(db, Object.entries(SETTING).map(([company, id]) => `
    insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name,production_send_lock_enabled,first_production_send_approved)
      values ('${id}','${company}','production',true,'electricity_supplier','electricity_supplier','${EDIEL_ID[company]}','${EDIEL_ID[company]}','Bolag',true,true);
    update ediel_route_profiles set metadata=metadata||'{"sender_settings_id":"${id}","production_send_lock_status":"locked"}' where id='${PROFILE[company]}'`).join(';') + `;
    insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type,counterparty_ediel_id)
      values ('${PRODAT_ROUTE}','${GRIDEX}','Nät PRODAT',true,'supplier_switch','ediel_partner','production_ediel','${PRODAT_ADDRESS}','production','${NETWORK}');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,environment_type,route_name,message_family,message_code,sender_ediel_id,own_ediel_id,receiver_ediel_id,application_reference,encryption_mode,transport_type,is_active,is_enabled,tls_required,metadata)
      values ('${PRODAT}','${GRIDEX}','${PRODAT_ROUTE}','production','production','Nät PRODAT','PRODAT','Z03','54321','54321','${NETWORK}','23-DDQ-PRODAT','smime','smtp',true,true,true,'{"sender_settings_id":"${SETTING[GRIDEX]}"}')`)
}, 300_000)
afterAll(() => db?.close())
beforeEach(async () => {
  await begin(db)
  // Statements run inside the test's own transaction.
  const nested = { ...db, query: db.query.bind(db), transaction: async (run: (tx: unknown) => unknown) => {
    await db.exec('savepoint call; set local role service_role')
    try { const result = await run({ exec: async () => undefined, query: db.query.bind(db) }); await db.exec('reset role; release savepoint call'); return result }
    catch (error) { await db.exec('rollback to savepoint call; reset role'); throw error }
  } } as unknown as PGlite
  io.client = pgliteServiceClient(() => nested)
  io.search.mockReset().mockResolvedValue({ certificatesFound: 0 })
  io.resolve.mockReset().mockImplementation(async ({ companyId }: { companyId: string }) => ({ raw: { id: CERTIFICATE[companyId], owner_ediel_id: NETWORK, message_family: 'PRODAT', environment: 'production', status: 'active' }, fingerprintSha256: 'ab' }))
})
afterEach(() => rollback(db))
const open = (companyId: string, more: object = {}) => openCompanyProductionRoutes({ companyId, actorUserId: PLATFORM_ADMIN, ...more })
const row = async (id: string) => (await db.query<Record<string, unknown> & { metadata: Record<string, unknown> }>('select * from ediel_route_profiles where id=$1', [id])).rows[0]
const noCertificates = () => seed(db, 'delete from ediel_certificates')
const refused = () => io.resolve.mockRejectedValue(new Error('certificate_not_trusted'))

// The route consumer verifies the current actor and the actual UNB, including
// the difference between a represented supplier and the transport sender.
async function enableSupplierIdentity(company: string) {
  await seed(db, `
    insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
      values ('${company}','production','electricity',true,'2026-01-01');
    update tenant_actor_roles r set actor_id=i.actor_id from tenant_actor_identifiers i
     where i.company_id='${company}' and i.environment='production' and i.identifier_type='EdielId'
       and r.company_id=i.company_id and r.environment=i.environment and r.role_code='electricity_supplier'`)
}

const requestWire = (company: string, sender: string) => EdifactEnvelopeCodec.encode({
  sender, receiver: NETWORK, senderQualifier: 'ZZ', receiverQualifier: 'ZZ', environment: 'production',
  applicationReference: '23-DDQ-E66-T', interchangeReference: 'ROUTEE73', acknowledgementRequest: true,
  messages: [{ messageReference: 'M1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: [
    'BGM+E73::260+DOC+9', 'DTM+137:202609301200:203', `NAD+MS+${EDIEL_ID[company]}:SVK:260`,
    `NAD+MR+${NETWORK}:SVK:260`, 'IDE+24+OBJECT',
  ] }],
})

describe('a company with approved tests', () => {
  it('gets its UTILTS and PRODAT routes opened, and nothing is sent', async () => {
    const outcome = await open(GRIDEX)
    expect(outcome.remaining).toBe(0); expect(outcome.results.map(result => [result.messageFamily, result.opened, result.reasons])).toEqual([['UTILTS', true, []], ['PRODAT', true, []]])
    expect(await profileRow(db, GRIDEX)).toMatchObject({ is_enabled: true, is_production_ready: true, production_mode: 'live', application_reference: null, receiver_certificate_id: CERTIFICATE[GRIDEX], encryption_mode: 'smime' })
    expect(await row(PRODAT)).toMatchObject({ is_production_ready: true, production_mode: 'live', receiver_certificate_id: CERTIFICATE[GRIDEX] })
    expect((await db.query<{ n: number }>('select (select count(*) from ediel_messages)::int+(select count(*) from ediel_outbox)::int n')).rows[0].n).toBe(0)
    expect((await open(GRIDEX)).results).toEqual([])
  })
  it('the certificate is tested against the registered UTILTS address', async () => {
    await open(GRIDEX)
    expect(io.resolve).toHaveBeenCalledWith(expect.objectContaining({ companyId: GRIDEX, messageFamily: 'UTILTS', smtpTo: NETWORK_ADDRESS, receiverEdielId: NETWORK }))
  })
  it('an E73 on the opened route is ready for the outbox with the certificate registered as PRODAT, and nothing is sent', async () => {
    await enableSupplierIdentity(GRIDEX)
    const e73 = (company = GRIDEX, more: object = {}) => evaluateEdielRouteContract({ id: uid(790), direction: 'outbound', company_id: company, environment: 'production', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E73',
      communication_route_id: ROUTE[company], route_profile_id: PROFILE[company], sender_ediel_id: EDIEL_ID[company], receiver_ediel_id: NETWORK, receiver_email: NETWORK_ADDRESS, application_reference: '23-DDQ-E66-T',
      raw_payload: requestWire(company, EDIEL_ID[company]), ...more } as never)
    expect(await e73()).toMatchObject({ ok: false }); await open(GRIDEX)
    expect(await e73()).toMatchObject({ ok: true, blocker: null, certificateId: CERTIFICATE[GRIDEX], receiverEmail: NETWORK_ADDRESS })
    expect(await e73(GRIDEX, { receiver_email: PRODAT_ADDRESS })).toMatchObject({ ok: false, blocker: 'route_receiver_email_mismatch' })
    expect(await e73(CLIENT_A)).toMatchObject({ ok: false })
    await seed(db, `update ediel_certificates set message_type='Z01' where id='${CERTIFICATE[GRIDEX]}'`)
    expect(await e73()).toMatchObject({ ok: false, blocker: 'receiver_certificate_message_family_mismatch' })
    expect((await db.query<{ n: number }>('select (select count(*) from ediel_messages)::int+(select count(*) from ediel_outbox)::int n')).rows[0].n).toBe(0)
  })
  it('the company that owns the shared id and a client behind it use the same certificate and address, each on its own route', async () => {
    const SHARED = uid(740), COMPANIES = [GRIDEX, CLIENT_A]
    for (const company of COMPANIES) await enableSupplierIdentity(company)
    expect((await db.query('select company_id from tenant_counterparty_relations where company_id=$1', [GRIDEX])).rows).toEqual([])
    await seed(db, `delete from ediel_certificates where company_id='${CLIENT_A}'; update ediel_certificates set id='${SHARED}',company_id=null,scope='platform_shared' where company_id='${GRIDEX}'`)
    io.resolve.mockImplementation(async () => ({ raw: { id: SHARED, owner_ediel_id: NETWORK, message_family: 'PRODAT', environment: 'production', status: 'active' }, fingerprintSha256: 'ab' }))
    const e73 = (company: string, route: string, sender = '54321') => evaluateEdielRouteContract({ id: uid(791), direction: 'outbound', company_id: company, environment: 'production', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E73',
      communication_route_id: ROUTE[route], route_profile_id: PROFILE[route], sender_ediel_id: sender, receiver_ediel_id: NETWORK, receiver_email: NETWORK_ADDRESS, application_reference: '23-DDQ-E66-T',
      raw_payload: requestWire(company, sender) } as never)
    for (const company of COMPANIES) {
      expect((await open(company)).results.find(result => result.routeProfileId === PROFILE[company])).toMatchObject({ opened: true })
      expect(await profileRow(db, company)).toMatchObject({ company_id: company, sender_ediel_id: EDIEL_ID[company], receiver_certificate_id: SHARED, receiver_email: NETWORK_ADDRESS })
      // The transport agent's id is in UNB for both.
      expect(await e73(company, company)).toMatchObject({ ok: true, blocker: null, certificateId: SHARED, receiverEmail: NETWORK_ADDRESS })
    }
    expect(await e73(CLIENT_A, CLIENT_A, EDIEL_ID[CLIENT_A])).toMatchObject({ ok: false, blocker: 'route_sender_subaddress_mismatch' })
    expect(await e73(GRIDEX, CLIENT_A)).toMatchObject({ ok: false }); expect(await e73(CLIENT_A, GRIDEX)).toMatchObject({ ok: false })
    expect(await profileRow(db, CLIENT_B)).toMatchObject({ is_enabled: false })
  })
  it("another company's routes are not touched, also with the same transport agent", async () => {
    const before = [await profileRow(db, CLIENT_A), await profileRow(db, CLIENT_B)]; await open(GRIDEX)
    expect([await profileRow(db, CLIENT_A), await profileRow(db, CLIENT_B)]).toEqual(before)
  })
  it('what does not fit is counted and comes first the next time', async () => {
    refused()
    const first = await open(GRIDEX, { limit: 1 }); expect(first).toMatchObject({ remaining: 1 }); expect(first.results).toHaveLength(1)
  })
})

describe('a route that does not pass stays closed', () => {
  it('without an approved actor test', async () => {
    const [result] = (await open(CLIENT_B)).results
    expect(result).toMatchObject({ opened: false }); expect(result.reasons).toContain('Bolaget saknar ett godkänt aktörstest för mätvärden.')
    expect(await profileRow(db, CLIENT_B)).toMatchObject({ is_enabled: false })
  })
  it('when the sending lock of the company is on, whatever the route remembers', async () => {
    await seed(db, `update ediel_actor_settings set first_production_send_approved=false where id='${SETTING[GRIDEX]}'; update ediel_route_profiles set metadata=metadata||'{"production_send_lock_status":"approved"}' where company_id='${GRIDEX}'`)
    for (const result of (await open(GRIDEX)).results) expect(result).toMatchObject({ opened: false, reasons: ['Production send lock är inte godkänt.'] })
    expect(await row(PRODAT)).toMatchObject({ is_production_ready: false })
  })
  it("the setting of another company does not unlock it", async () => {
    await seed(db, `update ediel_route_profiles set metadata=metadata||'{"sender_settings_id":"${SETTING[CLIENT_A]}"}' where id='${PRODAT}'`)
    expect((await approveRouteProfileForProduction({ routeProfileId: PRODAT, actorUserId: PLATFORM_ADMIN })).blockers.map(blocker => blocker.code)).toContain('production_send_locked')
  })
  it("when its communication route belongs to another company", async () => {
    await seed(db, `update communication_routes set company_id='${CLIENT_A}' where id='${PRODAT_ROUTE}'`)
    expect((await approveRouteProfileForProduction({ routeProfileId: PRODAT, actorUserId: PLATFORM_ADMIN })).blockers.map(blocker => blocker.code)).toContain('communication_route_missing')
  })
  it('with a PRODAT reference on a UTILTS route', async () => {
    await open(GRIDEX); await seed(db, `update ediel_route_profiles set application_reference='23-DDQ-PRODAT' where id='${PROFILE[GRIDEX]}'`)
    expect((await approveRouteProfileForProduction({ routeProfileId: PROFILE[GRIDEX], actorUserId: PLATFORM_ADMIN })).blockers.map(blocker => blocker.code)).toEqual(['application_reference_not_for_utilts'])
  })
  it('a PRODAT route without a reference', async () => {
    await seed(db, `update ediel_route_profiles set application_reference=null where id='${PRODAT}'`)
    expect((await approveRouteProfileForProduction({ routeProfileId: PRODAT, actorUserId: PLATFORM_ADMIN })).blockers.map(blocker => blocker.code)).toEqual(['application_reference_missing'])
  })
  it('with a certificate that is not approved, and the administrator sees which receiver', async () => {
    refused()
    const { results } = await open(GRIDEX)
    for (const result of results) expect(result).toMatchObject({ opened: false, reasons: expect.arrayContaining(['Mottagarens certifikat finns men är inte prövat och godkänt för rutten.']) })
    expect(io.search).not.toHaveBeenCalled()
    const [company, ...others] = await loadProductionRouteOverview([{ id: GRIDEX, name: 'Bolag' }], PLATFORM_ADMIN)
    expect(others).toEqual([])
    expect(company).toMatchObject({ quarantined: 1, closed: 1, withoutCertificate: [{ receiverEdielId: NETWORK, families: expect.arrayContaining(['PRODAT', 'UTILTS']), reason: 'Mottagarens certifikat finns men är inte prövat och godkänt för rutten.' }] })
  })
})

describe('no certificate is registered', () => {
  beforeEach(async () => { await noCertificates(); refused() })
  it('the directory is asked, and a certificate that passes the check is used', async () => {
    io.search.mockImplementation(async () => {
      await seed(db, `insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,message_family,message_type)
        values ('${CERTIFICATE[GRIDEX]}','${GRIDEX}','ny','','company','production','outbound_recipient','encryption','${NETWORK}','active','2026-01-01',now()+interval '300 days','PRODAT','PRODAT') on conflict do nothing`)
      io.resolve.mockResolvedValue({ raw: { id: CERTIFICATE[GRIDEX], owner_ediel_id: NETWORK, message_family: 'PRODAT', environment: 'production', status: 'active' }, fingerprintSha256: 'ab' })
      return { certificatesFound: 1 }
    })
    expect((await open(GRIDEX)).results.every(result => result.opened)).toBe(true)
    expect(io.search).toHaveBeenCalledWith(expect.objectContaining({ companyId: GRIDEX, edielId: NETWORK, smtpEmail: NETWORK_ADDRESS }))
  })
  it('PRODAT is opened for TLS with an alarm when the directory has none. UTILTS stays closed', async () => {
    const { results } = await open(GRIDEX)
    expect(results.map(result => [result.messageFamily, result.opened])).toEqual([['UTILTS', false], ['PRODAT', true]])
    expect(await row(PRODAT)).toMatchObject({ is_production_ready: true, receiver_certificate_id: null, encryption_mode: 'smime', allow_unencrypted_production: false, metadata: { receiver_certificate_problem: 'missing' } })
    // The nightly check leaves it open without asking the directory.
    io.search.mockClear()
    expect(await evaluateRouteProfileProductionReadiness({ routeProfileId: PRODAT, applyFixes: true })).toMatchObject({ ready: true, warnings: [{ code: 'receiver_certificate_missing_tls_only' }] })
    expect(io.search).not.toHaveBeenCalled(); expect(await row(PRODAT)).toMatchObject({ is_production_ready: true })
  })
  it.each([['without TLS', 'tls_required=false'], ['that waits for a check', "transport_security_mode='needs_verification'"]])('a PRODAT route %s stays closed', async (_name, set) => {
    await seed(db, `update ediel_route_profiles set ${set} where id='${PRODAT}'`)
    expect((await open(GRIDEX)).results.find(result => result.messageFamily === 'PRODAT')).toMatchObject({ opened: false })
  })
  it('a directory that does not answer proves nothing: both stay closed', async () => {
    io.search.mockRejectedValue(new Error('timeout'))
    for (const result of (await open(GRIDEX)).results) expect(result).toMatchObject({ opened: false, reasons: expect.arrayContaining(['Certifikatkatalogen svarade inte. Försök igen om en timme.']) })
  })
})

it('a route that is ready gets a newly found certificate before the message is prepared', async () => {
  await noCertificates(); refused(); await open(GRIDEX)
  await seed(db, `insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_to) values ('${CERTIFICATE[GRIDEX]}','${GRIDEX}','ny','','company','production','outbound_recipient','encryption','${NETWORK}','active',now()+interval '300 days')`)
  io.resolve.mockResolvedValue({ raw: { id: CERTIFICATE[GRIDEX], owner_ediel_id: NETWORK, message_family: 'PRODAT', environment: 'production', status: 'active' }, fingerprintSha256: 'ab' })
  await evaluateRouteProfileProductionReadiness({ routeProfileId: PRODAT, applyFixes: false, approveProduction: false }); expect((await row(PRODAT)).receiver_certificate_id).toBeNull()
  expect(await evaluateRouteProfileProductionReadiness({ routeProfileId: PRODAT, searchDirectory: true })).toMatchObject({ ready: true })
  expect(await row(PRODAT)).toMatchObject({ receiver_certificate_id: CERTIFICATE[GRIDEX], is_production_ready: true })
})

describe('a quarantined grid-owner route', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries({
      EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465',
      EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_USER: SHARED_ADDRESS, EDIEL_SMTP_PASS: 'synthetic',
    })) vi.stubEnv(name, value)
  })
  afterEach(() => { vi.unstubAllEnvs() })

  it('refuses to open with another SMTP account even when the sender address matches', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
      values ('${CLIENT_A}','production','electricity',true,'2026-01-01')`)
    vi.stubEnv('EDIEL_SMTP_USER', 'another@example.invalid')
    const { results } = await open(CLIENT_A)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ routeProfileId: PROFILE[CLIENT_A], opened: false,
      reasons: ['Kontrollera SMTP-kontot för bolagets Ediel-brevlåda.'] })
    expect((await profileRow(db, CLIENT_A)).is_production_ready).not.toBe(true)
    expect(io.resolve).not.toHaveBeenCalled()
    expect(io.search).not.toHaveBeenCalled()
    expect((await db.query('select from ediel_outbox')).rows).toEqual([])
  })
  it('never asks the certificate directory for the network, even without a recipient certificate', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
      values ('${CLIENT_A}','production','electricity',true,'2026-01-01')`)
    refused()
    const { results } = await open(CLIENT_A)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ routeProfileId: PROFILE[CLIENT_A], opened: true, reasons: [] })
    expect(await profileRow(db, CLIENT_A)).toMatchObject({ company_id: CLIENT_A, sender_ediel_id: EDIEL_ID[CLIENT_A],
      is_production_ready: true, tls_required: true, encryption_mode: 'none', certificate_required: false, receiver_certificate_id: null })
    expect(io.resolve).not.toHaveBeenCalled()
    expect(io.search).not.toHaveBeenCalled()
    expect((await db.query('select from ediel_outbox')).rows).toEqual([])
  })
  it('keeps a route with a mismatched EL binding closed without attempting S/MIME', async () => {
    await registerVerifiedNetwork(db, CLIENT_A)
    await seed(db, `update communication_routes set grid_owner_id=null where id='${ROUTE[CLIENT_A]}'`)
    const { results } = await open(CLIENT_A)
    expect(results[0]).toMatchObject({ routeProfileId: PROFILE[CLIENT_A], opened: false })
    expect((await profileRow(db, CLIENT_A)).is_enabled).toBe(false)
    expect(io.resolve).not.toHaveBeenCalled()
    expect(io.search).not.toHaveBeenCalled()
  })
})
