-- Steg 9 (dataattribution), fullmakt. Idempotent och bara framåt.
--
-- 1. public.data_attribution_anomalies är avvikelserapporten för steg 9: en rad
--    per lagrad rad som backfillen inte kan härleda utan att gissa. Raden bär
--    bara id, typ och skälkod, aldrig personnummer eller andra personuppgifter.
--    RLS per bolag med RESTRICTIVE bolagsskydd för alla kommandon. Klienter
--    läser; bara service_role och SECURITY DEFINER-funktionerna skriver.
--    company_id är NULL bara när raden saknar härledbart bolag; den raden ser
--    endast service_role (plattformsförvaltningen).
-- 2. powers_of_attorney.company_id fylls ur kunden (customers.company_id) när
--    kunden finns och den angivna anläggningen och mätpunkten hör till samma
--    bolag och kund. Annars listas raden (poa_company_unresolved) och lämnas.
--    När inga rader utan bolag finns kvar blir kolumnen NOT NULL; finns det
--    kvar hindrar en NOT VALID-kontroll nya rader utan bolag.
-- 3. powers_of_attorney.metering_point_id får FK (company_id, metering_point_id)
--    till metering_points(company_id, id). Rader där mätpunkten inte finns i
--    samma bolag listas (poa_metering_point_unresolved); FK:n valideras först
--    när inga sådana finns kvar.
-- 4. Återkallelse: när en fullmakt blir 'revoked' sätts revoked_at, och de
--    authorization_scopes som materialiserats ur den (metadata.powerOfAttorneyId)
--    återkallas med samma tidpunkt. När fullmakten lämnar 'revoked' (manuell
--    återställning) nollställs revoked_at; omfattningarna aktiveras bara på
--    nytt av verifieringsflödet.
-- Z03-kontrollen i databasen (scope, utgång, mätpunkt) finns sedan
-- 20261208550000 (gridex_supplier_switch_power_of_attorney_v1).

CREATE TABLE IF NOT EXISTS public.data_attribution_anomalies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid,
  anomaly_kind text NOT NULL CHECK (anomaly_kind IN (
    'poa_company_unresolved',
    'poa_metering_point_unresolved',
    'customer_identity_invalid',
    'customer_identity_duplicate',
    'metering_value_period_missing',
    'metering_value_period_ambiguous',
    'metering_value_period_customer_mismatch'
  )),
  source_table text NOT NULL,
  source_row_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  detected_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text CHECK (resolution_note IS NULL OR length(resolution_note) <= 1000),
  -- Ägarbeslut 2026-12-10: gallras 24 månader efter resolved_at, utom vid legal hold.
  legal_hold boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS data_attribution_anomalies_company_source_uidx
  ON public.data_attribution_anomalies (company_id, anomaly_kind, source_table, source_row_id) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS data_attribution_anomalies_company_open_idx
  ON public.data_attribution_anomalies (company_id, anomaly_kind, detected_at DESC) WHERE resolved_at IS NULL;

ALTER TABLE public.data_attribution_anomalies ADD COLUMN IF NOT EXISTS legal_hold boolean NOT NULL DEFAULT false;

ALTER TABLE public.data_attribution_anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_attribution_anomalies FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.data_attribution_anomalies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.data_attribution_anomalies TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.data_attribution_anomalies TO service_role;

