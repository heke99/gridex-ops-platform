# Nytt bolag utan dubbelarbete

## Vad hände i provet?

Vi skapade **Syntetisk Elhandel** i en lokal, tillfällig provdatabas med påhittade uppgifter. Vi använde registreringen `canonical_provision_company` två gånger med samma nyckel. Bolaget fick en startlista med elva väntande steg. Land var Sverige, miljön var prov och valet av väg var automatiskt med låst manuellt mottagarval. Ediel i drift, automatisk fakturering och fakturaexport var avstängda.

Före ändringen fick ett äldre bolag utan lista noll steg. När fem äldre grundmallar fanns fick ett nytt bolag dessutom fem publicerade texter utan eget beslut, däribland en fullmakt. Efter ändringen fanns alla fem mallarna kvar och det nya bolaget fick noll publicerade texter, avtalspaket eller avtalstilldelningar. Inga inbjudningar eller Ediel-meddelanden skapades. Inget skickades och ingen driftmiljö användes.

## Vad gäller för alla bolag?

| Steg | Förslag | Vad behöver göras? |
| --- | --- | --- |
| Register över nätägare, adresser och vägar för avtal och mätvärden | Gemensamt | Plattformen granskar och publicerar. En ändrad väg kräver ny kontroll. |
| Kontroll av mottagarens certifikat och godkända utfärdare | Gemensamt | Plattformen granskar förtroendet. Bolagets eget val av certifikat är separat. |
| Ombudets brevlåda och transport | Gemensamt | Kontrollera att den delade vägen fungerar. Varje bolag måste ha rätt att använda den. |
| Grundmallar för juridik och kundmejl | Gemensamt | Håll publicerade mallar tillgängliga. Varje bolag väljer sina avtalstexter. |
| Gemensam mejlspärr | Gemensamt | Plattformen beslutar separat. Ett nytt bolag får aldrig öppna spärren. |

## Vad behöver varje bolag göra?

Förvalen nedan omfattar både befintliga funktioner och de ändringar som anges i nästa avsnitt. Tillägg som portal, egna integrationer och fakturering gäller när bolaget ska använda dem.

| Steg | Förslag | Vem gör vad? |
| --- | --- | --- |
| Bolag eller egen arbetsyta | Måste väljas | Administratören kontrollerar organisation, namn, organisationsnummer, verksamhet, kontakt och eventuell koppling till huvudbolag. |
| Kortnamn, kundnummer och startläge | Automatiskt förval | Utgå från bolagsnamnet för kortnamn och kundnummerprefix när fälten lämnas tomma. Börja i prov. |
| Startlista | Automatiskt förval | Lägg till saknade steg. Bevara befintliga beslut. |
| Behörigheter | Måste väljas | Administratören väljer administratörer, roller, tillåtna funktioner och eventuella inbjudningar. |
| Juridisk profil | Automatiskt förval | Använd bolagets egna registrerade uppgifter som utkast. |
| Granskning av juridisk profil | Måste väljas | Bolaget bekräftar namn, adress, kontaktvägar och hur personuppgifter och klagomål hanteras. |
| Avtalstext, villkor och pris | Måste väljas | Bolaget väljer utgåva, mall eller egen godkänd text, erbjudande, pris och giltighet före publicering. |
| Fullmakt och ombud | Måste väljas | Bolaget väljer fullmakt och dokumenterar EDI-avtal, mandat, omfattning och giltighet. |
| Ediel i prov respektive drift | Måste väljas | Bekräfta rätt aktör, Ediel-id, marknadsroller och relation till ombudet för varje miljö. |
| Balansansvarig | Måste väljas | Elleverantören anger balansansvarig, område och giltighet. En ren tjänsteleverantör behöver ingen sådan koppling. |
| Certifikat | Måste väljas | Bekräfta eget certifikat eller godkänd ombudslösning för bolaget och miljön. |
| Adressval | Automatiskt förval | Använd godkända registervägar. Låt manuellt mottagarval vara låst. |
| Kontroll av transport och vägar | Måste väljas | Kontrollera bolagets anslutning och prov- och driftvägar var för sig. Utred luckor före start. |
| Anmälan och prov | Måste väljas | Dokumentera kvitto från Svenska kraftnät och godkända aktörstester per roll och meddelandetyp. Kontrollera provkörning med två bolag vid ombudsupplägg. |
| Avsändarnamn och kundservice | Automatiskt förval | Visa bolagets namn och föreslå dess egen kundservice för svar och kontakt. |
| Avsändare och kundmejl | Måste väljas | Bolaget kontrollerar adresser, domän, mallar och regler innan utskick tillåts. |
| Första godkännare och driftkontakt | Måste väljas | Bekräfta ansvariga per bolag. Claude hanterar förvalen separat. |
| Webbplats, kundportal och API | Måste väljas | Välj integration, klient, behörigheter och eventuella återanrop. Kontrollera kopplingen till rätt bolag. |
| Mätvärden och kundflöden | Måste väljas | Kontrollera beställning av mätvärden, mejl till nätägare, signering och kundautomatik innan de får användas. |
| Fakturering och export | Automatiskt förval | Låt automatisk fakturering och export vara avstängda från början. |
| Betalningar och fakturaval | Måste väljas | Bekräfta betalningsvillkor, fakturaleverantör, export och eventuella producentersättningar. |
| Driftstart | Måste väljas | Kontrollera aktuella underlag och spärrar. Ansvarig godkänner start för just detta bolag. |

## Vad ändras i del 27?

- Migreringen `20270120680646_company_start_defaults.sql` kompletterar listan för aktiva bolag och bolag under uppstart. En pausad eller inaktiv verksamhet väntar tills den åter öppnas. Även nya arbetsytor omfattas. Befintliga rader vinner alltid.
- De elva stegen täcker Ediel-aktör i prov och drift, balansansvarig, delad brevlåda, driftcertifikat, vägar i prov och drift, juridiska mallar, API-behörigheter, portal och kundautomatik. Listan ger vägledning. Den godkänner ingen åtgärd.
- Vid nyregistrering tas automatisk publicering från äldre mallar bort. Gemensamma mallar är fortsatt valbara. Befintliga utgåvor, avtal och pågående flöden ändras inte.
- På bolagets mejlsida föreslås den egna kundserviceadressen när mejlinställning saknas. Sparade val, även tomma fält, behålls. Förslaget sparas inte automatiskt och fyller inte i en avsändaradress.

## Så upprepas provet lokalt

Kör `node_modules/.bin/vitest run __tests__/company-start-defaults.test.ts __tests__/company-detail-disabled-email-readiness.test.ts` med projektets lokala provmiljö och nätspärr. Databasprovet kontrollerar även ett bolag med eget beslut och publicerad text samt ett pausat bolag som åter öppnas. Sidprovet kontrollerar förslaget och att en sparad tom adress förblir tom.

Underlag för stegen finns i `lib/onboarding/companyReadiness.ts`, `lib/ediel/tenant/supplierOnboarding.ts`, `lib/tenant/legalDefaults.ts` och [ägarguiden](../samling-20270102/AGARGUIDE.sv.md).
