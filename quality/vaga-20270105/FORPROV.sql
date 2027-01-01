-- Del 20, före 20270120680640–641 och 20270120680643. Endast läsning. Alla 10 rader ska visa ok.
WITH krav(funktion, summa) AS (
  VALUES
    ('gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)','b9ebfe7588466f2717f5ce4579449e2a'),
    ('gridex_utilts_binding.check_metering_result_v1(public.metering_values,jsonb,text)','81a5f049353dc3ecc7feab1cc25cb479'),
    ('gridex_e66_intake.source_probe_of_v1(uuid,uuid,text,integer,jsonb,text)','293a462b9a8259b395a4667a3df2bbd4'),
    ('gridex_billing_source.basis_key_v1(uuid,uuid)','d41076985c06fada05274a08e6b907b6'),
    ('gridex_received_sources.supply_basis_key_v1(uuid,uuid)','5595f50f94b5b2f6e68231f3b073769b'),
    ('gridex_utilts_binding.remember_reading_v1(text,text,jsonb)','abe306dafd6fafb447b3c02f08a9540f'),
    ('gridex_utilts_binding.exact_keys_v1(jsonb,text)','193506c70c0a4c3d3ac8a413f2c3768a'),
    ('public.gridex_metering_supply_period_match_v1(uuid,uuid,timestamptz,timestamptz)','499f928fab91d6d9e332d9bada0058c1'),
    ('public.gridex_metering_period_attribution_mode_v1(uuid)','73660bef6e44591f7a3804a7c449030a'),
    ('public.gridex_metering_value_period_anomalies_v1()','77953fb19e9e143fa10ca2aee4f1aaea')
)
SELECT krav.funktion,
  CASE WHEN p.oid IS NULL THEN 'saknas'
       WHEN md5(p.prosrc)=krav.summa THEN 'ok'
       ELSE 'avviker' END AS resultat
FROM krav LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(krav.funktion)
ORDER BY krav.funktion;

-- Del 24, före 20270120680642. Endast läsning. Alla 3 rader ska visa ok.
WITH krav(funktion, summa) AS (
  VALUES
    ('public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text)','2314a6a2de9144cd16fa388d577cdb6a87efb6f2d81615ae97c49de34e157ae5'),
    ('public.gridex_ediel_answer_view_v1(uuid)','94ebe11ebae91b3e38effc2eef08d2103eb51f9e76e9df868b69220c12b0b3e7'),
    ('public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)','0284909f99836472278b45769ee4b43bbb4cd58ab992dcade071e97e0437a790')
)
SELECT krav.funktion,
  CASE WHEN p.oid IS NULL THEN 'saknas'
       WHEN encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=krav.summa THEN 'ok'
       ELSE 'avviker' END AS resultat
FROM krav LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(krav.funktion)
ORDER BY krav.funktion;
