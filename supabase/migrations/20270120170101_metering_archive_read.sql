-- r4456: NY.42
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_ediel_ack_replay.metering_archive_reads(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL, actor_user_id uuid NOT NULL,
  permission_id uuid NOT NULL, permission_site_id uuid NOT NULL, facility_id text NOT NULL,
  first_day date NOT NULL, last_day date NOT NULL,
  read_basis text NOT NULL, value_count integer NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(first_day<=last_day AND value_count>=0 AND length(btrim(read_basis)) BETWEEN 1 AND 240)
);
CREATE INDEX metering_archive_read_history ON gridex_ediel_ack_replay.metering_archive_reads(company_id,permission_site_id,read_at);
ALTER TABLE gridex_ediel_ack_replay.metering_archive_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_archive_reads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_ack_replay.metering_archive_reads FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_archive_read BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_ediel_ack_replay.metering_archive_reads
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_ediel_ack_replay.service_scope_immutable_v1();
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
  VALUES ('gridex_ediel_ack_replay.metering_archive_reads','tenant','Archive access record without measurements',NULL,'migration:20270120170101');

-- Metadata only. Require a resolved customer and a current lock, including
-- deadlines that have passed before the next sweep. Exclude protected cards,
-- flagged sites and merged identities even for designated readers.
CREATE VIEW gridex_ediel_ack_replay.metering_archive_sites_v1 WITH (security_invoker=true) AS
SELECT s.company_id,s.id AS site_id,p.id AS permission_id,s.customer_id,s.facility_id,s.metering_point_id,
  jsonb_build_object('siteId',s.id,'permissionId',p.id,'facilityId',s.facility_id,
    'endAt',coalesce(s.permission_end_at,s.end_at),
    'lockedFrom',coalesce(l.locked_from,least(d.lifetime_end_at,d.received_data_until,d.assignment_until)),
    'reason',coalesce(l.reason,'time_limit_reached')) AS item
FROM gridex_ediel_ack_replay.metering_permission_limits d
JOIN public.metering_permission_sites s ON s.company_id=d.company_id AND s.id=d.permission_site_id
  AND s.metering_permission_id=d.permission_id AND s.facility_id=d.facility_id
JOIN public.metering_permissions p ON p.company_id=s.company_id AND p.id=s.metering_permission_id AND p.customer_id=s.customer_id
JOIN public.customers c ON c.company_id=s.company_id AND c.id=s.customer_id
LEFT JOIN gridex_ediel_ack_replay.metering_permission_data_locks l
  ON l.company_id=s.company_id AND l.permission_site_id=s.id AND l.permission_id=p.id
  AND l.facility_id=s.facility_id AND l.unlocked_at IS NULL
WHERE nullif(btrim(s.facility_id),'') IS NOT NULL AND p.data_erased_at IS NULL
  AND (l.locked_from<=statement_timestamp() OR least(d.lifetime_end_at,d.received_data_until,d.assignment_until)<=statement_timestamp())
  AND gridex_ediel_ack_replay.permission_site_locked_v1(s.company_id,s.id)
  AND NOT EXISTS (SELECT FROM gridex_protected_customers.person_v1(true) h
    WHERE h.company_id=s.company_id AND h.customer_id=s.customer_id);
