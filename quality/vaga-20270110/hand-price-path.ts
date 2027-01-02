import { readFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'
import { expect, it, vi, beforeAll, afterAll } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals, synthetic, seedAgentPrincipal } from './helpers/handSupply'
import { quietly, smtpEnvironment, id, OPS_ADDRESS } from './helpers/supplyReceptionStack'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { minimalPdf } from './helpers/minimalPdf'
import { initialIntakeActionState } from '@/app/admin/customers/actionState'
import { createCustomerAction } from '@/app/admin/customers/actions.part-3'
import { supabaseService } from '@/lib/supabase/service'
import { saveContractWithFeedbackAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import { createCustomerAction as oldAction } from '@/app/admin/customers/before.part-3'
import { finalizeOnlineContractSignature, loadOnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { getCustomerContractById } from '@/lib/customer-contracts/db'
import { usesAtomicUnsignedEdit } from '@/lib/customer-contracts/revision'
import { pricingFacts } from '@/lib/customer-contracts/frozenPriceDisplay'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
const blocked = vi.hoisted(() => vi.fn(async () => { throw Error('Extern leverans förbjuden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: blocked }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(Error(decodeURIComponent(url)), { url }) },
  unstable_rethrow: (e: { url?: string }) => { if (e?.url) throw e },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ attemptContractConfirmationDelivery: async () => ({error:null}) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
const stack = createNativeRestStack()
const days = { start:'2026-11-30', end:'2026-12-02' }
const chain = agentChain(stack, days)
const rows = async <T=Record<string,unknown>>(sql:string, params:unknown[]=[]) => (await stack.db().query<T>(sql,params)).rows

beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  const files = new Map<string, Blob>()
  vi.spyOn(supabaseService.storage, 'from').mockImplementation(() => ({
    upload: async (name:string,file:Blob) => { files.set(name,file); return { data: { path:name }, error:null } },
    download: async (name:string) => ({ data:files.get(name),error:null }),
  }) as unknown as ReturnType<typeof supabaseService.storage.from>)
  let time = Date.parse('2026-10-28T08:00:00Z')
  const clock = vi.spyOn(Date,'now').mockImplementation(() => ++time)
  try {
    await chain.start({journey:true})
    const db = stack.db()
    await db.exec(readFileSync("supabase/migrations/20260802203000_canonical_runtime_consistency_hardening.sql","utf8").match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)![0])
    await db.exec(readFileSync("scripts/sql/staff-native-role-catalog-fixture.sql","utf8"))
    await db.exec(readFileSync("supabase/migrations/20260522_customer_flow_access_repair.sql","utf8"))
    await installJourneyMigrations(db)
    await seedAgentPrincipal(db,extra,'file_export')
    await db.exec("insert into permissions(key,name,is_active) values ('pricing.write','Pris',true),('contracts.create','Avtal',true) on conflict do nothing")
    await db.exec('grant usage on schema extensions to service_role')
    await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql','utf8').match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
    // Ett novemberpris per kvart. Sista dygnets medel är 1,20 kr, hela månaden 0,91 kr.
    await quietly(db,`insert into company_market_price_sources(company_id,source_key)
        select id,'elprisetjustnu' from companies on conflict do nothing;
      insert into spot_price_intervals(price_area,time_start,time_end,sek_per_kwh,resolution)
        select 'SE3',t,t+interval '15 minutes',case when t<'2026-11-30 00:00+01' then 0.9
          else 0.9 + 0.2 * (extract(minute from t)::int / 15) end,'quarter_hour'
        from generate_series('2026-11-01 00:00+01'::timestamptz,'2026-11-30 23:45+01',interval '15 minutes') t;
      insert into spot_price_monthly_summaries(price_area,billing_month,period_start,period_end,
        average_sek_per_kwh,min_sek_per_kwh,max_sek_per_kwh,interval_count,expected_interval_count,status,
        verified_at,locked_at,locked_by,covered_duration_minutes,expected_duration_minutes,source_checksum)
        select 'SE3','2026-11',min(time_start),max(time_end),avg(sek_per_kwh),min(sek_per_kwh),max(sek_per_kwh),
          count(*),2880,'locked',now(),now(),'${principals[0].actor}',43200,43200,
          encode(sha256(convert_to(string_agg(sek_per_kwh::text,',' order by time_start),'UTF8')),'hex')
        from spot_price_intervals where price_area='SE3'`)
    await quietly(db,`update companies set lifecycle_status='active',operating_environment='test',is_paused=false;
      insert into admin_users(user_id,role,is_active) select user_id,'super_admin',true from company_memberships;
      insert into tenant_legal_profiles(company_id,completeness_status,review_required) select id,'complete',false from companies on conflict(company_id) do update set completeness_status='complete',review_required=false;
      insert into legal_requirement_rules(customer_type,contract_type,channel,required_module_keys,status) select 'both',t,'all',array['general_terms','power_of_attorney'],'active'
      from unnest(array['fixed','variable_monthly','variable_hourly','variable_quarterly']) t;
      insert into legal_templates(id,module_key,status,name) values ('${id(6441)}','general_terms','active','Villkor'),('${id(6442)}','power_of_attorney','active','Fullmakt') on conflict do nothing;
      insert into legal_template_versions(legal_template_id,version_number,title,body,content_sha256,status,locked_at,published_at)
        select id,1,name,'Påhittade villkor',encode(sha256(convert_to('Påhittade villkor','UTF8')),'hex'),'published',now(),now() from legal_templates where module_key in ('general_terms','power_of_attorney')`)
    await db.exec(`alter view platform_go_live_readiness_v rename to riktig_vy;
      create table platform_go_live_readiness_v as select * from riktig_vy where false;
      insert into platform_go_live_readiness_v(company_id,has_actor_setting,has_brp,has_prodat_route,has_utilts_route,has_sender_identity) select id,true,true,true,true,true from companies;
      grant select on platform_go_live_readiness_v to service_role;
      alter view gridex_tenant_email_dispatch_readiness_v rename to riktig_epostvy;
      create table gridex_tenant_email_dispatch_readiness_v as select * from riktig_epostvy where false;
      insert into gridex_tenant_email_dispatch_readiness_v(company_id,event_key,enabled,template_active,can_send,domain_status,sender_email)
        select company_memberships.company_id,'contract.confirmation_sent',true,true,true,'verified',email from company_memberships join user_profiles on user_profiles.id=user_id`)
  } finally { clock.mockRestore() }
},600000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(blocked).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

const extra = {...principals[3], n:5, id:id(6501), actor:id(6502),route:id(6503),profile:id(6504),grid:id(6505),ediel:'41005',brp:'51005'}
it.each(['fixed','variable_monthly','variable_hourly','variable_quarterly','fixed'].map((type,n)=>({type,c:principals[n]??extra,legacy:n===4})))('$type från kundkort till faktura, äldre utkast $legacy',async ({type,c,legacy})=>{
  vi.setSystemTime(new Date('2026-11-01T11:00:00Z'))
  stack.signIn(c.actor,c.id)
  const {point,identity,email,address} = synthetic(c)
  const form = new FormData()
  for (const [k,v] of Object.entries({
    companyId:c.id,intakeFlowType:'switch',customerType:'private',firstName:'Syntetisk',lastName:'Kund',
    personalNumber:identity,email,...address,postalCode:address.postal_code,
    facilityId:point,meterPointId:point,gridAreaCode:'TES',gridOwnerId:c.grid,priceAreaCode:'SE3',
    contractTypeOverride:type,monthlyFeeSek:'30',variableFeeOrePerKwh:'3',invoiceFeeSek:'0',
    ...(type==='fixed'?{fixedPriceOrePerKwh:'117'}:{spotMarkupOrePerKwh:'5'}),overrideReason:'Provavtal',
    requestedStartMode:'specific_date',contractStartDate:days.start,contractSigningMethod:'draft',
    authorizationStatus:'signed',authorizationValidFrom:'2026-10-01',authorizationValidTo:'2027-01-31',
  })) form.set(k,v)
  form.set('signedPowerOfAttorneyFile',new File([new Uint8Array(minimalPdf())],'fullmakt.pdf',{type:'application/pdf'}))
  const r = await (legacy ? oldAction : createCustomerAction)(initialIntakeActionState,form)
  expect(r.status,r.message).toBe('success')
  const customer=r.createdCustomerId!,contract=r.createdContractId!
  if(legacy){
    const before = await getCustomerContractById(contract, { companyId: c.id })
    expect(before?.status).toBe('draft')
    expect(before?.price_snapshot).not.toHaveProperty('interval_resolution')
    // Den äldre prisraden har ingen prisplan men styr ändå kundkortets väg.
    expect(usesAtomicUnsignedEdit(before!)).toBe(true)
    const snapshotRows = () => rows<{id:string,hash:string}>(`select id,snapshot_hash as hash from contract_price_snapshots
      where company_id=$1 and customer_id=$2 and contract_id=$3 order by id`,[c.id,customer,contract])
    const originals = await snapshotRows()
    expect(originals).toHaveLength(1)
    const edit = new FormData()
    for (const [k,v] of Object.entries({
      customer_id:customer, customer_contract_id:contract, site_id:r.createdSiteId!, metering_point_id:r.createdMeteringPointId!,
      contract_type:type,status:'draft',starts_at:days.start,vat_rate:'25',fixed_price_ore_per_kwh:'117',
      green_fee_mode:'none',invoice_fee_sek:'0',monthly_fee_sek:'30',variable_fee_ore_per_kwh:'3',override_reason:'Provavtal',
      edit_request_id:randomUUID(), expected_updated_at:before!.updated_at, auto_renew_present:'1',
    })) edit.set(k,v)
    expect(await saveContractWithFeedbackAction(edit)).toMatchObject({ status:'saved', pricingRevised:false })
    expect(await snapshotRows()).toEqual(originals)
    const refresh = async () => {
      const row = await getCustomerContractById(contract, { companyId: c.id })
      edit.set('edit_request_id', randomUUID())
      edit.set('expected_updated_at', row!.updated_at)
      edit.set('acknowledge_current_terms','on')
    }
    await refresh()
    const result = await saveContractWithFeedbackAction(edit)
    expect(result).toMatchObject({status:'saved',pricingRevised:true})
    const after = await snapshotRows()
    expect(after).toHaveLength(2)
    expect(after).toContainEqual(originals[0])
    await refresh()
    expect(await saveContractWithFeedbackAction(edit)).toMatchObject({ status:'saved', pricingRevised:false })
    expect(await snapshotRows()).toEqual(after)
  }
  const token=randomBytes(32).toString('hex')
  await stack.db().exec(`set role service_role;set request.jwt.claims='{"role":"service_role"}'`)
  try {
    const req = await rows(`select gridex_queue_customer_contract_signature_command_v1(
      $1,$2,$3,$4,$5,'internal',24,gen_random_uuid(),null,
      jsonb_build_object('signing_url',$6::text,'from',$7::text,'sender_email',$7::text,
        'subject','Prov','html',$6::text,'template_id','system-default:contract.signature_requested:sv',
        'contract_name',contract_name,'contract_number',contract_number,'customer_number',customer_number,
        'sender_mode','verified_domain','template_version','v1')) ->>'delivery_status' as status
      from customer_contracts where company_id=$1 and customer_id=$2 and id=$3`,
      [c.id,customer,contract,c.actor,email,'https://example.invalid/sign/contract/'+token,OPS_ADDRESS])
    expect(req).toEqual([{status:'queued'}])
  } catch(e) { throw Error((e as Error).message+JSON.stringify((e as {hint?:string}).hint)) } finally {await stack.db().exec('reset role')}
  const pending = await loadOnlineSignatureReceipt(token)
  expect(pending?.contract_type).toBe(type)
  const price = pricingFacts(pending!.pricing_snapshot)
  expect(price).toMatchObject({ monthlyFeeSek: 30, variableFeeOrePerKwh: 3 })
  expect(type === 'fixed' ? price.fixedPriceOrePerKwh : price.spotMarkupOrePerKwh).toBeCloseTo(type === 'fixed' ? 117 : 5, 6)
  const signed = await finalizeOnlineContractSignature({token,ipAddress:'127.0.0.1',userAgent:'Prov',powerOfAttorneyAccepted:true,powerOfAttorneyTermsVersion:'ops_online_poa_v1',
    dynamicPriceConsentAccepted:true,dynamicPriceRiskVersion:DYNAMIC_PRICE_RISK_VERSION,switchStartBasis:pending?.switchStart?.basis,
    orderConfirmation:{payment_obligation:{version:'payment_obligation_v1',accepted:true}}})
  expect(signed).not.toMatchObject({waiting:true})
  const [{reference}] = await rows<{reference:string}>("select reference from powers_of_attorney where company_id=$1 and customer_id=$2 and status='signed'",[c.id,customer])
  const a=await chain.switchIn(c,'regular',{customer,contract,point,identity,reference,site:r.createdSiteId!,pointId:r.createdMeteringPointId!})
  vi.setSystemTime(new Date('2026-12-10T09:00:00Z'))
  stack.signIn(c.actor,c.id)
  const period=await chain.activate(a)
  const quarter=type==='variable_quarterly'
  await chain.readings(a,days.start,quarter?96:24,{quarter})
  const input={companyId:c.id,billingMonth:'2026-11'}
  const {generateBillingUnderlaysForMonth}=await import('@/lib/billing/underlayEngine')
  const ready=await generateBillingUnderlaysForMonth({...input,createdBy:c.actor})
  expect(ready.readyForPricing,JSON.stringify(ready)).toBe(1)
  const {calculatePricingPreviewForBillingMonth}=await import('@/lib/pricing/engine')
  const priced=await calculatePricingPreviewForBillingMonth({...input,persist:true})
  expect(priced,JSON.stringify(priced.errors)).toMatchObject({priced:1,errors:[]})
  const {prepareInvoiceDraftsForReview}=await import('@/lib/billing/invoiceReviewPrepare')
  const draft=await prepareInvoiceDraftsForReview({...input,environment:'test',provider:'file_export',actorUserId:c.actor})
  expect(draft,JSON.stringify(draft)).toMatchObject({created:1,failed:0,errors:[]})
  const invoices=await rows(`select p.status,p.total_kwh::int kwh,p.amount_inc_vat::float8 amount,u.supply_period_id from customer_invoices p
    join billing_underlays u on u.company_id=p.company_id and u.id=p.billing_underlay_id where p.company_id=$1 and p.customer_id=$2`,[c.id,customer])
  // 25, 75, 125 och 175 procent av snittvolymen vid 90, 110, 130 och 150 öre ger 132,5 öre/kWh.
  const baseOre = type === 'fixed' ? 117 : type === 'variable_monthly' ? 91 : quarter ? 132.5 : 120
  const signedRateOre = baseOre + (type === 'fixed' ? 0 : 5) + 3
  const amount = Math.round((24 * c.n * signedRateOre + 3000) * 1.25) / 100
  expect(invoices).toEqual([{ status: 'draft', kwh: 24 * c.n, amount, supply_period_id: period }])
},240000)
