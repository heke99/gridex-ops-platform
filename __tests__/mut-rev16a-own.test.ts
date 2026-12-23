import { appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
// r4456: PB.03, NY.13, NY.47, NY.53, NY.63, SV.07
// Registrerat och av en andra person godkänt underlag räcker för Z03 och Z08H utan signerat
// kvitto. Proven går mot hela databasen i PGlite, med appens roller och inloggning. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, archiveRescission, B, base64, BRP, brpFieldSource, call, createRegisteredSupplyDatabase, GRID, marketMidnight, masterdataClaims, seedContract, type Tenant,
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
async function buildZ03(street = 'Provgatan 1', start = stockholmDay(21), reason = 'Z23', contract = A.contract) {
  const { buildProdatZ03FromSwitch } = await import('@/lib/ediel/prodat/compatAdapter')
  const portalData = {
    facilityId: A.pointId, customerId: '199001011234', customerIdAgency: '260', powerOfAttorneyReference: 'FULLMAKT', customerName: 'Syntetisk Kund', customerAddress: 'Provgatan 1', customerPostalCode: '12345', customerCity: 'Provstad', customerCountry: 'SE',
    siteAddress: 'Provgatan 1', siteCountry: 'SE', gridAreaId: GRID.area, agreementStartDateTime: `${start.replaceAll('-', '')}0000`, validityDateTime: `${start.replaceAll('-', '')}0000`, reasonForTransaction: reason, registers: [],
    // Det angivna värdet ska aldrig användas; fält 262 kommer från det godkända underlaget.
    balanceResponsibleId: '99999',
    dependentConditionFacts: { market: 'electricity', invoiceeObjects: [{ ...selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', [street], 'SE2', '12345', 'Provstad') }] },
  }
  return buildProdatZ03FromSwitch({
    actorUserId: A.registrar, senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', applicationReference: '23-DDQ-PRODAT', environment: 'test',
    switchRequest: { id: 'switch', customer_contract_id: contract, company_id: A.company, customer_id: A.customer, site_id: A.site, metering_point_id: A.point, grid_owner_id: 'owner', requested_start_date: start, request_type: reason === 'Z23' ? 'move_in' : 'supplier_switch', status: 'draft', current_supplier_name: 'Tidigare leverantör', power_of_attorney_id: 'poa', validation_snapshot: { portalData } },
    site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, grid_owner_id: 'owner', move_in_date: start, street: 'Provgatan 1', postal_code: '12345', city: 'Provstad' },
    meteringPoint: { id: A.point, company_id: A.company, site_id: A.site, customer_id: A.customer, meter_point_id: A.pointId, ediel_metering_point_id: A.pointId, grid_owner_id: 'owner' }, gridOwner: { id: 'owner', ediel_id: GRID.ediel, owner_code: GRID.area },
  } as unknown as Parameters<typeof buildProdatZ03FromSwitch>[0])
}


const say = (...a: unknown[]) => appendFileSync('/tmp/claude-0/s/682731197206/scratchpad/rev13a/own16.txt', a.join(' ') + '\n')
const today = stockholmDay(0)
const ud = async (...a: Parameters<typeof buildZ03>) => { const raw = (await buildZ03(...a)).rawPayload!; const s = raw.split("'"); return { ud: s.find(x => x.startsWith('NAD+UD+')), z02: s.find(x => x.startsWith('NAD+Z02+')), reason: raw.includes('Z23'), dtm: s.filter(x => x.startsWith('DTM+')) } }
const reg = async (street: string, version: string, validFrom: string, t: Tenant = A) => {
  const a = await must(archiveContractSource(db, t, 'masterdata_declaration', { ...masterdataClaims, sourceReference: 'Avtal ' + t.contract, sourceVersion: version, validFrom, endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: [street] } }))
  return { a, r: await must(reviewContractSource(db, t, a)) }
}
const next: Tenant = { ...A, contract: '26700000-0000-4000-8000-000000001f00', agreement: Buffer.from('%PDF-1.4 syntetiskt nytt avtal') }
const newContract = async () => { await db.exec('set local session_replication_role = replica'); await seedContract(db, next); await db.exec('set local session_replication_role = origin') }
const methodFor = async (t: Tenant) => expect(await must(reviewContractSource(db, t, await must(archiveContractSource(db, t, 'contract_requested_method', methodClaims))))).toMatchObject({ status: 'authorized' })

describe.skip('egna motprov 1.16', () => {
  it('e1: ny kund, inflytt om 21 dagar, validFrom i dag', async () => {
    await approvedBrp(db, A); await methodFor(A)
    expect((await reg('Nygatan 7', '1', marketMidnight(today))).r).toMatchObject({ status: 'authorized' })
    const z = await ud('Nygatan 7'); say('e1', JSON.stringify(z)); expect(z.ud).toContain('Nygatan 7'); expect(z.reason).toBe(true)
  })
  it('e2: ny kund, inflytt om 21 dagar, validFrom = inflyttningsdagen', async () => {
    await approvedBrp(db, A); await methodFor(A)
    const x = await reg('Nygatan 7', '1', marketMidnight(stockholmDay(21))); say('e2', JSON.stringify(x.r)); expect(x.r.status).toBe('held')
    const m = await rejected(() => buildZ03('Nygatan 7')); say('e2 z03', m); expect(m).toContain('customer_masterdata_source_held')
    // Vagen vidare: ny version med dagens datum
    expect((await reg('Nygatan 7', '2', marketMidnight(today))).r).toMatchObject({ status: 'authorized' })
    expect((await ud('Nygatan 7')).ud).toContain('Nygatan 7')
  })
  it('e3: befintlig kund flyttar om 21 dagar, gamla avtalet gäller ännu', async () => {
    await approvedBrp(db, A); await methodFor(A)
    await reg('Gamla gatan 1', '1', masterdataClaims.validFrom)
    await newContract(); await methodFor(next)
    expect((await reg('Nygatan 7', '1', marketMidnight(today), next)).r).toMatchObject({ status: 'authorized' })
    const z = await ud('Nygatan 7', stockholmDay(21), 'Z23', next.contract); expect(z.ud).toContain('Nygatan 7'); expect(z.ud).not.toContain('Gamla')
    // gamla avtalet upphor sedan
    await tamper(`update public.customer_contracts set status = 'terminated' where id = $1`, [A.contract])
    expect((await ud('Nygatan 7', stockholmDay(21), 'Z23', next.contract)).ud).toContain('Nygatan 7')
    // vad galler i gar och i morgon?
    for (const d of [-1, 0, 1]) { const r = await must(call<any>(db, 'service_role', 'ediel_prepare_customer_masterdata_v1', { p_company_id: A.company, p_customer_id: A.customer, p_actor_user_id: A.registrar, p_as_of: marketMidnight(stockholmDay(d)), p_environment: 'test' })); say('e3 dag', d, r.status, JSON.stringify(r.endUserMasterdata?.streetParts ?? r.missing)) }
  })
  it('b: nya avtalet ångras; gamla gäller; ny version ur gamla avtalet löser', async () => {
    await approvedBrp(db, A); await methodFor(A)
    await reg('Gamla gatan 1', '1', masterdataClaims.validFrom)
    await newContract()
    await reg('Nygatan 7', '1', marketMidnight(today), next)
    await tamper(`update public.customer_contracts set status = 'cancelled' where id = $1`, [next.contract])
    say('b', await rejected(() => buildZ03('Gamla gatan 1', stockholmDay(14), 'Z22')))
    expect((await reg('Gamla gatan 1', '2', marketMidnight(today))).r).toMatchObject({ status: 'authorized' })
    expect((await ud('Gamla gatan 1', stockholmDay(14), 'Z22')).ud).toContain('Gamla gatan 1')
  })
  it('a: samma version registrerad igen avvisas, tidigare startdag avvisas, och Z03 bär den rättade', async () => {
    await approvedBrp(db, A); await methodFor(A)
    await reg('Felgatan 1', '1', marketMidnight(stockholmDay(-3)))
    say('a samma version', JSON.stringify((await reg('Rättgatan 2', '1', marketMidnight(stockholmDay(-3)))).r))
    say('a tidigare', JSON.stringify((await reg('Rättgatan 2', '2', marketMidnight(stockholmDay(-4)))).r))
    expect((await ud('Felgatan 1', stockholmDay(14), 'Z22')).ud).toContain('Felgatan 1')
    expect((await reg('Rättgatan 2', '3', marketMidnight(stockholmDay(-3)))).r).toMatchObject({ status: 'authorized' })
    const z = await ud('Rättgatan 2', stockholmDay(14), 'Z22'); expect(z.ud).toContain('Rättgatan 2'); expect(z.z02).toContain(BRP.ediel)
  })
})
describe('sänt Z03 med fel adress', () => {
  const M = '26700000-0000-4000-8000-00000000c001'
  it.each(['rättelse', 'återkallelse'])('återtagande efter %s', async how => {
    await approvedBrp(db, A); await methodFor(A)
    const wrong = await reg('Felgatan 1', '1', masterdataClaims.validFrom)
    const draft = await buildZ03('Felgatan 1', stockholmDay(21), 'Z22')
    const ctx = String((draft.parsedPayload as any).customerMasterdataSourceContextId), raw = draft.rawPayload!, hash = createHash('sha256').update(raw).digest('hex')
    await db.exec('set local session_replication_role = replica')
    await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, customer_id, site_id, metering_point_id, created_by, raw_payload, parsed_payload, immutable_payload_hash, immutable_rendered_at, status)
      values ($1,$2,'outbound','PRODAT','Z03','test',$3,$4,$5,$6,$7,$8::jsonb,$9,now(),'sent')`, [M, A.company, A.customer, A.site, A.point, A.registrar, raw, JSON.stringify(draft.parsedPayload), hash])
    await db.query('insert into gridex_customer_masterdata.originals(message_id, company_id, preparation_id, payload_hash) values ($1,$2,$3,$4)', [M, A.company, ctx, hash])
    await db.exec('set local session_replication_role = origin')
    await db.exec(`create function public.rev16a_check(c uuid, m uuid, a uuid) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $x$ begin perform gridex_customer_masterdata.require_current_v1(c,m,a,'prepare'); return '"ok"'::jsonb; end $x$; grant execute on function public.rev16a_check(uuid,uuid,uuid) to service_role`)
    const check = async () => { const r = await call(db, 'service_role', 'rev16a_check', { c: A.company, m: M, a: A.registrar }); return JSON.stringify([r.data, r.error?.message]) }
    say('sänt före', how, await check())
    if (how === 'rättelse') expect((await reg('Rättgatan 2', '2', masterdataClaims.validFrom)).r).toMatchObject({ status: 'authorized' })
    else await must(call(db, 'service_role', 'ediel_revoke_customer_masterdata_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: wrong.a.artifactId, p_reason: 'Fel adress' }))
    say('sänt efter', how, await check())
  })
})
void [archiveRescission, base64, B, brpFieldSource, GRID, ORIGINAL, OTHER_BRP, OTHER_GRID, pdf, recordTermination, registerBrp, registerTermination, registration, reviewBrp, reviewRescission, revokeBrp, seedRunningSupply, sha256, held, productionPoint, approvedMethod, approvedMasterdata]
