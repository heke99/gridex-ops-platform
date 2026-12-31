import { expect,it,vi } from 'vitest'
import { checkOnboardingEvent, verifiedTestPoaReference, isFixedTestOffer, shortTestLease, archiveReceipt, isolatedMonthlyToggle, allowRequest, calendar, makeSwitch, checkReply, draftMatches, fixture, monthWire, month } from '../scripts/lib/staging-customer-to-draft.mjs'
import { assertRawTestEdifactPreflight } from '@/lib/ediel/testing/testCenterRawEdifactImport'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: Object.freeze({}) }))
const run = '0123456789abcdef0123456789abcdef'
const companyId = '12345678-1000-4000-8000-012345678901'
const path = () => makeSwitch(companyId,run,'POA1234')
it('Z03 och syntetiska svar i minnet', () => calendar(path()))
it('förkontrollerar en hel månad och samma testmottagare', () => {
  const x = path()
  const wire = monthWire(x)
  const parsed = assertRawTestEdifactPreflight(wire,month)
  expect(EdifactEnvelopeCodec.decode(wire).environment).toBe('test')
  expect(parsed.receiverEdielId).toBe(x.sender)
  expect(parsed.locations['172']).toEqual([x.point])
})
it('kopplar svaren till just denna förfrågan, kund, nätägare, anläggning och leveransstart', () => {
  const x = path()
  for (const [field,original,replacement] of [
    ['z04',x.transaction,'OTHER'],['z04',x.point,'735999260731000007'],['z04','REDACTED_NUMBER','REDACTED_NUMBER'],
    ['z04','REDACTED_NUMBER','REDACTED_NUMBER'], ['z04','61001:14','62001:14'],
    ['contrl',x.interchange,'BAD'], ['contrl',':14+1\'',':14+4\''],['aperak',x.document,'OTHER'],
    ['aperak','ERC+100','ERC+200'], ['z03',x.poa,'POA4567'],
  ] as const) {
    const changed=x[field].replaceAll(original,replacement)
    expect(changed).not.toBe(x[field])
    expect(() => checkReply({...x,[field]:changed})).toThrow()
  }
})
it('avvisar annan mätmånad och nollvärden före lagring', () => {
  const w = monthWire(path())
  expect(() => assertRawTestEdifactPreflight(w,'2026-10')).toThrow()
  expect(() => assertRawTestEdifactPreflight(w.replace('136:1000','136:0'),month)).toThrow()
})
const tenant={
  id:companyId, billing_settings:{}, metadata:{a4_proof_run:run,a4_archive_after_run:true,test_only:true,e2e:true},slug:'gridex-a4-'+run,
  test_mailbox:null,production_ediel_id:null,live_approved_at:null,ediel_shared_transport_mode:'disabled',outbound_frozen:true,
  default_environment:'test',operating_environment:'test',live_ediel_enabled:false,ediel_production_enabled:false,
  ediel_first_live_send_approved_at:null,ediel_production_enabled_at:null,production_mailbox:null,ediel_mailbox:null,
  ediel_customer_intake_edifact_mode:'disabled',ediel_primary_production_route_profile_id:null,ediel_id:'41002',
  invoice_export_enabled:false,invoice_export_target_system:null,billing_provider_environment:null,billing_automation_enabled:false,
  status:'active',lifecycle_status:'active',archived_at:null,is_paused:false,is_active:true,
}
it('kräver en ny reserverad testprofil', () => {
  expect(fixture(tenant,run)).toBe(companyId)
  for(const key of Object.keys(tenant))expect(() => fixture({...tenant,[key]:undefined},run)).toThrow()
  expect(() => fixture(tenant,'f'.repeat(32))).toThrow()
  for(const change of [{metadata:{}},{outbound_frozen:false},{ediel_shared_transport_mode:'shared_platform_mailbox'},{metadata:{...tenant.metadata,a4_archive_after_run:false}},{operating_environment:'production'},{invoice_export_enabled:true},
    {ediel_customer_intake_edifact_mode:'auto_after_readiness'},{invoice_export_target_system:'file_export'}]) {
    expect(() => fixture({...tenant,...change},run)).toThrow()
  }
})
it('spärrar externa anrop, export, skick och partner', () => {
  const host='https://staging.invalid'
  const test = (resource:string) => allowRequest(host+'/rest/v1/'+resource,'POST',host)
  expect(()=>test('rpc/gridex_begin_monthly_billing_run_v1')).not.toThrow()
  for (const s of ['rpc/approve_and_send','invoice_export_items','outbound_requests','tenant_email_outbox','rpc/send_mail',
    'invoice_export_runs','rpc/openai','customer_invoices','rpc/set_partner'])expect(()=>test(s)).toThrow()
  for (const url of ['https://other.invalid/rest/v1/customers',host+'/functions/v1/mail',host.replace('https','http')+'/rest/v1/customers'])
    expect(()=>allowRequest(url,'POST',host)).toThrow()
})
it('binder den enda interna händelsen till rätt kund och kvitto', () => {
  const core={operation_id:'op',customer_id:'customer',outbox_event_id:'event'}
  const event={id:'event',company_id:companyId,event_type:'customer.onboarding_committed',
    aggregate_type:'customer_onboarding_operation',aggregate_id:'op',idempotency_key:'customer-onboarding:op',
    subject_customer_id:'customer',payload:{customer_id:'customer',cross_tenant_signal_visibility:'platform_only'}}
  expect(()=>checkOnboardingEvent([event],core,companyId)).not.toThrow()
  for (const bad of [[],[event,event],...Object.keys(event).map(key=>[{...event,[key]:'other'}]),
    [{...event,payload:{...event.payload,customer_id:'other'}}],[{...event,payload:{...event.payload,cross_tenant_signal_visibility:'public'}}]]) {
    expect(()=>checkOnboardingEvent(bad,core,companyId)).toThrow('A4_onboarding_event')
  }
})
it('tillåter enbart läsning av händelser och deras utskickskö under kundprovet', () => {
  const host='https://staging.invalid'
  for (const resource of ['domain_events','event_outbox']) {
    const url=host+'/rest/v1/'+resource
    for (const method of ['GET','HEAD']) expect(()=>allowRequest(url,method,host)).not.toThrow()
    for (const method of ['POST','PATCH','DELETE']) expect(()=>allowRequest(url,method,host)).toThrow('A4_forbidden_write')
  }
  const publish=host+'/rest/v1/rpc/gridex_publish_domain_event_v1'
  for (const method of ['GET','HEAD','POST','PATCH']) expect(()=>allowRequest(publish,method,host)).toThrow('A4_forbidden_write')
})
it('kräver exakt ett internt utkast med rätt bolag, kundunderlag, pris, kWh och ingen avgift', () => {
  const input={companyId,customerId:'customer',billingUnderlayId:'underlay'}
  const draft={...input,status:'draft',billingMonth:month,invoiceFee:0,provider:null,sentAt:null,pricingRunId:null,
    amountIncVat:1250,amountExVat:1000,vatAmount:250,id:'draft',totalKwh:1000,lines:[{}],sourceBasisHash:'a'.repeat(64)}
  expect(()=>draftMatches(draft,input)).not.toThrow()
  for (const change of [{status:'sent'},{billingMonth:'2026-10'},{provider:'file_export'},{invoiceFee:1},{sentAt:'now'},
    {pricingRunId:'other'},{amountIncVat:1234},{companyId:'other'},{customerId:'other'},{billingUnderlayId:'other'},
    {totalKwh:0},{lines:[]},{sourceBasisHash:''}])expect(()=>draftMatches({...draft,...change},input)).toThrow()
})

