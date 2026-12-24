// r4456: NY.66, PF.13, PB.06, GD3, GD4, NY.61, GD5, GD6, SV.10
import { MANDATE_STEPS } from '@/lib/production/companySettings'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { calculateStatement, type StatementBasis } from '@/lib/production/compensationMonth'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
let db: PGlite
const id = (n: number) => `39000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const fixed = { name: 'Fast', kind: 'fixed', adjustmentOrePerKwh: '0', fixedOrePerKwh: '50', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero' }
const value = async <T>(sql: string, params: unknown[] = []) => Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0])[0] as T
const read = (n = 1, actor = id(10 + n)) => value<StatementBasis[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)', [id(n), '2027-01', actor,id(n+50)])
const save = (b: StatementBasis, n = 1, result = calculateStatement(b)) =>
  value<{id: string; supersedesId: string | null; invoiceable: boolean; replayed: boolean; alert: string | null; holds: unknown[]}>(
    'select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6)', [id(n), '2027-01', id(10+n), b.supplyPeriodId, JSON.stringify(b), JSON.stringify(result)])
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) }, ['ediel.energy_sharing.manage','billing_underlay.write','customers.read','masterdata.write'])
  await db.exec(addProductionConstraints(false))
  await db.exec('grant usage on schema auth to authenticated')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  for (const migration of ['20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings','20261229400000_ediel_customer_vat_status','20270120000004_production_brp_gaps','20270120000005_production_brp_read_only','20270120390000_production_compensation','20270120390001_production_term_notice','20270120390002_production_term_selection','20270120390003_production_daily_mandate','20270120390004_production_vat_delivery_order','20270120390005_production_daily_registration',
    '20270120400000_production_self_billing_agreement','20270120400001_production_self_billing_documents','20270120400003_self_billing_response','20270120400004_self_billing_card',
    '20270120400005_self_billing_vat_limit','20270120400006_self_billing_corrections','20270120400007_self_billing_correction_target',
    '20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient','20270120409999_energy_sharing_pair_reviews','20270120410000_production_shared_intervals','20270120410001_production_concurrent_sharing','20270120410002_sharing_review_reason',
    '20270120410003_energy_sharing_end_date','20270120410004_energy_sharing_external_supplier',
    '20270120410005_sharing_day_scope','20270120410006_sharing_delta']) await applyForwardMigration(db, migration)
  await db.exec('set session_replication_role=replica')
  for (const n of [1,2,3]) {
    const company = id(n), customer = id(n+20), site = id(n+30), point = id(n+40), supply = id(n+50)
    await db.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${customer}','${company}','K-${n}');
      insert into public.customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
      insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,product_direction,price_area_code)
        values ('${point}','${company}','${customer}','${site}','${site}','73599900000000000${n}','production','SE3');
      update public.metering_points set grid_owner_ediel_id='99999',grid_area_code='TST',ediel_metering_point_id=metering_point_id where id='${point}';
      insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process)
        values ('${supply}','${company}','${customer}','${point}','2027-01-01','2027-01-01','production_receipt_obligation');
      insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by)
        values ('${company}','receipt_terms','2026-01-01','${JSON.stringify(fixed)}','${id(n+10)}');
      insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
        select '${company}','${customer}','${site}','${point}','${supply}',t,t+interval '15 minutes',1.25,'ediel_utilts','${id(n+60)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
        from generate_series('2027-01-01 00:00+01'::timestamptz,'2027-01-01 23:45+01',interval '15 minutes') t;
      ${n === 1 ? '' : `insert into public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
        values ('${company}','production','${id(n+70)}','ediel_transport_agent',true,'2026-01-01');`}
    `)
  }
  await db.exec('set session_replication_role=origin')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin'); await qualified() })
afterEach(async () => { await db.exec('rollback') })

