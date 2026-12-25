-- NY.42. Access ends independently of the D09 reporting boundary.
-- None of the lock or scope records stores a measurement or changes a value.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';
CREATE TABLE gridex_ediel_ack_replay.metering_permission_limits(
 company_id uuid NOT NULL,permission_id uuid NOT NULL,permission_site_id uuid NOT NULL,facility_id text,
 lifetime_end_at timestamptz,received_data_until timestamptz,assignment_until timestamptz,
 history_delivered boolean NOT NULL, PRIMARY KEY(company_id,permission_site_id)
);
CREATE TABLE gridex_ediel_ack_replay.metering_permission_data_locks(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL,permission_id uuid NOT NULL,
 permission_site_id uuid NOT NULL,facility_id text,reason text NOT NULL,locked_from timestamptz NOT NULL,
 unlocked_at timestamptz,unlock_reason text,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((unlocked_at IS NULL)=(unlock_reason IS NULL))
);
CREATE UNIQUE INDEX metering_permission_locked_once ON gridex_ediel_ack_replay.metering_permission_data_locks(company_id,permission_site_id)
 WHERE unlocked_at IS NULL;
CREATE TABLE gridex_ediel_ack_replay.metering_permission_series_scopes(
 company_id uuid NOT NULL,source_message_id uuid NOT NULL,transaction_id text NOT NULL,
 permission_id uuid NOT NULL,permission_site_id uuid NOT NULL,facility_id text NOT NULL,series_id uuid NOT NULL,grant_id uuid NOT NULL,
 PRIMARY KEY(company_id,source_message_id,transaction_id,series_id,permission_site_id,grant_id)
);
CREATE INDEX permission_scope_series ON gridex_ediel_ack_replay.metering_permission_series_scopes(company_id,series_id);
CREATE TABLE gridex_ediel_ack_replay.metering_value_permission_links(
 company_id uuid NOT NULL,source_id uuid NOT NULL,metering_value_id uuid NOT NULL,normalized_metering_value_id uuid NOT NULL,
 permission_id uuid,permission_site_id uuid,facility_id text,series_id uuid,grant_id uuid,
 UNIQUE NULLS NOT DISTINCT(company_id,source_id,permission_site_id,grant_id)
);
CREATE INDEX permission_link_value ON gridex_ediel_ack_replay.metering_value_permission_links(company_id,metering_value_id);
CREATE INDEX permission_link_normalized ON gridex_ediel_ack_replay.metering_value_permission_links(company_id,normalized_metering_value_id);
CREATE INDEX permission_link_site ON gridex_ediel_ack_replay.metering_value_permission_links(company_id,permission_site_id);
CREATE INDEX permission_link_series ON gridex_ediel_ack_replay.metering_value_permission_links(company_id,series_id);

ALTER TABLE gridex_ediel_ack_replay.metering_permission_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_permission_limits FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_permission_data_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_permission_data_locks FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_value_permission_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_value_permission_links FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_permission_series_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_ack_replay.metering_permission_series_scopes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_ack_replay.metering_permission_series_scopes,gridex_ediel_ack_replay.metering_permission_limits,gridex_ediel_ack_replay.metering_permission_data_locks,
 gridex_ediel_ack_replay.metering_value_permission_links FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 SELECT 'gridex_ediel_ack_replay.'||n,'tenant','Permission-scoped metering access records',NULL,'migration:20270120170000'
 FROM unnest(ARRAY['metering_permission_series_scopes','metering_permission_limits','metering_permission_data_locks','metering_value_permission_links']) n;