function toggleTrial(mode:string) {
  const state = { fail:false, count:0, restoreCount:0, other:false, closed:false }
  const read = async () => {
    if (state.fail) { state.fail=false; throw new Error('unavailable') }
    const active = state.count===1 && !state.closed
    return {...tenant,updated_at:new Date(active?1500:500).toISOString(),
      updated_by:state.other?'other':'actor',billing_automation_enabled:active,
      billing_settings: active || mode==='prior' ? {monthly_drafts:{company_id:companyId,mode:'internal',environment:'test'}} : {}}
  }
  const stamps = [1000,2000]
  const toggle = isolatedMonthlyToggle({
    companyId,run,actorUserId:'actor',read,now:()=>stamps.shift() ?? 3000,
    settings:async(enabled:boolean)=>({enabled,version:enabled?'v2':'v1'}),
    save:async(version:string,value:boolean)=>{
      if (value) {
        expect(version).toBe('v1')
        state.count++
        if (mode==='lost') throw new Error('lost')
        if (mode==='read') state.fail=true
        return mode!=='negative'
      }
      expect(version).toBe('v2')
      state.restoreCount++
      state.closed=true
      if (mode==='lost_close') throw new Error('lost')
      return true
    },
  })
  return {state,toggle}
}
it.each(['lost','read','negative','lost_close','normal'])('återställer endast eget internläge efter %s',async mode=>{
  const {state,toggle}=toggleTrial(mode)
  if (['lost','read','negative'].includes(mode)) await expect(toggle.enable()).rejects.toThrow()
  else await toggle.enable()
  await toggle.restore()
  await toggle.restore()
  expect([state.count,state.restoreCount,state.closed]).toEqual([1,1,true])
})
it('bevarar äldre inställning och stoppar vid annan aktör eller okänd status',async()=>{
  const prior=toggleTrial('prior')
  await expect(prior.toggle.enable()).rejects.toThrow()
  expect(prior.state.count).toBe(0)
  const {state,toggle}=toggleTrial('lost')
  await expect(toggle.enable()).rejects.toThrow()
  state.other=true
  await expect(toggle.restore()).rejects.toThrow()
  state.fail=true
  await expect(toggle.restore()).rejects.toThrow()
  expect(state.restoreCount).toBe(0)
})

