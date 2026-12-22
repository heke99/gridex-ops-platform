-- Manuella avgiftsrader får en avgiftstyp med laglig grund. Tidigare skrev personalen avgiften fritt och ett textmönster
-- försökte känna igen fakturaavgifter: "Pappersfaktura" gick igenom medan "Avgift för avisering om avbrott" nekades.
--
--   Typ                 Grund
--   payment_reminder    Avtalet. Skriftlig betalningspåminnelse, högst 60 kr (2 och 4 §§ lagen 1981:739)
--   collection_demand   Lagen 1981:739, 3 och 4 §§. Inkassokrav, högst 180 kr
--   payment_plan        Lagen 1981:739, 3 och 4 §§. Amorteringsplan, högst 170 kr
--   disconnection       Uppmaning, meddelande till socialnämnden och avstängning. Konsument: ellagen 11 kap. 4 §, från 2027
--                       elmarknadslagen 16 kap. 4 §. Andra kunder: avtalet
--   early_termination   Avtalet. Förtida uppsägning av fast pris (ellagen 9 kap. 12 §, från 2027 elmarknadslagen 12 kap. 8 §)
--   agreed_service      Avtalet. Tjänst som kunden har beställt eller som står i avtalet
--
-- Avgift för faktura, avi, porto eller betalsätt finns inte som typ, och text om sådant avvisas för varje avgift och varje
-- kund (ellagen 9 kap. 27 §, från 2027 elmarknadslagen 12 kap. 28 §). Ersättning och avdrag har ingen typ och
-- prövas inte: texten får nämna fakturan. Stödet krävs för alla kunder, så en förening kan inte hamna mellan två regler.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE gridex_invoice_groups.manual_invoice_lines
  ADD COLUMN fee_type text CHECK (fee_type IN ('payment_reminder', 'collection_demand', 'payment_plan', 'disconnection', 'early_termination', 'agreed_service')),
  ADD CONSTRAINT manual_invoice_lines_fee_type CHECK ((kind = 'fee') = (fee_type IS NOT NULL)),
  ADD CONSTRAINT manual_invoice_lines_fee_support CHECK (kind <> 'fee' OR support_reference IS NOT NULL);

