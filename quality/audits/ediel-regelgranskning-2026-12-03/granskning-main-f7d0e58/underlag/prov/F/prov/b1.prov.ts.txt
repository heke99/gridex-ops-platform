// Egna prov (GR2 område F): Gridex byggare för E73, UTILTS-ERR och UTILTS-APERAK.
import {appendFileSync,writeFileSync} from 'node:fs'
import {buildAperakDraft,buildUtiltsErrDraft} from '@/lib/ediel/ack'
import {buildUtiltsOutboundDraft} from '@/lib/ediel/utilts'
import {utiltsErrGatewayFixture} from '@/__tests__/helpers/utiltsErrGatewayFixture'
import {edielDraftWire} from '@/__tests__/helpers/edielDraftWire'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
const OUT='granskning2/F/prov/out_b1.txt'
const w=(n:string,v:unknown)=>appendFileSync(OUT,n+' => '+(typeof v==='string'?v:JSON.stringify(v))+'\n')
it('b1',async()=>{
 writeFileSync(OUT,'')
 const source=utiltsErrGatewayFixture({company:'00000000-0000-4000-8000-000000000001',transactions:[{reference:'ORIG1',outcome:'guide_rejected'}]})
 for(const t of ['E10','E50|E87','E87|E50','E51|E10','E87','E73|E98']){
  try{w('ERR '+t,edielDraftWire(buildUtiltsErrDraft({sourceMessage:source,messageText:t,relatedTransactionReference:'ORIG1'})))}catch(e:any){w('ERR '+t+' THROW',e.message)}
 }
 // ERR utan relatedTransactionReference på källa med en transaktion
 try{w('ERR utan ref',edielDraftWire(buildUtiltsErrDraft({sourceMessage:source,messageText:'E10'})))}catch(e:any){w('ERR utan ref THROW',e.message)}
 // APERAK negativ med två fel för olika transaktioner i ett dokument
 try{w('APERAK neg 2 tx',edielDraftWire(buildAperakDraft({sourceMessage:source,outcome:'negative',applicationErrors:[{ercCode:'41',fieldCode:'512',text:'MANDATORY FIELD MISSING',referenceNumber:'ORIG1'},{ercCode:'42',fieldCode:'508',text:'INCORRECT DATA 60',referenceNumber:'ORIG1'}],relatedTransactionReference:'ORIG1'})))}catch(e:any){w('APERAK neg THROW',e.message)}
 const s02={...source,message_code:'S02',application_reference:'23-DDQ-S02-S',raw_payload:source.raw_payload!.replace('BGM+E66::260','BGM+S02:SVK:260').replace(/23-DDQ-E66-T/g,'23-DDQ-S02-S')}
 try{w('APERAK pos på S02 (DOC)',edielDraftWire(buildAperakDraft({sourceMessage:s02 as any,outcome:'positive',relatedTransactionReference:'ORIG1'})))}catch(e:any){w('APERAK S02 THROW',e.message)}
 const base={senderEdielId:'21660',receiverEdielId:'91100',environment:'test',externalReference:'E73DOC0001',transactionReference:'E73TX0001'}
 const cases:[string,string,Record<string,unknown>][]=[
  ['E73 E66 DDQ-T','23-DDQ-E66-T',{requestedMessageCode:'E66',gridAreaId:'TES'}],
  ['E73 E66 DGI-T','23-DGI-E66-T',{requestedMessageCode:'E66',gridAreaId:'TES'}],
  ['E73 S02','23-DDQ-S02-S',{requestedMessageCode:'S02',gridAreaId:'TES'}],
  ['E73 nätområde = Ediel-id','23-DDQ-E66-T',{requestedMessageCode:'E66',gridAreaId:'91100'}],
  ['E73 utan nätområde','23-DDQ-E66-T',{requestedMessageCode:'E66'}],
  ['E73 E66 med -S fel för kvart','23-DDQ-E66-S',{requestedMessageCode:'E66',gridAreaId:'TES'}],
 ]
 for(const [n,ref,extra] of cases){
  try{const d=await buildUtiltsOutboundDraft({...base,code:'E73',applicationReference:ref,
   payload:{legalSenderEdielId:'21660',legalReceiverEdielId:'91100',meterPointId:'735999260731000007',periodStart:'2026-10-01T00:00:00+01:00',periodEnd:'2026-11-01T00:00:00+01:00',...extra}} as any)
   w(n,edielDraftWire(d as any))}catch(e:any){w(n+' THROW',e.message)}
 }
 const e=energyHandoffMessage('2026-10-05')
 try{w('APERAK pos E66',edielDraftWire(buildAperakDraft({sourceMessage:{...e,id:'00000000-0000-4000-8000-000000000009',company_id:'00000000-0000-4000-8000-000000000001'} as any,outcome:'positive',relatedTransactionReference:'GRIDEX2607E66001'})))}catch(x:any){w('APERAK pos E66 THROW',x.message)}
})
