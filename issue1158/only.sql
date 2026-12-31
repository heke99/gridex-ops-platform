BEGIN;
CREATE TABLE public.ediel_messages(direction text, message_family text, message_code text,company_id int,environment text,status text,grid_owner_data_request_id int,process_type text,application_reference text,parsed_payload jsonb,raw_payload text);
CREATE TABLE public.tenant_message_capabilities(company_id int,environment text,message_family text,message_code text,direction text,is_enabled boolean,bilateral boolean,valid_from timestamptz,valid_to timestamptz);
INSERT INTO public.tenant_message_capabilities VALUES (1,'test','UTILTS','E73','outbound',true,true,null,null);
CREATE FUNCTION public.ediel_is_qualified_retention_transition_v1(ediel_messages,ediel_messages) returns boolean language sql as $$ SELECT false $$;
CREATE FUNCTION public.gridex_enforce_supplier_utilts_outbound_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  v_code text;
  v_requested text;
  v_resolution text;
  v_expected_appref text;
  v_capability_count integer;
  v_operational boolean;
BEGIN IF TG_OP='UPDATE' AND OLD.raw_payload IS NOT NULL AND NEW.raw_payload IS NULL AND public.ediel_is_qualified_retention_transition_v1(OLD,NEW) THEN RETURN NEW;END IF;
  if new.direction <> 'outbound' or upper(coalesce(new.message_family,'')) <> 'UTILTS' then
    return new;
  end if;

  -- Never reinterpret/mutate already-sent historical market payloads.
  if tg_op = 'UPDATE' and old.status in ('sent','acknowledged','received','validated') then
    return new;
  end if;

  v_code := upper(coalesce(new.message_code,''));
  v_operational := new.grid_owner_data_request_id is not null
    or lower(coalesce(new.process_type,'')) = 'meter_values_request';

  if not v_operational then
    return new;
  end if;

  if v_code = 'E66' then
    raise exception 'utilts_e66_supplier_outbound_not_allowed';
  end if;

  if v_code <> 'E73' then
    raise exception 'utilts_supplier_operational_outbound_not_allowed:%', v_code;
  end if;

  -- Accepted journal evidence in the companion trigger remains valid
  -- even when the capability was revoked after the provider accepted.
  if tg_op='UPDATE' and old.application_reference='23-DGI-E66-T' and old.direction='outbound'
    and old.message_family='UTILTS' and old.message_code='E73'
    and new.status in ('sent','provider_accepted','delivered','acknowledged') then return new; end if;
  v_requested := upper(coalesce(
    new.parsed_payload->>'requestedMessageCode',
    new.parsed_payload->>'requested_message_code',
    ''
  ));
  if v_requested not in ('S02','E66') then
    raise exception 'utilts_e73_requested_message_required';
  end if;

  if coalesce((new.parsed_payload->>'bilateralCapabilityVerified')::boolean,false) is not true then
    raise exception 'utilts_e73_bilateral_capability_required';
  end if;
  if new.company_id is null then
    raise exception 'utilts_e73_company_required';
  end if;

  select count(*) into v_capability_count
  from public.tenant_message_capabilities c
  where c.company_id = new.company_id
    and c.environment = new.environment
    and upper(c.message_family) = 'UTILTS'
    and upper(c.message_code) = 'E73'
    and lower(c.direction) = 'outbound'
    and c.is_enabled = true
    and c.bilateral = true
    and (c.valid_from is null or c.valid_from <= now())
    and (c.valid_to is null or c.valid_to > now());

  if v_capability_count <> 1 then
    raise exception 'utilts_e73_bilateral_capability_invalid:%', v_capability_count;
  end if;

  v_resolution := upper(coalesce(
    new.parsed_payload->>'resolution',
    new.parsed_payload->>'readingFrequency',
    ''
  ));
  if new.application_reference='23-DGI-E66-T' and v_requested='E66' and v_resolution in ('15','60') then
    -- The companion trigger independently checks DGI authority in this transaction.
    v_expected_appref := '23-DGI-E66-T';
  elsif v_requested = 'S02' then
    v_expected_appref := '23-DDQ-S02-S';
  elsif v_resolution in ('15','PT15M','QUARTER_HOUR','QUARTER-HOURLY','QUARTER_HOURLY','KVART') then
    v_expected_appref := '23-DDQ-E66-T';
  else
    v_expected_appref := '23-DDQ-E66-S';
  end if;

  if upper(coalesce(new.application_reference,'')) = '23-DDQ-UTILTS' then
    raise exception 'utilts_generic_application_reference_forbidden';
  end if;
  if upper(coalesce(new.application_reference,'')) <> v_expected_appref then
    raise exception 'utilts_e73_application_reference_mismatch:expected=% actual=%', v_expected_appref, coalesce(new.application_reference,'');
  end if;

  return new;
end;
$$;
CREATE TRIGGER trg_gridex_enforce_supplier_utilts_outbound_v1 BEFORE INSERT OR UPDATE ON public.ediel_messages FOR EACH ROW EXECUTE FUNCTION public.gridex_enforce_supplier_utilts_outbound_v1();
DO $$
DECLARE v record; actual text; n int:=0;
BEGIN
FOR v IN SELECT * FROM (VALUES
 ('E66','15','23-DDQ-E66-T',1,'pass'),
 ('E66','60','23-DDQ-E66-T',1,'utilts_e73_application_reference_mismatch:expected=23-DDQ-E66-S actual=23-DDQ-E66-T'),
 ('S02','15','23-DDQ-S02-S',1,'pass'),
 ('E66','60','23-DGI-E66-T',1,'pass'),
 ('E66','15','23-DDQ-E66-T',2,'utilts_e73_bilateral_capability_invalid:0')) cases(req,res,ref,tenant,want)
LOOP
 actual:='pass';
 BEGIN
 INSERT INTO public.ediel_messages VALUES('outbound','UTILTS','E73',v.tenant,'test','created',1,'meter_values_request',v.ref,jsonb_build_object('requestedMessageCode',v.req,'resolution',v.res,'bilateralCapabilityVerified',true),null);
 EXCEPTION WHEN raise_exception THEN actual:=SQLERRM;
 END;
 RAISE NOTICE 'request % minutes % tenant % => %',v.ref,v.res,v.tenant,actual;
 IF actual<>v.want THEN RAISE EXCEPTION 'unexpected result'; END IF;
 n:=n+1;
END LOOP;
IF n<>5 OR (select count(*) from public.ediel_messages)<>3 THEN RAISE EXCEPTION 'bad count'; END IF;
END $$;
ROLLBACK;
