// r4456: NY.65, NY.67, PB.08, PF.01, PF.02, PF.03, PF.04, PF.05, PF.06, PF.17, PF.18, PF.19
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { MANDATE_STEPS } from '@/lib/production/companySettings'
import { calculateStatement, type StatementBasis } from '@/lib/production/compensationMonth'
import { applyForwardMigration } from './forwardMigration'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { readMigration } from './canonicalPgliteSchema'
import { addProductionConstraints } from './r443ProductionForm'
import { seedTwoTenants } from './twoTenantNativeSql'

let db: PGlite
const id = (n: number) => `39000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const fixed = { name: 'Fast', kind: 'fixed', adjustmentOrePerKwh: '0', fixedOrePerKwh: '50', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero' }
const value = async <T>(sql: string, params: unknown[] = []) => Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0])[0] as T
const read = (n = 1, actor = id(10 + n), month = '2026-01', supply = id(n+50)) => value<StatementBasis[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)', [id(n), month, actor, supply])
const save = (b: StatementBasis, n = 1, result = calculateStatement(b)) =>
  value<{id: string; supersedesId: string | null; invoiceable: boolean; replayed: boolean; alert: string | null; holds: unknown[]}>(
    'select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6)', [id(n), b.periodMonth, id(10+n), b.supplyPeriodId, JSON.stringify(b), JSON.stringify(result)])
export function setupSelfBillingDocuments(extraMigrations: string[] = [], extraPermissions: string[] = []) {
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) }, ['billing_underlay.read','billing_underlay.write','customers.read','masterdata.write',...extraPermissions])
    await db.exec(addProductionConstraints(false))
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      where t.tgname='e035_process_after_write' on conflict do nothing`)
    for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
      await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
    }
    for (const migration of ['20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings','20261229400000_ediel_customer_vat_status','20270120390000_production_compensation','20270120390001_production_term_notice','20270120390002_production_term_selection','20270120390003_production_daily_mandate','20270120390004_production_vat_delivery_order','20270120390005_production_daily_registration','20270120400000_production_self_billing_agreement','20270120400001_production_self_billing_documents','20270120400003_self_billing_response','20270120400004_self_billing_card','20270120400005_self_billing_vat_limit',...extraMigrations]) await applyForwardMigration(db, migration)
    await db.exec('set session_replication_role=replica')
    await db.exec(`insert into public.admin_users(user_id,role,is_active) values ('${id(14)}','super_admin',true)`)
    for (const n of [1,2,3]) {
      const company = id(n), customer = id(n+20), site = id(n+30), point = id(n+40), supply = id(n+50)
      await db.exec(`
        update public.companies set legal_name=case when ${n}>1 then 'Juridisk köpare ${n}' end,address_line_1='Testvägen 1',city='Teststad',postal_code='11111' where id='${company}';
        insert into public.customers(id,company_id,customer_number,full_name,billing_street,billing_postal_code,billing_city)
         values ('${customer}','${company}','K-${n}','Syntetisk kund ${n}','Testvägen 2','22222','Teststad');
        insert into public.customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
        insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,product_direction,price_area_code,grid_area_code)
          values ('${point}','${company}','${customer}','${site}','${site}','73599900000000000${n}','production','SE3','TST');
        insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process)
          values ('${supply}','${company}','${customer}','${point}','2026-01-01','2026-01-01','production_receipt_obligation');
        insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
          values ('${company}','receipt_terms','2026-01-01','${JSON.stringify(fixed)}','${id(n+10)}','Avtalad rutin');
        insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
          select '${company}','${customer}','${site}','${point}','${supply}',t,t+interval '15 minutes',1.25,'ediel_utilts','${id(n+60)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
          from generate_series('2026-01-01 00:00+01'::timestamptz,'2026-01-01 23:45+01',interval '15 minutes') t;
        ${n === 1 ? '' : `insert into public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
          values ('${company}','production','${id(n+70)}','ediel_transport_agent',true,'2025-12-01');`}
      `)
    }
    await db.exec('set session_replication_role=origin')
    for (const n of [2,3]) await mandate(n,true)
  }, 300_000)
  afterAll(async () => { await db?.close() })
  beforeEach(async () => { await db.exec('begin'); await qualified() })
  afterEach(async () => { await db.exec('rollback') })
}

// Synthetic registration for company 1 and upstream wire validation within each test transaction.
async function qualified() {
  await db.exec(`create or replace function gridex_production_settings.own_delivery_v1(c uuid,point uuid,d date,lo timestamptz,hi timestamptz)
    returns boolean language sql as $f$ select c='${id(1)}'::uuid $f$`)
  await db.exec(`create or replace function gridex_received_sources.supply_period_source_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
    returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$`)
  await db.exec(`create or replace function gridex_billing_source.bases_v1(p_company uuid,p_values uuid[],p_precision boolean,p_capture boolean)
    returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('b',jsonb_build_object('qualified',true,'qualityEstablished',true,'quality',null,
      'version',1,'normalizedValueId',n.id,'sourceMessageId',n.source_message_id,'quantityKwh',gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i)
      from unnest(p_values) with ordinality v(id,i) join public.normalized_metering_values n on n.id=v.id and n.company_id=p_company $f$`)
}
type Doc = { number:string; kind:string; issuedOn:string; objectionUntil:string; originalNumber:string|null; buyer:{name:string}
  kwh:string; amountOre:string; vatOre:string; totalOre:string; lines:Array<{kwh:string;amountSekExVat:number}> }
async function mandate(n:number, included:boolean) {
  const values = Object.fromEntries(MANDATE_STEPS.map(([step])=>[step,!included && step==='self_billing' ? {included:false,responsible:'Köparen'} : {included:true}]))
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by)
     values ($1,'production_contract','2026-01-01',$2,$3)`,[id(n),JSON.stringify(values),id(10+n)])
}
async function agreement(n:number, electronicConsent=true) {
  const settingsId = await value<string>('select public.ediel_save_self_billing_settings_v1($1,$2,$3)',[id(n),id(14),JSON.stringify({
    termsText:'Avtalad rutin',approvalMethod:'silent',objectionFrom:'issuedOn',approvalInstructions:'Svara till köparen',objectionInstructions:'Invänd hos köparen',objectionDays:7,
  })])
  await value('select public.ediel_record_self_billing_agreement_v1($1,$2,$3,$4)',[id(n),id(n+10),id(n+20),JSON.stringify({
    choice:'accepted',agreedOn:'2026-01-01',evidenceReference:'Undertecknat avtal',settingsId,electronicConsent,prefix:'P-001',firstNumber:1,
  })])
}
async function vat(n:number,taxable=false) {
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(n),id(n+10),id(n+20),JSON.stringify({
    status:taxable?'taxable':'exempt',vatNumber:taxable?'SE000000000001':null,validFrom:'2026-01-01',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01',
  })])
}
async function statement(n=1) { return (await save((await read(n))[0],n)).id }
const issue = (s:string,n=1,electronic=true,customer=id(n+20)) => value<{replayed:boolean;documents:Doc[]}>(
  'select public.ediel_issue_production_self_billing_v1($1,$2,$3,$4,$5)',[id(n),id(n+10),customer,s,electronic])
const documents = (s:string,n=1) => value<Doc[]>('select public.ediel_read_production_self_billing_v1($1,$2,$3,$4)',[id(n),id(n+10),id(n+20),s])

export { db, id, fixed, value, read, save, mandate, agreement, vat, statement, issue, documents }
export type { Doc }
