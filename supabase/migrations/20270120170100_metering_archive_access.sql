-- NY.42. A personal appointment by the company owner is the only positive
-- authority. Ordinary role and administrator fallbacks never designate a reader.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

INSERT INTO public.permissions(key,name,category,description,is_active)
VALUES ('metering.archive.read','Läsa låsta mätvärden','metering',
 'Läsa arkiverade mätvärden med angiven grund efter personligt beslut av bolagets ägare.',true)
ON CONFLICT(key) DO NOTHING;

-- This private journal is also the source of truth. No mutable grants to
-- synchronize, and a new membership cannot inherit an earlier appointment.
CREATE TABLE gridex_ediel_ack_replay.metering_archive_decisions(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 company_id uuid NOT NULL, user_id uuid NOT NULL, membership_id uuid NOT NULL,
 accepted_at timestamptz NOT NULL, owner_id uuid NOT NULL, owner_membership_id uuid NOT NULL,
 enabled boolean NOT NULL, decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(owner_id<>user_id)
);
CREATE INDEX metering_archive_latest_decision ON gridex_ediel_ack_replay.metering_archive_decisions(company_id,user_id,seq DESC);
ALTER TABLE gridex_ediel_ack_replay.metering_archive_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_archive_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_ack_replay.metering_archive_decisions FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE gridex_ediel_ack_replay.metering_archive_decisions_seq_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_decision BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_ediel_ack_replay.metering_archive_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_ediel_ack_replay.service_scope_immutable_v1();
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES ('gridex_ediel_ack_replay.metering_archive_decisions','tenant','Individual archive decisions by a verified company owner',NULL,'migration:20270120170100');

