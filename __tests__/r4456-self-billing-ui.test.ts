// r4456: NY.65, NY.67, PB.08, PF.01, PF.02, PF.03, PF.04, PF.05, PF.06, PF.17, PF.18, PF.19
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { issueSelfBillingAction, recordSelfBillingAgreementAction } from '@/app/admin/customers/[id]/self-billing-actions'
import { saveSelfBillingSettingsAction } from '@/app/admin/companies/[id]/self-billing-actions'
import SelfBillingDocument from '@/components/admin/customers/SelfBillingDocument'
import { readSelfBillingCard } from '@/lib/production/selfBilling'
import { IDLE_CUSTOMER_ACTION_STATE as idle } from '@/app/admin/customers/[id]/customer-action-state'

const io = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), check: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: io.check }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: io.access, RESTRICTED_CUSTOMER_MESSAGE: 'Skyddad kund' }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'actor' }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// Static rendering does not wait for forms that load on demand.
vi.mock('@/components/admin/customers/lazyCustomerForms', () => import('@/components/admin/customers/SelfBillingForms'))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', () => ({
  getActorUserId: async () => 'actor', CustomerActionError: Error,
  runCustomerCardAction: async (run: () => Promise<unknown>) => { try { return await run() } catch { return { status: 'error' } } },
}))

const company = '31000000-0000-4000-8000-000000000001'
const scope = { companyId: company, customerId: 'customer', actorUserId: 'actor' }
function form(values: Record<string,string>) {
  const f = new FormData()
  for (const [k,v] of Object.entries({ expected_company_id: company, customer_id: 'customer', ...values })) f.set(k,v)
  return f
}
beforeEach(() => {
  vi.stubGlobal('React', React)
  io.rpc.mockReset()
  io.access.mockReset().mockResolvedValue('none')
  io.check.mockReset().mockResolvedValue(company)
})
afterEach(() => vi.unstubAllGlobals())

it('sparar antal dagar från bolaget utan standardfrist', async () => {
  const data = { company_id: company, termsText:'Avtal', approvalMethod:'silent', approvalInstructions:'Granska', objectionInstructions:'Kontakta oss' }
  await expect(saveSelfBillingSettingsAction(form(data))).rejects.toThrow('error=')
  expect(io.rpc).not.toHaveBeenCalled()
  io.rpc.mockResolvedValue({data:'saved'})
  await expect(saveSelfBillingSettingsAction(form({...data,objectionDays:'23',objectionFrom:'issuedOn'}))).rejects.toThrow('success=')
  expect(io.rpc).toHaveBeenCalledWith('ediel_save_self_billing_settings_v1', expect.objectContaining({p_company_id:company,p_settings:expect.objectContaining({objectionDays:23,objectionFrom:'issuedOn'})}))
})

it('kräver besked om elektronisk faktura och bevarar säljarens egen serie', async () => {
  const data = { choice:'accepted', agreedOn:'2026-01-01', evidenceReference:'ref', settingsId:'v', prefix:'K', firstNumber:'12' }
  io.rpc.mockResolvedValue({data:'saved'})
  expect((await recordSelfBillingAgreementAction(idle,form(data))).status).toBe('error')
  expect(io.rpc).not.toHaveBeenCalled()
  expect((await recordSelfBillingAgreementAction(idle,form({...data,electronicConsent:'no'}))).status).toBe('success')
  expect(io.rpc).toHaveBeenCalledWith('ediel_record_self_billing_agreement_v1',expect.objectContaining({
    p_agreement:{ ...data, firstNumber:12, electronicConsent:false },p_customer_id:'customer',p_company_id:company,
  }))
})

it('kan registrera att kunden fakturerar själv utan att skapa en serie', async () => {
  io.rpc.mockResolvedValue({data:'saved'})
  const data = { choice:'own_invoice', agreedOn:'2026-01-01', evidenceReference:'ref' }
  expect((await recordSelfBillingAgreementAction(idle,form(data))).status).toBe('success')
  expect(io.rpc.mock.calls[0][1].p_agreement).toEqual(data)
})

