-- Steg 8, V2-BLANDADE: ett mottaget interchange med UNH till olika bolag delas upp per UNH.
-- Brevraden (public.inbound_email_messages) binder ett bolag och originalen måste tillhöra brevets
-- bolag, så den fysiska föräldraraden förblir otillskriven (company_id NULL). Varje UNH får en egen
-- bolagsbunden barnrad med föräldralänk och egen UNH-hash; varje bolag ser bara sin egen del via
-- den befintliga RLS-policyn (company_id). Inga befintliga spärrar ändras: bolagskravet gäller bara
-- de nya barnraderna (föräldralänk + hash kräver company_id).
-- Bara framåt. Funktionen är SECURITY DEFINER med låst search_path, kräver company_id och kan bara
-- anropas av service_role.

ALTER TABLE public.inbound_email_messages
  ADD COLUMN split_parent_id uuid REFERENCES public.inbound_email_messages(id) ON DELETE RESTRICT,
  ADD COLUMN split_unh_sha256 text;

ALTER TABLE public.inbound_email_messages
  ADD CONSTRAINT inbound_email_split_child_shape CHECK (
    (split_parent_id IS NULL AND split_unh_sha256 IS NULL)
    OR (split_parent_id IS NOT NULL AND split_parent_id <> id AND company_id IS NOT NULL
        AND split_unh_sha256 ~ '^[0-9a-f]{64}$'));

-- F-8/F-10: the unique business key is tenant-scoped. A UNH is bound to one company; the function
-- below serialises on the parent row (FOR UPDATE) and raises ediel_split_child_conflict for the
-- same parent+UNH under another company, so per-company uniqueness keeps one child per UNH.
CREATE UNIQUE INDEX ux_inbound_email_split_child
  ON public.inbound_email_messages USING btree (company_id, split_parent_id, split_unh_sha256)
  WHERE split_parent_id IS NOT NULL;

COMMENT ON COLUMN public.inbound_email_messages.split_parent_id IS
  'V2-BLANDADE: otillskriven fysisk interchange-rad som den här bolagsbundna UNH-delen kommer från.';
COMMENT ON COLUMN public.inbound_email_messages.split_unh_sha256 IS
  'V2-BLANDADE: sha256 över delens egen UNH..UNT-text, som finns ordagrant i föräldern.';

CREATE FUNCTION public.gridex_ediel_split_interchange_child_v1(
  p_parent_id uuid, p_company_id uuid, p_raw_payload text, p_unh_message text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $$
DECLARE
  parent public.inbound_email_messages%ROWTYPE;
  existing public.inbound_email_messages%ROWTYPE;
  unh_hash text;
  unh_wire text;
  child_id uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'ediel_split_company_required' USING ERRCODE = '22004';
  END IF;
  IF p_parent_id IS NULL OR p_raw_payload IS NULL OR p_unh_message IS NULL OR pg_catalog.left(p_unh_message, 4) <> 'UNH+' THEN
    RAISE EXCEPTION 'ediel_split_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'ediel_split_company_unknown' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO parent FROM public.inbound_email_messages m WHERE m.id = p_parent_id FOR UPDATE;
  IF parent.id IS NULL THEN
    RAISE EXCEPTION 'ediel_split_parent_missing' USING ERRCODE = '23503';
  END IF;
  -- Only an unattributed physical interchange is split; a child is never split again.
  IF parent.company_id IS NOT NULL OR parent.split_parent_id IS NOT NULL OR parent.ai_processing_decision_id IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_split_parent_not_splittable' USING ERRCODE = '23514';
  END IF;
  -- The child carries exactly one UNH: its own, byte for byte as in the parent.
  IF pg_catalog.strpos(p_raw_payload, p_unh_message) = 0
    OR (pg_catalog.length(p_raw_payload) - pg_catalog.length(pg_catalog.replace(p_raw_payload, 'UNH+', ''))) <> 4
    OR (pg_catalog.length(p_unh_message) - pg_catalog.length(pg_catalog.replace(p_unh_message, 'UNH+', ''))) <> 4 THEN
    RAISE EXCEPTION 'ediel_split_child_single_unh_required' USING ERRCODE = '23514';
  END IF;
  -- Line breaks between segments are transport formatting, not EDIFACT data; all other bytes must match.
  unh_wire := pg_catalog.regexp_replace(p_unh_message, '[\r\n]', '', 'g');
  IF NOT (pg_catalog.strpos(pg_catalog.regexp_replace(COALESCE(parent.raw_edifact_payload, ''), '[\r\n]', '', 'g'), unh_wire) > 0
    OR pg_catalog.strpos(pg_catalog.regexp_replace(COALESCE(parent.body_text, ''), '[\r\n]', '', 'g'), unh_wire) > 0
    OR pg_catalog.strpos(pg_catalog.regexp_replace(COALESCE(parent.raw_email, ''), '[\r\n]', '', 'g'), unh_wire) > 0
    OR EXISTS (SELECT FROM public.inbound_email_attachments a
               WHERE a.inbound_email_message_id = parent.id
                 AND pg_catalog.strpos(pg_catalog.regexp_replace(COALESCE(a.raw_text, ''), '[\r\n]', '', 'g'), unh_wire) > 0)) THEN
    RAISE EXCEPTION 'ediel_split_unh_not_in_parent' USING ERRCODE = '23514';
  END IF;
  unh_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(unh_wire, 'UTF8')), 'hex');
  SELECT * INTO existing FROM public.inbound_email_messages m
   WHERE m.split_parent_id = parent.id AND m.split_unh_sha256 = unh_hash;
  IF existing.id IS NOT NULL THEN
    -- Idempotent replay: the same UNH always belongs to the same company with the same bytes.
    IF existing.company_id IS DISTINCT FROM p_company_id OR existing.raw_edifact_payload IS DISTINCT FROM p_raw_payload THEN
      RAISE EXCEPTION 'ediel_split_child_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN existing.id;
  END IF;
  INSERT INTO public.inbound_email_messages (
    company_id, mailbox_id, from_address, to_address, subject, received_at, received_at_source,
    raw_edifact_payload, environment, processing_status, match_status, match_payload,
    split_parent_id, split_unh_sha256)
  VALUES (
    p_company_id, parent.mailbox_id, parent.from_address, parent.to_address, parent.subject, parent.received_at,
    parent.received_at_source, p_raw_payload, parent.environment, 'received', 'not_checked',
    pg_catalog.jsonb_build_object('splitParentId', parent.id, 'splitUnhSha256', unh_hash),
    parent.id, unh_hash)
  RETURNING id INTO child_id;
  RETURN child_id;
END
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_split_interchange_child_v1(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_ediel_split_interchange_child_v1(uuid, uuid, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_split_interchange_child_v1(uuid, uuid, text, text) TO service_role;
