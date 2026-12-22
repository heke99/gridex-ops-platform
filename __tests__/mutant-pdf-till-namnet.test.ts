// r4456: PB.03, NY.13, NY.47, NY.53, NY.63, SV.07
// Registrerat och av en andra person godkänt underlag räcker för Z03 och Z08H utan signerat
// kvitto. Proven går mot hela databasen i PGlite, med appens roller och inloggning. Inget sänds.
import './helpers/mutant-pdf-till-namnet'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, archiveRescission, B, base64, BRP, brpFieldSource, call, createRegisteredSupplyDatabase, GRID, marketMidnight, masterdataClaims,
  methodClaims, must, ORIGINAL, OTHER_BRP, OTHER_GRID, pdf, recordTermination, registerBrp, registerTermination, registration, reviewBrp, reviewContractSource, reviewRescission, revokeBrp, seedRunningSupply, sha256, stockholmDay,
  type Registration,
} from './helpers/registeredSupplyBasisFixture'
import { selectedInvoiceeFact } from './fixtures/prodat-ud'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, legalGaps: vi.fn(async () => [] as string[]) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/registeredSupplyBasisFixture')).serviceBridge(() => io.db) }))
// Behörigheten i appen, bolagets avsändaridentitet, tabelläsningen av kunden och de rättsliga hindren för hävning har egna prov.
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: A.supplier, transportEdielId: A.supplier }) }))
vi.mock('@/lib/customer-legal/disconnectionReview', () => ({ z08hLegalGaps: io.legalGaps }))
vi.mock('@/lib/ediel/production/contractInvoicee', () => ({ readContractInvoicee: async () => ({ invoicee: null, fact: selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', ['Provgatan 1'], 'SE2', '12345', 'Provstad') }) }))
vi.mock('@/lib/cis/db-shared', async original => ({
  ...await original<typeof import('@/lib/cis/db-shared')>(),
  // Samma anrop till databasen efter kundens uppgifter som den riktiga läsningen gör; raderna kommer från provet.
  getCustomerExportContext: async (params: { companyId: string; customerId: string; actorUserId: string; asOf: string; environment: 'test' }) => {
    const { prepareCustomerMasterdataSource } = await import('@/lib/ediel/production/customerMasterdataSource')
    return {
      companyId: A.company, tenantIssues: [], contacts: [], contract: null, customerLifeEvent: null,
      customer: { id: A.customer, company_id: A.company, personal_number: '199001011234', full_name: 'Syntetisk Kund' },
      site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, street: 'Provgatan 1', postal_code: '12345', city: 'Provstad', country: 'SE' },
      meteringPoint: { id: A.point, company_id: A.company, customer_id: A.customer, site_id: A.site, ediel_metering_point_id: A.pointId, meter_point_id: A.pointId, grid_area_code: GRID.area, grid_owner_ediel_id: GRID.ediel },
      customerMasterdata: await prepareCustomerMasterdataSource(params),
    }
  },
}))

let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase(); io.db = db
  // Laddas här så att importens tid inte räknas i det första provet.
  await Promise.all([import('@/lib/ediel/prodat/compatAdapter'), import('@/lib/ediel/intent/renderers/supplyRescission')])
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { io.legalGaps.mockReset().mockResolvedValue([]); await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

const start = stockholmDay(14)
const held = (missing: string) => ({ data: { status: 'held', missing: [missing] }, error: null })
/** Ändrar en rad som appen aldrig ändrar så här, utan att starta tabellens regler. */
async function tamper(statement: string, params: unknown[] = []) {
  await db.exec('set local session_replication_role = replica')
  await db.query(statement, params)
  await db.exec('set local session_replication_role = origin')
}
async function productionPoint() {
  await db.exec('set local session_replication_role = replica')
  await db.query(`update public.metering_points set product_direction = 'production' where id = $1`, [A.point])
  await db.exec('set local session_replication_role = origin')
}
/** Ett väntat fel får inte avbryta provets transaktion. */
async function rejected(work: () => Promise<unknown>): Promise<string> {
  await db.exec('savepoint rejected')
  const outcome = await work().then(() => 'gick igenom', (error: Error) => error.message)
  await db.exec('rollback to savepoint rejected')
  return outcome
}
async function approvedMethod() {
  const archived = await must(archiveContractSource(db, A, 'contract_requested_method', methodClaims))
  return must(reviewContractSource(db, A, archived))
}
async function approvedMasterdata(claims: Record<string, unknown> = masterdataClaims) {
  const archived = await must(archiveContractSource(db, A, 'masterdata_declaration', claims))
  expect(await must(reviewContractSource(db, A, archived))).toMatchObject({ status: 'authorized' })
  return archived
}
async function buildZ03(street = 'Provgatan 1') {
  const { buildProdatZ03FromSwitch } = await import('@/lib/ediel/prodat/compatAdapter')
  const portalData = {
    facilityId: A.pointId, customerId: '199001011234', customerIdAgency: '260', powerOfAttorneyReference: 'FULLMAKT', customerName: 'Syntetisk Kund', customerAddress: 'Provgatan 1', customerPostalCode: '12345', customerCity: 'Provstad', customerCountry: 'SE',
    siteAddress: 'Provgatan 1', siteCountry: 'SE', gridAreaId: GRID.area, agreementStartDateTime: `${start.replaceAll('-', '')}0000`, validityDateTime: `${start.replaceAll('-', '')}0000`, reasonForTransaction: 'Z22', registers: [],
    // Det angivna värdet ska aldrig användas; fält 262 kommer från det godkända underlaget.
    balanceResponsibleId: '99999',
    dependentConditionFacts: { market: 'electricity', invoiceeObjects: [{ ...selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', [street], 'SE2', '12345', 'Provstad') }] },
  }
  return buildProdatZ03FromSwitch({
    actorUserId: A.registrar, senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', applicationReference: '23-DDQ-PRODAT', environment: 'test',
    switchRequest: { id: 'switch', customer_contract_id: A.contract, company_id: A.company, customer_id: A.customer, site_id: A.site, metering_point_id: A.point, grid_owner_id: 'owner', requested_start_date: start, request_type: 'supplier_switch', status: 'draft', current_supplier_name: 'Tidigare leverantör', power_of_attorney_id: 'poa', validation_snapshot: { portalData } },
    site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, grid_owner_id: 'owner', move_in_date: start, street: 'Provgatan 1', postal_code: '12345', city: 'Provstad' },
    meteringPoint: { id: A.point, company_id: A.company, site_id: A.site, customer_id: A.customer, meter_point_id: A.pointId, ediel_metering_point_id: A.pointId, grid_owner_id: 'owner' }, gridOwner: { id: 'owner', ediel_id: GRID.ediel, owner_code: GRID.area },
  } as unknown as Parameters<typeof buildProdatZ03FromSwitch>[0])
}

describe('balansansvarig för ny leverans (fält 262)', () => {
  it('registrerad och godkänd av två personer gäller för nätområdet, riktningen och startdagen', async () => {
    const row = await approvedBrp(db, A)
    const source = await must(brpFieldSource(db, A, start))
    expect(source).toMatchObject({ status: 'authorized', sourceKind: 'registered_company_brp', brpEdielId: BRP.ediel, registryGroundId: row.registryGroundId, direction: 'consumption' })
    expect((await db.query(`select action, actor_user_id from public.audit_logs where entity_type = 'ediel_company_brp' order by action`)).rows).toEqual([
      { action: 'ediel.company_brp.approved', actor_user_id: A.reviewer }, { action: 'ediel.company_brp.registered', actor_user_id: A.registrar }])
  })

  it('utan registrering stoppas uppgiften', async () => {
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_missing'))
  })

  it('en registrering som ingen annan har godkänt stoppas', async () => {
    await must(registerBrp(db, A))
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_not_approved'))
  })

  it('den som registrerade kan inte godkänna eller avvisa, inte heller i tabellen', async () => {
    const row = await must(registerBrp(db, A, {}, A.reviewer))
    for (const decision of ['approve', 'reject']) {
      expect((await reviewBrp(db, A, row, decision, A.reviewer)).error).toEqual({ code: '42501', message: 'company_brp_separate_reviewer_required' })
    }
    await db.exec('savepoint direct')
    await expect(db.query(`insert into gridex_brp_changes.registry_registration_reviews(registration_id, company_id, registered_by, decision, reviewer_user_id, reason) values ($1, $2, $3, 'approved', $3, 'egen')`, [row.registrationId, A.company, A.reviewer])).rejects.toMatchObject({ code: '23514' })
    await db.exec('rollback to savepoint direct')
    // Granskaren kan inte heller ange en annan registrerare än den verkliga.
    await expect(db.query(`insert into gridex_brp_changes.registry_registration_reviews(registration_id, company_id, registered_by, decision, reviewer_user_id, reason) values ($1, $2, $3, 'approved', $4, 'egen')`, [row.registrationId, A.company, A.registrar, A.reviewer])).rejects.toMatchObject({ code: '23503' })
    await db.exec('rollback to savepoint direct')
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_not_approved'))
  })

  it('utan granskningsrätt går det inte att godkänna', async () => {
    const row = await must(registerBrp(db, A))
    await db.query(`update public.user_permissions set is_active = false where user_id = $1 and permission_key = 'ediel.source.review'`, [A.reviewer])
    expect((await reviewBrp(db, A, row)).error).toEqual({ code: '42501', message: 'company_brp_reviewer_forbidden' })
  })

  it('granskaren måste godkänna just den fil som registrerades', async () => {
    const row = await must(registerBrp(db, A))
    expect((await reviewBrp(db, A, { ...row, sourceSha256: sha256('annan fil') })).error?.message).toBe('company_brp_review_invalid')
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_not_approved'))
  })

  it.each([
    ['nätägaren inte längre är verifierad', `update public.platform_market_actors set match_status = 'needs_review' where id = '${GRID.actor}'`, 'company_brp_grid_owner_not_verified'],
    ['nätägarens Ediel-id har flyttats', `update public.platform_actor_identifiers set actor_id = '${OTHER_GRID.actor}' where identifier_value = '${GRID.ediel}'`, 'company_brp_grid_owner_not_verified'],
    ['den balansansvariga har förlorat sin roll', `update public.platform_actor_roles set is_active = false where actor_id = '${BRP.actor}'`, 'company_brp_balance_responsible_not_verified'],
    ['balansansvarigs Ediel-id har flyttats', `update public.platform_actor_identifiers set actor_id = '${OTHER_BRP.actor}' where identifier_value = '${BRP.ediel}'`, 'company_brp_balance_responsible_not_verified'],
  ])('uppgiften kan inte godkännas när %s efter registreringen', async (_name, change, error) => {
    const row = await must(registerBrp(db, A))
    await tamper(change)
    expect((await reviewBrp(db, A, row)).error?.message).toBe(error)
    expect((await db.query(`select 1 from gridex_brp_changes.registry_grounds`)).rows).toEqual([])
  })

  it('en avvisad uppgift gäller inte och kan inte godkännas efteråt', async () => {
    const row = await must(registerBrp(db, A))
    expect(await must(reviewBrp(db, A, row, 'reject'))).toMatchObject({ status: 'rejected', registryGroundId: null })
    expect((await reviewBrp(db, A, row)).error?.message).toBe('company_brp_already_reviewed')
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_missing'))
  })

  it.each<[string, Partial<Registration>, string]>([
    ['fel nätområde', { gridAreaCode: OTHER_GRID.area, dsoEdielId: OTHER_GRID.ediel }, 'registered_brp_wrong_grid_area'],
    ['fel nätägare i nätområdet', { dsoEdielId: OTHER_GRID.ediel }, 'registered_brp_wrong_grid_owner'],
    ['produktion för en förbrukningspunkt', { direction: 'production' }, 'registered_brp_wrong_direction'],
    ['utgången period', { validThrough: stockholmDay(13) }, 'registered_brp_outside_period'],
    ['period som börjar efter startdagen', { validFrom: stockholmDay(15) }, 'registered_brp_outside_period'],
    ['annan miljö', { environment: 'production' }, 'registered_brp_missing'],
  ])('%s stoppas', async (_name, changes, missing) => {
    await approvedBrp(db, A, changes)
    expect(await brpFieldSource(db, A, start)).toEqual(held(missing))
  })

  it('gäller till och med den sista dagen, och en ny uppgift tar över den dag den börjar', async () => {
    await approvedBrp(db, A, { validThrough: start })
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
    await approvedBrp(db, A, { validFrom: start, brpEdielId: OTHER_BRP.ediel })
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
    expect(await must(brpFieldSource(db, A, stockholmDay(13)))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
  })

  it('produktionens balansansvariga används för en produktionspunkt, aldrig förbrukningens', async () => {
    await approvedBrp(db, A)
    await approvedBrp(db, A, { direction: 'production', brpEdielId: OTHER_BRP.ediel })
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ brpEdielId: BRP.ediel })
    await productionPoint()
    // Punkten och avtalet säger olika saker: stopp i stället för en gissning.
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_point_direction_unknown'))
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.customer_contracts set energy_direction = 'production' where id = $1`, [A.contract])
    await db.exec('set local session_replication_role = origin')
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel, direction: 'production' })
  })

  it('ett annat bolags uppgift varken används, syns eller kan granskas', async () => {
    const other = await must(registerBrp(db, B))
    expect((await reviewBrp(db, A, other)).error?.message).toBe('company_brp_not_found')
    expect((await call(db, 'service_role', 'ediel_review_company_brp_v1', { p_company_id: B.company, p_actor_user_id: A.reviewer, p_registration_id: other.registrationId, p_source_sha256: other.sourceSha256, p_decision: 'approve', p_reason: 'fel bolag' })).error).toEqual({ code: '42501', message: 'company_brp_reviewer_forbidden' })
    await must(reviewBrp(db, B, other))
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_missing'))
    expect(await must(call(db, 'service_role', 'ediel_list_company_brp_v1', { p_company_id: A.company, p_actor_user_id: A.registrar }))).toEqual([])
    expect((await call(db, 'service_role', 'ediel_read_company_brp_original_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_registration_id: other.registrationId })).error?.message).toBe('company_brp_not_found')
    expect(await must(brpFieldSource(db, B, start))).toMatchObject({ status: 'authorized', companyId: B.company })
  })

  it('återkallad uppgift slutar gälla, och en ny kan registreras för samma dag', async () => {
    const row = await approvedBrp(db, A)
    const again = await must(registerBrp(db, A, { brpEdielId: OTHER_BRP.ediel }))
    expect((await reviewBrp(db, A, again)).error?.message).toBe('company_brp_period_already_registered')
    await revokeBrp(db, A, row.registrationId)
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_not_approved'))
    await must(reviewBrp(db, A, again))
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ brpEdielId: OTHER_BRP.ediel })
  })

  it('när den nyare uppgiften återkallas tar den äldre inte över, men en ny uppgift som godkänns efteråt gäller', async () => {
    await approvedBrp(db, A, { validFrom: stockholmDay(-300) })
    const newer = await approvedBrp(db, A, { validFrom: stockholmDay(-10), brpEdielId: OTHER_BRP.ediel })
    await approvedMethod()
    const method = async () => (await must(call<{ status: string }>(db, 'service_role', 'ediel_contract_metering_request_source_v1', { p_company_id: A.company, p_contract_id: A.contract, p_actor_user_id: A.registrar, p_environment: 'test' }))).status
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
    expect(await method()).toBe('authorized')
    await revokeBrp(db, A, newer.registrationId)
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_revoked'))
    expect(await method()).toBe('held')
    const again = await must(registerBrp(db, A, { validFrom: stockholmDay(-10) }))
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_not_approved'))
    await must(reviewBrp(db, A, again))
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel, registrationId: again.registrationId })
    expect(await method()).toBe('authorized')
  })

  it('en återkallelse öppnar inget även när den återkallade uppgiften redan har gått ut', async () => {
    await approvedBrp(db, A, { validFrom: stockholmDay(-300) })
    const newer = await approvedBrp(db, A, { validFrom: stockholmDay(-10), validThrough: stockholmDay(5), brpEdielId: OTHER_BRP.ediel })
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_outside_period'))
    await revokeBrp(db, A, newer.registrationId)
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_revoked'))
  })

  it('en återkallad uppgift som ännu inte har börjat gälla stoppar bara dagarna från dess start', async () => {
    await approvedBrp(db, A, { validFrom: stockholmDay(-300) })
    const future = await approvedBrp(db, A, { validFrom: stockholmDay(10), brpEdielId: OTHER_BRP.ediel })
    await approvedMethod()
    await revokeBrp(db, A, future.registrationId)
    expect(await must(brpFieldSource(db, A, stockholmDay(5)))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_revoked'))
  })

  it.each(['production', 'mixed'])('en punkt som är förbrukning i ett fält och %s i ett annat har okänd riktning', async measurementType => {
    await approvedBrp(db, A)
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.metering_points set product_direction = 'consumption', measurement_type = $2 where id = $1`, [A.point, measurementType])
    await db.exec('set local session_replication_role = origin')
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_point_direction_unknown'))
  })

  // Avtalets prövning i den registrerade vägen, utan den signerade källans egen prövning framför.
  const contractBasis = async () => (await db.query<{ basis: { status: string; missing?: string[] } }>(`select gridex_brp_changes.registered_contract_brp_v1($1, $2, 'test', $3, $4, $5, $6) as basis`,
    [A.company, A.contract, A.customer, A.site, A.point, marketMidnight(start)])).rows[0].basis

  it.each([
    ['är uppsagt', `update public.customer_contracts set status = 'terminated' where id = $1`],
    ['inte är signerat', `update public.customer_contracts set signed_at = null where id = $1`],
    ['är signerat i framtiden', `update public.customer_contracts set signed_at = now() + interval '1 day' where id = $1`],
    ['är signerat i en annan version', `update public.customer_contracts set signed_version = 'v0' where id = $1`],
    ['har en signatur som inte stämmer', `update public.customer_contracts set signature_snapshot_sha256 = repeat('a', 64) where id = $1`],
    ['är signerat för en annan kund', `update public.customer_contracts c set signature_snapshot = s.v, signature_snapshot_sha256 = encode(sha256(convert_to(s.v::text, 'UTF8')), 'hex')
      from (select signature_snapshot || '{"customer_id":"${B.customer}"}' as v from public.customer_contracts where id = $1) s where c.id = $1`],
    ['saknar arkiverad PDF', `delete from public.customer_contract_documents where customer_contract_id = $1`],
    ['har en PDF som inte är kontrollerad', `update public.customer_contract_documents set verified_at = null where customer_contract_id = $1`],
    ['har en annan PDF i arkivet', `update public.customer_contract_documents set document_sha256 = repeat('b', 64) where customer_contract_id = $1`],
  ])('stoppas när kundens avtal %s', async (_name, change) => {
    await approvedBrp(db, A)
    expect(await contractBasis()).toMatchObject({ status: 'authorized' })
    await tamper(change, [A.contract])
    expect(await contractBasis()).toEqual({ status: 'held', missing: ['registered_brp_signed_contract_scope'] })
    expect((await must(brpFieldSource(db, A, start))).status).toBe('held')
  })

  it('bara verifierade aktörer med rätt roll kan registreras, och uppgiften faller om aktören ändras', async () => {
    expect((await registerBrp(db, A, { brpEdielId: GRID.ediel })).error?.message).toBe('company_brp_balance_responsible_not_verified')
    expect((await registerBrp(db, A, { dsoEdielId: BRP.ediel })).error?.message).toBe('company_brp_grid_owner_not_verified')
    expect((await registerBrp(db, A, { validThrough: stockholmDay(-31) })).error?.message).toBe('company_brp_registration_invalid')
    await approvedBrp(db, A)
    await db.query(`update public.platform_actor_roles set is_active = false where actor_id = $1`, [BRP.actor])
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_market_registry_changed'))
  })

  it('samma uppgift inskickad två gånger ger en rad', async () => {
    const first = await must(registerBrp(db, A))
    expect(await must(registerBrp(db, A))).toEqual({ ...first, status: 'existing' })
  })

  it('inloggad och anonym når varken kommandona, tabellerna eller källan direkt', async () => {
    const row = await must(registerBrp(db, A))
    const args = { p_company_id: A.company, p_actor_user_id: A.reviewer }
    for (const caller of ['anon', { user: A.reviewer }] as const) {
      for (const [name, extra] of [
        ['ediel_register_company_brp_v1', { p_registration: registration() }],
        ['ediel_review_company_brp_v1', { p_registration_id: row.registrationId, p_source_sha256: row.sourceSha256, p_decision: 'approve', p_reason: 'direkt' }],
        ['ediel_revoke_company_brp_v1', { p_registration_id: row.registrationId, p_reason: 'direkt' }],
        ['ediel_list_company_brp_v1', {}], ['ediel_read_company_brp_original_v1', { p_registration_id: row.registrationId }],
      ] as const) expect((await call(db, caller, name, { ...args, ...extra })).error?.code, name).toBe('42501')
      expect((await call(db, caller, 'ediel_brp_field_source_v1', { p_company_id: A.company, p_contract_id: A.contract, p_actor_user_id: A.reviewer, p_environment: 'test', p_customer_id: A.customer, p_site_id: A.site, p_point_id: A.point, p_at: marketMidnight(start), p_period_id: null })).error?.code).toBe('42501')
    }
    for (const role of ['anon', 'authenticated', 'service_role']) for (const table of ['registry_registrations', 'registry_registration_reviews', 'registry_grounds']) {
      await db.exec('savepoint direct')
      await db.exec(`set local role ${role}`)
      await expect(db.query(`select * from gridex_brp_changes.${table}`), `${role} ${table}`).rejects.toMatchObject({ code: '42501' })
      await db.exec('rollback to savepoint direct')
    }
  })

  it('registreringar och granskningar kan inte ändras eller tas bort', async () => {
    await approvedBrp(db, A)
    for (const statement of [`update gridex_brp_changes.registry_registrations set brp_ediel_id = '22222'`, `delete from gridex_brp_changes.registry_registration_reviews`, `update gridex_brp_changes.registry_grounds set direction = 'production'`]) {
      await db.exec('savepoint direct')
      await expect(db.exec(statement)).rejects.toThrow()
      await db.exec('rollback to savepoint direct')
    }
  })

  it('en registrerad uppgift ändrar inget för flöden som läser den signerade källan', async () => {
    const lookup = async () => (await db.query<{ basis: { registryGroundId: string } | null }>(`select gridex_brp_sources.registry_basis_v1($1, 'test', $2, $3, $4, now()) as basis`, [A.company, GRID.ediel, GRID.area, BRP.ediel])).rows[0].basis
    await approvedBrp(db, A)
    await approvedBrp(db, A, { direction: 'production' })
    expect(await lookup()).toBeNull()
    const legacy = (await db.query<{ id: string }>(`insert into gridex_brp_changes.registry_grounds(company_id, environment, dso_actor_id, brp_actor_id, dso_ediel_id, brp_ediel_id, grid_area_code, registry_version, source_reference, source_sha256, registry_snapshot, approved_by, approved_at, valid_from)
      select $1, 'test', $2, $3, $4, $5, $6, 'v1', 'signerad', repeat('a', 64), gridex_brp_changes.registry_snapshot_v1($2, $3), $7, now() - interval '1 day', now() - interval '30 days' returning id`,
    [A.company, GRID.actor, BRP.actor, GRID.ediel, BRP.ediel, GRID.area, A.reviewer])).rows[0].id
    expect(await lookup()).toMatchObject({ registryGroundId: legacy })
    // Produktionsavtalets anmälan (Z09D) läser källan utan den nya vägen och är fortsatt stängd.
    const production = await db.query<{ basis: unknown }>(`select gridex_brp_sources.require_source_v1($1, $2, $3, 'prepare', 'test', $4, $5, $6, $7) as basis`, [A.company, A.contract, A.registrar, A.customer, A.site, A.point, marketMidnight(start)])
    expect(production.rows[0].basis).toEqual({ status: 'held', missing: ['unique_authentic_signed_contract_brp_declaration'] })
  })

  /** Den signerade källan för avtalet, med uppgifter som inte längre stämmer med avtalet. */
  const signedDeclaration = (ground: string | null, reference: string) => tamper(`insert into gridex_brp_sources.contract_declarations(company_id, environment, contract_id, contract_revision, protected_contract_hash, customer_id, site_id, metering_point_id, legal_actor_id, legal_sender_id, legal_receiver_id, point_id, identity_agency, grid_area_code, registry_ground_id, brp_ediel_id, agreement_original, agreement_sha256, source_original, source_sha256, source_reference, source_version, approved_by, approved_at)
      values ($1, 'test', $2, 'v0', $3, $4, $5, $6, $7, $8, $9, $10, '9', $11, $12, $13, 'x', encode(sha256('x'), 'hex'), 'y', encode(sha256('y'), 'hex'), $15, '1', $14, now() - interval '1 hour')`,
    [A.company, A.contract, 'c'.repeat(64), A.customer, A.site, A.point, A.legalActor, A.supplier, GRID.ediel, A.pointId, GRID.area, ground, BRP.ediel, A.reviewer, reference])

  it('en signerad deklaration som inte håller ersätts aldrig av registreringen', async () => {
    const row = await approvedBrp(db, A)
    await signedDeclaration(row.registryGroundId, 'ref')
    const source = await must(brpFieldSource(db, A, start))
    expect(source.status).toBe('held')
    expect(source.missing?.join()).not.toContain('registered_')
    // En person som återkallar deklarationen gör inte att en annan källa tar över.
    await db.query(`insert into gridex_brp_sources.contract_revocations(declaration_id, source_reference, source_sha256, actor_user_id, revoked_at) select id, 'återkallad', repeat('a', 64), $1, clock_timestamp() from gridex_brp_sources.contract_declarations where contract_id = $2`, [A.registrar, A.contract])
    expect(await brpFieldSource(db, A, start)).toEqual(held('registered_brp_revoked'))
    await approvedBrp(db, A, { validFrom: stockholmDay(0) })
    expect(await must(brpFieldSource(db, A, start))).toMatchObject({ status: 'authorized', sourceKind: 'registered_company_brp' })
  })

  it('två signerade deklarationer som säger emot varandra stoppar, registreringen får inte välja', async () => {
    const row = await approvedBrp(db, A)
    await signedDeclaration(row.registryGroundId, 'ref')
    await signedDeclaration(row.registryGroundId, 'ref 2')
    expect(await brpFieldSource(db, A, start)).toEqual(held('unique_authentic_signed_contract_brp_declaration'))
  })

  it('en gällande signerad deklaration avgör ensam', async () => {
    await approvedBrp(db, A)
    // Den signerade källans egen prövning har egna prov; här är den ersatt av ett godkänt svar.
    await db.exec(`create or replace function gridex_brp_sources.require_source_v1(c uuid, ct uuid, actor uuid, phase text, env text, customer uuid, site uuid, point uuid, p_at timestamptz, period uuid default null) returns jsonb language sql as
      $f$ select jsonb_build_object('status', 'authorized', 'sourceKind', 'signed_contract_brp_declaration', 'brpEdielId', '${OTHER_BRP.ediel}') $f$`)
    expect(await must(brpFieldSource(db, A, start))).toEqual({ status: 'authorized', sourceKind: 'signed_contract_brp_declaration', brpEdielId: OTHER_BRP.ediel })
  })
})

describe('uppgifter ur kundens signerade avtal', () => {
  const method = () => call<{ status: string; missing?: string[]; requestedMethod?: string }>(db, 'service_role', 'ediel_contract_metering_request_source_v1', { p_company_id: A.company, p_contract_id: A.contract, p_actor_user_id: A.registrar, p_environment: 'test' })

  it('mätmetoden gäller när en annan person har godkänt den', async () => {
    await approvedBrp(db, A)
    const archived = await must(archiveContractSource(db, A, 'contract_requested_method', methodClaims))
    expect(archived.missing).toEqual(['independent_current_source_review'])
    expect(await method()).toEqual(held('unique_authentic_new_agreement_requested_method_declaration'))
    expect((await reviewContractSource(db, A, archived, A.registrar)).error?.message).toBe('contract_intake_independent_exact_hash_bound_review_required')
    expect(await must(reviewContractSource(db, A, archived))).toMatchObject({ status: 'authorized' })
    expect(await must(method())).toMatchObject({ status: 'authorized', requestedMethod: 'Z04', contractId: A.contract, legalReceiverId: GRID.ediel })
  })

  it('utan godkänd balansansvarig är nätägaren inte styrkt och uppgiften tas inte emot', async () => {
    expect((await archiveContractSource(db, A, 'contract_requested_method', methodClaims)).error?.message).toBe('contract_intake_current_company_network_source_required')
  })

  it('ett annat bolags godkända uppgift styrker inte nätägaren för vårt bolag', async () => {
    const network = async (company: string) => (await db.query<{ network: { status: string; basis?: Record<string, unknown> } }>(`select gridex_brp_changes.supply_network_v1($1, 'test', $2, $3) as network`, [company, GRID.ediel, GRID.area])).rows[0].network
    await approvedBrp(db, B)
    expect(await network(B.company)).toMatchObject({ status: 'authorized', basis: { companyId: B.company, networkEdielId: GRID.ediel, gridArea: GRID.area } })
    expect((await network(A.company)).status).toBe('held')
    expect((await archiveContractSource(db, A, 'contract_requested_method', methodClaims)).error?.message).toBe('contract_intake_current_company_network_source_required')
  })

  it.each([
    ['annat avtal', { contractId: B.contract }], ['annan PDF', { agreementHash: sha256('annan') }], ['annan miljö', { environment: 'production' }],
    ['annat format', { format: 'ediel_contract_original_source_v1' }], ['okänt fält', { extra: true }],
  ])('ett paket för %s godkänns inte', async (_name, changes) => {
    await approvedBrp(db, A)
    const archived = await must(archiveContractSource(db, A, 'contract_requested_method', methodClaims, changes))
    expect(archived.missing).toContain('current_authentic_issuer_receipt_and_legal_representation')
    expect(await must(reviewContractSource(db, A, archived))).toMatchObject({ status: 'held' })
    expect((await must(method())).status).toBe('held')
  })

  it('ett ogiltigt kvitto ersätts inte av den registrerade vägen', async () => {
    await approvedBrp(db, A)
    const packet = { format: 'ediel_contract_registered_source_v1', kind: 'contract_requested_method', environment: 'test', contractId: A.contract, agreementHash: sha256(A.agreement), claims: methodClaims }
    const archived = await must(call<Parameters<typeof reviewContractSource>[2]>(db, { user: A.registrar }, 'ediel_archive_contract_original_source_v1', {
      p_company_id: A.company, p_actor_user_id: A.registrar, p_contract_id: A.contract, p_environment: 'test', p_kind: 'contract_requested_method',
      p_submission: { agreementBase64: base64(A.agreement), sourceBase64: base64(JSON.stringify(packet)), issuerKeyId: null, representationId: null, signatureHex: 'a'.repeat(64) } }))
    expect(archived.missing).toContain('current_authentic_issuer_receipt_and_legal_representation')
    expect(await must(reviewContractSource(db, A, archived))).toMatchObject({ status: 'held' })
  })

  it('en återkallad balansansvarig stoppar även den godkända mätmetoden', async () => {
    const row = await approvedBrp(db, A)
    await approvedMethod()
    await revokeBrp(db, A, row.registrationId)
    expect((await must(method())).status).toBe('held')
  })
})

describe('Z03', () => {
  it('blir färdigt med registrerat och godkänt underlag', async () => {
    await approvedBrp(db, A)
    await approvedMethod()
    await approvedMasterdata()
    const draft = await buildZ03()
    expect(draft).toMatchObject({ messageCode: 'Z03', direction: 'outbound', status: 'draft', environment: 'test' })
    expect(draft.rawPayload).toContain(`NAD+Z02+${BRP.ediel}:160:SVK`)
    expect(draft.rawPayload).toContain('NAD+UD+199001011234:SE2:260++Syntetisk Kund')
    expect(draft.rawPayload).not.toContain('99999')
  })

  it('stoppas med ett begripligt skäl när ingen annan person har godkänt balansansvarig för riktningen', async () => {
    await approvedBrp(db, A, { direction: 'production' })
    await approvedMethod()
    await approvedMasterdata()
    await must(registerBrp(db, A))
    await expect(buildZ03()).rejects.toThrow('prodat_new_agreement_brp_held:registered_brp_not_approved Balansansvarig är registrerad men inte godkänd.')
  })

  it.each([['samma', masterdataClaims.validFrom], ['en senare', marketMidnight(stockholmDay(-5))]])('bär den rättade adressen med %s startdag, och stoppas med skälet när den är återkallad', async (_name, validFrom) => {
    await approvedBrp(db, A)
    await approvedMethod()
    await approvedMasterdata()
    const corrected = await approvedMasterdata({ ...masterdataClaims, sourceVersion: '2', validFrom, endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: ['Rättgatan 2'] } })
    const customer = (await buildZ03('Rättgatan 2')).rawPayload!.split("'").find(segment => segment.startsWith('NAD+UD+'))
    expect(customer).toContain('Rättgatan 2')
    expect(customer).not.toContain('Provgatan')
    await must(call(db, 'service_role', 'ediel_revoke_customer_masterdata_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: corrected.artifactId, p_reason: 'Fel adress' }))
    await expect(buildZ03()).rejects.toThrow('customer_masterdata_source_held:registered_masterdata_revoked Kunduppgifterna ur avtalet är återkallade.')
  })

  it('för förbrukning stoppas inte när produktionens balansansvariga har ändrats', async () => {
    await approvedBrp(db, A)
    await approvedBrp(db, A, { direction: 'production', brpEdielId: OTHER_BRP.ediel, validFrom: stockholmDay(-5) })
    await tamper(`update public.platform_actor_roles set is_active = false where actor_id = $1`, [OTHER_BRP.actor])
    await approvedMethod()
    await approvedMasterdata()
    expect((await buildZ03()).rawPayload).toContain(`NAD+Z02+${BRP.ediel}:160:SVK`)
  })

  it('stoppas när mätmetoden saknas', async () => {
    await approvedBrp(db, A)
    await approvedMasterdata()
    await expect(buildZ03()).rejects.toThrow('prodat_new_agreement_requested_method_held:unique_authentic_new_agreement_requested_method_declaration Begärd mätmetod')
  })

  it('binder uppgiften igen när originalet kontrolleras före sändning', async () => {
    const row = await approvedBrp(db, A)
    await approvedMethod()
    await approvedMasterdata()
    const draft = await buildZ03()
    // Det sparade originalet så som sändningen läser det: byte, hash och uppgifterna ur meddelandet.
    const message = '26700000-0000-4000-8000-000000009001'
    await db.exec('set local session_replication_role = replica')
    await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, customer_id, site_id, metering_point_id, raw_payload, immutable_payload_hash, immutable_rendered_at)
      values ($1, $2, 'outbound', 'PRODAT', 'Z03', 'test', $3, $4, $5, $6, $7, now())`, [message, A.company, A.customer, A.site, A.point, draft.rawPayload, sha256(draft.rawPayload!)])
    await db.query(`insert into gridex_received_sources.switch_originals(message_id, company_id, switch_id, intent_id, outbound_request_id, payload_hash, contract_id, contract_hash, original_object, previous_switch, resulting_switch, actor_user_id)
      select $1, $2, $1, $1, $1, $3, $4, $3, gridex_received_sources.switch_origin_wire_v1($5) #> '{objects,0}', '{}', '{}', $6`, [message, A.company, sha256(draft.rawPayload!), A.contract, draft.rawPayload, A.registrar])
    await db.exec('set local session_replication_role = origin')
    const basis = async () => (await db.query<{ basis: Record<string, unknown> }>(`select gridex_received_sources.switch_brp_source_basis_v1($1, $2, $3, 'send') as basis`, [A.company, message, A.registrar])).rows[0].basis
    expect(await basis()).toMatchObject({ status: 'authorized', sourceKind: 'registered_company_brp', brpEdielId: BRP.ediel })
    // En nyare uppgift tar över, och när den återkallas går det gamla meddelandet inte igenom igen.
    const newer = await approvedBrp(db, A, { validFrom: stockholmDay(-10), brpEdielId: OTHER_BRP.ediel })
    expect(await rejected(basis)).toContain('switch_signed_source_brp_required')
    await revokeBrp(db, A, newer.registrationId)
    expect(await rejected(basis)).toContain('switch_signed_source_brp_required')
    await revokeBrp(db, A, row.registrationId)
    expect(await rejected(basis)).toContain('switch_signed_source_brp_required')
  })
})

describe('Z08H', () => {
  const lastDay = stockholmDay(20)
  const consumptionGround = () => approvedBrp(db, A)

  it('blir färdigt med registrerad hävning, granskat original och godkänd balansansvarig', async () => {
    const supply = await seedRunningSupply(db, A)
    await consumptionGround()
    await registerTermination(db, A, lastDay)
    const artifact = await must(archiveRescission(db, A, supply, lastDay))
    expect(artifact.status).toBe('archived')
    const review = await must(reviewRescission(db, A, artifact))
    expect(review).toMatchObject({ status: 'authorized', missing: [] })

    await approvedMasterdata()
    // Kundens uppgifter i dag kommer ur avtalet när ingen registrerad adress finns.
    const { readSupplyRescissionMandate } = await import('@/lib/ediel/production/supplyRescissionOperation')
    const basis = await readSupplyRescissionMandate({ companyId: A.company, actorUserId: A.registrar, mandateId: review.mandateId! })
    expect(basis).toMatchObject({ status: 'authorized', balanceResponsibleId: BRP.ediel, effectiveAt: expect.stringContaining('T23:00:00') })
    if (basis.status !== 'authorized') throw Error('held')
    const { buildSupplyRescissionDraft } = await import('@/lib/ediel/intent/renderers/supplyRescission')
    const routeContext = {
      companyId: A.company, environment: 'test', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', receiverMessageSubAddress: null, applicationReference: '23-DDQ-PRODAT', defaultMessageVersion: null,
      route: { id: 'route' }, routeRuntime: { route_profile_id: 'profile' }, actor: { tenantIdentity: { legalActorId: A.legalActor }, legalActorEdielId: A.supplier, marketRoles: ['electricity_supplier'] },
    }
    const intent = {
      id: 'intent', companyId: A.company, environment: 'test', operationId: basis.mandateId, payload: { transactionSubtype: 'H', supplyRescissionMandateId: basis.mandateId, actorRole: 'supplier' }, transactionReference: basis.lineItemReference,
      market: 'electricity', direction: 'outbound', messageFamily: 'PRODAT', messageCode: 'Z08', businessProcess: 'supplier_switch', customerId: A.customer, customerSiteId: A.site, meteringPointId: A.point, gridAreaCode: GRID.area,
      communicationRouteId: 'route', routeProfileId: 'profile', applicationReference: '23-DDQ-PRODAT', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubaddress: 'DDQ', receiverSubaddress: 'DDQ', interchangeReference: 'I1', messageReference: '1',
    }
    const { draft } = await buildSupplyRescissionDraft({ actorUserId: A.registrar, basis, intent, routeContext, outboundRequestId: 'request' } as unknown as Parameters<typeof buildSupplyRescissionDraft>[0])
    expect(draft).toMatchObject({ messageCode: 'Z08', status: 'draft', environment: 'test' })
    expect(draft.rawPayload).toContain(`NAD+Z02+${BRP.ediel}:160:SVK`)
    expect(draft.rawPayload).toContain(`${stockholmDay(21).replaceAll('-', '')}0000:203`)
  })

  async function reviewed(prepare: () => Promise<unknown>, options: { brp?: string; actor?: string; receipt?: Record<string, unknown> } = {}) {
    const supply = await seedRunningSupply(db, A, options.brp)
    await prepare()
    const artifact = await must(archiveRescission(db, A, supply, lastDay, options.receipt))
    return must(reviewRescission(db, A, artifact, options.actor))
  }
  const termination = (changes = {}, actor?: string, day = lastDay) => registerTermination(db, A, day, changes, actor)

  it.each<[string, () => Promise<unknown>, string[], { brp?: string; receipt?: Record<string, unknown> }?]>([
    ['utan registrerad hävning', consumptionGround, ['registered_rescission_termination_missing']],
    ['utan grund för hävningen', async () => { await consumptionGround(); await termination({ ground: ' ' }) }, ['registered_rescission_termination_missing']],
    ['när uppsägningen är en annan än hävning', async () => { await consumptionGround(); await termination({ termination_kind: 'other', ground: 'Avtalstiden löper ut' }) }, ['registered_rescission_other_termination']],
    ['när uppsägningens slag saknas', async () => { await consumptionGround(); await termination({ termination_kind: null }) }, ['registered_rescission_kind_missing']],
    ['när uppsägningens slag är okänt', async () => { await consumptionGround(); await termination({ termination_kind: 'Rescission' }) }, ['registered_rescission_kind_missing']],
    ['utan sista leveransdag', async () => { await consumptionGround(); await termination({ supplyEndOn: null }) }, ['registered_rescission_end_day_missing']],
    ['med annan sista leveransdag', async () => { await consumptionGround(); await termination({}, undefined, stockholmDay(19)) }, ['registered_rescission_termination_other_end']],
    ['med hävning av en annan anläggning', async () => { await consumptionGround(); await termination({ meteringPointId: B.point }) }, ['registered_rescission_termination_other_supply']],
    ['utan balansansvarig', () => termination(), ['registered_brp_missing']],
    ['med balansansvarig som ingen annan har godkänt', async () => { await must(registerBrp(db, A)); await termination() }, ['registered_brp_not_approved']],
    ['med balansansvarig för produktion', async () => { await approvedBrp(db, A, { direction: 'production' }); await termination() }, ['registered_brp_wrong_direction']],
    ['med balansansvarig för ett annat nätområde', async () => { await approvedBrp(db, A, { gridAreaCode: OTHER_GRID.area, dsoEdielId: OTHER_GRID.ediel }); await termination() }, ['registered_brp_wrong_grid_area']],
    ['med balansansvarig vars tid har gått ut före leveransens slut', async () => { await approvedBrp(db, A, { validThrough: stockholmDay(19) }); await termination() }, ['registered_brp_outside_period']],
    ['med ett annat bolags balansansvariga', async () => { await approvedBrp(db, B); await termination() }, ['registered_brp_missing']],
    ['med en annan balansansvarig än leveransen har', async () => { await consumptionGround(); await termination() }, ['registered_brp_differs_from_supply'], { brp: OTHER_BRP.ediel }],
    ['med ett ogiltigt kvitto, även när registreringen är komplett', async () => { await consumptionGround(); await termination() }, ['authentic_current_legal_rescission_issuer_and_prerequisites'], { receipt: { keyId: A.point, representationId: A.point, payloadBase64: base64('{}'), signatureHex: 'a'.repeat(64) } }],
  ])('%s stoppas', async (_name, prepare, missing, options) => {
    expect(await reviewed(prepare, options)).toEqual({ status: 'held', companyId: A.company, artifactId: expect.any(String), missing })
  })

  it('den riktiga registreringen på avtalet räcker först när slutdag och slag är angivna', async () => {
    const supply = await seedRunningSupply(db, A)
    await consumptionGround()
    await db.exec('savepoint recorded')
    await recordTermination(db, A, null)
    const artifact = await must(archiveRescission(db, A, supply, lastDay))
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: ['registered_rescission_kind_missing', 'registered_rescission_end_day_missing'] })
    await db.exec('rollback to savepoint recorded')
    const { event } = await recordTermination(db, A, lastDay)
    const second = await must(archiveRescission(db, A, supply, lastDay))
    expect(await must(reviewRescission(db, A, second))).toMatchObject({ status: 'held', missing: ['registered_rescission_kind_missing'] })
    // Slaget skrivs av registreringen från och med del 1.4.
    await tamper(`update public.customer_contract_events set metadata = metadata || '{"termination_kind":"rescission"}' where id = $1`, [event.id])
    expect(await must(reviewRescission(db, A, second))).toMatchObject({ status: 'authorized', missing: [] })
  })

  describe('citatet ur originalet', () => {
    const attestation = { page: 2, confirmed: true }
    async function archived(bytes: Buffer, mimeType: string) {
      const supply = await seedRunningSupply(db, A)
      await consumptionGround()
      await termination()
      return must(archiveRescission(db, A, supply, lastDay, undefined, { bytesBase64: base64(bytes), mimeType }))
    }
    const reviews = async () => (await db.query(`select decision, reviewer_user_id, clause_attested_page, clause_attested_source_hash, reviewed_at is not null as timed from gridex_supply_rescission.reviews order by reviewed_at`)).rows
    const attested = async () => (await db.query<{ actor_user_id: string; metadata: Record<string, unknown> }>(`select actor_user_id, metadata from public.audit_logs where action = 'ediel.supply_rescission.clause_attested'`)).rows

    it('i en komprimerad PDF intygas av granskaren med sida, och intyget sparas och loggas', async () => {
      const artifact = await archived(pdf(ORIGINAL, true), 'application/pdf')
      expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: ['registered_rescission_clause_attestation_required'] })
      expect(await attested()).toEqual([])
      expect(await must(reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: attestation }))).toMatchObject({ status: 'authorized', missing: [] })
      expect(await reviews()).toEqual([
        { decision: 'held', reviewer_user_id: A.reviewer, clause_attested_page: null, clause_attested_source_hash: null, timed: true },
        { decision: 'approved', reviewer_user_id: A.reviewer, clause_attested_page: 2, clause_attested_source_hash: artifact.sourceHash, timed: true }])
      expect(await attested()).toEqual([{ actor_user_id: A.reviewer, metadata: expect.objectContaining({ artifactId: artifact.artifactId, reviewId: expect.any(String), sourceHash: artifact.sourceHash, page: 2 }) }])
    })

    it('som går att läsa i en PDF måste intygas ändå', async () => {
      const artifact = await archived(pdf(ORIGINAL, false), 'application/pdf')
      expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: ['registered_rescission_clause_attestation_required'] })
      expect(await must(reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: attestation }))).toMatchObject({ status: 'authorized' })
      expect(await reviews()).toMatchObject([{ decision: 'held', clause_attested_page: null }, { decision: 'approved', clause_attested_page: 2, clause_attested_source_hash: artifact.sourceHash }])
      expect(await attested()).toHaveLength(1)
    })

    it.each<[string, Buffer, string]>([
      ['en textfil', Buffer.from('Beslut om hävning.'), 'text/plain'], ['en textfil som kallas PDF', Buffer.from('Beslut om hävning. %PDF-1.4'), 'application/pdf'], ['en PDF som kallas text', pdf(ORIGINAL, true), 'text/plain'],
    ])('kan inte intygas i %s', async (_name, bytes, mimeType) => {
      const artifact = await archived(bytes, mimeType)
      expect(await must(reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: attestation }))).toMatchObject({ status: 'held', missing: ['actual_original_legal_source_clause_required'] })
      expect(await attested()).toEqual([])
    })

    it('intygas aldrig av den som lämnade in originalet', async () => {
      const artifact = await archived(pdf(ORIGINAL, true), 'application/pdf')
      expect((await reviewRescission(db, A, artifact, A.registrar, { sourceClauseAttestation: attestation })).error?.message).toBe('supply_rescission_independent_reviewer_required')
      expect(await reviews()).toEqual([])
    })

    it('ersätter inget annat som saknas i underlaget', async () => {
      const artifact = await archived(pdf(ORIGINAL, true), 'application/pdf')
      await tamper(`update public.customer_contract_events set metadata = metadata || '{"termination_kind":"other"}' where customer_contract_id = $1`, [A.contract])
      expect(await must(reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: attestation }))).toMatchObject({ status: 'held', missing: ['registered_rescission_other_termination'] })
      expect(await reviews()).toMatchObject([{ decision: 'held', clause_attested_page: null }])
      await tamper(`update public.customer_contract_events set metadata = metadata || '{"termination_kind":"rescission"}' where customer_contract_id = $1`, [A.contract])
      expect(await must(reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: attestation, sourceClauseQuote: ' ' }))).toMatchObject({ status: 'held', missing: ['actual_original_legal_source_clause_required'] })
    })

    it.each<[string, unknown]>([
      ['utan sida', { confirmed: true }], ['med sidan noll', { page: 0, confirmed: true }], ['med sidan som text', { page: '2', confirmed: true }], ['med del av en sida', { page: 1.5, confirmed: true }],
      ['utan bekräftelse', { page: 2 }], ['med nekad bekräftelse', { page: 2, confirmed: false }], ['med okända uppgifter', { ...attestation, extra: 1 }], ['som bara är ett ja', true], ['som är tomt', null],
    ])('ett intyg %s tas inte emot', async (_name, value) => {
      const artifact = await archived(pdf(ORIGINAL, true), 'application/pdf')
      expect((await reviewRescission(db, A, artifact, A.reviewer, { sourceClauseAttestation: value })).error?.message).toBe('supply_rescission_review_binding_required')
    })
  })

  it('den som registrerade hävningen eller arkiverade originalet kan inte godkänna', async () => {
    expect(await reviewed(async () => { await consumptionGround(); await termination({}, A.reviewer) })).toMatchObject({ status: 'held', missing: ['registered_rescission_separate_reviewer'] })
  })

  it('den som arkiverade originalet kan inte granska det', async () => {
    const supply = await seedRunningSupply(db, A)
    await consumptionGround()
    await termination({}, A.reviewer)
    const artifact = await must(archiveRescission(db, A, supply, lastDay))
    expect((await reviewRescission(db, A, artifact, A.registrar)).error?.message).toBe('supply_rescission_independent_reviewer_required')
  })

  it('en produktionspunkt stoppas', async () => {
    expect((await reviewed(async () => {
      await consumptionGround()
      await termination()
      await productionPoint()
    })).missing).toEqual(['registered_rescission_consumption_only'])
  })

  async function mandate() {
    const supply = await seedRunningSupply(db, A)
    const row = await consumptionGround()
    await termination()
    const artifact = await must(archiveRescission(db, A, supply, lastDay))
    const { mandateId } = await must(reviewRescission(db, A, artifact))
    const read = () => must(call(db, 'service_role', 'ediel_read_supply_rescission_mandate_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_mandate_id: mandateId }))
    expect(await read()).toMatchObject({ status: 'authorized' })
    return { row, read }
  }

  it('ett godkänt underlag slutar gälla när balansansvarig återkallas', async () => {
    const { row, read } = await mandate()
    await revokeBrp(db, A, row.registrationId)
    expect(await read()).toBeNull()
  })

  it('ett godkänt underlag blir inte giltigt igen när en nyare balansansvarig återkallas', async () => {
    const { read } = await mandate()
    const newer = await approvedBrp(db, A, { validFrom: stockholmDay(-10), brpEdielId: OTHER_BRP.ediel })
    expect(await read()).toBeNull()
    await revokeBrp(db, A, newer.registrationId)
    expect(await read()).toBeNull()
  })

  it.each([
    ['grunden', `metadata = metadata || '{"ground":"Avtalstiden löper ut"}'`], ['slaget', `metadata = metadata || '{"termination_kind":"other"}'`],
    ['tidpunkten', `happened_at = happened_at - interval '1 day'`], ['vem som registrerade', `actor_user_id = '${B.registrar}'`],
  ])('ett godkänt underlag slutar gälla när %s för hävningen ändras', async (_name, change) => {
    const { read } = await mandate()
    await db.exec('set local session_replication_role = replica')
    await db.exec(`update public.customer_contract_events set ${change} where customer_contract_id = '${A.contract}' and event_type = 'supplier_termination_withdrawal'`)
    await db.exec('set local session_replication_role = origin')
    expect(await read()).toBeNull()
  })

  it('sidan visar hävningen och vad som saknas innan granskningen', async () => {
    const supply = await seedRunningSupply(db, A)
    await termination()
    const artifact = await must(archiveRescission(db, A, supply, lastDay))
    expect(await must(call(db, { user: A.reviewer }, 'ediel_read_supply_rescission_artifact_v1', { p_company_id: A.company, p_actor_user_id: A.reviewer, p_artifact_id: artifact.artifactId }))).toMatchObject({
      status: 'archived', submittedBy: A.registrar, mimeType: 'text/plain', missing: ['registered_brp_missing', 'registered_rescission_separate_review'], registeredBasis: { termination: { kind: 'rescission', supplyEndOn: lastDay, ground: 'Väsentligt kontraktsbrott', registeredBy: A.registrar } } })
  })
})
