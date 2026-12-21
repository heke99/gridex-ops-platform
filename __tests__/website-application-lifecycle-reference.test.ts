import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {NextRequest} from 'next/server'
import {afterAll,beforeAll,expect,it,vi} from 'vitest'
import type {DomainEventRow} from '@/lib/events/domainEvents'
import {buildPublicWebhookPayload} from '@/lib/integrations/webhooks'
import {projectWebsiteWebhookResponse} from '@/lib/integrations/apiResponseProfile'
import {projectWebhookPayloadToAllowedFields,webhookEventClassification} from '@/lib/integrations/webhookEventClassification'
import {continueWebsiteCustomerApplication} from '@/lib/website/customerApplicationRepair'
import {GET} from '@/app/api/v1/website/customer-applications/[applicationId]/route'

type Row=Record<string,unknown>
const id=(n:number)=>'64000000-0000-4000-8000-'+String(n).padStart(12,'0')
const company=id(1), client=id(2), application=id(3), customer=id(4), workflow=id(5), operation=id(6)
const publicNumber='SQ-000064'
const storedAt='2026-12-10T01:00:00Z'
const scope='organization_syntheticpublicreference6400'
const db=new PGlite()
const schema=readFileSync('supabase/schema.sql','utf8')
const ports=vi.hoisted(()=>({
  fetch:vi.fn<typeof fetch>(),
  mail:vi.fn(),
  transport:vi.fn(),
  queries:[] as Array<{table:string;method:string;filters:URLSearchParams}>,
}))
vi.mock('@/lib/integrations/apiAuth',async original=>({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess:async (_request:NextRequest,scopes:string[])=>{
    expect(scopes).toEqual(['website_switch_status.read'])
    return {ok:true,client:{id:client,company_id:company},context:{companyId:company}}
  },
  logIntegrationApiRequest:async()=>undefined,
}))
vi.mock('@/lib/integrations/publicWebhookTransport',()=>({postPublicWebhook:ports.transport}))
vi.mock('@/lib/email/emailEvents',()=>({triggerEmailEvent:ports.mail}))
vi.mock('@/lib/website/customerApplicationCommunication',()=>({
  dispatchInitialWebsiteApplicationEmails:async()=>({results:[],events:[]}),
  communicationStatusSnapshot:()=>({pending:false}),
  companyEmailContext:async()=>{throw new Error('No customer email continuation expected')},
  eventVariables:()=>{throw new Error('No customer email expected')},
}))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator',()=>({processWebsiteApplicationIntake:async()=>{throw new Error('No market operation expected')}}))
vi.mock('@/lib/customer-operations/customerProcessNextStepEngine',()=>({evaluateAndRunNextCustomerStep:async()=>{throw new Error('No market operation expected')}}))
vi.mock('@/lib/supabase/service',async()=>{
  const {createClient}=await import('@supabase/supabase-js')
  return {supabaseService:createClient('http://127.0.0.1:1','synthetic-only-port',{
    auth:{persistSession:false,autoRefreshToken:false},global:{fetch:ports.fetch},
  })}
})

function exactTable(name:string) {
  const result=schema.match(new RegExp(`^CREATE TABLE public\\.${name} \\(\\n[\\s\\S]*?^\\);`,'m'))?.[0]
  if(!result)throw Error(`Missing table ${name}`)
  return result
}
function exactFunction(name:string){
  const start=schema.indexOf(`CREATE FUNCTION public.${name}(`)
  const tag=schema.slice(start).match(/\n\s+AS (\$[a-z_]*\$)\n/)?.[1]
  if(start<0||!tag)throw Error(`Missing routine ${name}`)
  const end=schema.indexOf(`\n${tag};`,start)
  if(end<0)throw Error(`Missing routine body ${name}`)
  return schema.slice(start,end+tag.length+2)
}

