-- Standardtexten Avtalsbekräftelse (agreement_confirmation) finns i en version för alla kundtyper och
-- hör till även ett aktiebolags avtal. Den sa att bekräftelsen har "särskild information om ångerrätt
-- när den gäller", fast ett aktiebolag inte har någon ångerrätt (lag 2005:59 1 kap. 1 och 2 §§).
-- Konsumentens information om ångerrätt är egna texter (withdrawal_right och withdrawal_form,
-- 20261231872000) och påverkas inte.
--
-- En ny publicerad version läggs till. Tidigare versioner, bolagens egna texter och låsta
-- villkorspaket ändras inte: ett erbjudande får den nya texten när det publiceras på nytt.
-- Har plattformen redan en nyare text utan meningen händer ingenting.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $confirmation$
declare
  v_phrase constant text := ' samt särskild information om ångerrätt när den gäller';
  v_title text;
  v_body text;
begin
  -- The version that is in force: the same choice as gridex_materialize_legal_bundle_version.
  select v.title, v.body into v_title, v_body
  from public.legal_templates t
  join public.legal_template_versions v on v.legal_template_id = t.id
  where t.module_key = 'agreement_confirmation' and t.status = 'active'
    and v.status = 'published' and v.locked_at is not null
  order by v.version_number desc, v.published_at desc nulls last
  limit 1;
  if position(v_phrase in coalesce(v_body, '')) = 0 then return; end if;
  perform public.gridex_create_legal_template_version('agreement_confirmation', 'ops-standard-2026-12-avtalsbekraftelse',
    v_title, replace(v_body, v_phrase, ''), true, null);
end
$confirmation$;
