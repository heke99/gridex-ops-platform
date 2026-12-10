-- Ångerfristens sista dag flyttas till nästa vardag (ägarbeslut 2026-12-10,
-- lag (1930:173) om beräkning av lagstadgad tid, 2 §): infaller dag 14 på en
-- lördag, söndag, allmän helgdag (lag 1989:253), midsommarafton, julafton eller
-- nyårsafton får ångern lämnas nästa vardag.
--
--  1. Ny public.gridex_withdrawal_business_day_end_v1(timestamptz): tar en lagrad
--     frist, dess kalenderdag i Europe/Stockholm, flyttar den till nästa svenska
--     vardag och returnerar slutet av den dagen (23:59:59.999999 svensk tid).
--     Helgdagarna räknas fram för varje år (påsk enligt den anonyma gregorianska
--     algoritmen) med samma regler som lib/time/withdrawalDeadline.ts. IMMUTABLE,
--     search_path=pg_catalog, inte SECURITY DEFINER; EXECUTE återkallas från
--     PUBLIC, anon och authenticated (anropas av ägaren postgres inuti
--     registreringen nedan).
--  2. public.gridex_register_contract_withdrawal_case_v1: bara jämförelsen mot
--     den verifierade webbfristen ändras, till
--     p_received_at <= gridex_withdrawal_business_day_end_v1(fristen).
--     Det gäller även redan sparade avtal utan backfill. Kroppen patchas med
--     exakt ett ankare från exakt förbilden 9612c55e (20261124102730) till exakt
--     efterbilden 5078399b; ägare, SECURITY DEFINER, search_path och EXECUTE-
--     behörigheter bevaras (kontrolleras före och efter). Den lagrade
--     withdrawalDeadlineAt i ärendet behålls som rå dag 14; visningen flyttar
--     dagen (withdrawalLastDayForDisplay).
--  3. Signerings-/finalize-funktionerna ändras INTE: customer_contracts.
--     withdrawal_deadline_at och evidensen website_withdrawal_deadline_v1 förblir
--     slutet av rå dag 14. Både visning och beslut tillämpar vardagsflytten.
--  4. Audit19-pinnen för registreringsfunktionen omkvalificeras i den separata
--     forwarden 20261210400100 (9612c55e -> 5078399b).
BEGIN;

CREATE FUNCTION public.gridex_withdrawal_business_day_end_v1(p_deadline timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql
IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $business_day_end$
DECLARE
  v_day date := (p_deadline AT TIME ZONE 'Europe/Stockholm')::date;
  v_year integer;
  a integer; b integer; c integer; d integer; e integer; f integer; g integer;
  h integer; i integer; k integer; l integer; m integer;
  v_easter date;
  v_midsommarafton date;
  v_alla_helgon date;
  v_free date[];
BEGIN
  LOOP
    v_year := extract(year FROM v_day)::integer;
    a := v_year % 19;
    b := v_year / 100;
    c := v_year % 100;
    d := b / 4;
    e := b % 4;
    f := (b + 8) / 25;
    g := (b - f + 1) / 3;
    h := (19 * a + b - d - g + 15) % 30;
    i := c / 4;
    k := c % 4;
    l := (32 + 2 * e + 2 * i - h - k) % 7;
    m := (a + 11 * h + 22 * l) / 451;
    v_easter := make_date(v_year, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
    v_midsommarafton := make_date(v_year, 6, 19) + ((5 - extract(dow FROM make_date(v_year, 6, 19))::integer + 7) % 7);
    v_alla_helgon := make_date(v_year, 10, 31) + ((6 - extract(dow FROM make_date(v_year, 10, 31))::integer + 7) % 7);
    v_free := ARRAY[
      make_date(v_year, 1, 1),   -- nyårsdagen
      make_date(v_year, 1, 6),   -- trettondedag jul
      v_easter - 2,              -- långfredagen
      v_easter,                  -- påskdagen
      v_easter + 1,              -- annandag påsk
      make_date(v_year, 5, 1),   -- första maj
      v_easter + 39,             -- Kristi himmelsfärds dag
      v_easter + 49,             -- pingstdagen
      make_date(v_year, 6, 6),   -- nationaldagen
      v_midsommarafton,
      v_midsommarafton + 1,      -- midsommardagen
      v_alla_helgon,             -- alla helgons dag
      make_date(v_year, 12, 24), -- julafton
      make_date(v_year, 12, 25), -- juldagen
      make_date(v_year, 12, 26), -- annandag jul
      make_date(v_year, 12, 31)  -- nyårsafton
    ];
    EXIT WHEN extract(isodow FROM v_day) < 6 AND NOT (v_day = ANY (v_free));
    v_day := v_day + 1;
  END LOOP;
  RETURN ((v_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm') - interval '1 microsecond';
END
$business_day_end$;

REVOKE ALL ON FUNCTION public.gridex_withdrawal_business_day_end_v1(timestamptz) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.gridex_withdrawal_business_day_end_v1(timestamptz) IS
  'Slutet (Europe/Stockholm) av den svenska vardag som en lagrad ångerfrist flyttas till enligt lag (1930:173) 2 §.';

DO $withdrawal_business_day_comparison$
DECLARE
  signature constant regprocedure := 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,text,text,text,jsonb)'::regprocedure;
  before_function pg_proc%ROWTYPE;
  after_function pg_proc%ROWTYPE;
  comparison_anchor constant text := $comparison_anchor$        'withdrawalPossible',p_received_at<=signed_deadlines[1]::timestamptz
$comparison_anchor$;
  comparison_target constant text := $comparison_target$        'withdrawalPossible',p_received_at<=public.gridex_withdrawal_business_day_end_v1(signed_deadlines[1]::timestamptz)
$comparison_target$;
  definition text;
BEGIN
  SELECT * INTO STRICT before_function FROM pg_catalog.pg_proc WHERE oid=signature;
  IF NOT before_function.prosecdef
     OR before_function.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
     OR NOT has_function_privilege('service_role',signature,'execute')
     OR has_function_privilege('anon',signature,'execute')
     OR has_function_privilege('authenticated',signature,'execute') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='contract_withdrawal_business_day_owner_unknown';
  END IF;
  IF encode(sha256(convert_to(before_function.prosrc,'UTF8')),'hex') = '5078399b53f66bf602581310cf298bf9814008490f004b95a186714dad394177' THEN
    RETURN;
  END IF;
  IF encode(sha256(convert_to(before_function.prosrc,'UTF8')),'hex') <> '9612c55e0a2fea108b7117f2aecce7174868cd53c3ddabbe0d7c47d17ec4bc9b' THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='contract_withdrawal_business_day_preimage_unknown';
  END IF;
  definition := pg_catalog.pg_get_functiondef(signature);
  IF length(definition)-length(replace(definition,comparison_anchor,''))<>length(comparison_anchor) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='contract_withdrawal_business_day_anchor_required';
  END IF;
  EXECUTE replace(definition,comparison_anchor,comparison_target);
  SELECT * INTO STRICT after_function FROM pg_catalog.pg_proc WHERE oid=signature;
  IF encode(sha256(convert_to(after_function.prosrc,'UTF8')),'hex') <> '5078399b53f66bf602581310cf298bf9814008490f004b95a186714dad394177'
     OR (to_jsonb(after_function)-'prosrc') IS DISTINCT FROM (to_jsonb(before_function)-'prosrc') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='contract_withdrawal_business_day_postflight_mismatch';
  END IF;
END
$withdrawal_business_day_comparison$;

COMMIT;
