// r4456: NY.65, NY.67, PB.08, PF.01, PF.02, PF.03, PF.04, PF.05, PF.06, PF.17, PF.18, PF.19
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
const read = (n = 1, actor = id(10 + n)) => value<StatementBasis[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,null,null,$4)', [id(n), '2026-01', actor,id(n+50)])
const save = (b: StatementBasis, n = 1, result = calculateStatement(b)) =>
  value<{id: string; supersedesId: string | null; invoiceable: boolean; replayed: boolean; alert: string | null; holds: unknown[]}>(
    'select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6)', [id(n), '2026-01', id(10+n), b.supplyPeriodId, JSON.stringify(b), JSON.stringify(result)])
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) }, ['billing_underlay.read','billing_underlay.write','customers.read','masterdata.write'])
  await db.exec(addProductionConstraints(false))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  for (const migration of ['20261229000000_ediel_production_direction_and_consumption_link','20261229100000_ediel_production_company_settings','20261229400000_ediel_customer_vat_status','20270120390000_production_compensation','20270120390001_production_term_notice','20270120390002_production_term_selection','20270120400000_production_self_billing_agreement','20270120400001_production_self_billing_documents']) await applyForwardMigration(db, migration)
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

// Only the upstream wire validation is substituted, inside the individual transaction.
async function qualified() {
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
it('requires a customer agreement', async () => {
  await vat(1)
  await expect(issue(await statement())).rejects.toThrow(/agreement/)
})
it('numbers separately, freezes buyer and seller and replays without allocating another number', async () => {
  for (const n of [1,2,3]) {
    await agreement(n)
    await vat(n)
    const s = await statement(n)
    const {documents:[doc]} = await issue(s,n)
    expect(doc).toMatchObject({ number:'P-001-1',kind:'invoice',amountOre:'6000',vatOre:'0',totalOre:'6000',
      companyId:id(n),customerId:id(n+20),seller:{ name:'Syntetisk kund '+n },point:{gridArea:'TST',priceArea:'SE3'} })
    expect(doc.buyer.name).toBe(n>1 ? 'Juridisk köpare '+n : await value('select name from public.companies where id=$1',[id(n)]))
    expect(Date.parse(doc.objectionUntil)-Date.parse(doc.issuedOn)).toBe(7*86_400_000)
    expect(await issue(s,n)).toEqual({replayed:true,documents:[doc]})
    expect(await documents(s,n)).toEqual([doc])
  }
  await expect(db.exec('delete from gridex_production_settings.self_billing_documents')).rejects.toThrow(/immutable/)
})
it('posts exact price changes, then a credit and a full taxable replacement when VAT was omitted', async () => {
  await agreement(1)
  await vat(1)
  const first = await statement()
  await issue(first)
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
    values ($1,'receipt_terms','2026-01-01',$2,$3,'Avtalad rutin')`,[id(1),JSON.stringify({...fixed,fixedOrePerKwh:'55.3'}),id(11)])
  expect((await issue(await statement())).documents).toMatchObject([{ kind:'adjustment',originalNumber:'P-001-1',number:'P-001-2',amountOre:'636',vatOre:'0',kwh:'0' }])
  await vat(1,true)
  const replacement = await statement()
  expect((await issue(replacement)).documents).toMatchObject([
    {kind:'credit',originalNumber:'P-001-1',number:'P-001-3',amountOre:'-6636',vatOre:'0'},
    {kind:'invoice',number:'P-001-4',amountOre:'6636',vatOre:'1659',totalOre:'8295',seller:{vatNumber:'SE000000000001'}},
  ])
  expect((await documents(first))[0].amountOre).toBe('6000')
  await vat(1)
  expect((await issue(await statement())).documents).toMatchObject([{kind:'adjustment',number:'P-001-5',originalNumber:'P-001-4',amountOre:'0',vatOre:'-1659',
    seller:{vatNumber:'SE000000000001'},lines:[{vatStatus:'taxable',vatSek:-16.59},{vatStatus:'exempt',vatSek:0}]}])
})
it('rejects electronic issue without approval', async () => {
  await agreement(1,false)
  await vat(1)
  await expect(issue(await statement())).rejects.toThrow(/electronic/)
})
it('rejects omitted self-billing from the company mandate', async () => {
  await agreement(2)
  await vat(2)
  await mandate(2,false)
  await expect(issue(await statement(2),2)).rejects.toThrow(/mandate/)
})
it('rejects a statement from another company', async () => {
  await agreement(1)
  await vat(2)
  await expect(issue(await statement(2))).rejects.toThrow(/statement/)
})
it('requires the selected customer to own the statement', async () => {
  await agreement(1)
  await vat(1)
  await expect(issue(await statement(),1,true,id(22))).rejects.toThrow(/statement/)
})
it('rejects stale inputs even before recalculation', async () => {
  await agreement(1)
  await vat(1)
  const s = await statement()
  await vat(1,true)
  await expect(issue(s)).rejects.toThrow(/stale/)
})
it('checks exempt turnover again after another statement was added', async () => {
  await vat(1)
  await agreement(1)
  const original = await statement()
  await db.query(`insert into gridex_production_settings.compensation_statements(company_id,customer_id,metering_point_id,supply_period_id,
     period_month,created_by,basis,result,amount_ore,invoiceable,holds)
    select company_id,customer_id,metering_point_id,supply_period_id,'2026-02',created_by,basis,result,12000000,true,'[]'
    from gridex_production_settings.compensation_statements where id=$1`,[original])
  await expect(issue(original)).rejects.toThrow(/vat_limit/)
})
it('blocks unsupported cancellation instead of crediting a lost basis', async () => {
  await vat(1)
  await agreement(1)
  await issue(await statement())
  await db.exec(`set local session_replication_role=replica; update public.customer_supply_periods set status='cancelled'
    where id='${id(51)}'; set local session_replication_role=origin`)
  await expect(issue(await statement())).rejects.toThrow(/cancellation_unconfirmed/)
})
it('credits a documented withdrawal exactly once, with the original parties and amount', async () => {
  await vat(1)
  await agreement(1)
  const original = (await issue(await statement())).documents[0]
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set status='cancelled',source_message_id='${id(76)}',metadata='{"startCancellationSource":"${id(77)}"}' where id='${id(51)}';
    insert into gridex_received_sources.supply_object_effect_receipts
      (source_message_id,company_id,environment,payload_hash,canonical_assessment_id,first_line_index,object_scope,effect_text,effect_hash)
     select '${id(77)}','${id(1)}','production',repeat('a',64),gen_random_uuid(),1,'{"objectId":"735999000000000001"}',
       body,encode(sha256(convert_to(body,'UTF8')),'hex') from (select '{"plan":{"kind":"cancel_receipt","originalId":"${id(76)}"}}' body) x;
    set local session_replication_role=origin`)
  const cancelled = await statement()
  expect((await issue(cancelled)).documents).toMatchObject([{ kind:'credit',originalNumber:original.number,amountOre:'-6000',buyer:original.buyer }])
  expect((await issue(cancelled)).replayed).toBe(true)
})
it('does not allocate a number when seller details are missing', async () => {
  await vat(1)
  await agreement(1)
  const s = await statement()
  await db.exec(`set local session_replication_role=replica; update public.customers set billing_street=null
   where id='${id(21)}'; set local session_replication_role=origin; savepoint incomplete`)
  await expect(issue(s)).rejects.toThrow(/party_or_point/)
  await db.exec('rollback to incomplete')
  expect(await value('select next_number::int from gridex_production_settings.self_billing_series where company_id=$1',[id(1)])).toBe(1)
})
it('saves the fiscal retention horizon when known and retains the original address', async () => {
  await vat(1)
  await agreement(1,false)
  await db.query(`insert into public.company_fiscal_year_ends(company_id,fiscal_year_end,decided_by)
    values ($1,make_date(extract(year from clock_timestamp() at time zone 'Europe/Stockholm')::int,12,31),$2)`,[id(1),id(11)])
  const s = await statement()
  const posted = await issue(s,1,false)
  const day = posted.documents[0].issuedOn
  expect(await value('select retain_through::text from gridex_production_settings.self_billing_documents where statement_id=$1',[s]))
    .toBe(String(Number(day.slice(0,4))+7)+'-12-31')
  await db.exec(`set local session_replication_role=replica; update public.customers set billing_street='Ny testadress'
   where id='${id(21)}'; set local session_replication_role=origin`)
  expect(await documents(s)).toEqual(posted.documents)
})
it('prevents ordinary session roles from calling the issuer directly', async () => {
  await vat(1)
  await agreement(1)
  const s = await statement()
  await db.exec('set local role authenticated')
  await expect(issue(s)).rejects.toThrow(/permission denied/)
})
it('checks the actual actor even for a service role invocation', async () => {
  await vat(1)
  await agreement(1)
  const s = await statement()
  await db.exec('set local role service_role')
  await expect(value('select public.ediel_issue_production_self_billing_v1($1,$2,$3,$4,true)',[id(1),id(12),id(21),s])).rejects.toThrow(/forbidden/)
})
it('blocks missing VAT despite consent', async () => {
  await agreement(1)
  await expect(issue(await statement())).rejects.toThrow(/statement_held/)
})
