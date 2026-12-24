-- 1.16e. Databasen uppfyller nu det som mätningen av bolagens åtskillnad kräver. Kravet är oförändrat.
--
-- * De elva kundnära tabellerna får tvingande radskydd. Postgres och service_role har BYPASSRLS och påverkas inte. Det gäller
--   också alla SECURITY DEFINER-funktioner som ägs av postgres. Rollerna som äger andra funktioner äger inte tabellerna, så
--   radskyddet gällde redan för dem.
-- * Inloggade och anonyma användare får inte längre skriva direkt i de fem tabeller som mätningen kräver. Systemet skriver dem
--   bara från servern. Läsrätten är oförändrad.
-- * manual_email_outbox stängs för anonyma användare. Radskyddet släppte aldrig fram någon rad till dem.
-- * Inkommande original som hålls utan bolag med avsikt (fel mottagare, eller inte möjligt att fördela) räknas inte som fel när
--   de är registrerade i den mottagningen. Alla andra rader utan bolag räknas som förut.
SET lock_timeout = '5s';

DO $migration$
DECLARE body text;
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('gridex_ediel_readiness.measure_tenant_integrity_v1()')) IS DISTINCT FROM '88f65cd1f69c460611e978a92a8e1990' THEN
    RAISE EXCEPTION 'tenant_tables_predecessor_required:measure' USING ERRCODE = '55000';
  END IF;
  body := regexp_replace(pg_catalog.pg_get_viewdef('public.gridex_runtime_operational_integrity_v3'::regclass), '[\s()]|public\.', '', 'g');
  IF body NOT LIKE '%FROMediel\_messagesWHEREediel\_messages.company\_idISNULL+%FROMediel\_outboxWHEREediel\_outbox.company\_idISNULL+%FROMbilling\_underlaysWHEREbilling\_underlays.company\_idISNULLAStenantless\_operational\_rows%' THEN
    RAISE EXCEPTION 'tenant_tables_predecessor_required:view' USING ERRCODE = '55000';
  END IF;
END $migration$;

ALTER TABLE public.customers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.customer_sites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.metering_points FORCE ROW LEVEL SECURITY;
ALTER TABLE public.customer_contracts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE public.metering_values FORCE ROW LEVEL SECURITY;
ALTER TABLE public.billing_underlays FORCE ROW LEVEL SECURITY;
ALTER TABLE public.customer_invoices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.grid_owner_information_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.manual_email_outbox FORCE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.ediel_messages, public.ediel_outbox, public.metering_values, public.billing_underlays, public.customer_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.manual_email_outbox FROM PUBLIC, anon;
-- Vakterna nedan gällde bara inloggade, som inte längre når tabellen. De behålls och gäller nu alla roller, så att en rättighet
-- som ges av misstag senare fortfarande möter dem. Den sista nekade bara anonyma, som inte har någon rättighet kvar, och tas bort.
ALTER POLICY tenant_lifecycle_select_guard ON public.ediel_outbox TO PUBLIC;
ALTER POLICY tenant_lifecycle_insert_guard ON public.ediel_outbox TO PUBLIC;
ALTER POLICY tenant_lifecycle_update_guard ON public.ediel_outbox TO PUBLIC;
ALTER POLICY tenant_lifecycle_delete_guard ON public.ediel_outbox TO PUBLIC;
DROP POLICY IF EXISTS tenant_lifecycle_anon_deny_guard ON public.manual_email_outbox;

-- Sant för ett original som mottagningen håller utan bolag: oförändrat sedan det togs emot, eller tömt med ett kvitto efter svaret.
CREATE FUNCTION gridex_unattributed_intake.is_registered_v1(m public.ediel_messages) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(gridex_unattributed_intake.is_birth_v1(m), false) OR (m.company_id IS NULL AND m.resolved_company_id IS NULL AND m.direction = 'inbound' AND m.raw_payload IS NULL
  AND EXISTS (SELECT FROM gridex_unattributed_intake.technical_births b JOIN gridex_unattributed_intake.wrong_recipient_erasures e
    ON e.source_message_id = b.source_message_id AND e.inbound_email_message_id = b.inbound_email_message_id AND e.payload_sha256 = b.payload_hash AND NOT e.is_copy
   WHERE b.source_message_id = m.id AND b.inbound_email_message_id = m.inbound_email_message_id AND b.environment = m.environment))
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.is_registered_v1(public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_unattributed_intake.unregistered_tenantless_messages_v1() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT count(*) FROM public.ediel_messages m WHERE m.company_id IS NULL AND NOT gridex_unattributed_intake.is_registered_v1(m)
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.unregistered_tenantless_messages_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_unattributed_intake.unregistered_tenantless_messages_v1() TO service_role;

CREATE OR REPLACE VIEW public.gridex_runtime_operational_integrity_v3 WITH (security_invoker='true') AS
 SELECT ( SELECT count(*) AS count
           FROM ( SELECT integration_api_clients.company_id,
                    COALESCE(NULLIF((integration_api_clients.metadata ->> 'environment'::text), ''::text), 'production'::text) AS environment
                   FROM public.integration_api_clients
                  WHERE ((integration_api_clients.profile_key = 'tenant_website'::text) AND (integration_api_clients.status = 'active'::text) AND (integration_api_clients.deleted_at IS NULL) AND (lower(COALESCE((integration_api_clients.metadata ->> 'primary'::text), 'true'::text)) <> ALL (ARRAY['false'::text, '0'::text, 'no'::text])))
                  GROUP BY integration_api_clients.company_id, COALESCE(NULLIF((integration_api_clients.metadata ->> 'environment'::text), ''::text), 'production'::text)
                 HAVING (count(*) > 1)) duplicate_groups) AS duplicate_primary_groups,
    ((gridex_unattributed_intake.unregistered_tenantless_messages_v1() + ( SELECT count(*) AS count
           FROM public.ediel_outbox
          WHERE (ediel_outbox.company_id IS NULL))) + ( SELECT count(*) AS count
           FROM public.billing_underlays
          WHERE (billing_underlays.company_id IS NULL))) AS tenantless_operational_rows,
    ( SELECT count(*) AS count
           FROM public.integration_api_clients
          WHERE ((integration_api_clients.status = 'active'::text) AND (integration_api_clients.deleted_at IS NULL) AND ((integration_api_clients.rate_limit_per_minute IS NULL) OR (integration_api_clients.rate_limit_per_minute <= 0)))) AS invalid_active_api_clients;

DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('gridex_ediel_readiness.measure_tenant_integrity_v1()'::regprocedure);
  found CONSTANT text := 'IF EXISTS (SELECT FROM public.ediel_messages WHERE company_id IS NULL) THEN';
BEGIN
  IF (length(definition) - length(replace(definition, found, ''))) / length(found) <> 1 THEN
    RAISE EXCEPTION 'tenant_tables_predecessor_required:measure' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, found, 'IF gridex_unattributed_intake.unregistered_tenantless_messages_v1() > 0 THEN');
END $migration$;
