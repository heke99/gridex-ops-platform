// r4456: 19.6, NY.12
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { CLIENT_A, CLIENT_B, createNewBusinessDatabase, GRIDEX, seed } from './helpers/newBusinessGateDatabase'
import { prepareSigning, seedSignable, type Signable } from './helpers/signableContractFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(()=>({
  db:null as unknown as PGlite,company:null as string|null, signingDown:false,storageDown:false,blocked:0,uploadErrors:0,
  storage:new Map<string,Buffer>(),
  queue:vi.fn<(input:{companyId:string;idempotencyKey:string;to:string})=>Promise<{ok:boolean}>>(async()=>({ok:true})),
}))
vi.mock('server-only',()=>({}))
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-real-ip':'192.0.2.21','user-agent':'Prov'})}))
vi.mock('next/navigation',()=>({
  redirect:(path:string)=>{throw Error(new URL(path,'https://ops.example.invalid').search)}, unstable_rethrow:()=>undefined,
}))
vi.mock('@/lib/website/customerApplicationCommunication',()=>({
  companyEmailContext:async()=>({legalName:'Provbolaget',name:'Provbolaget',organizationNumber:null,postalAddress:null,
    supportEmail:'help@example.invalid',snapshotSha256:'a'.repeat(64),portalUrl:'https://ops.example.invalid'}),
}))
vi.mock('@/lib/email/sendCompanyEmail',()=>({sendCompanyEmail:io.queue}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{
  ...pgliteServiceClient(()=>io.db,{fault:({kind,target})=>{
    if(io.signingDown&&kind==='rpc'&&/^gridex_finalize_customer_contract_signature_v[234]$/.test(target)){
      io.blocked++
      throw Error('local_signing_unavailable')
    }
  }}),
  storage:{from:(bucket:string)=>({
    async upload(path:string,bytes:Buffer){
      const key=bucket+'/'+path
      if(io.storageDown){io.uploadErrors++;return {error:Error('local_archive_unavailable')}}
      if(io.storage.has(key)) return {error:{statusCode:'409',message:'already exists'}}
      io.storage.set(key,Buffer.from(bytes))
      return {data:{path},error:null}
    },
    async download(path:string){
      const buffer=io.storage.get(bucket+'/'+path)
      if(!buffer||io.storageDown) return {error:Error('local_archive_unavailable')}
      return {data:new Blob([Uint8Array.from(buffer)]),error:null}
    },
  })},
}}))

vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/lib/admin/guards',()=>({
  requireAdminPageAccess:async (permissions:string[])=>{
    expect(permissions).toEqual(['admin.dashboard.read'])
    return {userId:'00000000-0000-4000-8000-000000000013',companyId:io.company,isPlatformAdmin:io.company===null}
  },
  // Listan över stoppade startjobb är bara till för plattformens administratör.
  requirePlatformAdminAccess:async()=>{
    if (io.company!==null) throw Error('Endast plattformsadministratör')
    return {userId:'00000000-0000-4000-8000-000000000013',companyId:null,isPlatformAdmin:true}
  },
  isPlatformAdminContext:(admin:{isPlatformAdmin:boolean})=>admin.isPlatformAdmin,
}))
vi.mock('@/app/admin/system-health/actions',()=>({}))
vi.mock('@/app/admin/system-health/internalJobPanel',()=>({internalJobPanel:async()=>null}))
import SystemHealthPage from '@/app/admin/system-health/page'
import { renderToStaticMarkup } from 'react-dom/server'
import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { signContractAction } from '@/app/sign/contract/[token]/actions'
import { processPendingContractConfirmations } from '@/lib/customer-contracts/onlineSigning'

const companies=[GRIDEX,CLIENT_A,CLIENT_B]
const rows=async(sql:string)=>(await io.db.query(sql)).rows
const requests=()=>rows(`select company_id,used_at from customer_contract_signature_requests order by id`)
const confirmation=()=>rows(`select company_id,state,attempts,last_error from customer_contract_confirmation_deliveries order by signature_request_id`)
const submit=(t:Signable)=>{
  const form=new FormData()
  form.set('token',t.token)
  form.set('payment_obligation','payment_obligation_v1')
  return signContractAction(form)
}
const view=async(t:Signable,error?:string)=>renderToStaticMarkup(await ContractSigningPage({
  params:Promise.resolve({token:t.token}),searchParams:Promise.resolve({error}),
}))
const contracts:Signable[]=[]
async function checkAdmin(company:string|null,failures:number,waiting:number){
  io.company=company
  const html=renderToStaticMarkup(await SystemHealthPage())
  const count=(label:string)=>html.split(label)[1]?.match(/<\/div><div[^>]*>([^<]*)<\/div>/)?.[1]
  expect(count('Signeringsförsök som misslyckats')).toBe(String(failures))
  expect(count('Avtalsbekräftelser med fel')).toBe(String(waiting))
  expect(html).not.toMatch(/local_signing_unavailable|local_archive_unavailable|kund\d@|Påhittad Kund/)
  for(const t of contracts) expect(html).not.toContain(t.token)
}
beforeAll(async()=>{
  vi.stubEnv('SIGNATURE_EVIDENCE_SECRET','local-only')
  io.db=await createNewBusinessDatabase()
  await applyForwardMigration(io.db, '20270101100000_new_business_waits_for_actor_test')
  await applyForwardMigration(io.db, '20270120679288_signed_contract_source_check.sql')
  await applyForwardMigration(io.db, '20270120679291_production_receipt_terms_evidence.sql')
  await prepareSigning(io.db)
  await io.db.exec(`set request.jwt.claims='{"role":"service_role"}'`)
  for(const [index,c] of companies.entries()){
    const t=await seedSignable(io.db,(index+1)*1000,c)
    await seed(io.db,`update customer_contract_signature_requests set recipient_email='kund${index}@example.invalid' where id='${t.request}'`)
    contracts.push(t)
  }
},240_000)
afterAll(async()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.restoreAllMocks();await io.db?.close()})

