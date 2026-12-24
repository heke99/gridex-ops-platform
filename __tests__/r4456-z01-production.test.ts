// r4456: KQ6, NY.02
import { expect, it } from 'vitest'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { applyForwardMigration } from './helpers/forwardMigration'

it('ett sent svar på en avvisad begäran ger exakt en uppgift i rätt bolag med driftvillkoren', async () => {
  const db = await createRegisteredSupplyDatabase()
  const request = uid(900), message = uid(901)
  try {
    await db.exec('set check_function_bodies=on')
    await applyForwardMigration(db, '20270110168000_z01_negative_aperak_ends_z02_wait.sql')
    await db.exec(addProductionConstraints(false))
    await seed(db, `
      insert into public.customer_info_requests(id,company_id,customer_id,site_id,status)
        values ('${request}','${A.company}','${A.customer}','${A.site}','negative_aperak');
      insert into public.ediel_messages(id,company_id,direction,message_family,message_code)
        values ('${message}','${A.company}','inbound','PRODAT','Z02')`)
    const hold = async (company: string) => (await db.query('select gridex_business_expectations.hold_z02_after_refusal_v1($1,$2,$3,$4) held',
      [company, request, message, A.registrar])).rows[0]
    expect(await hold(B.company)).toEqual({held:null})
    expect(await hold(A.company)).toMatchObject({held:{created:true}})
    expect(await hold(A.company)).toMatchObject({held:{created:false}})
    expect((await db.query("select company_id,customer_id from customer_operation_tasks where metadata->>'edielMessageId'=$1",[message])).rows)
      .toEqual([{company_id:A.company,customer_id:A.customer}])
  } finally { await db.close() }
}, 240000)
