-- The customer's payment methods in the customer merge and in erasure/anonymization.
--
-- Two functions in these flows are pinned by body hash in the audit19 source contract
-- (gridex_merge_customers_v1 bf466fd9, gridex_customer_erasure_plan_v1 7df7038f, and also
-- gridex_anonymize_customer_v1 e55b976f). They are not changed here: a trigger on customers does the
-- payment method part inside the same transaction. gridex_customer_erasure_scope_v1 is not pinned and
-- is replaced from its newest definition (20261205100200) with one added key.
--
-- * Merge: the surviving customer's own method and open choice stay. What it lacks is taken over from
--   the merged customer. What cannot be taken over is ended and kept as history, so that the customer
--   still has at most one active and one open method. All history follows the surviving customer.
--   Staff get a task to check the provider when the merged customer had a method there.
-- * Anonymization: the masked consent reference and free text are removed and an open choice is
--   cancelled. Method, status and dates stay; they name nobody.
-- * A merged or anonymized customer can no longer get a new payment method.
-- Forward only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A sync follows its change when the change moves to the surviving customer.
alter table public.customer_payment_method_syncs
  drop constraint customer_payment_method_syncs_change_fkey,
  add constraint customer_payment_method_syncs_change_fkey foreign key (company_id, customer_id, change_id)
    references public.customer_payment_method_changes(company_id, customer_id, id) on update cascade on delete cascade;

