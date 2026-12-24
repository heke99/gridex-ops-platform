// r4456: PB.03, NY.53, NY.63
// Ett redan sänt Z03 går att återta (Z03C) även när kunduppgifterna har rättats eller återkallats efteråt,
// och då med de uppgifter det sändes med. Ett osänt Z03 stoppas som förut. Proven går mot hela databasen i
// PGlite; hela vägen från handläggarens begäran prövas i det nativa provet. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { A, approvedBrp, archiveContractSource, B, call, createRegisteredSupplyDatabase, marketMidnight, masterdataClaims, must, reviewContractSource, sha256, stockholmDay, type Archived, type Tenant } from './helpers/registeredSupplyBasisFixture'

const id = (n: number) => `26700000-0000-4000-8000-0000000${String(n).padStart(5, '0')}`
const ORIGINAL = id(91001), SWITCH = id(91002)
const start = stockholmDay(14)
let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  // Två delar har egna prov och är ersatta här: ärendets egen prövning och mottagarens kvitto på att meddelandet togs emot.
  await db.exec(`create table public.r4456_receipts(message_id uuid);
    create or replace function gridex_ediel_transport.accepted_source_projection_current_v1(p_message public.ediel_messages) returns jsonb language sql security definer as
      $f$ select '{}'::jsonb from public.r4456_receipts where message_id = p_message.id $f$;
    create or replace function gridex_switch_cancellations.context_v1(c uuid, sw uuid, actor uuid, prepare_execution boolean default true) returns jsonb language sql security definer as
      $f$ select jsonb_build_object('status', 'authorized', 'originalMessageId', m.id, 'customerId', m.customer_id, 'originalHash', m.immutable_payload_hash) from public.ediel_messages m where m.id = '${ORIGINAL}' $f$;
    create function public.r4456_check_v1(company uuid, message uuid, actor uuid, phase text) returns text language plpgsql security definer set search_path to 'pg_catalog' as
      $f$ begin perform gridex_customer_masterdata.require_current_v1(company, message, actor, phase); return 'godkänt'; end $f$`)
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin'); for (const t of [A, B]) await approvedBrp(db, t) })
afterEach(async () => { await db.exec('rollback') })

