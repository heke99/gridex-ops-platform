-- EU 2026/855 (G2-BINDNINGSTID-SPARR): checks of the current supplier's
-- contract must not stop or delay a supplier switch.
--
-- Source (regelmatris v54):
--   V46-EU-R21, EU 2026/855 bilaga tabell III.1 steg 1.2: "Denna kontrollprocess,
--   som omfattar stegen 1.2–1.4, får inte hindra eller försena bytesprocessen".
--   V46-EU-R23, tabell III.1 steg 1.4: "ger inte den nuvarande leverantören
--   befogenhet att lägga in veto mot eller försena bytesprocessen".
--
-- public.gridex_guard_manual_supplier_transport_entry_v1 (trigger on
-- gridex_ediel_transport.attempts first entry) refused a normal Z03 when the
-- site's current supplier status was binding_period, termination_fee or
-- blocked, or when current_supplier_termination_fee > 0. The function is
-- copied verbatim from supabase/schema.sql; only those conditions change:
--   * binding_period, termination_fee, blocked and a positive fee no longer
--     raise manual_supplier_transport_not_ready;
--   * with verified manual supplier terms those three statuses are accepted
--     like free_to_switch; the source proof and start floor still apply.
-- waiting_response, manual_review, an open contract inquiry and the verified
-- start floor are unchanged (outside this step, see PR text).
--
-- The application shows the binding period and termination fee as an
-- information task per company instead (supplierSwitchOrchestration.ts).
-- Not SECURITY DEFINER: the trigger runs as the invoking writer, as before.

BEGIN;

CREATE OR REPLACE FUNCTION public.gridex_guard_manual_supplier_transport_entry_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  m public.ediel_messages%rowtype;
  ss public.supplier_switch_requests%rowtype;
  s public.customer_sites%rowtype;
  resolved_site uuid;
  snapshot jsonb;
  manual_workflow boolean;
  source_verified boolean;
  floor_date date;
  original_start date;
  original_reason text;