// Only the upstream wire validation is substituted, inside the individual transaction.
async function qualified() {
  await db.exec(`create or replace function gridex_production_settings.own_delivery_v1(c uuid,point uuid,d date,lo timestamptz,hi timestamptz)
    returns boolean language sql as $f$ select c='${id(1)}' and d between '2027-01-01' and '2027-01-03' $f$`)
  await db.exec(`create or replace function gridex_received_sources.supply_period_source_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
    returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$`)
  await db.exec(`create or replace function gridex_billing_source.bases_v1(p_company uuid,p_values uuid[],p_precision boolean,p_capture boolean)
    returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('b',jsonb_build_object('qualified',true,'qualityEstablished',true,'quality',null,
      'version',1,'normalizedValueId',n.id,'sourceMessageId',n.source_message_id,'quantityKwh',gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i)
      from unnest(p_values) with ordinality v(id,i) join public.normalized_metering_values n on n.id=v.id and n.company_id=p_company $f$`)
}
const input = '735999000000000001', output = '735999000000000011'
async function seed(sql:string) {
  await db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
}
async function sharing(brp=true) {
  await db.exec(`create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $f$ select '2027-03-01 11:00Z'::timestamptz $f$`)
  if (brp) await db.exec(`create or replace function gridex_brp_changes.registered_brp_v1(c uuid,env text,dso text,grid text,dir text,at timestamptz)
    returns jsonb language sql as $f$ select '{"status":"authorized","brpEdielId":"99998","registryGroundId":"${id(111)}"}'::jsonb $f$`)
  await seed(`
    insert into public.ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,
      process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,
      edition,tested_association_code,effective_from,recorded_by) values ('${id(1)}','production','11111','test','test','test','test','test','DGI',
      'energy_sharing','test','{PRODAT,APERAK}','{Z13,Z14,Z15,Z18}','P26','E2SE6A','2027-01-01','${id(11)}');
    insert into public.customers(id,company_id,customer_number) values ('${id(81)}','${id(1)}','K-81');
    insert into public.customer_sites(id,company_id,customer_id) values ('${id(82)}','${id(1)}','${id(81)}');
    insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,product_direction,price_area_code)
      values ('${id(83)}','${id(1)}','${id(81)}','${id(82)}','${id(82)}','${output}','${output}','consumption','SE3');
    insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at,energy_direction)
      values ('${id(84)}','${id(1)}','${id(81)}','${id(83)}','active','2026-01-01','consumption');
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,contract_id)
      values ('${id(85)}','${id(1)}','${id(81)}','${id(83)}','2026-01-01','${id(84)}');
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
      select '${id(1)}','${id(81)}','${id(82)}','${id(83)}','${id(85)}',period_start,period_end,case when period_start='2027-01-01 00:00+01' then 0.125 else 1 end,
       'ediel_utilts','${id(86)}',gen_random_uuid(),'billable','eligible','8716867000030',period_start::text,'consumption'
      from public.normalized_metering_values where supply_period_id='${id(51)}';
    insert into public.energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,sharing_start_date,confirmed_at,created_by)
     values ('${id(87)}','${id(1)}','${id(21)}','${input}','bekraftad','2027-01-01','2027-01-01','2027-01-01','${id(11)}');
    insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values
     ('${id(88)}','${id(1)}','${id(87)}','${input}','inmatning',1,'2027-01-01','${id(11)}'),
     ('${id(89)}','${id(1)}','${id(87)}','${output}','uttag',0.5,'2027-01-01','${id(11)}')`)
}
async function review(notice=87,source=88,target:number|string=89,fraction='0.50') {
  await db.exec(`set local request.jwt.claims='{"sub":"${id(11)}","role":"authenticated"}'; set local role authenticated`)
  await value('select public.gridex_record_energy_sharing_pair_v1($1,$2,$3,$4,$5)',[id(1),id(notice),id(source),typeof target==='string'?target:id(target),JSON.stringify({
    share:fraction, validFrom:'2027-01-01',validTo:null,requestDay:'2027-01-01',networkStart:'2026-01-01',
    decisionReason:'Kontrollerat mot anmälan',evidenceReference:'Granskat prov',checks:{GD1:true,GD2:true,GD3:true,GD4:true,GD5:true,GD6:true},revoked:false,
  })])
  await db.exec('reset role')
}
it('deducts only the reviewed share, caps the exact quarter and freezes it through a reversal',async()=>{
  await sharing()
  await review()
  const [basis] = await read()
  expect(basis.intervals[0]).toMatchObject({ sharing:{caseId:id(87),hold:null,outputs:[{pointId:id(83),kwh:'0.125'}]} })
  const result = calculateStatement(basis)
  expect(result).toMatchObject({amountSekExVat:30,lines:[{kwh:'60',sharedKwh:'60',totalKwh:'120',unusedSharedKwh:'0.5'}]})
  await save(basis)
  const reversed = await value('select gridex_production_settings.self_billing_delta_v1($1,null)',[JSON.stringify(result)])
  expect(reversed).toMatchObject({kwh:'-60',sharedKwh:'-60',totalKwh:'-120',lines:[{sharedKwh:'-60',totalKwh:'-120',unusedSharedKwh:'-0.5'}]})
  for (const n of [2,3]) expect((await read(n))[0].intervals[0]).not.toHaveProperty('sharing')
})
it('refuses gross compensation despite a reviewed allocation',async()=>{
  await sharing()
  await review()
  const [b] = await read()
  const gross = structuredClone(b)
  for(const row of gross.intervals) Reflect.deleteProperty(row,'sharing')
  await expect(save(b,1,calculateStatement(gross))).rejects.toThrow(/result_invalid/)
})
it.each(['review','withdrawal','company','area','activation','brp','contract','quality'])('holds an unresolved %s',async part=>{
  await sharing(part!=='brp')
  if(part!=='review') await review()
  const sql:Record<string,string> = {
    withdrawal:`update public.normalized_metering_values set revision_status='replaced' where metering_point_id='${id(83)}'`,
    company:`update public.metering_points set company_id='${id(2)}' where id='${id(83)}'`,
    area:`update public.metering_points set price_area_code='SE4' where id='${id(83)}'`,
    activation:`update public.ediel_energy_sharing_s_activations set revoked_at=now(),revoked_by='${id(11)}'`,
    contract:`update public.customer_contracts set status='draft' where id='${id(84)}'`,
    quality:`update public.normalized_metering_values set quality_status='99' where metering_point_id='${id(83)}'`,
  }
  if(sql[part]) await seed(sql[part])
  const [basis] = await read()
  expect(await save(basis)).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
})
it('applies the signed unused-share decision without moving a shortfall between quarters',async()=>{
  await sharing()
  await review()
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...fixed,sharedUnusedCompensated:true}),id(11)])
  const [basis] = await read()
  expect(calculateStatement(basis)).toMatchObject({amountSekExVat:30.25,lines:[{kwh:'60.5',sharedKwh:'59.5',totalKwh:'120',unusedSharedKwh:'0.5'}]})
  await save(basis)
})
it('keeps formerly reviewed production on hold if the current case no longer matches',async()=>{
  await sharing()
  await review()
  const original = await save((await read())[0])
  await seed(`update public.energy_sharing_cases set sharing_start_date='2027-02-01' where id='${id(87)}'`)
  expect(await save((await read())[0])).toMatchObject({supersedesId:original.id,invoiceable:false,holds:[{code:'sharing_review'}]})
})
it('does not expose a protected recipient through the production basis',async()=>{
  await sharing()
  await review()
  await seed(`insert into public.customer_protected_identities(company_id,customer_id,registered_by) values ('${id(1)}','${id(81)}','${id(11)}')`)
  const [basis] = await read()
  expect(basis.intervals[0]).toMatchObject({sharing:{hold:'sharing_review'}})
  expect(JSON.stringify(basis)).not.toContain(id(83))
})
it('holds a closed case within its last day, then stops applying it after the declared end',async()=>{
  await sharing()
  await seed(`update public.energy_sharing_cases set status='avslutad',closed_at='2027-01-01 10:00Z',retain_until='2030-01-01'
    where id='${id(87)}'; update public.energy_sharing_case_points set valid_to='2027-01-01' where case_id='${id(87)}'`)
  expect((await read())[0].intervals[0]).toMatchObject({sharing:{hold:'sharing_review'}})
  expect(await value("select gridex_production_settings.sharing_day_v1($1,$2,'2027-01-02','[]')",[id(1),id(41)])).toBeNull()
})
it('holds a monthly reading when sharing starts after the first day of that reading',async()=>{
  const gross = calculateStatement((await read())[0])
  expect(gross.amountSekExVat).toBe(60)
  await sharing()
  await seed(`update public.energy_sharing_cases set sharing_start_date='2027-01-15' where id='${id(87)}';
    update public.customer_supply_periods set end_date='2027-01-31' where id='${id(51)}';
    update public.normalized_metering_values set revision_status='replaced'
      where supply_period_id='${id(51)}' and period_start>'2027-01-01 00:00+01';
    update public.normalized_metering_values set period_end='2027-02-01 00:00+01',quantity_kwh=120
      where supply_period_id='${id(51)}' and period_start='2027-01-01 00:00+01'`)
  const [basis] = await read()
  expect(calculateStatement(basis)).toMatchObject({invoiceable:false,holds:[{code:'production_values_invalid'}]})
  await expect(save(basis,1,gross)).rejects.toThrow(/result_invalid/)
})

