// Syntetiskt Z14-underlag för BI-test i PGlite. Kör i en transaktion med
// session_replication_role=replica och UTC för samma tidsformat som källkontrollen.
import type { PGlite } from '@electric-sql/pglite'

type Tenant = {siteMessage?:string,company:string,customer:string,permission:string,msg:string,actor:string,recipient:string}
const network='54321', point='LOCAL-55'
const first = '2027-01-01T00:00:00+01:00'
const last = '2027-02-01T00:00:00+01:00'

export async function approve(t: Tenant, db: PGlite, facility = point, agency = '89', receiver = t.recipient, sender = network, mode = 'S17', endedAt: string | null = null) {
  const raw = ["UNH+1+PRODAT:D:97A:UN:E2SE6A","BGM+Z14+BI+9",`NAD+FR+${sender}:160:SVK`,`NAD+DO+${receiver}:160:SVK`,
    `LIN+1++${facility}:::${agency}`,"RFF+LI:case","RFF+Z05:TES","RFF+Z09:granted","NAD+UD+SYNTH:SE1:260",
    "CCI++Z13",`CAV+${mode}`,"CCI++Z23","CAV+A74","DTM+90:202701010000:203","DTM+91:202702010000:203",
    "CCI++Z14","CAV+::::8716867000030","UNT+18+1",""].join("'")
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,message_received_at)
    values ($1,$2,'test','inbound','PRODAT','Z14','received',$3,'2026-12-29')`,[t.msg,t.company,raw])
  await db.query(`insert into public.metering_permissions(id,company_id,customer_id,status,grid_owner_ediel_id,
    source_z14_message_id,inbound_z14_message_id,market_state_version,rff_li_reference)
    values ($1,$2,$3,'partially_approved',$4,$5,$5,1,'case')`,[t.permission,t.company,t.customer,network,t.msg])
  await db.query(`insert into public.metering_permission_sites(company_id,customer_id,metering_permission_id,
      facility_id,grid_area_code,status,start_date,end_date,start_at,end_at,metadata,permission_end_at)
    values ($1,$2,$3,$4,'TES','approved','2027-01-01','2027-02-01',$5,$6,$7,$8)`,
    [t.company,t.customer,t.permission,facility,first,last,JSON.stringify({source:'inbound_prodat_z14',
      edielMessageId:t.siteMessage ?? t.msg,permissionId:'granted',mode,product:'8716867000030'}),endedAt])
  const facts = JSON.stringify({syntaxDecision:'accepted',functionalDecision:'accepted',applicationDecision:'accepted'})
  await db.query(`insert into gridex_received_sources.validation_assessments(
      source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash)
    values ($1,$2,'test',encode(sha256(convert_to($3,'UTF8')),'hex'),$4,encode(sha256(convert_to($4,'UTF8')),'hex'))`,
    [t.msg,t.company,raw,facts])
  await snapshot(t,db)
}

async function snapshot(t: Tenant, db: PGlite) {
  await db.query(`insert into gridex_received_sources.permission_transitions(source_message_id,company_id,permission_id,
      payload_hash,previous_state,previous_sites,resulting_state,resulting_sites,actor_user_id,qualified_expected_message_code)
    select m.id,p.company_id,p.id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),'{}','[]',
      to_jsonb(p),jsonb_build_array(to_jsonb(s)),$2,'Z14'
    from public.metering_permissions p join public.metering_permission_sites s on s.metering_permission_id=p.id
      join public.ediel_messages m on m.id=p.inbound_z14_message_id where p.id=$1`,[t.permission,t.actor])
}
