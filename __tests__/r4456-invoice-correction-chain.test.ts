// r4456: 18.7, E37, IN.17, BILLNEG01.04
// Accepted and bound E66 fixture. Everything after intake uses the local database.
// 77. Prissätt samma mätvärden före och efter rättelsen. Bara utfärdandet
// och dess fakturarad simuleras lokalt. Det nya utkastet lämnar aldrig provet.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, B, ACTOR, VERSION, bootUnderlayDatabase, calculate, closeUnderlayDatabase, consume, customer, db,
  deliver, month, one, rows, seed, service, uuid, whole } from './helpers/billingUnderlayFixture'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { productionForm } from './helpers/r443ProductionForm'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const client = vi.hoisted(() => ({ current: null as ReturnType<typeof pgliteServiceClient> | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => client.current!.from(table),
  rpc: (name: string, args: Record<string, unknown>) => client.current!.rpc(name,args),
} }))

const finance = uuid(54)
const companies = [A,B,uuid(9),uuid(10)]
beforeAll(async () => {
  await bootUnderlayDatabase()
  client.current = pgliteServiceClient(() => db)
  await applyForwardMigration(db,'20270120000001_billing_month_preparation_guard')
  await applyForwardMigration(db,'20261226500000_corrected_underlay_exits')
  await applyForwardMigration(db,'20270120587001_single_credit_completion')
  await applyForwardMigration(db,'20270120679285_correction_full_credit')
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(db, '20270120680510_estimated_consumption_billing')
  await db.exec("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)")
  for (const file of ['20261001012305_ediel_customer_record_class_retention.sql','20261001071000_ediel_invoice_file_copy_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_catalog[\s\S]*?;$/m)![0])
  }
  for (const c of productionForm.checks.filter(row => row.table === 'public.customer_operation_tasks')) {
    await db.exec(`alter table public.customer_operation_tasks add constraint "r187_${c.name}" ${c.production} not valid`)
  }
  await seed("insert into auth.users(id,email) values($1,'finance@example.test')",[finance])
  await seed('update auth.users set email_confirmed_at=now()')
  await seed('insert into public.user_profiles(id) values($1),($2)',[ACTOR,finance])
  await seed("insert into companies(id,name,status,is_active) values($1,'Gamma','active',true),($2,'Delta','active',true)",[companies[2],companies[3]])
  for (const [j,key] of ['billing_underlay.write','billing_underlay.export','billing_adjustment.full_credit_decide'].entries()) {
    await seed('insert into permissions(id,key,name) values($1,$2,$2)',[uuid(60+j),key])
    for (const c of companies) {
      if (!j) await seed("insert into company_memberships(company_id,user_id) values($1,$2),($1,$3) on conflict do nothing",[c,ACTOR,finance])
      await seed('insert into user_permissions(company_id,user_id,permission_id) values($1,$2,$3)',[c,j===2 ? finance : ACTOR,uuid(60+j)])
    }
  }
  for (const [i,c] of companies.entries()) {
    await seed(`update companies set legal_name='Testbolag', org_number=$2, invoice_export_target_system='file_export',
      billing_provider_environment='test',invoice_export_enabled=true,billing_settings='{"payment_terms_due_days":30,
      "invoice_profile":{"id":"std","distribution_method":"email","ocr_policy":"invoice_number","payment_reference_policy":"ocr"}}' where id=$1`,
    [c,'559999999'+i])
    await seed("insert into billing_provider_connections(company_id,provider,environment,status) values($1,'file_export','test','active')",[c])
    if (i) await seed("insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256) values($1,$2,$3,1,'active',now(),repeat('a',64))",[uuid(90+i),c,uuid(100+i)])
  }
}, 180000)
afterAll(closeUnderlayDatabase)

async function issued(i: number) {
  const who = { ...customer(500+i*20),company:companies[i] }
  const {company,id,site,point,request,supply,contract,price} = who
  const version = i ? uuid(90+i) : VERSION
  const priceArea = ['SE1','SE2','SE3','SE4'][i]
  const grid = ['TAA','TBB','TCC','TDD'][i]
  const municipality = 'Provkommun ' + (i + 1)
  await seed(`insert into customers(id,company_id,customer_number,status,full_name,email,invoice_email,billing_street,billing_postal_code,billing_city)
    values($1,$2,$3,'active','Prov Kund','test@example.invalid','test@example.invalid','Testvägen 1','11111','Provstad')`,[id,company,'C'+i])
  await seed('insert into customer_sites(id,company_id,customer_id,price_area_code,grid_area_code,municipality) values($1,$2,$3,$4,$5,$6)',[site,company,id,priceArea,grid,municipality])
  await seed('insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id) values($1,$2,$3,$4,$4,$5)',[point,company,id,site,'735999000000000001'])
  await seed("insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,request_scope) values($1,$2,$3,$4,$5,'billing_underlay')",[request,company,id,site,point])
  await seed("insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date) values($1,$2,$3,$4,$5,'active','2026-01-01')",[supply,company,id,point,contract])
  await seed(`insert into customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at,contract_price_snapshot_id,price_area_used,price_plan_version_id,
    contract_type,fixed_price_ore_per_kwh,invoice_email,signed_at,vat_rate) values($1,$2,$3,$4,'active','2026-01-01',$5,'SE3',$6,'fixed',100,'test@example.invalid','2026-01-01',25)`,
  [contract,company,id,point,price,version])
  await seed(`insert into contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,source,pricing_model,base_price_components_snapshot)
    values($1,$2,$3,$4,$5,'{"price_area":"SE3"}',repeat('a',64),'2026-01-01','signature_prepare','fixed',
      '[{"label":"Fast pris","source_type":"fixed","weight_percent":100,"fixed_price_sek_per_kwh":1}]')`,[price,company,id,contract,version])
  await seed('update customer_contracts set price_area_used=$3,grid_area_code_used=$4 where company_id=$1 and id=$2',[company,contract,priceArea,grid])
  await seed("update contract_price_snapshots set snapshot_json=jsonb_build_object('price_area',$3::text) where company_id=$1 and id=$2",[company,price,priceArea])
  const segment = { ...month,who,pricePlanVersionId:version,priceArea }
  await deliver(whole(100),{who})
  const [basis] = await calculate([segment])
  const {calculatePricingPreviewForBillingMonth} = await import('@/lib/pricing/engine')
  const {prepareInvoiceDraftsForReview} = await import('@/lib/billing/invoiceReviewPrepare')
  const input = {companyId:company,billingMonth:'2026-11'}
  expect(await calculatePricingPreviewForBillingMonth({...input,persist:true})).toMatchObject({priced:1,errors:[]})
  expect(await prepareInvoiceDraftsForReview({...input,actorUserId:ACTOR,provider:'file_export',environment:'test'}))
    .toMatchObject({created:1,failed:0})
  const drafts = await rows<{invoice:string}>(`select i.id invoice,i.status,i.total_kwh::int kwh,(i.amount_ex_vat*100)::int net,
    (i.vat_amount*100)::int vat,(i.amount_inc_vat*100)::int gross,i.price_area_code area,
    i.calculation_snapshot->>'price_area' as "snapshotArea",s.grid_area_code grid,s.municipality
    from customer_invoices i
    join billing_underlays u on (u.company_id,u.customer_id,u.id)=(i.company_id,i.customer_id,i.billing_underlay_id)
    join customer_sites s on (s.company_id,s.customer_id,s.id)=(u.company_id,u.customer_id,u.site_id)
    where i.company_id=$1 and i.customer_id=$2 and i.billing_underlay_id=$3`,[company,id,basis])
  expect(drafts).toEqual([{invoice:expect.any(String),status:'draft',kwh:100,net:10000,vat:2500,gross:12500,
    area:priceArea,snapshotArea:priceArea,grid,municipality}])
  const [{invoice}] = drafts
  // Simulerat besked om utfärdande på det verkliga utkastet. Hämta alla belopp från utkastet.
  await seed(`update customer_invoices set invoice_number='TEST-187',status='issued',issued_at='2026-12-03'
    where company_id=$1 and customer_id=$2 and id=$3 and status='draft'`,[company,id,invoice])
  await seed(`insert into customer_invoice_lines(company_id,invoice_id,customer_id,description,quantity,unit_price,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate)
    select company_id,id,customer_id,'El',total_kwh,amount_ex_vat/total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,0.25
    from customer_invoices where company_id=$1 and customer_id=$2 and id=$3`,[company,id,invoice])
  return {who,company,basis,invoice,segment}
}

// Independent oracle in öre at 1 kr/kWh plus VAT. The intermediate correction is superseded.
it.each([
  { i:0, readings:[120], kwh:120, net:12000, vat:3000, change:2500 },
  { i:1, readings:[80], kwh:80, net:8000, vat:2000, change:-2500 },
  { i:2, readings:[130,94], kwh:94, net:9400, vat:2350, change:-750 },
])('settles only the latest reading for company $i',async ({i,readings,kwh,net,vat,change}) => {
  const {who,company,basis,invoice,segment} = await issued(i)
  for (const value of readings) {
    const { message,underlay } = await deliver(whole(value),{who})
    expect((await consume(message)).id).toBe(underlay.id)
    expect(await rows(`select metadata->>'correctedUnderlayId' as corrected, (metadata->>'correctedKwh')::int as kwh
      from customer_operation_tasks where company_id=$1 and customer_id=$2 and task_type='billing_underlay_correction_review'
        and metadata->>'billingUnderlayId'=$3 and status='open'`,[company,who.id,basis])).toEqual([{corrected:underlay.id,kwh:value}])
  }
  await expect(calculate([segment])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
  const {task} = await one<{task:string}>("select id task from customer_operation_tasks where company_id=$1 and customer_id=$2 and status='open' and task_type='billing_underlay_correction_review'",[company,who.id])
  const tryDecision = (tenant: string, reference: string) => service(
    `select public.gridex_decide_billing_underlay_correction_v1($1,$2,$3,'credited','Intern anteckning',$4) r`,
    [tenant,task,ACTOR,reference])
  await expect(tryDecision(companies[(i+1)%3],'KR-000001')).rejects.toThrow('billing_correction_task_not_found')
  await expect(tryDecision(company,'KR-000001')).rejects.toThrow('billing_correction_full_credit_required')
  expect(await rows('select status from customer_operation_tasks where company_id=$1 and id=$2',
    [company,task])).toEqual([{status:'open'}])
  // Roll back a real partial credit before the existing complete journey.
  const invoiceLine = await one<{id:string}>('select id from customer_invoice_lines where company_id=$1 and invoice_id=$2',[company,invoice])
  await db.exec('begin; set local role service_role')
  try {
    const partial = await one<{number:string}>(
      `select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Delkredit',$5)->>'creditNumber' as number`,
      [company,invoice,finance,'partial:'+task,JSON.stringify([{line_id:invoiceLine.id,amount_ex_vat:'20.00'}])])
    expect(partial.number).toMatch(/^KR-/)
    await expect(db.query(
      `select public.gridex_decide_billing_underlay_correction_v1($1,$2,$3,'credited','Delkredit räcker inte',$4)`,
      [company,task,ACTOR,partial.number])).rejects.toThrow('billing_correction_full_credit_required')
  } finally { await db.exec('rollback') }
  const credit = () => service<{creditNumber:string; existing:boolean}>(`select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Internt skäl för kredit',null) r`,[company,invoice,finance,'case:'+task])
  const receipt = await credit()
  expect(receipt).toMatchObject({creditNumber:'KR-000001',existing:false,originalStatus:'credited'})
  expect(await credit()).toEqual({...receipt,existing:true})
  const { getPortalInvoiceDetail } = await import('@/lib/customer-portal/db')
  const { portalInvoiceCreditLine, portalInvoiceStatusLabel, isClosedInvoice } = await import('@/lib/customer-portal/format')
  const context = {
    userEmail:null,companyId:company,customerIds:[who.id],customers:[],
    branding:{companyId:company,brandName:'Test',portalName:'Test',supportEmail:null,websiteUrl:null,logoUrl:null,primaryColor:''},
  }
  const pending = (await getPortalInvoiceDetail(context,invoice)).invoice!
  expect(pending.credited_amount).toBe(125)
  expect(portalInvoiceCreditLine(pending)).not.toContain('Nätbolaget')
  await expect(tryDecision(company,'KR-999999')).rejects.toThrow('billing_correction_full_credit_required')
  await seed(`insert into customer_invoices(company_id,customer_id,billing_underlay_id,invoice_reference,partner_invoice_reference,status)
      values($1,$2,$3,'VOID-187','VOID-187','void')`,[company,who.id,basis])
  const decide = () => service(`select public.gridex_decide_billing_underlay_correction_v1($1,$2,$3,'credited','Intern anteckning',$4) r`,[company,task,ACTOR,receipt.creditNumber])
  expect(await decide()).toMatchObject({replayed:false})
  expect(await decide()).toMatchObject({replayed:true})
  await seed(`delete from customer_invoices where company_id=$1 and invoice_reference='VOID-187' and status='void'`,[company])
  expect(await rows('select status from customer_operation_tasks where company_id=$1 and customer_id=$2 and id=$3',
    [company,who.id,task])).toEqual([{status:'done'}])
  const [replacement] = await calculate([segment])
  expect(replacement).not.toBe(basis)
  expect(await calculate([segment])).toEqual([replacement])
  const input = {companyId:company,billingMonth:'2026-11'}
  const {calculatePricingPreviewForBillingMonth} = await import('@/lib/pricing/engine')
  const {prepareInvoiceDraftsForReview} = await import('@/lib/billing/invoiceReviewPrepare')
  expect(await calculatePricingPreviewForBillingMonth({...input,persist:true})).toMatchObject({priced:1,errors:[]})
  const prepare = () => prepareInvoiceDraftsForReview({...input,actorUserId:ACTOR,provider:'file_export',environment:'test'})
  expect(await prepare()).toMatchObject({created:1,failed:0})
  expect(await prepare()).toMatchObject({created:0,failed:0})
  expect(await rows(`select status,billing_underlay_id basis,total_kwh::int kwh,(amount_ex_vat*100)::int net,(vat_amount*100)::int vat
    from customer_invoices where company_id=$1 and customer_id=$2 order by status`,[company,who.id])).toEqual([
    {status:'credited',basis,kwh:100,net:10000,vat:2500},{status:'draft',basis:replacement,kwh,net,vat}
  ])
  expect(await rows(`select count(*)::int as credits,(sum(amount_inc_vat)*100)::int + $3::int as change
    from gridex_invoice_groups.single_credit_notes where company_id=$1 and original_invoice_id=$2`,[company,invoice,net+vat])).toEqual([{credits:1,change}])
  expect((await getPortalInvoiceDetail({...context,companyId:companies[(i+1)%3]},invoice)).invoice).toBeNull()
  expect(await service('select public.gridex_invoice_has_metering_credit_v1($1,$2,$3) r',
    [company,customer(500+((i+1)%3)*20).id,invoice])).toBe(false)
  const original = (await getPortalInvoiceDetail(context,invoice)).invoice!
  expect(original).toMatchObject({credited_amount:125,remaining_amount:0})
  expect(portalInvoiceStatusLabel(original)).toBe('Krediterad')
  expect(isClosedInvoice(original)).toBe(true)
  expect(portalInvoiceStatusLabel({ status: 'overdue' })).toBe('Förfallen')
  const line = portalInvoiceCreditLine(original)
  expect(line).toContain('Nätbolaget har rättat mätvärden')
  expect(line).not.toContain('Internt')
  expect(line).not.toContain('anteckning')
},90000)

it('explains a verified E66 correction only when both partial notes already cover the original', async () => {
  const { who, company, invoice } = await issued(3)
  await deliver(whole(90), { who })
  const { task } = await one<{task:string}>(`select id task from customer_operation_tasks where company_id=$1
    and customer_id=$2 and status='open' and task_type='billing_underlay_correction_review'`, [company, who.id])
  const { id } = await one<{id:string}>('select id from customer_invoice_lines where company_id=$1 and invoice_id=$2', [company, invoice])
  const partial = (amount: string) => service<{creditNumber:string}>(
    `select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Internt skäl för delkredit',$5) r`,
    [company, invoice, finance, 'part:'+task+':'+amount, JSON.stringify([{line_id:id,amount_ex_vat:amount}])])
  const decide = (reference: string) => service(
    `select public.gridex_decide_billing_underlay_correction_v1($1,$2,$3,'credited','Intern anteckning',$4) r`,
    [company, task, ACTOR, reference])
  const { getPortalInvoiceDetail } = await import('@/lib/customer-portal/db')
  const { portalInvoiceCreditLine } = await import('@/lib/customer-portal/format')
  const context = {
    userEmail:null,companyId:company,customerIds:[who.id],customers:[],
    branding:{companyId:company,brandName:'Test',portalName:'Test',supportEmail:null,websiteUrl:null,logoUrl:null,primaryColor:''},
  }
  const read = async () => (await getPortalInvoiceDetail(context,invoice)).invoice!
  const first = await partial('20.00')
  expect(first).toMatchObject({mode:'amount',amountIncVat:'-25.00',originalStatus:'issued'})
  expect(await read()).toMatchObject({credited_amount:25,remaining_amount:100})
  await expect(decide(first.creditNumber)).rejects.toThrow('billing_correction_full_credit_required')
  const second = await partial('80.00')
  expect(second).toMatchObject({mode:'amount',amountIncVat:'-100.00',originalStatus:'credited'})
  expect(second.creditNumber).not.toBe(first.creditNumber)
  expect(portalInvoiceCreditLine(await read())).not.toContain('Nätbolaget')
  await expect(decide('KR-999999')).rejects.toThrow('billing_correction_full_credit_required')
  expect(await decide(second.creditNumber)).toMatchObject({replayed:false})
  expect(await decide(second.creditNumber)).toMatchObject({replayed:true})
  const original = await read()
  expect(original).toMatchObject({credited_amount:125,remaining_amount:0,metering_credit:true})
  const explanation = portalInvoiceCreditLine(original)
  expect(explanation).toContain('Nätbolaget har rättat mätvärden')
  expect(explanation).not.toMatch(/Internt|anteckning|KR-/)
  const flag = 'select public.gridex_invoice_has_metering_credit_v1($1,$2,$3) r'
  expect(await service(flag, [A,who.id,invoice])).toBe(false)
  expect(await service(flag, [company,customer(500).id,invoice])).toBe(false)
  expect(await one(`select has_function_privilege('anon',p,'EXECUTE') anon,
    has_function_privilege('authenticated',p,'EXECUTE') member,has_function_privilege('service_role',p,'EXECUTE') staff
    from (select 'public.gridex_invoice_has_metering_credit_v1(uuid,uuid,uuid)'::regprocedure p) f`))
    .toEqual({anon:false,member:false,staff:true})

  // Simulate inconsistent historical evidence in isolated copies of the fixture.
  // Leave the referenced note intact. The other 25 SEK must be provable as well.
  for (const change of ["original_invoice_number='OTHER'", "issued_at=clock_timestamp()+interval '1 day'"]) {
    await db.exec('begin')
    try {
      const altered = await seed(`update gridex_invoice_groups.single_credit_notes set ${change}
        where company_id=$1 and original_invoice_id=$2 and credit_number=$3 returning id`, [company,invoice,first.creditNumber])
      expect(altered.rows).toHaveLength(1)
      await db.exec('set local role service_role')
      expect(await one(flag,[company,who.id,invoice])).toEqual({r:false})
    } finally { await db.exec('rollback') }
  }
  expect(await service(flag,[company,who.id,invoice])).toBe(true)
}, 90000)
