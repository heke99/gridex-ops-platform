// Granskningens fynd på det skarpa bytet: godkännanden som inte fick eller inte skulle få verkan.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BRP_EDIEL, GRID_AREA, type Company } from './helpers/kundresan/bolag'
import { form, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { activeCompany, registerSigned, START, switches } from './helpers/kundresan/stationer'
import * as K from './helpers/kundresan/skarp'

let j: Journey, company: Company, reviewer = '', own: Awaited<ReturnType<typeof switches>>[number]
const idle = { ok: false, message: '' }
const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => j.stack.query<T>(sql, params)
const actions = () => import('@/app/admin/company-settings/source-statement-actions')
const overview = async () => (await import('@/lib/operations/sourceStatements')).loadSourceStatementOverview(company.companyId, 'production')
const missing = async () => ((await (await import('@/lib/operations/switchSignedSources')).missingSwitchSignedSources({
  companyId: company.companyId, customerId: own.customerId, siteId: own.siteId, meteringPointId: own.pointId, contractId: own.contractId,
  requestedStartDate: START, actorUserId: company.staff, environment: 'production' })) as Array<{ code: string }>).map((row) => row.code)
const base = () => ({ company_id: company.companyId, environment: 'production' })

beforeAll(async () => {
  j = await startJourney('2027-01-04T08:00:00Z' as never)
  const active = await activeCompany(j)
  company = active.company
  await registerSigned(j, company, active.offers, 'private')
  await runCustomerCron()
  await j.stack.setClock('2027-01-18T08:00:00Z')
  own = (await switches(j, company))[0]
  await K.registerExternally(j, company)
  reviewer = await K.appointReviewer(j, company)
  await K.registerOwnSources(j, company, reviewer)
  await K.receiveGridOwnerRegistry(j, company, reviewer)
}, 600000)
afterAll(async () => { await j?.stack.close() })

describe('granskade underlag', () => {
  it('ett registerutdrag godkänns bara om aktörerna fortfarande har sina roller', async () => {
    const { registerBalanceRegistryExtractAction, decideBalanceRegistryExtractAction } = await actions()
    const register = async (version: string) => {
      await j.actAs(company.staff, company.companyId)
      expect(await registerBalanceRegistryExtractAction(idle, form({ ...base(), brp_ediel_id: BRP_EDIEL, source_reference: 'Edielportalen', registry_version: version, grid_areas: GRID_AREA, document: K.document(`Registerutdrag ${version}`) }))).toMatchObject({ ok: true })
      return (await overview()).registryExtracts.find((row) => row.registryVersion === version)!.id
    }
    const approve = async (id: string) => { await j.actAs(reviewer, company.companyId); return decideBalanceRegistryExtractAction(idle, form({ ...base(), extract_id: id, decision: 'approve', reason: 'Jämfört med Edielportalen' })) }
    const valid = () => q<{ version: string }>(`select g.registry_version version from gridex_brp_changes.registry_grounds g where g.company_id = $1 and not exists (select from gridex_brp_changes.revocations r where r.target_kind = 'registry' and r.target_id = g.id)`, [company.companyId])
    const before = await valid()
    const id = await register('2027-01-18')
    for (const role of ['balance_responsible', 'grid_owner']) {
      await q(`update public.platform_actor_roles set is_active = false where actor_role = $1`, [role])
      expect(await approve(id)).toMatchObject({ ok: false, message: expect.stringContaining('inte längre') })
      await q(`update public.platform_actor_roles set is_active = true where actor_role = $1`, [role])
    }
    // Det tidigare utdraget gäller, och det nya väntar fortfarande.
    expect(await valid()).toEqual(before)
    expect((await overview()).registryExtracts.find((row) => row.id === id)!.approved).toBeNull()
    expect(await approve(id)).toMatchObject({ ok: true })
    expect(await valid()).toEqual([{ version: `2027-01-18 (${id})` }])
  }, 180000)

  it('kundens tidigare uppgift gäller tills ersättaren är godkänd, och även när ersättaren avslås', async () => {
    const { readContractOriginalSource, reviewContractOriginalSource } = await import('@/lib/ediel/production/contractOriginalSourceIntake')
    const valid = () => q<{ id: string; name: string }>(`select d.id, d.end_user_masterdata#>>'{nameParts,0}' name from gridex_customer_masterdata.signed_declarations d where d.company_id = $1 and not exists (select from gridex_customer_masterdata.revocations r where r.declaration_id = d.id)`, [company.companyId])
    const contract = async () => (await overview()).contracts.find((row) => row.contractId === own.contractId)!
    const rename = (name: string) => q(`update public.customers set full_name = $2, name = $2 where id = $1`, [own.customerId, name])
    const replace = () => K.submitStatement(j, company, own.contractId, START, 'customer_masterdata', { replace_previous: 'yes' })
    for (const kind of ['requested_method', 'customer_masterdata', 'balance_responsible']) expect(await K.submitStatement(j, company, own.contractId, START, kind)).toMatchObject({ ok: true })
    await K.reviewStatements(j, company, reviewer, own.contractId)
    const first = await valid()
    expect([first.length, await missing()]).toEqual([1, []])

    await rename('Felstavat Namn')
    expect(await replace()).toMatchObject({ ok: true })
    expect(await valid()).toEqual(first)
    expect(await contract()).toMatchObject({ customerMasterdata: 'reviewed', customerMasterdataArtifactId: expect.any(String) })
    const id = (await contract()).customerMasterdataArtifactId!
    await j.actAs(reviewer, company.companyId)
    const a = await readContractOriginalSource(id)
    expect(await reviewContractOriginalSource({ artifactId: id, sourceHash: a.sourceHash, agreementHash: a.agreementHash, claimsHash: a.claimsHash, decision: 'reject', reason: 'Namnet är felstavat' })).toMatchObject({ status: 'rejected' })
    expect(await valid()).toEqual(first)

    await rename('Nytt Namn')
    expect(await replace()).toMatchObject({ ok: true })
    await K.reviewStatements(j, company, reviewer, own.contractId)
    const after = await valid()
    expect(after).toEqual([{ id: expect.any(String), name: 'Nytt Namn' }])
    expect(after[0].id).not.toBe(first[0].id)
    expect(await missing()).toEqual([])
    expect(await q(`select actor_user_id actor, metadata->>'requestedBy' requested from public.audit_logs where action = 'company_source_statement.replaced' and entity_id = $1`, [first[0].id])).toEqual([{ actor: reviewer, requested: company.staff }])
  }, 240000)

  it('nätägarens nyckel loggas som intygad av två namngivna personer, inte som signerad av nätägaren', async () => {
    const [row] = await q<{ metadata: Record<string, unknown> }>(`select metadata from public.audit_logs where company_id = $1 and action = 'source_issuer.approved' and metadata->>'purpose' = 'network_registry'`, [company.companyId])
    expect(row.metadata).toMatchObject({ basis: 'Intygat av två personer i bolaget utifrån nätägarens handling', attestedBy: [company.staff, reviewer] })
  })
})

describe('vägar och sändlås', () => {
  it('bara vägen för kunduppgifter lagar väntande begäran, och aldrig i en annan miljö', async () => {
    await K.importOfficialRegistry(j, company)
    const request = async (environment: string | null) => {
      const [{ id }] = await q<{ id: string }>(`insert into public.outbound_requests(company_id, customer_id, site_id, grid_owner_id, request_type, status, channel_type, payload)
        values ($1, $2, $3, $4, 'customer_masterdata', 'failed', 'unresolved', $5::jsonb) returning id`, [company.companyId, own.customerId, own.siteId, company.gridOwnerId, JSON.stringify(environment ? { environment } : {})])
      const [{ id: info }] = await q<{ id: string }>(`insert into public.customer_info_requests(company_id, customer_id, site_id, grid_owner_id, status, blocker_code, outbound_request_id) values ($1, $2, $3, $4, 'route_missing', 'operational_route_missing', $5) returning id`,
        [company.companyId, own.customerId, own.siteId, company.gridOwnerId, id])
      return { id, info }
    }
    const rows = { test: await request('test'), production: await request('production'), unknown: await request(null) }
    const read = async ({ id, info }: { id: string; info: string }) => (await q<{ environment: string | null; code: string | null; info: string }>(`select o.payload->>'environment' environment, o.route_decision_payload->>'message_code' code, i.route_resolution_status info
      from public.outbound_requests o, public.customer_info_requests i where o.id = $1 and i.id = $2`, [id, info]))[0]
    const materialize = (code: string) => q(`select result_status from public.gridex_materialize_company_operational_routes(p_company_id => $1, p_environment => 'production', p_message_family => 'PRODAT', p_message_code => $2, p_dry_run => false)`, [company.companyId, code])
    const reopen = () => q(`update public.company_market_party_routes set active = false where company_id = $1 and environment = 'production'`, [company.companyId])
    const untouched = (environment: string | null) => ({ environment, code: null, info: null })

    await reopen()
    expect(await materialize('Z03')).toEqual([{ result_status: 'materialized' }])
    for (const [name, row] of Object.entries(rows)) expect(await read(row)).toEqual(untouched(name === 'unknown' ? null : name))
    await reopen()
    expect(await materialize('Z01')).toEqual([{ result_status: 'materialized' }])
    expect(await read(rows.test)).toEqual(untouched('test'))
    expect(await read(rows.unknown)).toEqual(untouched(null))
    expect(await read(rows.production)).toEqual({ environment: 'production', code: 'Z01', info: 'operational_route_ready' })
  }, 180000)

  const locks = (id: string) => q(`select s.first_production_send_approved approved, (select array_agg(distinct p.metadata->>'production_send_lock_status') from public.ediel_route_profiles p where p.company_id = s.company_id and p.environment = 'production') copies
    from public.ediel_actor_settings s where s.company_id = $1 and s.environment = 'production' and s.is_active`, [id])

  it('första sändningen kan inte godkännas för ett bolag utan driftläge', async () => {
    const [{ id: check }] = await q<{ id: string }>(`insert into public.ediel_production_readiness_checks(company_id, status, blocking_issues) values ($1, 'ready', '[]') returning id`, [company.companyId])
    expect(await q('select state from public.ediel_production_state where company_id = $1', [company.companyId])).toEqual([])
    await expect(q(`select public.canonical_approve_first_live_send_v1_unchecked($1, $2, $3, 'utan-driftlage')`, [company.companyId, check, company.admin])).rejects.toThrow('ediel_production_must_be_live')
    expect(await locks(company.companyId)).toEqual([{ approved: false, copies: expect.not.arrayContaining(['approved']) }])
  }, 120000)

  it('ett sparat godkännande öppnar låset en gång, bara för bolag i drift', async () => {
    const file = readFileSync('supabase/migrations/20261231992200_switch_route_and_send_lock.sql', 'utf8'), at = file.indexOf('-- Engångsuppdatering.')
    const once = () => (at < 0 ? Promise.resolve([]) : q(file.slice(at)))
    const state = (value: string, approved: boolean) => q(`insert into public.ediel_production_state(company_id, state, first_live_send_approved_at, first_live_send_approved_by) values ($1, $2, case when $3::boolean then '2027-01-10T08:00:00Z'::timestamptz end, case when $3::boolean then $4::uuid end)
      on conflict (company_id) do update set state = excluded.state, first_live_send_approved_at = excluded.first_live_send_approved_at, first_live_send_approved_by = excluded.first_live_send_approved_by`, [company.companyId, value, approved, company.admin])
    // Oberoende av provet ovan: bolaget börjar låst.
    await q(`update public.ediel_actor_settings set first_production_send_approved = false where company_id = $1`, [company.companyId])
    await q(`update public.ediel_route_profiles set metadata = metadata || '{"production_send_lock_status":"locked"}' where company_id = $1 and environment = 'production'`, [company.companyId])
    const [{ id: other }] = await q<{ id: string }>(`insert into public.companies(name, slug, status, is_active) values ('Annat El AB', 'annat-el', 'active', true) returning id`)
    await q(`insert into public.ediel_actor_settings(company_id, actor_name, environment, ediel_id, actor_ediel_id, is_active) values ($1, 'Annat', 'production', '45678', '45678', true)`, [other])
    await q(`insert into public.ediel_production_state(company_id, state) values ($1, 'live')`, [other])
    const closed = [{ approved: false, copies: ['locked'] }]
    for (const [value, approved] of [['live', false], ['paused', true], ['blocked', true]] as const) {
      await state(value, approved); await once()
      expect(await locks(company.companyId)).toEqual(closed)
    }
    await state('live', true); await once(); await once()
    expect(await locks(company.companyId)).toEqual([{ approved: true, copies: ['approved'] }])
    expect(await locks(other)).toEqual([{ approved: false, copies: null }])
    expect(await q(`select metadata->>'approvedBy' who from public.audit_logs where action = 'first_live_send_approval.applied_to_send_lock'`)).toEqual([{ who: company.admin }])
    expect(await q(`select first_production_send_approved approved from public.ediel_actor_settings where company_id = $1 and environment = 'test'`, [company.companyId])).toEqual([{ approved: false }])
  }, 120000)
})
