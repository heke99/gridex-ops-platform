create role anon; create role authenticated; create role service_role;
create table ediel_messages (id uuid, company_id uuid, direction text, message_family text,
  message_code text, message_version text, status text, environment text, communication_route_id uuid,
  requires_contrl boolean, requires_aperak boolean, contrl_status text, aperak_status text,
  utilts_err_status text, ack_due_at timestamptz, ack_outcome text, message_sent_at timestamptz,
  message_received_at timestamptz, acknowledged_at timestamptz, failed_at timestamptz,
  failure_reason text, created_at timestamptz);
-- ediel_message_ack_state_v
-- ediel_overdue_message_acks_v
create table ediel_message_events(company_id uuid, event_type text, event_status text, created_at timestamptz, payload jsonb);
create table ediel_route_profiles(company_id uuid, is_enabled boolean);
create table ediel_unresolved_items(company_id uuid, status text);
create table outbound_requests(company_id uuid, channel_type text);
create table ediel_actor_settings(company_id uuid, is_active boolean);
create table ediel_message_rules(company_id uuid, is_active boolean);
create table ediel_mailboxes(company_id uuid, is_active boolean);
grant select on all tables in schema public to service_role;
insert into ediel_messages(company_id,direction,message_family,status,environment,requires_contrl,requires_aperak,
  contrl_status,aperak_status,ack_due_at,ack_outcome,message_sent_at,failure_reason,created_at) values
  ('00000000-0000-4000-8000-00000000000a','inbound','PRODAT','received','test',true,true,'pending','rejected',now()-interval '2 hours','negative',null,null,'2026-12-01Z'),
  ('00000000-0000-4000-8000-00000000000a','outbound','UTILTS','queued','production',false,false,null,null,now()-interval '1 hour',null,null,null,null),
  ('00000000-0000-4000-8000-00000000000a','outbound','CONTRL','draft','production',true,false,'pending',null,null,null,null,null,null),
  ('00000000-0000-4000-8000-00000000000a','outbound','UTILTS','failed','test',false,false,null,null,null,null,'2026-12-01Z','PreFlight STOP',null),
  ('00000000-0000-4000-8000-00000000000b','inbound','PRODAT','failed','test',true,false,'pending',null,null,null,null,null,'2026-11-30T23:59:59Z'),
  (null,'inbound','PRODAT','received','test',false,false,null,null,null,null,null,null,null);
insert into ediel_message_events values
  ('00000000-0000-4000-8000-00000000000a','failed','error','2026-12-01Z',null),
  ('00000000-0000-4000-8000-00000000000a','manual_note','warning',now(),'{"duplicateBlocked":true,"ackConflict":true}'),
  ('00000000-0000-4000-8000-00000000000a','manual_note','warning',now(),'{"duplicateBlocked":true}'),
  ('00000000-0000-4000-8000-00000000000b','failed','error',now(),null);
insert into ediel_route_profiles values ('00000000-0000-4000-8000-00000000000a',true),('00000000-0000-4000-8000-00000000000a',false),('00000000-0000-4000-8000-00000000000b',false);
insert into ediel_unresolved_items values ('00000000-0000-4000-8000-00000000000a','open'),('00000000-0000-4000-8000-00000000000b','manual_review');
insert into outbound_requests values ('00000000-0000-4000-8000-00000000000a','unresolved'),('00000000-0000-4000-8000-00000000000b','unresolved');
insert into ediel_actor_settings values ('00000000-0000-4000-8000-00000000000a',true),('00000000-0000-4000-8000-00000000000b',true);
insert into ediel_message_rules values ('00000000-0000-4000-8000-00000000000a',false),('00000000-0000-4000-8000-00000000000b',true);
insert into ediel_mailboxes values ('00000000-0000-4000-8000-00000000000a',true),('00000000-0000-4000-8000-00000000000b',true);
