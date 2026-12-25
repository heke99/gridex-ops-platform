// r4456: NY.58
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, OUTSIDER, REGISTRAR, createNewBusinessDatabase, message, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await loadRetentionCatalogs(db)
  await seed(db, "insert into gridex_correction_process.epochs(table_name) values ('customer_cases') on conflict do nothing")
  await db.exec(addProductionConstraints(false))
  await db.exec('set check_function_bodies = on')
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110003000_agent_handover_task','20270110004000_current_handover']) {
    await applyForwardMigration(db, migration)
  }
  await applyForwardMigration(db,'20270110010000_agent_handover')
  await seed(db, [A,B,GRIDEX].map((company,i) => `
    insert into customers(id,company_id) values ('${uid(801+i)}','${company}');
    insert into customer_cases(id,company_id,customer_id,title) values ('${uid(811+i)}','${company}','${uid(801+i)}','Prov')`).join(';'))
},180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const close = (day: string) => db.query(`update tenant_counterparty_relations set agent_notice_on='2026-03-16',
  valid_to=$3::date::timestamp at time zone 'Europe/Stockholm',agent_closed_at=now(),agent_closed_by=$4,
  agent_handover='Överlämnat i provet',agreement_updated_by=$4 where company_id=$1 and id=$2`,[A,uid(61),day,REGISTRAR])
const read = async (company=A) => (await db.query<{task: {can_complete:boolean;open_case_ids:string[]} | null}>('select gridex_current_agent_handover_v1($1,$2) as task',[company,uid(61)])).rows[0].task
const complete = (ids:string[],company=A,actor=REGISTRAR) => db.query(
  'select gridex_complete_agent_handover_v2($1,$2,$3,$4)',[company,uid(61),actor,ids])
const audit = () => db.query(`select company_id,actor_user_id,entity_id,metadata->'open_case_ids' as ids
  from audit_logs where action='ediel_agent_handover_completed'`)

it('visar även ärenden som öppnas under varslet och nekar tidig kvittering på båda vägarna', async () => {
  await close('2099-01-05')
  expect(await read()).toEqual({can_complete:false,open_case_ids:[uid(811)]})
  await seed(db,`insert into customer_cases(id,company_id,customer_id,title) values ('${uid(821)}','${A}','${uid(801)}','Sent')`)
  expect(await read()).toEqual({can_complete:false,open_case_ids:[uid(811),uid(821)]})
  expect((await refusal(db, () => complete([uid(811),uid(821)])))?.message).toContain('too_early')
  await db.exec('set local role service_role')
  expect((await refusal(db, () => db.query('select gridex_complete_agent_handover_v1($1,$2,$3)',[A,uid(61),REGISTRAR])))?.message).toMatch(/permission denied|does not exist/)
  await db.exec('reset role')
  expect((await audit()).rows).toEqual([])
})

it('nekar gammal lista även med samma antal och loggar exakt den kvitterade listan en gång', async () => {
  await close('2026-03-30')
  expect(await read()).toEqual({can_complete:true,open_case_ids:[uid(811)]})
  await message(db,751,A,{ code:'Z04', direction:'inbound', environment:'test' })
  await seed(db,`update customer_cases set status='resolved' where company_id='${A}' and id='${uid(811)}';
    insert into customer_cases(id,company_id,customer_id,title,source_ediel_message_id) values
      ('${uid(821)}','${A}','${uid(801)}','Sent',null),('${uid(822)}','${A}','${uid(801)}','Test','${uid(751)}')`)
  for (const other of [B,GRIDEX]) {
    expect(await read(other)).toBeNull()
    expect((await refusal(db, () => complete([uid(821)],other)))?.message).toContain('not_found')
  }
  expect((await refusal(db, () => complete([uid(821)],A,OUTSIDER)))?.message).toContain('forbidden')
  for (const stale of [[],[uid(811)],[uid(821),uid(812)]]) {
    expect((await refusal(db, () => complete(stale)))?.message).toContain('changed')
  }
  expect((await audit()).rows).toEqual([])
  expect(await read()).toEqual({can_complete:true,open_case_ids:[uid(821)]})
  await complete([uid(821)])
  expect(await read()).toBeNull()
  expect((await refusal(db, () => complete([uid(821)])))?.message).toContain('not_found')
  expect((await audit()).rows).toEqual([{company_id:A,actor_user_id:REGISTRAR,entity_id:uid(61),ids:[uid(821)]}])
  expect((await db.query('select status,open_case_ids from ediel_agent_handover_tasks where company_id=$1',[A])).rows)
    .toEqual([{status:'done',open_case_ids:[uid(821)]}])
  expect((await db.query('select status from customer_cases where company_id=$1 and id=$2',[A,uid(821)])).rows).toEqual([{status:'open'}])
})
