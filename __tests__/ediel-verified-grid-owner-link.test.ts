import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { importPlatformActorsAction, verifyPlatformActorForCustomerFlowAction } from '@/app/admin/ediel/actors/actions'
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { resolveOrCreateGridOwnerForIntake } from '@/app/admin/customers/actions.part-1'
import { listIntakeGridOwners } from '@/lib/grid-owners/intakeGridOwners'
import { intakeGridOwnerEdielId, normalizeGridOwnerIdToOps } from '@/lib/grid-owners/platformGridOwnerResolver'
import { confirmSafeBlankRouteSubaddresses, runActorReadinessBackfill } from '@/lib/ediel/operations/actorAutoReadiness'
import { runGridOwnerReadinessCompletion, runGridOwnerVerificationBackfill } from '@/lib/grid-owners/verification'
import { registerOwnerRecoveryCases } from './helpers/verifiedGridOwnerRecovery'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { APPROVER, seed } from './helpers/newBusinessGateDatabase'
import { AGENT_CLIENTS, BUILD, FINGERPRINT, createProductionActivationDatabase, prepareAgentClients } from './helpers/productionActivationDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const graph = vi.hoisted(() => vi.fn())
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({
  ...await original<Record<string, unknown>>(), onboardCustomerGraph: graph,
}))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: vi.fn() }))

const port = vi.hoisted(() => ({ client: null as ReturnType<typeof pgliteServiceClient> | null, guard: vi.fn(), audit: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: port.guard,
  requireCompanyOperationalActionAccess: async (companyId: string) => ({ companyId, userId: admin }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: port.audit, logUsageEvent: port.audit }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  // Syntetisk verifierad katalogläsning utan träff. Ett läsfel stoppar hela öppningssteget.
  fetchReceiverCertificatesFromExpisoft: async () => ({ fetchedFromLdap: true, throttled: false, certificatesFound: 0, certificates: [] }),
}))

let db: PGlite, next = 96000
const admin = randomUUID(), customer = randomUUID()
const verify = (actor: string) => {
  const form = new FormData()
  form.set('actorId', actor)
  return verifyPlatformActorForCustomerFlowAction(form)
}
const owners = async (id: string) => (await db.query<Record<string, unknown>>(
  'select * from grid_owners where ediel_id=$1 order by company_id nulls first,id', [id])).rows
const recalculate = async (actor: string, id: string) => {
  const result = await port.client!.rpc('gridex_recalculate_actor_readiness', { p_platform_market_actor_id: actor })
  expect(result.error).toBeNull()
  return (await owners(id))[0]
}
const updateGlobalGroup = async (id: string) => db.query(`update grid_owners g
  set duplicate_count=v.duplicate_count,duplicate_group_key=v.duplicate_key from gridex_grid_owner_duplicate_v v
  where g.id=v.grid_owner_id and g.company_id is null and g.ediel_id=$1`, [id])
const intake = (id: string, companyId: string = customer) => resolveOrCreateGridOwnerForIntake({
  formData: new FormData(), selectedGridOwnerId: id, companyId, actorUserId: admin,
})
async function checkIntake(owner: string, company: string, expected: string | null) {
  const match = (await listIntakeGridOwners(company, admin)).find(candidate => candidate.id === owner)
  const submitted = await intake(owner, company)
  const normalized = await normalizeGridOwnerIdToOps({ companyId: company, gridOwnerId: owner })
  const network = await intakeGridOwnerEdielId(company, owner)
  expect.soft(match ? Object.keys(match).sort() : null, 'vallista').toEqual(expected ? ['id', 'name'] : null)
  expect.soft(submitted.gridOwnerId, 'inlämnat val').toBe(expected ? owner : null)
  expect.soft(normalized.opsGridOwnerId, 'bindning till kund').toBe(expected ? owner : null)
  expect.soft(network, 'nät till avtal').toBe(expected)
}

const nightCheck = async (actor: string, id: string) => {
  const result = await port.client!.rpc('gridex_confirm_safe_blank_route_subaddresses', {
    p_source: 'nightly_backfill', p_actor_id: actor, p_apply_auto_send: false,
  })
  expect(result.error).toBeNull()
  return (await owners(id))[0]
}

async function imported(input: { family?: string; sync?: boolean; certificate?: boolean; role?: string; market?: string; extra?: boolean; agent?: string; addUtilts?: boolean } = {}) {
  const id = String(++next), org = `55555${id}`, family = input.family ?? 'PRODAT'
  const path = (address: string, type = family) => `<EDIFACTDetails Type="${type}"><PartyId>${id}</PartyId><InterchangePartyId>${input.agent ?? id}</InterchangePartyId>
      ${type === 'PRODAT' ? '<SubAddress>ABC</SubAddress>' : ''}
      <CommunicationAddress Type="SMTP">${address}</CommunicationAddress>
    </EDIFACTDetails>`
  const xml = `<CompanyListMessage><Market Code="${input.market ?? 'EL'}" CountryCode="SE"><Company>
    <Name>Provnät ${id}</Name><Key Type="EdielId">${id}</Key><Key Type="OrgNo">${org}</Key><Role>${input.role ?? 'Netowner'}</Role>
    ${path(`inbox${id}@nat.test`)}${input.extra ? path(`alternativ${id}@nat.test`) : ''}${input.addUtilts ? path(`utilts${id}@nat.test`, 'UTILTS') : ''}</Company></Market></CompanyListMessage>`
  const form = new FormData()
  form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
  form.set('importMode', 'apply')
  form.set('confirmApply', 'IMPORTERA')
  if (input.sync !== false) form.set('syncGridOwners', 'on')
  await importPlatformActorsAction(form)
  const { actor, route } = (await db.query<{ actor: string; route: string }>(
    'select actor_id as actor, id as route from platform_actor_routes where party_id=$1', [id])).rows[0]
  if (input.certificate !== false) await db.query(`insert into platform_actor_certificates
    (actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
    values ($1,$2,'encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov')`, [actor, id])
  port.audit.mockClear()
  return { actor, route, id, org }
}