// NY.66. The two independent readings allocate 0.625 + 0.375 kWh
// per quarter. No splitting of the withdrawal between producers is needed.
async function concurrent(mode:'sameCase'|'twoCases'|'sameInput', reviewed=true) {
  await sharing()
  const same = mode==='sameInput', joint = mode==='sameCase'
  const otherInput = same ? input : '735999000000000022'
  const notice = joint ? 87 : 97
  await seed(`
    update public.normalized_metering_values set quantity_kwh=1 where metering_point_id='${id(83)}';
    ${joint ? `update public.energy_sharing_case_points set share=0.5 where id='${id(88)}';` : `
      insert into public.energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,sharing_start_date,confirmed_at,created_by)
       values ('${id(97)}','${id(1)}','${id(same?81:91)}','${same?output:otherInput}','bekraftad','2027-01-01','2027-01-01','2027-01-01','${id(11)}');
      insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by)
       values ('${id(99)}','${id(1)}','${id(97)}','${output}','uttag',0.5,'2027-01-01','${id(11)}');`}
    insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by)
     values ('${id(98)}','${id(1)}','${id(notice)}','${otherInput}','inmatning',0.5,'2027-01-01','${id(11)}')`)
  if (!same) await seed(`
    insert into public.customers(id,company_id,customer_number) values ('${id(91)}','${id(1)}','K-91');
    insert into public.customer_sites(id,company_id,customer_id) values ('${id(92)}','${id(1)}','${id(91)}');
    insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,
      product_direction,price_area_code,grid_owner_ediel_id,grid_area_code)
      values ('${id(93)}','${id(1)}','${id(91)}','${id(92)}','${id(92)}','${otherInput}','${otherInput}','production','SE3','99999','TST');
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process)
      values ('${id(95)}','${id(1)}','${id(91)}','${id(93)}','2027-01-01','2027-01-01','production_receipt_obligation');
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
      select '${id(1)}','${id(91)}','${id(92)}','${id(93)}','${id(95)}',period_start,period_end,0.75,
       'ediel_utilts','${id(96)}',gen_random_uuid(),'billable','eligible','8716867000030',period_start::text,'production'
      from public.normalized_metering_values where supply_period_id='${id(51)}'`)
  await review()
  if(reviewed) await review(notice,98,joint?89:99,same?'0.25':'0.50')
}

