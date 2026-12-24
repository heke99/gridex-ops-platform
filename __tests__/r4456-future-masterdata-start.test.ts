// r4456: PB.03, NY.53, NY.63
// Vanlig inflyttning: kunden skriver avtal, flyttar in senare och Z03LK sänds före inflyttningsdagen med
// adressen som gäller från den dagen. En godkänd uppgift används aldrig för något före sin första dag.
// Proven går mot hela databasen i PGlite, med appens roller och inloggning. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, B, call, createRegisteredSupplyDatabase, GRID, marketMidnight, masterdataClaims, methodClaims, must, reviewContractSource, sha256, stockholmDay,
  type Archived, type Tenant,
} from './helpers/registeredSupplyBasisFixture'
import { selectedInvoiceeFact } from './fixtures/prodat-ud'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/registeredSupplyBasisFixture')).serviceBridge(() => io.db) }))
// Behörigheten i appen, bolagets avsändaridentitet och tabelläsningen av kunden har egna prov.
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: A.supplier, transportEdielId: A.supplier }) }))
vi.mock('@/lib/ediel/production/contractInvoicee', () => ({ readContractInvoicee: async () => ({ invoicee: null, fact: selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', ['Nya gatan 2'], 'SE2', '12345', 'Provstad') }) }))
vi.mock('@/lib/cis/db-shared', async original => ({
  ...await original<typeof import('@/lib/cis/db-shared')>(),
  // Samma anrop till databasen efter kundens uppgifter som den riktiga läsningen gör; raderna kommer från provet.
  getCustomerExportContext: async (params: { companyId: string; customerId: string; actorUserId: string; asOf: string; environment: 'test' }) => {
    const { prepareCustomerMasterdataSource } = await import('@/lib/ediel/production/customerMasterdataSource')
    return {
      companyId: A.company, tenantIssues: [], contacts: [], contract: null, customerLifeEvent: null,
      customer: { id: A.customer, company_id: A.company, personal_number: '199001011234', full_name: 'Syntetisk Kund' },
      site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, street: 'Nya gatan 2', postal_code: '12345', city: 'Provstad', country: 'SE' },
      meteringPoint: { id: A.point, company_id: A.company, customer_id: A.customer, site_id: A.site, ediel_metering_point_id: A.pointId, meter_point_id: A.pointId, grid_area_code: GRID.area, grid_owner_ediel_id: GRID.ediel },
      customerMasterdata: await prepareCustomerMasterdataSource(params),
    }
  },
}))

let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase(); io.db = db
  // Laddas här så att importens tid inte räknas i det första provet.
  await import('@/lib/ediel/prodat/compatAdapter')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin'); await approvedBrp(db, A) })
afterEach(async () => { await db.exec('rollback') })

/** Inflyttningsdagen, och dagen före. */
const start = stockholmDay(14)
const before = stockholmDay(13)

const claims = (street: string, validFrom: string, changes: Record<string, unknown> = {}) => ({ ...masterdataClaims, validFrom: marketMidnight(validFrom), sourceVersion: `${street} ${validFrom}`, ...changes, endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: [street] } })
const review = async (street: string, validFrom: string, changes: Record<string, unknown> = {}, t: Tenant = A) => {
  const archived = await must(archiveContractSource(db, t, 'masterdata_declaration', claims(street, validFrom, changes)))
  return { archived, outcome: await must(reviewContractSource(db, t, archived)) }
}
async function approve(street: string, validFrom: string, changes: Record<string, unknown> = {}, t: Tenant = A) {
  const { archived, outcome } = await review(street, validFrom, changes, t)
  expect(outcome).toMatchObject({ status: 'authorized' })
  return archived
}
type Basis = { status: string; missing?: string[]; sourceContextId?: string; sourceKind?: string; endUserMasterdata?: { streetParts: string[] } }
const basis = (at: string, t: Tenant = A) => must(call<Basis>(db, 'service_role', 'ediel_prepare_customer_masterdata_v1', { p_company_id: t.company, p_customer_id: t.customer, p_actor_user_id: t.registrar, p_as_of: at, p_environment: 'test' }))
/** Gatan som gäller vid tidpunkten, eller koden för det som saknas. */
const applies = async (at: string, t: Tenant = A) => { const row = await basis(at, t); return row.status === 'authorized' ? row.endUserMasterdata!.streetParts[0] : row.missing!.join() }
const now = async () => (await db.query<{ at: string }>(`select now()::text as at`)).rows[0].at
const revoke = (artifact: Archived) => must(call(db, 'service_role', 'ediel_revoke_customer_masterdata_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: artifact.artifactId, p_reason: 'Flytten är inställd' }))
const read = (artifact: Archived) => must(call<{ status: string; replacedFrom: string | null }>(db, { user: A.registrar }, 'ediel_read_contract_original_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: artifact.artifactId }))
const NONE = 'source_qualified_customer_identity_registered_address_at_requested_time'
const REVOKED = 'registered_masterdata_revoked'

/** Ändrar en rad som provet inte skapar genom appen, utan att starta tabellens regler. */
async function tamper(statement: string, params: unknown[]) {
  await db.exec('set local session_replication_role = replica')
  await db.query(statement, params)
  await db.exec('set local session_replication_role = origin')
}

/** Z03LK (Z23) för inflyttningen, byggt på den riktiga vägen. */
async function buildZ03LK(moveIn = start, street = 'Nya gatan 2') {
  const { buildProdatZ03FromSwitch } = await import('@/lib/ediel/prodat/compatAdapter')
  const portalData = {
    facilityId: A.pointId, customerId: '199001011234', customerIdAgency: '260', powerOfAttorneyReference: 'FULLMAKT', customerName: 'Syntetisk Kund', customerAddress: 'Nya gatan 2', customerPostalCode: '12345', customerCity: 'Provstad', customerCountry: 'SE',
    siteAddress: 'Nya gatan 2', sitePostalCode: '12345', siteCity: 'Provstad', siteCountry: 'SE', gridAreaId: GRID.area, agreementStartDateTime: `${moveIn.replaceAll('-', '')}0000`, validityDateTime: `${moveIn.replaceAll('-', '')}0000`, reasonForTransaction: 'Z23', registers: [],
    dependentConditionFacts: { market: 'electricity', invoiceeObjects: [{ ...selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', [street], 'SE2', '12345', 'Provstad') }] },
  }
  const draft = await buildProdatZ03FromSwitch({
    actorUserId: A.registrar, senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', applicationReference: '23-DDQ-PRODAT', environment: 'test',
    switchRequest: { id: 'switch', customer_contract_id: A.contract, company_id: A.company, customer_id: A.customer, site_id: A.site, metering_point_id: A.point, grid_owner_id: 'owner', requested_start_date: moveIn, request_type: 'move_in', status: 'draft', current_supplier_name: null, power_of_attorney_id: 'poa', validation_snapshot: { portalData } },
    site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, grid_owner_id: 'owner', move_in_date: moveIn, street: 'Nya gatan 2', postal_code: '12345', city: 'Provstad' },
    meteringPoint: { id: A.point, company_id: A.company, site_id: A.site, customer_id: A.customer, meter_point_id: A.pointId, ediel_metering_point_id: A.pointId, grid_owner_id: 'owner' }, gridOwner: { id: 'owner', ediel_id: GRID.ediel, owner_code: GRID.area },
  } as unknown as Parameters<typeof buildProdatZ03FromSwitch>[0])
  return { raw: draft.rawPayload!, segments: draft.rawPayload!.split("'"), parsed: draft.parsedPayload as Record<string, unknown> }
}

async function ready() {
  await must(reviewContractSource(db, A, await must(archiveContractSource(db, A, 'contract_requested_method', methodClaims))))
}
const customerSegment = (segments: string[]) => segments.find(segment => segment.startsWith('NAD+UD+'))
/** Sparar meddelandet med den förberedda källan och kör databasens kontroll före sändning. Inget sänds. */
async function storeForSending(z03: Awaited<ReturnType<typeof buildZ03LK>>) {
  const message = '26700000-0000-4000-8000-000000009101'
  await db.exec('set local session_replication_role = replica')
  await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, customer_id, site_id, metering_point_id, raw_payload, immutable_payload_hash, immutable_rendered_at, created_by)
    values ($1, $2, 'outbound', 'PRODAT', 'Z03', 'test', $3, $4, $5, $6, $7, now(), $8)`, [message, A.company, A.customer, A.site, A.point, z03.raw, sha256(z03.raw), A.registrar])
  await db.query(`insert into gridex_customer_masterdata.originals(message_id, company_id, preparation_id, payload_hash) values ($1, $2, $3, $4)`, [message, A.company, z03.parsed.customerMasterdataSourceContextId, sha256(z03.raw)])
  await db.exec('set local session_replication_role = origin')
  // Kontrollen körs annars inne i sändningens databasfunktioner, som servern anropar.
  await db.exec(`create function public.r4456_check_v1(message uuid, actor uuid) returns text language plpgsql security definer set search_path to 'pg_catalog' as
    $f$ begin perform gridex_customer_masterdata.require_current_v1('${A.company}', message, actor, 'send'); return 'godkänt'; end $f$`)
  return async () => { const outcome = await call<string>(db, 'service_role', 'r4456_check_v1', { message, actor: A.registrar }); return outcome.data ?? outcome.error!.message }
}

describe('Z03LK före inflyttningsdagen', () => {
  it('blir färdigt med den nya adressen och går igenom kontrollen före sändning', async () => {
    await ready()
    await approve('Gamla gatan 1', stockholmDay(-30))
    await approve('Nya gatan 2', start)
    const z03 = await buildZ03LK()
    expect(z03.segments).toContain('CAV+Z23')
    expect(z03.segments).toContain(`DTM+92:${start.replaceAll('-', '')}0000:203`)
    expect(customerSegment(z03.segments)).toContain('Nya gatan 2')
    expect(z03.raw).not.toContain('Gamla gatan')
    expect(await (await storeForSending(z03))()).toBe('godkänt')
  })

  it('bär den adress som gällde förut när leveransen börjar dagen före', async () => {
    await ready()
    await approve('Gamla gatan 1', stockholmDay(-30))
    await approve('Nya gatan 2', start)
    const customer = customerSegment((await buildZ03LK(before, 'Gamla gatan 1')).segments)
    expect(customer).toContain('Gamla gatan 1')
    expect(customer).not.toContain('Nya gatan')
  })

  it('stoppas när leveransen börjar före den enda uppgiftens första dag', async () => {
    await ready()
    await approve('Nya gatan 2', start)
    await expect(buildZ03LK(before)).rejects.toThrow(`customer_masterdata_source_held:${NONE}`)
  })

  it('stoppas tills en annan person har godkänt uppgiften', async () => {
    await ready()
    const archived = await must(archiveContractSource(db, A, 'masterdata_declaration', claims('Nya gatan 2', start)))
    expect((await reviewContractSource(db, A, archived, A.registrar)).data?.status).not.toBe('authorized')
    await expect(buildZ03LK()).rejects.toThrow(`customer_masterdata_source_held:${NONE}`)
  })

  it('ett färdigt meddelande stoppas före sändning när adressen rättas eller återkallas, men inte av en senare flytt', async () => {
    await ready()
    const moved = await approve('Nya gatan 2', start)
    const check = await storeForSending(await buildZ03LK())
    await db.exec('savepoint corrected')
    await approve('Rättgatan 4', start)
    expect(await check()).toBe('customer_masterdata_current_source_changed')
    await db.exec('rollback to savepoint corrected')
    await approve('Tredje gatan 3', stockholmDay(60))
    expect(await check()).toBe('godkänt')
    await revoke(moved)
    expect(await check()).toBe('customer_masterdata_consumed_original_copy_tombstoned')
  })
})

describe('en uppgift med en första dag i framtiden', () => {
  it('gäller inte sekunden före, men från första sekunden på dagen och därefter', async () => {
    await approve('Gamla gatan 1', stockholmDay(-30))
    await approve('Nya gatan 2', start)
    expect(await applies(new Date(Date.parse(marketMidnight(start)) - 1000).toISOString())).toBe('Gamla gatan 1')
    expect(await applies(marketMidnight(start))).toBe('Nya gatan 2')
    expect(await applies(marketMidnight(stockholmDay(15)))).toBe('Nya gatan 2')
  })

  it('ändrar inget som gäller i dag', async () => {
    await approve('Gamla gatan 1', stockholmDay(-30))
    const today = await now()
    const { sourceContextId: first, ...unchanged } = await basis(today)
    await approve('Nya gatan 2', start)
    const { sourceContextId: second, ...after } = await basis(today)
    expect(after).toEqual(unchanged)
    expect(second).toBe(first)
  })

  it('används inte i dag även om ingen annan uppgift finns', async () => {
    await approve('Nya gatan 2', start)
    expect(await applies(await now())).toBe(NONE)
    expect(await applies(marketMidnight(before))).toBe(NONE)
  })

  it('påverkar inte kundens registrerade adress i dag', async () => {
    await tamper(`insert into public.customer_addresses(company_id, customer_id, type, street_1, postal_code, city, country, is_active) values ($1, $2, 'registered', 'Registergatan 5', '12345', 'Provstad', 'SE', true)`, [A.company, A.customer])
    await approve('Nya gatan 2', start)
    expect(await basis(await now())).toMatchObject({ sourceKind: 'registered_customer_address', endUserMasterdata: { streetParts: ['Registergatan 5'] } })
    expect(await basis(marketMidnight(start))).toMatchObject({ sourceKind: 'signed_contract_masterdata', endUserMasterdata: { streetParts: ['Nya gatan 2'] } })
  })

  it('visas som godkänd, och den förra visar vilken dag den ersätts', async () => {
    const old = await approve('Gamla gatan 1', stockholmDay(-30))
    const next = await approve('Nya gatan 2', start)
    expect(await read(next)).toMatchObject({ status: 'authorized', replacedFrom: null })
    expect(Date.parse((await read(old)).replacedFrom!)).toBe(Date.parse(marketMidnight(start)))
  })

  it('som återkallas stoppar bara från sin dag, och en ny version kan sedan godkännas', async () => {
    await approve('Gamla gatan 1', stockholmDay(-30))
    await revoke(await approve('Nya gatan 2', start))
    expect(await applies(marketMidnight(before))).toBe('Gamla gatan 1')
    expect(await applies(marketMidnight(start))).toBe(REVOKED)
    await approve('Gamla gatan 1', stockholmDay(-1), { sourceVersion: 'kvar' })
    expect(await applies(marketMidnight(start))).toBe('Gamla gatan 1')
  })

  it('hindrar en version med tidigare första dag tills den är återkallad, så att två godkända inte krockar', async () => {
    await approve('Gamla gatan 1', stockholmDay(-30))
    const next = await approve('Nya gatan 2', start)
    expect((await review('Rättgatan 4', stockholmDay(-1))).outcome).toMatchObject({ status: 'held', missing: ['current_exact_native_domain_relation'] })
    await revoke(next)
    await approve('Rättgatan 4', stockholmDay(-1), { sourceVersion: 'rättad' })
    await approve('Nya gatan 2', start, { sourceVersion: 'flytt igen' })
    expect(await applies(marketMidnight(before))).toBe('Rättgatan 4')
    expect(await applies(marketMidnight(start))).toBe('Nya gatan 2')
  })

  it('måste fortfarande vara en riktig dag, och sluta efter att den börjar', async () => {
    for (const changes of [{ validFrom: 'infinity' }, { validFrom: 'ingen dag' }, { validFrom: null }, { validTo: marketMidnight(before) }, { validTo: marketMidnight(start) }]) {
      expect((await review('Nya gatan 2', start, changes)).outcome.missing).toContain('exact_signed_native_domain_claims')
    }
    expect(await applies(marketMidnight(start))).toBe(NONE)
  })

  it('i ett annat bolag påverkar inte vårt', async () => {
    await approvedBrp(db, B)
    await approve('Andra bolagets gata 9', start, {}, B)
    expect(await applies(marketMidnight(start), B)).toBe('Andra bolagets gata 9')
    expect(await applies(marketMidnight(start))).toBe(NONE)
  })
})