-- Ends one open choice: the choice, its waiting sync and its tasks, with the usual event.
create function public.gridex_cancel_customer_payment_method_change_v1(
  p_change public.customer_payment_method_changes, p_reason text, p_actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_change public.customer_payment_method_changes%rowtype;
begin
  update public.customer_payment_method_changes set status = 'cancelled', failure_reason = p_reason, revision = revision + 1,
      ended_at = now(), updated_at = now()
    where id = p_change.id returning * into v_change;
  update public.customer_payment_method_syncs set status = 'cancelled', updated_at = now()
    where change_id = p_change.id and status = 'waiting_provider_field';
  update public.customer_operation_tasks set status = 'cancelled', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    where company_id = p_change.company_id and metadata ->> 'paymentMethodChangeId' = p_change.id::text
      and task_type in ('payment_method_provider_change', 'payment_method_consent') and status in ('open', 'in_progress', 'blocked');
  perform public.gridex_customer_payment_method_record_v1(v_change, p_change.status, 'customer.payment_method_cancelled', 'ops', p_actor_user_id);
end $$;
revoke all on function public.gridex_cancel_customer_payment_method_change_v1(public.customer_payment_method_changes, text, uuid)
  from public, anon, authenticated, service_role;

create function public.gridex_customer_payment_methods_merged_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_kept public.customer_payment_method_changes%rowtype;
  v_kept_open public.customer_payment_method_changes%rowtype;
  v_active public.customer_payment_method_changes%rowtype;
  v_open public.customer_payment_method_changes%rowtype;
  v_today date := (now() at time zone 'Europe/Stockholm')::date;
  v_ended boolean := false;
begin
  if not exists (select 1 from public.customer_payment_method_changes c where c.company_id = new.company_id and c.customer_id = new.id) then
    return null;
  end if;
  select * into v_kept from public.customer_payment_method_changes
    where company_id = new.company_id and customer_id = new.merged_into_customer_id and status = 'active' for update;
  select * into v_kept_open from public.customer_payment_method_changes
    where company_id = new.company_id and customer_id = new.merged_into_customer_id and status in ('requested', 'awaiting_consent') for update;
  select * into v_active from public.customer_payment_method_changes
    where company_id = new.company_id and customer_id = new.id and status = 'active' for update;
  select * into v_open from public.customer_payment_method_changes
    where company_id = new.company_id and customer_id = new.id and status in ('requested', 'awaiting_consent') for update;

  if v_active.id is not null and v_kept.id is not null then
    update public.customer_payment_method_changes set status = 'replaced', valid_to = greatest(v_today, valid_from), ended_at = now(),
        revision = revision + 1, updated_at = now()
      where id = v_active.id returning * into v_active;
    v_ended := true;
    perform public.gridex_customer_payment_method_record_v1(v_active, 'active', 'customer.payment_method_replaced_by_merge', 'ops', new.merged_by);
  end if;
  if v_open.id is not null and (v_kept_open.id is not null or v_kept.method = v_open.method) then
    perform public.gridex_cancel_customer_payment_method_change_v1(v_open,
      'Kunden slogs ihop med en annan kund som har ett eget val av betalsätt.', new.merged_by);
    v_open := null;
  elsif v_open.id is not null and v_kept.id is not null then
    -- The choice replaces the surviving customer's method, not the merged customer's.
    update public.customer_payment_method_changes set previous_method = v_kept.method, updated_at = now() where id = v_open.id;
  end if;

  -- Syncs follow through the foreign key; tasks are moved by the merge itself.
  update public.customer_payment_method_changes set customer_id = new.merged_into_customer_id, updated_at = now()
    where company_id = new.company_id and customer_id = new.id;

  if v_active.id is not null then
    insert into public.customer_operation_tasks(company_id, customer_id, task_type, status, priority, title, description,
      due_at, metadata, created_by, updated_by)
    values (new.company_id, new.merged_into_customer_id, 'payment_method_merge_review', 'open',
      case when v_active.method = 'direct_debit' then 'high' else 'normal' end,
      'Kontrollera betalsättet hos fakturaleverantören efter sammanslagning',
      case when v_ended then 'Den sammanslagna kunden betalade med ' || public.gridex_payment_method_label_v1(v_active.method)
          || '. Kunden som är kvar behåller ' || public.gridex_payment_method_label_v1(v_kept.method) || '. '
        else 'Kunden har tagit över ' || public.gridex_payment_method_label_v1(v_active.method) || ' från den sammanslagna kunden. ' end
        || case when v_active.method = 'direct_debit' and v_ended then 'Avsluta det gamla autogirot hos leverantören så att inget mer dras. '
          when v_active.method = 'direct_debit' then 'Kontrollera hos leverantören att medgivandet gäller för kunden som är kvar. ' else '' end
        || 'Inget har skickats till leverantören.',
      now() + case when v_active.method = 'direct_debit' then interval '1 day' else interval '3 days' end,
      jsonb_build_object('source', 'customer_payment_method', 'mergedCustomerId', new.id,
        'nextAction', 'Kontrollera betalsättet hos fakturaleverantören.'), new.merged_by, new.merged_by);
  end if;
  return null;
end $$;
revoke all on function public.gridex_customer_payment_methods_merged_v1() from public, anon, authenticated, service_role;
create trigger customers_payment_methods_merged after update of merged_into_customer_id on public.customers
  for each row when (old.merged_into_customer_id is null and new.merged_into_customer_id is not null)
  execute function public.gridex_customer_payment_methods_merged_v1();

-- What anonymization removes: the masked consent reference, free text and an open choice.
create function public.gridex_customer_payment_method_has_personal_data_v1(p_change public.customer_payment_method_changes)
returns boolean language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select p_change.consent_reference_masked is not null or p_change.failure_reason is not null
    or p_change.status in ('requested', 'awaiting_consent')
    or exists (select 1 from public.customer_payment_method_syncs s where s.change_id = p_change.id and s.note is not null)
$$;
revoke all on function public.gridex_customer_payment_method_has_personal_data_v1(public.customer_payment_method_changes)
  from public, anon, authenticated, service_role;

create function public.gridex_customer_payment_methods_anonymized_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_open public.customer_payment_method_changes%rowtype;
begin
  for v_open in select * from public.customer_payment_method_changes c
      where c.company_id = new.company_id and c.customer_id = new.id and c.status in ('requested', 'awaiting_consent') for update loop
    perform public.gridex_cancel_customer_payment_method_change_v1(v_open, null, new.anonymized_by);
  end loop;
  update public.customer_payment_method_syncs set note = null, updated_at = now()
    where company_id = new.company_id and customer_id = new.id and note is not null;
  update public.customer_payment_method_changes set consent_reference_masked = null, failure_reason = null, updated_at = now()
    where company_id = new.company_id and customer_id = new.id
      and (consent_reference_masked is not null or failure_reason is not null);
  return null;
end $$;
revoke all on function public.gridex_customer_payment_methods_anonymized_v1() from public, anon, authenticated, service_role;
-- anonymized_at is written by every anonymization, also when it is applied again after a restore.
create trigger customers_payment_methods_anonymized after update of anonymized_at on public.customers
  for each row when (new.anonymized_at is not null)
  execute function public.gridex_customer_payment_methods_anonymized_v1();

-- 20261222941000's check with one addition: a merged or anonymized customer is closed.
create or replace function public.gridex_customer_payment_method_authorize_v1(
  p_company_id uuid, p_customer_id uuid, p_channel text, p_actor_user_id uuid, p_api_client_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_status text; v_closed boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'payment_method_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_actor_user_id is null or p_channel is null
    or p_channel not in ('ops', 'portal', 'staff_api') or (p_channel = 'staff_api') <> (p_api_client_id is not null) then
    raise exception using errcode = '22023', message = 'payment_method_input_invalid';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding')) then
    raise exception using errcode = '55000', message = 'payment_method_company_not_operational';
  end if;
  if p_channel = 'staff_api' then
    perform public.gridex_staff_assert_write_actor_v1(p_company_id, p_actor_user_id, p_api_client_id, 'masterdata.write');
  elsif p_channel = 'ops' then
    if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'masterdata.write'), false) then
      raise exception using errcode = '42501', message = 'payment_method_not_authorized';
    end if;
  elsif not exists (select 1 from public.customer_portal_accounts a
      where a.company_id = p_company_id and a.customer_id = p_customer_id and a.user_id = p_actor_user_id
        and a.is_active and a.status = 'active' and a.role = 'owner') then
    raise exception using errcode = '42501', message = 'payment_method_not_authorized';
  end if;
  select c.status, c.merged_into_customer_id is not null or c.anonymized_at is not null into v_status, v_closed from public.customers c where c.company_id = p_company_id and c.id = p_customer_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'payment_method_customer_not_found'; end if;
  if v_closed or v_status in ('archived', 'deleted', 'deleted_test_only', 'pending_deletion') then
    raise exception using errcode = '55000', message = 'payment_method_customer_archived';
  end if;