it('skickar bara underlag, vald form och kontrollerad behörighet till framställning', async () => {
  io.rpc.mockResolvedValue({data:{replayed:false,documents:[{companyId:company,customerId:'customer',statementId:'s',number:'K12'}]}})
  const f = form({statement_id:'s', medium:'paper',amount:'9999',actorUserId:'wrong'})
  io.access.mockResolvedValueOnce('denied')
  expect((await issueSelfBillingAction(idle,f)).status).toBe('error')
  expect(io.rpc).not.toHaveBeenCalled()
  expect((await issueSelfBillingAction(idle,f)).status).toBe('success')
  expect(io.rpc).toHaveBeenCalledWith('ediel_issue_production_self_billing_v1',{p_company_id:company,p_actor_user_id:'actor',p_customer_id:'customer',p_statement_id:'s',p_electronic:false})
})

it.each(['own','client-a','client-b'])('nekar främmande dokument på kundkort %s',async companyId=>{
  io.rpc.mockImplementation(async (name:string)=>({data:name==='ediel_read_self_billing_v1'?{settings:null,agreement:null,series:null}:{statements:[],documents:[{companyId:'other',customerId:'customer'}],responses:[]}}))
  await expect(readSelfBillingCard({...scope,companyId})).rejects.toThrow()
})

it('visar kreditens eget nummer, tidigare nummer, parter, område, invändning och exakta ören', () => {
  const address = {street:'Testvägen',postalCode:'00000',city:'Teststad',country:'SE'}
  const doc = {id:'1',companyId:company,customerId:'customer',statementId:'s',supplyPeriodId:'p',number:'K12',originalNumber:'K11',
    issuedOn:'2026-11-02',kind:'credit' as const,heading:'Kredit',firstDay:'2026-10-01',lastDay:'2026-10-31',electronic:false,
    objectionUntil:'2026-11-25',objectionInstructions:'Svara skriftligt',approvalMethod:'silent',approvalInstructions:'Granska',
    seller:{ ...address,name:'Säljare A',vatNumber:'SE000000000001' },buyer:{ ...address,name:'Köpare B' },
    point:{facilityId:'P1',gridArea:'ABC',priceArea:'SE3'},lines:[],fees:[],groups:[],kwh:'-12.345',amountOre:'-1001',vatOre:'-250',totalOre:'-1251',feeOre:'0',feeVatOre:'0'}
  const html = renderToStaticMarkup(React.createElement(SelfBillingDocument, { document: doc }))
  for (const value of ['Självfakturering','K12','K11','Testvägen','Säljare A','SE000000000001','Köpare B','P1','ABC','SE3','2026-10-01','2026-10-31','2026-11-25','Svara skriftligt','-12,51']) expect(html).toContain(value)
  expect(html).not.toMatch(/skattereduktion|energiskatt|nätnytta/i)
})

