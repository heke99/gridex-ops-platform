// Förlängningsbeskeden i en databas med alla migreringar, anropade som service_role (som appen gör):
// 1. ett bolag med 250 hållna besked tränger inte undan ett annat bolags förfallande besked;
// 2. ett planerat avtalsbyte eller en ånger stoppar beskedet om det gamla avtalet, och beskedet kommer
//    tillbaka när bytet eller ångern faller bort.
// Kunder, avtal, byten och ärenden läggs in direkt i databasen: bara listan och avbrytningen prövas här.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startJourney, type Journey } from './helpers/kundresan/resa'

const id = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const BUSY = id(1), SMALL = id(2), TODAY = '2026-12-22'
let j: Journey
type Due = { company_id: string; contract_id: string; kind: string; due_total: number; notice_status: string | null }

const service = async <T>(name: string, args: Record<string, unknown>) => {
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await (supabaseService.rpc as unknown as (n: string, a: unknown) => PromiseLike<{ data: T; error: unknown }>)(name, args)
  if (error) throw new Error(JSON.stringify(error))
  return data
}
const due = (limit: number, today = TODAY) => service<Due[]>('gridex_list_due_contract_renewal_notices_v1', { p_today: today, p_limit: limit })
const cancelStale = () => service<number>('gridex_cancel_stale_contract_renewal_notices_v1', { p_today: TODAY, p_limit: 500 })
const seed = (sql: string) => j.stack.psql(`begin; set local session_replication_role = replica; ${sql}; commit;`)
const contract = (n: number, company: string, customer: string, start = '2026-03-01', type = 'variable_monthly') =>
  `insert into customer_contracts(id,company_id,customer_id,status,contract_name,contract_type,starts_at,actual_start_date,binding_months,auto_renew_enabled,auto_renew_term_months,signed_at)
   values('${id(n)}','${company}','${customer}','active','Avtal','${type}','${start}','${start}',12,true,12,'2026-02-01')`
const hold = (contractId: string, company: string, customer: string, status = 'held_unverified_sender') => service('gridex_record_contract_renewal_notice_v1', {
  p_company_id: company, p_customer_id: customer, p_contract_id: contractId, p_kind: 'binding_end_notice', p_term_end_on: '2027-03-01', p_due_by: '2026-12-31', p_status: status,
  p_channel: null, p_communication_log_id: null, p_operator_task_id: null, p_held_reason: 'verified_sender_required', p_details: {}, p_actor_user_id: null })

beforeAll(async () => {
  j = await startJourney(`${TODAY}T08:00:00Z`)
  seed(`insert into companies(id,name,slug,status) values('${BUSY}','Stora','stora','active'),('${SMALL}','Lilla','lilla','active');
    insert into customers(id,company_id,customer_type,status) values('${id(11)}','${BUSY}','private','active'),('${id(12)}','${SMALL}','private','active');
    ${Array.from({ length: 250 }, (_, index) => contract(1000 + index, BUSY, id(11))).join(';')}; ${contract(2000, SMALL, id(12), '2026-03-02')}`)
  for (let index = 0; index < 250; index += 1) await hold(id(1000 + index), BUSY, id(11))
}, 300_000)
afterAll(async () => { await j?.stack.close() })

describe('turordningen', () => {
  it('ger det lilla bolagets besked plats trots 250 äldre hållna rader i ett annat bolag', async () => {
    const rows = await due(200)
    expect(rows).toHaveLength(200)
    expect(rows.slice(0, 2).map((row) => row.company_id).sort()).toEqual([BUSY, SMALL])
    expect(rows.find((row) => row.company_id === SMALL)).toMatchObject({ contract_id: id(2000), notice_status: null, due_total: 251 })
  })

  it('tar bolagets nya besked före de hållna, och de som väntat längst först', async () => {
    seed(`${contract(1999, BUSY, id(11), '2026-03-03')}; update contract_renewal_notices set updated_at = '2026-12-20T08:00:00Z' where contract_id = '${id(1200)}'`)
    const busy = (await due(500, '2026-12-22')).filter((row) => row.company_id === BUSY)
    expect(busy.slice(0, 2).map((row) => row.contract_id)).toEqual([id(1999), id(1200)])
  })
})

