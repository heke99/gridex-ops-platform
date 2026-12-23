-- FK-07 / N18: a consolidated invoice (samlingsfaktura) carries the same legally required information as a single invoice,
-- and is not issued in production without it.
--
-- * gridex_invoice_groups.legal_information holds the texts for one draft. They are written right before issuing, for the
--   exact version that was approved, and can no longer change once the invoice is issued or cancelled.
-- * A trigger on the issue receipt refuses a production invoice without them, whichever caller issues it. Test invoices and
--   invoices already issued are unaffected.
-- * The frozen customer document gains the key legalInformation when the texts exist. Without them the document is byte
--   for byte what it was. Only that body is patched, from its exact predecessor.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

create table gridex_invoice_groups.legal_information (
  company_id uuid not null,
  invoice_id uuid not null,
  review_hash text not null check (review_hash ~ '^[0-9a-f]{64}$'),
  content jsonb not null check (coalesce(content->>'schema' = 'gridex_invoice_legal_information_v1'
    and content->>'page_url' ~ '^https?://[^[:space:]]+/fakturainformation/[a-z0-9-]+$'
    and jsonb_typeof(content->'lines') = 'array' and jsonb_typeof(content#>'{lines,0,text}') = 'string'
    and length(content::text) <= 200000, false)),
  created_by uuid not null,
  created_at timestamptz not null default transaction_timestamp(),
  primary key (company_id, invoice_id),
  foreign key (company_id, invoice_id) references gridex_invoice_groups.drafts (company_id, invoice_id) on delete restrict
);
alter table gridex_invoice_groups.legal_information enable row level security;
alter table gridex_invoice_groups.legal_information force row level security;
revoke all on table gridex_invoice_groups.legal_information from public, anon, authenticated, service_role;

create function gridex_invoice_groups.legal_information_immutable_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if exists (select from gridex_invoice_groups.issue_outcomes o where o.company_id = old.company_id and o.invoice_id = old.invoice_id) then
    raise exception 'invoice_group_legal_information_immutable' using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$body$;
create trigger legal_information_immutable before update or delete on gridex_invoice_groups.legal_information
  for each row execute function gridex_invoice_groups.legal_information_immutable_v1();

create function gridex_invoice_groups.require_legal_information_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if new.outcome = 'issued'
     and exists (select from gridex_invoice_groups.drafts d where d.company_id = new.company_id and d.invoice_id = new.invoice_id and d.environment = 'production')
     and not exists (select from gridex_invoice_groups.legal_information l
       where l.company_id = new.company_id and l.invoice_id = new.invoice_id and l.review_hash = new.review_hash) then
    raise exception 'invoice_group_legal_information_required' using errcode = '23514';
  end if;
  return new;
end;
$body$;
create trigger invoice_group_legal_information_required before insert on gridex_invoice_groups.issue_outcomes
  for each row execute function gridex_invoice_groups.require_legal_information_v1();

-- What the server needs to build the texts: the draft's environment, customer and frozen sources. Null for another company.
create function public.gridex_read_consolidated_invoice_legal_sources_v1(p_company_id uuid, p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'invoice_group_service_role_required' using errcode = '42501';
  end if;
  return (select jsonb_build_object('environment', d.environment, 'customerId', d.customer_id, 'underlayIds',
      (select coalesce(jsonb_agg(s.billing_underlay_id order by s.billing_underlay_id), '[]'::jsonb) from gridex_invoice_groups.sources s
        where s.company_id = d.company_id and s.invoice_id = d.invoice_id))
    from gridex_invoice_groups.drafts d where d.company_id = p_company_id and d.invoice_id = p_invoice_id);
end;
$body$;

create function public.gridex_record_consolidated_invoice_legal_information_v1(
  p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_review_hash text, p_content jsonb
) returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  draft gridex_invoice_groups.drafts%rowtype;
  invoice public.customer_invoices%rowtype;
begin
  if auth.role() is distinct from 'service_role'
     or public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') is not true then
    raise exception 'invoice_group_issue_forbidden' using errcode = '42501';
  end if;
  select * into draft from gridex_invoice_groups.drafts d where d.company_id = p_company_id and d.invoice_id = p_invoice_id for update;
  if not found then
    raise exception 'invoice_group_review_missing' using errcode = 'P0002';
  end if;
  -- A repeated issue command keeps the texts the invoice was issued with.
  if exists (select from gridex_invoice_groups.issue_outcomes o where o.company_id = p_company_id and o.invoice_id = p_invoice_id) then
    return;
  end if;
  select * into invoice from public.customer_invoices i where i.company_id = p_company_id and i.id = p_invoice_id;
  if gridex_invoice_groups.review_hash(draft.company_id, draft.invoice_id, draft.billing_month, draft.provider, draft.environment,
       invoice.calculation_snapshot, draft.intent) is distinct from p_review_hash then
    raise exception 'invoice_group_review_changed' using errcode = '40001';
  end if;
  insert into gridex_invoice_groups.legal_information (company_id, invoice_id, review_hash, content, created_by)
  values (p_company_id, p_invoice_id, p_review_hash, p_content, p_actor_user_id)
  on conflict (company_id, invoice_id) do update set review_hash = excluded.review_hash, content = excluded.content,
    created_by = excluded.created_by, created_at = excluded.created_at;
end;
$body$;

revoke all on function gridex_invoice_groups.legal_information_immutable_v1() from public, anon, authenticated, service_role;
revoke all on function gridex_invoice_groups.require_legal_information_v1() from public, anon, authenticated, service_role;
revoke all on function public.gridex_read_consolidated_invoice_legal_sources_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gridex_record_consolidated_invoice_legal_information_v1(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_read_consolidated_invoice_legal_sources_v1(uuid, uuid) to service_role;
grant execute on function public.gridex_record_consolidated_invoice_legal_information_v1(uuid, uuid, uuid, text, jsonb) to service_role;

create function pg_temp.gridex_invoice_legal_patch_v1(
  p_signature text,
  p_preimage text,
  p_postimage text,
  p_anchors text[],
  p_replacements text[],
  p_occurrences integer[]
) returns void
language plpgsql
as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
  v_before jsonb;
  v_after jsonb;
  v_index integer;
  v_found integer;
begin
  if v_oid is null then
    raise exception 'invoice_legal_information_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid),
         jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_body, v_definition, v_before
    from pg_catalog.pg_proc p where p.oid = v_oid;
  if encode(sha256(convert_to(v_body, 'UTF8')), 'hex') is distinct from p_preimage then
    raise exception 'invoice_legal_information_preimage_changed:%', p_signature using errcode = '55000';
  end if;
  v_new := v_body;
  for v_index in 1 .. cardinality(p_anchors) loop
    v_found := (length(v_new) - length(replace(v_new, p_anchors[v_index], ''))) / length(p_anchors[v_index]);
    if v_found is distinct from p_occurrences[v_index] then
      raise exception 'invoice_legal_information_anchor_count:%:%', p_signature, v_index using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[v_index], p_replacements[v_index]);
  end loop;
  if encode(sha256(convert_to(v_new, 'UTF8')), 'hex') is distinct from p_postimage
     or (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'invoice_legal_information_postimage_mismatch:%:%', p_signature, encode(sha256(convert_to(v_new, 'UTF8')), 'hex') using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
  select jsonb_build_object('owner', p.proowner, 'secdef', p.prosecdef, 'config', p.proconfig,
           'acl', p.proacl::text[], 'volatile', p.provolatile, 'strict', p.proisstrict,
           'result', pg_get_function_result(p.oid), 'language', p.prolang)
    into strict v_after
    from pg_catalog.pg_proc p
   where p.oid = v_oid and encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = p_postimage;
  if v_after is distinct from v_before then
    raise exception 'invoice_legal_information_profile_changed:%', p_signature using errcode = '55000';
  end if;
exception
  when no_data_found then
    raise exception 'invoice_legal_information_postimage_mismatch:%', p_signature using errcode = '55000';
end;
$patch$;

select pg_temp.gridex_invoice_legal_patch_v1(
  'gridex_invoice_groups.freeze_customer_document()',
  'c30b5190ec26c329690e228a4373d50945e071f538cd785c8d41dda2e2a21a92',
  '62678ae60f56264f156d85178ede155c626844036cb6c069db221358cfb2b37a',
  array[$r$frozen := convert_to(jsonb_build_object($r$, $r$'amountIncVat',NEW.amount_inc_vat::text,'sites',sites)::text,'UTF8');$r$],
  array[$r$frozen := convert_to((jsonb_build_object($r$, $r$'amountIncVat',NEW.amount_inc_vat::text,'sites',sites)
   || coalesce((SELECT jsonb_build_object('legalInformation',l.content) FROM gridex_invoice_groups.legal_information l
     WHERE l.company_id=NEW.company_id AND l.invoice_id=NEW.id AND l.review_hash=scoped_issue.review_hash),'{}'::jsonb))::text,'UTF8');$r$],
  array[1, 1]
);

drop function pg_temp.gridex_invoice_legal_patch_v1(text, text, text, text[], text[], integer[]);

commit;