DROP POLICY IF EXISTS data_attribution_anomalies_company_read ON public.data_attribution_anomalies;
CREATE POLICY data_attribution_anomalies_company_read ON public.data_attribution_anomalies
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (company_id IS NOT NULL AND public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS data_attribution_anomalies_company_guard ON public.data_attribution_anomalies;
CREATE POLICY data_attribution_anomalies_company_guard ON public.data_attribution_anomalies
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (company_id IS NOT NULL AND public.gridex_can_read_company(company_id))
  WITH CHECK (company_id IS NOT NULL AND public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS data_attribution_anomalies_service ON public.data_attribution_anomalies;
CREATE POLICY data_attribution_anomalies_service ON public.data_attribution_anomalies
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMENT ON TABLE public.data_attribution_anomalies IS
  'Steg 9: rader som backfillen inte kan härleda (fullmakt utan bolag eller mätpunkt, ogiltig eller dubblerad identitet, mätvärde utan leveransperiod). Bara id och skälkod; ingen automatisk sammanslagning. Gallras 24 månader efter resolved_at utom vid legal hold (ägarbeslut 2026-12-10, gridex_purge_data_attribution_records_v1).';

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('data_attribution_anomalies', 'mixed',
  'Avvikelserapport för dataattributionen i steg 9; RLS per bolag med restriktivt bolagsskydd.',
  'Källraden saknar härledbart bolag (t.ex. fullmakt utan bolag och kund); bara service_role ser raden.',
  'migration:20261211000100')
ON CONFLICT (table_name) DO NOTHING;

-- Listar eller uppdaterar en avvikelse (idempotent). details.occurrences räknar
-- hur många gånger samma öppna avvikelse har setts (t.ex. antal mätvärden som i
-- läget 'aktiv' skulle ha hamnat i karantän). Bara för SECURITY DEFINER-
-- funktionerna och backfillen i steg 9; aldrig klientåtkomlig.
CREATE OR REPLACE FUNCTION public.gridex_record_data_attribution_anomaly_v1(
  p_company_id uuid, p_kind text, p_source_table text, p_source_row_id uuid, p_details jsonb, p_occurrences bigint DEFAULT 1
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- En åtgärdad avvikelse som uppstår igen öppnas på nytt (resolved_at nollställs
  -- och räkningen börjar om), så ny loggning efter åtgärd aldrig tappas.
  INSERT INTO public.data_attribution_anomalies (company_id, anomaly_kind, source_table, source_row_id, details)
  VALUES (p_company_id, p_kind, p_source_table, p_source_row_id,
          coalesce(p_details, '{}'::jsonb) || jsonb_build_object('occurrences', greatest(coalesce(p_occurrences, 1), 1)))
  ON CONFLICT (company_id, anomaly_kind, source_table, source_row_id)
  DO UPDATE SET
    details = CASE
      WHEN public.data_attribution_anomalies.resolved_at IS NULL THEN
        EXCLUDED.details || jsonb_build_object('occurrences',
          coalesce((public.data_attribution_anomalies.details ->> 'occurrences')::bigint, 1) + (EXCLUDED.details ->> 'occurrences')::bigint)
      ELSE EXCLUDED.details END,
    detected_at = CASE WHEN public.data_attribution_anomalies.resolved_at IS NULL
                       THEN public.data_attribution_anomalies.detected_at ELSE statement_timestamp() END,
    resolved_at = NULL,
    resolved_by = NULL,
    resolution_note = NULL;
$$;
REVOKE ALL ON FUNCTION public.gridex_record_data_attribution_anomaly_v1(uuid, text, text, uuid, jsonb, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_data_attribution_anomaly_v1(uuid, text, text, uuid, jsonb, bigint) TO service_role;

-- Backfill av fullmaktens bolag. Bara entydigt härledbara rader ändras.
WITH derivable AS (
  SELECT p.id, c.company_id
    FROM public.powers_of_attorney p
    JOIN public.customers c ON c.id = p.customer_id
   WHERE p.company_id IS NULL
     AND c.company_id IS NOT NULL
     AND (p.customer_site_id IS NULL OR EXISTS (
           SELECT 1 FROM public.customer_sites cs
            WHERE cs.id = p.customer_site_id AND cs.company_id = c.company_id AND cs.customer_id = p.customer_id))
     AND (p.site_id IS NULL OR EXISTS (
           SELECT 1 FROM public.customer_sites cs
            WHERE cs.id = p.site_id AND cs.company_id = c.company_id AND cs.customer_id = p.customer_id))
     AND (p.metering_point_id IS NULL OR EXISTS (
           SELECT 1 FROM public.metering_points m
            WHERE m.id = p.metering_point_id AND m.company_id = c.company_id))
)
UPDATE public.powers_of_attorney p
   SET company_id = d.company_id
  FROM derivable d
 WHERE p.id = d.id AND p.company_id IS NULL;

SELECT public.gridex_record_data_attribution_anomaly_v1(
         c.company_id, 'poa_company_unresolved', 'powers_of_attorney', p.id,
         jsonb_build_object('reason',
           CASE WHEN p.customer_id IS NULL THEN 'customer_missing'
                WHEN c.id IS NULL THEN 'customer_not_found'
                WHEN c.company_id IS NULL THEN 'customer_company_missing'
                ELSE 'site_or_metering_point_in_other_company' END))
  FROM public.powers_of_attorney p
  LEFT JOIN public.customers c ON c.id = p.customer_id
 WHERE p.company_id IS NULL;

SELECT public.gridex_record_data_attribution_anomaly_v1(
         p.company_id, 'poa_metering_point_unresolved', 'powers_of_attorney', p.id,
         jsonb_build_object('reason', 'metering_point_not_in_company', 'metering_point_id', p.metering_point_id))
  FROM public.powers_of_attorney p
 WHERE p.company_id IS NOT NULL
   AND p.metering_point_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.metering_points m
                    WHERE m.id = p.metering_point_id AND m.company_id = p.company_id);

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.powers_of_attorney'::regclass
                    AND conname = 'powers_of_attorney_company_metering_point_fkey') THEN
    ALTER TABLE public.powers_of_attorney
      ADD CONSTRAINT powers_of_attorney_company_metering_point_fkey
      FOREIGN KEY (company_id, metering_point_id) REFERENCES public.metering_points (company_id, id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.powers_of_attorney p
                  WHERE p.metering_point_id IS NOT NULL AND p.company_id IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM public.metering_points m
                                     WHERE m.id = p.metering_point_id AND m.company_id = p.company_id)) THEN
    ALTER TABLE public.powers_of_attorney VALIDATE CONSTRAINT powers_of_attorney_company_metering_point_fkey;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.powers_of_attorney WHERE company_id IS NULL) THEN
    ALTER TABLE public.powers_of_attorney ALTER COLUMN company_id SET NOT NULL;
    ALTER TABLE public.powers_of_attorney DROP CONSTRAINT IF EXISTS powers_of_attorney_company_required;
  ELSIF NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conrelid = 'public.powers_of_attorney'::regclass
                       AND conname = 'powers_of_attorney_company_required') THEN
    -- Rader utan bolag finns kvar och är listade; nya rader måste ha bolag.
    ALTER TABLE public.powers_of_attorney
      ADD CONSTRAINT powers_of_attorney_company_required CHECK (company_id IS NOT NULL) NOT VALID;
  END IF;