describe('avtal som ändå upphör', () => {
  const mine = async () => (await due(500)).filter((row) => row.contract_id === id(2000)).map((row) => row.kind)
  const price = async () => (await service<Array<{ contract_id: string }>>('gridex_list_contract_renewal_price_work_v1', { p_today: TODAY, p_limit: 1000 })).map((row) => row.contract_id)
  const notice = async () => (await j.stack.query<{ status: string; held_reason: string | null }>(`select status, held_reason from contract_renewal_notices where contract_id = $1`, [id(2000)]))[0]

  it('ett planerat avtalsbyte avbryter beskedet och prisvalet; faller bytet bort kommer de tillbaka', async () => {
    seed(`update customer_contracts set contract_type = 'fixed' where id = '${id(2000)}';
      insert into customer_operation_tasks(id,company_id,customer_id,task_type,status,title) values('${id(77)}','${SMALL}','${id(12)}','contract_renewal_notice','open','Besked');
      insert into contract_renewal_notices(company_id,customer_id,contract_id,kind,term_end_on,due_by,status,operator_task_id) values('${SMALL}','${id(12)}','${id(2000)}','binding_end_notice','2027-03-02','2027-01-01','manual_post_required','${id(77)}')`)
    expect(await price()).toContain(id(2000))
    seed(`${contract(2001, SMALL, id(12), '2027-03-01')}; insert into customer_supply_contract_changes(id,metering_point_id,supply_period_id,company_id,customer_id,old_contract_id,new_contract_id,effective_on,status,origin)
      values('${id(90)}',gen_random_uuid(),gen_random_uuid(),'${SMALL}','${id(12)}','${id(2000)}','${id(2001)}','2027-03-01','planned','contract_signed')`)
    expect(await cancelStale()).toBe(1)
    expect(await notice()).toEqual({ status: 'cancelled', held_reason: 'contract_changing' })
    expect((await j.stack.query<{ status: string; description: string }>(`select status, description from customer_operation_tasks where id = $1`, [id(77)]))[0]).toMatchObject({ status: 'blocked', description: expect.stringContaining('Skicka inte beskedet') })
    expect(await mine()).toEqual([])
    expect(await price()).not.toContain(id(2000))

    seed(`update customer_supply_contract_changes set status = 'cancelled' where id = '${id(90)}'`)
    expect(await mine()).toEqual(['binding_end_notice'])
    expect(await price()).toContain(id(2000))
  })

  it('ett byte efter bindningstidens slut stoppar inte beskedet', async () => {
    seed(`update customer_supply_contract_changes set status = 'planned', effective_on = '2027-04-01' where id = '${id(90)}'`)
    expect(await mine()).toEqual(['binding_end_notice'])
    seed(`update customer_supply_contract_changes set status = 'cancelled' where id = '${id(90)}'`)
  })

  it('en öppen ånger stoppar beskedet; gäller den inte kommer det tillbaka; en godkänd ånger stoppar det för gott', async () => {
    seed(`insert into customer_cases(id,company_id,customer_id,customer_contract_id,case_type,status,priority,title) values('${id(91)}','${SMALL}','${id(12)}','${id(2000)}','withdrawal','action_required','high','Ånger')`)
    expect(await mine()).toEqual([])
    seed(`update customer_cases set status = 'resolved' where id = '${id(91)}'`)
    expect(await mine()).toEqual(['binding_end_notice'])
    seed(`insert into customer_withdrawal_settlements(company_id,customer_id,contract_id,received_on,status,decided_at,decided_by,basis,reason) values('${SMALL}','${id(12)}','${id(2000)}','${TODAY}','none',now(),gen_random_uuid(),'{}','Ingen ersättning')`)
    expect(await mine()).toEqual([])
    expect(await price()).not.toContain(id(2000))
  })
})
