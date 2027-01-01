-- Kör lokalt efter 20270120680570. Inga arbetare eller leverantörer anropas.
begin;
do $test$
declare
 actor uuid := gen_random_uuid();
 support uuid := gen_random_uuid();
 first_state jsonb;
 opened jsonb;
 closed jsonb;
 stamp timestamptz;
 role_name text;
 invalid text;
begin
 insert into auth.users(id,email,email_confirmed_at) values
   (actor,actor||'@example.invalid',now()),(support,support||'@example.invalid',now());
 insert into public.user_profiles(id,user_status) values(actor,'active'),(support,'active')
   on conflict(id) do update set user_status='active';
 insert into public.admin_users(user_id,role) values(actor,'super_admin'),(support,'platform_admin');

 foreach role_name in array array['anon','service_role'] loop
  if has_function_privilege(role_name,'public.gridex_platform_mail_freeze_v1()','execute')
   or has_function_privilege(role_name,'public.gridex_set_platform_mail_freeze_v1(boolean,boolean,text,timestamptz)','execute')
  then raise exception 'Oväntad åtkomst för %',role_name; end if;
 end loop;

 delete from public.platform_outbound_state;
 if public.gridex_first_mail_overview_v1(gen_random_uuid())->'globallyFrozen' is distinct from 'true'::jsonb
 then raise exception 'Saknad rad måste visas som stopp'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 set local role authenticated;
 begin
  perform public.gridex_set_platform_mail_freeze_v1(false,true,'Prov',now());
  raise exception 'Saknad rad fick öppnas';
 exception when raise_exception then if sqlerrm <> 'mail_freeze_missing' then raise; end if; end;
 reset role;
 insert into public.platform_outbound_state(frozen_channels) values(array['ediel']) returning updated_at into stamp;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',support,'role','authenticated')::text,true);
 set local role authenticated;
 begin
  perform public.gridex_platform_mail_freeze_v1();
  raise exception 'Vanlig plattformsadmin fick läsa';
 exception when insufficient_privilege then null; end;
 begin
  perform public.gridex_set_platform_mail_freeze_v1(false,true,'Prov',stamp);
  raise exception 'Vanlig plattformsadmin fick öppna';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 first_state := public.gridex_platform_mail_freeze_v1();
 if first_state->'globallyFrozen' is distinct from 'true'::jsonb then raise exception 'Fel standardläge'; end if;
 foreach invalid in array array[null,E' \n\t ',repeat('x',501)] loop
  begin
   perform public.gridex_set_platform_mail_freeze_v1(false,true,invalid,stamp);
   raise exception 'Ogiltig orsak godkändes';
  exception when raise_exception then if sqlerrm <> 'mail_freeze_reason_required' then raise; end if; end;
 end loop;
 begin
  perform public.gridex_set_platform_mail_freeze_v1(false,false,'Prov',stamp);
  raise exception 'Öppning utan bekräftelse godkändes';
 exception when raise_exception then if sqlerrm <> 'mail_freeze_confirmation_required' then raise; end if; end;
 opened := public.gridex_set_platform_mail_freeze_v1(false,true,' Öppnar ',stamp);
 if not (opened @> '{"globallyFrozen":false,"frozenChannels":["ediel"],"reason":"Öppnar"}')
    or opened is distinct from public.gridex_platform_mail_freeze_v1() then raise exception 'Fel vid öppning'; end if;
 begin
  perform public.gridex_set_platform_mail_freeze_v1(true,true,'Inaktuell',stamp);
  raise exception 'Gammal bekräftelse godkändes';
 exception when raise_exception then if sqlerrm <> 'mail_freeze_changed' then raise; end if; end;
 reset role;
 if not exists(select from public.platform_outbound_state where unfrozen_by=actor and unfrozen_at=updated_at)
 then raise exception 'Öppning saknar aktör eller tid'; end if;
 set local role service_role;
 if public.gridex_first_mail_overview_v1(gen_random_uuid()) is distinct from
   '{"globallyFrozen":false,"ownerUserId":null,"decisions":[]}'::jsonb
 then raise exception 'Bolaget ska bara få den globala flaggan och sina egna uppgifter'; end if;
 reset role;
 set local role authenticated;
 closed := public.gridex_set_platform_mail_freeze_v1(true,true,'Stoppar',(opened->>'updatedAt')::timestamptz);
 reset role;
 if not (closed @> '{"globallyFrozen":true,"frozenChannels":["ediel"],"reason":"Stoppar"}')
    or not exists(select from public.platform_outbound_state where globally_frozen and frozen_at=updated_at
                  and unfrozen_by is null and unfrozen_at is null and frozen_channels=array['ediel'])
 then raise exception 'Fel vid stängning'; end if;
 if (select count(*) from public.audit_logs where actor_user_id=actor and action='platform_outbound_freeze_changed') <> 2
    or (select count(*) from public.audit_logs where actor_user_id=actor and company_id is null
        and action='platform_outbound_freeze_changed' and metadata->>'reason'=new_values->>'reason'
        and ((old_values=first_state and new_values=opened) or (old_values=opened and new_values=closed))) <> 2
 then raise exception 'Felaktig granskningslogg'; end if;
end $test$;
rollback;
