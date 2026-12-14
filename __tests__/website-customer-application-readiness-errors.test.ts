import {NextRequest} from 'next/server'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {POST} from '@/app/api/v1/website/customer-applications/route'
import {loadTenantWebsiteFlowReadiness} from '@/lib/integrations/tenantWebsiteReadiness'
import type {IntegrationApiClient} from '@/lib/integrations/apiAuth'
import {TENANT_WEBSITE_RECOMMENDED_SCOPES,WEBSITE_CHECKOUT_REQUIRED_SCOPES} from '@/lib/integrations/websiteIntegrationContract'

const company='63000000-0000-4000-8000-000000000001'
const clientId='63000000-0000-4000-8000-000000000002'
const origin='https://website.example.invalid'
const internalReason='synthetic upstream configuration detail'
const ports=vi.hoisted(()=>({
  client:null as IntegrationApiClient|null,
  authDenied:false,
  schemaError:false,
  contractDenied:false,
  log:vi.fn(),
  process:vi.fn(),
  usage:vi.fn(),
  fetch:vi.fn<typeof fetch>(),
}))
vi.mock('@/lib/integrations/apiAuth',async original=>{
  const {bindAuthenticatedApiResponseProfile}=await import('@/lib/integrations/apiResponseProfile')
  return {
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess:async (_request:NextRequest,scopes:string[])=>{
    expect(scopes).toEqual(['website_applications.write'])
    if(ports.authDenied)return {ok:false,status:403,error:'Access denied',errorCode:'api_scope_missing'}
    bindAuthenticatedApiResponseProfile(ports.client!)
    return {ok:true,client:ports.client,context:{companyId:company}}
  },
  logIntegrationApiRequest:ports.log,
  }
})
vi.mock('@/lib/tenant/operationPolicy',()=>({
  getTenantOperationDecision:async (id:string,operation:string)=>{
    expect(id).toBe(company)
    const blocked=ports.contractDenied&&operation==='contract_channel.sell'
    return {allowed:!blocked,reason_code:blocked?internalReason:'allowed'}
  },
}))
vi.mock('@/lib/website/customerApplicationAutomationReadiness',()=>({
  evaluateCustomerApplicationAutomationReadiness:async(id:string)=>{
    expect(id).toBe(company)
    return {ready:true,warnings:[],checks:Object.fromEntries(
      ['verified_customer_email_sender','required_email_sender_queueable','required_email_templates_active',
       'required_email_rules_active','automation_user_configured','automation_user_verified','cron_secret_configured',
       'runtime_contract_ready','manual_operations_mailbox_ready'].map(key=>[key,true]),
    )}
  },
}))
vi.mock('@/lib/website/customerApplications',()=>({processWebsiteCustomerApplication:ports.process}))
vi.mock('@/lib/audit/actionLogger',()=>({scheduleUsageEvent:ports.usage}))
vi.mock('@/lib/supabase/service',async()=>{
  const {createClient}=await import('@supabase/supabase-js')
  return {supabaseService:createClient('http://127.0.0.1:1','synthetic-local-only',{
    auth:{autoRefreshToken:false,persistSession:false},global:{fetch:ports.fetch},
  })}
})

function request(){
  return new NextRequest('http://127.0.0.1/api/v1/website/customer-applications',{
    method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({}),
  })
}
beforeEach(()=>{
  ports.client={
    id:clientId,company_id:company,name:'Synthetic client',status:'active',key_prefix:'',secret_hash:'',
    scopes:[...TENANT_WEBSITE_RECOMMENDED_SCOPES],allowed_ips:[],allowed_origins:[origin],rate_limit_per_minute:120,expires_at:null,
  }
  ports.authDenied=false
  ports.schemaError=false
  ports.contractDenied=false
  ports.log.mockReset().mockResolvedValue(undefined)
  ports.process.mockReset().mockResolvedValue({ok:false,status:422,body:{
    code:'legal_acceptance_missing',error_stage:'validation',field:'legal_acceptances',
    blockers:[{code:'internal_validation_detail',message:internalReason}],hint:internalReason,
  }})
  ports.usage.mockReset().mockResolvedValue(undefined)
  ports.fetch.mockReset().mockImplementation(async(input)=>{
    const url=new URL(String(input))
    expect(url.origin).toBe('http://127.0.0.1:1')
    if(url.pathname.endsWith('/companies')){
      expect(url.searchParams.get('id')).toBe('eq.'+company)
      return Response.json([{id:company,status:'active',external_tenant_reference:'organization_6300synthetic',
        customer_portal_url:'https://portal.example.invalid/'}])
    }
    expect(url.searchParams.get('company_id')).toBe('eq.'+company)
    if(url.pathname.endsWith('/tenant_website_readiness_v')){
      if(ports.schemaError)return Response.json({code:'PGRST205',message:internalReason},{status:400})
      return Response.json([Object.fromEntries(
        ['has_public_contracts','has_terms','has_privacy_policy','has_withdrawal','has_power_of_attorney_text',
         'has_price_terms','has_verified_sender','has_mail_templates'].map(key=>[key,true]),
      )])
    }
    if(url.pathname.endsWith('/webhook_subscriptions')){
      expect(url.searchParams.get('api_client_id')).toBe('eq.'+clientId)
      return new Response(null,{headers:{'content-range':'*/0'}})
    }
    throw new Error('Unexpected local readiness query')
  })
  vi.spyOn(console,'info').mockImplementation(()=>undefined)
  vi.spyOn(console,'warn').mockImplementation(()=>undefined)
})
afterEach(()=>vi.restoreAllMocks())

