// r4456: NY.65, NY.67, PB.08, PF.01, PF.02, PF.03, PF.04, PF.05, PF.06, PF.17, PF.18, PF.19
import { expect, it, vi } from 'vitest'
import { setupSelfBillingDocuments, db, id, fixed, value, read, save, mandate, agreement, vat, statement, issue, documents } from './helpers/selfBillingDocuments'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
setupSelfBillingDocuments(['20270120400006_self_billing_corrections','20270120400007_self_billing_correction_target'])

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

it('NY.65 issues the exempt sale and the following taxable threshold sale together',async()=>{
  await agreement(1)
  await vat(1)
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({
    status:'taxable',vatNumber:'SE000000000001',validFrom:'2026-01-02',registeredForOtherBusiness:false,statedBy:'Kund',statedAt:'2026-01-01',
  })])
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
    values ($1,'receipt_terms','2026-01-01',$2,$3,'Avtalad rutin')`,[id(1),JSON.stringify({...fixed,fixedOrePerKwh:'60000'}),id(11)])
  await db.exec(`set local session_replication_role=replica;
    update public.customer_supply_periods set end_date='2026-01-02' where id='${id(51)}';
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(51)}',t,t+interval '15 minutes',1.25,
      'ediel_utilts','${id(61)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('2026-01-02 00:00+01'::timestamptz,'2026-01-02 23:45+01'::timestamptz,interval '15 minutes') t;
    set local session_replication_role=origin`)
  const s = await save((await read())[0])
  expect(s).toMatchObject({invoiceable:true,alert:'over'})
  expect((await issue(s.id)).documents).toMatchObject([{amountOre:'14400000',vatOre:'1800000',totalOre:'16200000',
    lines:[{vatStatus:'exempt',amountSekExVat:72000,vatSek:0},{vatStatus:'taxable',amountSekExVat:72000,vatSek:18000}]}])
})
it.each(['2024-12','2025-01','2026-02'])('NY.65 rechecks the delivery year of %s before issuance',async month=>{
  await agreement(1)
  const day = month+'-01'
  await db.exec(`set local session_replication_role=replica;
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process)
    values ('${id(91)}','${id(1)}','${id(21)}','${id(41)}','${day}','${day}','production_receipt_obligation');
    insert into public.normalized_metering_values(company_id,customer_id,site_id,metering_point_id,supply_period_id,
      period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,
      billing_gate_status,product_code,source_transaction_reference,direction)
    select '${id(1)}','${id(21)}','${id(31)}','${id(41)}','${id(91)}',t,t+interval '15 minutes',2501,
      'ediel_utilts','${id(92)}',gen_random_uuid(),'billable','eligible','8716867000030',t::text,'production'
    from generate_series('${day} 00:00+01'::timestamptz,'${day} 23:45+01'::timestamptz,interval '15 minutes') t;
    set local session_replication_role=origin`)
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms)
    values ($1,'receipt_terms',$2,$3,$4,'Avtalad rutin')`,[id(1),day,JSON.stringify(fixed),id(11)])
  await value('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)',[id(1),id(11),id(21),JSON.stringify({
    status:'taxable',vatNumber:'SE000000000001',validFrom:day,registeredForOtherBusiness:false,statedBy:'Kund',statedAt:day,
  })])
  await vat(1)
  const original = await statement()
  const another = await save((await read(1,id(11),month,id(91)))[0])
  expect(another).toMatchObject({invoiceable:true,alert:'over'})
  if (month==='2026-02') expect((await issue(original)).documents).toMatchObject([{kind:'invoice',amountOre:'6000',vatOre:'0'}])
  else await expect(issue(original)).rejects.toThrow(/vat_limit/)
})
