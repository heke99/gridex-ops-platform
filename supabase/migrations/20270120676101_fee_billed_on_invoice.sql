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
  SELECT nullif(btrim(regexp_replace(lower(line),pattern,' ','g')),'') AS label, row_number() OVER (ORDER BY n, part) AS n
  FROM whitespace, unnest(ARRAY[p_row->>'name',p_row->>'label',p_row->>'customer_name',p_row->>'invoice_line_name',
   p_row#>>'{metadata,customer_name}',p_row#>>'{metadata,invoice_line_name}']) WITH ORDINALITY AS t(label,n)
  CROSS JOIN LATERAL regexp_split_to_table(label,U&'[\000A\000D\0085\2028\2029]+') WITH ORDINALITY AS parts(line,part)
 ), distinct_labels AS (
  -- En upprepad fakturatext i name ska inte flyttas före kundens namn i metadata.
  SELECT label, max(n) AS n FROM labels WHERE label IS NOT NULL GROUP BY label
 ), words AS (
  SELECT coalesce((SELECT string_agg(code,' ' ORDER BY n) FROM codes WHERE code<>''),'') AS codes,
   -- Behåll gränsen mellan två namn men ta bort tomma fält.
   coalesce(string_agg(label,chr(10) ORDER BY n),'') AS raw_names,
   -- Avsluta varje fras vid första fakturaordet även om den sträcker sig över flera fält.
   'pappersfaktur[a-zåäö]*|pappers[ _\n-]?avgift|paper[ _\n-]?invoice|invoice[ _\n-]?(administration[ _\n-]?)?fee|faktur[a-zåäö]*[ _-]?(administrations?[ _\n-]?)?avgift|avi(serings)?[ _\n-]?avgift' AS fee_name,
   '((avgift|tillägg|kostnad|porto)\s(för|per)|utskick\sav)\s((?!faktur|(\s(på|med|utan)\s((den|din|er|en|nästa|första|sista|kommande|samma|varje|vanliga|ordinarie|månadens|elektronisk)\s)*(e-|[a-zåäö]*)|\s(i|till|vid|via)\sslut)faktur)[a-zåäö \n])*(e-)?faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))[a-zåäö]*|(avgift|tillägg|kostnad|porto)\sför\s((?![a-zåäö]*faktur)[a-zåäö]+[ \n])*(kopi|utskrift|utskick|specifikation|papper)[a-zåäö]*[ \n]på[ \n]((?!faktur)[a-zåäö \n])*faktur(?!er(as|ad|at|ade|ades|ats)(?![a-zåäö]))[a-zåäö]*' AS fee_action,
   '((den|din|er|vår|dina|era|våra|varje|elektronisk|elektroniska)[ \n])*(e-?)?faktur[a-zåäö]*([ _-]?|\n(?!avgift\sför\s))(administrations?[ _\n-]?)?avgift' AS split_fee,
   '(avgift|tillägg|kostnad|porto)\sför\s(att\s(e-?)?faktureras(?![a-zåäö])|(betalning|att\sbetala)\s(på|med)\s((en|din|er|vår|elektronisk)\s)*(e-?|pappers)?faktur(a|an|or|orna)(?![a-zåäö]))' AS delivery_fee,
   '(^|\n|[+;]) ?(?<![:(–-]\s)(extra\s|administrations|m[åa]nads)?' AS fee_start,
   '(?![a-zåäö])(?!(\s(på|via|per|med|som)\s[a-zåäö-]+)?[\s,:(–-]*(är\s)?(ingår(?!\s*(ej|inte|icke|moms))|inkludera[dts](?!\s*(ej|inte|icke|moms))|inkl(\.|usive)?(?=\s*($|[,;)–-])|\si\s|\sm[åa]nadsavgift)|utan\s([a-zåäö]+\s)?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)?\s?(kr|sek)))' AS fee_end,
   'påminn|paminn|krav|inkass|dröjsm|drojsm|reminder|collection|dunning|overdue|late[ _\n-]?(fee|payment)' AS other_fee,
   coalesce(nullif(p_row->'conditions','null'::jsonb),p_row#>'{metadata,conditions}') AS conditions
  FROM distinct_labels
 ), charges AS (
  -- Ett undantag får bara omfatta fakturatjänsten direkt efter det, aldrig en annan avgift på samma rad.
  SELECT words.*, fee_name || '|' || fee_action AS fee, regexp_replace(raw_names,
   '(?<![a-zåäö])(inkl(\.|usive|uderar|uderas|uderad|uderat|uderade)?|utan|ingen|inga|(?<!(ingår|inkludera[dts])\s)(ej|inte))\s(extra\s)?(' || delivery_fee ||
   '|((administrations)?(avgift|tillägg|kostnad|porto)\s(för|per)\s)?((en|ett|den|de|din|er|vår|dina|era|våra|alla|varje|extra|elektronisk|elektroniska|månatlig|månatliga|att|få|skicka|(kopi[a-zåäö]*|utskrift|utskick|specifikation|papper)\s(av|på)|skickad|skickade|utskickad|utskickade)\s)*(' || fee_name || '|(e-?|slut)?faktur[a-zåäö]+))', '#', 'g') AS named_fees
  FROM words
 ), assessed AS (
  -- Håll ihop påminnelsen med fakturan den gäller även över fältgränser. Lämna nästa avgift kvar.
  SELECT charges.*, CASE WHEN concat(codes,' ',raw_names) ~ other_fee THEN
   regexp_replace(regexp_replace(named_fees, '(?<![a-zåäö])([a-zåäö-]+\s(för|vid)\s((en|ett)\s)?)?[a-zåäö]*(' || other_fee || ')[a-zåäö]*' ||
    '(\s(om|av)\s((en|den|de|din|dina|er|era|vår|våra|elektronisk|elektroniska|obetald|obetalda|förfallen|förfallna)\s)*(e-?|pappers)?faktur(a|an|or|orna)(?![a-zåäö]))?', '@', 'g'),
    ' ?\((ej|inte|ingen|inga|utan)\s((en|ett)\s)?@\)', '', 'g')
   ELSE named_fees END AS lines
  FROM charges
 )
 SELECT CASE
  WHEN EXISTS (SELECT FROM codes WHERE code LIKE '%discount%')
    OR btrim(regexp_replace(lower(coalesce(p_row->>'calculation_type',p_row->>'calculationType','')),(SELECT pattern FROM whitespace),' ','g')) LIKE 'discount%' THEN false
  WHEN EXISTS (SELECT FROM codes WHERE code IN ('invoice_fee','invoice_administration_fee')) THEN true
  -- En månadsavgift för själva pappersfakturan. "Månadsavgift, pappersfaktura ingår" är en vanlig månadsavgift.
  -- "Inkl." och "utan" räknas bara när de gäller fakturan, inte momsen, och "ingår ej" är en avgift.
  WHEN replace(lines,chr(10),' ') ~ 'm[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*| )(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|m[åa]nadsavgift ?[:(–-] ?(pappersfaktur[a-zåäö]*|faktura på papper)(?![a-zåäö]*[ ,:(–-]*((är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek))|(är )?(ingår|inte |ej |icke )))|m[åa]nadsavgift( för (att (få|skicka) )?((en|ett|din|dina|er|era|den|de|alla|varje|månatlig|månatliga|skickad|skickade|utskickad|utskickade) )*)(e-?|elektronisk |elektroniska )?faktur(a|an|or|orna)(?![a-zåäö])(?!( (på|via|per|med|som) [a-zåäö-]+)?[ ,:(–-]*(är )?(ingår(?! *(ej|inte|icke|moms))|inkludera[dts](?! *(ej|inte|icke|moms))|inkl(\.|usive)?(?= *($|[,;)–-])| i | m[åa]nadsavgift)|utan ([a-zåäö]+ )?(kostnad|avgift|tillägg)|gratis|kostnadsfri|0([,.]0+)? ?(kr|sek)))|pappersfaktur[a-zåäö]*[ ,:(–-]+m[åa]nadsavgift' THEN true
  -- Radens namn kan ange en fakturaavgift även om debiteringen sker månadsvis.
  WHEN lines ~ (fee_start || '(' || fee || '|' || delivery_fee || '|' || split_fee || ')' || fee_end) THEN true
  WHEN concat(codes,' ',raw_names) ~ other_fee THEN false
  WHEN coalesce(conditions->'invoice_delivery_methods'='["paper"]'::jsonb,false) OR codes ~ fee THEN true
  WHEN lines ~ 'månadsavgift|manadsavgift' THEN false
  WHEN EXISTS (SELECT FROM codes WHERE code IN ('monthly_fee','fixed_monthly_fee','start_fee','break_fee',
   'variable_fee','spot_markup','fixed_markup','markup_ore_per_kwh','fixed_price','green_energy_fee','green_fee','elcertificate_fee','balancing_fee','environmental_fee')) THEN false
  ELSE lines ~ ('(' || fee || '|' || delivery_fee || ')' || fee_end) END FROM assessed
$$;
REVOKE ALL ON FUNCTION public.gridex_is_invoice_fee_component_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
