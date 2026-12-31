import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer';
import type {EdielMessageRow} from '@/lib/ediel/types';
import type {SupplyAnswer} from '@/lib/ediel/lastResort/supplyReception';
import {tenantSelect} from '@/lib/supabase/tenantQuery';

/** The APERAK that actually exists for the source. It counts as answered when it is
 * sent or in a status that the outbox sends by itself, 'prepared' included. An uncertain
 * delivery may already have arrived. 'rejected' is a complete negative answer. */
export async function readSupplyAnswer(companyId:string,messageId:string):Promise<SupplyAnswer|'rejected'>{
  // The stored rows themselves: the source may have failed before it got the
  // confirmed rule basis that the ordinary status read requires.
  const stored=await tenantSelect(companyId,'ediel_messages','id,ack_outcome,raw_payload')
    .eq('related_message_id',messageId).eq('direction','outbound').eq('message_family','APERAK');
  if(stored.error)throw stored.error;
  const answers=(stored.data??[]) as unknown as Pick<EdielMessageRow,'id'|'ack_outcome'|'raw_payload'>[];
  if(!answers.length)return 'missing';
  const accepts=(answer:{raw_payload:string|null})=>{const {segments,una}=tokenizeEdifact(answer.raw_payload??'');
    return segments.some(token=>token.tag==='ERC'&&segmentComposite(token,1,una)[0]==='100')};
  if(!answers.some(accepts))return 'rejected';
  const {data,error}=await tenantSelect(companyId,'ediel_outbox','ediel_message_id,status').in('ediel_message_id',answers.map(answer=>answer.id));
  if(error)throw error;
  const outbox=(data??[]) as unknown as {ediel_message_id:string;status:string}[];
  if(outbox.some(row=>row.status==='delivery_uncertain'))return 'uncertain';
  const underway=new Set(outbox.filter(row=>['prepared','queued','sending','sent'].includes(row.status)).map(row=>row.ediel_message_id));
  if(answers.some(answer=>!underway.has(answer.id)))return 'unsent';
  return answers.every(answer=>answer.ack_outcome==='positive')?'positive':'partial';
}
