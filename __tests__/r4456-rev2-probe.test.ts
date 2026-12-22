// Granskningsprov, slås aldrig ihop. Påhittade uppgifter. Grönt = beteendet i namnet finns.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, approvedBrp, archiveContractSource, call, createRegisteredSupplyDatabase, marketMidnight, masterdataClaims, must, recordTermination, reviewContractSource, stockholmDay } from './helpers/registeredSupplyBasisFixture'
let db: PGlite
beforeAll(async () => { db = await createRegisteredSupplyDatabase() }, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
const read = () => call<{ status: string; missing?: string[]; endUserMasterdata?: { streetParts: string[] } }>(db, 'service_role', 'ediel_prepare_customer_masterdata_v1', { p_company_id: A.company, p_customer_id: A.customer, p_actor_user_id: A.registrar, p_as_of: marketMidnight(stockholmDay(14)), p_environment: 'test' })
const lodge = async (claims: Record<string, unknown>) => must(reviewContractSource(db, A, await must(archiveContractSource(db, A, 'masterdata_declaration', claims))))
it('en rättad adress kan inte godkännas och den gamla används', async () => {
  await approvedBrp(db, A)
  expect(await lodge(masterdataClaims)).toMatchObject({ status: 'authorized' })
  for (const validFrom of [masterdataClaims.validFrom, marketMidnight(stockholmDay(0))])
    expect(await lodge({ ...masterdataClaims, validFrom, sourceVersion: `2-${validFrom}`, endUserMasterdata: { ...masterdataClaims.endUserMasterdata, streetParts: ['Rättad gata 2'] } })).toMatchObject({ status: 'held', missing: ['current_exact_native_domain_relation'] })
  expect(await must(read())).toMatchObject({ status: 'authorized', endUserMasterdata: { streetParts: ['Provgatan 1'] } })
})
it('när avtalet har upphört stoppas läsningen', async () => {
  await approvedBrp(db, A)
  await lodge(masterdataClaims)
  await db.exec('set local session_replication_role = replica')
  await db.query(`update public.customer_contracts set status = 'terminated' where id = $1`, [A.contract])
  await db.exec('set local session_replication_role = origin')
  expect(await must(read())).toMatchObject({ status: 'held', missing: ['same_authentic_signed_masterdata_customer_contract'] })
})
it('en slutdag som saknas kan inte fyllas i med samma registrering', async () => {
  await recordTermination(db, A, null)
  const again = await call<{ event: { metadata: { supplyEndOn: string | null } } }>(db, 'service_role', 'gridex_record_supplier_termination_withdrawal_v2', { p_company_id: A.company, p_customer_contract_id: A.contract, p_customer_id: A.customer,
    p_terminated_at: (await db.query<{ t: string }>('select now()::text as t')).rows[0].t, p_registered_at: (await db.query<{ t: string }>('select now()::text as t')).rows[0].t, p_due_at: null, p_rule_id: null, p_edition_hash: null, p_period_from: null, p_period_mode: null, p_supply_end_on: stockholmDay(20), p_note: null, p_ground: 'Väsentligt kontraktsbrott', p_actor_user_id: A.registrar })
  expect(again.error).toBeNull()
  expect(again.data!.event.metadata.supplyEndOn).toBeNull()
})
