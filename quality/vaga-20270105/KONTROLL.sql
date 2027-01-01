-- Del 20, efter 20270120680640–641 och 20270120680643. Endast läsning. Alla 10 rader ska visa ok.
WITH krav(funktion, summa) AS (
  VALUES
    ('gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)','7b8bc3e0b14237125752f15e626aaeed376e4234a472cc653924659f4b423ac2'),
    ('gridex_utilts_binding.check_metering_result_v1(public.metering_values,jsonb,text)','e9afc2948212073f79f6bde0bd460fb46bede61ae84f3bb00a7352f3f9dfa2a6'),
    ('gridex_e66_intake.source_probe_of_v1(uuid,uuid,text,integer,jsonb,text)','55a46c36fa6f5801a9c0e52f61677c7ce5687d06f6a97f729bfed8bfa44ec0df'),
    ('gridex_billing_source.basis_key_v1(uuid,uuid)','3b80e9e010b2d32586b1d78fce230bb66ab4b6db820b369d4dfe2d5d9b8468ce'),
    ('gridex_received_sources.supply_basis_key_v1(uuid,uuid)','1d2964f363f94091b81668e24f7816433b4ee055aa277dfce0fb74288505036a'),
    ('gridex_utilts_binding.remember_reading_v1(text,text,jsonb)','61dc581bc963be2a639f12ba7b9f54ee48c1eb17db26f53b6df7c16f83ca76d8'),
    ('gridex_utilts_binding.exact_keys_v1(jsonb,text)','8dce18d97199c5d64b49cfa6b2c87e8c7ac65dcb0c777ea7a9597cf0f7517e5b'),
    ('public.gridex_metering_supply_period_match_v1(uuid,uuid,timestamptz,timestamptz)','3beb838ac4d28b51a25e41cb164146a36c60f87229c9642a409366dcf56638e8'),
    ('public.gridex_metering_period_attribution_mode_v1(uuid)','36d2c1358d3c63051bbe862fc8a666840098a0aa4f08ebc1ea15be99c230a19f'),
    ('public.gridex_metering_value_period_anomalies_v1()','c75676b32b643723ed8bd8f3ce18d5696b156a3379cc97e12d7022ce26606616')
)
SELECT krav.funktion,
  CASE WHEN p.oid IS NULL THEN 'saknas'
       WHEN encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=krav.summa THEN 'ok'
       ELSE 'avviker' END AS resultat
FROM krav LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(krav.funktion)
ORDER BY krav.funktion;

-- Del 24, efter 20270120680642. Endast läsning. Alla 5 rader ska visa ok.
WITH krav(funktion, summa) AS (
  VALUES
    ('public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text)','b7fa91fb05abfd93ad54532dd2af789eae058074030fcfab39e02cdc53092c06'),
    ('public.gridex_ediel_answer_view_v1(uuid)','8f4b58a144763de7ba50f748e749eade4748238822bb73459fe8dd9680adc37e'),
    ('public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)','51319af24c88ea3c645cfbb2d5bdbb4454413fc7931112ff9557f5f9e36d6f29'),
    ('gridex_ediel_answers.customer_gaps_v1(uuid)','7e3163611b9f12986e12b681477d3934eeeca5a20c85b6724f3877d098d8dbc8'),
    ('gridex_case_overview.automatic_refusal_v1(uuid,uuid,timestamptz,timestamptz)','ea94af396df9c0ca58afb726d51b70ed0f75915c1fb61a02a0ec9a06b81b8d77')
)
SELECT krav.funktion,
  CASE WHEN p.oid IS NULL THEN 'saknas'
       WHEN encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=krav.summa THEN 'ok'
       ELSE 'avviker' END AS resultat
FROM krav LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(krav.funktion)
ORDER BY krav.funktion;
