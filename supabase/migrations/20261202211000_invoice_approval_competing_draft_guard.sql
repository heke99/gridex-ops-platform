-- OPS-1811-10: a first approval refuses an item whose billing underlay also carries an
-- unsent, unfiled draft on another invoice path (or on an unknown NULL path).
-- The app re-check runs before the RPC; a draft created after it was invisible to the
-- database. The approval now takes the same per-underlay source lock that every draft
-- insert takes (gridex_invoice_groups.fence_single -> lock_source) and checks again:
--   * an uncommitted competing insert still holds the lock -> invoice_group_source_busy (55P03);
--   * a committed competing draft is visible to the next statement -> refused (23514);
--   * a later insert cannot take the lock until this approval has committed.
-- Historical approvals are replayed before this point and stay unchanged.
DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure;
  previous record;
  next_body text;
  anchor constant text := $old$  PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,v_underlay.id);$old$;
  replacement constant text := $new$  -- OPS-1811-10: an unsent draft on another invoice path is reviewed first. The source
  -- lock is the one every draft insert takes, so no competing insert is in flight here.
  PERFORM gridex_invoice_groups.lock_source(p_company_id,v_underlay.id);
  IF EXISTS (
    SELECT FROM public.invoice_export_items other
    WHERE other.company_id=p_company_id AND other.billing_underlay_id=v_underlay.id
      AND other.id<>v_item.id AND other.status='pending' AND other.export_file_id IS NULL
      -- A NULL path is unknown, never proof of the same path: it competes (fail closed).
      AND (other.provider IS NULL OR other.environment IS NULL
        OR other.provider IS DISTINCT FROM v_item.provider
        OR other.environment IS DISTINCT FROM v_item.environment)
  ) THEN
    RAISE EXCEPTION 'invoice_approval_competing_draft' USING ERRCODE='23514';
  END IF;

  PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,v_underlay.id);$new$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(target) AS definition,to_jsonb(p)-'prosrc' AS metadata
    INTO STRICT previous FROM pg_proc p WHERE p.oid=target;
  IF encode(sha256(convert_to(previous.prosrc,'UTF8')),'hex')='5057ae4975b4068ac73ded022d2423a3a287092325565e98505d07cac15eeccc' THEN RETURN; END IF;
  IF encode(sha256(convert_to(previous.prosrc,'UTF8')),'hex') IS DISTINCT FROM '3f4dcb4e8d1a52ad24a632b21cf9a4765b800768a8ddb3580853436dce965e91'
     OR (length(previous.prosrc)-length(replace(previous.prosrc,anchor,'')))/length(anchor)<>1 THEN
    RAISE EXCEPTION 'invoice_approval_competing_draft_predecessor_changed' USING ERRCODE='55000';
  END IF;

  next_body:=replace(previous.prosrc,anchor,replacement);
  EXECUTE replace(previous.definition,previous.prosrc,next_body);
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=next_body
      AND (to_jsonb(p)-'prosrc')=previous.metadata
  ) OR encode(sha256(convert_to(next_body,'UTF8')),'hex') IS DISTINCT FROM '5057ae4975b4068ac73ded022d2423a3a287092325565e98505d07cac15eeccc' THEN
    RAISE EXCEPTION 'invoice_approval_competing_draft_postimage_changed' USING ERRCODE='55000';
  END IF;
END
$migration$;