REVOKE ALL ON gridex_ediel_ack_replay.metering_archive_sites_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_list_metering_archive_v1(p_company_id uuid,p_after_site_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.gridex_is_current_session_allowed() IS NOT TRUE
    OR gridex_ediel_ack_replay.may_read_metering_archive_v1(p_company_id,auth.uid()) IS NOT TRUE
  THEN RAISE EXCEPTION 'metering_archive_forbidden' USING ERRCODE='42501'; END IF;
  WITH candidates AS MATERIALIZED (
    SELECT s.site_id,s.item FROM gridex_ediel_ack_replay.metering_archive_sites_v1 s
    WHERE s.company_id=p_company_id AND (p_after_site_id IS NULL OR s.site_id>p_after_site_id)
    ORDER BY s.site_id LIMIT 101
  ), page AS (SELECT * FROM candidates ORDER BY site_id LIMIT 100)
  SELECT jsonb_build_object('companyId',p_company_id,'items',coalesce(jsonb_agg(item ORDER BY site_id),'[]'::jsonb),
    'nextSiteId',CASE WHEN (SELECT count(*) FROM candidates)>100 THEN (array_agg(site_id ORDER BY site_id DESC))[1] END)
  INTO result FROM page;
  RETURN result;
END $$;

CREATE FUNCTION public.gridex_read_metering_archive_v1(
  p_company_id uuid,p_permission_id uuid,p_site_id uuid,p_from date,p_to date,p_basis text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
  actor uuid:=auth.uid();
  site gridex_ediel_ack_replay.metering_archive_sites_v1%ROWTYPE;
  entries jsonb;
  earliest date;
  n_rows integer;
BEGIN
  IF actor IS NULL OR public.gridex_is_current_session_allowed() IS NOT TRUE
    OR gridex_ediel_ack_replay.may_read_metering_archive_v1(p_company_id,actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'metering_archive_forbidden' USING ERRCODE='42501'; END IF;
  IF p_permission_id IS NULL OR p_site_id IS NULL OR p_from IS NULL OR p_to IS NULL
    OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<p_from
    OR p_basis IS NULL OR length(p_basis)>240 OR p_basis !~ '[[:alpha:]]'
    OR p_basis ~ '[[:cntrl:]]|[0-9][[:space:]]*[,.][[:space:]]*[0-9]'
    OR p_basis ~* '[kmg][[:space:]]*w[[:space:]]*h|\mw[[:space:]]*h\M|watt'
  THEN RAISE EXCEPTION 'metering_archive_request_invalid' USING ERRCODE='22023'; END IF;

  -- Serialize against the site transition, including a concurrent reopening.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('metering-lock:'||p_company_id||':'||p_site_id,0));
  SELECT s.* INTO site FROM gridex_ediel_ack_replay.metering_archive_sites_v1 s
    WHERE s.company_id=p_company_id AND s.permission_id=p_permission_id AND s.site_id=p_site_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'metering_archive_unavailable' USING ERRCODE='42501'; END IF;

  -- The source link, not a match on facility alone, establishes the original
  -- permission. Several source links must not duplicate a single interval.
  WITH chosen AS MATERIALIZED (
    SELECT n.id,n.period_start,n.period_end,n.quantity_kwh,n.direction,n.revision_status
    FROM public.normalized_metering_values n
    JOIN public.metering_points m ON m.company_id=n.company_id AND m.id=n.metering_point_id
      AND m.customer_id=site.customer_id AND m.metering_point_id=site.facility_id
    WHERE n.company_id=p_company_id AND n.customer_id=site.customer_id
      AND (site.metering_point_id IS NULL OR site.metering_point_id=n.metering_point_id)
      AND (n.facility_id IS NULL OR n.facility_id=site.facility_id)
      AND n.period_start>=p_from::timestamp AT TIME ZONE 'Europe/Stockholm'
      AND n.period_end<=(p_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm'
      AND EXISTS (
        SELECT FROM gridex_ediel_ack_replay.metering_value_permission_links k
        JOIN public.metering_value_sources v ON v.company_id=k.company_id AND v.id=k.source_id
          AND v.metering_value_id=k.metering_value_id AND v.normalized_metering_value_id=k.normalized_metering_value_id
        JOIN public.ediel_messages msg ON msg.company_id=k.company_id AND msg.id=v.source_ediel_message_id
          AND msg.direction='inbound' AND msg.message_family='UTILTS' AND msg.message_code='E66'
          AND msg.application_reference LIKE '23-DGI-E66-%'
        JOIN public.metering_values raw ON raw.company_id=k.company_id AND raw.id=k.metering_value_id
          AND raw.metering_point_id=n.metering_point_id AND raw.customer_id=site.customer_id
        WHERE k.company_id=p_company_id AND k.permission_site_id=site.site_id AND k.permission_id=site.permission_id
          AND k.facility_id=site.facility_id AND k.normalized_metering_value_id=n.id AND k.metering_value_id=n.source_metering_value_id)
      AND gridex_ediel_ack_replay.metering_value_readable_v1(n.company_id,n.id,'normalized_metering_values') IS FALSE
    ORDER BY n.period_start,n.id LIMIT 4001
  ), retention AS MATERIALIZED (
    SELECT r.period_start,r.period_end,r.earliest_erasure_day
    FROM public.gridex_metering_retention_periods_v1(p_company_id,current_date,ARRAY[site.facility_id],false) r
    WHERE r.facility_id=site.facility_id AND site.permission_id=ANY(r.permission_ids)
  )
  SELECT count(*)::integer, coalesce(jsonb_agg(jsonb_build_object(
    'start',v.period_start,'end',v.period_end,'kwh',trim_scale(v.quantity_kwh)::text,
    'direction',v.direction,'revisionStatus',v.revision_status) ORDER BY v.period_start,v.id),'[]'::jsonb),
    CASE WHEN bool_and(d.earliest IS NOT NULL) THEN max(d.earliest) END
  INTO n_rows,entries,earliest FROM chosen v
  LEFT JOIN LATERAL (
    SELECT CASE WHEN bool_and(r.earliest_erasure_day IS NOT NULL) THEN max(r.earliest_erasure_day) END AS earliest
    FROM retention r WHERE r.period_start<=v.period_start AND r.period_end>=v.period_end
  ) d ON true;
  IF n_rows>4000 THEN RAISE EXCEPTION 'metering_archive_period_too_large' USING ERRCODE='22023'; END IF;

  INSERT INTO gridex_ediel_ack_replay.metering_archive_reads(
    company_id,actor_user_id,permission_id,permission_site_id,facility_id,first_day,last_day,read_basis,value_count)
  VALUES(p_company_id,actor,site.permission_id,site.site_id,site.facility_id,p_from,p_to,btrim(p_basis),n_rows);
  IF NOT FOUND THEN RAISE EXCEPTION 'metering_archive_unavailable' USING ERRCODE='42501'; END IF;
  RETURN site.item||jsonb_build_object('companyId',p_company_id,'earliestErasureDay',earliest,'rows',entries);
END $$;

REVOKE ALL ON FUNCTION public.gridex_list_metering_archive_v1(uuid,uuid),
  public.gridex_read_metering_archive_v1(uuid,uuid,uuid,date,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_list_metering_archive_v1(uuid,uuid),
  public.gridex_read_metering_archive_v1(uuid,uuid,uuid,date,date,text) TO authenticated;
COMMIT;
