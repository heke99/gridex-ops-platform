-- Del 24, efter 20270120680642. Endast läsning. Alla 5 rader ska visa ok.
WITH krav(funktion, summa) AS (
  VALUES
    ('public.ediel_z04_without_candidate_v1(uuid,uuid,text,text,text)','b7fa91fb05abfd93ad54532dd2af789eae058074030fcfab39e02cdc53092c06'),
    ('public.gridex_ediel_answer_view_v1(uuid)','8f4b58a144763de7ba50f748e749eade4748238822bb73459fe8dd9680adc37e'),
    ('public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)','302c9dcf8fd75573e68b7d74ced80b9158d303009e660ff958e018b7917a8d2d'),
    ('gridex_ediel_answers.customer_gaps_v1(uuid)','51de14dd17768db2cf28bf4141f1d376460c667d8c7126823fb0797cd7dc99ca'),
    ('gridex_case_overview.automatic_refusal_v1(uuid,uuid)','2b0316640946c2b7651b228b0f62bd445fe9289937ae6aa080e8e801708f552f')
)
SELECT krav.funktion,
  CASE WHEN p.oid IS NULL THEN 'saknas'
       WHEN encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=krav.summa THEN 'ok'
       ELSE 'avviker' END AS resultat
FROM krav LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(krav.funktion)
ORDER BY krav.funktion;
