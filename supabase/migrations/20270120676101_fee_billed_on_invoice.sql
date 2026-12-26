-- r4456, 25.23e: "faktureras" och "på slutfakturan" säger hur en avgift tas ut, inte att den gäller fakturan. Tillåtna avgifter som
-- "Startavgift för ny kund faktureras en gång" och "Brytavgift för avtal på slutfakturan" stoppas inte längre när koden är
-- okänd. "Avgift för faktura", "Avgift för fakturering" och "Avgift för slutfakturan" är fortfarande fakturaavgifter.
-- Samma ändring finns i isInvoiceFeeComponent.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $check$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.gridex_is_invoice_fee_component_v1(jsonb)'))
  IS DISTINCT FROM 'b220084991fd91cfcf538e32e9a485c7a5d74887b06217d58712fe45c3647bc9' THEN
  RAISE EXCEPTION 'invoice_fee_component_predecessor_changed' USING ERRCODE='55000';
 END IF;
END $check$;

CREATE OR REPLACE FUNCTION public.gridex_is_invoice_fee_component_v1(p_row jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 -- Samma Unicode-blanktecken som i isInvoiceFeeComponent, oberoende av databasens språk.
 WITH whitespace AS (
  SELECT U&'[\0009-\000D\0020\0085\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+' AS pattern
 ), codes AS (
  SELECT btrim(regexp_replace(lower(code),pattern,' ','g')) AS code, n
  FROM whitespace, unnest(ARRAY[p_row->>'component_code',p_row->>'componentCode',p_row->>'component_type',
   p_row->>'componentType',p_row#>>'{metadata,component_code}',p_row#>>'{metadata,component_key}']) WITH ORDINALITY AS t(code,n)
  WHERE code IS NOT NULL
 ), labels AS (
  SELECT nullif(btrim(regexp_replace(lower(label),pattern,' ','g')),'') AS label, n
  FROM whitespace, unnest(ARRAY[p_row->>'name',p_row->>'label',p_row->>'customer_name',p_row->>'invoice_line_name',
   p_row#>>'{metadata,customer_name}',p_row#>>'{metadata,invoice_line_name}']) WITH ORDINALITY AS t(label,n)
 ), words AS (
  SELECT coalesce((SELECT string_agg(code,' ' ORDER BY n) FROM codes WHERE code<>''),'') AS codes,
   coalesce(string_agg(label,' ' ORDER BY n),'') AS names,
   -- Behåll gränsen mellan två namn men ta bort tomma fält.
   coalesce(string_agg(label,chr(10) ORDER BY n),'') AS lines,
   'pappersfaktur|pappers[ _-]?avgift|paper[ _-]?invoice|invoice[ _-]?(administration[ _-]?)?fee|faktur[a-zåäö]*[ _-]?(administrations?[ _-]?)?avgift|avgift[ \n]för[ \n]((?!(e-?)?fakturer(as|ad|at|ade|ades|ats)(?![a-zåäö])|([ \n]på ((den|din|er|en|nästa|första|sista|kommande|samma|varje|vanliga|ordinarie|månadens) )*[a-zåäö]*|[ \n](i|till|vid|med|via) slut)faktur)[a-zåäö \n])*(e-)?faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))|avgift[ \n]för[ \n]([a-zåäö]+[ \n])*(kopi|utskrift|utskick|specifikation|papper)[a-zåäö]* på [a-zåäö \n]*faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))|avi(serings)?[ _-]?avgift' AS fee,
   coalesce(nullif(p_row->'conditions','null'::jsonb),p_row#>'{metadata,conditions}') AS conditions
  FROM labels
 )
 SELECT CASE
  WHEN EXISTS (SELECT FROM codes WHERE code LIKE '%discount%')
    OR btrim(regexp_replace(lower(coalesce(p_row->>'calculation_type',p_row->>'calculationType','')),(SELECT pattern FROM whitespace),' ','g')) LIKE 'discount%' THEN false
  WHEN EXISTS (SELECT FROM codes WHERE code IN ('invoice_fee','invoice_administration_fee')) THEN true
  WHEN concat(codes,' ',names) ~ 'påminn|paminn|krav|inkass|dröjsm|drojsm|reminder|collection|dunning|overdue|late[ _-]?(fee|payment)' THEN false
  WHEN coalesce(conditions->'invoice_delivery_methods'='["paper"]'::jsonb,false) OR codes ~ fee THEN true
  WHEN names ~ 'avgift för (att (e-?)?faktureras(?![a-zåäö])|(betalning|att betala) på ((en|din|er|vår|elektronisk) )*(e-?)?faktur(a|an|or|orna)(?![a-zåäö]))' THEN true
  -- En månadsavgift för själva pappersfakturan. "Månadsavgift, pappersfaktura ingår" är en vanlig månadsavgift.
  -- "Inkl." och "utan" räknas bara när de gäller fakturan, inte momsen, och "ingår ej" är en avgift.
  WHEN names ~ 'm[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*| )(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|m[åa]nadsavgift ?[:(–-] ?(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*((är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek))|(är )?(ingår|inte |ej |icke )))|m[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*)(e-?|elektronisk |elektroniska )?faktur(a|an|or|orna)(?![a-zåäö])(?!( (på|via|per|med|som) [a-zåäö-]+)?[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|pappersfaktur[a-zåäö]*[ ,:(–-]+m[åa]nadsavgift' THEN true
  -- Radens namn kan ange en fakturaavgift även om debiteringen sker månadsvis.
  WHEN lines ~ '(^|\n)(pappers[ _-]?avgift|((den|din|er|vår|dina|era|våra|varje|elektronisk|elektroniska) )*(e-?)?faktur(a|an|or|orna|ering|erings)([ _-]?|\n(?!avgift för ))(administrations?[ _-]?)?avgift|avgift[ \n](per|för)[ \n]((den|din|er|vår|varje|en|elektronisk)[ \n])*(e-?|pappers)?faktur(a|an|or|orna|ering))(?![a-zåäö])(?!( (på|via|per|med|som) [a-zåäö-]+)?[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[\n,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))' THEN true
  WHEN names ~ 'månadsavgift|manadsavgift' THEN false
  WHEN EXISTS (SELECT FROM codes WHERE code IN ('monthly_fee','fixed_monthly_fee','start_fee','break_fee',
   'variable_fee','spot_markup','fixed_markup','markup_ore_per_kwh','fixed_price','green_energy_fee','green_fee','elcertificate_fee','balancing_fee','environmental_fee')) THEN false
  -- Delas ett namn, "Faktura" och "Avgift", är det fortfarande en fakturaavgift.
  ELSE lines ~ fee OR lines ~ '(^|\n)\s*((den|din|er|vår|dina|era|våra|varje|elektronisk|elektroniska) )*(e-?)?faktur[a-zåäö]*\s*\n\s*(administrations?[ _-]?)?avgift|paper\s*\n\s*invoice|invoice\s*\n\s*(administration[ _-]?)?fee|avi(serings)?\s*\n\s*avgift' END FROM words
$$;
REVOKE ALL ON FUNCTION public.gridex_is_invoice_fee_component_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
