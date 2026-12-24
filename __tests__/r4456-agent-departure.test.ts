// r4456: NY.53, NY.58
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, OUTSIDER, REGISTRAR, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const relation = uid(61)
const cutoff = '2026-03-29T22:00:00Z' // 30 mars kl. 00 efter övergången till sommartid.
const earlier = '2026-03-29T21:59:59Z'

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await loadRetentionCatalogs(db)
  await db.exec(addProductionConstraints(false))
  await db.exec('set check_function_bodies = on')
  for (const migration of ['20270110000000_agent_mandate', '20270110001000_agent_notice', '20270110003000_agent_handover_task',
    '20270110004000_current_handover', '20270110010000_agent_handover', '20270120542300_agent_handover_followup']) await applyForwardMigration(db, migration)
  await seed(db, `insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='gridex_correction_process' on conflict do nothing;
    ${[A, B, GRIDEX, A, A].map((company, n) => {
      const own = (i: number) => uid(800 + n * 20 + i)
      const environment = n === 3 ? 'test' : 'production'
      const at = n === 4 ? cutoff : earlier
      return `
        insert into customers(id,company_id) values ('${own(1)}','${company}');
        insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,message_sent_at,contrl_status,requires_aperak,aperak_status)
          values ('${own(2)}','${company}','${environment}','outbound','PRODAT','Z01','sent','${at}','pending',true,'pending');
        insert into ediel_business_expectations(company_id,environment,source_message_id,source_operation_id,expected_family,expected_code,due_at)
          values ('${company}','${environment}','${own(2)}','${own(2)}','PRODAT','Z02','2026-04-04');
        insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,message_received_at)
          values ('${own(3)}','${company}','${environment}','inbound','PRODAT','Z04','received','${at}');
        insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,message_received_at)
          values ('${own(11)}','${company}','${environment}','inbound','PRODAT','Z05','received','${at}');
        insert into ediel_rule_reviews(company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash)
          values ('${company}','${environment}','KQ7','held_reply','${own(11)}:2','action_required',
            jsonb_build_object('edielMessageId','${own(11)}'),'{}','fixture',repeat('1',64));
        insert into customer_cases(id,company_id,customer_id,title,source_ediel_message_id)
          values ('${own(4)}','${company}','${own(1)}','Prov','${own(3)}');
        insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,source_message_id,start_date,market_start_at)
          values ('${own(5)}','${company}','${own(1)}','${own(6)}','${own(3)}','2026-03-29','2026-03-28 23:00Z');
        insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,related_message_id)
          values ('${own(7)}','${company}','${environment}','outbound','APERAK','APERAK','queued','${own(3)}');
        insert into ediel_outbox(id,company_id,environment,ediel_message_id,source_message_id,lock_key,status)
          values ('${own(8)}','${company}','${environment}','${own(7)}','${own(3)}','${own(8)}','queued');
        insert into grid_owner_data_requests(id,company_id,customer_id,request_scope,status,sent_at)
          values ('${own(9)}','${company}','${own(1)}','meter_values','sent','${at}');
        insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,message_sent_at,grid_owner_data_request_id)
          values ('${own(10)}','${company}','${environment}','outbound','UTILTS','E73','sent','${at}','${own(9)}');
      `
    }).join('\n')}`)
}, 180_000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const close = () => db.query(`update tenant_counterparty_relations set agent_notice_on='2026-03-16', valid_to=$3,
  agent_closed_at=now(),agent_closed_by=$4,agent_handover='Överlämnat i provet',agreement_updated_by=$4
  where company_id=$1 and id=$2`, [A, relation, cutoff, REGISTRAR])

const read = async (company = A, actor = REGISTRAR, mandate = relation) => {
  await db.exec('set local role service_role')
  const result = (await db.query<{ facts: unknown }>('select public.gridex_agent_handover_followup_v1($1,$2,$3) facts', [company, mandate, actor])).rows[0].facts
  await db.exec('reset role')
  return result
}
const open = { pendingBusiness: 1, heldReplies: 1, awaitingAck: 1, replyQueue: 1, activeSupplies: 1, readingRequests: 1 }

