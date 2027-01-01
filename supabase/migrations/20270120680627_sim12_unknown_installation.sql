BEGIN;
SET LOCAL lock_timeout='5s';

-- SIM-12. En nästan-träff kan bara hindra ett nej, aldrig välja en kund.
-- Normalisera mellanrum och skiljetecken. Tillåt en felskrivning, borttappat
-- tecken eller två omkastade grannar. Personnummer jämförs på de sista tio.
CREATE FUNCTION gridex_received_sources.similar_reference_v1(a text, b text, identity_number boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
  x text := upper(regexp_replace(a,'[^A-Za-z0-9]','','g'));
  y text := upper(regexp_replace(b,'[^A-Za-z0-9]','','g'));
  n integer := 1;
BEGIN
  IF identity_number THEN x:=right(x,10); y:=right(y,10); END IF;
  IF x='' OR y='' OR abs(length(x)-length(y))>1 THEN RETURN false; END IF;
  WHILE n<=least(length(x),length(y)) AND substr(x,n,1)=substr(y,n,1) LOOP n:=n+1; END LOOP;
  RETURN substr(x,n+1)=substr(y,n+1)
    OR substr(x,n)=substr(y,n+1) OR substr(x,n+1)=substr(y,n)
    OR (substr(x,n,1)=substr(y,n+1,1) AND substr(y,n,1)=substr(x,n+1,1) AND substr(x,n+2)=substr(y,n+2));
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.similar_reference_v1(text,text,boolean) FROM PUBLIC, anon, authenticated;

-- Läs samtliga egna rader i databasen utan sidgräns. En känd kund räcker
-- även om den har flera anläggningar eller bara ett påbörjat intag.
CREATE FUNCTION public.ediel_z04_without_candidate_v1(p_company_id uuid,p_message_id uuid,p_point text,p_li text,p_customer text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id=p_company_id AND m.id=p_message_id
    AND m.direction='inbound' AND m.message_family='PRODAT' AND m.message_code='Z04'
    AND m.customer_id IS NULL AND m.site_id IS NULL AND m.metering_point_id IS NULL
    AND m.switch_request_id IS NULL AND m.outbound_request_id IS NULL)
    AND p_point ~ '^[0-9]{18}$' AND p_customer ~ '^([0-9]{10}|[0-9]{12})$' AND length(p_li) BETWEEN 3 AND 35
    AND NOT EXISTS (SELECT FROM public.customers c,
      unnest(ARRAY[c.personal_number,c.org_number,c.identity_number,c.organization_number]) a
      WHERE c.company_id=p_company_id AND gridex_received_sources.similar_reference_v1(a,p_customer,true))
    AND NOT EXISTS (SELECT FROM public.metering_points p,
      unnest(ARRAY[p.ediel_metering_point_id,p.metering_point_id,p.meter_point_id,p.normalized_metering_point_id,p.site_facility_id,p.consumption_point_reference]) a
      WHERE p.company_id=p_company_id AND gridex_received_sources.similar_reference_v1(a,p_point))
    AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id=p_company_id
      AND gridex_received_sources.similar_reference_v1(s.facility_id,p_point))
    AND NOT EXISTS (SELECT FROM public.metering_permission_sites s WHERE s.company_id=p_company_id
      AND gridex_received_sources.similar_reference_v1(s.facility_id,p_point))
    AND NOT EXISTS (SELECT FROM public.external_contract_intakes i WHERE i.company_id=p_company_id
      AND (gridex_received_sources.similar_reference_v1(i.personal_number,p_customer,true)
        OR gridex_received_sources.similar_reference_v1(i.org_number,p_customer,true)
        OR gridex_received_sources.similar_reference_v1(i.facility_id,p_point)
        OR gridex_received_sources.similar_reference_v1(i.meter_point_id,p_point)))
    AND NOT EXISTS (SELECT FROM public.supplier_switch_requests s WHERE s.company_id=p_company_id
      AND (gridex_received_sources.similar_reference_v1(s.rff_li_reference,p_li)
        OR gridex_received_sources.similar_reference_v1(s.external_reference,p_li)))
    AND NOT EXISTS (SELECT FROM public.metering_permissions p WHERE p.company_id=p_company_id
      AND gridex_received_sources.similar_reference_v1(p.rff_li_reference,p_li))
    AND NOT EXISTS (SELECT FROM public.grid_owner_information_requests r WHERE r.company_id=p_company_id
      AND (gridex_received_sources.similar_reference_v1(r.facility_id,p_point)
        OR gridex_received_sources.similar_reference_v1(r.metering_point_id,p_point)))
    -- En inläst kund som ännu inte är kopplad kan vara den som bekräftelsen gäller.
    AND NOT EXISTS (SELECT FROM public.tenant_customer_sync_requests r WHERE r.company_id=p_company_id
      AND (gridex_received_sources.similar_reference_v1(r.facility_id,p_point)
        OR gridex_received_sources.similar_reference_v1(r.metering_point_id,p_point)
        OR (r.matched_customer_id IS NULL AND r.status='pending_review')))
    -- Ansökningar som inte blivit kund har uppgifterna bara i det inskickade underlaget.
    AND NOT EXISTS (SELECT FROM public.website_customer_applications w,
      regexp_replace(w.payload::text||' '||w.raw_payload::text,'[^0-9]','','g') digits
      WHERE w.company_id=p_company_id AND w.customer_id IS NULL
        AND (strpos(digits,right(p_customer,10))>0 OR strpos(digits,p_point)>0))
    -- En egen kund utan både id-nummer och anläggnings-id går inte att utesluta. Då avgör en person.
    AND NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id=p_company_id
      AND coalesce(nullif(btrim(c.personal_number),''),nullif(btrim(c.org_number),''),nullif(btrim(c.identity_number),''),nullif(btrim(c.organization_number),'')) IS NULL
      AND NOT EXISTS (SELECT FROM public.metering_points p WHERE p.company_id=c.company_id AND p.customer_id=c.id
        AND coalesce(nullif(btrim(p.ediel_metering_point_id),''),nullif(btrim(p.metering_point_id),''),nullif(btrim(p.meter_point_id),''),nullif(btrim(p.site_facility_id),'')) IS NOT NULL)
      AND NOT EXISTS (SELECT FROM public.customer_sites s WHERE s.company_id=c.company_id AND s.customer_id=c.id AND nullif(btrim(s.facility_id),'') IS NOT NULL))
$$;
REVOKE ALL ON FUNCTION public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text) TO service_role;

COMMIT;
