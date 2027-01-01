// r4456: PM.10, NY.63, NY.64, NY.65, PM.10, PB.06, PB.09, PF.07, PF.08, PF.09, PF.10, PF.11, PF.12, PF.14
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { MANDATE_STEPS } from '@/lib/production/companySettings'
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
  for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) }, ['billing_underlay.write','customers.read','masterdata.write'])
  await db.exec(addProductionConstraints(false))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  for (const migration of ['20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings','20261229400000_ediel_customer_vat_status','20270120390000_production_compensation','20270120390001_production_term_notice','20270120390002_production_term_selection','20270120390003_production_daily_mandate','20270120390004_production_vat_delivery_order','20270120390005_production_daily_registration','20270120390006_production_market_end',
    '20270120679288_signed_contract_source_check','20270120679291_production_receipt_terms_evidence','20270120679292_production_negative_spot_proof',
    '20270120680502_production_market_day','20270120680503_negative_spot_market_day']) await applyForwardMigration(db, migration)
  // Company 1 is the registered supplier. The other companies require their actual mandates.
  await db.exec(`create or replace function gridex_production_settings.own_delivery_v1(c uuid,point uuid,d date,lo timestamptz,hi timestamptz)
    returns boolean language sql as $f$ select c='${id(1)}'::uuid $f$`)
  await db.exec('set session_replication_role=replica')
  for (const n of [1,2,3]) {
    const company = id(n), customer = id(n+20), site = id(n+30), point = id(n+40), supply = id(n+50)
    await db.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${customer}','${company}','K-${n}');
      insert into public.customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
      insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,product_direction,price_area_code)
        values ('${point}','${company}','${customer}','${site}','${site}','73599900000000000${n}','production','SE3');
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
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

