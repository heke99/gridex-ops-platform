-- NY.59 / R5.17 / PB.01 / NY.62 / PM.01: a received Z04D is itself the ground for
-- receiving a customer's fed-in energy. The duty follows from supplying the consumption
-- facility in field 319. The company's setting for new production contracts, the size of
-- the facility and the energy product are therefore never read here. What cannot be
-- settled is held for a person and never answered with a rejection.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

ALTER TABLE gridex_received_sources.regulated_supply_ground_versions
 ADD COLUMN ground_kind text DEFAULT 'reviewed' NOT NULL,
 ADD COLUMN source_message_id uuid,
 ADD COLUMN consumption_metering_point_id uuid,
 ALTER COLUMN bilateral_agreement_id DROP NOT NULL,
 ALTER COLUMN approved_by DROP NOT NULL,
 ADD CONSTRAINT regulated_supply_ground_versions_kind_check CHECK (
  ground_kind = 'reviewed' AND bilateral_agreement_id IS NOT NULL AND approved_by IS NOT NULL
   AND source_message_id IS NULL AND consumption_metering_point_id IS NULL
  OR ground_kind = 'received_z04d' AND process = 'production_receipt_obligation' AND bilateral_agreement_id IS NULL AND approved_by IS NULL
   AND source_message_id IS NOT NULL AND consumption_metering_point_id IS NOT NULL),
 ADD CONSTRAINT regulated_supply_ground_versions_company_message_fk FOREIGN KEY (company_id, source_message_id) REFERENCES public.ediel_messages(company_id, id),
 ADD CONSTRAINT regulated_supply_ground_versions_company_consumption_point_fk FOREIGN KEY (company_id, consumption_metering_point_id) REFERENCES public.metering_points(company_id, id);
COMMENT ON COLUMN gridex_received_sources.regulated_supply_ground_versions.ground_kind IS 'reviewed: an archived original approved by a separate person. received_z04d: the network company''s own Z04D, which needs neither agreement nor approval.';
COMMENT ON COLUMN gridex_received_sources.regulated_supply_ground_versions.consumption_metering_point_id IS 'The same company''s consumption point named by field 319 of the received Z04D.';
CREATE INDEX regulated_supply_ground_versions_company_message_idx ON gridex_received_sources.regulated_supply_ground_versions USING btree (company_id, source_message_id) WHERE (source_message_id IS NOT NULL);
CREATE INDEX regulated_supply_ground_versions_company_consumption_point_idx ON gridex_received_sources.regulated_supply_ground_versions USING btree (company_id, consumption_metering_point_id) WHERE (consumption_metering_point_id IS NOT NULL);