end $$;

-- 20261205100200's definition with customer_payment_method_changes added under identity_master.
do $preimage$
begin
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc
      where oid = 'public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb)'::regprocedure)
    is distinct from '78437620b43d9a007f45c6dd974059b6d05618363c8dd8cc1245a9aedf833016' then
    raise exception using errcode = '55000', message = 'customer_erasure_scope_exact_preimage_required';
  end if;
end $preimage$;
CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_scope_v1(p_company_id uuid, p_customer_id uuid, p_plan jsonb, p_instruction jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_erasable text[];
  v_objects jsonb := '{}'::jsonb;
  v_customer jsonb := jsonb_build_array(p_customer_id);
BEGIN
  SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[]) INTO v_erasable
  FROM jsonb_array_elements_text(coalesce(p_plan -> 'erasable', '[]'::jsonb));

  IF 'identity_master' = ANY (v_erasable) THEN
    -- gridex_anonymize_customer_v1 rewrites the customer and its dependent rows.
    v_objects := v_objects || jsonb_build_object('identity_master', jsonb_build_object(
      'customers', v_customer,
      'customer_addresses', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_addresses x
                             WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_contacts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_contacts x
                            WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_accounts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_accounts x
                                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_identities', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_identities x
                                     WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_internal_notes', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_internal_notes x
                                  WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id))
      -- Betalsätt (20261222942000): nyckeln finns bara när kunden har något att gallra där.
      || coalesce((SELECT jsonb_build_object('customer_payment_method_changes', jsonb_agg(x.id ORDER BY x.id))
                   FROM public.customer_payment_method_changes x
                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                     AND public.gridex_customer_payment_method_has_personal_data_v1(x)
                   HAVING count(*) > 0), '{}'::jsonb));
  END IF;
  IF 'contact_channels' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('contact_channels', jsonb_build_object(
      'customers', (SELECT coalesce(jsonb_agg(c.id), '[]'::jsonb) FROM public.customers c
                    WHERE c.id = p_customer_id AND c.company_id = p_company_id
                      AND (c.email IS NOT NULL OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL)),
      'customer_contacts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_contacts x
                            WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                              AND (x.name IS NOT NULL OR x.email IS NOT NULL OR x.phone IS NOT NULL OR x.title IS NOT NULL
                                   OR x.metadata <> '{}'::jsonb))));
  END IF;
  IF 'portal_access' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('portal_access', jsonb_build_object(
      'customer_portal_accounts', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_accounts x
                                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id),
      'customer_portal_identities', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_portal_identities x
                                     WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;
  IF 'internal_notes' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('internal_notes', jsonb_build_object(
      'customer_internal_notes', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_internal_notes x
                                  WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                                    AND (x.body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]')
                                         OR x.note IS NOT NULL OR x.metadata <> '{}'::jsonb))));
  END IF;
  IF 'support_attachments' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('support_attachments', jsonb_build_object(
      'customer_case_attachments', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_case_attachments x
                                    WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                                      AND public.gridex_case_attachment_retention_decision_v1(p_company_id, x.id, 'erasure') ->> 'decision' = 'eligible'))
      -- Behållna bilagor visas för granskaren (nyckeln finns bara när något behålls).
      || coalesce((SELECT jsonb_build_object('customer_case_attachments_retained', jsonb_agg(jsonb_build_object('id', x.id,
                     'reasonCodes', d -> 'reason_codes', 'retainUntil', d -> 'retain_until') ORDER BY x.id))
                   FROM public.customer_case_attachments x
                   CROSS JOIN LATERAL (SELECT public.gridex_case_attachment_retention_decision_v1(p_company_id, x.id, 'erasure') AS d) k
                   WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id AND d ->> 'decision' = 'keep'
                   HAVING count(*) > 0), '{}'::jsonb));
  END IF;
  IF 'supporting_documents' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('supporting_documents', jsonb_build_object(
      'customer_documents', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_documents x
                             WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id
                               AND public.gridex_customer_erasure_document_class_v1(x) = 'supporting_documents')));
  END IF;
  IF 'projections' = ANY (v_erasable) THEN
    v_objects := v_objects || jsonb_build_object('projections', jsonb_build_object(
      'customer_readiness_snapshots', (SELECT coalesce(jsonb_agg(x.id ORDER BY x.id), '[]'::jsonb) FROM public.customer_readiness_snapshots x
                                       WHERE x.customer_id = p_customer_id AND x.company_id = p_company_id)));
  END IF;

  RETURN jsonb_build_object(
    'customerId', p_customer_id,
    'categories', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', x ->> 'key', 'action', x ->> 'action',
                     'reason', x ->> 'reason', 'retainUntil', x ->> 'retainUntil')) ORDER BY x ->> 'key'), '[]'::jsonb)
                   FROM jsonb_array_elements(coalesce(p_plan -> 'categories', '[]'::jsonb)) x),
    'erasable', to_jsonb(v_erasable),
    'preserved', (SELECT coalesce(jsonb_agg(x ->> 'key' ORDER BY x ->> 'key'), '[]'::jsonb)
                  FROM jsonb_array_elements(coalesce(p_plan -> 'categories', '[]'::jsonb)) x WHERE x ->> 'action' = 'retain'),
    'objects', v_objects,
    'instruction', CASE WHEN p_instruction IS NULL THEN 'null'::jsonb
                   ELSE jsonb_build_object('reference', p_instruction ->> 'reference', 'instructedAction', p_instruction ->> 'instructedAction') END);
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_erasure_scope_v1(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

commit;