it('begränsar testidentiteten till en kort, egen och aktuell giltighetstid', () => {
  const now=Date.parse('2026-12-29T10:00:00Z')
  const lease={company_id:companyId,environment:'test',valid_from:'2026-12-29T09:55:00Z',valid_to:'2026-12-29T10:28:00Z'}
  const p={...lease,market:'electricity',is_enabled:true,metadata:{a4_proof_run:run,test_only:true}}
  const i={...lease,identifier_value:'41002',identifier_type:'EdielId',actor_id:companyId,subaddress:null}
  const role={...lease,role_code:'electricity_supplier',actor_id:companyId}
  expect(()=>shortTestLease(p,i,role,companyId,run,now)).not.toThrow()
  for (const change of [{valid_to:null},{company_id:'other'},{valid_from:'2026-12-29T10:05:00Z'},
    {environment:'production'},{is_enabled:false},{metadata:{}},{valid_to:'2026-12-29T10:20:00Z'}]) {
    expect(()=>shortTestLease({...p,...change},i,role,companyId,run,now)).toThrow()
  }
  expect(()=>shortTestLease(p,i,role,companyId,run,now+18*60000)).toThrow()
  expect(()=>shortTestLease(p,{...i,identifier_value:'41001'},role,companyId,run,now)).toThrow()
  expect(()=>shortTestLease(p,i,{...role,actor_id:'other'},companyId,run,now)).toThrow()
  const extended={valid_to:'2026-12-30T10:28:00Z'}
  expect(()=>shortTestLease({...p,...extended},{...i,...extended},{...role,...extended},companyId,run,now)).toThrow()
})
it('kräver arkivkvitto i rätt version och bevarar historik', () => {
  const receipt={company_id:companyId,status:'archived',changed:true,state_version:3}
  const after={...tenant,status:'archived',is_active:false,lifecycle_status:'closing',lifecycle_state_version:3}
  expect(()=>archiveReceipt(receipt,after,companyId,2,run)).not.toThrow()
  for(const change of [{status:'deleted_test_only'},{id:'other'},{is_active:true},{billing_automation_enabled:true},
    {metadata:{}},{lifecycle_status:'active'},{lifecycle_state_version:5},{outbound_frozen:false}])
    expect(()=>archiveReceipt(receipt,{...after,...change},companyId,2,run)).toThrow()
  expect(()=>archiveReceipt({...receipt,changed:false},after,companyId,2,run)).toThrow()
})

const fixed = {
  id: 'offer', energy_direction: 'consumption', contract_type: 'fixed',
  website_channel_status: 'missing', api_channel_status: 'paused',
  fixed_price_ore_per_kwh: 100, monthly_fee_sek: 0, invoice_fee_sek: 0, vat_rate: 0.25,
}
it('läser 25 procent moms som andelen 0,25 i det interna erbjudandet', () => {
  expect(isFixedTestOffer(fixed)).toBe(true)
})
it('stoppar procenttal, text, saknad eller felaktig momssats', () => {
  for (const vat_rate of [25, 0, 0.12, 0.2499, 0.2501, '0.25', null, undefined]) {
    expect(isFixedTestOffer({ ...fixed, vat_rate })).toBe(false)
  }
})
it('kräver fortfarande fast pris i öre, inga avgifter och inga aktiva externa kanaler', () => {
  for (const change of [
    { id: null }, { energy_direction: 'production' }, { contract_type: 'variable_monthly' },
    { website_channel_status: 'active' }, { api_channel_status: 'active' },
    { fixed_price_ore_per_kwh: 1 }, { fixed_price_ore_per_kwh: '100' },
    { monthly_fee_sek: 1 }, { invoice_fee_sek: 1 }, { invoice_fee_sek: null },
  ]) expect(isFixedTestOffer({ ...fixed, ...change })).toBe(false)
})

it('skiljer fullmaktens publika id från dess Z03-referens och binder båda till samma prov', () => {
  const reference='A4P'+run.toUpperCase()
  const row={reference,power_of_attorney_reference:'poa_'+run}
  const x = makeSwitch(companyId,run,verifiedTestPoaReference(run,row))
  expect(x.z03).toContain("RFF+ANJ:"+reference+"'")
  expect(x.z03).not.toContain(row.power_of_attorney_reference)
  calendar(x)
  for(const bad of [null,{...row,reference:null},{...row,reference:'A4P'+run.replace('0','9').toUpperCase()},
    {...row,reference:row.power_of_attorney_reference},{...row,power_of_attorney_reference:'poa_'+run.slice(1)},
    {...row,power_of_attorney_reference:null},{...row,power_of_attorney_reference:reference}])
    expect(() => verifiedTestPoaReference(run,bad)).toThrow('A4_missing_reference')
  expect(() => makeSwitch(companyId,run,row.power_of_attorney_reference)).toThrow('A4_scope')
  expect(() => makeSwitch(companyId,run,reference+'0')).toThrow('A4_scope')
})
it('kräver rätt referens i exakt fullmaktssegment', () => {
  const x=path()
  for (const bad of ['RFF+Z09:'+x.poa,'RFF+ANJ:'+x.poa+'0',"RFF+ANJ:"+x.poa+"'RFF+ANJ:"+x.poa])
    expect(() => checkReply({...x,z03:x.z03.replace('RFF+ANJ:'+x.poa,bad)})).toThrow('A4_z03')
})