-- The register count is left out because the message readers count it differently.
CREATE FUNCTION gridex_regulated_supply.received_object_hash_v1(message uuid, source_hash text, own jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('sourceMessageId',message,'sourceHash',source_hash,'object',own-'registerCount')::text,'UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.received_object_hash_v1(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- The received original, unchanged, still names this point, start, area and field 319. That both facilities belong to
-- the same customer is settled at the reception: a later change of owner must not take the basis from delivered time.
CREATE FUNCTION gridex_regulated_supply.received_ground_current_v1(ground uuid, company uuid, point uuid, effective timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
 SELECT EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions g
  JOIN public.ediel_messages m ON m.id=g.source_message_id AND m.company_id=g.company_id AND m.environment=g.environment AND m.direction='inbound'
  JOIN public.metering_points mp ON mp.id=point AND mp.company_id=g.company_id AND mp.grid_area_code=g.grid_area_code
  JOIN public.metering_points cp ON cp.id=g.consumption_metering_point_id AND cp.company_id=g.company_id
  CROSS JOIN LATERAL (SELECT gridex_received_sources.normal_switch_wire_v1(m.raw_payload) wire) w
  CROSS JOIN LATERAL jsonb_array_elements(w.wire->'objects') o
  WHERE g.id=ground AND g.company_id=company AND g.ground_kind='received_z04d' AND g.revoked_at IS NULL AND g.valid_from=effective
   AND g.source_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND w.wire->>'code'='Z04' AND mp.grid_owner_ediel_id=w.wire->>'sender'
   AND o->>'reason'='Z70' AND o->>'point'=mp.ediel_metering_point_id AND o->>'gridArea'=g.grid_area_code
   -- One ground belongs to one facility, also when the message names several.
   AND right(g.registry_version,64)=gridex_regulated_supply.received_object_hash_v1(m.id,g.source_sha256,o)
   AND gridex_received_sources.permission_time_v1(o->>'start')=effective
   AND public.gridex_normalize_metering_point_id(o->>'consumptionPoint')=cp.normalized_metering_point_id
   AND coalesce(mp.product_direction,mp.measurement_type)='production' AND coalesce(cp.product_direction,cp.measurement_type)='consumption')
$$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.received_ground_current_v1(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- The sender changes the answer's queue row first and the task after it. Everyone else takes them in the same order,
-- so an answer that fails right now is seen here, and nobody waits in a ring.
CREATE FUNCTION gridex_regulated_supply.lock_reception_answer_v1(p_company_id uuid, p_source_message_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions g WHERE g.company_id=p_company_id AND g.source_message_id=p_source_message_id AND g.ground_kind='received_z04d') THEN RETURN;END IF;
 PERFORM x.id FROM public.ediel_outbox x JOIN public.ediel_messages a ON a.id=x.ediel_message_id AND a.company_id=x.company_id
  WHERE a.company_id=p_company_id AND a.related_message_id=p_source_message_id AND a.direction='outbound' AND a.message_family='APERAK' ORDER BY x.id FOR SHARE OF x;
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.lock_reception_answer_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The day's task is done when every facility in the message is received and the
-- positive answer is on its way. A missing or uncertain answer keeps it open.
CREATE FUNCTION gridex_regulated_supply.settle_reception_task_v1(p_company_id uuid, p_source_message_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE wire jsonb;received int;
BEGIN
 SELECT count(*) INTO received FROM gridex_received_sources.regulated_supply_ground_versions g
  WHERE g.company_id=p_company_id AND g.source_message_id=p_source_message_id AND g.ground_kind='received_z04d' AND g.revoked_at IS NULL;
 IF received=0 THEN RETURN;END IF;
 PERFORM gridex_regulated_supply.lock_reception_answer_v1(p_company_id,p_source_message_id);
 -- The facilities are received together, so nothing waits any longer. A refused one never will be received.
 UPDATE public.customer_operation_tasks t SET metadata=t.metadata-'productionWaiting' WHERE t.company_id=p_company_id AND t.metadata->>'lastResortTaskKey'='notice:'||p_source_message_id AND t.metadata ? 'productionWaiting';
 SELECT gridex_received_sources.normal_switch_wire_v1(m.raw_payload) INTO wire FROM public.ediel_messages m WHERE m.id=p_source_message_id AND m.company_id=p_company_id;
 IF received IS DISTINCT FROM jsonb_array_length(wire->'objects') THEN RETURN;END IF;
 IF NOT EXISTS(SELECT FROM public.ediel_messages a WHERE a.company_id=p_company_id AND a.related_message_id=p_source_message_id AND a.direction='outbound' AND a.message_family='APERAK')
  OR EXISTS(SELECT FROM public.ediel_messages a WHERE a.company_id=p_company_id AND a.related_message_id=p_source_message_id AND a.direction='outbound' AND a.message_family='APERAK'
   AND (a.ack_outcome IS DISTINCT FROM 'positive' OR NOT EXISTS(SELECT FROM public.ediel_outbox x WHERE x.company_id=a.company_id AND x.ediel_message_id=a.id AND x.status IN('prepared','queued','sending','sent')))) THEN RETURN;END IF;
 UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),metadata=t.metadata||jsonb_build_object('closedBy','production_receipt','closedAt',now())
  WHERE t.company_id=p_company_id AND t.metadata->>'lastResortTaskKey'='notice:'||p_source_message_id AND t.status IN('open','in_progress','blocked','action_required')
   -- An open task that the system has closed was opened by a person, who then also closes it.
   AND NOT t.metadata ? 'closedBy';
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.settle_reception_task_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- A closed task may not hide an answer that never left. A task that the system closed opens again; one that a person
-- closed or changed stays as it is, and the minute sweep of the answer deadlines warns about both.
CREATE FUNCTION gridex_regulated_supply.follow_reception_answer_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE source_id uuid;
BEGIN
 SELECT a.related_message_id INTO source_id FROM public.ediel_messages a WHERE a.id=new.ediel_message_id AND a.company_id=new.company_id AND a.direction='outbound' AND a.message_family='APERAK';
 IF source_id IS NULL OR NOT EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions g WHERE g.company_id=new.company_id AND g.source_message_id=source_id AND g.ground_kind='received_z04d') THEN RETURN NULL;END IF;
 IF new.status IN('prepared','queued','sending','sent') THEN
  PERFORM gridex_regulated_supply.settle_reception_task_v1(new.company_id,source_id);
 ELSE
  UPDATE public.customer_operation_tasks t SET status='open',resolved_at=NULL,updated_at=now(),metadata=t.metadata-'closedBy'-'closedAt'||jsonb_build_object('reopenedBy','answer_not_sent')
   WHERE t.company_id=new.company_id AND t.metadata->>'lastResortTaskKey'='notice:'||source_id AND t.status='done' AND t.metadata->>'closedBy'='production_receipt' AND t.resolved_at=(t.metadata->>'closedAt')::timestamptz;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.follow_reception_answer_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ediel_outbox_reception_answer AFTER UPDATE OF status ON public.ediel_outbox
 FOR EACH ROW WHEN (new.message_family='APERAK' AND new.status IS DISTINCT FROM old.status) EXECUTE FUNCTION gridex_regulated_supply.follow_reception_answer_v1();

-- One facility of a received Z04D. Every check comes before the first write, so a
-- held facility leaves nothing behind. The caller has qualified the actor, the
-- canonical decision and the company's own legal actor.
CREATE FUNCTION gridex_regulated_supply.receive_production_v1(p_company_id uuid, p_source_message_id uuid, p_actor_user_id uuid, p_scope jsonb, p_legal_actor_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE m public.ediel_messages%rowtype;wire jsonb;own jsonb;tokens jsonb;t jsonb;it jsonb;basis jsonb;characteristic text;products text[]:=ARRAY[]::text[];
 consumption public.metering_points%rowtype;point public.metering_points%rowtype;site public.customer_sites%rowtype;customer public.customers%rowtype;
 supply uuid;dso uuid;ids uuid[];network uuid;ground uuid;period uuid:=gen_random_uuid();event_at timestamptz;start_day date;sender text;area text;reference text;own_id text;source_hash text;next_line int;is_new_site bool;is_new_point bool;
BEGIN
 PERFORM gridex_regulated_supply.lock_graph_v1();
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id AND direction='inbound' AND message_family='PRODAT' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_receipt_message_not_in_company' USING ERRCODE='42501';END IF;
 IF p_actor_user_id IS NULL OR p_legal_actor_id IS NULL THEN RAISE EXCEPTION 'production_receipt_actor_required' USING ERRCODE='42501';END IF;
 wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,p_scope);own:=wire#>'{objects,0}';
 IF wire->>'code' IS DISTINCT FROM 'Z04' OR own->>'reason' IS DISTINCT FROM 'Z70' THEN RAISE EXCEPTION 'production_receipt_z04d_required';END IF;
 sender:=wire->>'sender';area:=own->>'gridArea';own_id:=own->>'point';reference:=public.gridex_normalize_metering_point_id(own->>'consumptionPoint');
 event_at:=gridex_received_sources.permission_time_v1(own->>'start');start_day:=gridex_received_sources.permission_date_v1(own->>'start');
 source_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');

 -- Field 242 and the address belong to this facility's own lines only.
 tokens:=gridex_received_sources.closure_wire_tokens_v2(m.raw_payload);
 SELECT min((x->>'index')::int) INTO next_line FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='LIN'
  AND (x->>'index')::int>(SELECT max((r->>'segmentIndex')::int) FROM jsonb_array_elements(p_scope->'registers')r);
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>=(p_scope#>>'{registers,0,segmentIndex}')::int AND (next_line IS NULL OR (x->>'index')::int<next_line) ORDER BY (x->>'index')::int LOOP
  IF t->>'tag'='CCI' THEN characteristic:=t#>>'{elements,2,0}';
  ELSIF t->>'tag'='CAV' AND characteristic='Z14' AND nullif(btrim(t#>>'{elements,1,3}'),'') IS NOT NULL THEN products:=array_append(products,btrim(t#>>'{elements,1,3}'));
  ELSIF t->>'tag'='NAD' AND t#>>'{elements,1,0}'='IT' AND it IS NULL THEN it:=t->'elements';END IF;
 END LOOP;
 IF NOT products<@ARRAY['L633Q','L634Q','L635Q','L636Q','L637Q','L638Q','L641Q','L642Q','L651Q','L652Q'] THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_energy_type_contradicts');END IF;
 IF event_at IS NULL OR start_day IS NULL THEN RETURN jsonb_build_object('received',false,'reason','supply_effective_time_unavailable');END IF;

 -- Field 319 is this company's own consumption facility, supplied on the start day.
 -- A contract is not required: assigned and last-resort supply count as well.
 IF reference IS NULL THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_consumption_reference_missing');END IF;
 SELECT * INTO consumption FROM public.metering_points p WHERE p.company_id=m.company_id AND p.normalized_metering_point_id=reference;
 IF NOT FOUND OR consumption.customer_id IS NULL THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_consumption_unknown');END IF;
 IF coalesce(consumption.product_direction,consumption.measurement_type) IS DISTINCT FROM 'consumption' THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_reference_not_consumption');END IF;
 IF public.gridex_normalize_metering_point_id(own_id)=reference THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_own_id_required');END IF;
 SELECT * INTO customer FROM public.customers c WHERE c.id=consumption.customer_id AND c.company_id=m.company_id;
 IF NOT FOUND OR (m.customer_id IS NOT NULL AND m.customer_id<>customer.id)
  OR public.gridex_swedish_legal_identity_v1(customer.org_number,customer.personal_number,start_day) IS NULL
  OR public.gridex_swedish_legal_identity_v1(customer.org_number,customer.personal_number,start_day) IS DISTINCT FROM
   public.gridex_normalize_swedish_identity(own->>'customerIdentity',CASE WHEN nullif(btrim(customer.org_number),'') IS NOT NULL THEN 'organization' ELSE 'person' END,start_day)
  THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_other_customer');END IF;
 SELECT p.id INTO supply FROM public.customer_supply_periods p WHERE p.company_id=m.company_id AND p.metering_point_id=consumption.id AND p.customer_id=customer.id
  AND p.status IN('active','confirmed_by_grid_owner','ending') AND p.start_date<=start_day AND (p.end_date IS NULL OR p.end_date>start_day) ORDER BY p.start_date DESC,p.id LIMIT 1;
 IF supply IS NULL THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_no_consumption_supply');END IF;

 -- The sender is a verified network company, and the one the consumption facility belongs to.
 basis:=gridex_network_registry_sources.network_for_company_v1(m.company_id,sender,m.environment);
 IF basis->>'status' IS DISTINCT FROM 'authorized' OR basis#>>'{basis,companyId}' IS DISTINCT FROM m.company_id::text OR basis#>>'{basis,environment}' IS DISTINCT FROM m.environment
  OR basis#>>'{basis,networkEdielId}' IS DISTINCT FROM sender THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_network_unverified');END IF;
 SELECT array_agg(DISTINCT ai.actor_id) INTO ids FROM public.platform_actor_identifiers ai WHERE lower(ai.identifier_type) IN('edielid','ediel_id') AND ai.identifier_value=sender AND ai.is_verified
  AND (ai.valid_from IS NULL OR ai.valid_from<=(m.message_received_at AT TIME ZONE 'Etc/GMT-1')::date) AND (ai.valid_to IS NULL OR (m.message_received_at AT TIME ZONE 'Etc/GMT-1')::date<=ai.valid_to);
 IF coalesce(cardinality(ids),0)<>1 THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_network_unverified');END IF;dso:=ids[1];
 IF area IS NULL OR consumption.grid_area_code IS DISTINCT FROM area
  OR coalesce(consumption.grid_owner_ediel_id,(SELECT o.ediel_id FROM public.grid_owners o WHERE o.id=consumption.grid_owner_id AND o.company_id=m.company_id)) IS DISTINCT FROM sender
  THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_network_mismatch');END IF;

 -- Fed-in energy is its own facility. Rows that already exist must be that facility.
 SELECT * INTO point FROM public.metering_points p WHERE p.company_id=m.company_id
  AND (p.ediel_metering_point_id=own_id OR p.normalized_metering_point_id=public.gridex_normalize_metering_point_id(own_id)) ORDER BY (p.ediel_metering_point_id=own_id) DESC NULLS LAST,p.id LIMIT 1 FOR UPDATE;
 is_new_point:=NOT FOUND;
 IF NOT is_new_point AND ((SELECT count(*) FROM public.metering_points p WHERE p.company_id=m.company_id AND (p.ediel_metering_point_id=own_id OR p.normalized_metering_point_id=public.gridex_normalize_metering_point_id(own_id)))<>1
  OR point.customer_id IS DISTINCT FROM customer.id OR coalesce(point.product_direction,point.measurement_type) IS DISTINCT FROM 'production'
  OR (point.ediel_metering_point_id IS NOT NULL AND point.ediel_metering_point_id<>own_id) OR (point.grid_area_code IS NOT NULL AND point.grid_area_code<>area) OR (point.grid_owner_ediel_id IS NOT NULL AND point.grid_owner_ediel_id<>sender)
  OR public.gridex_normalize_metering_point_id(point.consumption_point_reference)<>reference OR (m.metering_point_id IS NOT NULL AND m.metering_point_id<>point.id))
  THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_own_point_conflict');END IF;
 IF NOT is_new_point AND EXISTS(SELECT FROM public.customer_supply_periods p WHERE p.company_id=m.company_id AND p.metering_point_id=point.id AND p.status NOT IN('cancelled','ended') AND (p.end_date IS NULL OR p.end_date>start_day))
  THEN RETURN jsonb_build_object('received',false,'reason','regulated_supply_conflicting_period');END IF;
 SELECT * INTO site FROM public.customer_sites s WHERE s.company_id=m.company_id AND CASE WHEN is_new_point THEN s.normalized_facility_id=public.gridex_normalize_facility_id(own_id) ELSE s.id=point.site_id END FOR UPDATE;
 is_new_site:=NOT FOUND;
 -- A registered point states its own direction. The type of its site decides only when the point is new.
 IF NOT is_new_site AND (site.customer_id IS DISTINCT FROM customer.id OR is_new_point AND site.site_type IS DISTINCT FROM 'production') OR is_new_site AND NOT is_new_point
  THEN RETURN jsonb_build_object('received',false,'reason','production_receipt_own_point_conflict');END IF;

 SELECT array_agg(o.id) INTO ids FROM public.grid_owners o WHERE o.company_id=m.company_id AND o.ediel_id=sender AND o.is_active;
 network:=CASE WHEN cardinality(ids)=1 THEN ids[1] END;
 IF is_new_site THEN
  INSERT INTO public.customer_sites(company_id,customer_id,site_name,facility_id,site_type,status,grid_owner_id,grid_area_code,grid_owner_ediel_id,street,postal_code,city,country,move_in_date,created_by,updated_by)
  VALUES(m.company_id,customer.id,'Ediel '||own_id,own_id,'production','active',network,area,sender,
   nullif(array_to_string(ARRAY(SELECT btrim(v#>>'{}') FROM jsonb_array_elements(it->5) WITH ORDINALITY a(v,ord) WHERE ord<=3 AND btrim(v#>>'{}')<>''),E'\n'),''),
   nullif(it#>>'{8,0}',''),nullif(it#>>'{6,0}',''),coalesce(nullif(it#>>'{9,0}',''),'SE'),start_day,p_actor_user_id,p_actor_user_id) RETURNING * INTO site;
 END IF;
 IF is_new_point THEN
  INSERT INTO public.metering_points(company_id,customer_id,site_id,meter_point_id,metering_point_id,site_facility_id,ediel_metering_point_id,status,measurement_type,metering_type,product_direction,grid_owner_id,grid_area_code,grid_owner_ediel_id,consumption_point_reference,start_date,created_by,updated_by)
  VALUES(m.company_id,customer.id,site.id,own_id,own_id,own_id,own_id,'active','production','production','production',network,area,sender,own->>'consumptionPoint',start_day,p_actor_user_id,p_actor_user_id) RETURNING * INTO point;
 ELSIF point.ediel_metering_point_id IS NULL OR point.grid_area_code IS NULL OR point.grid_owner_ediel_id IS NULL OR point.product_direction IS NULL OR point.consumption_point_reference IS NULL OR point.consumption_metering_point_id IS NULL THEN
  -- Only what is still empty is filled in; a stored value is never replaced.
  UPDATE public.metering_points p SET ediel_metering_point_id=own_id,grid_area_code=area,grid_owner_ediel_id=sender,product_direction='production',
   consumption_point_reference=coalesce(p.consumption_point_reference,own->>'consumptionPoint'),updated_at=now(),updated_by=p_actor_user_id WHERE p.id=point.id AND p.company_id=m.company_id RETURNING * INTO point;
 END IF;
 INSERT INTO gridex_received_sources.regulated_supply_ground_versions(company_id,environment,legal_actor_id,dso_actor_id,grid_area_code,process,ground_kind,source_message_id,consumption_metering_point_id,consumption_supply_period_id,
  source_reference,source_sha256,legal_decision_reference,registry_version,approved_at,valid_from)
 VALUES(m.company_id,m.environment,p_legal_actor_id,dso,area,'production_receipt_obligation','received_z04d',m.id,consumption.id,supply,
  'PRODAT:Z04:D:'||(own->>'li'),source_hash,'NY.59 NY.62','received_z04d:'||m.id||':'||gridex_regulated_supply.received_object_hash_v1(m.id,source_hash,own),now(),event_at) RETURNING id INTO ground;
 IF gridex_regulated_supply.received_ground_current_v1(ground,m.company_id,point.id,event_at) IS NOT TRUE THEN RAISE EXCEPTION 'production_receipt_postwrite_ground_unqualified';END IF;
 -- The letter to the customer and other followers read this event. It carries ids only.
 PERFORM public.gridex_publish_domain_event_v1(jsonb_build_object('company_id',m.company_id,'event_type','production_receipt.registered','aggregate_type','customer_supply_period','aggregate_id',period,
  'subject_customer_id',customer.id,'actor_user_id',p_actor_user_id,'source','inbound_z04d','idempotency_key','production_receipt.registered:'||period,
  'payload',jsonb_build_object('company_id',m.company_id,'customer_id',customer.id,'metering_point_id',point.id,'supply_period_id',period,'start_date',start_day,'start_at',event_at,
   'consumption_metering_point_id',consumption.id,'consumption_point_reference',own->>'consumptionPoint','has_production_contract',EXISTS(SELECT FROM public.customer_contracts c WHERE c.company_id=m.company_id AND c.customer_id=customer.id
    AND c.energy_direction='production' AND c.status IN('signed','active') AND (c.metering_point_id IS NULL OR c.metering_point_id=point.id) AND (coalesce(c.site_id,c.customer_site_id) IS NULL OR coalesce(c.site_id,c.customer_site_id)=site.id)))));
 -- The last facility of an answered message closes its task. In the first run no answer exists yet.
 PERFORM gridex_regulated_supply.settle_reception_task_v1(m.company_id,m.id);
 RETURN jsonb_build_object('received',true,'plan',jsonb_build_object('kind','regulated','periodId',period,'pointId',point.id,'customerId',customer.id,'eventAt',event_at,'groundId',ground,'object',own));
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.receive_production_v1(uuid, uuid, uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- A message keeps one immutable receipt of what it started, so a facility left out of it could
-- never be received later. The facilities of one Z04D are therefore received together. The trial
-- run writes nothing: it is always rolled back. NULL means that the message is not such a one, {} that
-- nothing waits.
CREATE FUNCTION gridex_regulated_supply.waiting_production_objects_v1(p_company_id uuid, p_source_message_id uuid, p_actor_user_id uuid, p_application jsonb, p_source_cohort uuid[], p_canonical_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE wire jsonb;entry jsonb;scope jsonb;result jsonb;waiting jsonb:='{}';held boolean:=false;
BEGIN
 IF jsonb_array_length(p_application->'objects')<2 THEN RETURN NULL;END IF;
 SELECT gridex_received_sources.normal_switch_wire_v1(m.raw_payload) INTO wire FROM public.ediel_messages m WHERE m.id=p_source_message_id AND m.company_id=p_company_id;
 IF wire->>'code' IS DISTINCT FROM 'Z04' OR EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE o->>'reason' IS DISTINCT FROM 'Z70') THEN RETURN NULL;END IF;
 BEGIN
  FOR entry IN SELECT o FROM jsonb_array_elements(p_application->'objects') o ORDER BY (o#>>'{registers,0,segmentIndex}')::integer LOOP
   scope:=entry-'applicationDecision'-'reasonCodes';
   -- A refused or ambiguous object can never be received and holds nobody else back.
   CONTINUE WHEN gridex_received_sources.prodat_application_object_accepted_v1(p_company_id,p_source_message_id,p_canonical_id,scope) IS NOT TRUE
    OR (SELECT count(*) FROM jsonb_array_elements(p_application->'objects') o WHERE o->>'objectId'=scope->>'objectId')<>1;
   result:=gridex_received_sources.other_supply_scope_effect_v1(p_company_id,p_source_message_id,p_actor_user_id,scope,p_source_cohort,p_canonical_id);
   held:=held OR result->>'applied' IS DISTINCT FROM 'true';
   waiting:=waiting||jsonb_build_object(scope#>>'{registers,0,segmentIndex}',CASE WHEN result->>'applied'='true' THEN 'production_receipt_waits_for_message' ELSE coalesce(result->>'reason','own_supply_business_unqualified') END);
  END LOOP;
  RAISE EXCEPTION 'production_receipt_trial_done' USING ERRCODE='GX702';
 EXCEPTION WHEN SQLSTATE 'GX702' THEN NULL;
 END;
 RETURN CASE WHEN held THEN waiting ELSE '{}' END;
END $$;
REVOKE ALL ON FUNCTION gridex_regulated_supply.waiting_production_objects_v1(uuid, uuid, uuid, jsonb, uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The task shows each facility that waits and why: its id and a reason code, no customer facts.
CREATE FUNCTION public.ediel_note_waiting_production_v1(p_company_id uuid, p_source_message_id uuid, p_waiting jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF jsonb_typeof(p_waiting) IS DISTINCT FROM 'array' OR jsonb_array_length(p_waiting)=0 OR EXISTS(SELECT FROM jsonb_array_elements(p_waiting) own WHERE jsonb_typeof(own->'reason') IS DISTINCT FROM 'string' OR own-'facility'-'reason'<>'{}') THEN
  RAISE EXCEPTION 'production_waiting_invalid' USING ERRCODE='22023';END IF;
 -- A closed task keeps what it said: a registration that finished in the meantime wins.
 UPDATE public.customer_operation_tasks t SET metadata=t.metadata||jsonb_build_object('productionWaiting',p_waiting)
  WHERE t.company_id=p_company_id AND t.metadata->>'lastResortTaskKey'='notice:'||p_source_message_id AND t.status IN('open','in_progress','blocked','action_required')
   AND NOT EXISTS(SELECT FROM gridex_received_sources.supply_object_partitions p WHERE p.source_message_id=p_source_message_id AND p.company_id=p_company_id);
END $$;
REVOKE ALL ON FUNCTION public.ediel_note_waiting_production_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_note_waiting_production_v1(uuid, uuid, jsonb) TO service_role;

-- The callers get a branch for the received ground. Everything about reviewed grounds,
-- Z26 included, keeps its wording. CREATE OR REPLACE keeps owner, settings and grants.
DO $r4456_receipt$
DECLARE target record;edit record;target_oid oid;before_metadata jsonb;after_metadata jsonb;before_source text;after_source text;definition text;before_hash text;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  (1,'gridex_regulated_supply.ground_current_v1(uuid,uuid,uuid,timestamp with time zone)','f74a91b4ed3171bb7f9cbb14bcaccc9d7e9b21e8c0fce52f3fe770d00208ca10','29de7ec7452efd724bc6ea36aa731e0f785cf790438f2d4e998ace0db24a536f'),
  (2,'gridex_regulated_supply.ground_wire_current_v1(uuid,uuid,uuid,timestamp with time zone,jsonb)','489a2a1b4d4d0868f762b9416efcc3fa852d384848be779c440a30a0f18d3129','c5109bb70478d6f2ad2eac65851ffc5a8caf964a76ebab86d95e770d7eb453b1'),
  (3,'gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)','c30e7398338c7b0a39da7220ea62bffa4d8ae0134f1c7d8b272b09e07736e03e','85c11bd0544d08117cf014de0cd010be1987d0cb0ca377fb37773ba095cab04e'),
  (4,'gridex_received_sources.advance_supply_before_normal_switch_v1(uuid,uuid,integer)','1ffbf0639688e1207c91343b045dc6be97b92a14372cf58c0ce691ddaaa9e3c4','823545e10ed9e8971f1818679266c26336f6e20c42b9bc7baccab2b57f5e7863'),
  (5,'gridex_bilateral_prodat.apply_supply_before_h_v1(uuid,uuid,uuid)','7a77d389b0b19572e388a555627eea238273efc044197b7779a60365acf2c72e','d269d3373b878424ab67a7e35688e35663ed2aa5ea401aa028145ad7915e707e'),
  (6,'gridex_regulated_supply.source_capability_v1(public.ediel_messages)','4da8940323bd96052ca308fada44eb5367bb2696a7359f71f6fe0140354e14b0','7fc4694d9260c3e1f2b2a95d864ef779b745db0f889cc1ce8f32d1bff48f629d'),
  (7,'gridex_bilateral_prodat.own_source_capability_v1(public.ediel_messages,jsonb,jsonb)','eaf32eb272a1c696eb0215929d688a2fc7aa50b59a3756eca6894f0cee8a090e','e797ef6fe954f6b3d81d2bd0464729249a5090d6592a6321a93e745d2b94a505'),
  (8,'public.ediel_record_supply_reception_v1(uuid,uuid,text,text,timestamp with time zone,boolean,boolean)','3a2013cce41319a0203ba5ab2e71b91bef5efc71b2ae187316dee9250daebcb4','3531658501d701177a670fe31bb0aea517252fd2ee8e53e85c4a5827baa739de')
 ) v(position,signature,predecessor,successor) ORDER BY position LOOP
  target_oid:=to_regprocedure(target.signature);
  IF target_oid IS NULL THEN RAISE EXCEPTION 'r4456_receipt_existing_function_required:%',target.signature;END IF;
  SELECT to_jsonb(p)-'prosrc',p.prosrc,pg_get_functiondef(p.oid) INTO before_metadata,before_source,definition FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
  before_hash:=encode(sha256(convert_to(before_source,'UTF8')),'hex');
  IF before_hash IS DISTINCT FROM target.successor THEN
   IF before_hash IS DISTINCT FROM target.predecessor THEN RAISE EXCEPTION 'r4456_receipt_unknown_predecessor:%',target.signature;END IF;
   after_source:=before_source;
   FOR edit IN SELECT * FROM (VALUES
    (1,1,$old1$ PERFORM gridex_regulated_supply.lock_graph_v1();
$old1$,$new1$ PERFORM gridex_regulated_supply.lock_graph_v1();
 IF EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions v WHERE v.id=ground AND v.company_id=company AND v.ground_kind='received_z04d') THEN
  RETURN gridex_regulated_supply.received_ground_current_v1(ground,company,point,effective);END IF;
$new1$),
    (2,1,$old2$(to_jsonb(g)-'revoked_at') IS DISTINCT FROM o.ground_binding$old2$,$new2$(to_jsonb(g)-'revoked_at'-ARRAY['ground_kind','source_message_id','consumption_metering_point_id']) IS DISTINCT FROM (o.ground_binding-ARRAY['ground_kind','source_message_id','consumption_metering_point_id'])$new2$),
    (3,2,$old3$point,effective) IS NOT TRUE THEN RETURN false;END IF;
$old3$,$new3$point,effective) IS NOT TRUE THEN RETURN false;END IF;
 -- The original is the ground: the asked object must be one of its own, unchanged.
 IF EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions v WHERE v.id=ground AND v.company_id=company AND v.ground_kind='received_z04d') THEN
  RETURN EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions v JOIN public.ediel_messages m ON m.id=v.source_message_id AND m.company_id=v.company_id JOIN public.metering_points mp ON mp.id=point AND mp.company_id=v.company_id
   CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.normal_switch_wire_v1(m.raw_payload)->'objects') o
   WHERE v.id=ground AND v.company_id=company AND o->>'point'=mp.ediel_metering_point_id AND o-'registerCount'=own-'registerCount');END IF;
$new3$),
    (4,3,$old4$reason','supply_wire_unavailable');END IF;
$old4$,$new4$reason','supply_wire_unavailable');END IF;
 -- Each facility of a Z04D is received by itself. A mixed message still stops below.
 IF wire->>'code'='Z04' AND jsonb_array_length(wire->'objects')>1 AND NOT EXISTS(SELECT FROM jsonb_array_elements(wire->'objects') o WHERE o->>'reason' IS DISTINCT FROM 'Z70') THEN
  wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,p_scope);
  IF wire IS NULL THEN RETURN jsonb_build_object('applied',false,'reason','supply_wire_unavailable');END IF;
 END IF;
$new4$),
    (5,3,$old5$  IF wire->>'code'='Z04' AND reason IN ('Z26','Z70') THEN
   SELECT array_agg(mp.id$old5$,$new5$  IF wire->>'code'='Z04' AND reason='Z70' THEN
   -- NY.59/NY.62: the received Z04D is the ground.
   entry:=gridex_regulated_supply.receive_production_v1(m.company_id,m.id,p_actor_user_id,p_scope,legal_actor);
   IF (entry->>'received')::boolean IS NOT TRUE THEN RETURN jsonb_build_object('applied',false,'reason',entry->>'reason');END IF;
   plans:=plans||jsonb_build_array(entry->'plan');
  ELSIF wire->>'code'='Z04' AND reason='Z26' THEN
   SELECT array_agg(mp.id$new5$),
    (6,3,$old6$   IF reason='Z70' THEN
    SELECT cp.* INTO consumption FROM public.customer_supply_periods rel JOIN public.metering_points cp ON cp.id=rel.metering_point_id AND cp.company_id=rel.company_id JOIN public.customer_contracts cc ON cc.id=coalesce(rel.customer_contract_id,rel.contract_id) AND cc.company_id=rel.company_id AND cc.customer_id=rel.customer_id
    WHERE rel.id=ground.consumption_supply_period_id AND rel.company_id=m.company_id AND rel.customer_id=point.customer_id AND cp.ediel_metering_point_id=own->>'consumptionPoint' AND cp.product_direction='consumption' AND cc.energy_direction='consumption' AND cc.status IN ('signed','active') AND rel.status IN ('active','confirmed_by_grid_owner')
    AND rel.start_date<=gridex_received_sources.permission_date_v1(own->>'start') AND (rel.end_date IS NULL OR rel.end_date>gridex_received_sources.permission_date_v1(own->>'start')) FOR SHARE OF rel,cp,cc;
    IF NOT FOUND OR point.product_direction IS DISTINCT FROM 'production' THEN RETURN jsonb_build_object('applied',false,'reason','production_obligation_own_consumption_link_required');END IF;
   END IF;
$old6$,$new6$$new6$),
    (7,3,$old7$ AND g.process=CASE reason WHEN 'Z26' THEN 'assigned_supply' ELSE 'production_receipt_obligation' END
$old7$,$new7$ AND g.process='assigned_supply'
$new7$),
    (8,4,$old8$  JOIN public.tenant_bilateral_agreements ba ON ba.id=g.bilateral_agreement_id AND ba.company_id=g.company_id AND ba.environment=g.environment AND ba.counterparty_actor_id=g.dso_actor_id
$old8$,$new8$$new8$),
    (9,4,$old9$ AND ba.is_enabled AND ba.source_reference=g.source_reference AND ba.valid_from<=now() AND (ba.valid_to IS NULL OR now()<ba.valid_to)
$old9$,$new9$
   -- lock_graph_v1 above holds the agreements unchanged until commit.
   AND (g.ground_kind='received_z04d' OR EXISTS(SELECT FROM public.tenant_bilateral_agreements ba WHERE ba.id=g.bilateral_agreement_id AND ba.company_id=g.company_id AND ba.environment=g.environment AND ba.counterparty_actor_id=g.dso_actor_id
    AND ba.is_enabled AND ba.source_reference=g.source_reference AND ba.valid_from<=now() AND (ba.valid_to IS NULL OR now()<ba.valid_to)))
$new9$),
    (10,4,$old10$FOR SHARE OF g,ba,role,profile$old10$,$new10$FOR SHARE OF g,role,profile$new10$),
    (11,5,$old11$outcome jsonb;applied_count integer:=0;$old11$,$new11$outcome jsonb;waiting jsonb;applied_count integer:=0;$new11$),
    (12,5,$old12$ FOR entry IN SELECT o FROM jsonb_array_elements(application->'objects')o ORDER BY$old12$,$new12$ waiting:=gridex_regulated_supply.waiting_production_objects_v1(m.company_id,m.id,p_actor_user_id,application,coalesce(source_ids,ARRAY[]::uuid[]),canonical);
 FOR entry IN SELECT o FROM jsonb_array_elements(application->'objects')o ORDER BY$new12$),
    (13,5,$old13$  -- Each private adapter has no effect until$old13$,$new13$  IF waiting ? (scope#>>'{registers,0,segmentIndex}') THEN
   partition:=partition||jsonb_build_array(jsonb_build_object('object',scope,'disposition','held','reason',waiting->>(scope#>>'{registers,0,segmentIndex}')));CONTINUE;
  END IF;
  -- Each private adapter has no effect until$new13$),
    (14,5,$old14$  IF result->>'applied' IS DISTINCT FROM 'true' THEN
$old14$,$new14$  IF result->>'applied' IS DISTINCT FROM 'true' THEN
   -- Something changed after the trial run. Nothing is kept, so the whole message can be received later.
   IF waiting='{}' THEN RAISE EXCEPTION 'production_receipt_changed_during_registration' USING ERRCODE='GX703',DETAIL=coalesce(result->>'reason','own_supply_business_unqualified');END IF;
$new14$),
    (15,6,$old15$ground.approved_at<=m.message_received_at$old15$,$new15$(ground.ground_kind='received_z04d' OR ground.approved_at<=m.message_received_at AND NOT EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions received WHERE received.company_id=m.company_id AND received.source_message_id=m.id))$new15$),
    (16,7,$old16$ground.approved_at<=m.message_received_at$old16$,$new16$(ground.ground_kind='received_z04d' OR ground.approved_at<=m.message_received_at AND NOT EXISTS(SELECT FROM gridex_received_sources.regulated_supply_ground_versions received WHERE received.company_id=m.company_id AND received.source_message_id=m.id))$new16$),
    (17,8,$old17$  v_hash := encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex');
$old17$,$new17$  PERFORM gridex_regulated_supply.lock_reception_answer_v1(p_company_id, m.id);
  v_hash := encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex');
$new17$),
    (18,8,$old18$  RETURN jsonb_build_object('version', 1, 'messageId'$old18$,$new18$  PERFORM gridex_regulated_supply.settle_reception_task_v1(p_company_id, m.id);
  RETURN jsonb_build_object('version', 1, 'messageId'$new18$)
   ) v(position,target_position,old_text,new_text) WHERE target_position=target.position ORDER BY position LOOP
    IF (length(after_source)-length(replace(after_source,edit.old_text,'')))/length(edit.old_text)<>1 THEN RAISE EXCEPTION 'r4456_receipt_unique_anchor_required:%',edit.position;END IF;
    after_source:=replace(after_source,edit.old_text,edit.new_text);
   END LOOP;
   IF encode(sha256(convert_to(after_source,'UTF8')),'hex') IS DISTINCT FROM target.successor THEN RAISE EXCEPTION 'r4456_receipt_exact_postimage_required:%',target.signature;END IF;
   EXECUTE replace(definition,before_source,after_source);
  END IF;
  SELECT to_jsonb(p)-'prosrc' INTO after_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=target.successor;
  IF after_metadata IS NULL OR after_metadata IS DISTINCT FROM before_metadata THEN RAISE EXCEPTION 'r4456_receipt_catalog_preservation_failed:%',target.signature;END IF;
 END LOOP;
END
$r4456_receipt$;
