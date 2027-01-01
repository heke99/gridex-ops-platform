// r4456: 14.4, NY.53, G2-BRP-ANSVAR
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, B, call, createRegisteredSupplyDatabase, must, registerBrp, reviewBrp, type Tenant } from './helpers/registeredSupplyBasisFixture'

let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db,'20270120543000_brp_onboarding_register')
  await applyForwardMigration(db,'20270120680636_chosen_balance_responsible.sql')
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const status = async (value: string) => {
  await db.exec('set local session_replication_role=replica')
  await db.query('update public.companies set status=$1,is_active=false where id=$2',[value,A.company])
  await db.exec('set local session_replication_role=origin')
}
const list = (t: Tenant, user=t.registrar) => call(db,'service_role','ediel_list_company_brp_v1',{
  p_company_id:t.company,p_actor_user_id:user,
})

it('registrerar och läser i eget bolag under anslutning utan att öppna andra anrop', async () => {
  await status('onboarding')
  const registered = await must(registerBrp(db,A))
  expect((await list(A)).data).toMatchObject([{registrationId:registered.registrationId,status:'registered'}])
  expect((await list(B)).data).toEqual([])
  expect((await list(A,B.registrar)).error?.code).toBe('42501')
  expect((await registerBrp(db,A,{},B.registrar)).error?.code).toBe('42501')
  expect((await db.query("select gridex_brp_declaration_intake.actor_v1($1,$2,'archive',false) allowed",
    [A.company,A.registrar])).rows).toEqual([{allowed:false}])
  expect((await reviewBrp(db,A,registered,'approve',B.registrar)).error?.code).toBe('42501')
  // En behörig person räcker, även den som registrerade.
  expect((await must(reviewBrp(db,A,registered,'approve',A.registrar))).registryGroundId).toBeTruthy()
})

it.each(['paused','suspended','archived','closed','pending_deletion'])('nekar registrering och läsning i %s', async s => {
  await status(s)
  expect((await list(A)).error?.code).toBe('42501')
  expect((await registerBrp(db,A)).error?.code).toBe('42501')
  expect((await must(registerBrp(db,B))).registrationId).toBeTruthy()
})
