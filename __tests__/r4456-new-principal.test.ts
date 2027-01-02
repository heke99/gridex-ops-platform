// r4456: NY.53, NY.58, NY.63, NY.68, PB.03
import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyActorTestMigrations } from './helpers/pendingMigrations'
import { APPROVER, GRIDEX, PLATFORM_ADMIN, REGISTRAR, approve, register, saveSystem, seed, uid } from './helpers/newBusinessGateDatabase'
import { A, B, BRP, GRID } from './helpers/registeredSupplyBasisFixture'
import { io, own, environment, guide, setup, settings, prerequisites, activateTenant } from './helpers/onboardingJourney'

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.user } } }) } }),
}))
vi.mock('@/lib/tenant/scope', async load => ({
  ...await load<typeof import('@/lib/tenant/scope')>(), requireOperationalCompanyId: async () => io.companyId,
}))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({
  provisionCompanyInvitation: () => { throw Error('Inga inbjudningar i detta prov') },
}))

type Fields = Record<string, string | string[] | File>
const form = (fields: Fields) => {
  const values = new FormData()
  for (const [k,v] of Object.entries(fields)) for (const item of [v].flat()) values.append(k, item)
  return values
}
async function submit(action: (values: FormData) => Promise<unknown>, fields: Fields) {
  try {
    await action(form(fields))
  } catch (error) {
    const url = (error as { url?: string }).url
    if (!url) throw error
    return new URL(url, 'https://offline.invalid').searchParams
  }
  throw Error('Omdirigeringen saknas')
}

const supplier = '40003', legalActor = uid(941)
async function createPrincipal(db: PGlite) {
  const { createCompanyAction } = await import('@/app/admin/companies/actions')
  const create = (name: string) => createCompanyAction({ ok: false, message: '' }, form({
    name, org_number: '999993-1232', primary_contact_email: 'kontakt@nytt.example.invalid',
  }))
  expect((await create('')).ok).toBe(false)
  const result = await create('Nytt provbolag')
  expect(result.ok, result.message).toBe(true)
  const [created] = (await db.query<{ id: string; status: string }>(
    "select id,status from companies where slug='nytt-provbolag' and primary_contact_email='kontakt@nytt.example.invalid'")).rows
  expect(created.status).toBe('onboarding')
  const company = created.id
  // Externa aktörsregistret och två redan inloggade handläggare.
  await seed(db, `
    insert into platform_market_actors(id,name,status,match_status) values ('${legalActor}','Ny aktör','active','verified');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${legalActor}','EdielId','${supplier}',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${legalActor}','electricity_supplier',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      select '${company}',user_id,membership_role,status,is_active,accepted_at from company_memberships where company_id='${A.company}';
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select user_id,'${company}',permission_id,permission_key,effect,status,is_active from user_permissions where company_id='${A.company}'`)
  return company
}

