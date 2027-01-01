-- OPS-050 och OPS-093: varje modellkörning på ett inkommande brev får ett varaktigt kvitto.
-- Kvittot skrivs i samma transaktion som bokningen och slutresultatet. Det innehåller
-- aldrig brevtext, bara utfall och förbrukning.

create table public.manual_mail_model_runs (
  id uuid primary key,
  inbound_message_id uuid references public.manual_inbound_messages(id) on delete set null,
  company_id uuid references public.companies(id) on delete cascade,
  purpose text not null check (purpose in ('bilaga', 'tolkning')),
  model text,
  source_hash text,
  reader_version text,
  status text not null default 'startad' check (status in ('startad', 'klar', 'misslyckad', 'ej_kord')),
  reason text,
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  estimated_cost_usd numeric(14, 8) check (estimated_cost_usd >= 0),
  result_saved boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint manual_mail_model_runs_finished_check check ((status = 'startad') = (finished_at is null))
);
comment on table public.manual_mail_model_runs is
  'Ett kvitto per modellkörning. Startad utan slut betyder att svaret är okänt. Tom kostnad betyder att den inte är känd.';
insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) values
  ('manual_mail_model_runs', 'mixed', 'Kvitto per modellkörning på ett inkommande brev: utfall, förbrukning och kostnad. Bara tjänsterollen läser, och bara databasen skriver.',
   'Brevet var inte kopplat till något bolag när modellen kördes.', 'migration:20270120679951')
  on conflict (table_name) do nothing;
create index manual_mail_model_runs_message_idx on public.manual_mail_model_runs (inbound_message_id, started_at);
create index manual_mail_model_runs_company_idx on public.manual_mail_model_runs (company_id, started_at);
create index manual_mail_model_runs_open_idx on public.manual_mail_model_runs (started_at) where status = 'startad';
alter table public.manual_mail_model_runs enable row level security;
revoke all on public.manual_mail_model_runs from public, anon, authenticated, service_role;
grant select on public.manual_mail_model_runs to service_role;
create policy manual_mail_model_runs_service_read on public.manual_mail_model_runs for select to service_role using (true);

-- Ett avslutat kvitto ändras aldrig. En ny bokning får ett nytt kvitto.
create function public.gridex_write_manual_mail_model_run_v1(p_message_id uuid, p_purpose text, p_stage jsonb, p_result_saved boolean)
returns void language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
  v_id uuid; v_status text; v_company uuid; v_started timestamptz; v_input bigint; v_output bigint; v_cost numeric;
