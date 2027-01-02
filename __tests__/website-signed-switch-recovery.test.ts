import { beforeEach, expect, it, vi } from 'vitest'
import { dispatchInitialWebsiteApplicationEmails } from '@/lib/website/customerApplicationCommunication'

const io = vi.hoisted(()=>({wake:vi.fn(), mail:vi.fn(), pdf:vi.fn(), generated:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/customer-operations/signedSwitchDispatch',()=>({dispatchSignedSwitch:io.wake}))
vi.mock('@/lib/ediel/retention/customerRecordClasses',()=>({requireContractRecordsAvailable:async()=>undefined}))
vi.mock('@/lib/email/emailEvents',()=>({triggerEmailEvent:io.mail}))
vi.mock('@/lib/customer-contracts/documents',()=>({downloadAndVerifyCustomerContractDocument:io.pdf}))
vi.mock('@/lib/customer-contracts/agreementPdf',()=>({buildAgreementPdfAttachment:io.generated}))
vi.mock('@/lib/customer-contracts/frozenPriceDisplay',()=>({frozenPriceSummary:()=>'',frozenPriceLines:()=>[]}))
vi.mock('@/lib/supabase/service',()=>({
  supabaseService:{from:(table:string)=>{
    const rows:Record<string,object>={
      companies:{name:'Testbolaget'},company_email_settings:{},tenant_legal_profiles:{},
      customer_contracts:{document_sha256:'a'.repeat(64),contract_price_snapshot_id:'snapshot'},
      customer_contract_documents:{mime_type:'application/pdf'},
      contract_price_snapshots:{snapshot_json:{},snapshot_hash:'b'.repeat(64),price_components_snapshot:[],base_price_components_snapshot:[]},
    }
    if(!Object.hasOwn(rows,table))throw Error('unexpected table '+table)
    const result=async()=>({data:rows[table],error:null})
    const q={eq:()=>q,select:()=>q,not:()=>q,maybeSingle:result,single:result}
    return q
  }},
}))
type Input=Parameters<typeof dispatchInitialWebsiteApplicationEmails>[0]
const receipt={company_id:'company',customer_id:'customer',contract_id:'contract',application_id:'application'}
function change(signature:Record<string,unknown>={}): Input {
  return {
    companyId:'company',applicationId:'application',customer:{id:'customer'},rawCustomer:{email:'demo@example.invalid'},
    customerNumber:'123',externalCustomerId:'ext',offerReference:'offer',publicOffer:{id:'offer'},
    contract:{id:'contract',status:'signed',signed_at:'2026-12-29T12:00:00Z',contract_number:'TEST',
      signature_snapshot:{schema:'gridex_website_contract_signature_v2',...receipt,...signature}},
    legalVersions:[{id:'terms',title:'Villkor',version:'1'}],legalAcceptanceIds:{terms:'accepted'},
  } as unknown as Input
}
beforeEach(()=>{
  vi.clearAllMocks()
  io.mail.mockResolvedValue([{ok:true,log:{status:'queued'}}])
  io.generated.mockReturnValue({content:'generated'})
  io.pdf.mockResolvedValue(Buffer.from('%PDF-1.7'))
})
it('en återstart för ett avtal som signerats via länk överlåter båda lagliga utskick till länken',async()=>{
  const result=await dispatchInitialWebsiteApplicationEmails(change({schema:'gridex_online_contract_signature_v2',signature_request_id:'request'}))
  expect(result.events).toEqual(['contract.application_received'])
  expect(io.wake).not.toHaveBeenCalled()
  expect(io.generated).not.toHaveBeenCalled()
  expect(io.mail).toHaveBeenCalledTimes(1)
})
it('startar bara samma jobb efter verifierad PDF och bevarar ett id per utskick vid omförsök',async()=>{
  io.wake.mockRejectedValueOnce(Error('retry'))
  const send=()=>dispatchInitialWebsiteApplicationEmails(change())
  const {events}=await send()
  expect(events).toEqual(['contract.application_received','contract.confirmation_sent','contract.cooling_off_sent'])
  await send()
  expect(io.wake.mock.calls).toEqual([[receipt],[receipt]])
  expect(io.pdf.mock.invocationCallOrder[0]).toBeLessThan(io.wake.mock.invocationCallOrder[0])
  expect(io.wake.mock.invocationCallOrder[0]).toBeLessThan(io.mail.mock.invocationCallOrder[0])
  const keys=events.map(event=>'website_application:application:'+event)
  expect(io.mail.mock.calls.map(([input])=>input.idempotencyKey)).toEqual([...keys,...keys])
})
it('väcker inget jobb vid fel PDF eller ofullständig acceptans',async()=>{
  io.pdf.mockRejectedValueOnce(Error('pdf'))
  await expect(dispatchInitialWebsiteApplicationEmails(change())).rejects.toThrow('pdf')
  expect(io.mail).not.toHaveBeenCalled()
  expect((await dispatchInitialWebsiteApplicationEmails({...change(),legalAcceptanceIds:{}})).events).toEqual(['contract.application_received'])
  expect(io.wake).not.toHaveBeenCalled()
})
it.each(Object.keys(receipt))('stoppar fel %s före leverans och återstart',async key=>{
  await expect(dispatchInitialWebsiteApplicationEmails(change({[key]:'other'}))).rejects.toThrow('signed_contract_website_binding_changed')
  expect(io.wake).not.toHaveBeenCalled()
  expect(io.mail).not.toHaveBeenCalled()
})

it.each(['customer_id','company_id','contract_id','signature_request_id'])('ingen webbåterstart för en överlappande länk med fel %s',async key=>{
  const input=change({schema:'gridex_online_contract_signature_v2',signature_request_id:'request',[key]:null})
  await expect(dispatchInitialWebsiteApplicationEmails(input)).rejects.toThrow('signed_contract_website_binding_changed')
  expect(io.wake).not.toHaveBeenCalled()
  expect(io.mail).not.toHaveBeenCalled()
})
it('webbavtalets PDF visar mätmetoden bara när kunden har godkänt den, aldrig ur priset',async()=>{
  await dispatchInitialWebsiteApplicationEmails(change({requested_metering_method:'Z04'}))
  expect(io.generated.mock.calls[0][0]).toMatchObject({meteringMethod:'Kvartsmätning'})
  const unanswered=change()
  Object.assign(unanswered.publicOffer!,{contract_type:'variable_quarterly',pricing_snapshot:{interval_resolution:'quarter_hour'}})
  await dispatchInitialWebsiteApplicationEmails(unanswered)
  expect(io.generated.mock.calls[1][0]).toMatchObject({meteringMethod:null})
})
