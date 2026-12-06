-- Bokföringslagen 7 kap. 2 §: räkenskapsinformation bevaras t.o.m. utgången av
-- det sjunde kalenderåret efter utgången av det kalenderår då räkenskapsåret
-- avslutades. gridex_customer_retention_until_v1 räknade från kalenderåret för
-- kundens senaste affärshändelse, vilket bara stämmer när räkenskapsåret är
-- kalenderår. Ett brutet räkenskapsår (t.ex. 1 juli–30 juni) som avslutas året
-- efter händelsen gav ett år för kort lagring.
--
-- Schemat har inga räkenskapsårsuppgifter (companies, faktureringsinställningar
-- m.fl. saknar räkenskapsårsslut). Därför antas, som i
-- gridex_bookkeeping_retention_end_v1 (PR #1289, 20261205100000), senast möjliga
-- räkenskapsårsslut: händelse + 18 månader (ett räkenskapsårs maxlängd,
-- BFL 3 kap.). Lagring t.o.m. 31 december år(händelse + 18 mån) + 7, så
-- funktionen (som returnerar första tillåtna dag) ger 1 januari år(händelse +
-- 18 mån) + 8. Samma matematik som #1289:s helper + 1 dag; inlinad så att denna
-- migration inte beror på merge-ordningen.
--
-- Anropare (gridex_anonymize_customer_v1, gridex_customer_erasure_plan_v1 och
-- via planen förslag/godkännande/verkställande av radering) spärrar så länge
-- current_date < returvärdet. år(t + 18 mån) >= år(t), så datumet blir alltid
-- lika eller senare än tidigare: lagringen förlängs eller är oförändrad, aldrig
-- kortare. Funktionen skriver inte audit_logs och är inte audit19-pinnad.
-- Planhash: retainUntil för identity_master/accounting_records ingår i
-- omfattningen; ett godkänt raderingsförslag vars retainUntil flyttas får
-- customer_erasure_scope_changed och kräver nytt förslag + godkännande.
-- Exakt föregångare (hash, ägare, säkerhetsattribut, search_path) krävs.
-- Två föregångarhashar godtas: repokroppen (65621e2a…, med tre kommentarrader)
-- och produktionens kropp 228e23dc…, som är samma kropp med de tre
-- kommentarraderna borttagna (verifierat 2026-12-05 mot main 7e1421591).
BEGIN;

DO $retention_until_fiscal_year_preflight$
DECLARE p pg_proc%rowtype;
BEGIN
  IF (SELECT count(*) FROM pg_proc x JOIN pg_namespace n ON n.oid = x.pronamespace
      WHERE n.nspname = 'public' AND x.proname = 'gridex_customer_retention_until_v1') <> 1 THEN
    RAISE EXCEPTION 'retention_until_fiscal_year_exact_predecessor_required: overloads' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT p FROM pg_proc WHERE oid = 'public.gridex_customer_retention_until_v1(uuid)'::regprocedure;
  IF encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') NOT IN ('65621e2a1382faf6702b821732c03835afa688a7c74fdb93cff6a892a7a4ef93',
                                                          '228e23dcf2dfa699ae4581eed35a0955fe7c064c68ac18c0c584d65b4cff052d')
     OR p.proowner IS DISTINCT FROM 'postgres'::regrole::oid
     OR NOT p.prosecdef OR p.provolatile <> 's'
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog, pg_temp']
     OR p.prorettype IS DISTINCT FROM 'date'::regtype THEN
    RAISE EXCEPTION 'retention_until_fiscal_year_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
END $retention_until_fiscal_year_preflight$;

CREATE TEMPORARY TABLE gridex_retention_until_acl ON COMMIT DROP AS
  SELECT proacl::text AS acl FROM pg_proc WHERE oid = 'public.gridex_customer_retention_until_v1(uuid)'::regprocedure;

CREATE OR REPLACE FUNCTION public.gridex_customer_retention_until_v1(p_customer_id uuid)
returns date
language sql
stable
security definer
set search_path to 'public', 'pg_catalog', 'pg_temp'
as $function$
  -- BFL 7 kap. 2 §: kept to the end of the seventh calendar year after the
  -- calendar year in which the fiscal year ended. No fiscal-year data exists,
  -- so the latest possible fiscal-year end is assumed (last event + 18 months);
  -- anonymization is allowed from 1 January of the following year.
  select make_date(extract(year from last_event + interval '18 months')::int + 8, 1, 1)
  from (
    select greatest(
      (select max(coalesce(i.paid_at, i.issued_at, i.created_at)) from public.customer_invoices i where i.customer_id = c.id),
      (select max(coalesce(p.actual_end_date, p.end_date)::timestamptz) from public.customer_supply_periods p where p.customer_id = c.id),
      c.archived_at,
      c.lifecycle_closed_at,
      c.created_at
    ) as last_event
    from public.customers c
    where c.id = p_customer_id
  ) last_activity
$function$;

DO $retention_until_fiscal_year_postflight$
BEGIN
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.gridex_customer_retention_until_v1(uuid)'::regprocedure)
     IS DISTINCT FROM (SELECT acl FROM gridex_retention_until_acl) THEN
    RAISE EXCEPTION 'retention_until_fiscal_year_acl_changed' USING ERRCODE = '42501';
  END IF;
END $retention_until_fiscal_year_postflight$;

COMMIT;