async function tamper(statement: string, params: unknown[] = []) {
  await db.exec('set local session_replication_role = replica')
  await db.query(statement, params)
  await db.exec('set local session_replication_role = origin')
}
const approve = async (street: string, t: Tenant = A) => {
  const archived = await must(archiveContractSource(db, t, 'masterdata_declaration', { ...masterdataClaims, sourceVersion: street, endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: [street] } }))
  expect(await must(reviewContractSource(db, t, archived))).toMatchObject({ status: 'authorized' })
  return archived
}
const revoke = (artifact: Archived) => must(call(db, 'service_role', 'ediel_revoke_customer_masterdata_source_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_artifact_id: artifact.artifactId, p_reason: 'Fel adress' }))
const prepare = (t: Tenant = A) => must(call<{ sourceContextId: string }>(db, 'service_role', 'ediel_prepare_customer_masterdata_v1', { p_company_id: t.company, p_customer_id: t.customer, p_actor_user_id: t.registrar, p_as_of: marketMidnight(start), p_environment: 'test' }))
const wire = (street: string) => `UNA:+.? 'UNB+UNOC:3+40001:14+54321:14+261201:1200+I1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+1+9'NAD+UD+199001011234:SE2:260++Syntetisk Kund+${street}+Provstad++12345+SE'UNT+4+1'UNZ+1+I1'`

/** Z03 med den adress som gäller nu, sparat och bundet till sitt underlag. `sent` = mottagaren har tagit emot det. */
async function z03(street: string, sent: boolean) {
  const { sourceContextId } = await prepare(), raw = wire(street)
  await tamper(`insert into public.ediel_messages(id, company_id, direction, message_standard, message_family, message_code, environment, customer_id, raw_payload, immutable_payload_hash, immutable_rendered_at, created_by, intent_id, communication_route_id, status, message_sent_at)
    values ($1, $2, 'outbound', 'edifact', 'PRODAT', 'Z03', 'test', $3, $4, $5, now(), $6, $7, $8, $9, $10)`, [ORIGINAL, A.company, A.customer, raw, sha256(raw), A.registrar, id(91003), id(91004), sent ? 'sent' : 'queued', sent ? new Date().toISOString() : null])
  if (sent) await db.query(`insert into public.r4456_receipts values ($1)`, [ORIGINAL])
  await tamper(`insert into gridex_customer_masterdata.originals(message_id, company_id, preparation_id, payload_hash) values ($1, $2, $3, $4)`, [ORIGINAL, A.company, sourceContextId, sha256(raw)])
  await tamper(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, request_type, incoming_supplier_name, outbound_z03_message_id) values ($1, $2, $3, $4, $5, 'switch', 'Syntetisk leverantör', $6)`, [SWITCH, A.company, A.customer, A.site, A.point, ORIGINAL])
  return sourceContextId
}
/** Gatan återtagandet får bära, eller koden som stoppar det. */
const cancellation = async (company = A.company, actor = A.registrar) => {
  const outcome = await call<{ endUserMasterdata: { streetParts: string[] } }>(db, 'service_role', 'ediel_switch_cancellation_customer_masterdata_basis_v1', { p_company_id: company, p_switch_id: SWITCH, p_actor_user_id: actor })
  return outcome.data ? outcome.data.endUserMasterdata.streetParts[0] : outcome.error!.message
}
const check = async (phase: string, company = A.company, actor = A.registrar) => {
  const outcome = await call<string>(db, 'service_role', 'r4456_check_v1', { company, message: ORIGINAL, actor, phase })
  return outcome.data ?? outcome.error!.message
}
const CHANGED = 'customer_masterdata_current_source_changed'
const GONE = 'customer_masterdata_consumed_original_copy_tombstoned'

describe('ett sänt Z03', () => {
  it('går att återta med originalets uppgifter när adressen har rättats', async () => {
    await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    expect(await cancellation()).toBe('Första gatan 1')
    await approve('Rätta gatan 2')
    expect(await cancellation()).toBe('Första gatan 1')
    // Ett nytt meddelande får den rättade adressen.
    expect(await prepare()).toMatchObject({ endUserMasterdata: { streetParts: ['Rätta gatan 2'] } })
  })

  it('går att återta med originalets uppgifter när underlaget är återkallat', async () => {
    const source = await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    await revoke(source)
    expect(await cancellation()).toBe('Första gatan 1')
    expect(await prepare()).toMatchObject({ status: 'held' })
  })

  it('går att läsa med sitt eget underlag efter både rättelse och återkallelse', async () => {
    const source = await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    await revoke(await approve('Rätta gatan 2'))
    await revoke(source)
    expect(await check('read')).toBe('godkänt')
  })

  it('återtas bara av en aktiv handläggare med behörighet i det egna bolaget', async () => {
    await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    await approve('Rätta gatan 2')
    expect(await cancellation(A.company, B.registrar)).toBe('customer_life_event_actor_forbidden')
    await tamper(`update public.company_memberships set status = 'suspended' where user_id = $1`, [A.registrar])
    expect(await cancellation()).toBe('customer_life_event_actor_forbidden')
    expect(await check('read')).toBe('customer_life_event_actor_forbidden')
  })

  it('återtas inte från ett annat bolag', async () => {
    await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    expect(await cancellation(B.company, B.registrar)).toBe('customer_masterdata_cancellation_original_scope_required')
    expect(await check('prepare', B.company, B.registrar)).toBe('customer_masterdata_message_required')
  })

  it('kan inte återtas med ett annat bolags underlag, inte ens när uppgifterna är likadana', async () => {
    await approve('Första gatan 1')
    await approve('Första gatan 1', B)
    await z03('Första gatan 1', true)
    const foreign = (await prepare(B)).sourceContextId
    await tamper(`update gridex_customer_masterdata.originals set preparation_id = $1 where message_id = $2`, [foreign, ORIGINAL])
    await approve('Rätta gatan 2')
    expect(await cancellation()).toBe('customer_masterdata_cancellation_original_scope_required')
    // Inte heller när raden är omskriven till vårt bolag och vår kund: avtalskopian i den är det andra bolagets.
    await tamper(`update gridex_customer_masterdata.preparations set company_id = $1, customer_id = $2, actor_user_id = $3 where id = $4`, [A.company, A.customer, A.registrar, foreign])
    expect(await cancellation()).toBe(GONE)
  })

  it('kan inte återtas med ett underlag som har ändrats eller som hör till ett annat innehåll', async () => {
    await approve('Första gatan 1')
    const preparation = await z03('Första gatan 1', true)
    await approve('Rätta gatan 2')
    await tamper(`update gridex_customer_masterdata.preparations set basis = jsonb_set(basis, '{endUserMasterdata,streetParts}', '["Rätta gatan 2"]') where id = $1`, [preparation])
    expect(await cancellation()).toBe(CHANGED)
    await tamper(`update gridex_customer_masterdata.preparations set basis_hash = encode(sha256(convert_to(basis::text, 'UTF8')), 'hex') where id = $1`, [preparation])
    expect(await cancellation()).toBe('customer_masterdata_actual_wire_changed')
  })

  it('stoppas som förut när avtalskopian är gallrad', async () => {
    await approve('Första gatan 1')
    const preparation = await z03('Första gatan 1', true)
    await approve('Rätta gatan 2')
    await db.exec('savepoint kept')
    await tamper(`insert into gridex_ediel_retention.contract_copy_revocations(retention_class, target_id, company_id, policy_id, review_id, source_hash, actor_user_id) values ('masterdata_preparation_agreement', $1, $2, $3, $3, $4, $5)`, [preparation, A.company, id(91009), 'a'.repeat(64), A.registrar])
    expect(await cancellation()).toBe(GONE)
    await db.exec('rollback to savepoint kept')
    await tamper(`update gridex_customer_masterdata.preparations set basis = jsonb_set(basis, '{sourceProof,rowProof,agreement_original}', 'null') where id = $1`, [preparation])
    await tamper(`update gridex_customer_masterdata.preparations set basis_hash = encode(sha256(convert_to(basis::text, 'UTF8')), 'hex') where id = $1`, [preparation])
    expect(await cancellation()).toBe(GONE)
  })
})

describe('ett Z03 som inte är sänt', () => {
  it('stoppas när adressen har rättats', async () => {
    await approve('Första gatan 1')
    await z03('Första gatan 1', false)
    expect(await check('send')).toBe('godkänt')
    await approve('Rätta gatan 2')
    expect(await check('send')).toBe(CHANGED)
    expect(await cancellation()).toBe(CHANGED)
  })

  it('stoppas när underlaget är återkallat', async () => {
    const source = await approve('Första gatan 1')
    await z03('Första gatan 1', false)
    await revoke(source)
    expect(await check('send')).toBe(GONE)
    expect(await cancellation()).toBe(GONE)
  })

  it('räknas inte som sänt bara för att statusen säger det; mottagarens kvitto måste finnas', async () => {
    await approve('Första gatan 1')
    await z03('Första gatan 1', true)
    await db.exec('delete from public.r4456_receipts')
    await approve('Rätta gatan 2')
    expect(await check('send')).toBe(CHANGED)
  })
})