beforeAll(async()=>{
  await db.exec(`
    CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.gen_random_bytes(integer) RETURNS bytea LANGUAGE sql VOLATILE
      AS 'SELECT substring(uuid_send(gen_random_uuid()) from 1 for $1)';
  `)
  await db.exec(exactTable('domain_events'))
  await db.exec(exactTable('event_outbox'))
  for(const name of ['event_outbox_unique_named_destination_idx','domain_events_idempotency_key_idx']){
    const index=schema.match(new RegExp(`^CREATE UNIQUE INDEX ${name} .+;$`,'m'))?.[0]
    if(!index)throw Error(`Missing native event index ${name}`)
    await db.exec(index)
  }
  await db.exec(exactFunction('gridex_publish_domain_event_v1'))
})
afterAll(async()=>db.close())

async function runContinuation(applicationNumber: string | null = publicNumber, informationSave: 'ok' | 'error' | 'missing' = 'ok', claimStatus: string | null = null){
  // Physical deliveries are outside the probe. The native writer stores the
  // event and its own durable fan-out row.
  await db.exec('TRUNCATE public.event_outbox,public.domain_events')
  ports.queries.length=0
  ports.mail.mockClear()
  ports.transport.mockClear()
  const applicationRow:Row={
    id:application,company_id:company,application_number:applicationNumber,customer_id:customer,
    customer_number:'SQ-500001',contract_number:'AVT-SQ-500001-1',customer_site_id:null,metering_point_id:null,contract_id:null,
    status:'accepted',next_step:'continue_onboarding',updated_at:storedAt,
    payload:{
      customer:{first_name:'Syntetisk',last_name:'Sökande'},
      settlement:{model:'fixed_price',customer_accepts:'fixed_energy_price',energy_price_locked_at_signup:true,
        uses_actual_metered_consumption:true,market_data_role:'not_applicable',settlement_resolution:'fixed'},
    },
    response_payload:{application_number:'untrusted-old-payload-reference'},
  }
  const workflowRow:Row={id:workflow,company_id:company,state:'canonical_data_committed',
    next_action:'continue_onboarding',failure_code:null,last_job_id:null,updated_at:storedAt,
    snapshot:{},operation_id:operation,workflow_version:1,
  }
  ports.fetch.mockReset().mockImplementation(async(input,init)=>{
    const request=new Request(input,init)
    const url=new URL(request.url)
    expect(url.origin).toBe('http://127.0.0.1:1')
    const table=url.pathname.split('/').at(-1)??''
    ports.queries.push({table,method:request.method,filters:url.searchParams})
    if(table==='gridex_publish_domain_event_v1'){
      const {p_event}=await request.json()
      expect(p_event.company_id).toBe(company)
      const response=await db.query<{value:unknown}>('SELECT public.gridex_publish_domain_event_v1($1::jsonb) AS value',[p_event])
      return Response.json(response.rows[0].value)
    }
    if(table==='gridex_transition_customer_application_workflow'){
      const body=await request.json() as Row
      expect(body).toMatchObject({p_company_id:company,p_customer_application_id:application})
      workflowRow.state=body.p_to_state
      workflowRow.next_action=(body.p_metadata as Row)?.next_action ?? null
      workflowRow.workflow_version=Number(workflowRow.workflow_version)+1
      return Response.json([{workflow_id:workflow,operation_id:operation,state:workflowRow.state,workflow_version:workflowRow.workflow_version}])
    }
    if(table==='event_outbox'){
      if(request.method==='PATCH'){
        expect(url.searchParams.get('status')).toBe('eq.processing')
        return new Response(null,{status:204})
      }
      expect(request.method).toBe('GET')
      return Response.json([])
    }
    expect(url.searchParams.get('company_id')).toBe('eq.'+company)
    if(table==='website_customer_applications'){
      const byNumber=url.searchParams.get('application_number')
      if(byNumber!==null){
        expect(url.searchParams.get('workflow.company_id')).toBe('eq.'+company)
        return Response.json(byNumber==='eq.'+publicNumber?[{...applicationRow,workflow:[workflowRow]}]:[])
      }
      expect(url.searchParams.get('id')).toBe('eq.'+application)
      if(request.method==='PATCH'){
        const update=await request.json()
        if(update.status==='needs_information'){
          if(informationSave==='error')return Response.json({code:'08006',message:'Synthetic application write unavailable'},{status:503})
          if(informationSave==='missing')return url.searchParams.has('select') ? Response.json([]) : new Response(null,{status:204})
        }
        Object.assign(applicationRow,update)
        return url.searchParams.has('select') ? Response.json({id:application}) : new Response(null,{status:204})
      }
      return Response.json(url.searchParams.get('select')==='*'?[applicationRow]:applicationRow)
    }
    if(table==='customer_portal_claims'){
      expect(url.searchParams.get('metadata->>application_id')).toBe('eq.'+application)
      return Response.json(claimStatus?[{status:claimStatus}]:[])
    }
    if(table==='customer_application_workflows'){
      expect(url.searchParams.get('customer_application_id')).toBe('eq.'+application)
      return Response.json([workflowRow])
    }
    // The customer has an email address, so a fullmakt request email would be
    // attempted if it were not withheld (no signing link exists yet).
    if(table==='customers')return Response.json([{id:customer,customer_number:'SQ-500001',email:'kund@example.invalid'}])
    if(['supplier_switch_requests','customer_operation_jobs','communication_logs','electricity_supply_periods'].includes(table))return Response.json([])
    throw Error(`Unexpected synthetic fetch ${request.method} ${table}`)
  })

  const continuation=continueWebsiteCustomerApplication({companyId:company,applicationId:application,operationId:operation})
  if(informationSave!=='ok'){
    await expect(continuation).rejects.toMatchObject({
      message:informationSave==='error'?'Synthetic application write unavailable':'website_application_information_save_unconfirmed',
    })
  }else{
    expect(await continuation).toMatchObject({status:'needs_review',result:{reason_code:'power_of_attorney_missing'}})
  }
  expect(ports.transport).not.toHaveBeenCalled()
  expect(ports.mail).not.toHaveBeenCalled()
  const {rows:events}=await db.query<DomainEventRow>('SELECT * FROM public.domain_events ORDER BY occurred_at,id')
  const accepted=events.find(event=>event.event_type==='customer_application.accepted')
  expect(accepted).toBeDefined()
  const state=events.find(event=>event.event_type==='customer_application.status_changed'&&event.payload?.workflow_state==='initial_notifications_queued')
  expect(state).toBeDefined()
  return {accepted:accepted!,state:state!,events}
}