-- Avgift för fakturan, avin, portot eller betalsättet, oavsett skrivsätt.
CREATE OR REPLACE FUNCTION gridex_invoice_groups.manual_line_is_invoice_fee_v1(p_text text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT folded ~ 'faktur|invoice|autogiro|betalsätt|betalningssätt|bankgiro|plusgiro|postgiro|internetbank'
      OR words ~ '\m(e-?|pappers|post|brev|inbetalnings|betalnings|räknings)?avi(n|er|erna|s|avgift\w*|kostnad\w*|tillägg\w*)?\M'
      OR words ~ '\m(pappers)?räkning(en|ar|s)?\M|räkningsavgift|\m\w*(porto|swish|kortbetal|betalkort|kreditkort|bankkort|kontokort|kortavgift|kortkostnad)\w*'
      OR words ~ '\m(med|via|per|för) kort\M'
      OR words ~ '\m(post|brev|pappers?|utskicks?|kuvert)(avgift|kostnad|tillägg|utskick|befordran)?\w{0,2}\M'
      OR regexp_replace(words, '(utebliven|försenad|sen|obetald) betalning', '', 'g')
           ~ '\m(in)?betal(ning|nings|ningar|ningen)?(?!\w)|betalavgift|betalningsavgift|betalningskostnad|betalningstillägg|betaltillägg|inbetal'
      OR (words ~ 'avisering' AND words !~ 'avbrott|avstängning|frånkoppling|avbryt')
  FROM (SELECT regexp_replace(lower(coalesce(p_text, '')), '[^a-zåäöéü]', '', 'g') AS folded,
               regexp_replace(lower(coalesce(p_text, '')), '\s+', ' ', 'g') AS words) f
$$;

-- Avgiftens grund: vilket slags stöd typen kräver, lagtexten när lagen själv räcker, och högsta belopp inklusive moms.
CREATE FUNCTION gridex_invoice_groups.manual_line_fee_basis_v1(p_fee_type text, p_consumer boolean, p_today date,
    OUT support_kind text, OUT law_text text, OUT highest_amount numeric)
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_fee_type IN ('collection_demand', 'payment_plan') OR (p_fee_type = 'disconnection' AND p_consumer) THEN 'law' ELSE 'contract' END,
    CASE WHEN p_fee_type IN ('collection_demand', 'payment_plan') THEN '3 och 4 §§ lagen (1981:739) om ersättning för inkassokostnader m.m.'
         WHEN p_fee_type = 'disconnection' AND p_consumer AND p_today < DATE '2027-01-01' THEN '11 kap. 4 § ellagen (1997:857)'
         WHEN p_fee_type = 'disconnection' AND p_consumer THEN '16 kap. 4 § elmarknadslagen (2026:1281)' END,
    CASE p_fee_type WHEN 'payment_reminder' THEN 60 WHEN 'collection_demand' THEN 180 WHEN 'payment_plan' THEN 170 END
$$;
REVOKE ALL ON FUNCTION gridex_invoice_groups.manual_line_fee_basis_v1(text, boolean, date) FROM PUBLIC, anon, authenticated, service_role;

-- Den gamla vägen tog emot avgifter utan typ och tas bort.
DROP FUNCTION public.gridex_create_manual_invoice_line_v1(uuid, uuid, uuid, uuid, uuid, text, text, numeric, numeric, text, text, text);
CREATE FUNCTION public.gridex_create_manual_invoice_line_v2(p_company_id uuid, p_customer_id uuid, p_contract_id uuid,
    p_actor_user_id uuid, p_request_key uuid, p_kind text, p_description text, p_amount_ex_vat numeric, p_vat_rate numeric,
    p_reason text, p_fee_type text DEFAULT NULL, p_support_reference text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE
  line gridex_invoice_groups.manual_invoice_lines%ROWTYPE;
  description_value text := nullif(btrim(regexp_replace(coalesce(p_description, ''), '\s+', ' ', 'g')), '');
  reason_value text := nullif(btrim(p_reason), '');
  support_value text := nullif(btrim(p_support_reference), '');
  signed_amount numeric;
  actor_label text;
  consumer boolean;
  contract_signed_at timestamptz;
  basis record;
  support_kind_value text;
BEGIN
  actor_label := gridex_invoice_groups.manual_line_actor_v1(p_company_id, p_actor_user_id, ARRAY['billing_underlay.write']);
  IF p_customer_id IS NULL OR p_contract_id IS NULL OR p_request_key IS NULL
    OR p_kind IS NULL OR p_kind NOT IN ('fee', 'compensation', 'deduction') OR (p_kind <> 'fee' AND p_fee_type IS NOT NULL)
    OR description_value IS NULL OR char_length(description_value) > 120
    OR p_amount_ex_vat IS NULL OR NOT (p_amount_ex_vat > 0 AND p_amount_ex_vat < 10000000) OR p_amount_ex_vat <> round(p_amount_ex_vat, 2)
    OR p_vat_rate IS NULL OR p_vat_rate NOT IN (0, 0.06, 0.12, 0.25) OR char_length(support_value) > 300 THEN
    RAISE EXCEPTION 'manual_invoice_line_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF reason_value IS NULL OR char_length(reason_value) > 1000 THEN
    RAISE EXCEPTION 'manual_invoice_line_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT public.gridex_customer_type_is_consumer_v1(c.customer_type), k.signed_at INTO consumer, contract_signed_at
  FROM public.customer_contracts k JOIN public.customers c ON (c.company_id, c.id) = (k.company_id, k.customer_id)
  WHERE (k.company_id, k.customer_id, k.id) = (p_company_id, p_customer_id, p_contract_id)
    AND coalesce(k.energy_direction, 'consumption') = 'consumption';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_invoice_line_contract_missing' USING ERRCODE = 'P0002';
  END IF;

  IF p_kind = 'fee' THEN
    IF gridex_invoice_groups.manual_line_is_invoice_fee_v1(description_value) THEN
      RAISE EXCEPTION 'manual_invoice_line_invoice_fee_forbidden' USING ERRCODE = '23514';
    END IF;
    IF p_fee_type IS NULL OR p_fee_type NOT IN ('payment_reminder', 'collection_demand', 'payment_plan', 'disconnection', 'early_termination', 'agreed_service') THEN
      RAISE EXCEPTION 'manual_invoice_line_fee_type_required' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO basis FROM gridex_invoice_groups.manual_line_fee_basis_v1(p_fee_type, consumer, (now() AT TIME ZONE 'Europe/Stockholm')::date);
    support_kind_value := basis.support_kind;
    IF support_kind_value = 'law' THEN
      support_value := basis.law_text;
    ELSIF support_value IS NULL THEN
      RAISE EXCEPTION 'manual_invoice_line_support_required' USING ERRCODE = '23514';
    ELSIF contract_signed_at IS NULL THEN
      RAISE EXCEPTION 'manual_invoice_line_contract_unsigned' USING ERRCODE = '23514';
    END IF;
    IF p_amount_ex_vat * (1 + p_vat_rate) > basis.highest_amount THEN
      RAISE EXCEPTION 'manual_invoice_line_fee_above_highest' USING ERRCODE = '23514';
    END IF;
  ELSE
    support_kind_value := CASE WHEN support_value IS NOT NULL THEN 'contract' END;
  END IF;
  signed_amount := CASE WHEN p_kind = 'fee' THEN p_amount_ex_vat ELSE -p_amount_ex_vat END;

  INSERT INTO gridex_invoice_groups.manual_invoice_lines (company_id, customer_id, customer_contract_id, request_key, kind, fee_type,
    description, amount_ex_vat, vat_rate, reason, support_kind, support_reference, created_by, created_by_label)
  VALUES (p_company_id, p_customer_id, p_contract_id, p_request_key, p_kind, p_fee_type, description_value, signed_amount, p_vat_rate,
    reason_value, support_kind_value, support_value, p_actor_user_id, actor_label)
  ON CONFLICT (company_id, request_key) DO NOTHING
  RETURNING * INTO line;
  IF NOT FOUND THEN
    -- Samma formulär skickat två gånger ger en rad. Samma nyckel med annat innehåll avvisas.
    SELECT * INTO line FROM gridex_invoice_groups.manual_invoice_lines m WHERE (m.company_id, m.request_key) = (p_company_id, p_request_key);
    IF (line.customer_id, line.customer_contract_id, line.kind, line.fee_type, line.description, line.amount_ex_vat, line.vat_rate, line.reason, line.created_by)
      IS DISTINCT FROM (p_customer_id, p_contract_id, p_kind, p_fee_type, description_value, signed_amount, p_vat_rate, reason_value, p_actor_user_id) THEN
      RAISE EXCEPTION 'manual_invoice_line_request_reused' USING ERRCODE = '23505';
    END IF;
    RETURN gridex_invoice_groups.manual_line_receipt_v1(line, true);
  END IF;
  PERFORM gridex_invoice_groups.manual_line_audit_v1(line, p_actor_user_id, 'invoice.manual_line_created', NULL, reason_value, NULL);
  RETURN gridex_invoice_groups.manual_line_receipt_v1(line, false);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_create_manual_invoice_line_v2(uuid, uuid, uuid, uuid, uuid, text, text, numeric, numeric, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_create_manual_invoice_line_v2(uuid, uuid, uuid, uuid, uuid, text, text, numeric, numeric, text, text, text)
  TO service_role;

-- Personalens lista visar typen. Resten av funktionen är oförändrad.
DO $list$
DECLARE
  body text := pg_get_functiondef('public.gridex_list_manual_invoice_lines_v1(uuid,uuid)'::regprocedure);
  old_text constant text := '''kind'', m.kind,';
BEGIN
  IF length(body) - length(replace(body, old_text, '')) <> length(old_text) THEN
    RAISE EXCEPTION 'manual_invoice_line_list_source_mismatch' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, old_text, old_text || ' ''feeType'', m.fee_type,');
END
$list$;
COMMIT;
