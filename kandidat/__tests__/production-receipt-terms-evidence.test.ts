import { seedSignable, tokenHash } from './helpers/signableContractFixture'
import { seed } from './helpers/newBusinessGateDatabase'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, approvedBrp, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const person = 'REDACTED_NUMBER'
const term = '12340000-0000-4000-8000-000000000001'
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db,'20270120679287_signed_contract_source_check.sql')
  await applyForwardMigration(db,'20270120679290_production_receipt_terms_evidence.sql')
}, 180000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('begin')
  await approvedBrp(db, A)
})
afterEach(async () => { await db.exec('rollback') })

async function signable(n:number){
  await seed(db,`update companies set lifecycle_status='active' where id='${A.company}'`)
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql','utf8')
    .match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;/m)![0])
  const t=await seedSignable(db,n,A.company)
  await seed(db,`update public.customers set personal_number='${person}' where id='${t.customer}';
    update public.customer_sites set facility_id='${t.meterId}' where id='${t.site}';
    update public.metering_points set grid_owner_ediel_id='54321',grid_area_code='TES' where id='${t.meter}';
    insert into public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city,country)
      values ('${A.company}','${t.customer}','registered','Provgatan 1','12345','Provstad','SE')`)
  await db.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)")
  return t
}
async function terms(option='pay_negative_spot_only',timing="now()-interval '1 second'") {
  await seed(db,`update public.companies set legal_name='Syntetisk el AB' where id='${A.company}';
    insert into gridex_production_settings.term_versions(id,company_id,kind,terms_text,price_model,valid_from,created_at,created_by)
      values ('${term}','${A.company}','receipt_terms','[Bolagets namn] tar emot din el. Avdrag 2 öre per kWh. Ingen månadsavgift.',
        '{"kind":"quarter_hour","name":"Intern etikett","adjustmentOrePerKwh":"-2","monthlyFeeSekExVat":"0","negativePrice":"${option}","accountingApproval":"Intern beslutsfattare"}',
        current_date-1,${timing},'${A.registrar}')`)
}
const payment={version:'payment_obligation_v1',accepted:true}
async function answer(secret:string,accepted:boolean) {
  const {rows:[row]}=await db.query<{terms:{id:string,sha256:string,examples:string,terms_text:string}}>(
    "select public.gridex_get_customer_contract_signature_receipt_v1($1)#>'{order_terms,production_receipt_terms}' as terms",[tokenHash(secret)])
  expect(JSON.stringify(row.terms)).not.toContain('Intern')
  expect(row.terms.terms_text).toContain('Syntetisk el AB')
  expect(row.terms.examples).toContain('50 öre får du 48')
  return {payment_obligation:payment,production_receipt_terms:{id:row.terms.id,sha256:row.terms.sha256,accepted}}
}
async function click(secret:string,confirmation:unknown) {
  const result=await db.query<{receipt:{already_signed:boolean}}>(
    "select public.gridex_finalize_customer_contract_signature_v4($1,'ip-summa','Provläsare','192.0.2.8',true,array['supplier_switch','facility_information_lookup'],'ops_online_poa_v1','Z04',$2::jsonb) as receipt",
    [tokenHash(secret),JSON.stringify(confirmation)])
  return result.rows[0].receipt
}
async function allowed(id:string) {
  return (await db.query<{yes:boolean}>('select gridex_production_settings.accepted_spot_payment_v1(c,$1) as yes from public.customer_contracts c where c.id=$2',[term,id])).rows[0].yes
}
it.each([true,false])('signering med frivillig betalning %s binds exakt en gång',async accepted=>{
  const t=await signable(4000)
  await terms()
  const confirmation=await answer(t.token,accepted)
  expect((await click(t.token,confirmation)).already_signed).toBe(false)
  expect((await click(t.token,confirmation)).already_signed).toBe(true)
  expect(await allowed(t.contract)).toBe(accepted)
})
it('en senare sparad modell ändrar inte avtalet',async()=>{
  const t=await signable(4000)
  await terms('floor_zero',"now()+interval '1 second'")
  expect((await click(t.token,{payment_obligation:payment})).already_signed).toBe(false)
  expect(await allowed(t.contract)).toBe(false)
})
it('ordinarie betalning krävs även utan villkor för mottagning',async()=>{
  const t=await signable(4000)
  await expect(click(t.token,{})).rejects.toThrow('payment_obligation_required')
})
it('ett felaktigt godkännande kan inte öppna ett nollgolv',async()=>{
  const t=await signable(4000)
  await terms('floor_zero')
  await expect(click(t.token,await answer(t.token,true))).rejects.toThrow('receipt_version_changed')
})