function get(applicationNumber:string){
  return GET(new NextRequest(`http://127.0.0.1/api/v1/website/customer-applications/${applicationNumber}`,{
    headers:{prefer:'omit-webhook-diagnostics'},
  }),{params:Promise.resolve({applicationId:applicationNumber})})
}

it('publishes the persisted reference in both events and resolves it through the ordinary status API',async()=>{
  const {accepted,state,events}=await runContinuation()
  expect(accepted.payload).toMatchObject({application_id:application,customer_id:customer,operation_id:operation})
  const payload=buildPublicWebhookPayload(accepted,scope)
  expect(payload.event_type).toBe('customer_application.accepted')
  expect(payload.data).toEqual({application_number:publicNumber,status:'accepted'})
  expect(payload.aggregate.reference).toBe(publicNumber)

  const queue=(await db.query<{n:number}>('SELECT count(*)::int n FROM public.event_outbox')).rows[0]
  expect(queue.n).toBe(events.length)
  const needsInformation=events.find(event=>event.event_type==='customer_application.needs_information')
  expect(needsInformation).toBeDefined()
  const needsInformationPayload=buildPublicWebhookPayload(needsInformation!,scope)
  expect(needsInformationPayload.data).toMatchObject({
    application_number:publicNumber,status:'needs_customer_information',reason_code:'power_of_attorney_missing',
  })
  expect(needsInformationPayload.aggregate.reference).toBe(publicNumber)
  expect(buildPublicWebhookPayload(state,scope).aggregate.reference).toBe(publicNumber)

  const status=await get(needsInformationPayload.aggregate.reference)
  expect(status.status).toBe(200)
  expect(await status.json()).toMatchObject({
    data:{application_number:publicNumber,status:'needs_customer_information',stage:'facility_information_required',next_step:'request_power_of_attorney_completion'},
  })
})

