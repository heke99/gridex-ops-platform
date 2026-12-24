-- NY.68. En superadmin godkänner beviset från Edielportalen. Ägarens beslut 2026-12-24.
--
-- * Det räcker med en superadmin. Den får vara samma person som registrerade beviset.
-- * Bara en superadmin på plattformsnivå får godkänna. Rätten att attestera Ediel-test i ett bolag räcker inte längre.
-- * Allt annat är oförändrat: beviset krävs, uppgifterna jämförs med driften, ett godkänt bevis kan inte ändras,
--   och loggen visar vem som registrerade och vem som godkände. Spärren slås inte på här.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) AND (
  EXISTS(SELECT FROM public.admin_users au WHERE au.user_id=p_actor_user_id AND coalesce(au.is_active,true)
   AND public.gridex_normalize_platform_role(au.role)='super_admin')
  OR EXISTS(SELECT FROM public.user_roles ur LEFT JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=p_actor_user_id AND ur.company_id IS NULL
   AND coalesce(ur.is_active,true) AND coalesce(ur.status,'active')='active'
   AND public.gridex_normalize_platform_role(coalesce(ur.role,r.key,r.name))='super_admin'))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Godkännandet är fortfarande ett eget steg med person och tid, och bara för status Godkänd.
ALTER TABLE public.ediel_agt_readiness DROP CONSTRAINT IF EXISTS ediel_agt_readiness_two_persons_check;
ALTER TABLE public.ediel_agt_readiness DROP CONSTRAINT IF EXISTS ediel_agt_readiness_approval_check;
ALTER TABLE public.ediel_agt_readiness ADD CONSTRAINT ediel_agt_readiness_approval_check CHECK (
  (evidence_approved_by IS NULL) = (evidence_approved_at IS NULL)
  AND (evidence_approved_by IS NULL OR (portal_status = 'approved' AND evidence_registered_by IS NOT NULL)));

-- Varje ställe byts i den gällande funktionen. Antalet måste stämma, annars stannar migreringen.
DO $migration$
DECLARE
  -- Funktion, gammal text, ny text, antal ställen.
  edits CONSTANT text[][] := ARRAY[
    ARRAY['public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)',
      $old$public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'ediel_testing.attest') IS NOT TRUE$old$,
      $new$gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE$new$, '1'],
    ARRAY['public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)',
      $old$RAISE EXCEPTION 'ediel_portal_status_forbidden'$old$, $new$RAISE EXCEPTION 'ediel_portal_approval_requires_super_admin'$new$, '1'],
    ARRAY['public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)',
      $old$ IF r.evidence_registered_by=p_actor_user_id THEN RAISE EXCEPTION 'ediel_portal_approval_requires_second_person' USING ERRCODE='23514'; END IF;
$old$, '', '1'],
    ARRAY['gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb)', 'second_person_approval', 'super_admin_approval', '7'],
    ARRAY['gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb)', 'second_person_missing', 'super_admin_approval_missing', '1'],
    ARRAY['gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb)',
      'Beviset är registrerat men inte godkänt av en andra person.', 'Beviset är registrerat men inte godkänt av en superadmin.', '1'],
    ARRAY['gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb)',
      'Godkänd med bevis från två personer.', 'Godkänd med bevis, godkänt av en superadmin.', '1'],
    -- Sidan visar knappen bara för den som får godkänna.
    ARRAY['public.ediel_new_business_overview_v1(uuid)', $old$'settings',(SELECT$old$,
      $new$'mayApprove',gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),'settings',(SELECT$new$, '1']
  ];
  edit text[];
  definition text;
  found integer;
BEGIN
  FOREACH edit SLICE 1 IN ARRAY edits LOOP
    definition := pg_catalog.pg_get_functiondef(edit[1]::pg_catalog.regprocedure);
    found := (length(definition) - length(replace(definition, edit[2], ''))) / length(edit[2]);
    IF (found = 0 AND edit[3] = '') OR (edit[3] <> '' AND position(edit[3] IN definition) > 0) THEN CONTINUE; END IF;
    IF found <> edit[4]::integer THEN
      RAISE EXCEPTION 'portal_super_admin_predecessor_required' USING ERRCODE = '55000', DETAIL = edit[1] || ' ' || found::text;
    END IF;
    EXECUTE replace(definition, edit[2], edit[3]);
  END LOOP;
END
$migration$;