it('binder webbens uttryckliga mätmetod och aktuella avtalsversion före signaturhash, men godtar ingen osignerad fullmakt',async()=>{
  const t=await signable(5000)
  await seed(db,`insert into public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
    values ('${t.legal}','terms','Provvillkor','Prov',encode(sha256('Prov'),'hex'),'v1','{}')`)
  const docs=(await db.query<{id:string;module_key:string;sha:string}>('select id,module_key,content_sha256 as sha from legal_bundle_version_documents where legal_bundle_version_id=$1',[t.legal])).rows
  const legal=docs.map(d=>({id:d.id,legal_bundle_version_document_id:d.id,module_key:d.module_key,document_sha256:d.sha}))
  const accepted=(await db.query<{day:string}>('select now()::text as day')).rows[0].day
  await terms()
  const snap={
    order_confirmation:await answer(t.token,true),
    schema:'gridex_website_contract_signature_v2',company_id:t.company,customer_id:t.customer,contract_id:t.contract,
    application_id:t.application,public_contract_offer_id:t.offer,legal_versions:legal,
    contract_publication_version_id:t.version,contract_product_version_id:t.product,price_plan_version_id:t.plan,
    legal_bundle_version_id:t.legal,contract_price_snapshot_id:t.snapshot,offer_reference:t.offerReference,
    accepted_at:accepted,requested_metering_method:'Z03',
  }
  const evidence=docs.map(d=>({legal_bundle_version_document_id:d.id,legal_module_key:d.module_key,legal_document_sha256:d.sha,
    legal_document_version:'v1',accepted_ip:'192.0.2.9',snapshot:{},metadata:{}}))
  const click=()=>db.query<{reply:{status:string}}>('select public.gridex_finalize_website_contract_signature($1,$2,$3,$4,$5,$6::timestamptz,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12) as reply',
    [t.company,t.contract,t.application,t.offer,t.offerReference,accepted,JSON.stringify(legal),JSON.stringify(snap),JSON.stringify(evidence),'c'.repeat(64),'ip-summa','Provläsare'])
  const result=await click()
  expect(await allowed(t.contract)).toBe(true)
  expect((await click()).rows[0].reply).toEqual(result.rows[0].reply)
  expect((await db.query('select id from customer_legal_acceptances where contract_id=$1',[t.contract])).rows).toHaveLength(legal.length)
  expect(result.rows[0].reply.status).toBe('signed')
  expect((await db.query(`select signed_version=contract_version as version,signature_snapshot#>>'{switch_basis,requestedMethod}' as method,
    signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex') as bound,
    gridex_contract_source_intake.check_v1(c,gridex_contract_source_intake.facts_v1(c)) as reason
    from public.customer_contracts c where id=$1`,[t.contract])).rows).toEqual([{version:true,method:'Z03',bound:true,reason:'poa'}])
})


it('äldre anrop kan inte skriva en ny konsumentsignatur utan betalningsbekräftelse',async()=>{
  const t=await signable(4300)
  await expect(db.query(
    "select public.gridex_finalize_customer_contract_signature_v2($1,'ip-summa','Provläsare','192.0.2.8',true,array['supplier_switch','facility_information_lookup'],'ops_online_poa_v1')",
    [tokenHash(t.token)])).rejects.toThrow('payment_obligation_required')
})

it('avvisar ett inaktuellt kvitto innan signering',async()=>{
  const t=await signable(4400)
  await terms()
  const confirmation=await answer(t.token,true)
  confirmation.production_receipt_terms.sha256='f'.repeat(64)
  await expect(click(t.token,confirmation)).rejects.toThrow('receipt_version_changed')
})

it('betalningsbevis gäller bara eget bolag, version och avtal med oförändrad tidpunkt',async()=>{
  const t=await signable(4500)
  await terms()
  expect((await click(t.token,await answer(t.token,true))).already_signed).toBe(false)
  const { rows }=await db.query(`select
    gridex_production_settings.accepted_spot_payment_v1(c,$2) as own,
    gridex_production_settings.accepted_spot_payment_v1(c,$1) as other_version,
    gridex_production_settings.accepted_spot_payment_v1(jsonb_populate_record(c,jsonb_build_object('company_id',c.customer_id)),$2) as other_company,
    gridex_production_settings.accepted_spot_payment_v1(jsonb_populate_record(c,jsonb_build_object('id',c.customer_id)),$2) as other_contract,
    gridex_production_settings.accepted_spot_payment_v1(jsonb_populate_record(c,jsonb_build_object('signed_at',c.signed_at-interval '1 day')),$2) as wrong_instant
    from public.customer_contracts c where c.id=$1`,[t.contract,term])
  expect(rows).toEqual([{own:true,other_version:false,other_company:false,other_contract:false,wrong_instant:false}])
})
