-- 25.12e. After every decision about a file that never stored its values, the
-- file that applies now decides what happens to the older ones, however many
-- they are. A person always sees why hours are missing or why an older value stays.
BEGIN;
SET LOCAL lock_timeout='5s';

-- True when at least one hour of the series was stored.
CREATE FUNCTION gridex_e66_intake.stored_series_v1(own public.meter_reading_series) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM gridex_utilts_binding.metering_application_receipts r
    WHERE (r.company_id,r.source_message_id,r.transaction_id)=(own.company_id,own.source_ediel_message_id,own.source_transaction_reference))
$$;

-- A person has closed the series, so no more of its values will be stored.
CREATE FUNCTION gridex_e66_intake.closed_series_v1(own public.meter_reading_series) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM gridex_e66_intake.work w WHERE (w.company_id,w.source_id)=(own.company_id,own.source_ediel_message_id)
    AND (w.phase='closed' OR EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds d
        WHERE (d.source_id,d.transaction_id)=(w.source_id,own.source_transaction_reference) AND d.closed_at IS NOT NULL)
      OR (NOT gridex_e66_intake.stored_series_v1(own) AND EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions d
        WHERE (d.company_id,d.series_id)=(own.company_id,own.id) AND d.decision='close'))))
$$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.newer_file_closed_v1(p_series uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM public.meter_reading_series own
    CROSS JOIN LATERAL gridex_e66_intake.other_versions_v1(own) h
    WHERE own.id=p_series AND h.is_current AND gridex_e66_intake.closed_series_v1(h)
      AND coalesce(h.latest_update_date,h.registration_date)>coalesce(own.latest_update_date,own.registration_date))
$$;