CREATE FUNCTION gridex_ediel_ack_replay.archive_member_v1(c uuid,actor uuid,require_owner boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT EXISTS (
  SELECT FROM public.company_memberships m
  JOIN public.companies tenant ON tenant.id=m.company_id
  JOIN public.user_profiles p ON p.id=m.user_id
  JOIN auth.users u ON u.id=p.id
  WHERE m.company_id=c AND m.user_id=actor AND m.is_active AND m.status='active'
   AND m.accepted_at IS NOT NULL AND m.accepted_at<=clock_timestamp()
   AND (NOT require_owner OR m.membership_role='owner')
   AND tenant.is_active AND NOT tenant.is_paused AND tenant.status IN ('active','onboarding')
   AND p.user_status='active' AND NOT p.must_change_password AND u.email_confirmed_at IS NOT NULL
   AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
   AND u.is_anonymous IS NOT TRUE
   -- Keep the staff directory's system identities out of both ends of a
   -- designation. The operational membership alone cannot override an API,
   -- portal or unrecognized role from another role assignment path.
   AND u.id NOT IN ('7e5e0000-0000-4000-8000-00000000d0a1','7e5e0000-0000-4000-8000-00000000c71a')
   AND u.raw_app_meta_data->>'system_account' IS DISTINCT FROM 'true'
   AND m.metadata->>'system_account' IS DISTINCT FROM 'true'
   AND m.membership_role IN ('owner','admin','company_admin','operations','support','member')
   AND NOT EXISTS (
     SELECT FROM (
       SELECT m.role_key AS k UNION ALL SELECT m.role
       UNION ALL SELECT r.key FROM public.roles r WHERE r.id=m.role_id
       UNION ALL SELECT unnest(ARRAY[ur.role,r.key])
         FROM public.user_roles ur LEFT JOIN public.roles r ON r.id=ur.role_id
         WHERE ur.user_id=m.user_id AND (ur.company_id=m.company_id OR ur.company_id IS NULL)
          AND ur.is_active AND ur.status='active'
     ) roles
     CROSS JOIN LATERAL (SELECT public.gridex_staff_normalize_role_v1(roles.k) AS k) normalized
     WHERE nullif(btrim(roles.k),'') IS NOT NULL AND (
       normalized.k IS NULL OR normalized.k IN ('customer','partner_api_user')
       OR (normalized.k NOT IN ('platform_admin','member','operations')
         AND coalesce(cardinality(public.gridex_staff_role_profile_v1(normalized.k)),0)=0))
   )
 )
$$;

CREATE FUNCTION gridex_ediel_ack_replay.archive_eligible_v1(c uuid,actor uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT gridex_ediel_ack_replay.archive_member_v1(c,actor,false) AND EXISTS (
  SELECT FROM public.permissions catalog WHERE catalog.key='metering.archive.read' AND catalog.is_active
   AND NOT EXISTS (
    SELECT FROM public.user_permissions d WHERE d.user_id=actor AND (d.company_id=c OR d.company_id IS NULL)
     AND d.effect='deny' AND d.is_active AND d.status='active'
     AND (d.permission_id=catalog.id OR d.permission_key=catalog.key))
   AND NOT EXISTS (
    SELECT FROM public.user_permission_overrides d WHERE d.user_id=actor AND (d.company_id=c OR d.company_id IS NULL)
     AND d.effect='deny' AND d.is_active AND d.permission_key=catalog.key
     AND (d.valid_from IS NULL OR d.valid_from<=clock_timestamp()) AND (d.valid_to IS NULL OR d.valid_to>clock_timestamp()))
   AND NOT EXISTS (
    SELECT FROM public.role_permissions d JOIN public.roles r ON r.id=d.role_id AND r.is_active
    WHERE d.effect='deny' AND (d.permission_id=catalog.id OR d.permission_key=catalog.key)
     AND (EXISTS (SELECT FROM public.user_roles u WHERE u.user_id=actor AND (u.company_id=c OR u.company_id IS NULL)
        AND u.is_active AND u.status='active' AND u.role_id=r.id)
       OR EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id=c AND m.user_id=actor
        AND (m.role_id=r.id OR m.role_key=r.key))))
 )
$$;

CREATE FUNCTION gridex_ediel_ack_replay.may_read_metering_archive_v1(c uuid,actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 IF c IS NULL OR actor IS NULL THEN RETURN false; END IF;
 -- Readers wrap this check and the read receipt in one transaction. Revoke
 -- cannot complete between the access decision and delivery of that receipt.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('metering-archive:'||c::text||':'||actor::text,0));
 RETURN gridex_ediel_ack_replay.archive_eligible_v1(c,actor) AND EXISTS (
  SELECT FROM (SELECT * FROM gridex_ediel_ack_replay.metering_archive_decisions d
   WHERE d.company_id=c AND d.user_id=actor ORDER BY d.seq DESC LIMIT 1) latest
  JOIN public.company_memberships m ON m.company_id=latest.company_id AND m.user_id=latest.user_id
   AND m.id=latest.membership_id AND m.accepted_at=latest.accepted_at
  WHERE latest.enabled
 );
END $$;

CREATE FUNCTION public.gridex_metering_archive_access_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF public.gridex_is_current_session_allowed() IS NOT TRUE
  OR gridex_ediel_ack_replay.archive_member_v1(p_company_id,actor,false) IS NOT TRUE
 THEN RAISE EXCEPTION 'metering_archive_forbidden' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('companyId',p_company_id,
  'owner',gridex_ediel_ack_replay.archive_member_v1(p_company_id,actor,true),
  'canRead',gridex_ediel_ack_replay.may_read_metering_archive_v1(p_company_id,actor));
END $$;

CREATE FUNCTION public.gridex_metering_archive_members_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); members jsonb;
BEGIN
 IF public.gridex_is_current_session_allowed() IS NOT TRUE
   OR gridex_ediel_ack_replay.archive_member_v1(p_company_id,actor,true) IS NOT TRUE
 THEN RAISE EXCEPTION 'metering_archive_owner_required' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('userId',m.user_id,'name',p.full_name,'email',u.email,
    'eligible',gridex_ediel_ack_replay.archive_eligible_v1(p_company_id,m.user_id),
    'enabled',coalesce(latest.enabled,false)) ORDER BY p.full_name,m.user_id),'[]'::jsonb)
 INTO members FROM public.company_memberships m
 JOIN public.user_profiles p ON p.id=m.user_id JOIN auth.users u ON u.id=m.user_id
 LEFT JOIN LATERAL (
   SELECT d.enabled,d.membership_id,d.accepted_at FROM gridex_ediel_ack_replay.metering_archive_decisions d
    WHERE d.company_id=m.company_id AND d.user_id=m.user_id ORDER BY d.seq DESC LIMIT 1
 ) latest ON latest.membership_id=m.id AND latest.accepted_at=m.accepted_at
 WHERE m.company_id=p_company_id AND m.user_id<>actor
   AND (latest.enabled OR gridex_ediel_ack_replay.archive_member_v1(m.company_id,m.user_id,false));
 RETURN jsonb_build_object('companyId',p_company_id,'members',members);