begin
  if new.entered_at is null or (tg_op='UPDATE' and old.entered_at is not null) then return new; end if;
  select * into m from public.ediel_messages where id=new.message_id and company_id=new.company_id and environment=new.environment;
  if not found or m.direction is distinct from 'outbound' or m.message_family is distinct from 'PRODAT' or m.message_code is distinct from 'Z03' then return new; end if;
  -- Only the message's canonical owner may select its switch/move/cancel
  -- lane. An unrelated row can share an outbound reference and proves nothing.
  select * into ss from public.supplier_switch_requests where id=m.switch_request_id and company_id=m.company_id;
  if not found then
    if exists(select 1 from public.supplier_switch_requests candidate where candidate.company_id=m.company_id
      and candidate.outbound_z03_message_id=m.id and candidate.request_type='switch')
      or exists(select 1 from public.customer_sites candidate where candidate.id=m.site_id and candidate.company_id=m.company_id
        and candidate.customer_id=m.customer_id and (
          lower(coalesce(candidate.current_supplier_response_status,'')) in ('waiting_response','manual_review')
          or coalesce(candidate.metadata,'{}'::jsonb) ? 'manual_supplier_terms'
          or exists(select 1 from public.grid_owner_information_requests r where r.company_id=candidate.company_id and r.customer_id=candidate.customer_id
            and r.customer_site_id=candidate.id and r.request_type='current_supplier_contract_information_request'
            and r.metadata->>'supplier_id'=candidate.current_supplier_id::text and (r.status not in ('cancelled','closed') or r.metadata#>'{counterparty_reply,requires_review}'='true'::jsonb))))
      then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
    return new; -- Unrelated legacy/native source admission remains its owner's job.
  end if;
  if ss.customer_id is distinct from m.customer_id
    or coalesce(ss.customer_site_id,ss.site_id) is distinct from m.site_id
    or (ss.customer_site_id is not null and ss.customer_site_id<>m.site_id) or (ss.site_id is not null and ss.site_id<>m.site_id)
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  -- Native-owned immutable originals select the lane. Mutable switch fields
  -- cannot turn a sealed normal Z22 message into a move or cancellation.
  select o.original_object->>'reason' into original_reason from gridex_received_sources.switch_originals o
    where o.message_id=m.id and o.company_id=m.company_id and o.switch_id=ss.id;
  if original_reason is null and exists(select 1 from gridex_switch_cancellations.origins cancellation
    where cancellation.message_id=m.id and cancellation.company_id=m.company_id and cancellation.switch_id=ss.id
      and cancellation.original_message_id=ss.outbound_z03_message_id and cancellation.payload_hash=m.immutable_payload_hash
      and m.immutable_rendered_at is not null and m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
    then return new; end if; -- Exact separately bound Z24; its native owner still admits entry.
  if ss.outbound_z03_message_id is distinct from m.id
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  if original_reason='Z23' then return new; end if;
  resolved_site:=coalesce(ss.customer_site_id,ss.site_id);
  -- Positive application and negative holds both own this row FOR UPDATE.
  -- Take site before switch, matching the new mail commands, and retain it
  -- through native entry. Reading request proof adds no reverse row locks.
  select * into s from public.customer_sites where id=resolved_site and company_id=ss.company_id and customer_id=ss.customer_id for share;
  if not found then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  select * into ss from public.supplier_switch_requests where id=ss.id and company_id=m.company_id for share;
  if ss.outbound_z03_message_id is distinct from m.id or ss.customer_id is distinct from s.customer_id
    or coalesce(ss.customer_site_id,ss.site_id) is distinct from s.id
    or (ss.customer_site_id is not null and ss.customer_site_id<>s.id) or (ss.site_id is not null and ss.site_id<>s.id)
    or m.switch_request_id is distinct from ss.id or m.customer_id is distinct from s.customer_id or m.site_id is distinct from s.id
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  if lower(coalesce(s.current_supplier_response_status,'')) in ('waiting_response','manual_review')
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  select exists(select 1 from public.grid_owner_information_requests r
    where r.company_id=s.company_id and r.customer_id=s.customer_id and r.customer_site_id=s.id
      and r.request_type='current_supplier_contract_information_request' and r.metadata->>'supplier_id'=s.current_supplier_id::text
      and (r.status not in ('cancelled','closed') or r.metadata#>'{counterparty_reply,requires_review}'='true'::jsonb)) into manual_workflow;
  snapshot:=s.metadata->'manual_supplier_terms';
  if not manual_workflow and not (coalesce(s.metadata,'{}'::jsonb) ? 'manual_supplier_terms')
    and not (coalesce(ss.metadata,'{}'::jsonb) ? 'manual_supplier_terms') then return new; end if;
  -- This is a separate post-lock SPI statement. Under READ COMMITTED a
  -- hold writer we waited for has committed before this proof snapshot starts.
  select public.gridex_manual_supplier_terms_verified_v1(s.company_id,s.customer_id,s.id,snapshot) into source_verified;
  if lower(coalesce(s.current_supplier_response_status,'')) not in ('free_to_switch','binding_period','termination_fee','blocked')
    or source_verified is distinct from true
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  floor_date:=public.gridex_manual_supplier_start_floor_v1(s.company_id,s.customer_id,s.id);
  select gridex_received_sources.permission_date_v1(o.original_object->>'start') into original_start
    from gridex_received_sources.switch_originals o where o.message_id=m.id and o.company_id=m.company_id and o.switch_id=ss.id
      and o.original_object->>'reason' in ('Z22','Z25');
  if floor_date is null or ss.requested_start_date is null or original_start is null
    or ss.requested_start_date<floor_date or original_start<floor_date
    then raise exception 'manual_supplier_transport_start_before_floor' using errcode='23514'; end if;
  return new;
end $$;

REVOKE ALL ON FUNCTION public.gridex_guard_manual_supplier_transport_entry_v1() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
