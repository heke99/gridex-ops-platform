begin read only;set local statement_timeout='8s';
with c as materialized (select id from public.companies where production_ediel_id='21660' and is_active),
p as materialized (select p.* from public.ediel_route_profiles p join c on c.id=p.company_id where p.environment='production' and p.message_family='EDIEL_ACK'),
t as materialized (select rt.* from c cross join lateral gridex_ediel_technical_ack.reply_route_targets_v1(c.id) rt where (select count(*) from c)=1)
select clock_timestamp() at time zone 'Europe/Stockholm' as checked_at,(select count(*) from c) companies, (select count(*) from p) as ack_profiles, (select count(*) from t) as targets, (select count(*) from t where state='open') as opened,
(select count(*) from t where reply_family='UTILTS') as utility_targets,
(select count(*) from p where metadata->>'replyFamily'='UTILTS') as utility_profiles,
(select count(*) from c join public.tenant_bilateral_agreements a on a.company_id=c.id where lower(btrim(capability_code))='utilts_e73') as bilateral_entries,
(select jsonb_object_agg(f,gridex_ediel_technical_ack.reply_sender_v1(c.id,f)->>'problem') from c cross join unnest(array['PRODAT','UTILTS']) as f where (select count(*) from c)=1) as sender_problems,
(select jsonb_object_agg(proname,encode(sha256(convert_to(prosrc,'utf8')),'hex')) from pg_proc where pronamespace='gridex_ediel_technical_ack'::regnamespace and proname in ('reply_sender_v1','reply_route_targets_v1','reply_route_current_v1')) as hashes;rollback;