it('lämnar länkarna giltiga vid signeringsfel, bevarar signaturerna vid arkivfel och återupptar bekräftelserna',async()=>{
  const failure=vi.spyOn(console,'error').mockImplementation(()=>undefined)
  io.signingDown=true
  await expect(submit(contracts[0])).rejects.toThrow('?error=not_signed')
  await checkAdmin(CLIENT_A,0,0)
  for(const t of contracts.slice(1)) await expect(submit(t)).rejects.toThrow('?error=not_signed')
  await checkAdmin(null,3,0)
  await checkAdmin(GRIDEX,1,0)
  expect(io.blocked).toBe(3)
  for(const t of contracts) expect(await view(t,'not_signed')).toContain('Avtalet kunde inte signeras')
  expect(failure).toHaveBeenCalledWith('[contract-signing] finalize_failed',{code:'signature_finalization_failed',receiptRead:true})
  expect(await requests()).toEqual(companies.map(company_id=>({company_id,used_at:null})))
  expect(await confirmation()).toEqual([])
  expect(io.queue).not.toHaveBeenCalled()
  io.signingDown=false

  io.storageDown=true
  for(const t of contracts) await expect(submit(t)).rejects.toThrow('?signed=1')
  const signed=await requests()
  expect(signed).toEqual(companies.map(company_id=>({company_id,used_at:expect.any(Date)})))
  expect(await confirmation()).toEqual(companies.map(company_id=>({company_id,state:'pending',attempts:1,last_error:'local_archive_unavailable'})))
  expect(io.uploadErrors).toBe(3)
  await checkAdmin(null,3,3)
  for(const c of companies) await checkAdmin(c,1,1)
  for(const t of contracts) expect(await view(t)).toContain('Avtalsbekräftelsen förbereds')
  expect(io.storage.size).toBe(0)
  expect(io.queue).not.toHaveBeenCalled()
  expect(await processPendingContractConfirmations()).toMatchObject({processed:0})

  io.storageDown=false
  vi.setSystemTime(new Date(Date.now()+6*60_000))
  expect(await processPendingContractConfirmations()).toMatchObject({processed:3,results:contracts.map(()=>({state:'queued',error:null}))})
  expect(await processPendingContractConfirmations()).toMatchObject({processed:0})
  expect(await requests()).toEqual(signed)
  expect(await confirmation()).toEqual(companies.map(company_id=>({company_id,state:'queued',attempts:2,last_error:null})))
  expect(io.storage.size).toBe(3)
  await checkAdmin(null,3,0)
  vi.setSystemTime(new Date(Date.now()+24*60*60_000))
  await checkAdmin(null,0,0)
  vi.useRealTimers()
  for(const t of contracts) expect(await view(t)).toContain('Avtalsbekräftelsen är köad')
  // De här publiceringarna saknar separat ångerinformation. Bara avtalsbekräftelsen har en köpost.
  expect(await rows('select id from customer_contracts where withdrawal_deadline_at is not null')).toEqual([])
  for(const [index,t] of contracts.entries()) {
    const mails=io.queue.mock.calls.map(([mail])=>mail).filter(mail=>mail.companyId===t.company)
    expect(mails).toMatchObject([{to:'kund'+index+'@example.invalid',idempotencyKey:'online_signature:'+t.request+':confirmation'}])
  }
},90_000)

it('räknar inte ett redan sparat godkännande i väntan på aktörstest som signeringsfel',async()=>{
  const t=await seedSignable(io.db,4000,CLIENT_A)
  await io.db.query(`insert into gridex_ediel_readiness.waiting_new_business
    (company_id,customer_id,customer_contract_id,action,channel,reason_code,reason_text,request_key,contract_fingerprint)
    values ($1,$2,$3,'contract_sign','online_link','test','Prov',$4,'prov')`,[t.company,t.customer,t.contract,t.request])
  io.signingDown=true
  await expect(submit(t)).rejects.toThrow('?error=not_signed')
  const html=await view(t,'not_signed')
  expect(html).toContain('Ditt godkännande är sparat')
  expect(html).not.toContain('Avtalet kunde inte signeras')
  const {rows}=await io.db.query(`select id from audit_logs where action='signature_finalization_failed' and entity_id=$1`,[t.request])
  expect(rows).toEqual([])
},90_000)