it.each(['sameCase','twoCases'] as const)('allows verified concurrent producers exactly at the withdrawal (%s)',async mode=>{
  await concurrent(mode)
  const [basis]=await read()
  expect(calculateStatement(basis)).toMatchObject({amountSekExVat:30,lines:[{kwh:'60',sharedKwh:'60',unusedSharedKwh:'0'}]})
  expect(JSON.stringify(basis)).not.toContain(id(93))
  await save(basis)
  const [second] = await value<StatementBasis[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)',[id(1),'2027-01',id(11),id(95)])
  expect(calculateStatement(second)).toMatchObject({amountSekExVat:18,lines:[{kwh:'36',sharedKwh:'36'}]})
  await save(second)
})
it('combines only explicit shares for the same producer and withdrawal in distinct cases',async()=>{
  await concurrent('sameInput')
  const [basis]=await read()
  expect(basis.intervals[0].sharing).toMatchObject({caseIds:[id(87),id(97)],share:'0.75',outputs:[{share:'0.75',kwh:'0.9375'}]})
  expect(calculateStatement(basis)).toMatchObject({amountSekExVat:15,lines:[{kwh:'30',sharedKwh:'90'}]})
  await save(basis)
})
it.each(['missingReview','missingQuarter','unverified','excess','withdrawn'] as const)('holds concurrent claims on %s',async part=>{
  await concurrent('twoCases',part!=='missingReview')
  const change = {
    missingReview:'',
    missingQuarter:"revision_status='replaced'",
    unverified:"quality_status='99'",
    excess:'quantity_kwh=0.752',
    withdrawn:"billing_gate_status='pending_match'",
  }[part]
  if(change) await seed(`update public.normalized_metering_values set ${change}
    where metering_point_id='${id(93)}' and period_start='2027-01-01 05:00+01'`)
  const [basis]=await read()
  expect(await save(basis)).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
})
it('freezes the competing source and rechecks the exact quarter even below the limit',async()=>{
  await concurrent('twoCases')
  const [basis]=await read()
  await seed(`update public.normalized_metering_values set quantity_kwh=0.748
    where metering_point_id='${id(93)}' and period_start='2027-01-01 05:00+01'`)
  await db.exec('savepoint stale_source')
  await expect(save(basis)).rejects.toThrow(/basis_changed/)
  await db.exec('rollback to savepoint stale_source')
  const [after]=await read()
  expect(calculateStatement(after)).toMatchObject({amountSekExVat:30,lines:[{kwh:'60',sharedKwh:'60'}]})
  await save(after)
})
it('prevents a competing source from another company or with a protected identity from being inferred',async()=>{
  await concurrent('twoCases')
  await seed(`insert into public.customer_protected_identities(company_id,customer_id,registered_by) values ('${id(1)}','${id(91)}','${id(11)}')`)
  expect((await read())[0].intervals[0].sharing).toEqual({hold:'sharing_review'})
  await seed(`update public.metering_points set company_id='${id(2)}' where id='${id(93)}'`)
  expect((await read())[0].intervals[0].sharing).toEqual({hold:'sharing_review'})
})
it('requires a new supported decision to clear an excessive joint claim',async()=>{
  await concurrent('twoCases')
  await seed(`update public.normalized_metering_values set quantity_kwh=1 where metering_point_id='${id(93)}'`)
  const before = await save((await read())[0])
  expect(before).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
  await review(97,98,99,'0.375')
  const [restored]=await read()
  expect(calculateStatement(restored)).toMatchObject({amountSekExVat:30,lines:[{kwh:'60',sharedKwh:'60'}]})
  expect(await save(restored)).toMatchObject({supersedesId:before.id})
})

