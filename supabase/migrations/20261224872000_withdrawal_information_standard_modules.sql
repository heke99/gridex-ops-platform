-- Ångerinformation enligt lag 2005:59 2 kap. 2 § p 10, 2 a § och 10 a §.
-- Framåtmigrering; inga tidigare migreringar eller låsta versioner ändras.
--
-- 1. Ny publicerad standardversion av villkorsmodulerna withdrawal_right och
--    withdrawal_form: rätten, fristen 14 dagar, hur kunden ångrar sig, att
--    ångerfunktionen finns och var, högst ett år extra när informationen
--    uteblivit, samt lagens standardformulär. Texten är exakt den i
--    lib/customer-legal/withdrawalInformation.ts (jämförs med hash i testet).
--    Bolagens egna texter (tenant_legal_overrides) rörs inte, och redan
--    publicerade villkorspaket är frysta: ett bolags erbjudanden får den nya
--    texten när de publiceras på nytt.
-- 2. withdrawal_information_approved_versions: listan över de textversioner som
--    är granskade som FULLSTÄNDIG ångerinformation. Bara de räknas som bevis när
--    en sen ånger prövas (20261224873000). Äldre standardversioner saknar
--    uppgiften om ångerfunktionen och finns därför inte med.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table public.withdrawal_information_approved_versions (
  content_sha256 text primary key check (content_sha256 ~ '^[0-9a-f]{64}$'),
  module_key text not null check (module_key in ('withdrawal_right', 'withdrawal_form')),
  version_label text not null check (char_length(version_label) between 3 and 80),
  approved_at timestamptz not null default now()
);
comment on table public.withdrawal_information_approved_versions is
  'Plattformens lista över modulversioner (legal_template_versions.content_sha256) som är fullständig ångerinformation enligt lag 2005:59 2 kap. 2 § p 10. Ändras bara genom migrering.';
alter table public.withdrawal_information_approved_versions enable row level security;
alter table public.withdrawal_information_approved_versions force row level security;
revoke all on table public.withdrawal_information_approved_versions from public, anon, authenticated, service_role;
grant select on table public.withdrawal_information_approved_versions to service_role;

insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
values ('withdrawal_information_approved_versions', 'platform_shared',
  'Approved platform text versions of complete withdrawal information; no company or customer data.', null, 'migration:20261224872000')
on conflict (table_name) do nothing;

do $withdrawal_modules$
declare
  r record;
  v_template_id uuid;
  v_version integer;
  v_hash text;
begin
  for r in select * from (values
    ('withdrawal_right', $gridex$Information om ångerrätt$gridex$, $gridex$1. Din ångerrätt
Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det, utan att ange något skäl. Är den sista dagen en lördag, en söndag eller en helgdag kan du ångra avtalet till och med nästa vardag.

2. Så ångrar du avtalet
Du ångrar dig genom att lämna eller skicka ett tydligt meddelande om det till {{legal_name}}, {{company_address}}, {{customer_service_email}}. Det räcker att du skickar meddelandet innan ångerfristen har gått ut. Du kan använda ångerblanketten som hör till avtalet, men du måste inte göra det.

3. Var ångerfunktionen finns
Du kan också ångra avtalet på webben utan att logga in, med funktionen ”Ångra avtalet här”. Den finns via länken i mejlet med information om ångerrätt som du får efter att du har tecknat avtalet, och på Mina sidor under Mina avtal. Tecknade du avtalet via en signeringslänk finns den också på sidan där du signerade: öppna signeringslänken igen. När du har bekräftat att du vill ångra avtalet får du ett kvitto med tidpunkten.

4. Om du inte har fått fullständig information om ångerrätten
Då börjar ångerfristen inte löpa förrän du får informationen. Rätten att ångra avtalet upphör dock senast ett år efter den dag då ångerfristen annars skulle ha gått ut.

5. Om leveransen börjar under ångerfristen
Leveransen börjar under ångerfristen bara om du uttryckligen har begärt det. Ångrar du avtalet efter att leveransen har börjat på din begäran betalar du för den el som har levererats fram till att du ångrade dig. Har du inte begärt det betalar du inget för den elen.

6. Återbetalning
Har du betalat något som du ska få tillbaka betalar {{legal_name}} tillbaka det utan onödigt dröjsmål och senast inom 14 dagar från den dag vi fick ditt meddelande. Du får tillbaka pengarna på samma sätt som du betalade, om vi inte har kommit överens om något annat, och det kostar dig inget.$gridex$,
      '980b34f214de6ad8ab2df58b734c7d0857a9bbf0777a030189fccd1d132bf77d'),
    ('withdrawal_form', $gridex$Ångerblankett$gridex$, $gridex$Standardformulär för utövande av ångerrätten
Fyll i och skicka tillbaka det här formuläret endast om du vill ångra avtalet.

Till: {{legal_name}}, {{company_address}}, {{customer_service_email}}

Jag/Vi* meddelar härmed att jag/vi* frånträder mitt/vårt* köpeavtal avseende följande varor*/tjänster*: leverans av el, avtalsnummer ____________________

Beställdes den*/mottogs den*: ____________________

Konsumentens namn: ____________________

Konsumentens adress: ____________________

Konsumentens underskrift (endast om formuläret lämnas på papper): ____________________

Datum: ____________________

* Stryk det som inte gäller.$gridex$,
      'e3545d59f0ac87fae7a6284ef9b3bf771f6ae82432dd20196dfab45c4299a0ab')
  ) as seed(module_key, title, body, expected_sha256)
  loop
    select t.id into v_template_id from public.legal_templates t where t.module_key = r.module_key;
    -- En databas helt utan textbibliotek har inget att uppdatera; saknas bara den här texten är det fel.
    exit when v_template_id is null and not exists (select from public.legal_templates);
    if v_template_id is null then raise exception 'withdrawal_module_missing: %', r.module_key; end if;
    v_hash := encode(sha256(convert_to(r.title || E'\n' || r.body, 'UTF8')), 'hex');
    if v_hash is distinct from r.expected_sha256 then raise exception 'withdrawal_module_text_changed: %', r.module_key; end if;
    if not exists (select 1 from public.legal_template_versions v where v.legal_template_id = v_template_id and v.content_sha256 = v_hash) then
      select coalesce(max(v.version_number), 0) + 1 into v_version from public.legal_template_versions v where v.legal_template_id = v_template_id;
      insert into public.legal_template_versions (legal_template_id, version_number, version_label, title, body, variables,
        content_sha256, status, published_at, locked_at, created_at)
      values (v_template_id, v_version, 'ops-standard-2026-12-angerfunktion', r.title, r.body,
        array['company_address', 'customer_service_email', 'legal_name'], v_hash, 'published', now(), now(), now());
    end if;
    insert into public.withdrawal_information_approved_versions (content_sha256, module_key, version_label)
    values (v_hash, r.module_key, 'ops-standard-2026-12-angerfunktion')
    on conflict (content_sha256) do nothing;
  end loop;
end
$withdrawal_modules$;
