// Bytet i produktionsmiljön, så långt som systemet tillåter. Ingen spärr är förbigången: där bytet stannar
// kontrolleras exakt vad som saknas och att ingenting har skickats.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { account, type Company } from './helpers/kundresan/bolag'
import { form, go, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { activeCompany, registerSigned, START, switches } from './helpers/kundresan/stationer'
import * as K from './helpers/kundresan/skarp'

type Code = { code: string }
let j: Journey, company: Company, reviewer = '', own: Awaited<ReturnType<typeof switches>>[number]
const idle = { ok: false, message: '' }
const missing = async () => (await import('@/lib/operations/switchSignedSources')).missingSwitchSignedSources({
  companyId: company.companyId, customerId: own.customerId, siteId: own.siteId, meteringPointId: own.pointId, contractId: own.contractId,
  requestedStartDate: START, actorUserId: company.staff, environment: 'production' }) as Promise<Code[]>
const sent = async () => (await j.stack.query<{ n: number }>(`select (select count(*) from public.ediel_messages where direction = 'outbound' and environment = 'production')::int + (select count(*) from public.ediel_outbox)::int n`))[0].n
const waiting = () => j.stack.query<{ route_profile_id: string; blockers: Code[]; blank_subaddress_unconfirmed: boolean }>('select * from public.gridex_switch_routes_awaiting_approval_v1()')
const z03Blockers = async () => {
  const { prepareAndQueueEdielZ03 } = await import('@/lib/ediel/flows/prodatSwitch')
  await j.actAs(company.staff, company.companyId)
  const error = await prepareAndQueueEdielZ03({ actorUserId: company.staff, switchRequestId: own.switchId, environment: 'production' }).then(() => null, (e) => e)
  if (!error?.decision) throw error ?? new Error('Z03 skapades')
  return (error.decision.blockingReasons as Code[]).map((row) => row.code).sort()
}

beforeAll(async () => {
  j = await startJourney('2027-01-04T08:00:00Z' as never)
  const active = await activeCompany(j)
  company = active.company
  await registerSigned(j, company, active.offers, 'private')
  await runCustomerCron()
  await j.stack.setClock('2027-01-18T08:00:00Z')
  own = (await switches(j, company))[0]
}, 600000)
afterAll(async () => { await j?.stack.close() })

describe('skarpt byte, ett syntetiskt bolag', () => {
  it('saknar de tre underlagen från början', async () => {
    await K.registerExternally(j, company)
    expect((await missing()).length).toBeGreaterThanOrEqual(3)
  }, 120000)

  it('bara plattformen utser granskare, och ingen godkänner sitt eget underlag', async () => {
    const actions = await import('@/app/admin/company-settings/source-statement-actions')
    await j.actAs(company.staff, company.companyId)
    const bySelf = await actions.setSourceReviewerAction(idle, form({ company_id: company.companyId, environment: 'production', user_id: company.staff, permission: 'ediel.source.review', grant: 'yes', reason: 'Själv' })).catch((e) => ({ ok: false, message: String(e) }))
    expect(bySelf.ok).toBe(false)

    reviewer = await K.appointReviewer(j, company)
    const base = { company_id: company.companyId, environment: 'production' }
    await j.actAs(company.staff, company.companyId)
    // Den som inte är med i bolaget kan inte lämna bolagets uppgifter.
    const outsider = await account(j, 'utomstaende@example.invalid', 'Una Utomstående')
    const foreign = await actions.registerSourceIssuerAction(idle, form({ ...base, purpose: 'own_statements', representative_user_id: outsider, authority_reference: 'x', valid_from: '2027-01-01', valid_to: '2027-12-31', document: K.document('Bemyndigande') }))
    expect(foreign.ok).toBe(false)

    await K.registerOwnSources(j, company, reviewer)
    const [row] = await j.stack.query<{ id: string }>(`select id from gridex_source_authority.issuer_registrations where company_id = $1 limit 1`, [company.companyId])
    await j.actAs(company.staff, company.companyId)
    const ownDecision = await actions.decideSourceIssuerAction(idle, form({ ...base, registration_id: row.id, decision: 'approve', reason: 'Eget' }))
    expect(ownDecision.ok).toBe(false)
  }, 180000)

  it('utan intygande lämnas ingen uppgift, och metoden väntar på nätägarens registerunderlag', async () => {
    const unattested = await K.submitStatement(j, company, own.contractId, START, 'customer_masterdata', { attest: 'no' })
    expect(unattested).toMatchObject({ ok: false, message: expect.stringContaining('Bekräfta') })
    expect((await K.submitStatement(j, company, own.contractId, START, 'requested_method')).ok).toBe(false)
  }, 120000)

  it('plattformen läser in registerfilen; vägen för Z03 skapas och ersätter vägen utan källa', async () => {
    await K.importOfficialRegistry(j, company)
    const profiles = await j.stack.query<{ application_reference: string; is_active: boolean; source: string | null; confirmed: string | null }>(`select p.application_reference, p.is_active, r.registry_market source, r.metadata->>'blank_subaddress_source' confirmed
      from public.ediel_route_profiles p join public.platform_actor_routes r on r.id::text = p.metadata->>'platform_actor_route_id'
      where p.company_id = $1 and p.environment = 'production' and p.message_code = 'Z03' order by p.is_active`, [company.companyId])
    expect(profiles.filter((row) => row.is_active)).toEqual([{ application_reference: '23-DDQ-PRODAT', is_active: true, source: 'EL', confirmed: 'Edielportalen 2027-01-18' }])
    expect((await waiting()).map((row) => row.blank_subaddress_unconfirmed)).toEqual([false])
  }, 180000)

  it('underlagen registreras ur avtalen, granskas av en annan person och räcker då', async () => {
    await K.receiveGridOwnerRegistry(j, company, reviewer)
    for (const kind of ['requested_method', 'customer_masterdata', 'balance_responsible']) expect(await K.submitStatement(j, company, own.contractId, START, kind)).toMatchObject({ ok: true })
    // Lämnat men inte granskat räcker inte.
    expect((await missing()).length).toBeGreaterThan(0)
    await K.reviewStatements(j, company, reviewer, own.contractId)
    expect(await missing()).toEqual([])
  }, 240000)

  it('ett kvarblivet testutskick stängs och räknas aldrig som skickat byte', async () => {
    const { findOrCreateSwitchOutbound } = await import('@/lib/ediel/flows/shared')
    const { closeLeftoverTestOutbound } = await import('@/lib/operations/leftoverTestOutbound')
    const make = (environment: 'test' | 'production') => findOrCreateSwitchOutbound({ actorUserId: company.staff, switchRequestId: own.switchId, customerId: own.customerId, siteId: own.siteId,
      meteringPointId: own.pointId, gridOwnerId: company.gridOwnerId, externalReference: null, payload: { environment }, environment })
    const queue = (id: string) => j.stack.query(`update public.outbound_requests set status = 'queued' where id = $1`, [id])
    const test = await make('test')
    // Testutskicket köades medan bolaget ännu testade.
    await queue(test.id)
    await expect(make('production')).rejects.toThrow('switch_outbound_owned_operation_required')
    const scope = { companyId: company.companyId, switchRequestId: own.switchId, actorUserId: company.staff }
    expect(await closeLeftoverTestOutbound({ ...scope, environment: 'test' })).toBeNull()
    expect(await closeLeftoverTestOutbound({ ...scope, companyId: crypto.randomUUID(), environment: 'production' })).toBeNull()
    expect(await closeLeftoverTestOutbound({ ...scope, environment: 'production' })).toMatchObject({ id: test.id })
    const real = await make('production')
    expect(real.id).not.toBe(test.id)
    // Ett skarpt utskick rörs aldrig.
    await queue(real.id)
    expect(await closeLeftoverTestOutbound({ ...scope, environment: 'production' })).toBeNull()
    const [{ status }] = await j.stack.query<{ status: string }>('select status from public.outbound_requests where id = $1', [real.id])
    expect(status).toBe('queued')
    await j.stack.query(`update public.outbound_requests set status = 'cancelled' where id = $1`, [real.id])
  }, 120000)

  it('bytet stannar på det som nätägaren, plattformen och ägaren måste lämna; inget är skickat', async () => {
    expect(await z03Blockers()).toEqual(['production_route_profile_not_ready', 'production_send_locked', 'receiver_certificate_missing', 'security_policy_not_approved'])

    // Plattformen försöker godkänna vägen: den nekas utan nätägarens certifikat.
    const { approveRouteProfileProductionAction } = await import('@/app/admin/ediel/route-readiness/actions')
    await j.actAs(company.admin, company.companyId)
    const [route] = await waiting()
    const answer = await go(approveRouteProfileProductionAction(form({ routeProfileId: route.route_profile_id })))
    expect(answer).not.toContain('status=ok')
    expect((await j.stack.query<{ ready: boolean }>('select is_production_ready ready from public.ediel_route_profiles where id = $1', [route.route_profile_id]))[0].ready).toBe(false)

    const { resolveSwitchEnvironment } = await import('@/lib/operations/switchEnvironment')
    expect(await resolveSwitchEnvironment({ companyId: company.companyId })).toMatchObject({ ok: false, blockers: [{ code: 'production_not_activated' }] })
    const { getCompanyProductionReadiness } = await import('@/lib/ediel/productionReadiness')
    const readiness = await getCompanyProductionReadiness(company.companyId, { checkedBy: company.admin })
    expect(readiness.blockingIssues.map((row) => row.code).sort()).toEqual(['esett_not_ready', 'external_certification_and_pilot_missing', 'production_mailbox_missing', 'production_recipient_certificate_missing', 'required_tests_missing'])
    expect(await sent()).toBe(0)
  }, 240000)

  it('underlagen kan bara skrivas genom de kontrollerade funktionerna, aldrig anonymt och bara i eget bolag', async () => {
    const tables = await j.stack.query<{ name: string; rls: boolean; open: boolean }>(`select c.relname name, c.relrowsecurity and c.relforcerowsecurity rls,
      exists (select 1 from unnest(array['anon','authenticated','service_role']) role where has_table_privilege(role, c.oid, 'select,insert,update,delete')) open
      from pg_class c where c.relnamespace = 'gridex_source_authority'::regnamespace and c.relkind = 'r'`)
    expect(tables.length).toBe(6)
    expect(tables.every((row) => row.rls && !row.open)).toBe(true)
    const functions = await j.stack.query<{ name: string }>(`select p.proname name from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
      and p.proname in ('gridex_set_source_reviewer_v1','gridex_register_source_issuer_v1','gridex_decide_source_issuer_v1','gridex_withdraw_source_issuer_v1','gridex_register_balance_agreement_v1','gridex_register_balance_registry_extract_v1','gridex_decide_balance_registry_extract_v1','gridex_submit_own_source_statement_v1','gridex_source_statement_overview_v1','gridex_read_source_authority_document_v1','gridex_confirm_blank_receiver_subaddress_v1','gridex_switch_routes_awaiting_approval_v1')`)
    expect(functions).toEqual([])

    const [{ id: other }] = await j.stack.query<{ id: string }>(`insert into public.companies(name, slug) values ('Annat elbolag', 'annat-elbolag') returning id`)
    const actions = await import('@/app/admin/company-settings/source-statement-actions')
    await j.actAs(company.staff, company.companyId)
    const foreign = await actions.registerBalanceAgreementAction(idle, form({ company_id: other, environment: 'production', brp_ediel_id: '99876', reference: 'Fel bolag', valid_from: '2027-01-01', document: K.document('Balansavtal') })).catch(() => ({ ok: false }))
    expect(foreign.ok).toBe(false)
  }, 120000)

  it('vägens referens kommer ur regelversionen; utan regel skapas ingen väg, och UTILTS behåller sitt värde', async () => {
    const run = (family: string, code: string | null = null) => j.stack.query<{ result_status: string; reason_code: string; ediel_route_profile_id: string | null }>(
      `select * from public.gridex_materialize_company_operational_routes(p_company_id => $1, p_environment => 'production', p_message_family => $2, p_message_code => $3, p_dry_run => false)`, [company.companyId, family, code])
    const reference = async (id: string | null) => (await j.stack.query<{ value: string }>('select application_reference value from public.ediel_route_profiles where id = $1', [id]))[0]?.value
    const fresh = () => j.stack.query(`update public.company_market_party_routes set active = false where company_id = $1 and environment = 'production'`, [company.companyId])
    const rule = (status: string) => j.stack.query(`update public.ediel_rule_versions set status = $1 where message_code = 'Z03'`, [status])

    await j.stack.query(`update public.ediel_actor_settings set application_reference = null, default_application_reference = null where company_id = $1 and environment = 'production'`, [company.companyId])
    await j.stack.query(`insert into public.platform_actor_routes(actor_id, registry_market, message_family, environment, status, is_verified, communication_type, communication_address, metadata) values ($1, 'EL', 'UTILTS', 'production', 'active', true, 'SMTP', 'recipient@example.invalid', '{}')`, [company.gridMarketActorId])
    await fresh()
    const utilts = (await run('UTILTS')).filter((row) => row.ediel_route_profile_id)
    expect(utilts.length).toBeGreaterThan(0)
    for (const row of utilts) expect(await reference(row.ediel_route_profile_id)).toBe('23-DDQ-UTILTS')

    await fresh(); await rule('retired')
    expect(await run('PRODAT', 'Z03')).toEqual([expect.objectContaining({ result_status: 'skipped', reason_code: 'application_reference_rule_missing', ediel_route_profile_id: null })])
    await rule('active')
    const [z03] = await run('PRODAT', 'Z03')
    expect(await reference(z03.ediel_route_profile_id)).toBe('23-DDQ-PRODAT')
  }, 120000)

  it('ett återkallat bemyndigande gör uppgifterna ogiltiga', async () => {
    const actions = await import('@/app/admin/company-settings/source-statement-actions')
    const { issuers } = await (await import('@/lib/operations/sourceStatements')).loadSourceStatementOverview(company.companyId, 'production')
    const row = issuers.find((issuer) => issuer.purpose === 'own_statements')!
    await j.actAs(company.staff, company.companyId)
    expect(await actions.withdrawSourceIssuerAction(idle, form({ company_id: company.companyId, environment: 'production', registration_id: row.id, reason: 'Personen har slutat' }))).toMatchObject({ ok: true })
    expect((await missing()).length).toBeGreaterThan(0)
  }, 120000)

  it('plattformens godkännande av första sändningen öppnar bolagets sändlås, och bara i det bolaget', async () => {
    // Driftläget är påhittat här: i verkligheten nås det först när certifikat, tester och ägarens godkännande finns.
    const [{ id: check }] = await j.stack.query<{ id: string }>(`insert into public.ediel_production_readiness_checks(company_id, status, blocking_issues) values ($1, 'ready', '[]') returning id`, [company.companyId])
    await j.stack.query(`insert into public.ediel_production_state(company_id, state) values ($1, 'live') on conflict (company_id) do update set state = 'live'`, [company.companyId])
    const locks = () => j.stack.query<{ approved: boolean; copies: string[] }>(`select s.first_production_send_approved approved, (select array_agg(distinct metadata->>'production_send_lock_status') from public.ediel_route_profiles p where p.company_id = s.company_id and p.environment = 'production') copies
      from public.ediel_actor_settings s where s.company_id = $1 and s.environment = 'production' and s.is_active`, [company.companyId])
    expect((await locks())[0]).toMatchObject({ approved: false })
    await j.stack.query(`select public.canonical_approve_first_live_send_v1_unchecked($1, $2, $3, 'kundresan-godkannande')`, [company.companyId, check, company.admin])
    expect(await locks()).toEqual([{ approved: true, copies: ['approved'] }])
  }, 120000)
})