it('checks sharing before, during and after a single agent day',async()=>{
  await seed(`
    update public.customer_supply_periods set end_date='2027-01-03' where id='${id(51)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(51)}',t,t+interval '15 minutes',1.25,'ediel_utilts','${id(61)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('2027-01-02 00:00+01'::timestamptz,'2027-01-03 23:45+01',interval '15 minutes') t;
    insert into public.tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,valid_to)
    values ('${id(201)}','${id(1)}','production','${id(202)}','ediel_transport_agent',true,'2027-01-02 00:00+01','2027-01-03 00:00+01');
  `)
  await sharing()
  await review()
  const [uncovered]=await read()
  expect(uncovered.agentCoverage).toEqual({'2027-01-01':'own','2027-01-02':id(201),'2027-01-03':'own'})
  expect(calculateStatement(uncovered).holds).toEqual([{code:'mandate_missing',day:'2027-01-02'}])
  for(const [day,included] of [['2027-01-02',true],['2027-01-03',false]]) {
    await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by)
     values ($1,'production_contract',$2,$3,$4)`,[id(1),day,JSON.stringify(Object.fromEntries(MANDATE_STEPS.map(([step])=>[step,included?{included}:{included,responsible:'Kundbolaget'}]))),id(11)])
  }
  const [b]=await read()
  expect(b.agentCoverage).toEqual({'2027-01-01':'own','2027-01-02':id(201),'2027-01-03':'own'})
  expect(b.intervals).toHaveLength(288)
  expect(calculateStatement(b).amountSekExVat).toBe(90)
  const receipt=await save(b)
  expect(receipt.holds).toMatchObject([{code:'vat_status_missing'}])
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({status:'exempt',validFrom:'2027-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01'})])
  const correction=await save((await read())[0])
  expect(correction).toMatchObject({invoiceable:true,supersedesId:receipt.id})
  expect(await value('select amount_ore::int from gridex_production_settings.compensation_statements where id=$1',[correction.id])).toBe(9000)
})

it('keeps unregistered own production on hold even with approved sharing',async()=>{
  await sharing()
  await review()
  await db.exec(`create or replace function gridex_production_settings.own_delivery_v1(c uuid,point uuid,d date,lo timestamptz,hi timestamptz)
    returns boolean language sql as $f$ select false $f$`)
  const [uncovered]=await read()
  expect(uncovered.agentCoverage).toEqual({'2027-01-01':null})
  expect((await save(uncovered)).holds).toMatchObject([{code:'mandate_missing',day:'2027-01-01'}])
})

it('GD4 keeps the last reviewed sharing day and removes the deduction only after it, including on correction',async()=>{
  await seed(`update public.customer_supply_periods set end_date='2027-01-02' where id='${id(51)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(51)}',t,t+interval '15 minutes',1.25,
      'ediel_utilts','${id(61)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('2027-01-02 00:00+01'::timestamptz,'2027-01-02 23:45+01',interval '15 minutes') t`)
  await sharing()
  await review()
  const [before] = await read()
  expect(calculateStatement(before).amountSekExVat).toBe(60)
  const original = await save(before)
  await db.exec(`set local request.jwt.claims='{"sub":"${id(11)}","role":"authenticated"}'; set local role authenticated`)
  await value("select public.gridex_energy_sharing_end_v1($1,$2,'2027-01-01','Bekräftat avslut')",[id(1),id(87)])
  await db.exec('reset role')
  const [after] = await read()
  expect(after.intervals[95]).toMatchObject({sharing:{caseId:id(87),share:'0.5'}})
  expect(after.intervals[96]).not.toHaveProperty('sharing')
  expect(calculateStatement(after)).toMatchObject({amountSekExVat:90,lines:[{kwh:'180',sharedKwh:'60',totalKwh:'240'}]})
  expect(await save(after)).toMatchObject({supersedesId:original.id})
  expect(await value("select gridex_production_settings.sharing_day_v1($1,$2,'2027-02-01','[]')",[id(1),id(41)])).toBeNull()
})