begin
  if jsonb_typeof(p_stage) is distinct from 'object' or not pg_input_is_valid(p_stage->>'attempt_id', 'uuid') then return; end if;
  v_id := (p_stage->>'attempt_id')::uuid;
  v_status := case p_stage->>'status' when 'processing' then 'startad' when 'completed' then 'klar' when 'failed' then 'misslyckad' when 'skipped' then 'ej_kord' end;
  if v_status is null then return; end if;
  if pg_input_is_valid(p_stage#>>'{context,company_id}', 'uuid') then
    select c.id into v_company from public.companies c where c.id = (p_stage#>>'{context,company_id}')::uuid;
  end if;
  v_started := case when pg_input_is_valid(p_stage->>'started_at', 'timestamptz') then (p_stage->>'started_at')::timestamptz else now() end;
  v_input := case when p_stage#>>'{usage,input_tokens}' ~ '^\d{1,15}$' then (p_stage#>>'{usage,input_tokens}')::bigint end;
  v_output := case when p_stage#>>'{usage,output_tokens}' ~ '^\d{1,15}$' then (p_stage#>>'{usage,output_tokens}')::bigint end;
  v_cost := case when jsonb_typeof(p_stage->'estimated_cost_usd') = 'number' and (p_stage->>'estimated_cost_usd')::numeric between 0 and 100000
    then (p_stage->>'estimated_cost_usd')::numeric end;
  insert into public.manual_mail_model_runs as run (id, inbound_message_id, company_id, purpose, model, source_hash, reader_version, status, reason,
      input_tokens, output_tokens, estimated_cost_usd, result_saved, started_at, finished_at)
    values (v_id, p_message_id, v_company, p_purpose, left(p_stage->>'model', 100), left(coalesce(p_stage->>'source_hash', p_stage->>'input_hash'), 64),
      left(coalesce(p_stage->>'extractor_version', p_stage->>'version'), 100), v_status, left(p_stage->>'reason', 100),
      v_input, v_output, v_cost, p_result_saved and v_status <> 'startad', v_started, case when v_status <> 'startad' then now() end)
    on conflict (id) do update set status = excluded.status, reason = excluded.reason, model = coalesce(excluded.model, run.model),
      input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, estimated_cost_usd = excluded.estimated_cost_usd,
      result_saved = excluded.result_saved, finished_at = excluded.finished_at
    where run.status = 'startad' and excluded.status <> 'startad' and run.inbound_message_id = excluded.inbound_message_id and run.purpose = excluded.purpose;
end $$;
revoke all on function public.gridex_write_manual_mail_model_run_v1(uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;

create function public.gridex_manual_mail_model_run_receipt_v1()
returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
declare v_old jsonb := case when tg_op = 'UPDATE' then old.extracted_payload end;
begin
  if new.extracted_payload->'ai_read_only' is distinct from v_old->'ai_read_only' then
    perform public.gridex_write_manual_mail_model_run_v1(new.id, 'tolkning', new.extracted_payload->'ai_read_only', true);
  end if;
  if new.extracted_payload#>'{manual_automation,documentReading}' is distinct from v_old#>'{manual_automation,documentReading}' then
    perform public.gridex_write_manual_mail_model_run_v1(new.id, 'bilaga', new.extracted_payload#>'{manual_automation,documentReading}', true);
  end if;
  return null;
end $$;
revoke all on function public.gridex_manual_mail_model_run_receipt_v1() from public, anon, authenticated, service_role;
create trigger manual_mail_model_run_receipt after insert or update of extracted_payload on public.manual_inbound_messages
  for each row execute function public.gridex_manual_mail_model_run_receipt_v1();

-- Slutregistrering under radlås. Andra uppgifter på brevet kan ändras hur ofta som helst
-- utan att resultatet går förlorat eller att något annat skrivs över.
-- Bolaget är det som gällde vid bokningen. Ett annat bolags körning ger samma svar som en okänd.
-- Svar: 'sparad', 'redan_avslutad' eller 'bara_kvitto' när brevet inte längre är samma underlag.
create function public.gridex_finish_manual_mail_model_run_v1(p_message_id uuid, p_purpose text, p_attempt_id uuid, p_result jsonb, p_company_id uuid)
returns text language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
  m public.manual_inbound_messages%rowtype; v_path text[]; v_stage jsonb; v_done jsonb; v_same boolean;
begin
  if p_purpose is null or p_purpose not in ('bilaga', 'tolkning') or p_attempt_id is null
     or jsonb_typeof(p_result) is distinct from 'object' or coalesce(p_result->>'status', '') not in ('completed', 'failed', 'skipped') then
    raise exception using errcode = '22023', message = 'manual_mail_model_run_invalid';
  end if;
  v_path := case p_purpose when 'bilaga' then array['manual_automation', 'documentReading'] else array['ai_read_only'] end;
  select * into m from public.manual_inbound_messages where id = p_message_id for update;
  if not exists (select 1 from public.manual_mail_model_runs r where r.id = p_attempt_id and r.inbound_message_id = p_message_id and r.purpose = p_purpose
      and r.company_id is not distinct from p_company_id) then
    raise exception using errcode = 'P0002', message = 'manual_mail_model_run_missing';
  end if;
  v_stage := m.extracted_payload#>v_path;
  if jsonb_typeof(v_stage) is distinct from 'object' then v_stage := '{}'::jsonb; end if;
  if v_stage->>'attempt_id' = p_attempt_id::text and v_stage->>'status' <> 'processing' then return 'redan_avslutad'; end if;
  -- Bokningens egna uppgifter gäller. Svaret kan inte byta bolag, kund eller underlag.
  v_done := v_stage || (p_result - array(select k from jsonb_object_keys(v_stage) k where k not in ('status', 'mode', 'review_required')))
    || jsonb_build_object('completed_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  v_same := v_stage->>'attempt_id' = p_attempt_id::text and v_done is not null
    and m.company_id::text is not distinct from v_stage#>>'{context,company_id}'
    and m.customer_id::text is not distinct from v_stage#>>'{context,customer_id}'
    and m.request_id::text is not distinct from v_stage#>>'{context,request_id}'
    and case when m.company_id is null then p_purpose = 'bilaga' and m.resolution_status in ('unmatched', 'ambiguous')
      else m.resolution_status = 'matched' and m.extracted_payload->'sender_credible' = 'true'::jsonb end
    and (p_purpose = 'tolkning' or (m.extracted_payload->>'source_fingerprint' = v_stage->>'source_fingerprint'
      and m.extracted_payload#>>'{sender_verification,status}' = 'verified'
      and m.extracted_payload#>>'{sender_verification,raw_sha256}' = v_stage->>'raw_source_hash'
      and m.extracted_payload#>'{manual_automation,documentEligibility,eligible}' = 'true'::jsonb));
  if v_same is not true then
    perform public.gridex_write_manual_mail_model_run_v1(p_message_id, p_purpose,
      (p_result - array['context', 'started_at']) || jsonb_build_object('attempt_id', p_attempt_id), false);
    return 'bara_kvitto';
  end if;
  update public.manual_inbound_messages set extracted_payload = jsonb_set(m.extracted_payload, v_path, v_done) where id = m.id;
  return 'sparad';
end $$;
revoke all on function public.gridex_finish_manual_mail_model_run_v1(uuid, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.gridex_finish_manual_mail_model_run_v1(uuid, text, uuid, jsonb, uuid) to service_role;

-- Körningar som redan finns på breven får kvitto. Modellen är inte alltid känd för de äldsta.
do $$
declare r record;
begin
  for r in select id, extracted_payload from public.manual_inbound_messages
    where extracted_payload ? 'ai_read_only' or extracted_payload#>'{manual_automation,documentReading}' is not null loop
    perform public.gridex_write_manual_mail_model_run_v1(r.id, 'tolkning', r.extracted_payload->'ai_read_only', true);
    perform public.gridex_write_manual_mail_model_run_v1(r.id, 'bilaga', r.extracted_payload#>'{manual_automation,documentReading}', true);
  end loop;
end $$;