async function setupAgent(db: PGlite, company_id: string) {
  const { saveAgentSetting, onboardSupplierAction } = await import('@/app/admin/ediel/ny-elhandlare/actions')
  expect((await submit(saveAgentSetting, { environment, ediel_id: own.supplier })).get('agentSaved')).toBe('1')
  const form = { company_id, environment, valid_from: '2026-01-19', actor_id: legalActor, path: 'new', roles: 'electricity_supplier' }
  expect(await guide(company_id)).toContain('Registrera bolagets eget Ediel-id')
  expect((await submit(onboardSupplierAction, { ...form, intent: 'prepare' })).get('error')).toBe('identity')
  const profile = await pgliteServiceClient(() => db).rpc('canonical_save_ediel_actor_profile', { p_command: {
    company_id, company_name: 'Nytt provbolag', production_ediel_id: supplier,
    actor_role: 'supplier', actor_user_id: REGISTRAR, idempotency_key: 'prov-profil',
  } })
  expect(profile.error).toBeNull()
  expect((await submit(onboardSupplierAction, { ...form, intent: 'save' })).get('saved')).toBe('1')
  expect(await guide(company_id)).toContain('2026-01-19')
  expect((await submit(onboardSupplierAction, { ...form, intent: 'prepare' })).get('prepared')).toBe('1')
  const [link] = (await db.query<{ id: string; is_enabled: boolean }>(`
    select id,is_enabled from tenant_counterparty_relations where company_id=$1 and environment='production'
    and relation_type='ediel_transport_agent' and counterparty_actor_id=$2`, [company_id, own.legalActor])).rows
  expect(link.is_enabled).toBe(false)
  const scope = { company_id, relation_id: link.id }
  const agent = await import('@/app/admin/ediel/ombud/actions')
  const enable = () => submit(agent.setTransportAgentStatusAction, { ...scope, enabled: 'true', reason: 'Verifierade provuppgifter' })
  expect((await enable()).get('status')).not.toBe('ok')
  const save = async (action: (form: FormData) => Promise<unknown>, values: Fields) => {
    const result = await submit(action, { ...scope, ...values })
    expect(result.get('status'), result.get('message') ?? action.name).toBe('ok')
  }
  await save(agent.saveTransportAgentAgreementAction, {
    edi_agreement_reference: 'Nytt avtal', edi_agreement_signed_on: '2026-01-02',
    mandate_roles: 'electricity_supplier', mandate_scope: 'Elhandel',
  })
  await save(agent.saveAgentMandateAction, { processing_reference: 'Biträde', mandate_functions: 'Registrera byten' })
  await save(agent.saveStartNoticeAction, { notice_on: '2026-01-05' })
  await save(agent.saveEvidenceAction, {
    scope: 'agent', agent_edi_reference: 'Ombud', agent_edi_signed_on: '2026-01-02',
    svk_approval_reference: 'Beslut', svk_approved_on: '2026-01-02',
  })
  await save(agent.saveEvidenceAction, {
    scope: 'company', notice_reference: 'Anmälan', assignment_reference: 'Uppdrag',
    assignment_signed_on: '2026-01-02', processing_signed_on: '2026-01-02',
  })
  expect((await enable()).get('status')).not.toBe('ok')
  return enable
}

async function reviewAreas(company_id: string) {
  const { saveAreasAction } = await import('@/app/admin/ediel/ny-elhandlare/area-actions')
  const { areasReady } = await import('@/app/admin/ediel/ny-elhandlare/areas')
  const { registerCompanyBrpAction, reviewCompanyBrpAction } = await import('@/app/admin/ediel/signed-brp-declarations/actions')
  const { listCompanyBrp } = await import('@/lib/ediel/production/brpRegister')
  expect((await submit(saveAreasAction, { company_id, environment, codes: GRID.area })).get('saved')).toBe('1')
  expect(await guide(company_id, 'Balansansvar')).toContain('gridAreaCode=' + GRID.area)
  io.companyId = company_id
  io.user = A.registrar
  const fields = {
    expectedCompanyId: company_id, environment, gridAreaCode: GRID.area, direction: 'both',
    dsoEdielId: GRID.ediel, brpEdielId: BRP.ediel, validFrom: '2026-01-19',
    sourceReference: 'Provintyg', sourceVersion: '1', source: new File(['Provintyg för båda riktningarna'], 'prov.txt', { type: 'text/plain' }),
  }
  const saved = await submit(registerCompanyBrpAction, fields)
  expect(saved.get('ok'), saved.toString()).toBe('registered')
  expect((await submit(registerCompanyBrpAction, fields)).get('ok')).toBe('existing')
  const rows = await listCompanyBrp({ companyId: company_id, actorUserId: io.user })
  expect(rows.map(r => r.direction).sort()).toEqual(['consumption', 'production'])
  expect(rows.every(r => r.status === 'registered' && r.brpEdielId === BRP.ediel && r.environment === environment)).toBe(true)
  expect(await areasReady(company_id, environment)).toBe(false)
  expect((await submit(reviewCompanyBrpAction, {
    registrationId: rows[0].registrationId, sourceSha256: '0'.repeat(64), decision: 'approve', reason: 'Fel underlag',
  })).get('error')).toBe('company_brp_review_invalid')
  expect(await areasReady(company_id, environment)).toBe(false)
  const review = ({ registrationId, sourceSha256 }: typeof rows[number]) =>
    submit(reviewCompanyBrpAction, { registrationId, sourceSha256, decision: 'approve', reason: 'Underlag kontrollerat' })
  // En behörig person räcker, även den som registrerade uppgiften.
  expect((await review(rows[0])).get('ok')).toBe('approved')
  io.user = A.reviewer
  expect(await areasReady(company_id, environment)).toBe(false)
  expect((await review(rows[0])).get('error')).toBe('company_brp_already_reviewed')
  expect((await review(rows[1])).get('ok')).toBe('approved')
  expect(await areasReady(company_id, environment)).toBe(true)
  expect(await areasReady(company_id, 'test')).toBe(false)
  for (const other of [A, B]) expect(await listCompanyBrp({ companyId: other.company, actorUserId: other.registrar })).toEqual([])
  io.user = REGISTRAR
}