it('kräver att bolaget själv anger invändningsfristens utgångspunkt', async()=>{
  io.rpc.mockResolvedValue({data:'saved'})
  await expect(saveSelfBillingSettingsAction(form({company_id:company,termsText:'Avtal',approvalMethod:'silent',approvalInstructions:'Granska',objectionInstructions:'Svara',objectionDays:'20'}))).rejects.toThrow('error=')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('sparar besked för en bestämd självfaktura med handlingens referens',async()=>{
  const {recordSelfBillingResponseAction} = await import('@/app/admin/customers/[id]/self-billing-actions')
  const f = form({document_id:'document',response:'objected',received_on:'2026-10-12',evidence_reference:'Ärende 9'})
  io.rpc.mockResolvedValue({data:'saved'})
  expect((await recordSelfBillingResponseAction(idle,f)).status).toBe('success')
  expect(io.rpc).toHaveBeenCalledWith('ediel_record_self_billing_response_v1',{p_company_id:company,p_actor_user_id:'actor',p_customer_id:'customer',p_document_id:'document',p_response:'objected',p_received_on:'2026-10-12',p_evidence_reference:'Ärende 9'})
})

it('visar skilda val för egen faktura, medgivande, återkallelse och invändning',async()=>{
  const { AgreementForm, ResponseForm, IssueForm } = await import('@/components/admin/customers/SelfBillingForms')
  const fields = {companyId:company,customerId:'customer'}
  const html = renderToStaticMarkup(React.createElement(AgreementForm,{...fields,configuration:{settings:null,agreement:null,series:null}}))
  expect(html).toContain('own_invoice')
  expect(renderToStaticMarkup(React.createElement(AgreementForm,{...fields,privateCustomer:true,configuration:{settings:null,agreement:null,series:null}}))).not.toContain('own_invoice')
  expect(html).toContain('revoked')
  expect(html).not.toContain('value="accepted"')
  expect(renderToStaticMarkup(React.createElement(ResponseForm,{...fields,documentId:'id'}))).toContain('objected')
  expect(renderToStaticMarkup(React.createElement(IssueForm,{...fields,statementId:'id',electronic:false}))).not.toContain('value="electronic"')
})

it('behåller tidigare avtal till en rättelse men låter bolaget ange nya villkor separat', async () => {
  const {default: Section} = await import('@/components/admin/customers/SelfBillingSection')
  io.rpc.mockResolvedValueOnce({data:{statements:[{...scope,id:'s',periodMonth:'2026-01',totalOre:'10',invoiceable:true,holds:[]}],documents:[],responses:[]}})
    .mockResolvedValueOnce({data:{settings:{id:'new'},agreement:{settingsId:'old',choice:'accepted',electronicConsent:true}}})
  const html = renderToStaticMarkup(await Section({...scope,canWrite:true}))
  expect(html).toContain('value="electronic"')
  expect(html).toContain('tidigare version')
})

it('visar inget påstått kundval när avtal saknas', async () => {
  const {default: Section} = await import('@/components/admin/customers/SelfBillingSection')
  io.rpc.mockResolvedValueOnce({data:{statements:[],documents:[],responses:[]}})
    .mockResolvedValueOnce({data:{settings:null,agreement:null}})
  expect(renderToStaticMarkup(await Section({...scope,canWrite:true}))).not.toContain('Kunden fakturerar själv')
})

it.each(['own_invoice','revoked'])('visar bara rättelse för den redan fakturerade perioden efter %s',async choice=>{
  const {default: Section} = await import('@/components/admin/customers/SelfBillingSection')
  const s={...scope,id:'s',periodMonth:'2026-01',totalOre:'10',invoiceable:true,holds:[]}
  io.rpc.mockResolvedValueOnce({data:{statements:[{...s,correctionOf:'K12'},{...s,id:'fresh'}],documents:[],responses:[]}})
    .mockResolvedValueOnce({data:{settings:null,agreement:{choice}}})
  const html=renderToStaticMarkup(await Section({...scope,canWrite:true}))
  expect(html).toContain('Rätta K12')
  expect(html).toContain('name="correction_reason"')
  expect(html).not.toContain('value="fresh"')
  expect(html).not.toContain('value="electronic"')
})

it('kräver ett skäl och binder rättelsen till inloggad handläggare, kund och bolag',async()=>{
  const f=form({statement_id:'s',medium:'paper',manual_correction:'yes',correction_reason:' ',actorUserId:'wrong'})
  io.rpc.mockResolvedValue({data:{replayed:false,documents:[{companyId:company,customerId:'customer',statementId:'s',number:'K13'}]}})
  expect((await issueSelfBillingAction(idle,f)).status).toBe('error')
  expect(io.rpc).not.toHaveBeenCalled()
  f.set('correction_reason','  Moms saknades  ')
  expect((await issueSelfBillingAction(idle,f)).status).toBe('success')
  expect(io.rpc).toHaveBeenCalledWith('ediel_correct_production_self_billing_v1',{
    p_company_id:company,p_actor_user_id:'actor',p_customer_id:'customer',p_statement_id:'s',p_electronic:false,p_reason:'Moms saknades',
  })
})
