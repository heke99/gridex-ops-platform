-- PROD-25: contract.closed köades under en nyckel som ingen arbetare hämtar, och saknade publik avtalsreferens.
-- Funktionen som skriver händelsen är låst med kontrollsumma, så raderna rättas när de sparas.
-- Äldre rader lämnas orörda och granskas för sig.
CREATE FUNCTION public.gridex_contract_closed_outbox_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  NEW.destination_key := 'webhook_fanout_v1';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_contract_closed_outbox_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gridex_contract_closed_outbox BEFORE INSERT ON public.event_outbox FOR EACH ROW
  WHEN (NEW.destination_type = 'webhook' AND NEW.destination_key = 'contract.closed')
  EXECUTE FUNCTION public.gridex_contract_closed_outbox_v1();

CREATE FUNCTION public.gridex_contract_closed_references_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_version uuid; v_reference text;
BEGIN
  SELECT o.contract_product_version_id INTO v_version FROM public.contract_offers o
  WHERE o.id::text = NEW.payload->>'offer_id' AND o.company_id = NEW.company_id;
  IF v_version IS NOT NULL THEN
    v_reference := (public.gridex_contract_offer_references_v1(NEW.company_id, '{}', ARRAY[v_version]))[1];
  END IF;
  IF v_reference IS NOT NULL THEN
    NEW.payload := NEW.payload || jsonb_build_object('offer_reference', v_reference);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_contract_closed_references_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gridex_contract_closed_references BEFORE INSERT ON public.domain_events FOR EACH ROW
  WHEN (NEW.event_type = 'contract.closed' AND NOT NEW.payload ? 'offer_reference')
  EXECUTE FUNCTION public.gridex_contract_closed_references_v1();