it('visar bolagets väntande svar, kvittenser och mätvärden även när ärendena lämnats över', async () => {
  expect(await read()).toBeNull()
  await close()
  expect(await read()).toEqual(open)
  for (const company of [B, GRIDEX]) expect(await read(company)).toBeNull()
  expect(await read(A, REGISTRAR, uid(62))).toBeNull()
  const { rows } = await db.query<{ ids: string[] }>(`select gridex_current_agent_handover_v1($1,$2)->'open_case_ids' ids`, [A, relation])
  expect(rows[0].ids).toEqual([uid(804), uid(884)])
  await db.query('select gridex_complete_agent_handover_v2($1,$2,$3,$4)', [A, relation, REGISTRAR, rows[0].ids])
  expect(await read()).toEqual(open)
  expect((await db.query(`select status from customer_cases where company_id=$1 order by id`, [A])).rows).toEqual(Array(3).fill({ status: 'open' }))
  const queue = await db.query("select count(*)::int n from ediel_outbox where company_id=any($1) and status='queued'", [[A, B, GRIDEX]])
  expect(queue.rows).toEqual([{ n: 5 }])
})

it('räknar bara aktuella bevakningar och håller kvittens av uppdrag och kvittens av meddelande åtskilda', async () => {
  await close()
  await seed(db, `update ediel_business_expectations set status='fulfilled' where company_id='${A}' and source_message_id='${uid(802)}';
    update ediel_messages set contrl_status='accepted',aperak_status='accepted' where company_id='${A}' and id='${uid(802)}';
    update ediel_rule_reviews set status='resolved',resolved_at=now(),resolved_by='${REGISTRAR}',resolution='Klart'
      where company_id='${A}' and subject_key='${uid(811)}:2';
    update ediel_outbox set status='sent',sent_at=now() where company_id='${A}' and id='${uid(808)}';
    update grid_owner_data_requests set status='received' where company_id='${A}' and id='${uid(809)}';
    update customer_supply_periods set market_end_at='${cutoff}' where company_id='${A}' and id='${uid(805)}'`)
  expect(await read()).toEqual({ pendingBusiness: 0, heldReplies: 0, awaitingAck: 0, replyQueue: 0, activeSupplies: 0, readingRequests: 0 })
})

it('bevarar tidpunkten i mottagningsbeviset när en kvittens hanteras sent och leveransen är oviss', async () => {
  await close()
  await seed(db, `update ediel_messages set message_received_at='${cutoff}' where id='${uid(803)}';
    insert into gridex_ediel_technical_ack.sources(source_message_id,source_company_id,company_id,environment,payload_sha256,
      observed_at,source_received_at,status,evidence)
      values ('${uid(803)}','${A}','${A}','production',repeat('a',64),'${cutoff}','${cutoff}','ready',
        jsonb_build_object('assignmentAt','${earlier}'));
    update ediel_outbox set status='delivery_uncertain' where id='${uid(808)}'`)
  expect(await read()).toEqual(open)
  await seed(db, `update ediel_outbox set source_message_id='${uid(823)}' where id='${uid(808)}'`)
  expect(await read()).toEqual({ ...open, replyQueue: 0 })
})

it.each(['UTILTS_ERR', 'UTILTS'])('följer upp felsvar på mätvärden med familj %s', async family => {
  await close()
  await seed(db, `update ediel_messages set message_family='UTILTS',message_code='E66' where id='${uid(803)}';
    update ediel_messages set message_family='${family}',message_code='ERR' where id='${uid(807)}';
    update ediel_messages set utilts_err_status='pending' where id='${uid(810)}'`)
  expect(await read()).toMatchObject({ replyQueue: 1, awaitingAck: 2 })
})

it('använder bekräftade leveransdatum när exakta marknadstider saknas', async () => {
  await close()
  await seed(db, `update customer_supply_periods set market_start_at=null, end_date='2026-03-30', actual_end_date='2026-03-29'
    where id='${uid(805)}'`)
  expect(await read()).toEqual({ ...open, activeSupplies: 0 })
  await seed(db, `update customer_supply_periods set actual_end_date='2026-03-30' where id='${uid(805)}'`)
  expect(await read()).toEqual(open)
})

it('nekar en annan användare och direktåtkomst från en klient', async () => {
  await close()
  expect((await refusal(db, () => read(A, OUTSIDER)))?.message).toContain('agent_handover_forbidden')
  expect((await db.query(`select bool_or(has_function_privilege(r,'public.gridex_agent_handover_followup_v1(uuid,uuid,uuid)','execute')) exposed
    from unnest(array['anon','authenticated']) r`)).rows).toEqual([{ exposed: false }])
})
