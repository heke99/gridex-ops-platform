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
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110003000_agent_handover_task']) {
    await applyForwardMigration(db, migration)
  }
  await applyForwardMigration(db,'20270110004000_current_handover')
  await applyForwardMigration(db,'20270110010000_agent_handover')
}, 180000)
beforeEach(() => db.exec('begin').then(() => undefined))
afterEach(() => db.exec('rollback').then(() => undefined))
afterAll(async () => { await db?.close() })

const close = () => db.query(`update tenant_counterparty_relations set agent_notice_on='2026-03-16',
  valid_to='2026-03-29T22:00:00Z',agent_closed_at=now(),agent_closed_by=$3,
  agent_handover='Överlämnat i provet',agreement_updated_by=$3 where company_id=$1 and id=$2`, [A,uid(61),REGISTRAR])
const complete = (company: string, user: string) => db.query('select gridex_complete_agent_handover_v1($1,$2,$3)',[company,uid(61),user])
const tasks = () => db.query('select company_id,relation_id,assigned_to,open_case_ids,status from ediel_agent_handover_tasks')

it('skapar en uppgift med egna öppna ärenden, även utan meddelande, och lämnar ärendena orörda', async () => {
  await message(db,751,A,{ code:'Z04', direction:'inbound', environment:'test' })
  await message(db,752,A,{ code:'Z04', direction:'inbound' })
  await seed(db, [A,B,GRIDEX].map((company,i) => `
    insert into customers(id,company_id) values ('${uid(801+i)}','${company}');
    insert into customer_cases(id,company_id,customer_id,title) values ('${uid(811+i)}','${company}','${uid(801+i)}','Prov')`).join(';') + `;
    insert into customer_cases(id,company_id,customer_id,title,status,source_ediel_message_id) values
      ('${uid(821)}','${A}','${uid(801)}','Prov','closed',null),
      ('${uid(822)}','${A}','${uid(801)}','Prov','open','${uid(751)}'),
      ('${uid(823)}','${A}','${uid(801)}','Prov','awaiting_external_response','${uid(752)}')`)
  const cases = () => db.query('select id,status,updated_at from customer_cases order by id')
  const before = await cases()
  await close()
  // An identical replay leaves one task. Changing the completed handover is forbidden.
  await close()
  expect((await refusal(db, () => db.query("update tenant_counterparty_relations set agent_handover='Ändrad' where company_id=$1 and id=$2",
    [A,uid(61)])))?.message).toBe('agent_mandate_ended')
  expect((await tasks()).rows).toEqual([{company_id:A,relation_id:uid(61),assigned_to:REGISTRAR,open_case_ids:[uid(811),uid(823)],status:'open'}])
  for (const other of [B,GRIDEX]) expect((await refusal(db, () => complete(other,REGISTRAR)))?.message).toContain('not_found')
  expect((await refusal(db, () => complete(A,OUTSIDER)))?.message).toContain('forbidden')
  await db.exec('savepoint legacy')
  await complete(A,REGISTRAR)
  expect((await tasks()).rows).toMatchObject([{status:'done'}])
  await db.exec('rollback to savepoint legacy; set local role service_role')
  expect((await refusal(db, () => complete(A,REGISTRAR)))?.message).toContain('permission denied')
  await db.query('select gridex_complete_agent_handover_v2($1,$2,$3,$4)',[A,uid(61),REGISTRAR,[uid(811),uid(823)]])
  await db.exec('reset role')
  expect((await tasks()).rows).toMatchObject([{status:'done'}])
  expect((await cases()).rows).toEqual(before.rows)
})

it('lämnar även en tom lista för manuell kontroll och nekar direkt ändring', async () => {
  await close()
  expect((await tasks()).rows).toMatchObject([{company_id:A,open_case_ids:[],status:'open'}])
  await db.exec('set local role service_role')
  await expect(db.query('delete from ediel_agent_handover_tasks where company_id=$1',[A])).rejects.toThrow(/permission denied/)
})