// Only the upstream wire validation is substituted, inside the individual transaction.
async function qualified(meters = true) {
  await db.exec(`create or replace function gridex_received_sources.supply_period_source_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
    returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$`)
  if (meters) await db.exec(`create or replace function gridex_billing_source.bases_v1(p_company uuid,p_values uuid[],p_precision boolean,p_capture boolean)
    returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('b',jsonb_build_object('qualified',true,'qualityEstablished',true,'quality',null,
      'version',1,'normalizedValueId',n.id,'sourceMessageId',n.source_message_id,'quantityKwh',gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i)
      from unnest(p_values) with ordinality v(id,i) join public.normalized_metering_values n on n.id=v.id and n.company_id=p_company $f$`)
}
it('keeps unverified production blocked and isolates own trading and both principals', async () => {
  for (const n of [1,2,3]) {
    expect(await value('select public.ediel_production_compensation_periods_v1($1,$2,$3)',[id(n),'2027-01',id(n+10)])).toEqual([id(n+50)])
    const [basis] = await read(n)
    expect(basis).toMatchObject({ companyId:id(n), customerId:id(20+n), isAgent:n!==1, supplyPeriodId:id(n+50) })
    expect(basis.intervals).toHaveLength(96)
    expect(basis.intervals[0].qualified).toBe(false)
    expect(await save(basis,n)).toMatchObject({ invoiceable:false })
  }
  await expect(read(1,id(12))).rejects.toThrow(/forbidden/)
})
it('requires authenticated observations even when supply is qualified', async () => {
  await qualified(false)
  const [basis] = await read()
  expect(basis.intervals[0].qualified).toBe(false)
  expect((await save(basis)).holds).toMatchObject([{ code:'production_values_invalid' }])
})
it('stores amounts pending VAT, deduplicates the customer task and supersedes after VAT and cancellation', async () => {
  await qualified()
  const [basis] = await read()
  const first = await save(basis)
  expect(first).toMatchObject({ invoiceable:false, replayed:false, supersedesId:null })
  expect(await save(basis)).toMatchObject({ id:first.id, replayed:true })
  expect(await value('select amount_ore::int from gridex_production_settings.compensation_lines')).toBe(6000)
  expect(await value("select count(*)::int from public.customer_operation_tasks where task_type='production_vat_status'")).toBe(1)
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({status:'exempt',validFrom:'2027-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01'})])
  const correction = await save((await read())[0])
  expect(correction).toMatchObject({ supersedesId:first.id, invoiceable:true })
  await db.exec(`set local session_replication_role=replica; update public.customer_supply_periods set status='cancelled' where id='${id(51)}'; set local session_replication_role=origin`)
  expect(await save((await read())[0])).toMatchObject({ supersedesId:correction.id, invoiceable:false })
  await expect(db.exec('delete from gridex_production_settings.compensation_statements')).rejects.toThrow(/immutable/)
})
it('refuses a basis from another company', async () => {
  await expect(save((await read(2))[0])).rejects.toThrow(/basis/)
})
it('limits automated access to the matching active monthly owner, even for an empty company', async () => {
  const key = 'billing-monthly-prepare:'+id(4)+':2027-01'
  await db.exec(`set local session_replication_role=replica;
    insert into public.automation_locks(company_id,lock_key,lock_token,expires_at) values ('${id(4)}','${key}','${id(81)}',now()+interval '1 hour');
    insert into public.billing_automation_runs(id,company_id,period_month,created_by,lock_key,lock_token)
      values ('${id(80)}','${id(4)}','2027-01','${id(99)}','${key}','${id(81)}');
    set local session_replication_role=origin; set local role service_role`)
  const run = (token: string) => value('select public.ediel_production_compensation_inputs_v1($1,$2,$3,$4,$5)',[id(4),'2027-01',id(99),id(80),token])
  expect(await run(id(81))).toEqual([])
  await expect(run(id(82))).rejects.toThrow(/forbidden/)
})
it('sums only current annual compensation and places an exempt customer on hold above the limit', async () => {
  await qualified()
  await db.exec(`insert into gridex_production_settings.compensation_settings(company_id,exemption_warning_distance_sek,created_by)
     values ('${id(1)}',100,'${id(11)}')`)
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({status:'exempt',validFrom:'2027-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01'})])
  for (const [price,alert] of [['100000','near'],['100001','over'],['50',null]]) {
    await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
      [id(1),JSON.stringify({...fixed,fixedOrePerKwh:price}),id(11)])
    expect(await save((await read())[0])).toMatchObject({ alert, invoiceable:alert!=='over' })
  }
})
it('selects only commissioned spot prices, holding an incomplete series', async () => {
  await qualified()
  const model: Partial<typeof fixed> = { ...fixed }
  delete model.fixedOrePerKwh
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...model,kind:'quarter_hour'}),id(11)])
  await db.exec(`set local session_replication_role=replica;
    insert into public.company_market_price_sources(company_id,source_key) values ('${id(1)}','chosen'),('${id(2)}','other');
    insert into public.spot_price_intervals(source,price_area,time_start,time_end,sek_per_kwh,resolution)
     select source,'SE3','2027-01-01 00:00+01','2027-01-01 00:15+01',0.001234567,'quarter_hour' from (values ('chosen'),('other')) sources(source);
    set local session_replication_role=origin`)
  const [basis] = await read()
  expect(basis.spotPrices).toHaveLength(1)
  expect(basis.spotPrices[0]).toMatchObject({ source:'chosen',orePerKwh:'0.123456700' })
  expect((await save(basis)).holds).toMatchObject([{ code:'spot_price_missing' }])
})
it('holds delivery already present in the old production flow', async () => {
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    insert into public.billing_underlays(company_id,customer_id,metering_point_id,energy_direction,underlay_year,underlay_month)
    values ('${id(1)}','${id(21)}','${id(41)}','production',2027,1);
    set local session_replication_role=origin`)
  expect((await save((await read())[0])).holds).toContainEqual({ code:'legacy_underlay_exists' })
})
it('rejects a stale reading before storing even a held result', async () => {
  await qualified()
  const [basis] = await read()
  basis.intervals[0].kwh='0'
  await expect(save(basis)).rejects.toThrow(/basis_changed/)
})
it('forbids starting a second production path while a statement exists', async () => {
  await qualified()
  await save((await read())[0])
  await expect(db.query(`insert into public.billing_underlays(company_id,customer_id,metering_point_id,energy_direction,underlay_year,underlay_month)
    values ($1,$2,$3,'production',2027,1)`, [id(1), id(21), id(41)])).rejects.toThrow(/production_settled_separately/)
})
it('requires a separate active calculation mandate even with a receipt model', async () => {
  await qualified()
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by)
     values ($1,'production_contract','2026-01-01',$3,$2)`,[id(2),id(12),
     JSON.stringify(Object.fromEntries(MANDATE_STEPS.map(([step])=>[step,{included:true}])))])
  expect((await save((await read(2))[0],2)).holds).toMatchObject([{ code:'vat_status_missing' }])
  await db.exec(`set local session_replication_role=replica; update public.tenant_counterparty_relations set is_enabled=false
    where company_id='${id(2)}'; set local session_replication_role=origin`)
  const [basis] = await read(2)
  expect(basis.isAgent).toBe(true)
  expect((await save(basis,2)).holds).toMatchObject([{ code:'mandate_missing' }])
})
it('refuses writes under a mismatched or expired automation lease', async () => {
  const [basis] = await read()
  const key = 'billing-monthly-prepare:'+id(1)+':2027-01'
  await db.exec(`set local session_replication_role=replica;
    insert into public.automation_locks(company_id,lock_key,lock_token,expires_at) values ('${id(1)}','${key}','${id(81)}',now()+interval '1 hour');
    insert into public.billing_automation_runs(id,company_id,period_month,created_by,lock_key,lock_token)
      values ('${id(80)}','${id(1)}','2027-01','${id(99)}','${key}','${id(81)}');
    set local session_replication_role=origin;
    drop function if exists public.gridex_renew_monthly_billing_run_v1(uuid,text,uuid,uuid);
    create function public.gridex_renew_monthly_billing_run_v1(uuid,text,uuid,uuid) returns boolean language sql as 'select false';
    set local role service_role`)
  await expect(value('select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6,$7,$8)',[id(1),'2027-01',id(99),id(51),JSON.stringify(basis),JSON.stringify(calculateStatement(basis)),id(80),id(81)])).rejects.toThrow(/lease_unavailable/)
})
it('holds overlapping deliveries at a point before summing compensation', async () => {
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date,source_process)
    select company_id,customer_id,metering_point_id,start_date-1,end_date,source_process from public.customer_supply_periods where id='${id(51)}';
    set local session_replication_role=origin`)
  expect((await save((await read())[0])).holds).toMatchObject([{ code:'production_values_invalid' }])
})

it('skiljer senare erbjudanden från villkor som gäller den pågående mottagningen', async () => {
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set start_date='2026-03-01' where company_id='${id(1)}';
    update public.customers set customer_type='private' where company_id='${id(1)}';
    set local session_replication_role=origin;`)
  const add = async (scope:string, price:string) => db.query(`insert into gridex_production_settings.term_versions
    (company_id,kind,valid_from,price_model,created_by,notice_scope,notified_on)
    values ($1,'receipt_terms','2026-12-01',$2,$3,$4,case when $4='none' then null else date '2026-08-01' end)`,
    [id(1),JSON.stringify({ ...fixed, fixedOrePerKwh: price }),id(11),scope])
  await add('none','75')
  expect(calculateStatement((await read())[0]).amountSekExVat).toBe(60)
  await add('business','90')
  expect(calculateStatement((await read())[0]).amountSekExVat).toBe(60)
  await add('consumer','100')
  expect(calculateStatement((await read())[0]).amountSekExVat).toBe(120)
})
it('checks consecutive agent appointments by delivery day and refuses gaps or competing coverage',async()=>{
  await qualified()
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by)
     values ($1,'production_contract','2026-01-01',$3,$2)`,[id(2),id(12),
     JSON.stringify(Object.fromEntries(MANDATE_STEPS.map(([step])=>[step,{included:true}])))])
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set end_date='2027-01-02' where id='${id(52)}';
    update public.tenant_counterparty_relations set valid_to='2027-01-02 00:00+01' where company_id='${id(2)}';
    insert into public.tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,valid_to)
    values ('${id(201)}','${id(2)}','production','${id(202)}','ediel_transport_agent',true,'2027-01-02 00:00+01','2027-01-03 00:00+01');
    set local session_replication_role=origin`)
  const [basis]=await read(2)
  expect(basis.agentCoverage).toEqual({'2027-01-01':expect.any(String),'2027-01-02':id(201)})
  expect(basis.mandates).toHaveLength(1)
  expect((await read(1))[0].isAgent).toBe(false)
  expect((await read(3))[0].agentCoverage).toEqual({'2027-01-01':expect.any(String)})
  for (const boundary of ['2027-01-02 00:01+01','2027-01-01 23:59+01']) {
    await db.exec(`set local session_replication_role=replica;
      update public.tenant_counterparty_relations set valid_from='${boundary}' where id='${id(201)}';
      set local session_replication_role=origin`)
    const [changed]=await read(2)
    const day=boundary.substring(0,10)
    expect(changed.agentCoverage?.[day]).toBeNull()
    expect(calculateStatement(changed).holds).toContainEqual({code:'mandate_missing',day})
  }
})
it('saves covered delivery after the appointment ends, but rechecks any uncovered day in SQL',async()=>{
  await qualified()
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by)
     values ($1,'production_contract','2026-01-01',$3,$2)`,[id(2),id(12),
     JSON.stringify(Object.fromEntries(MANDATE_STEPS.map(([step])=>[step,{included:true}])))])
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(2),id(12),id(22),JSON.stringify({status:'exempt',validFrom:'2027-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01'})])
  const end = (time:string)=>db.exec(`set local session_replication_role=replica;
    update public.tenant_counterparty_relations set valid_to='${time}' where company_id='${id(2)}';
    set local session_replication_role=origin`)
  await end('2027-01-02 00:00+01')
  const [basis]=await read(2)
  const result=calculateStatement(basis)
  expect(await save(basis,2,result)).toMatchObject({invoiceable:true})
  await end('2027-01-01 23:59+01')
  const [gap]=await read(2)
  expect(calculateStatement(gap).invoiceable).toBe(false)
  await expect(save(gap,2,result)).rejects.toThrow(/result_invalid/)
})

it('reads the production scope and agent days in a read-only transaction for three companies', async () => {
  await db.exec('set transaction read only')
  expect(await value('show transaction_read_only')).toBe('on')
  for (const n of [1,2,3]) {
    expect(await value('select id from gridex_production_settings.compensation_scope_v1($1,$2,null)', [id(n),'2027-01'])).toBe(id(n+50))
    expect(await value("select gridex_production_settings.agent_coverage_v1($1,'2027-01-01','2027-01-01')", [id(n)]))
      .toEqual({ '2027-01-01':n===1 ? null : expect.any(String) })
  }
})

async function thresholdDays(days: number, status: ('exempt'|'taxable')[]) {
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set end_date=date '2027-01-01'+${days-1} where id='${id(51)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(51)}',t,t+interval '15 minutes',1.25,
      'ediel_utilts','${id(61)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('2027-01-02 00:00+01'::timestamptz,'2027-01-01 23:45+01'::timestamptz+interval '${days-1} days',interval '15 minutes') t;
    set local session_replication_role=origin`)
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...fixed,fixedOrePerKwh:'60000'}),id(11)])
  for (const [i,kind] of status.entries()) {
    await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({
      status:kind,vatNumber:kind==='taxable'?'SE000000000001':null,validFrom:'2027-01-0'+(i+1),
      registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01',
    })])
  }
  return (await read())[0]
}
it('NY.65 accepts a taxable threshold sale after an exempt delivery, also on correction', async () => {
  const basis = await thresholdDays(2,['exempt','taxable'])
  expect(calculateStatement(basis).lines).toMatchObject([
    { firstDay:'2027-01-01',amountSekExVat:72000,vatStatus:'exempt',vatSek:0 },
    { firstDay:'2027-01-02',amountSekExVat:72000,vatStatus:'taxable',vatSek:18000 },
  ])
  const first = await save(basis)
  expect(first).toMatchObject({alert:'over',invoiceable:true,holds:[]})
  expect(await save(basis)).toMatchObject({id:first.id,replayed:true})
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...fixed,fixedOrePerKwh:'61000'}),id(11)])
  expect(await save((await read())[0])).toMatchObject({supersedesId:first.id,invoiceable:true,alert:'over'})
})
it('NY.65 holds an exempt sale after the taxable threshold sale', async () => {
  const basis = await thresholdDays(3,['exempt','taxable','exempt'])
  expect(await save(basis)).toMatchObject({alert:'over',invoiceable:false,holds:[{code:'vat_limit_exceeded'}]})
})