END
$do$;

CREATE INDEX IF NOT EXISTS powers_of_attorney_company_metering_point_idx
  ON public.powers_of_attorney (company_id, metering_point_id) WHERE metering_point_id IS NOT NULL;

-- Återkallelsens tidpunkt följer statusen.
CREATE OR REPLACE FUNCTION public.gridex_power_of_attorney_revocation_stamp_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  IF NEW.status = 'revoked' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'revoked') THEN
    NEW.revoked_at := coalesce(NEW.revoked_at, statement_timestamp());
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'revoked' AND NEW.status IS DISTINCT FROM 'revoked' THEN
    NEW.revoked_at := NULL;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS powers_of_attorney_revocation_stamp_tg ON public.powers_of_attorney;
CREATE TRIGGER powers_of_attorney_revocation_stamp_tg
  BEFORE INSERT OR UPDATE OF status, revoked_at ON public.powers_of_attorney
  FOR EACH ROW EXECUTE FUNCTION public.gridex_power_of_attorney_revocation_stamp_v1();

-- De omfattningar som materialiserats ur fullmakten återkallas med den.
-- SECURITY DEFINER eftersom authorization_scopes skyddas av RLS; bolaget tas
-- alltid ur fullmaktsraden och krävs.
CREATE OR REPLACE FUNCTION public.gridex_power_of_attorney_revoke_scopes_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  IF NEW.company_id IS NULL OR NEW.status IS DISTINCT FROM 'revoked' THEN
    RETURN NEW;
  END IF;
  UPDATE public.authorization_scopes s
     SET status = 'revoked',
         revoked_at = coalesce(s.revoked_at, NEW.revoked_at, statement_timestamp()),
         updated_at = statement_timestamp()
   WHERE s.company_id = NEW.company_id
     AND s.customer_id = NEW.customer_id
     AND s.metadata ->> 'powerOfAttorneyId' = NEW.id::text
     AND (s.status IS DISTINCT FROM 'revoked' OR s.revoked_at IS NULL);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_power_of_attorney_revoke_scopes_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS powers_of_attorney_revoke_scopes_tg ON public.powers_of_attorney;
CREATE TRIGGER powers_of_attorney_revoke_scopes_tg
  AFTER INSERT OR UPDATE OF status ON public.powers_of_attorney
  FOR EACH ROW EXECUTE FUNCTION public.gridex_power_of_attorney_revoke_scopes_v1();