-- Runs after every decision. Rejected: the nearest older version that is not
-- rejected applies. When the version that applies is closed, the nearest older
-- file that is not closed is shown to a person: its values are missing, or they
-- were stored before and still apply.
CREATE OR REPLACE FUNCTION gridex_e66_intake.release_older_series_v1(p_company uuid,p_series uuid,p_actor uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  own public.meter_reading_series;
  applies public.meter_reading_series;
  older public.meter_reading_series;
  w gridex_e66_intake.work;
BEGIN
  SELECT * INTO STRICT own FROM public.meter_reading_series s WHERE (s.company_id,s.id)=(p_company,p_series);
  IF gridex_e66_intake.rejected_series_v1(p_company,p_series) THEN
    UPDATE public.meter_reading_series s SET is_current=false WHERE (s.company_id,s.id)=(p_company,p_series) AND s.is_current;
    SELECT * INTO applies FROM gridex_e66_intake.other_versions_v1(own) h ORDER BY h.is_current DESC LIMIT 1;
    IF applies.id IS NULL THEN RETURN; END IF;
    IF NOT applies.is_current THEN
      IF applies.version_no>1 AND applies.supersedes_series_id IS NULL THEN
        INSERT INTO gridex_e66_intake.applied_older_series(series_id,company_id,rejected_series_id,actor_id)
          VALUES(applies.id,p_company,p_series,p_actor) ON CONFLICT DO NOTHING;
      END IF;
      UPDATE public.meter_reading_series s SET is_current=true WHERE (s.company_id,s.id)=(p_company,applies.id) RETURNING s.* INTO applies;
    END IF;
  ELSIF NOT gridex_e66_intake.closed_series_v1(own) THEN
    -- Only the case of a stored file was closed.
    RETURN;
  ELSIF own.is_current THEN applies:=own;
  ELSE
    SELECT * INTO applies FROM gridex_e66_intake.other_versions_v1(own) h WHERE h.is_current LIMIT 1;
    IF applies.id IS NULL THEN RETURN; END IF;
  END IF;
  IF NOT gridex_e66_intake.closed_series_v1(applies) THEN
    PERFORM gridex_e66_intake.process_again_v1(p_company,applies.id,p_actor);
    RETURN;
  END IF;
  SELECT * INTO older FROM gridex_e66_intake.other_versions_v1(applies) h
    WHERE coalesce(h.latest_update_date,h.registration_date)<coalesce(applies.latest_update_date,applies.registration_date)
      AND NOT gridex_e66_intake.closed_series_v1(h) LIMIT 1;
  IF older.id IS NULL THEN RETURN; END IF;
  SELECT x.* INTO w FROM gridex_e66_intake.work x WHERE (x.company_id,x.source_id)=(p_company,older.source_ediel_message_id);
  IF w.phase IN ('complete','points_complete') AND gridex_e66_intake.stored_series_v1(older) THEN
    PERFORM gridex_e66_intake.open_delivery_case_v1(w,'e66_older_value_applies');
  ELSE
    PERFORM gridex_e66_intake.process_again_v1(p_company,older.id,p_actor);
  END IF;
END $$;

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    -- Another attempt with the same file gives the same answer. It waits for a person.
    ('gridex_e66_intake.count_delivery_failure_v1(gridex_e66_intake.work,uuid,text)','29679a4d0392fbc53f06c92122eaf0fb',
     'SET ready_at=clock_timestamp()+interval ''1 hour'',',
     'SET ready_at=CASE WHEN code ~ ''(unsupported|several_points)'' THEN ''infinity'' ELSE clock_timestamp()+interval ''1 hour'' END,'),
    -- A series without an assignment is refused only while it still has none.
    ('gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb)','5e2effde3501504fb333d1d0cfb9b12c',
     '    IF expected IS NULL OR NOT (codes @> expected AND expected @> codes)',
     '    IF p_transaction->''issueCodes'' ?| ARRAY[''UTILTS_DGI_OBJECT_NOT_ASSIGNED'',''UTILTS_DGI_PERIOD_NOT_ASSIGNED''] THEN
      PERFORM gridex_e66_intake.require_unassigned_series_v1(p_company,(SELECT m.environment FROM public.ediel_messages m
        WHERE (m.company_id,m.id)=(p_company,p_source)),p_source,p_transaction);
    END IF;
    IF expected IS NULL OR NOT (codes @> expected AND expected @> codes)'),
    -- A closed file is not waited for, even when other series of it remain.
    ('gridex_e66_intake.newer_value_v1(uuid,text,uuid,public.meter_reading_series,text)','6cb62d7deff7d667f8ffb88c3a214687',
     'AND NOT gridex_e66_intake.rejected_series_v1(h.company_id,h.id)
        AND open.phase',
     'AND NOT gridex_e66_intake.rejected_series_v1(h.company_id,h.id) AND NOT gridex_e66_intake.closed_series_v1(h)
        AND open.phase'),
    -- Another attempt cannot give values that only the grid owner can send.
    ('public.gridex_list_stuck_e66_v1(uuid,uuid)','00e3d36b8610eca187d2bebe1efd7ee4',
     'waiting,true "canRetry"','waiting,NOT (h.reason=''e66_newer_value_missing'' AND gridex_e66_intake.newer_file_closed_v1(c.series_id)) "canRetry"'),
    ('public.gridex_list_stuck_e66_v1(uuid,uuid)',NULL,
     'coalesce(f.reason=''e66_newer_file_pending'',false),w.phase<>''complete'',',
     'coalesce(f.reason=''e66_newer_file_pending'',false),w.phase<>''complete''
        AND (coalesce(i.cause,f.reason)=''e66_newer_value_missing'' AND gridex_e66_intake.newer_file_closed_v1(q.series_id)) IS NOT TRUE,'),
    ('gridex_e66_intake.delivery_case_text_v2(gridex_e66_intake.work,text,boolean)',NULL,
     '
BEGIN
  IF p_code=''e66_waits_for_energy_sharing''',
     '
BEGIN
  IF p_code=''e66_newer_value_missing'' THEN RETURN ''En nyare fil gäller för perioden, men dess värden är inte lagrade. Begär mätvärdena igen från nätägaren.''; END IF;
  IF p_code=''e66_older_file_not_stored'' THEN RETURN ''Den nyare filen avvisades. Den här äldre filen gäller, men dess värden är inte lagrade och kan inte köras om. Begär mätvärdena igen från nätägaren.''; END IF;
  IF p_code=''e66_older_value_applies'' THEN RETURN ''En nyare fil avslutades utan att dess värden lagrades. De äldre värdena gäller tills nätägaren har skickat mätvärdena igen. Begär dem från nätägaren.''; END IF;
  IF p_code=''e66_waits_for_energy_sharing''')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_older_file_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_older_file_anchor_changed: %',item.target; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

REVOKE ALL ON FUNCTION gridex_e66_intake.stored_series_v1(public.meter_reading_series),
  gridex_e66_intake.closed_series_v1(public.meter_reading_series) FROM PUBLIC,anon,authenticated,service_role;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