it('keeps historical continuation working without inventing a reference when the stored number is missing',async()=>{
  const {accepted,events}=await runContinuation(null)
  expect(buildPublicWebhookPayload(accepted,scope).data).not.toHaveProperty('application_number')
  expect(events.some(event=>event.event_type==='customer_application.needs_information')).toBe(true)
})

it('preserves the real public number when it is included in an accepted event supplied to the projection',async()=>{
  const {accepted}=await runContinuation()
  const sourceEvent={...accepted,payload:{...accepted.payload,application_number:publicNumber,status:'accepted'}}
  for(const type of ['website','partner','events'] as const){
    const projected=buildPublicWebhookPayload(sourceEvent,scope,type)
    expect(projected.data).toEqual({application_number:publicNumber,status:'accepted'})
    expect(projected.aggregate.reference).toBe(publicNumber)
    expect(JSON.stringify(projected)).not.toContain(application)
  }
  const payload=buildPublicWebhookPayload(sourceEvent,scope,'website')
  const classified=webhookEventClassification(accepted.event_type,'website')!
  for(const revision of ['2026-10-02.3','2026-10-04.1','2026-10-09.1']){
    const projected=projectWebsiteWebhookResponse(payload,revision)
    const body=projectWebhookPayloadToAllowedFields(projected,classified.allowedFields)
    expect(body.data).toEqual({application_number:publicNumber,status:'accepted'})
    expect(body.aggregate).toMatchObject({reference:publicNumber})
    expect(JSON.stringify(body)).not.toContain(application)
  }
})

it('preserves the frozen event and queued receipt when its original publish key is retried',async()=>{
  const {accepted}=await runContinuation()
  const replay={...accepted,payload:{...accepted.payload,application_number:publicNumber,status:'accepted'}}
  const {rows:[result]}=await db.query<{value:{event:DomainEventRow;replayed:boolean}}>(
    'SELECT public.gridex_publish_domain_event_v1($1::jsonb) AS value',[replay],
  )
  expect(result.value.replayed).toBe(true)
  expect(result.value.event.id).toBe(accepted.id)
  expect(result.value.event.payload).toEqual(accepted.payload)
  const {rows:[queue]}=await db.query<{n:number}>(
    'SELECT count(*)::int n FROM public.event_outbox WHERE company_id=$1 AND domain_event_id=$2',[company,accepted.id],
  )
  expect(queue.n).toBe(1)
})

it.each(['error','missing'] as const)('withholds the completion-request event after %s from the scoped application update',async informationSave=>{
  const {events}=await runContinuation(publicNumber,informationSave)
  expect(events.some(event=>event.event_type==='customer_application.needs_information')).toBe(false)
})

it.each([
  ['pending',null,null],
  ['rejected',null,null],
  ['approved','SQ-500001','AVT-SQ-500001-1'],
  [null,'SQ-500001','AVT-SQ-500001-1'],
])('with portal claim %s the webhook and status carry customer number %s and contract number %s',async(claimStatus,customerNumber,contractNumber)=>{
  const {state}=await runContinuation(publicNumber,'ok',claimStatus)
  expect(state.payload).toMatchObject({customer_number:customerNumber,contract_number:contractNumber})
  const status=(await (await get(publicNumber)).json()).data
  expect(status.customer_number).toBe(customerNumber)
  if(!customerNumber)expect(JSON.stringify([buildPublicWebhookPayload(state,scope),status])).not.toContain('SQ-500001')
})