it.each([
  ['2027-02',120001,true],['2026-12',120001,false],['2025-01',120001,false],
  ['2024-12',120001,true],['2026-01',120000,true],
] as const)('NY.65 rechecks the January correction after %s with SEK %i',async (month,amount,allowed)=>{
  const basis = await thresholdDays(1,['exempt'])
  const initial = await save(basis)
  expect(initial.invoiceable).toBe(true)
  const day = month+'-01'
  const other = {lines:[{firstDay:day,lastDay:day,amountSekExVat:amount,vatStatus:'taxable'}]}
  await db.query(`insert into gridex_production_settings.compensation_statements(company_id,customer_id,metering_point_id,
    supply_period_id,period_month,created_by,basis,result,amount_ore,invoiceable,holds)
    values ($1,$2,$3,$4,$5,$6,'{}',$7,$8,true,'[]')`,[id(1),id(21),id(41),id(51),month,id(11),JSON.stringify(other),amount*100])
  await db.query("insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms','2027-01-01',$2,$3)",
    [id(1),JSON.stringify({...fixed,fixedOrePerKwh:'61000'}),id(11)])
  expect(await save((await read())[0])).toMatchObject({invoiceable:allowed,supersedesId:initial.id,
    holds:allowed?[]:[{code:'vat_limit_exceeded'}]})
})
it('NY.65 does not infer a delivery order for simultaneous threshold sales',async()=>{
  const sales = ['taxable','exempt'].map(vatStatus=>({firstDay:'2027-01-01',lastDay:'2027-01-01',amountSekExVat:72000,vatStatus}))
  await db.exec('set transaction read only')
  for (const lines of [sales,[...sales].reverse()]) {
    expect(await value('select gridex_production_settings.vat_limit_exceeded_v1($1,$2,$3,null,$4)',
      [id(1),id(21),'2027-01',JSON.stringify(lines)])).toBe(true)
  }
})