END $$;

CREATE FUNCTION public.gridex_set_metering_archive_access_v1(p_company_id uuid,p_user_id uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 actor uuid:=auth.uid(); owner_membership uuid; target public.company_memberships;
 prior gridex_ediel_ack_replay.metering_archive_decisions; changed boolean;
BEGIN
 IF public.gridex_is_current_session_allowed() IS NOT TRUE OR actor IS NULL OR p_user_id IS NULL OR actor=p_user_id
   OR p_enabled IS NULL OR gridex_ediel_ack_replay.archive_member_v1(p_company_id,actor,true) IS NOT TRUE
 THEN RAISE EXCEPTION 'metering_archive_owner_required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('metering-archive:'||p_company_id::text||':'||p_user_id::text,0));
 SELECT m.id INTO owner_membership FROM public.company_memberships m
  WHERE m.company_id=p_company_id AND m.user_id=actor AND m.membership_role='owner' FOR SHARE;
 SELECT * INTO target FROM public.company_memberships m WHERE m.company_id=p_company_id AND m.user_id=p_user_id FOR SHARE;
 SELECT * INTO prior FROM gridex_ediel_ack_replay.metering_archive_decisions d
  WHERE d.company_id=p_company_id AND d.user_id=p_user_id ORDER BY d.seq DESC LIMIT 1;
 IF owner_membership IS NULL OR gridex_ediel_ack_replay.archive_member_v1(p_company_id,actor,true) IS NOT TRUE
   OR (p_enabled AND gridex_ediel_ack_replay.archive_eligible_v1(p_company_id,p_user_id) IS NOT TRUE)
   OR (target.id IS NULL AND prior.seq IS NULL)
 THEN RAISE EXCEPTION 'metering_archive_forbidden' USING ERRCODE='42501'; END IF;
 changed:=CASE WHEN p_enabled THEN prior.enabled IS NOT TRUE OR prior.membership_id IS DISTINCT FROM target.id
    OR prior.accepted_at IS DISTINCT FROM target.accepted_at ELSE prior.enabled IS TRUE END;
 IF changed THEN
  INSERT INTO gridex_ediel_ack_replay.metering_archive_decisions(company_id,user_id,membership_id,accepted_at,owner_id,owner_membership_id,enabled)
  VALUES (p_company_id,p_user_id,CASE WHEN p_enabled THEN target.id ELSE prior.membership_id END,
   CASE WHEN p_enabled THEN target.accepted_at ELSE prior.accepted_at END,actor,owner_membership,p_enabled);
 END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'userId',p_user_id,'enabled',p_enabled,'changed',changed);
END $$;

REVOKE ALL ON FUNCTION gridex_ediel_ack_replay.archive_member_v1(uuid,uuid,boolean),
 gridex_ediel_ack_replay.archive_eligible_v1(uuid,uuid),
 gridex_ediel_ack_replay.may_read_metering_archive_v1(uuid,uuid),
 public.gridex_metering_archive_access_v1(uuid), public.gridex_metering_archive_members_v1(uuid),
 public.gridex_set_metering_archive_access_v1(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_metering_archive_access_v1(uuid),public.gridex_metering_archive_members_v1(uuid),
 public.gridex_set_metering_archive_access_v1(uuid,uuid,boolean) TO authenticated;
COMMIT;
