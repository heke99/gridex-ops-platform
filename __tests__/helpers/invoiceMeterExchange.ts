// r4456: 15.4, NY.54
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { gridex, NETWORK, id } from './supplyReceptionStack'
import { structuralOwnerSource } from './structuralOwnerFixtures'
import { OWNER } from './sourceOwnerFixtures'

export async function exchangeMeter(db: PGlite, account: { c: { id: string; actor: string; ediel: string; brp: string }; point: string }) {
  const { c, point } = account
  const body = structuralOwnerSource('Z10', 'E58', 'CHANGE').raw_payload!
    .replaceAll(OWNER.external, point).replace('202610150000', '202610310000')
    .replace('NAD+FR+12345:', 'NAD+FR+' + NETWORK + ':')
    .replace('NAD+DO+54321:', 'NAD+DO+' + c.ediel + ':')
    .replace('NAD+Z02+54321:', 'NAD+Z02+' + c.brp + ':')
    .replace('RFF+Z05:NET', 'RFF+Z05:TES')
  const reference = randomUUID().replaceAll('-', '').slice(0, 14)
  const wire = EdifactEnvelopeCodec.encode({
    sender: NETWORK, receiver: gridex.ediel, senderQualifier: '14', receiverQualifier: '14',
    applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true, environment: 'test',
    interchangeReference: reference, messages: [{
      messageReference: 'CHANGE', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: tokenizeEdifact(body).segments
        .filter(s => !['UNA', 'UNB', 'UNH', 'UNT', 'UNZ'].includes(s.tag)).map(s => s.raw),
    }],
  })
  // Same Swedish profile as the migration. Schema-only local DB has no catalogue rows.
  await db.exec(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
    select rule_pack_id,'Z10','M','inbound','meter_change','PRODAT:Z10:M:26.A:r3',
      profile || jsonb_build_object('messageCode','Z10','transactionSubtype','M','reasonForTransaction','E58',
        'businessProcess','meter_change','businessEvent','meter_change_received'),true
    from ediel_message_profiles where profile_key='PRODAT:Z04:L:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z10','M','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z10:M:26.A:r3'`)
  const mail = randomUUID(), parsed = randomUUID(), message = randomUUID(), received = new Date().toISOString()
  await db.query(`insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
    values ($1,$2,$3,'test',$4,$5,'sender@example.invalid','configured@example.invalid',$6,$6,'received','matched')`,
  [mail,c.id,id(50), mail+'@example.invalid',received,wire])
  await db.query(`insert into inbound_ediel_parse_results(id,company_id,inbound_email_message_id,message_family,message_code,interchange_reference,sender_ediel_id,receiver_ediel_id,application_reference,parse_status,raw_payload)
    values ($1,$2,$3,'PRODAT','Z10',$4,$5,$6,'23-DDQ-PRODAT','parsed',$7)`, [parsed,c.id,mail,reference,NETWORK,gridex.ediel,wire])
  await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,message_version,status,raw_payload,parsed_payload,message_received_at,application_reference,
      sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
    select $1,$2,'test','inbound','edifact','PRODAT','Z10','E2SE6A','received',$3,'{}'::jsonb,$4::timestamptz,'23-DDQ-PRODAT',$5,$6,$7,$8::uuid,$8::uuid::text,
      pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile
    from ediel_message_profiles profile join ediel_rule_packs pack on pack.id=profile.rule_pack_id where profile.profile_key='PRODAT:Z10:M:26.A:r3'`,
  [message,c.id,wire,received,NETWORK,gridex.ediel,reference,mail])
  await db.query('select ediel_record_inbound_reception_v1($1,$2,$3,$4,$5)', [c.id,message,c.actor,mail,parsed])
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: message })
  return message
}