it('returns supported checkout blockers while omitting internal operation details',async()=>{
  ports.client!.allowed_origins=[]
  ports.contractDenied=true
  const readiness=await loadTenantWebsiteFlowReadiness({companyId:company,client:ports.client!})
  expect(readiness.blockers).toEqual(expect.arrayContaining([
    expect.objectContaining({code:'allowed_origin_missing'}),
    expect.objectContaining({code:'tenant_operation_blocked_contract_channel_sell',message:expect.stringContaining(internalReason)}),
  ]))
  const result=await POST(request())
  expect(result.status).toBe(409)
  const fault=await result.json()
  expect(fault.error).toMatchObject({code:'integration_not_ready',stage:'integration_readiness',retryable:true})
  expect(fault.error.blockers).toEqual([expect.objectContaining({code:'allowed_origin_missing',message:expect.any(String)})])
  expect(fault.error.hint).toContain('integration setup')
  expect(fault.error.details).toBeUndefined()
  expect(JSON.stringify(fault)).not.toContain(internalReason)
  expect(ports.log).toHaveBeenCalledWith(expect.objectContaining({
    client:expect.objectContaining({company_id:company}),
    metadata:expect.objectContaining({blockers:expect.arrayContaining(['allowed_origin_missing','tenant_operation_blocked_contract_channel_sell'])}),
  }))
  expect(ports.process).not.toHaveBeenCalled()
})

it('returns a support hint without printing a failed dependency',async()=>{
  ports.schemaError=true
  ports.client!.allowed_origins=[]
  const result=await POST(request())
  expect(result.status).toBe(503)
  const fault=await result.json()
  expect(fault.error).toMatchObject({code:'integration_schema_not_ready',stage:'integration_readiness',retryable:true,blockers:[]})
  expect(fault.error.hint).toContain('Gridex support')
  expect(JSON.stringify(fault)).not.toContain(internalReason)
  expect(ports.log).toHaveBeenCalledWith(expect.objectContaining({
    metadata:expect.objectContaining({blockers:expect.arrayContaining(['tenant_website_readiness_schema_missing'])}),
  }))
  expect(ports.process).not.toHaveBeenCalled()
})

it('does not gate ordinary checkout on portal or webhook continuation',async()=>{
  ports.client!.scopes=[...WEBSITE_CHECKOUT_REQUIRED_SCOPES]
  const readiness=await loadTenantWebsiteFlowReadiness({companyId:company,client:ports.client!})
  expect(readiness).toMatchObject({website_checkout_ready:true,customer_portal_ready:false,webhook_delivery_ready:false})
  const result=await POST(request())
  expect(result.status).toBe(422)
  expect(ports.process).toHaveBeenCalledOnce()
  const payload=await result.json()
  expect(payload.error).toMatchObject({code:'legal_acceptance_missing',stage:'validation',field:'legal_acceptances',blockers:[]})
  expect(JSON.stringify(payload)).not.toContain(internalReason)
})

it('returns a missing scope error before any readiness reads or diagnostic disclosure',async()=>{
  ports.authDenied=true
  const result=await POST(request())
  expect(result.status).toBe(403)
  expect((await result.json()).error).toMatchObject({code:'api_scope_missing',stage:'authorization',blockers:[]})
  expect(ports.fetch).not.toHaveBeenCalled()
  expect(ports.process).not.toHaveBeenCalled()
})

it.each(['2026-10-02.3','2026-10-04.1'])('preserves the selected published revision %s and suppresses internal details',async revision=>{
  ports.client!.metadata={api_contract_profiles:{website:revision}}
  ports.client!.allowed_origins=[]
  ports.contractDenied=true
  const result=await POST(request())
  expect(result.status).toBe(409)
  expect(result.headers.get('x-gridex-contract-version')).toBe(revision)
  const fault=await result.json()
  expect(fault.error).toMatchObject({code:'integration_not_ready',stage:'integration_readiness',blockers:[expect.objectContaining({code:'allowed_origin_missing'})]})
  expect(JSON.stringify(fault)).not.toContain(internalReason)
})