it.each([
  ['2027-01-02','2027-01-02 00:00+01','2027-01-01'],
  ['2027-06-30','2027-06-30 23:00+01','2027-06-30'],
])('PM.10: tar aldrig med midnatten %s i produktionen',async (endDate,marketEnd,lastDay)=>{
  const month=lastDay.slice(0,7)
  const next=month==='2027-01'?'2027-02':'2027-07'
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set status='ending',end_date='${endDate}',market_end_at='${marketEnd}',
      source_end_message_id=gen_random_uuid() where id='${id(51)}';
    set local session_replication_role=origin`)
  const scope='from gridex_production_settings.compensation_scope_v1($1,$2,$3)'
  expect(await value('select last_day::text '+scope,[id(1),month,id(51)])).toBe(lastDay)
  expect(await value('select until_at=$4::timestamptz '+scope,[id(1),month,id(51),marketEnd])).toBe(true)
  expect(await value('select count(*)::int '+scope,[id(1),next,id(51)])).toBe(0)
  expect(await value('select count(*)::int '+scope,[id(2),month,id(51)])).toBe(0)
  if(month==='2027-01'){
    await qualified()
    const [basis]=await read()
    expect(basis.intervals).toHaveLength(96)
    expect(calculateStatement(basis)).toMatchObject({amountSekExVat:60,lines:[{lastDay}]})
  }
})

it('PM.10: ett slut vid månadsskiftet öppnar inte en ny ersättningsmånad',async()=>{
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set status='ending',end_date='2027-02-01',market_end_at='2027-02-01 00:00+01',
      source_end_message_id=gen_random_uuid() where id='${id(51)}';
    set local session_replication_role=origin`)
  expect(await value("select count(*)::int from gridex_production_settings.compensation_scope_v1($1,'2027-02',$2)",[id(1),id(51)])).toBe(0)
})