-- Replaced by the aggregate reader in the next installation step.
CREATE FUNCTION gridex_ediel_ack_replay.refresh_locked_metering_months_v1(p_company_id uuid,p_site_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path TO pg_catalog AS $$ BEGIN RETURN; END $$;

CREATE FUNCTION gridex_ediel_ack_replay.permission_site_locked_v1(p_company_id uuid,p_site_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
 SELECT NOT EXISTS (
   SELECT FROM gridex_ediel_ack_replay.metering_permission_limits d
   WHERE d.company_id=p_company_id AND d.permission_site_id=p_site_id
     AND coalesce(least(d.lifetime_end_at,d.received_data_until,d.assignment_until)>statement_timestamp(),true)
     AND NOT EXISTS (SELECT FROM gridex_ediel_ack_replay.metering_permission_data_locks l
       WHERE l.company_id=d.company_id AND l.permission_site_id=d.permission_site_id AND l.unlocked_at IS NULL)
 )
$$;

CREATE FUNCTION gridex_ediel_ack_replay.refresh_permission_site_v1(c uuid,site uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 s public.metering_permission_sites; p public.metering_permissions;
 previous gridex_ediel_ack_replay.metering_permission_data_locks;
 cutoff timestamptz; purpose_end timestamptz; lifetime timestamptz; stopped_at timestamptz; received timestamptz;
 mode text; reason text; history boolean:=false; changed boolean:=false;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('metering-lock:'||c::text||':'||site::text,0));
 SELECT * INTO previous FROM gridex_ediel_ack_replay.metering_permission_data_locks l
  WHERE l.company_id=c AND l.permission_site_id=site AND l.unlocked_at IS NULL FOR UPDATE;
 SELECT * INTO s FROM public.metering_permission_sites x WHERE x.company_id=c AND x.id=site;
 IF s.id IS NULL THEN
  DELETE FROM gridex_ediel_ack_replay.metering_permission_limits d WHERE d.company_id=c AND d.permission_site_id=site RETURNING d.permission_id,d.facility_id INTO s.metering_permission_id,s.facility_id;
  IF NOT FOUND THEN RETURN false; END IF;
  reason:='site_removed';
 ELSE
  SELECT * INTO p FROM public.metering_permissions x WHERE x.company_id=c AND x.id=s.metering_permission_id AND x.customer_id=s.customer_id;
  mode:=s.metadata->>'mode';
  -- A historical reporting interval is not a permission lifetime. Only a
  -- qualified B77 for this particular site represents completed delivery.
  IF s.permission_end_at IS NOT NULL THEN
   SELECT mode='S18' AND x->>'reason'='S18' AND x->>'endReason'='B77',coalesce(m.message_received_at,tr.applied_at)
   INTO history,received
   FROM gridex_received_sources.permission_effect_transitions_v1 tr
   JOIN public.ediel_messages m ON m.company_id=tr.company_id AND m.id=tr.source_message_id
   CROSS JOIN LATERAL jsonb_array_elements(tr.resulting_state#>'{metadata,z15,objects}') x
   WHERE tr.company_id=c AND tr.permission_id=p.id AND tr.qualified_expected_message_code='Z15'
    AND x->>'point'=s.facility_id AND x->>'reason' IN ('S17','S18')
   ORDER BY (tr.resulting_state->>'market_state_version')::bigint DESC LIMIT 1;
   history:=coalesce(history,false);
  END IF;
  lifetime:=CASE WHEN mode='S17' THEN s.end_at END;
  -- 2.16 removed the implicit erase date. NULL means no separately agreed
  -- deadline. A grant or assignment with no valid_to is open-ended.
  SELECT max(coalesce(least(a.valid_to,g.valid_to,e.stop_at),'infinity')) INTO purpose_end
  FROM public.ediel_assignment_permission_links l
  JOIN public.ediel_service_assignments a ON a.company_id=c AND a.id=l.assignment_id
  JOIN public.ediel_data_access_grants g ON g.company_id=c AND g.assignment_id=a.id AND g.permission_link_id=l.id
  LEFT JOIN LATERAL (SELECT min(v.permission_termination_at) stop_at FROM public.ediel_service_evidence v
    WHERE v.company_id=c AND v.assignment_id=a.id AND v.status='verified' AND v.kind='service_contract'
     AND v.approved_assignment_version=a.scope_basis_version AND v.permission_termination_reason IN ('B78','B79','B80','E37')) e ON true
  WHERE l.company_id=c AND l.permission_id=p.id AND a.customer_id=s.customer_id AND a.status='active'
   AND a.valid_from<=statement_timestamp() AND g.valid_from<=statement_timestamp() AND g.status='active' AND g.revoked_at IS NULL
   AND s.facility_id=ANY(a.object_ids) AND s.facility_id=ANY(g.object_ids)
   AND s.metadata->>'product'=ANY(a.product_ids) AND s.metadata->>'product'=ANY(g.product_ids)
   AND a.mode=CASE s.metadata->>'mode' WHEN 'S17' THEN 'V' WHEN 'S18' THEN 'VH' END;
  cutoff:=least(lifetime,p.data_erase_at,purpose_end);
  IF p.id IS NULL OR mode IS NULL OR mode NOT IN ('S17','S18') OR s.facility_id IS NULL THEN reason:='scope_missing';
  ELSE
   reason:=gridex_received_sources.z15c_keep_closed_reason_v1(c,p.id,s.facility_id,mode,jsonb_build_array(to_jsonb(s)),to_jsonb(p));
   IF cutoff<=statement_timestamp() THEN
    reason:=coalesce(reason,'time_limit_reached'); stopped_at:=cutoff;
   ELSIF reason IS NULL AND s.permission_end_at IS NOT NULL AND NOT history THEN
    reason:='z15v'; stopped_at:=least(received,statement_timestamp());
   ELSIF reason IS NULL AND (s.status NOT IN ('active','approved') AND NOT (history AND s.status='ended')
     OR p.status NOT IN ('active','approved','partially_approved') AND NOT (history AND p.status='ended')) THEN reason:='permission_inactive';
   ELSIF reason IS NULL AND purpose_end IS NULL THEN reason:='no_current_grant';
   END IF;
  END IF;
  INSERT INTO gridex_ediel_ack_replay.metering_permission_limits AS d
   VALUES(c,s.metering_permission_id,site,s.facility_id,lifetime,p.data_erase_at,nullif(purpose_end,'infinity'),history)
   ON CONFLICT(company_id,permission_site_id) DO UPDATE SET permission_id=excluded.permission_id,facility_id=excluded.facility_id,
    lifetime_end_at=excluded.lifetime_end_at,received_data_until=excluded.received_data_until,assignment_until=excluded.assignment_until,
    history_delivered=excluded.history_delivered WHERE d IS DISTINCT FROM excluded;
 END IF;
 IF previous.id IS NOT NULL AND reason IS NULL THEN
  UPDATE gridex_ediel_ack_replay.metering_permission_data_locks SET unlocked_at=clock_timestamp(),
   unlock_reason=CASE WHEN history THEN 'history_delivered' WHEN previous.reason='z15v' THEN 'z15c' ELSE 'scope_restored' END
   WHERE company_id=c AND id=previous.id;
  changed:=true;
 ELSIF previous.id IS NULL AND reason IS NOT NULL THEN
  INSERT INTO gridex_ediel_ack_replay.metering_permission_data_locks(company_id,permission_id,permission_site_id,facility_id,reason,locked_from)
   VALUES(c,s.metering_permission_id,site,s.facility_id,reason,coalesce(stopped_at,statement_timestamp()));
  changed:=true;
 END IF;
 IF changed THEN PERFORM gridex_ediel_ack_replay.refresh_locked_metering_months_v1(c,site); END IF;
 RETURN changed;
END $$;

CREATE FUNCTION public.gridex_refresh_metering_permission_locks_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE own uuid; changes integer:=0;
BEGIN
 IF NOT EXISTS (SELECT FROM public.companies WHERE id=p_company_id) THEN RAISE EXCEPTION 'metering_company_required'; END IF;
 FOR own IN SELECT s.id FROM public.metering_permission_sites s WHERE s.company_id=p_company_id ORDER BY s.id LOOP
  IF gridex_ediel_ack_replay.refresh_permission_site_v1(p_company_id,own) THEN changes:=changes+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('companyId',p_company_id,'changed',changes);
END $$;
REVOKE ALL ON FUNCTION public.gridex_refresh_metering_permission_locks_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_refresh_metering_permission_locks_v1(uuid) TO service_role;

-- Match only scopes recorded for the precise accepted transaction, not
-- arbitrary permissions for a point. Before a receipt the link stays unresolved.
CREATE FUNCTION gridex_ediel_ack_replay.capture_series_permissions_v1(c uuid,msg uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog AS $$
 INSERT INTO gridex_ediel_ack_replay.metering_permission_series_scopes
 SELECT a.company_id,a.source_message_id,t->>'transactionId',s.metering_permission_id,s.id,s.facility_id,r.id,g.id
 FROM gridex_ediel_ack_replay.positive_service_scope_receipts a
 JOIN public.ediel_messages m ON m.company_id=a.company_id AND m.id=a.source_message_id AND m.environment=a.environment
 CROSS JOIN LATERAL jsonb_array_elements(a.projection->'transactions') t
 CROSS JOIN LATERAL jsonb_array_elements(CASE a.projection->>'version' WHEN '1' THEN jsonb_build_array(t) WHEN '2' THEN t->'scopes' END) x
 JOIN public.meter_reading_series r ON r.company_id=a.company_id AND r.id=(t->>'seriesId')::uuid
 JOIN public.metering_permission_sites s ON s.company_id=a.company_id AND s.id=(x#>>'{site,id}')::uuid
  AND s.metering_permission_id=(x#>>'{permission,id}')::uuid AND s.facility_id=r.external_metering_point_id
  AND s.facility_id=x#>>'{site,facility_id}' AND s.metadata->>'product'=r.product_id
 JOIN public.ediel_assignment_permission_links l ON l.company_id=a.company_id AND l.permission_id=s.metering_permission_id
  AND l.assignment_id=(x#>>'{assignment,id}')::uuid
 JOIN public.ediel_data_access_grants g ON g.company_id=l.company_id AND g.id=(x#>>'{grant,id}')::uuid
  AND g.permission_link_id=l.id AND g.assignment_id=l.assignment_id
 WHERE (c IS NULL OR a.company_id=c) AND (msg IS NULL OR a.source_message_id=msg)
   AND m.direction='inbound' AND m.application_reference LIKE '23-DGI-E66-%'
 ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION gridex_ediel_ack_replay.capture_value_permissions_v1(c uuid,src uuid,msg uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 INSERT INTO gridex_ediel_ack_replay.metering_value_permission_links(company_id,source_id,metering_value_id,
  normalized_metering_value_id,permission_id,permission_site_id,facility_id,series_id,grant_id)
 SELECT v.company_id,v.id,v.metering_value_id,v.normalized_metering_value_id,b.permission_id,b.permission_site_id,b.facility_id,b.series_id,b.grant_id
 FROM public.metering_value_sources v JOIN public.ediel_messages m ON m.company_id=v.company_id AND m.id=v.source_ediel_message_id
 LEFT JOIN LATERAL (
   SELECT k.* FROM gridex_ediel_ack_replay.metering_permission_series_scopes k
   JOIN public.meter_reading_series r ON r.company_id=k.company_id AND r.id=k.series_id
   JOIN public.metering_permission_sites s ON s.company_id=k.company_id AND s.id=k.permission_site_id
   JOIN public.normalized_metering_values z ON z.company_id=v.company_id AND z.id=v.normalized_metering_value_id
    AND z.customer_id=s.customer_id AND z.period_start>=r.period_start AND z.period_end<=r.period_end
   JOIN public.metering_values raw ON raw.company_id=v.company_id AND raw.id=v.metering_value_id
    AND raw.customer_id=s.customer_id AND raw.metering_point_id=z.metering_point_id
   WHERE k.company_id=v.company_id AND k.source_message_id=v.source_ediel_message_id AND k.transaction_id=v.source_transaction_reference
 ) b ON true
 WHERE (c IS NULL OR v.company_id=c) AND (src IS NULL OR v.id=src) AND (msg IS NULL OR v.source_ediel_message_id=msg)
   AND m.direction='inbound' AND m.application_reference LIKE '23-DGI-E66-%'
 ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE row_data jsonb:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 c uuid:=(row_data->>'company_id')::uuid; target uuid:=(row_data->>'id')::uuid;
 permission uuid; assignment uuid; own uuid;
BEGIN
 CASE TG_TABLE_NAME
  WHEN 'metering_value_sources' THEN
   PERFORM gridex_ediel_ack_replay.capture_value_permissions_v1(c,target,NULL);
   RETURN NULL;
  WHEN 'positive_service_scope_receipts' THEN
   PERFORM gridex_ediel_ack_replay.capture_series_permissions_v1(c,NEW.source_message_id);
   PERFORM gridex_ediel_ack_replay.capture_value_permissions_v1(c,NULL,NEW.source_message_id);
   FOR own IN SELECT DISTINCT k.permission_site_id FROM gridex_ediel_ack_replay.metering_permission_series_scopes k
     WHERE k.company_id=c AND k.source_message_id=NEW.source_message_id ORDER BY 1
   LOOP PERFORM gridex_ediel_ack_replay.refresh_locked_metering_months_v1(c,own); END LOOP;
   RETURN NULL;
  WHEN 'metering_permission_sites' THEN
   PERFORM gridex_ediel_ack_replay.refresh_permission_site_v1(c,target);
   RETURN NULL;
  WHEN 'metering_permissions' THEN permission:=target;
  WHEN 'ediel_service_assignments' THEN assignment:=target;
  WHEN 'ediel_assignment_permission_links','permission_transitions','permission_effect_receipts' THEN permission:=(row_data->>'permission_id')::uuid;
  ELSE assignment:=(row_data->>'assignment_id')::uuid;
 END CASE;
 FOR own IN SELECT s.id FROM public.metering_permission_sites s WHERE s.company_id=c AND
  (s.metering_permission_id=permission OR EXISTS (SELECT FROM public.ediel_assignment_permission_links l
    WHERE l.company_id=c AND l.assignment_id=assignment AND l.permission_id=s.metering_permission_id))
  ORDER BY s.id
 LOOP
  -- With several grants the site can remain open while a particular
  -- transaction has lost its only grant.
  IF NOT gridex_ediel_ack_replay.refresh_permission_site_v1(c,own) AND assignment IS NOT NULL THEN
   PERFORM gridex_ediel_ack_replay.refresh_locked_metering_months_v1(c,own);
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER permission_access AFTER INSERT OR UPDATE OR DELETE ON public.metering_permission_sites
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER UPDATE OF status,data_erase_at,outbound_z18_message_id,inbound_z15_message_id ON public.metering_permissions
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT OR UPDATE OR DELETE ON public.ediel_service_assignments
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT OR UPDATE OR DELETE ON public.ediel_assignment_permission_links
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT OR UPDATE OR DELETE ON public.ediel_data_access_grants
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT OR UPDATE OR DELETE ON public.ediel_service_evidence
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT ON gridex_received_sources.permission_effect_receipts
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT ON gridex_received_sources.permission_transitions
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT ON public.metering_value_sources
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();
CREATE TRIGGER permission_access AFTER INSERT ON gridex_ediel_ack_replay.positive_service_scope_receipts
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1();

SELECT gridex_ediel_ack_replay.capture_series_permissions_v1(NULL,NULL);
SELECT gridex_ediel_ack_replay.capture_value_permissions_v1(NULL,NULL,NULL);
DO $$ DECLARE s record; BEGIN
 FOR s IN SELECT company_id,id FROM public.metering_permission_sites ORDER BY company_id,id LOOP
  PERFORM gridex_ediel_ack_replay.refresh_permission_site_v1(s.company_id,s.id);
 END LOOP;
END $$;

CREATE FUNCTION gridex_ediel_ack_replay.metering_value_readable_v1(c uuid,v uuid,kind text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE raw uuid; normalized uuid; direct uuid[]; series uuid; restricted boolean; supplier boolean;
BEGIN
 CASE kind
  WHEN 'metering_values' THEN
   SELECT m.id,ARRAY[m.source_ediel_message_id,m.source_message_id],m.permission_id IS NOT NULL INTO raw,direct,restricted
    FROM public.metering_values m WHERE m.company_id=c AND m.id=v;
  WHEN 'normalized_metering_values' THEN
   SELECT n.id,n.source_metering_value_id,ARRAY[n.source_message_id,m.source_ediel_message_id,m.source_message_id],m.permission_id IS NOT NULL
    INTO normalized,raw,direct,restricted FROM public.normalized_metering_values n
    LEFT JOIN public.metering_values m ON m.company_id=n.company_id AND m.id=n.source_metering_value_id
    WHERE n.company_id=c AND n.id=v;
  WHEN 'meter_reading_values' THEN
   SELECT s.id,ARRAY[s.source_ediel_message_id],false INTO series,direct,restricted
   FROM public.meter_reading_values r JOIN public.meter_reading_series s ON s.company_id=r.company_id AND s.id=r.series_id
   WHERE r.company_id=c AND r.id=v;
  ELSE RETURN false;
 END CASE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT restricted OR coalesce(bool_or(m.application_reference LIKE '23-DGI-E66-%'),false),
  coalesce(bool_or(m.direction='inbound' AND m.message_family='UTILTS' AND m.message_code='E66'
   AND m.application_reference IN ('23-DDQ-E66-S','23-DDQ-E66-T')),false)
 INTO restricted,supplier
 FROM (SELECT unnest(direct) id UNION ALL SELECT a.source_ediel_message_id FROM public.metering_value_sources a
  WHERE a.company_id=c AND (a.metering_value_id=raw OR a.normalized_metering_value_id=normalized)) refs
 JOIN public.ediel_messages m ON m.company_id=c AND m.id=refs.id;
 IF supplier OR NOT restricted THEN RETURN true; END IF;
 RETURN EXISTS (
  SELECT FROM (
   SELECT company_id,permission_site_id,grant_id FROM gridex_ediel_ack_replay.metering_value_permission_links
    WHERE company_id=c AND (metering_value_id=raw OR normalized_metering_value_id=normalized)
   UNION ALL
   SELECT company_id,permission_site_id,grant_id FROM gridex_ediel_ack_replay.metering_permission_series_scopes
    WHERE company_id=c AND series_id=series
  ) k
  JOIN public.ediel_data_access_grants g ON g.company_id=k.company_id AND g.id=k.grant_id
  JOIN public.ediel_service_assignments a ON a.company_id=g.company_id AND a.id=g.assignment_id
  WHERE k.company_id=c
   AND g.status='active' AND g.revoked_at IS NULL AND a.status='active'
   AND greatest(g.valid_from,a.valid_from)<=statement_timestamp()
   AND coalesce(least(g.valid_to,a.valid_to)>statement_timestamp(),true)
   AND NOT EXISTS (SELECT FROM public.ediel_service_evidence e WHERE e.company_id=c AND e.assignment_id=a.id
    AND e.kind='service_contract' AND e.status='verified' AND e.approved_assignment_version=a.scope_basis_version
    AND e.permission_termination_reason IN ('B78','B79','B80','E37') AND e.permission_termination_at<=statement_timestamp())
   AND NOT gridex_ediel_ack_replay.permission_site_locked_v1(c,k.permission_site_id)
 );
END $$;

CREATE VIEW public.metering_values_readable_v1 WITH (security_barrier=true,security_invoker=true) AS
 SELECT m.* FROM public.metering_values m WHERE gridex_ediel_ack_replay.metering_value_readable_v1(m.company_id,m.id,'metering_values');
CREATE VIEW public.normalized_metering_values_readable_v1 WITH (security_barrier=true) AS
 SELECT n.* FROM public.normalized_metering_values n WHERE gridex_ediel_ack_replay.metering_value_readable_v1(n.company_id,n.id,'normalized_metering_values');
CREATE VIEW public.meter_reading_values_readable_v1 WITH (security_barrier=true) AS
 SELECT r.*,coalesce(own.customer_id,s.attributed_customer_id,p.customer_id) customer_id
 FROM public.meter_reading_values r JOIN public.meter_reading_series s ON s.company_id=r.company_id AND s.id=r.series_id
 LEFT JOIN public.metering_points p ON p.company_id=s.company_id AND p.id=s.metering_point_id
 LEFT JOIN LATERAL (
  SELECT DISTINCT q.customer_id FROM gridex_ediel_ack_replay.metering_permission_series_scopes k
  JOIN public.metering_permission_sites q ON q.company_id=k.company_id AND q.id=k.permission_site_id
  WHERE k.company_id=s.company_id AND k.series_id=s.id
 ) own ON true
 WHERE gridex_ediel_ack_replay.metering_value_readable_v1(r.company_id,r.id,'meter_reading_values');
REVOKE ALL ON public.metering_values_readable_v1,public.normalized_metering_values_readable_v1,public.meter_reading_values_readable_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.metering_values_readable_v1,public.normalized_metering_values_readable_v1,public.meter_reading_values_readable_v1 TO service_role;
GRANT SELECT ON public.metering_values_readable_v1 TO authenticated;
REVOKE ALL ON FUNCTION gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text),
 gridex_ediel_ack_replay.permission_site_locked_v1(uuid,uuid),
 gridex_ediel_ack_replay.refresh_locked_metering_months_v1(uuid,uuid),
 gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1(),
 gridex_ediel_ack_replay.refresh_permission_site_v1(uuid,uuid),
 gridex_ediel_ack_replay.capture_series_permissions_v1(uuid,uuid),
 gridex_ediel_ack_replay.capture_value_permissions_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text) TO service_role;
-- Intersect authenticated reads with existing tenant and protected customer policies.
-- No schema usage or table privileges are granted.
GRANT EXECUTE ON FUNCTION gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text) TO authenticated;
CREATE POLICY permission_lock_read ON public.metering_values AS RESTRICTIVE FOR SELECT TO authenticated
 USING (gridex_ediel_ack_replay.metering_value_readable_v1(company_id,id,'metering_values'));
CREATE POLICY permission_lock_read ON public.normalized_metering_values AS RESTRICTIVE FOR SELECT TO authenticated
 USING (gridex_ediel_ack_replay.metering_value_readable_v1(company_id,id,'normalized_metering_values'));
CREATE POLICY permission_lock_read ON public.meter_reading_values AS RESTRICTIVE FOR SELECT TO authenticated
 USING (gridex_ediel_ack_replay.metering_value_readable_v1(company_id,id,'meter_reading_values'));
COMMIT;
