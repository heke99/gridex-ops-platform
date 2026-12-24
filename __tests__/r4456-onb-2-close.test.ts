// r4456: NY.53, NY.58
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  CLIENT_A as A, CLIENT_B as B, GRIDEX, REGISTRAR, approveFully, createNewBusinessDatabase,
  decide, refusal, seed, setGate, uid,
} from './helpers/newBusinessGateDatabase'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies = on')
  for (const migration of ['20270110000000_agent_mandate', '20270110001000_agent_notice', '20270110002000_agent_evidence', '20270110003000_agent_handover_task','20270110004000_current_handover','20270110005000_lock_active_evidence','20270110006000_publication_deadline', '20270110010000_agent_handover', '20270110020000_supplier_guide','20270110031000_supplier_agent_setting','20270110032000_agent_transfer','20270110040000_expected_areas','20270110163000_agent_notice_readiness']) {
    await db.exec(readFileSync('supabase/migrations/' + migration + '.sql', 'utf8'))
  }
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const close = (company = A, notice = '2026-03-15', end = '2026-03-29', handover = 'Överlämnat enligt protokoll A') =>
  db.query('select gridex_admin_close_agent_mandate_v1($1,$2,$3,$4,$5,$6)', [company, uid(61), notice, end, handover, REGISTRAR])

it('sparar varsel och överlämning per bolag och stoppar nya affärer efter svensk slutdag', async () => {
  await approveFully(db,[A,B,GRIDEX])
  await setGate(db,true)
  expect((await decide(db,A)).proceed).toBe(true)
  for (const other of [B, GRIDEX]) expect((await refusal(db, () => close(other)))?.message).toMatch(/not_found/)
  await close()
  expect((await db.query(`select company_id, agent_notice_on::text as notice, valid_to, agent_handover, agent_closed_by
    from tenant_counterparty_relations where relation_type='ediel_transport_agent' order by company_id`)).rows).toEqual([
    {company_id:A,notice:'2026-03-15',valid_to:new Date('2026-03-29T22:00:00Z'),agent_handover:'Överlämnat enligt protokoll A',agent_closed_by:REGISTRAR},
    {company_id:B,notice:null,valid_to:null,agent_handover:null,agent_closed_by:null},
  ])
  expect((await decide(db,A)).proceed).toBe(false)
  for (const other of [B,GRIDEX]) expect((await decide(db,other)).proceed).toBe(true)
})

it('nekar omvända datum, tom överlämning och ändring av dokumenterat avslut', async () => {
  expect((await refusal(db, () => close(A,'2026-05-01')))?.message).toMatch(/invalid_notice/)
  expect((await refusal(db, () => close(A,undefined,undefined,'  ')))?.message).toMatch(/handover_required/)
  await close(A,'2026-05-01','2030-01-01','Inga öppna ärenden')
  expect((await refusal(db, () => close()))?.message).toMatch(/ended/)
  await expect(db.query('select gridex_admin_set_agent_mandate_v1($1,$2,$3,$4,null,$5)',
    [A,uid(61),'A','Mätvärden',REGISTRAR])).rejects.toThrow(/ended/)
})

it('kräver dokumenterat avslut också vid ändring från den äldre funktionen', async () => {
  await expect(db.query("select gridex_admin_set_agent_mandate_v1($1,$2,$3,$4,'2030-01-01',$5)",
    [A,uid(61),'A','Mätvärden',REGISTRAR])).rejects.toThrow(/handover_required/)
})

it('prövar hela avslutet mot anmälningsdagen och skapar en bolagsuppgift',async()=>{
  expect((await refusal(db, () => close(A,'2026-03-17')))?.message).toContain('agent_first_possible_day 2026-03-31')
  expect((await refusal(db, () => close(A,'2026-03-20','2026-04-02')))?.message).toContain('agent_first_possible_day 2026-04-07')
  await close(A,'2026-03-16')
  expect((await db.query('select company_id,relation_id,status from ediel_agent_handover_tasks')).rows)
    .toEqual([{company_id:A,relation_id:uid(61),status:'open'}])
})

it('NY.58 behåller godkännandet när slutdagen ligger tjugo dagar framåt eller senare', async () => {
  await approveFully(db,[A,B,GRIDEX])
  await setGate(db,true)
  const {rows:[{today,last}]} = await db.query<{today:string;last:string}>(`
    with d as (select (now() at time zone 'Europe/Stockholm')::date as today)
    select today::text, ((gridex_withdrawal_business_day_end_v1((today+21)::timestamp at time zone 'Europe/Stockholm')
      at time zone 'Europe/Stockholm')::date-1)::text as last from d`)
  await close(A,today,last)
  for(const company of [A,B,GRIDEX]) expect((await decide(db,company)).proceed).toBe(true)
  expect((await db.query('select * from ediel_agt_readiness where needs_retest')).rows).toEqual([])
})

it('NY.53, NY.58 mandat och avslut i test lämnar produktionens godkännanden i fred', async () => {
  await approveFully(db,[A,B,GRIDEX])
  await setGate(db,true)
  await seed(db,`insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
    select '${uid(63)}',company_id,'test',counterparty_actor_id,relation_type,is_enabled,valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on
    from tenant_counterparty_relations where id='${uid(61)}'`)
  const change = (id:string) => db.query("select gridex_admin_set_agent_mandate_v1($1,$2,'A','Prov',null,$3)", [A,id,REGISTRAR])
  await change(uid(63))
  expect((await db.query('select * from ediel_agt_readiness where needs_retest')).rows).toEqual([])
  await db.query("select gridex_admin_close_agent_mandate_v1($1,$2,'2026-03-15','2026-03-29','Prov',$3)",[A,uid(63),REGISTRAR])
  for(const company of [A,B,GRIDEX]) expect((await decide(db,company)).proceed).toBe(true)
  await change(uid(61))
  expect((await decide(db,A)).proceed).toBe(false)
  for(const company of [B,GRIDEX]) expect((await decide(db,company)).proceed).toBe(true)
})