it('ansluter ett nytt uppdragsbolag från bolagsformuläret till godkända PRODAT och UTILTS', async () => {
  const db = io.db = await createFullCanonicalDatabase()
  await applyActorTestMigrations(db)
  const original = own.supplier
  try {
    own.supplier = '51001'
    io.user = REGISTRAR
    await setup(db)
    const company = await createPrincipal(db)
    const enable = await setupAgent(db, company)
    await reviewAreas(company)
    expect((await enable()).get('status')).toBe('ok')
    await settings(db, company)
    await prerequisites(db, { company, supplier, legalActor })
    const { createProductionRouteFromWizardAction } = await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')
    const routes = () => submit(createProductionRouteFromWizardAction, {
      company_id: company, message_family: ['PRODAT', 'UTILTS'], from_onboarding: 'true',
    })
    io.user = PLATFORM_ADMIN
    expect((await routes()).get('status')).not.toBe('created')
    io.user = REGISTRAR
    const result = await routes()
    expect(result.get('status'), result.get('message') ?? '').toBe('created')
    const route = (await db.query<{ id: string }>(`select id from ediel_route_profiles
      where company_id=$1 and message_family='PRODAT' and environment='production'`, [company])).rows[0]
    const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
    const press = () => submit(approveCompanyProductionAction, {
      company_id: company, capability: 'supplier|PRODAT|Z03', route_profile_id: route.id,
    })
    expect((await press()).get('status')).not.toBe('live')
    for (const family of ['PRODAT', 'UTILTS']) {
      await saveSystem(db, family)
      const change = {
        legalEdielId: supplier, unbEdielId: own.supplier, transportAgentEdielId: own.supplier,
        evidenceReference: 'prov/' + family,
      }
      await expect(register(db, company, { family, change: { ...change, legalEdielId: own.supplier } }))
        .rejects.toThrow('ediel_portal_evidence_identity_mismatch')
      await register(db, company, { family, change })
      await approve(db, company, { family })
    }
    await activateTenant(db, company)
    io.user = APPROVER
    const live = await press()
    expect(live.get('status'), live.get('message') ?? '').toBe('live')
    for (const family of ['Avtalsärenden', 'Mätvärden']) expect(live.get('message')).toContain(family)
    expect(await guide(company, 'Godkännande för drift')).toContain('Godkännande för drift ✓')
    expect((await db.query("select company_id from ediel_production_state where state='live'")).rows).toEqual([{ company_id: company }])
    expect((await db.query('select enforcement_enabled from ediel_new_business_gate_settings')).rows).toEqual([{ enforcement_enabled: false }])
    const { areasReady } = await import('@/app/admin/ediel/ny-elhandlare/areas')
    for (const id of [GRIDEX, A.company, B.company]) {
      expect(await guide(id, 'Bolagets inställningar')).not.toContain('Testvillkor A')
      expect(await areasReady(id, environment)).toBe(false)
    }
    for (const table of ['ediel_messages', 'ediel_message_intents', 'ediel_outbox', 'outbound_requests', 'company_invitations']) {
      expect((await db.query(`select count(*)::int as n from ${table}`)).rows, table).toEqual([{ n: 0 }])
    }
  } finally {
    own.supplier = original
    vi.unstubAllEnvs()
    await db.close()
  }
}, 240000)
