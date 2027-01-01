import { randomUUID } from 'node:crypto'

type Proof = {
  company: string; customer: string; point: string; external: string; sender: string; actor: string
  start: string; end?: string
  /** planned: bolagets eget datum. confirmed: slutet är bekräftat. */
  ended?: 'planned' | 'confirmed'
  /** Anläggningens nätområde, som registret över nätområden ger till avsändaren. */
  area?: string
}

/** SQL för en leverans vars start är bekräftad av nätägaren i ett mottaget Z04. Bara påhittade uppgifter. */
export function provenGridOwner({ company, customer, point, external, sender, actor, start, end, ended, area }: Proof): string {
  const message = randomUUID(), period = randomUUID()
  const raw = ["UNA:+.? '", `UNB+UNOC:3+${sender}:ZZ+40000:ZZ+261101:0900+P${message.slice(0, 8)}++23-DDQ-PRODAT++1++1'`, "UNH+1+PRODAT:D:97A:UN:E2SE6A'",
    `BGM+Z04+P${message.slice(0, 8)}+9+AB'`, `NAD+FR+${sender}:160:SVK+++++++SE'`, "NAD+DO+40000:160:SVK+++++++SE'",
    `LIN+1++${external}:::9'`, "UNT+6+1'", `UNZ+1+P${message.slice(0, 8)}'`].join('')
  return `set session_replication_role=replica;
    insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,sender_ediel_id)
      values ('${message}','${company}','test','inbound','edifact','PRODAT','Z04','validated',$raw$${raw}$raw$,'${sender}');
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,status,source_message_id,end_date,actual_end_date,metadata)
      values ('${period}','${company}','${customer}','${point}','${start}','active','${message}',${end ? `'${end}'` : 'null'},${ended === 'confirmed' ? `'${end}'` : 'null'},
        '${ended === 'planned' ? '{"planned_end_source":"customer_lifecycle_close","planned_end_reason":"supply_end"}' : '{}'}');
    insert into gridex_received_sources.supply_source_transitions(source_message_id,company_id,payload_hash,source_code,source_objects,previous_states,resulting_states,qualified_switch_ids,actor_user_id)
      select id,company_id,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),'Z04','[]','[]',jsonb_build_array(jsonb_build_object('id','${period}')),'{}','${actor}' from ediel_messages where id='${message}';
    ${area ? `with owner as (insert into platform_grid_owners(id,name,ediel_id) values (gen_random_uuid(),'Påhittat nät ${area}','${sender}') returning id)
      insert into platform_grid_areas(grid_area_code,grid_owner_id,is_active) select '${area}',id,true from owner;
      update metering_points set grid_area_code='${area}' where id='${point}';` : ''}
    set session_replication_role=origin`
}
