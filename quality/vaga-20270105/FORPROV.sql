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
