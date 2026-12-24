// Syntetiska produktionsavtal för prov av utkast som reserveras, annulleras och görs om. Reservation, bindning och
// annullering är databasens egna. Källans behörighetsprövning är ersatt men tar samma lås som den riktiga.
export type SqlRunner = { query: (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>; exec: (sql: string) => Promise<unknown> }
export const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
/** Ett bolag per nummer. start gäller från sommartid i bolag 1 och vintertid i bolag 2. */
export const scope = (n: number) => ({ company: id(n), customer: id(10 + n), site: id(20 + n), point: id(30 + n), contract: id(40 + n), actor: id(50 + n),
  start: id(60 + n), end: id(70 + n), later: id(80 + n), wirePoint: `73599910000000000${n}` })
export type Scope = ReturnType<typeof scope>
export type Kind = 'start' | 'end' | 'later'
const boundary = (n: number, kind: Kind) => (n === 1 ? { start: '2027-06-30T23:00:00Z', end: '2027-09-30T23:00:00Z', later: '2027-10-31T23:00:00Z' }
  : { start: '2027-01-31T23:00:00Z', end: '2027-02-28T23:00:00Z', later: '2027-03-31T23:00:00Z' })[kind]
/** Datumet på tråden är svensk normaltid hela året. */
const wireTime = (at: string) => new Date(Date.parse(at) + 3_600_000).toISOString().replace(/[-:T]/g, '').slice(0, 12)
export const wire = (n: number, kind: Kind) => `UNB+UNOC:3+11111:ZZ+22222:ZZ+260930:1200+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E5SE2A'BGM+Z09+DOC+9'DTM+137:202609301300:203'`
  + `NAD+FR+11111:160:SVK'NAD+DO+22222:160:SVK'LIN+1++${scope(n).wirePoint}:::9'CCI++Z13'CAV+Z70'RFF+LI:LI'RFF+Z05:TES'DTM+${kind === 'end' ? '93' : '92'}:${wireTime(boundary(n, kind))}:203'UNT+12+1'UNZ+1+I'`

export async function prepareProductionDrafts(db: SqlRunner) {
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
    create or replace function gridex_received_sources.production_contract_source_for_execution_v1(p_company_id uuid,p_event_id uuid,p_actor_user_id uuid,p_permission text)
    returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
    declare e gridex_received_sources.production_contract_events%rowtype;s public.metering_points%rowtype;begin
     perform gridex_contract_source_intake.lock_target_contract_v1(p_company_id,'production_contract_event',p_event_id);
     perform m.id from gridex_received_sources.production_contract_events x join gridex_received_sources.production_contract_origins o on o.event_id=x.start_event_id
      join public.ediel_messages m on m.id=o.message_id where x.id=p_event_id and x.company_id=p_company_id for share of m;
     select * into e from gridex_received_sources.production_contract_events where id=p_event_id and company_id=p_company_id for update;
     if e.id is null then return '{"status":"held","missing":["authentic_production_contract_event_required"]}';end if;
     select * into s from public.metering_points where id=e.metering_point_id and company_id=e.company_id for share;
     return jsonb_build_object('status','authorized','companyId',e.company_id,'environment',e.environment,'eventId',e.id,'eventKind',e.event_kind,'sourceDigest',e.source_sha256,
      'sourceVersion',e.source_version,'sourceReference',e.source_reference,'legalActorId',e.legal_actor_id,'legalSenderId',e.legal_sender_id,'legalReceiverId',e.legal_receiver_id,
      'contractId',e.contract_id,'customerId',e.customer_id,'siteId',s.site_id,'meteringPointId',e.metering_point_id,'pointId',e.point_id,'identityAgency',e.identity_agency,
      'gridArea',e.grid_area_code,'contractReference',e.contract_reference,'contractRevision',e.contract_revision,'boundaryAt',e.boundary_at,'brpEdielId','12345');end$$;
    alter table public.ediel_messages enable always trigger bind_production_contract_origin;`)
  for (const n of [1, 2]) {
    const s = scope(n)
    const event = (kind: Kind) => `('${s[kind]}','${s.company}','production','${s.contract}','${s.customer}','${s.point}','${id(901)}','${id(902)}','1','${'a'.repeat(64)}','11111','22222','${s.wirePoint}','9','TES',
      '${kind === 'end' ? 'ceased' : 'signed'}','${boundary(n, kind)}',${kind === 'end' ? `'${s.start}'` : 'null'},'ref','1','${'a'.repeat(64)}','ref-${kind}','${'a'.repeat(64)}','1','${s.actor}',now())`
    await db.exec(`set session_replication_role=replica;
      insert into public.companies(id,name,status) values('${s.company}','Bolag ${n}','active') on conflict do nothing;
      insert into public.customer_sites(id,company_id,customer_id) values('${s.site}','${s.company}','${s.customer}');
      insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,contract_name) values('${s.contract}','${s.company}','${s.customer}','${s.point}','Syntetiskt');
      insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,measurement_type,product_direction,ediel_metering_point_id)
        values('${s.point}','${s.company}','${s.customer}','${s.site}','${s.wirePoint}','production','production','${s.wirePoint}');
      insert into gridex_received_sources.production_contract_events values ${(['start', 'end', 'later'] as const).map(event).join(',')};
      set session_replication_role=origin;`)
  }
}

/** Samma steg som utkastet tar: avsikt, begäran, reservation och meddelande. */
export async function draft(db: SqlRunner, n: number, kind: Kind, ids: { intent: string; request: string; message: string }) {
  const s = scope(n)
  await db.exec(`set session_replication_role=replica;
    insert into public.ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,
      message_reference,customer_id,metering_point_id,operation_id,idempotency_key,validation_status)
      values('${ids.intent}','${s.company}','production','PRODAT','Z09','customer_masterdata','11111','22222','23-DDQ-PRODAT','I','1','${s.customer}','${s.wirePoint}','${s[kind]}','production-contract:${s[kind]}','validated');
    insert into public.outbound_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,source_type,source_id,operation_id,payload)
      values('${ids.request}','${s.company}','${s.customer}','${s.site}','${s.point}','customer_masterdata','manual','${ids.intent}','${s[kind]}','{"environment":"production"}');
    set session_replication_role=origin;`)
  const reserved = await reserve(db, n, kind, ids)
  if (reserved.status === 'reserved') await insertMessage(db, n, kind, ids)
  return reserved
}
export async function reserve(db: SqlRunner, n: number, kind: Kind, ids: { intent: string; request: string }) {
  const s = scope(n)
  return (await db.query('select public.ediel_reserve_production_contract_origin_v1($1,$2,$3,$4,$5) r', [s.company, s[kind], s.actor, ids.intent, ids.request])).rows[0].r as
    { status: string; messageId?: string | null; missing?: string[] }
}
export async function insertMessage(db: SqlRunner, n: number, kind: Kind, ids: { intent: string; request: string; message: string }) {
  const s = scope(n)
  await db.exec('set session_replication_role=replica')
  try {
    await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,intent_id,outbound_request_id,source_operation_id,customer_id,site_id,
        metering_point_id,raw_payload,immutable_rendered_at,immutable_payload_hash,rule_profile_version_id,rule_pack_checksum,canonical_rule_pack_id,communication_route_id,route_profile_id,application_reference)
      values($1,$2,'production','outbound','edifact','PRODAT','Z09','draft',$3,$4,$5::uuid::text,$6,$7,$8,$9::text,now(),encode(sha256(convert_to($9::text,'UTF8')),'hex'),
        gen_random_uuid(),repeat('a',64),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'23-DDQ-PRODAT')`,
    [ids.message, s.company, ids.intent, ids.request, s[kind], s.customer, s.site, s.point, wire(n, kind)])
  } finally { await db.exec('set session_replication_role=origin') }
}