it.each([
  ['2027-03-28','2027-03-28 00:00+01','2027-03-28 23:00+01',92],
  ['2027-10-31','2027-10-31 00:00+02','2027-11-01 00:00+01',100],
] as const)('PM.10 ersätter bara levererade kvartar på omställningsdygnet %s',async (day,start,end,count)=>{
  await qualified()
  const month=day.slice(0,7)
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set status='ended',start_date='${day}',market_start_at='${start}',
      end_date='${end.slice(0,10)}',market_end_at='${end}',source_end_message_id=gen_random_uuid() where id='${id(51)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(51)}',t,t+interval '15 minutes',1,
      'ediel_utilts','${id(61)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('${start}'::timestamptz,'${end}'::timestamptz,interval '15 minutes') t;
    set local session_replication_role=origin`)
  const [basis]=await value<StatementBasis[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)',[id(1),month,id(11),id(51)])
  expect(basis.intervals).toHaveLength(count)
  expect(Date.parse(basis.intervals[count-1].end)).toBe(Date.parse(end))
  expect(calculateStatement(basis)).toMatchObject({amountSekExVat:count/2,lines:[{firstDay:day,lastDay:day,kwh:String(count)}]})
  expect(await value('select count(*)::int from gridex_production_settings.compensation_scope_v1($1,$2,$3)',
    [id(1),month==='2027-03'?'2027-04':'2027-11',id(51)])).toBe(0)
})
it('PM.10 skiljer ett byte vid midnatt från en verklig överlappning',async()=>{
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process,status,market_end_at)
    select '${id(311)}',company_id,customer_id,metering_point_id,start_date-1,start_date,source_process,'ended','2027-01-01 00:00+01'
    from public.customer_supply_periods where id='${id(51)}';
    set local session_replication_role=origin`)
  expect(calculateStatement((await read())[0]).amountSekExVat).toBe(60)
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set market_end_at='2027-01-01 00:15+01' where id='${id(311)}';
    set local session_replication_role=origin`)
  expect((await save((await read())[0])).holds).toMatchObject([{code:'production_values_invalid'}])
})
it.each(['market_start_at','market_end_at'])('PM.10 ersätter inte ett ofullständigt dygn vid %s',async boundary=>{
  await qualified()
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set ${boundary}='2027-01-01 12:00+01' where id='${id(51)}';
    set local session_replication_role=origin`)
  expect((await save((await read())[0])).holds).toMatchObject([{code:'production_values_invalid'}])
})
it('PM.10 behåller den felaktigt ersatta månaden för rättelse efter bekräftat slut',async()=>{
  await qualified()
  const original=await save((await read())[0])
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set status='ended',start_date='2026-12-01',market_end_at='2027-01-01 00:00+01',
      source_end_message_id=gen_random_uuid() where id='${id(51)}';
    set local session_replication_role=origin`)
  const [basis]=await read()
  expect(basis).toMatchObject({cancelled:true,intervals:[]})
  expect(await save(basis)).toMatchObject({invoiceable:false,supersedesId:original.id,holds:[{code:'cancelled'}]})
})

/** En kWh per kvart. Leveransen ligger vid marknadens midnatt om inget annat anges. */
async function marketSupply(from: string, until: string | null, n = 1) {
  await db.exec(`set local session_replication_role=replica;
    delete from public.normalized_metering_values where supply_period_id='${id(n+50)}';
    update public.customer_supply_periods set status='${until ? 'ended' : 'active'}',start_date=('${from}'::timestamptz at time zone 'Europe/Stockholm')::date,
      market_start_at='${from}',end_date=${until ? `'${until.slice(0,10)}',market_end_at='${until}',source_end_message_id=gen_random_uuid()` : 'null'} where id='${id(n+50)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(n)}','${id(n+20)}','${id(n+30)}','${id(n+40)}','${id(n+50)}',t,t+interval '15 minutes',1,
      'ediel_utilts','${id(n+60)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('${from}'::timestamptz,'${until ?? '2027-08-02'}'::timestamptz-interval '15 minutes',interval '15 minutes') t;
    set local session_replication_role=origin`)
}
const inMonth = (month: string, n = 1) => value<StatementBasis[]>(
  'select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)', [id(n), month, id(n+10), id(n+50)])
const keep = (basis: StatementBasis, n = 1) => value<{invoiceable: boolean; holds: unknown[]}>(
  'select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6)',
  [id(n), basis.periodMonth, id(n+10), basis.supplyPeriodId, JSON.stringify(basis), JSON.stringify(calculateStatement(basis))])
const quarters = (from: string, until: string) => (Date.parse(until)-Date.parse(from))/900_000

it.each([
  ['2027-07-01T00:00:00+01:00','2027-07-10T00:00:00+01:00','2027-07-09'],
  ['2027-06-10T00:00:00+01:00','2027-07-01T00:00:00+01:00','2027-06-30'],
  ['2027-07-05T00:00:00+01:00','2027-07-06T00:00:00+01:00','2027-07-05'],
  ['2027-06-10T00:00:00+02:00','2027-07-10T00:00:00+02:00','2027-07-09'],
])('PM.10 ersätter varje kvart en gång på sommaren, %s till %s',async (from,until,lastDay)=>{
  await qualified()
  await marketSupply(from,until)
  let paid=0
  const seen=new Set<string>()
  for (const month of ['2027-05','2027-06','2027-07','2027-08']) for (const basis of await inMonth(month)) {
    const result=calculateStatement(basis)
    expect(result.amountSekExVat,JSON.stringify(result.holds)).toBe(basis.intervals.length/2)
    expect(await keep(basis)).toMatchObject({holds:[{code:'vat_status_missing'}]})
    for (const row of basis.intervals) { expect(seen.has(row.start)).toBe(false); seen.add(row.start) }
    paid+=basis.intervals.length
    if (until.startsWith(basis.lastDay.slice(0,8)) || month===lastDay.slice(0,7)) expect(basis.lastDay).toBe(lastDay)
  }
  expect(paid).toBe(quarters(from,until))
})
it('PM.10 en pågående leverans från 1 juli får hela startmånaden, och en saknad kvart håller den',async()=>{
  await qualified()
  await marketSupply('2027-07-01T00:00:00+01:00',null)
  const [july]=await inMonth('2027-07')
  expect(calculateStatement(july).amountSekExVat).toBe(quarters('2027-07-01T00:00:00+01:00','2027-08-01T00:00:00+02:00')/2)
  expect(calculateStatement({...july,intervals:july.intervals.slice(1)}).holds).toMatchObject([{code:'values_incomplete'}])
  expect(calculateStatement({...july,intervals:july.intervals.slice(0,-1)}).holds).toMatchObject([{code:'values_incomplete'}])
})
it.each([
  ['2027-07-01T12:00:00+01:00','2027-07-10T00:00:00+01:00'],['2027-07-01T00:00:00+01:00','2027-07-10T00:30:00+02:00'],
])('PM.10 håller fortfarande ett avbrutet dygn på sommaren, %s till %s',async (from,until)=>{
  await qualified()
  await marketSupply(from,until)
  const [july]=await inMonth('2027-07')
  expect(calculateStatement(july)).toMatchObject({amountSekExVat:null,invoiceable:false})
})
it('PM.10 det andra bolagets period påverkas inte av sommarens gräns',async()=>{
  await marketSupply('2027-07-01T00:00:00+01:00','2027-07-10T00:00:00+01:00')
  expect(await value('select count(*)::int from gridex_production_settings.compensation_scope_v1($1,$2,$3)',[id(2),'2027-07',id(51)])).toBe(0)
  const [winter]=await read(2)
  expect(winter).not.toHaveProperty('deliveryFrom')
  expect(winter).not.toHaveProperty('deliveryUntil')
})
