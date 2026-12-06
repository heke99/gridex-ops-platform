import {appendFileSync} from 'node:fs'
import {buildAperakDraft,buildUtiltsErrDraft} from '@/lib/ediel/ack'
import {buildUtiltsOutboundDraft} from '@/lib/ediel/utilts'
import {utiltsErrGatewayFixture} from '@/__tests__/helpers/utiltsErrGatewayFixture'
import {edielDraftWire} from '@/__tests__/helpers/edielDraftWire'
const OUT='<JMF>/F/probe/out2.txt'
const w=(n:string,v:unknown)=>appendFileSync(OUT,n+' => '+(typeof v==='string'?v:JSON.stringify(v))+'\n')
it('probe2',async()=>{
 const source=utiltsErrGatewayFixture({company:'00000000-0000-4000-8000-000000000001',transactions:[{reference:'ORIG1',outcome:'guide_rejected'}]})
 w('SOURCE',source.raw_payload)
 try{w('ERR E10',edielDraftWire(buildUtiltsErrDraft({sourceMessage:source,messageText:'E10',relatedTransactionReference:'ORIG1'})))}catch(e:any){w('ERR E10 THROW',e.message)}
 try{w('ERR E87+E50',edielDraftWire(buildUtiltsErrDraft({sourceMessage:source,messageText:'E87|E50',relatedTransactionReference:'ORIG1'})))}catch(e:any){w('ERR2 THROW',e.message)}
 try{w('APERAK neg',edielDraftWire(buildAperakDraft({sourceMessage:source,outcome:'negative',applicationErrors:[{ercCode:'41',fieldCode:'512',text:'MANDATORY FIELD MISSING',referenceNumber:'ORIG1'}],relatedTransactionReference:'ORIG1'})))}catch(e:any){w('APERAK neg THROW',e.message)}
 try{w('APERAK pos',edielDraftWire(buildAperakDraft({sourceMessage:source,outcome:'positive',relatedTransactionReference:'ORIG1'})))}catch(e:any){w('APERAK pos THROW',e.message)}
 try{w('APERAK head',edielDraftWire(buildAperakDraft({sourceMessage:source,outcome:'negative',utiltsHeaderRejected:true,applicationErrors:[{ercCode:'41',fieldCode:'313',text:'MANDATORY FIELD MISSING'}]})))}catch(e:any){w('APERAK head THROW',e.message)}
 for(const [req,ref] of [['E66','23-DDQ-E66-T'],['S02','23-DDQ-S02-S'],['E66','23-DGI-E66-S']] as const){
  try{const d=await buildUtiltsOutboundDraft({code:'E73',senderEdielId:'21660',receiverEdielId:'91100',applicationReference:ref,environment:'test',externalReference:'E73DOC0001',transactionReference:'E73TX0001',
   payload:{legalSenderEdielId:'21660',legalReceiverEdielId:'91100',meterPointId:'735999260731000007',gridAreaId:'TES',periodStart:'2026-10-01T00:00:00+01:00',periodEnd:'2026-11-01T00:00:00+01:00',requestedMessageCode:req}} as any)
   w('E73 '+req+' '+ref,edielDraftWire(d as any))}catch(e:any){w('E73 THROW '+req,e.message)}
 }
})
