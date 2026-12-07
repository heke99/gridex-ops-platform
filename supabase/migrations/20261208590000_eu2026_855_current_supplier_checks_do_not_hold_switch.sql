-- EU 2026/855 (G2-BINDNINGSTID-SPARR): nothing from or about the current
-- supplier may stop or delay a supplier switch.
--
-- Source (regelmatris v54):
--   V46-EU-R21, EU 2026/855 bilaga tabell III.1 steg 1.2: "Denna kontrollprocess,
--   som omfattar stegen 1.2–1.4, får inte hindra eller försena bytesprocessen".
--   V46-EU-R23, tabell III.1 steg 1.4: "ger inte den nuvarande leverantören
--   befogenhet att lägga in veto mot eller försena bytesprocessen".
--
-- 1. public.gridex_guard_manual_supplier_transport_entry_v1 (trigger on
--    gridex_ediel_transport.attempts first entry) is copied verbatim from
--    supabase/schema.sql. Changed only:
--    * binding_period, termination_fee, blocked, a positive fee,
--      waiting_response, an open current_supplier_contract_information_request,
--      manual supplier terms and their source proof no longer refuse entry;
--    * manual_review refuses entry only when customer_sites.metadata
--      ->>'current_supplier_review_reason' is one of Gridex's own customer
--      checks (supplier_customer_context_invalid, missing_automation_user),
--      the same list as GRIDEX_OWN_REVIEW_REASONS in
--      lib/customer-operations/manualSupplierReadiness.ts;
--    * the start-floor check (manual_supplier_transport_start_before_floor)
--      is removed. Its floor is gridex_manual_supplier_start_floor_v1 =
--      max(terms.effectiveStartDate) of the current supplier's reply, and
--      gridex_manual_reply_application_v2 computes effectiveStartDate as
--      greatest(earliestStartDate, contractEndDate + 1): both are the current
--      supplier's dates (binding period end), not Gridex's own.
--    Lane selection and tenant/owner checks are unchanged.
-- 2. The trigger gridex_manual_supplier_start_floor_v1 on
--    public.supplier_switch_requests, which raised requested_start_date to that
--    same floor, is dropped. Its function stays for history; nothing calls it.
--    Gridex's own floors (market lead time, the customer's requested date and
--    contract start, move-in date) are applied in the application and unchanged.
--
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
          lower(coalesce(candidate.current_supplier_response_status,''))='manual_review'
          and coalesce(candidate.metadata->>'current_supplier_review_reason','') in ('supplier_customer_context_invalid','missing_automation_user')))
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
  -- Only Gridex's own review of the customer holds the Z03. Waiting for or
  -- reviewing the current supplier, its terms and its dates do not.
  if lower(coalesce(s.current_supplier_response_status,''))='manual_review'
    and coalesce(s.metadata->>'current_supplier_review_reason','') in ('supplier_customer_context_invalid','missing_automation_user')
    then raise exception 'manual_supplier_transport_not_ready' using errcode='23514'; end if;
  return new;
end $$;

REVOKE ALL ON FUNCTION public.gridex_guard_manual_supplier_transport_entry_v1() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS gridex_manual_supplier_start_floor_v1 ON public.supplier_switch_requests;

COMMIT;
