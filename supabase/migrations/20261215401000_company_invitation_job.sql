-- An invitation has its own idempotency key. A job using the provisioning
-- key can never find that invitation and can run before it even exists.
-- Keep existing jobs intact. The invitation trigger enqueues future delivery.
do $migration$
declare
  target regprocedure := 'public.canonical_provision_company_v1_unchecked(jsonb)'::regprocedure;
  original text := $list$'admin_access','auth_invite','ediel_configuration'$list$;
  replacement text := $list$'admin_access','ediel_configuration'$list$;
  body text;
  ddl text;
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.company_invitations'::regclass
      and tgfoid = 'public.canonical_enqueue_invitation_delivery_job()'::regprocedure
      and tgtype = 5 and tgenabled in ('O','A') and tgqual is null
  ) then
    raise exception 'Active invitation delivery trigger required';
  end if;
  select prosrc, pg_get_functiondef(oid) into strict body, ddl from pg_proc where oid = target;
  if encode(sha256(convert_to(body,'UTF8')), 'hex') <> 'd9274dcbf7ec03dfa0ee5deb37cdf7d56d1fe516290638985e7796738f7ed941'
     or strpos(body, original) = 0 then
    raise exception 'Company provisioning definition changed. Review job list before migrating';
  end if;
  execute replace(ddl, original, replacement);
  if (select prosrc from pg_proc where oid = target) is distinct from replace(body, original, replacement) then
    raise exception 'Company provisioning job list was not updated';
  end if;
end
$migration$;
