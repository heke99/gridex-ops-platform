import type {SupabaseClient} from '@supabase/supabase-js'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {assessPriorPermissionFlow,priorPermissionWire,priorPermissionScope,type PriorScopeRecords,type PriorScopeRow} from './prodatPriorPermissionFlow'
import {matPriorPermissionFlow,priorPermissionRegelBedomningFor} from './priorPermissionRegelMatning'
import {recordEdielRuleLogMeasurements,type EdielRuleLogWriter} from '@/lib/ediel/measurement/loggMatning'

const PAGE=50,MAX_PAGES=4
const columns='id,company_id,environment,direction,message_family,message_code,status,application_reference,sender_ediel_id,receiver_ediel_id,raw_payload,created_at,message_sent_at,message_received_at'
/** Only scoped metadata is read until historical legal/transport provenance is
 * verified. The raw-message query uses actual indexed ownership columns. */
export async function loadPriorPermissionFlow(message:EdielMessageRow,db:SupabaseClient,writeRuleLog?:EdielRuleLogWriter){
 const wire=priorPermissionWire(message)
 if(!['Z14','Z15'].includes(wire.code))return assessPriorPermissionFlow(message,null,[])
 if(!message.company_id||!['test','production'].includes(message.environment)||!message.message_received_at||!Number.isFinite(Date.parse(message.message_received_at))||!wire.businessAt||!wire.sender||!wire.receiver||!wire.transportSender||!wire.transportReceiver||!message.created_at)return assessPriorPermissionFlow(message,null,[])
 const records:PriorScopeRecords={profiles:[],identifiers:[],roles:[],relations:[],actors:[]}
 try{
  const tables=[['profiles','tenant_ediel_profiles','id,company_id,environment,market,is_enabled,valid_from,valid_to'],['identifiers','tenant_actor_identifiers','id,company_id,environment,actor_id,identifier_type,identifier_value,valid_from,valid_to'],['roles','tenant_actor_roles','id,company_id,environment,actor_id,role_code,valid_from,valid_to'],['relations','tenant_counterparty_relations','id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,valid_to,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on,agreement_updated_at']] as const
  for(const [key,table,select] of tables){
   const {data,error}=await db.from(table).select(select).eq('company_id',message.company_id).eq('environment',message.environment).limit(101)
   if(error||!data||data.length>100)return assessPriorPermissionFlow(message,null,[])
   records[key]=data as unknown as PriorScopeRow[]
  }
  const values=[wire.transportSender,wire.transportReceiver]
  const directoryFields='id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to'
  const {data,error}=await db.from('platform_actor_identifiers').select(directoryFields)
   .eq('identifier_type','EdielId').in('identifier_value',values).limit(101)
  if(error||!data||data.length>100)return assessPriorPermissionFlow(message,null,[])
  records.actors=data as unknown as PriorScopeRow[]
  // UNB only identifies the presented ID. For a represented recipient, verify
  // uniqueness against the agent's complete directory at both event times.
  const possibleAgents=new Set(records.relations.filter(row=>row.relation_type==='ediel_transport_agent'
    &&row.is_enabled===true&&row.company_id===message.company_id&&row.environment===message.environment)
    .map(row=>row.counterparty_actor_id))
  const agents=[...new Set(records.actors.filter(row=>row.identifier_value===wire.transportReceiver)
    .map(row=>row.actor_id).filter((id):id is string=>typeof id==='string'&&!!id.trim()&&possibleAgents.has(id)))]
  if(agents.length){
   const directory=await db.from('platform_actor_identifiers').select(directoryFields)
    .eq('identifier_type','EdielId').in('actor_id',agents).limit(101)
   if(directory.error||!directory.data||directory.data.length>100)return assessPriorPermissionFlow(message,null,[])
   // Replace overlapping rows. A removed registration must not survive the second read.
   records.actors=[...records.actors.filter(row=>!agents.includes(String(row.actor_id))),...directory.data]
  }
 }catch{return assessPriorPermissionFlow(message,null,[])}
 if(!priorPermissionScope(message,wire,records,message.message_received_at))return assessPriorPermissionFlow(message,records,[])
 const candidates:EdielMessageRow[]=[]
 const codes=wire.code==='Z14'?['Z13']:Array.from(new Set(wire.objects.map(o=>o.mode==='Z24'?'Z15':'Z18')))
 try{
  for(const code of codes){
   const same=code==='Z15'
   for(let page=0;page<MAX_PAGES;page++){
    const {data,error}=await db.from('ediel_messages').select(columns)
     .eq('company_id',message.company_id).eq('environment',message.environment)
     .eq('direction',same?'inbound':'outbound').eq('message_family','PRODAT').in('message_code',[code])
     .eq('application_reference','23-DGI-PRODAT')
     .eq('sender_ediel_id',same?wire.transportSender:wire.transportReceiver)
     .eq('receiver_ediel_id',same?wire.transportReceiver:wire.transportSender)
     .not('status','in','(cancelled,failed)').lte('created_at',message.created_at)
     .order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*PAGE,(page+1)*PAGE-1)
    if(error||!data)return assessPriorPermissionFlow(message,records,[],'history_unavailable')
    candidates.push(...data as unknown as EdielMessageRow[])
    if(data.length<PAGE)break
    if(page===MAX_PAGES-1)return assessPriorPermissionFlow(message,records,[],'search_incomplete')
   }
  }
 }catch{return assessPriorPermissionFlow(message,records,[],'history_unavailable')}
 // V2-KORRELATION, G2-D-Z15C-693: utfallen mäts i läget logg mot de korrelerade originalen.
 const context=matPriorPermissionFlow(assessPriorPermissionFlow(message,records,candidates),candidates,message.message_received_at)
 // Utfallen sparas per bolag (ediel_rule_log_measurements), godkända och underkända.
 // Sparandet kastar aldrig och ändrar varken kontexten, kvittensen eller affärseffekten.
 const bedomning=priorPermissionRegelBedomningFor(context)
 if(bedomning)await recordEdielRuleLogMeasurements({message,bedomda:bedomning.bedomda,underkanda:bedomning.underkanda,measuredAt:message.message_received_at},writeRuleLog)
 return context
}