async function externalSharing() {
  await sharing()
  await seed(`delete from public.energy_sharing_case_points where id='${id(89)}'`)
  await db.exec(`set local request.jwt.claims='{"sub":"${id(11)}","role":"authenticated"}'; set local role authenticated`)
  const externalPoint = await value<string>("select public.gridex_energy_sharing_add_external_v1($1,$2,$3,0.5,'2027-01-01',null,$4)",
    [id(1),id(87),'735999000000000022','Bekräftat av mottagarens elhandlare'])
  await db.exec('reset role')
  await review(87,88,externalPoint)
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({status:'exempt',validFrom:'2027-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01'})])
  return externalPoint
}

it('NY.61 GD4 deducts a verified external share without fabricating a withdrawal quantity',async()=>{
  const externalPoint = await externalSharing()
  const [basis] = await read()
  expect(basis.intervals[0].sharing).toMatchObject({share:'0.5',outputs:[{external:true,share:'0.5',pointId:externalPoint,reviewId:expect.any(String)}]})
  expect(JSON.stringify(basis)).not.toContain('735999000000000022')
  const result = calculateStatement(basis)
  expect(result).toMatchObject({amountSekExVat:30,lines:[{kwh:'60',sharedKwh:'60',totalKwh:'120'}]})
  expect(result.lines[0]).not.toHaveProperty('unusedSharedKwh')
  expect(await save(basis)).toMatchObject({invoiceable:true})
  const reversal = await value<{lines:unknown[]}>('select gridex_production_settings.self_billing_delta_v1($1,null)',[JSON.stringify(result)])
  expect(reversal).not.toHaveProperty('unusedSharedKwh')
  expect(reversal.lines[0]).not.toHaveProperty('unusedSharedKwh')
  const wrong = structuredClone(result)
  Object.assign(wrong.lines[0],{unusedSharedKwh:'0'})
  await expect(save(basis,1,wrong)).rejects.toThrow(/result_invalid/)
})
it('NY.61 GD4 requires a measured withdrawal to reimburse unused energy',async()=>{
  await externalSharing()
  const prior = calculateStatement((await read())[0])
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...fixed,sharedUnusedCompensated:true}),id(11)])
  const [basis] = await read()
  expect(await save(basis)).toMatchObject({invoiceable:false,holds:[{code:'sharing_review'}]})
  Object.assign(prior.lines[0],{modelId:basis.models.at(-1)?.id})
  await expect(save(basis,1,prior)).rejects.toThrow(/result_invalid/)
})
