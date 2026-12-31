-- OPS-049: samma brev kan komma via två kanaler samtidigt. Händelsen för ett brev får bara
-- skrivas av den behandling vars underlag raden har just nu. Radlåset gör att underlaget
-- inte kan bytas mellan prövningen och skrivningen.
create function public.gridex_guard_manual_mail_event_source_v1()
returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
declare v_source text;
begin
  -- En ändring som behåller händelsens underlag är ingen ny behandling.
  if tg_op = 'UPDATE' and old.evidence->>'source_fingerprint' = new.evidence->>'source_fingerprint' then return new; end if;
  select m.extracted_payload->>'source_fingerprint' into v_source
    from public.manual_inbound_messages m
    where m.id = case when pg_input_is_valid(new.source_id, 'uuid') then new.source_id::uuid end for share;
  if found and v_source is distinct from new.evidence->>'source_fingerprint' then
    raise exception using errcode = '23514', message = 'manual_mail_source_changed';
  end if;
  return new;
end $$;
revoke all on function public.gridex_guard_manual_mail_event_source_v1() from public, anon, authenticated, service_role;
create trigger manual_mail_event_source_guard before insert or update on public.inbound_operation_events
  for each row when (new.source_transport = 'email' and new.evidence ? 'source_fingerprint')
  execute function public.gridex_guard_manual_mail_event_source_v1();