describe('Plattformens verifiering av nya nätägare', () => {
  beforeAll(async () => {
    for (const [k,v] of Object.entries(BUILD)) vi.stubEnv(k,v)
    db = await createProductionActivationDatabase()
    await prepareAgentClients(db)
    await applyPendingMigrations(db, '20270120679091')
    port.client = pgliteServiceClient(() => db)
    await db.exec(`insert into auth.users(id,email) values ('${admin}','admin@prov.test');
      insert into public.user_profiles(id,email,full_name,user_status) values ('${admin}','admin@prov.test','Prov','active');
      insert into public.admin_users(user_id,role,is_active) values ('${admin}','super_admin',true);`)
    await seed(db, `insert into public.companies(id,name) values ('${customer}','Provbolag');`)
  }, 180_000)
  beforeEach(() => { port.guard.mockResolvedValue({ userId: admin }) })
  afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })

  it('nattens kontroller håller B spärrat medan A får rätt verifierad väg', async () => {
    const [a, b] = AGENT_CLIENTS
    const { actor, id, route } = await imported({ addUtilts: true })
    await verify(actor)
    const owner = String((await owners(id))[0].id)
    for (const { company } of [a, b]) {
      await seed(db, `delete from ediel_agt_readiness where company_id='${company}';
        delete from ediel_route_profiles where environment='production' and company_id='${company}';
        update companies set ediel_primary_production_route_profile_id=null where id='${company}'`)
      const digest = (await db.query<{ digest: string }>("select public.ediel_production_attestation_view_v1($1,$2)->>'digest' digest", [APPROVER, company])).rows[0].digest
      await db.query("select public.ediel_attest_production_v1($1,$2,$3,$4,'{}','{}',null)", [APPROVER, company, ['supplier|PRODAT'], `v2:${digest}`])
    }
    const candidates = async (company: string) => {
      const result = await port.client!.rpc('ediel_verified_grid_owner_routes_v1', {
        p_company_id: company, p_actor_user_id: APPROVER, p_capability_fingerprint: FINGERPRINT, p_limit: 50,
      })
      expect(result.error).toBeNull()
      return (result.data as { targets: { registry: string }[] }).targets.map(target => target.registry)
    }
    const overnight = async () => {
      expect(await confirmSafeBlankRouteSubaddresses('nightly_backfill', null, false)).toMatchObject({ ok: true })
      expect(await runActorReadinessBackfill('nightly_backfill')).toMatchObject({ ok: true })
      expect((await port.client!.rpc('gridex_refresh_actor_certificate_statuses', { p_run_type: 'certificate_refresh' })).error).toBeNull()
      expect((await port.client!.rpc('gridex_apply_actor_auto_send_readiness')).error).toBeNull()
      await nightCheck(actor, id)
      return (await db.query(`select v.readiness_status,v.auto_send_allowed from platform_actor_send_readiness_v v
        where v.route_id=$1`, [route])).rows[0]
    }
    await db.query("insert into actor_registry_conflicts(company_id,actor_id,conflict_type,title,message) values ($1,$2,'manual','Prov','Prov')", [b.company, actor])
    expect(await overnight()).toEqual({ readiness_status: 'ready_for_auto_send', auto_send_allowed: true })
    expect(await candidates(a.company)).toEqual([route])
    await checkIntake(owner, a.company, id)
    await checkIntake(owner, b.company, null)
    expect(await candidates(b.company)).toEqual([])
    expect((await intake(owner, a.company)).gridOwnerId).toBe(owner)
    expect((await intake(owner, b.company)).gridOwnerId).toBeNull()
    await db.query("update platform_actor_certificates set ediel_id='99980' where actor_id=$1", [actor])
    expect(await overnight()).toMatchObject({ auto_send_allowed: false })
    expect(await candidates(a.company)).toEqual([])
    expect((await intake(owner, a.company)).gridOwnerId).toBeNull()
    await db.query("update platform_actor_certificates set ediel_id=$2 where actor_id=$1", [actor, id])
    await db.query("update platform_market_actors set match_status='needs_review' where id=$1", [actor])
    expect(await overnight()).toMatchObject({ auto_send_allowed: false })
    expect(await candidates(a.company)).toEqual([])
    expect(await candidates(b.company)).toEqual([])
    expect((await intake(owner, a.company)).gridOwnerId).toBeNull()
    expect((await db.query('select id from ediel_messages union all select id from ediel_outbox union all select id from outbound_requests')).rows).toEqual([])
  }, 60_000)

  it('nattens ordinarie aktörskontroll återkallar inte kravet på ny nätägarverifiering', async () => {
    const owner = await imported({ addUtilts: true }), route = await imported(), identity = await imported()
    const pending = await imported(), supplier = await imported({ role: 'supplier' })
    for (const { actor } of [owner, route, identity]) await verify(actor)
    await db.query("update platform_market_actors set match_status='needs_review' where id=$1", [owner.actor])
    await db.query("update platform_actor_routes set is_verified=false,status='needs_review' where actor_id=$1", [route.actor])
    await db.query("update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", [identity.actor])
    for (const { actor, id } of [owner, route, identity]) {
      expect(await recalculate(actor, id)).toMatchObject({ verified_for_customer_flow: false })
    }
    expect(await runActorReadinessBackfill('nightly_backfill')).toMatchObject({ ok: true })
    expect(await confirmSafeBlankRouteSubaddresses('nightly_backfill', null, false)).toMatchObject({ ok: true })
    for (const { id } of [owner, route, identity, pending]) {
      const [row] = await owners(id)
      expect.soft(row).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false, utilts_ready_for_metering_flow: false })
      expect.soft((await intake(String(row.id))).gridOwnerId).toBeNull()
    }
    expect.soft((await db.query('select match_status from platform_market_actors where id=$1', [owner.actor])).rows)
      .toEqual([{ match_status: 'needs_review' }])
    expect.soft((await db.query('select auto_send_allowed from platform_actor_routes where actor_id=$1', [owner.actor])).rows)
      .toEqual([{ auto_send_allowed: false }, { auto_send_allowed: false }])
    expect.soft((await db.query('select is_verified from platform_actor_routes where actor_id in ($1,$2)', [pending.actor, route.actor])).rows)
      .toEqual([{ is_verified: false }, { is_verified: false }])
    expect.soft((await db.query("select is_verified from platform_actor_identifiers where actor_id=$1 and identifier_type='EdielId'", [identity.actor])).rows)
      .toEqual([{ is_verified: false }])
    expect((await db.query('select match_status from platform_market_actors where id=$1', [supplier.actor])).rows)
      .toEqual([{ match_status: 'verified' }])
  }, 30_000)

  it('manuell komplettering och bakgrundskontroll släpper aldrig en spärrad nätägare till kundintaget', async () => {
    const blocked = []
    for (const sql of [
      "update grid_owners set country='NO' where platform_market_actor_id=$1",
      "update grid_owners set actor_registry_status='blocked' where platform_market_actor_id=$1",
      "update platform_market_actors set not_seen_in_latest_import=true where id=$1",
      "insert into actor_registry_conflicts(grid_owner_id,conflict_type,title,message) select id,'manual','Prov','Prov' from grid_owners where platform_market_actor_id=$1",
      "insert into grid_owner_verification_reviews(grid_owner_id,issue_type,severity) select id,'needs_route','blocking' from grid_owners where platform_market_actor_id=$1",
    ]) {
      const { id, actor } = await imported({ addUtilts: true })
      await verify(actor)
      await db.query(sql, [actor])
      expect(await recalculate(actor, id)).toMatchObject({ verified_for_customer_flow: false, utilts_ready_for_metering_flow: false })
      blocked.push(id)
    }
    for (const check of [runGridOwnerReadinessCompletion, runGridOwnerVerificationBackfill]) {
      expect(await check('manual')).toMatchObject({ ok: true })
      for (const id of blocked) {
        const [row] = await owners(id)
        expect.soft(row, id).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false,
          prodat_ready_for_customer_flow: false, utilts_ready_for_metering_flow: false })
        expect.soft((await intake(String(row.id))).gridOwnerId, id).toBeNull()
      }
    }
  }, 30_000)

  it('manuell kontroll bevarar redan godkänd UTILTS och en privat nätägarrad helt oförändrad', async () => {
    const { id, actor } = await imported({ family: 'UTILTS' })
    await verify(actor)
    await db.query("insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id) values ($1,$2,'Lokalt',$3,$3)", [customer, actor, id])
    const tenant = (await owners(id))[1]
    expect(await runGridOwnerReadinessCompletion('manual')).toMatchObject({ ok: true })
    expect((await owners(id))[1]).toEqual(tenant)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, utilts_ready_for_metering_flow: true, manual_review_required: false })
  }, 30_000)

  it.each([
    ['actor_id', 'open'], ['actor_id', 'acknowledged'], ['grid_owner_id', 'open'], ['grid_owner_id', 'acknowledged'],
  ])('en bolagskonflikt på %s stoppar bara det berörda bolaget, %s', async (target, status) => {
    const { id, actor } = await imported({ addUtilts: true }), other = randomUUID()
    await verify(actor)
    const owner = String((await owners(id))[0].id)
    await seed(db, `insert into companies(id,name) values ('${other}','Bolag B')`)
    await db.query(`insert into actor_registry_conflicts(company_id,${target},conflict_type,title,message,status)
      values ($1,$2,'manual','Prov','Prov',$3)`, [other, target === 'actor_id' ? actor : owner, status])
    expect.soft(await recalculate(actor, id)).toMatchObject({ verified_for_customer_flow: true, supplier_switch_ready: true,
      utilts_ready_for_metering_flow: true, verification_reasons: [] })
    await checkIntake(owner, customer, id)
    await checkIntake(owner, other, null)
    expect.soft((await intake(owner)).gridOwnerId).toBe(owner)
    expect.soft((await intake(owner, other)).gridOwnerId).toBeNull()
    await verify(actor)
    expect(await runGridOwnerReadinessCompletion('manual')).toMatchObject({ ok: true })
    expect((await intake(owner)).gridOwnerId).toBe(owner)
    expect((await intake(owner, other)).gridOwnerId).toBeNull()
    expect((await db.query('select company_id,status from actor_registry_conflicts where company_id=$1', [other])).rows)
      .toEqual([{ company_id: other, status }])
  }, 30_000)

  it('låter inte ett bolag gå runt sin egen spärr via en gemensam nätägarrad', async () => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    const owner = String((await owners(id))[0].id), [a, b] = AGENT_CLIENTS
    await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason)
      values ($1,$2,'Lokalt',$3,$3,true,'Manuellt spärrad')`, [b.company, actor, id])
    await updateGlobalGroup(id)
    const local = (await owners(id))[1]
    await recalculate(actor, id)
    expect(await runGridOwnerReadinessCompletion('manual')).toMatchObject({ ok: true })
    expect(await confirmSafeBlankRouteSubaddresses('nightly_backfill', null, false)).toMatchObject({ ok: true })
    expect(await runActorReadinessBackfill('nightly_backfill')).toMatchObject({ ok: true })
    expect((await port.client!.rpc('gridex_apply_actor_auto_send_readiness')).error).toBeNull()
    await nightCheck(actor, id)
    await checkIntake(owner, a.company, id)
    await checkIntake(owner, b.company, null)
    expect((await owners(id))[1]).toEqual(local)
    await db.query("update grid_owners set platform_market_actor_id=null where id=$1", [local.id])
    await checkIntake(owner, b.company, null)
    await checkIntake(owner, a.company, id)
  }, 30_000)

  it('direkt kundintag utan mätpunkt sparar varken spärrat lokalt id eller dess globala ersättare', async () => {
    const { id, actor } = await imported()
    await verify(actor)
    const [a, b] = AGENT_CLIENTS
    await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason)
      values ($1,$2,'Lokalt',$3,$3,true,'Manuellt spärrad')`, [b.company, actor, id])
    const [shared, local] = await owners(id)
    graph.mockRejectedValue(Error('Kommandot granskat före skrivning'))
    const check = async (companyId: string, gridOwnerId: unknown, expected: unknown, meterPointId?: string) => {
      graph.mockClear()
      await expect(createCustomerGraph({ companyId, actorUserId: admin, customerType: 'private', firstName: 'Prov', lastName: 'Person',
        email: 'syntet@example.test', country: 'SE', street: 'Provgatan 7', gridOwnerId, meterPointId, siteType: 'consumption',
        optionalFeeLines: [], contractStatus: 'draft', contractTypeOverride: null } as never))
        .rejects.toThrow('Kommandot granskat före skrivning')
      expect(graph).toHaveBeenCalledTimes(1)
      const command = graph.mock.calls[0][0]
      expect.soft(command).toMatchObject({ company_id: companyId, site: { grid_owner_id: expected },
        metering_point: meterPointId ? { grid_owner_id: expected } : null })
      if (meterPointId) expect.soft(command.metering_point.grid_owner_ediel_id).toBe(expected ? id : undefined)
    }
    await check(b.company, local.id, null)
    await check(b.company, shared.id, null)
    await check(a.company, null, null)
    await check(a.company, shared.id, shared.id)
    await check(b.company, local.id, null, '735999888000000017')
    await check(a.company, shared.id, shared.id, '735999888000000017')
  }, 30_000)

  it('knyter den importerade raden och släpper bara den första granskningen', async () => {
    const { id, actor, route } = await imported()
    const [before] = await owners(id)
    expect(before).toMatchObject({ company_id: null, platform_market_actor_id: null, manual_review_required: true, verified_for_customer_flow: false })
    await verify(actor)
    expect(await owners(id)).toEqual([expect.objectContaining({ id: before.id, company_id: null, platform_market_actor_id: actor,
      manual_review_required: false, manual_review_reason: null, verified_for_customer_flow: true, actor_registry_status: 'verified' })])
    expect((await db.query('select is_verified,auto_send_allowed from platform_actor_routes where id=$1', [route])).rows)
      .toEqual([{ is_verified: true, auto_send_allowed: false }])
  })

  it.each([true, false])('håller kundens privata rad oförändrad även efter ny verifiering, synk %s', async sync => {
    const { id, actor } = await imported({ sync })
    await db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason,notes)
      values ($1,'Lokalt namn',$2,$2,true,'Fortfarande spärrad','Ska vara kvar')`, [customer, id])
    const tenant = (await owners(id)).find(g => g.company_id === customer)
    await verify(actor)
    const [linked, unchanged] = await owners(id)
    expect(unchanged).toEqual(tenant)
    expect(linked).toMatchObject({ company_id: null, environment: 'production', platform_market_actor_id: actor, ediel_id: id })
    await verify(actor)
    expect((await owners(id)).map(g => g.id)).toEqual([linked.id, tenant!.id])
    expect((await owners(id))[1]).toEqual(tenant)
  })

  it('kräver bekräftad tom subadress för UTILTS och påverkas inte av utgånget PRODAT-certifikat', async () => {
    const { id, actor, route } = await imported({ family: 'UTILTS' })
    await verify(actor)
    expect((await db.query(`select subaddress,metadata->>'subaddress_status' as status,auto_send_allowed from platform_actor_routes where id=$1`, [route])).rows)
      .toEqual([{ subaddress: null, status: 'not_required_confirmed', auto_send_allowed: false }])
    expect((await owners(id))[0]).toMatchObject({ platform_market_actor_id: actor, manual_review_required: false, verified_for_customer_flow: false })
    expect((await db.query('select can_use_for_utilts,can_start_supplier_switch from actor_readiness_status where platform_market_actor_id=$1', [actor])).rows)
      .toEqual([{ can_use_for_utilts: true, can_start_supplier_switch: false }])
    const owner = String((await owners(id))[0].id)
    await checkIntake(owner, customer, id)
    await db.query("update grid_owners set utilts_ready_for_metering_flow=false where id=$1", [owner])
    await checkIntake(owner, customer, null)
    await db.query("update grid_owners set utilts_ready_for_metering_flow=true where id=$1", [owner])
    await db.query("update platform_actor_certificates set valid_to=now()-interval '1 hour' where actor_id=$1", [actor])
    await checkIntake(owner, customer, id)
  }, 30_000)

  it('tillåter UTILTS utan mottagarcertifikat och lämnar PRODAT och automatisk sändning stängda', async () => {
    const { id, actor, route } = await imported({ family: 'UTILTS', certificate: false })
    await verify(actor)
    expect((await owners(id))[0]).toMatchObject({ utilts_ready_for_metering_flow: true,
      prodat_ready_for_customer_flow: false, supplier_switch_ready: false })
    expect((await db.query('select is_verified,auto_send_allowed from platform_actor_routes where id=$1', [route])).rows)
      .toEqual([{ is_verified: true, auto_send_allowed: false }])
  })

  it('rullar tillbaka både aktör, väg och nätägare utan certifikat för PRODAT', async () => {
    const { id, actor, route } = await imported({ family: 'PRODAT', certificate: false })
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_not_ready' })
    expect(await owners(id)).toEqual(before)
    expect((await db.query('select match_status,verified_by from platform_market_actors where id=$1', [actor])).rows)
      .toEqual([{ match_status: 'strong_suggestion', verified_by: null }])
    expect((await db.query('select status,is_verified,auto_send_allowed from platform_actor_routes where id=$1', [route])).rows)
      .toEqual([{ status: 'needs_review', is_verified: false, auto_send_allowed: false }])
    expect(port.audit).not.toHaveBeenCalled()
  })

  it.each([
    ['manuell granskning', "manual_review_reason='Vänta på kontroll'"],
    ['saknad orsak', 'manual_review_reason=null'],
    ['manuellt skapad', "source='manual'"],
    ['avstängd', 'is_active=false'],
    ['spärrad', "lifecycle_status='blocked'"],
    ['spärrad i aktörsregistret', "actor_registry_status='blocked',manual_review_required=false,manual_review_reason=null"],
    ['utesluten', 'excluded_from_electricity_scope=true'],
    ['ej längre aktuell', 'not_seen_in_latest_import=true'],
    ['avvikande organisationsnummer', "organization_number='5555555554'"],
    ['fel e-post', "communication_email='annan@annan.test'"],
    ['fel subadress', "default_prodat_subaddress='DEF'"],
    ['fel aktör', "platform_market_actor_id=(select id from platform_market_actors where id<>$2 limit 1)"],
    ['fel Ediel-id', "ediel_id='99989',platform_market_actor_id=$2"],
  ])('lämnar ägare och verifiering orörda vid %s', async (_, patch) => {
    const { id, actor } = await imported()
    const [{ id: row }] = await owners(id)
    if (patch.includes('select id')) await db.exec("insert into platform_market_actors(name) values ('Annat provnät')")
    await db.query(`update grid_owners set ${patch} where id=$1`, patch.includes('$2') ? [row, actor] : [row])
    const before = (await db.query('select * from grid_owners where id=$1', [row])).rows
    await expect(verify(actor)).rejects.toMatchObject({ message: expect.stringMatching(/^ediel_registry_grid_owner_/) })
    expect((await db.query('select * from grid_owners where id=$1', [row])).rows).toEqual(before)
    expect((await db.query('select verified_by from platform_market_actors where id=$1', [actor])).rows).toEqual([{ verified_by: null }])
    expect(port.audit).not.toHaveBeenCalled()
  })

  it.each([
    ['ej verifierad identitet', "update platform_actor_identifiers set is_verified=false where actor_id=$1"],
    ['utgången väg', 'update platform_actor_routes set valid_to=current_date-1 where actor_id=$1'],
    ['spärrad väg', "update platform_actor_routes set status='blocked' where actor_id=$1"],
    ['ändrad adress', "update platform_actor_routes set communication_address='annan@nat.test' where actor_id=$1"],
    ['utgånget certifikat', "update platform_actor_certificates set valid_to=now()-interval '1 hour' where actor_id=$1"],
    ['framtida certifikat', "update platform_actor_certificates set valid_from=now()+interval '1 hour' where actor_id=$1"],
    ['inaktuell aktör', 'update platform_market_actors set not_seen_in_latest_import=true where id=$1'],
    ['spärrad aktör', "update platform_market_actors set status='blocked' where id=$1"],
    ['manuell granskning av ägare', "insert into grid_owner_verification_reviews(platform_market_actor_id,issue_type,severity) values ($1,'manual','blocking')"],
    ['blockerande importgranskning', "insert into platform_actor_import_issues(actor_id,issue_type,severity) values ($1,'ambiguous_match','blocking')"],
    ['öppen konflikt', "insert into actor_registry_conflicts(actor_id,conflict_type,title,message) values ($1,'pending','Prov','Prov')"],
  ])('behåller nätägarens spärr vid %s', async (_, sql) => {
    const { id, actor } = await imported()
    await db.query(sql, [actor])
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: expect.stringMatching(/^ediel_registry_/) })
    expect(await owners(id)).toEqual(before)
    expect(port.audit).not.toHaveBeenCalled()
  })

  it('vägrar två globala träffar utan att röra någon av dem', async () => {
    const { id, actor } = await imported()
    await db.query(`insert into grid_owners(name,owner_code,ediel_id) values ('Samma id',$1,$1)`, [id])
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_ambiguous' })
    expect(await owners(id)).toEqual(before)
  })

  it.each(['PRODAT', 'UTILTS'])('bevarar unik äldre %s även när dubblettvyn räknar den egna raden', async family => {
    const { id, actor } = await imported({ family })
    await verify(actor)
    const expected = { actor_registry_status: 'verified', manual_review_required: false, supplier_switch_ready: family === 'PRODAT',
      verified_for_customer_flow: family === 'PRODAT', utilts_ready_for_metering_flow: family === 'UTILTS' }
    expect(await recalculate(actor, id)).toMatchObject({ ...expected, duplicate_count: 0 })
    await db.query(`update grid_owners g set duplicate_count=v.duplicate_count,duplicate_group_key=v.duplicate_key,
      verification_metadata='{}' from gridex_grid_owner_duplicate_v v where g.id=v.grid_owner_id and g.ediel_id=$1`, [id])
    expect((await owners(id))[0]).toMatchObject({ duplicate_count: 1, duplicate_group_key: `ediel:${id}` })
    await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required)
      values ($1,$2,'Lokalt',$3,$3,true)`, [customer, actor, id])
    const local = (await owners(id))[1]
    expect(await recalculate(actor, id)).toMatchObject(expected)
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ ...expected, duplicate_count: 1, duplicate_group_key: `ediel:${id}` })
    expect((await owners(id))[1]).toEqual(local)
    await updateGlobalGroup(id)
    const counted = { ...expected, duplicate_count: 2, duplicate_group_key: `ediel:${id}` }
    expect(await recalculate(actor, id)).toMatchObject(counted)
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject(counted)
    expect((await owners(id))[1]).toEqual(local)
  })

  it('godtar en global och två separata lokala rader utan att kopiera deras kontakter eller spärrar', async () => {
    const { id, actor } = await imported({ addUtilts: true })
    const second = randomUUID()
    await seed(db, `insert into public.companies(id,name) values ('${second}','Annat provbolag')`)
    await db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id,manual_review_required,communication_email)
      values ($1,'Lokalt',$3,$3,true,'lokalt@kund.test'),($2,'Annat',$3,$3,false,'annat@kund.test')`, [customer, second, id])
    await updateGlobalGroup(id)
    const local = (await owners(id)).slice(1)
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ duplicate_count: 3, duplicate_group_key: `ediel:${id}`,
      supplier_switch_ready: true, utilts_ready_for_metering_flow: true, communication_email: `inbox${id}@nat.test` })
    expect((await owners(id)).slice(1)).toEqual(local)
  })

  it.each([
    ['fel grupp', "duplicate_group_key='ediel:90000'"],
    ['saknad grupp', 'duplicate_group_key=null'],
    ['inaktuell räknare', 'duplicate_count=3'],
    ['fel orgnummer', "organization_number='5555555554'"],
    ['annan PRODAT-adress', "communication_email='fel@nat.test'"],
  ])('låter inte en privat rad dölja globalt fel, %s', async (_, patch) => {
    const { id, actor } = await imported()
    await verify(actor)
    await db.query("insert into grid_owners(company_id,name,owner_code,ediel_id) values ($1,'Lokal',$2,$2)", [customer, id])
    await updateGlobalGroup(id)
    await db.query(`update grid_owners set ${patch} where company_id is null and ediel_id=$1`, [id])
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: expect.stringMatching(/^ediel_registry_grid_owner_(binding|contact)_conflict$/) })
    expect(await owners(id)).toEqual(before)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, verified_for_customer_flow: false })
    expect((await owners(id))[1]).toEqual(before[1])
  })

  it.each(['global', 'lokal'])('stoppar tvetydig grupp med ytterligare %s rad även efter omräkning', async scope => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id)
      values ($1,'Lokalt',$3,$3),($2,'Konkurrerande',$3,$3)`, [customer, scope === 'lokal' ? customer : null, id])
    await updateGlobalGroup(id)
    const before = await owners(id)
    expect(before[0]).toMatchObject({ duplicate_count: 3, duplicate_group_key: `ediel:${id}` })
    await expect(verify(actor)).rejects.toMatchObject({ message: scope === 'lokal'
      ? 'ediel_registry_grid_owner_binding_conflict' : 'ediel_registry_grid_owner_ambiguous' })
    expect(await owners(id)).toEqual(before)
    await recalculate(actor, id)
    expect((await owners(id)).find(g => g.platform_market_actor_id === actor)).toMatchObject({
      supplier_switch_ready: false, utilts_ready_for_metering_flow: false })
    expect((await owners(id)).filter(g => g.company_id)).toEqual(before.filter(g => g.company_id))
  })

  it.each([
    ['fel grupp', "duplicate_count=1,duplicate_group_key='ediel:90000'"],
    ['okänd grupp', 'duplicate_count=1,duplicate_group_key=null'],
    ['flera poster', "duplicate_count=2,duplicate_group_key='ediel:'||ediel_id"],
  ])('stoppar både verifiering och omräkning vid tvetydigt dubblettunderlag, %s', async (_, patch) => {
    const { actor, id } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query(`update grid_owners set ${patch} where ediel_id=$1`, [id])
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_binding_conflict' })
    expect(await owners(id)).toEqual(before)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, utilts_ready_for_metering_flow: false })
  })

  it.each([0, 1])('kontrollerar även en senare global träff när den sparade räknaren är %s', async count => {
    const { actor, id } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query("update grid_owners set duplicate_count=$2,duplicate_group_key='ediel:'||ediel_id where ediel_id=$1", [id, count])
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: true, utilts_ready_for_metering_flow: true })
    await db.query(`insert into grid_owners(name,owner_code,ediel_id) values ('Konkurrerande nät',$1,' '||$1||' ')`, [id])
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_ambiguous' })
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, utilts_ready_for_metering_flow: false })
  })

  it('tomma äldre kontaktfält förutsätter fortfarande godkänd väg och bekräftad tom subadress', async () => {
    const { actor, id } = await imported({ addUtilts: true })
    await db.query(`update grid_owners set communication_email='',default_prodat_subaddress='  ',default_utilts_subaddress='' where ediel_id=$1`, [id])
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: true, utilts_ready_for_metering_flow: true,
      communication_email: '', default_prodat_subaddress: '  ', default_utilts_subaddress: '' })
    await db.query("update platform_actor_routes set metadata=metadata-'subaddress_status' where actor_id=$1 and message_family='UTILTS'", [actor])
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: true, utilts_ready_for_metering_flow: false })
    await db.query("update grid_owners set default_utilts_subaddress='XYZ' where ediel_id=$1", [id])
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_contact_conflict' })
  })

  it('låter äldre PRODAT-uppgifter stå orörda vid verifiering av enbart UTILTS', async () => {
    const { actor, id } = await imported({ family: 'UTILTS' })
    await verify(actor)
    await db.query(`update grid_owners set actor_registry_status='under_review',duplicate_count=1,duplicate_group_key='ediel:'||ediel_id,
      manual_review_required=true,manual_review_reason='missing_prodat_route',communication_email='tidigare@nat.test',
      default_prodat_subaddress='GAM',verification_metadata=jsonb_build_object('o6_4_role_aware_readiness_at',now(),
      'manual_review_required',true,'manual_review_reason','missing_prodat_route') where ediel_id=$1`, [id])
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, verified_for_customer_flow: false,
      utilts_ready_for_metering_flow: true, manual_review_required: false, communication_email: 'tidigare@nat.test', default_prodat_subaddress: 'GAM' })
  })

  it('en äldre UTILTS-subadress ger ingen sådan behörighet vid verifiering av enbart PRODAT', async () => {
    const { actor, id } = await imported()
    await db.query("update grid_owners set default_utilts_subaddress='GAM' where ediel_id=$1", [id])
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: true, verified_for_customer_flow: true,
      utilts_ready_for_metering_flow: false, default_utilts_subaddress: 'GAM' })
  })

  it('kopierar inte en spärrad PRODAT-adress till en ny ägare med bara godkänd UTILTS', async () => {
    const { actor, id } = await imported({ addUtilts: true, sync: false })
    await db.query("update platform_actor_routes set status='blocked' where actor_id=$1 and message_family='PRODAT'", [actor])
    await verify(actor)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, verified_for_customer_flow: false,
      utilts_ready_for_metering_flow: true, default_prodat_subaddress: null, communication_email: null })
  })

  it.each([{ agent: '94444' }, { extra: true }])('godtar inte ombud eller konkurrerande väg %o', async input => {
    const { id, actor } = await imported(input)
    const before = await owners(id)
    await expect(verify(actor)).rejects.toMatchObject({ message: expect.stringMatching(/^ediel_registry_grid_owner_/) })
    expect(await owners(id)).toEqual(before)
  })

  it('kräver verklig EL-källa med rätt roll, inte en lokalt tillagd roll', async () => {
    const { id, actor } = await imported({ role: 'supplier' })
    await db.query("insert into platform_actor_roles(actor_id,actor_role) values ($1,'grid_owner')", [actor])
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_identity_required' })
    expect(await owners(id)).toEqual([])
  })

  it('ger aldrig en gasaktör en global EL-koppling', async () => {
    const { id, actor } = await imported({ market: 'GAS' })
    await db.query("update platform_actor_roles set is_active=true where actor_id=$1", [actor])
    await expect(verify(actor)).rejects.toMatchObject({ message: 'ediel_registry_grid_owner_identity_required' })
    expect(await owners(id)).toEqual([])
  })

  it('behåller det gamla anropet för leverantörer och enskild väg, men stoppar gammal oskyddad nätägarsynk', async () => {
    const { id, actor, route } = await imported({ sync: false })
    await db.query(`insert into grid_owners(company_id,name,owner_code,ediel_id) values ($1,'Lokalt namn',$2,$2)`, [customer, id])
    const before = await owners(id)
    const old = (routeId: string | null) => port.client!.rpc('ediel_verify_registry_el_actor_v1',
      { p_actor_user_id: admin, p_actor_id: actor, p_route_id: routeId })
    expect((await old(null)).error?.message).toBe('ediel_registry_grid_owner_atomic_action_required')
    expect((await old(route)).data).toMatchObject({ actorId: actor, routeIds: [route], autoSendAllowed: false })
    expect(await owners(id)).toEqual(before)
    const supplier = await imported({ role: 'supplier' })
    await verify(supplier.actor)
    expect((await db.query('select company_id,platform_market_actor_id from electricity_suppliers where ediel_id=$1', [supplier.id])).rows)
      .toEqual([{ company_id: null, platform_market_actor_id: supplier.actor }])
    expect(await owners(supplier.id)).toEqual([])
  })

  it('låter kontrollerad PRODAT gå före en UTILTS som fortfarande väntar på bekräftelse', async () => {
    const { id, actor } = await imported({ addUtilts: true })
    await db.query("update platform_actor_routes set status='blocked' where actor_id=$1 and message_family='UTILTS'", [actor])
    await verify(actor)
    expect((await owners(id))[0]).toMatchObject({ platform_market_actor_id: actor, manual_review_required: false, verified_for_customer_flow: true })
    expect((await db.query('select message_family,is_verified,auto_send_allowed from platform_actor_routes where actor_id=$1 order by message_family', [actor])).rows)
      .toEqual([{ message_family: 'PRODAT', is_verified: true, auto_send_allowed: false },
        { message_family: 'UTILTS', is_verified: false, auto_send_allowed: false }])
  })

  it('tillåter enbart UTILTS om PRODAT har stoppats manuellt', async () => {
    const { id, actor } = await imported({ addUtilts: true })
    await db.query("update platform_actor_routes set status='blocked' where actor_id=$1 and message_family='PRODAT'", [actor])
    await verify(actor)
    expect((await owners(id))[0]).toMatchObject({ platform_market_actor_id: actor, manual_review_required: false, verified_for_customer_flow: false })
    expect((await db.query('select message_family,status,is_verified,auto_send_allowed from platform_actor_routes where actor_id=$1 order by message_family', [actor])).rows)
      .toEqual([{ message_family: 'PRODAT', status: 'blocked', is_verified: false, auto_send_allowed: false },
        { message_family: 'UTILTS', status: 'active', is_verified: true, auto_send_allowed: false }])
  })

  it.each([
    ['fel land för nätägaren', "update grid_owners set country='NO' where platform_market_actor_id=$1"],
    ['fel land för aktören', "update platform_market_actors set country_code='NO' where id=$1"],
    ['båda i fel land', `with changed as (update platform_market_actors set country_code='NO' where id=$1)
      update grid_owners set country='NO' where platform_market_actor_id=$1`],
    ['fel registrerat organisationsnummer', "update platform_actor_identifiers set identifier_value='5555555552' where actor_id=$1 and identifier_type='OrgNo'"],
    ['tvetydigt Ediel-id', "insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value) values ($1,'ediel_id','00002')"],
    ['öppen spärr på nätägaren', `insert into actor_registry_conflicts(grid_owner_id,conflict_type,title,message)
      select id,'manual','Prov','Prov' from grid_owners where platform_market_actor_id=$1`],
    ['kvitterad spärr på nätägaren', `insert into actor_registry_conflicts(grid_owner_id,conflict_type,title,message,status)
      select id,'manual','Prov','Prov','acknowledged' from grid_owners where platform_market_actor_id=$1`],
    ['kvitterad spärr på aktören', `insert into actor_registry_conflicts(actor_id,conflict_type,title,message,status)
      values ($1,'manual','Prov','Prov','acknowledged')`],
  ])('låter varken verifiering, omräkning eller nattjobb godkänna kundintag vid %s', async (_, patch) => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    const owner = String((await owners(id))[0].id)
    expect(await intake(owner)).toEqual({ gridOwnerId: owner, warnings: [] })
    expect((await db.query(patch, [actor])).affectedRows).toBe(1)
    await checkIntake(owner, customer, null)
    await db.query(`update grid_owners set actor_registry_status='under_review',verified_for_customer_flow=false,
      supplier_switch_ready=false,prodat_ready_for_customer_flow=false,utilts_ready_for_metering_flow=false where id=$1`, [owner])
    await expect(verify(actor)).rejects.toMatchObject({ message: expect.stringMatching(/^ediel_registry_/) })
    const blocked = { verified_for_customer_flow: false, supplier_switch_ready: false, prodat_ready_for_customer_flow: false,
      utilts_ready_for_metering_flow: false, actor_registry_status: 'under_review' }
    expect(await recalculate(actor, id)).toMatchObject(blocked)
    expect((await intake(owner)).gridOwnerId).toBeNull()
    expect(await nightCheck(actor, id)).toMatchObject(blocked)
    expect((await intake(owner)).gridOwnerId).toBeNull()
  })

  it.each([
    ['återkallad aktörsverifiering', "update platform_market_actors set match_status='needs_review' where id=$1"],
    ['ogiltigt format på väglistan', `update grid_owners set verification_metadata=jsonb_build_object('verified_registry_routes',
      (select jsonb_object_agg(id::text,true) from platform_actor_routes where actor_id=$1)) where platform_market_actor_id=$1`],
    ['ny identitet utan stöd i originalet', `with actor as (update platform_market_actors set org_number='5555555551' where id=$1),
      ids as (update platform_actor_identifiers set identifier_value='5555555551' where actor_id=$1 and identifier_type='OrgNo')
      update grid_owners set org_number='5555555551',organization_number='5555555551' where platform_market_actor_id=$1`],
  ])('tar bort tidigare klartecken vid %s', async (_, patch) => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    expect((await db.query(patch, [actor])).affectedRows).toBe(1)
    expect(await recalculate(actor, id)).toMatchObject({ supplier_switch_ready: false, verified_for_customer_flow: false,
      utilts_ready_for_metering_flow: false, actor_registry_status: 'under_review' })
  })

  it.each([
    { market: 'GAS' }, { sourceTargetConflict: true }, { representation_requires_mandate: true }, { blank_subaddress_requires_review: true },
  ])('återkallar enbart vägen med ändrad uppgift %o', async metadata => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query("update platform_actor_routes set metadata=metadata||$2::jsonb where actor_id=$1 and message_family='PRODAT'", [actor, JSON.stringify(metadata)])
    const blocked = { supplier_switch_ready: false, verified_for_customer_flow: false, utilts_ready_for_metering_flow: true }
    expect(await recalculate(actor, id)).toMatchObject(blocked)
    expect(await nightCheck(actor, id)).toMatchObject(blocked)
  })

  it('bevarar äldre giltiga vägar utan registermarknad och skiljer privata anmärkningar från globala spärrar', async () => {
    const actor = randomUUID(), id = String(++next), owner = randomUUID()
    await db.exec(`insert into platform_market_actors(id,name,match_status,org_number)
        values ('${actor}','Äldre nät','verified','555555-5553');
      insert into platform_actor_roles(actor_id,actor_role) values ('${actor}','grid_owner');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
        values ('${actor}','EdielId','${id}',true),('${actor}','OrgNo','5555555553',true);
      insert into grid_owners(id,platform_market_actor_id,name,owner_code,ediel_id,org_number,actor_registry_status,verified_for_customer_flow)
        values ('${owner}','${actor}','Äldre nät','${id}','${id}','5555555553','verified',true);
      insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
        values ('${actor}','${id}','encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov');
      insert into platform_actor_routes(actor_id,message_family,subaddress,communication_type,communication_address,party_id,
        interchange_party_id,is_verified,auto_send_allowed,status,metadata)
        values ('${actor}','PRODAT','ABC','SMTP','tidigare@nat.test','${id}','${id}',true,true,'active','{}'),
          ('${actor}','UTILTS',null,'SMTP','tidigare@nat.test','${id}','${id}',true,false,'active','{"subaddress_status":"not_required_confirmed"}');
      insert into actor_registry_conflicts(company_id,grid_owner_id,conflict_type,title,message)
        values ('${customer}','${owner}','manual','Prov','Prov');`)
    await updateGlobalGroup(id)
    const approved = { supplier_switch_ready: true, verified_for_customer_flow: true, utilts_ready_for_metering_flow: true }
    expect(await recalculate(actor, id)).toMatchObject(approved)
    expect(await nightCheck(actor, id)).toMatchObject(approved)
    await checkIntake(owner, AGENT_CLIENTS[0].company, id)
    await checkIntake(owner, customer, null)
    const agent = AGENT_CLIENTS[0].company
    expect((await db.query('select * from gridex_ediel_readiness.verified_grid_owner_switch_targets_v1($1,$2)', [agent, owner])).rows).toEqual([])
    await db.query("update grid_owners set org_number='5555555554' where id=$1", [owner])
    await checkIntake(owner, agent, null)
    await db.query("update grid_owners set org_number='5555555553' where id=$1", [owner])
    await db.query("insert into grid_owners(name,owner_code) values ('Äldre nät AB',$1)", [id + 'b'])
    await checkIntake(owner, agent, null)
    await db.query("delete from grid_owners where owner_code=$1", [id + 'b'])
    await checkIntake(owner, agent, id)
    expect((await db.query('select registry_market,auto_send_allowed from platform_actor_routes where actor_id=$1 order by message_family', [actor])).rows)
      .toEqual([{ registry_market: null, auto_send_allowed: true }, { registry_market: null, auto_send_allowed: false }])
  }, 30_000)

  it('låter inte äldre flaggor gå före ny leverantörsroll, GAS eller utelämnad testaktör i XML', async () => {
    const actors = []
    for (const [market, role] of [['EL', 'supplier'], ['GAS', 'Netowner'], ['EL', 'SystemSupplier']]) {
      const actor = randomUUID(), id = String(++next), owner = randomUUID(), org = `55555${id}`
      await db.exec(`insert into platform_market_actors(id,name,match_status,org_number)
          values ('${actor}','Nät ${id}','verified','${org}');
        insert into platform_actor_roles(actor_id,actor_role) values ('${actor}','grid_owner');
        insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
          values ('${actor}','EdielId','${id}',true),('${actor}','OrgNo','${org}',true);
        insert into grid_owners(id,platform_market_actor_id,name,owner_code,ediel_id,org_number,actor_registry_status,verified_for_customer_flow)
          values ('${owner}','${actor}','Nät ${id}','${id}','${id}','${org}','verified',true);
        insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
          values ('${actor}','${id}','encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov');
        insert into platform_actor_routes(actor_id,message_family,subaddress,communication_type,communication_address,party_id,
          interchange_party_id,is_verified,auto_send_allowed,status,metadata)
          values ('${actor}','PRODAT','ABC','SMTP','tidigare@nat.test','${id}','${id}',true,true,'active','{}');`)
      expect(await recalculate(actor, id)).toMatchObject({ verified_for_customer_flow: true })
      await checkIntake(owner, customer, id)
      actors.push({ actor, id, owner, market, role, org })
    }
    const xml = `<CompanyListMessage>${actors.map(({ market, role, id, org }) => `<Market Code="${market}" CountryCode="SE">
      <Company><Name>Nät ${id}</Name><Key Type="EdielId">${id}</Key><Key Type="OrgNo">${org}</Key><Role>${role}</Role>
        <EDIFACTDetails Type="PRODAT"><PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId>
          <SubAddress>ABC</SubAddress><CommunicationAddress Type="SMTP">ny@nat.test</CommunicationAddress>
        </EDIFACTDetails></Company></Market>`).join('')}</CompanyListMessage>`
    const form = new FormData()
    form.set('actorImportFile', new File([xml], 'companies.xml', { type: 'application/xml' }))
    form.set('importMode', 'apply')
    form.set('confirmApply', 'IMPORTERA')
    for (let replay = 0; replay < 2; replay++) {
      await importPlatformActorsAction(form)
      for (const { owner } of actors) await checkIntake(owner, customer, null)
    }
  }, 30_000)

  it.each(['', ' '])('utan avtryck %j stängs PRODAT medan verifierad UTILTS står kvar', async fingerprint => {
    const { id, actor } = await imported({ addUtilts: true })
    await verify(actor)
    await db.query('update platform_actor_certificates set fingerprint_sha256=$2 where actor_id=$1', [actor, fingerprint])
    const expected = { verified_for_customer_flow: false, supplier_switch_ready: false, prodat_ready_for_customer_flow: false,
      utilts_ready_for_metering_flow: true, actor_registry_status: 'verified' }
    expect(await recalculate(actor, id)).toMatchObject(expected)
    expect(await nightCheck(actor, id)).toMatchObject(expected)
    for (const check of [runGridOwnerReadinessCompletion, runGridOwnerVerificationBackfill]) {
      expect(await check('manual')).toMatchObject({ ok: true })
      expect((await owners(id))[0]).toMatchObject(expected)
    }
  }, 30_000)

  it('nattens kontroll bevarar separat UTILTS, manuella spärrar och kundens egna uppgifter', async () => {
    const { id, actor } = await imported({ family: 'UTILTS' })
    await verify(actor)
    await db.query(`insert into grid_owners(company_id,platform_market_actor_id,name,owner_code,ediel_id,manual_review_required,manual_review_reason)
      values ($1,$2,'Lokalt',$3,$3,true,'Manuellt spärrad')`, [customer, actor, id])
    const tenant = (await owners(id))[1]
    const nightly = async () => {
      const result = await port.client!.rpc('gridex_confirm_safe_blank_route_subaddresses', {
        p_source: 'nightly_backfill', p_actor_id: null, p_apply_auto_send: false,
      })
      expect(result.error).toBeNull()
      const [global, local] = await owners(id)
      expect(local).toEqual(tenant)
      return global
    }
    expect(await nightly()).toMatchObject({ manual_review_required: false, manual_review_reason: null, utilts_ready_for_metering_flow: true, supplier_switch_ready: false })
    await db.query("update platform_actor_certificates set status='expired' where actor_id=$1", [actor])
    expect(await nightly()).toMatchObject({ utilts_ready_for_metering_flow: true, supplier_switch_ready: false })
    await db.query("update platform_actor_certificates set status='valid' where actor_id=$1", [actor])
    expect(await nightly()).toMatchObject({ manual_review_required: false, utilts_ready_for_metering_flow: true })
    await db.query("update grid_owners set manual_review_required=true,manual_review_reason='Pausa alla vägar' where platform_market_actor_id=$1 and company_id is null", [actor])
    expect(await nightly()).toMatchObject({ manual_review_required: true, manual_review_reason: 'Pausa alla vägar', utilts_ready_for_metering_flow: false })
  })

  it('återställer en teknisk markering från tidigare drift när rätt väg åter är kontrollerad', async () => {
    const { id, actor } = await imported()
    await verify(actor)
    const check = async () => {
      const result = await port.client!.rpc('gridex_recalculate_actor_readiness', { p_platform_market_actor_id: actor })
      expect(result.error).toBeNull()
      return (await owners(id))[0]
    }
    await db.query("update grid_owners set verification_metadata='{}' where platform_market_actor_id=$1", [actor])
    await db.query("update platform_actor_routes set status='blocked' where actor_id=$1", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false, manual_review_required: true, manual_review_reason: 'missing_prodat_route' })
    await db.query("update platform_actor_routes set status='active' where actor_id=$1", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: true, supplier_switch_ready: true, manual_review_required: false, manual_review_reason: null })
    await db.query("update grid_owners set manual_review_required=true,manual_review_reason='Vänta på handläggare' where platform_market_actor_id=$1", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false, manual_review_required: true, manual_review_reason: 'Vänta på handläggare' })
  })

  it('skyddar saknad global rad med skrivlås och ger en enda koppling vid två verifieringsförsök', async () => {
    const { id, actor } = await imported({ sync: false })
    await db.exec(`create function pg_temp.confirm_owner_lock() returns trigger language plpgsql as $$
      begin
       if not exists(select from pg_locks where coalesce(pid,0)=pg_backend_pid() and relation=tg_relid
         and mode='ShareRowExclusiveLock' and granted) then raise exception 'missing_grid_owner_write_lock';end if;
       return new;
      end $$;
      create trigger confirm_owner_lock before insert or update on public.grid_owners for each row execute function pg_temp.confirm_owner_lock()`)
    try {
      await Promise.all([verify(actor), verify(actor)])
      expect(await owners(id)).toHaveLength(1)
      expect((await owners(id))[0]).toMatchObject({ platform_market_actor_id: actor })
    } finally { await db.exec('drop trigger confirm_owner_lock on public.grid_owners') }
  })

  it('bevarar ett redan tillåtet utskick och ändrar inte andra aktörers kontroll', async () => {
    const { id, actor, route } = await imported()
    const prior = await port.client!.rpc('ediel_verify_registry_el_actor_v1',
      { p_actor_user_id: admin, p_actor_id: actor, p_route_id: route })
    expect(prior.error).toBeNull()
    await db.query('update platform_actor_routes set auto_send_allowed=true where id=$1', [route])
    const before = (await db.query('select * from platform_actor_routes where id=$1', [route])).rows
    await verify(actor)
    expect((await owners(id))[0]).toMatchObject({ platform_market_actor_id: actor, manual_review_required: false })
    expect((await db.query('select * from platform_actor_routes where id=$1', [route])).rows).toEqual(before)
  })

  it('återkallar teknisk beredskap när ett tidigare bevis har upphört att gälla', async () => {
    const { id, actor } = await imported()
    await verify(actor)
    const check = async () => {
      const result = await port.client!.rpc('gridex_recalculate_actor_readiness', { p_platform_market_actor_id: actor })
      expect(result.error).toBeNull()
      return (await owners(id))[0]
    }
    await db.query("update platform_actor_certificates set valid_from=now()+interval '1 hour' where actor_id=$1", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false })
    await db.query("update platform_actor_certificates set valid_from=now()-interval '1 hour' where actor_id=$1", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: true, supplier_switch_ready: true })
    await db.query("update platform_actor_identifiers set is_verified=false where actor_id=$1 and identifier_type='EdielId'", [actor])
    expect(await check()).toMatchObject({ verified_for_customer_flow: false, supplier_switch_ready: false })
  })

  it('släpper bara igenom plattformsadmin via service_role', async () => {
    const { id, actor } = await imported()
    const before = await owners(id)
    const grants = await db.query(`select rolname from pg_roles where rolname in ('service_role','anon','authenticated')
      and has_function_privilege(oid,'public.ediel_verify_registry_grid_owner_v1(uuid,uuid)','execute')`)
    expect(grants.rows).toEqual([{ rolname: 'service_role' }])
    port.guard.mockResolvedValueOnce({ userId: randomUUID() })
    await expect(verify(actor)).rejects.toMatchObject({ code: '42501' })
    expect(await owners(id)).toEqual(before)
  })

  registerOwnerRecoveryCases({ database: () => db, imported, verify, owners })
})
