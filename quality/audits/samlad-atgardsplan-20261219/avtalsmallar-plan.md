# Avtalsmallar med automatiska fält: plan (2026-12-20)

Ägarens uppdrag 2026-12-20: bolagets åtta avtal (Kvartspris, Rörligt månadspris, Mixpris Fast och Mixpris Förvaltat, var och en för privatperson och företag) ska fyllas i automatiskt. Kund-, anläggnings-, pris-, påslags-, avgifts-, kampanj- och avtalstidsuppgifter hamnar på rätt ställe. Varje fält som kan ändras ska gå att ändra när avtalet skickas. Samtycket till kvartspris och de andra kryssrutorna ska ingå i avtalet.

Källa: ägarens åtta PDF:er (endast i sessionen, inte i repot). En av dem, Rörligt månadspris företag, innehåller en verklig kunds namn, ett datum och fasta belopp (1,70 öre/kWh, 32 kr/mån). Dessa förs inte in i repot; de blir fält.

> **Status 2026-12-21:** steg A, B, D och E samt §7–§11 finns i koden. Före publicering av mallarna rättas R9 (uppsägning i dagar i erbjudanden), R12 (texten om vad som gäller efter bindningstiden ska följa §11.2 punkt 5) och R13 (okänt startdatum), se `README.md` avsnitt 3.

## 1. Läget i dag

- **Avtals-PDF:en** är en kort "avtalsbekräftelse" vars text är hårdkodad i `lib/customer-contracts/agreementPdf.ts`. Den visar villkorens titel och version men inte själva texten, och saknar personnummer/org.nr, anläggnings-ID, områdes-ID, elområde, adresser och moms för privatkunder.
- **Det finns ingen avtalsmall per produkt.** Bolagens juridiska texter (`tenant_legal_overrides`) fyller bara i bolagsuppgifter, och bara plattformsadmin kan ändra dem.
- **Värdena frysts** i prisögonblicksbilden och `signature_snapshot`, och PDF:en binds med `document_sha256`. Mallversion och dokumenthash finns inte i beviskedjan.
- **Data som saknas:** Mixpris Fast och Förvaltat skiljs inte åt; manuella avtal binds som kundtyp `both`; personalformuläret saknar Kvartspris; företrädare, betalningsvillkor per avtal, kampanjens slut, portföljnamn och visning med moms för privatkunder saknas.

## 2. Lösningen

### 2.1 Mallmodell (ny, per bolag)

- `contract_document_templates(company_id, product_key, customer_kind)`
  - `product_key` är något av `kvartspris`, `rorligt_manadspris`, `mixpris_fast` eller `mixpris_forvaltat`.
  - `customer_kind` är `private` eller `business`.
- `contract_document_template_versions` innehåller version, strukturerad kropp, `body_sha256` och använda fält. Status är utkast, publicerad eller ersatt. En publicerad version är oföränderlig (spärras i databasen), så ändringar görs som ny version.
- RLS: bolaget läser och skriver bara sina egna mallar. Publicering kräver behörighet och loggas.
- Produkter utan publicerad mall (fast pris, timpris) behåller dagens avtalsbekräftelse. Ingenting slutar fungera.

### 2.2 Mallformat

Mallen är en text med enkel markering, inte fri HTML.

- **Rubriker och text:** `#` och `##` ger rubriker. Stycken kan ha **fet** text och fält som `{{kund.namn}}`. Rader som börjar med `-` blir punktlistor.
- **Tabeller:** rader av formen `| Fast påslag | {{pris.paslag}} |`.
- **Kryssrutor:** `[ ] samtycke:kvartspris`, `[ ] fullmakt:information`, `[ ] fullmakt:byte`, `[ ] villkor:accept`, `[ ] ånger:tidig_start`, `[ ] bekräftelse:fast_andel`, `[ ] bekräftelse:förvaltning`.
- **Underskriftsblock:** för kunden och för bolaget.
- **Villkorsblock:** `{{#om tidsbestämt}}…{{/om}}`, `{{#om kampanj}}`, `{{#om ångerrätt}}`.
- **Kontroll vid publicering:**
  - okända fält och okända kryssrutor nekas;
  - fält som produkten kräver måste finnas;
  - en kvartsprismall måste ha kryssrutan för samtycke;
  - en privatmall måste ha ångerrättsavsnitt.

### 2.3 Fältregister (ett ställe, typat)

| Grupp | Fält |
|---|---|
| bolag | namn, org.nr, adress, e-post, webb, telefon, firmatecknare |
| kund | namn, personnummer eller org.nr, adress, telefon, e-post, fakturaadress, företrädare (B2B) |
| anläggning | adress, anläggnings-ID, områdes-ID, elområde, beräknad årsförbrukning |
| avtal | produkt, avtalstid (tills vidare, 12 eller 24 mån), bindningstid, planerad leveransstart, slutdatum, uppsägningstid, betalningsvillkor, betalningssätt, avtalsdatum |
| pris | påslag, månadsavgift, fast elpris, fast och rörlig andel (rörlig = 100 − fast), förvaltad andel, inköpsportfölj, kampanj/rabatt, kampanjperiod |
| fullmakt | giltighet (samma frysta val som fullmakten själv), omfattning |
| signering | namn, datum och tid, metod. Fylls i först vid signering |

- **Moms:** privatkund visar priset inklusive moms, företag exklusive moms. Detta styrs av mallens kundslag och avtalets momssats.
- **Saknade värden:** ett fält utan värde stoppar utskicket, så "XXX" kan aldrig hamna hos kunden.

### 2.4 Utskick, ändring och frysning

1. När avtalet skickas väljs bolagets publicerade mall för produkt och kundslag.
2. Fälten fylls från den frysta prisbilden, kunden och anläggningen.
3. Personalen ser en förhandsvisning och kan ändra de ändringsbara fälten. Det gäller påslag, månadsavgift, fast pris, andelar, portfölj, kampanj, kampanjperiod, avtalstid, leveransstart, uppsägningstid, betalningsvillkor och företrädare. Ändrade prisfält går tillbaka till avtalet och prisbilden, så att avtal, faktura och dokument alltid säger samma sak.
4. Det ifyllda dokumentet frysts på signeringsbegäran (`contract_document_snapshot`, sha256, mallversion). En ny länk efter en ändring ger ett nytt dokument, och den gamla länken återkallas som i dag.
5. Signeringssidan visar exakt det frysta dokumentet. Dess kryssrutor kopplas till de befintliga bevisen:
   - fullmakt information och byte → fullmaktens syften;
   - samtycke till kvartspris → `customer_legal_records`;
   - tidig start → `signing_early_start_choice_v1`;
   - villkor och bekräftelser → acceptansbevis.
   Kryssrutor som avtalet kräver måste vara ikryssade.
6. Efter signering skapas den slutliga PDF:en: dokumentet med kryssrutornas läge, signeringsuppgifterna på underskriftsraderna (namn, maskerat personnummer, tid, BankID-verifikation) och en sista sida med signeringsintyg. Den arkiveras och hashas som i dag, och mallversion och dokumenthash förs in i `signature_snapshot`.
7. Den slutliga PDF:en bifogas i paketmejlet (i stället för avtalsbekräftelsen), kan laddas ner i portalen och visas för personalen.

### 2.5 PDF-motor

En ny deterministisk motor med pdf-lib och inbäddad Noto Sans (finns redan) klarar rubriker, fet text, listor, tvåkolumnstabeller, kryssrutor, sidnummer och sidfot med avtalsnummer. Samma indata ger samma byte. Gamla arkiverade PDF:er renderas aldrig om.

### 2.6 Kanaler

- **Personalens utskick:** förhandsvisning, ändra och skicka. Formuläret är låst (#1489/#1522), så den delen blir en patch. Själva sidan och logiken läggs i nya filer.
- **Webbansökan:** samma frysta dokument och samma kryssrutor via API:t.
- **Portal:** nedladdning av det signerade avtalet (`app/portal/avtal` är låst och blir en patch; ny API-route).
- **Partner-API:** i senare steg.

### 2.7 Startmallar

De åtta dokumenten förs in som startmallar med fält i stället för XXX. Bolagsnamnet blir ett fält, så att mallarna kan användas av andra bolag. Varje mall provrenderas med syntetiska data, och testet kontrollerar att inga fält är olösta.

## 3. Brister i dokumenten som rättas eller behöver beslut

1. **Rörligt månadspris företag:** kundnamn, datum och belopp är hårdkodade. De blir fält.
2. **Fullmaktens giltighet** är skriven som "längst 90 dagar". Den blir ett fält med fullmaktens faktiska frysta giltighet, annars kan avtal och fullmakt säga olika saker.
3. **Företagsmallarna saknar fullmakt.** Ett leverantörsbyte kräver fullmakt, och onlinesignering av fullmakt för företag nekas i dag. Ägarbeslut behövs.
4. **Enskild firma** har ångerrätt enligt tidigare ägarbeslut, men företagsmallarna saknar ångerrättsavsnitt. Ägarbeslut behövs.
5. **Bolagets underskrift** ("För Gridex El AB, Underskrift") och "Avtalet ingås när den sista behöriga parten signerar". Ägarbeslut behövs om hur bolagets sida signeras.
6. **Bolagets telefonnummer** är "XXX" i alla mallar. Det blir ett fält från bolagsinställningarna.
7. **Kryssrutan för att acceptera villkoren** finns i mallarna men inte på dagens signeringssida. Den blir obligatorisk.
8. **Privatmallarna** säger att priserna är inklusive moms, men systemet visar i dag alltid exklusive moms. Det rättas för privatkunder.

## 4. Arbetspaket

| Steg | Innehåll | Beroende |
|---|---|---|
| A | Mallmodell, migration, tolk, fältregister, kontroll, HTML- och PDF-rendering, tester med två bolag | – |
| B | Admin: mallredigerare, förhandsvisning med provdata, publicering, versioner (nya routes) | A |
| C | Utskick: frysning, förhandsvisning och ändring, signeringssida (patch), slutlig PDF, bevis, mejl, portal | A |
| D | Datahål: produktnyckel, företrädare, betalningsvillkor, kampanjperiod, portföljnamn, moms för privatkund, Kvartspris i personalformuläret (patch) | A |
| E | De åtta startmallarna och provrendering | A |

Steg A görs först. B–E görs parallellt med åtskilda filer. Låsta filer levereras som patchar i `ui-paket/`.

## 5. Ägarbeslut 2026-12-20

1. **Mallredigering:** bara bolagets ägare ändrar och publicerar bolagets mallar. Varje publicering loggas och blir en ny, låst version.
2. **B2B-fullmakt:** samma fullmaktsavsnitt (information och byte) som i privatavtalen läggs in i företagsavtalen. Företrädaren signerar avtalet. Kravet på BankID och matchat personnummer ändrades i avsnitt 6.
3. **Enskild firma:** får B2B-mallen plus ångerrättsavsnittet och kryssrutan för tidig start. Texten säger uttryckligen att ångerrätten bara gäller kund som är enskild firma (enskild näringsidkare). För aktiebolag och andra juridiska personer tas avsnittet inte med.
4. **Bolagets sida:** avtalet utfärdas automatiskt i bolagets namn (t.ex. "Gridex El AB") med tidpunkt, utan firmatecknarens namn eller underskrift. Lagen kräver ingen sådan för elhandelsavtal; det räcker att avtalet och bekräftelsen lämnas på ett varaktigt medium. Avtalet ingås när kunden signerar.

## 6. Ägarbeslut 2026-12-20, andra omgången

1. **Felen i dokumenten rättas** enligt avsnitt 3. Varje rättelse listas i `lib/contract-documents/starter-templates/DIFFERENCES.md`.
2. **Fastpris och timpris får egna mallar** (`fastpris`, `timpris`) för privat och företag. De har samma struktur och villkor som bolagets övriga avtal, skrivs tydligt, och alla priser, avgifter, tider och datum är fält.
   - **Fastpris** får risk- och kostnadsinformation (12 kap. 23 §), meddelande 60–90 dagar före slutdatum (11 §), övergång till rörligt månadspris utan ny bindning och en brytavgift begränsad till direkt förlust för den fastprissatta elen (8 §).
   - **Timpris** får särskilt samtycke till dynamiskt elpris på samma sätt som kvartspris.
   - Den nyskrivna texten granskas av ägaren.
3. **Företrädaren** behöver inte signera med BankID, och ingen ID-kontroll krävs. Företrädarens namn anges vid utskick. Personnumret är frivilligt.
4. **Bolagets telefonnummer** saknas tills vidare. Fältet är frivilligt och telefonraden visas bara när ett nummer finns. Det gäller generellt: frivilliga fält används bara inom sitt villkor.

## 7. Ägarkrav 2026-12-20: det signerade avtalet sparas och skickas

- **Sparas:** det signerade avtalet (den fullständiga PDF:en från mallen med signeringsintyg) arkiveras oföränderligt och hashkontrollerat. Det ligger alltid under kundkortet hos rätt bolag, även när avtalet har avslutats. Fullmaktens PDF ligger på samma ställe.
  - Kundkortet har redan knappen "Ladda ner verifierad avtals-PDF" per avtal (`CustomerContractsCard.tsx`, låst #1489/#1522). Den börjar automatiskt visa det fullständiga avtalet.
- **Skickas:** en kopia mejlas till kunden direkt efter signering, som bilaga i paketmejlet. Mejlet är idempotent, så det går inte iväg två gånger. Misslyckade utskick försöks igen av den befintliga arbetaren.
- **Skicka igen:** personalen kan skicka en ny kopia från kundkortet. Kopian är exakt samma arkiverade bytes, och utskicket loggas. Knappen ligger i en låst fil och blir en patch; åtgärden läggs i en ny fil.
- **Portalen:** kunden kan ladda ner avtalet. Sidan är låst och blir en patch; API-routen läggs i en ny fil.

## 8. Ägarkrav 2026-12-20: mall för 100 % portföljavtal

- **Ny produktnyckel `portfoljpris`** för avtal där hela förbrukningen prissätts genom bolagets förvaltade inköpsportfölj, utan rörlig andel. I dag ger ett sådant avtal ingen mall. Efter ändringen mappas det till den nya nyckeln. Treledade blandningar har fortfarande ingen mall.
- **Mallarna** finns för privat och företag och följer strukturen i Mixpris Förvaltat utan spotdelen.
  - Alla priser, avgifter, portföljnamn, tider och datum är fält.
  - Texten förklarar tydligt hur priset beräknas, att kunden inte äger säkringarna och att det inte finns något pristak eller någon garanterad besparing.
  - Fullmakt ingår i företagsmallen. Ångerrätt gäller privatkunder och enskild firma.
  - Inget samtycke till dynamiskt pris, eftersom priset inte är dynamiskt.
- **Lagstöd** (elmarknadslagen 2026:1281, i kraft 2027-01-01):
  - Ingen brytavgift för konsumenter och småföretag, eftersom ett förvaltat pris inte är ett fast pris och avgift bara får tas för fastprissatt el (12 kap. 7–8 §§).
  - Meddelande 60–90 dagar före slutdatum vid tidsbestämt avtal (11 §).
  - Information om möjligheter, kostnader och risker tas med som god sed (23 §).
  - Ändrade villkor meddelas två månader i förväg med rätt att säga upp avtalet. Distansavtalslagen och avtalsvillkorslagen gäller också.
- **Texten är nyskriven** och markeras för ägarens granskning i `DIFFERENCES.md`. Läggs till i redigeraren och vid utskick automatiskt när den nya nyckeln är sammanfogad.

## 9. Ägarkrav 2026-12-20: påminnelser och automatisk förlängning

- **Vad som finns:** notisen för tidsbestämda avtal utan förlängning (`contract.end_information`, 12 kap. 11 §) skickas 60–90 dagar före slutdatum av ett befintligt jobb. Jobbet ligger i Codex röda zon och ändras inte här.
  - Avtal som förlängs automatiskt efter bindningstiden får i dag ingen notis.
  - Notisen skickar bara kundnamn och datum, inte vad som händer sedan.
- **Vad som byggs** (backend först; UI för kundkort och portal kommer efter, eftersom de filerna är låsta):
  - **Notis 60–90 dagar före bindningstidens slut för avtal som förlängs.** Den visar slutdatum, vad som händer sedan och priset eller hänvisning till prislistan. Den visar också hur kunden säger upp eller väljer en annan produkt, att bytet är kostnadsfritt (7 §) och var sammanfattningen av villkoren finns (15 §).
  - **Påminnelse** ett valbart antal dagar före slutet (standard 30, kan stängas av av ägaren).
  - **Bekräftelse** när avtalet har förlängts eller övergått till andra villkor.
  - **Avsändare:** notiserna skickas bara från bolagets verifierade domän och avsändaradress, aldrig från plattformens reservavsändare.
    - Är domänen inte verifierad hålls notisen och personalen får en uppgift.
    - Är domänen fortfarande overifierad nära lagens sista dag blir det ett pappersbrev, så att fristen aldrig missas.
  - **Adminsida** med avtal som löper ut eller förlängs de närmaste 120 dagarna och status per notis. Den har också knappen "Skicka nu", en varning om domänen inte är verifierad och inställningar för påminnelser.
  - **E-postmallar** som bolaget kan redigera. Standardtexten för den befintliga slutnotisen kompletteras med konsekvenserna.
- **Kontrolleras:**
  - att det befintliga jobbet inte registrerar en notis som skickad när den stoppats;
  - vad som faktiskt händer med priset när en fastprisbindning löper ut. Faktureringskoden ändras inte utan ett verifierat fel.

## 10. Ägarbeslut 2026-12-20: alla kundmejl från bolagets verifierade domän

- **Regeln:** alla mejl till kunder skickas bara från bolagets egen verifierade domän och avsändaradress, aldrig från plattformens reservavsändare. Det gäller bland annat:
  - avtal, signering, ånger, byte, välkomstmejl, fullmakt, anvisat avtal och notiser;
  - personalens manuella mejl till kunder;
  - fakturamejl, om plattformen skickar dem.

  Interna mejl och mejl till nätägare och leverantörer omfattas inte.
- **Utan verifierad domän:**
  - Kundmejlet hålls kvar och skickas automatiskt en gång när domänen verifieras. Mejl som väntat för länge listas för personalen i stället.
  - Bolaget får en uppgift "Verifiera avsändardomänen – kundmejl stoppas".
  - Mejl som lagen kräver får en uppgift om att skicka informationen per post.
  - En varning visas i admin.
- **Inställningen "fallback tillåten"** påverkar inte längre kundmejl.
- **Läget i ops-dev:** Gridex El AB har verifierad domän och påverkas inte. Testbolaget "gridex el 2" (onboarding) är inte verifierat, så dess kundmejl stoppas tills domänen verifieras.
- **Inloggnings- och inbjudningsmejl till portalen:** det kontrolleras om de skickas av Supabase Auth. I så fall byggs en "Send Email Hook" som ägaren aktiverar i Supabase.
- **Ändring i main (Codex #1567):** slutnotisen för tidsbestämda avtal skickas inte längre automatiskt. Varje avtal blir en uppgift för kontroll, eftersom avtalat sändsätt och pris efter avtalets slut inte kan styrkas.
  - Automatiskt utskick sker nu bara när avtalat sändsätt (e-post), produkt och pris efter slutet samt verifierad avsändare är kända. Annars blir det en uppgift med uppgifterna ifyllda.
  - En bolagsinställning anger vilken produkt som gäller efter ett tidsbestämt avtal.
  - Codex-filen ändras genom en patch.

## 11. Ägarkrav 2026-12-20: uppgifter vid utskick följer med hela vägen (nästa steg)

- **Anläggnings-ID vid utskick:**
  - När personalen skickar ett avtal och fyller i anläggnings-ID (eller ändrar ett saknat värde i förhandsvisningen) kommer det automatiskt in i avtalet.
  - Det registreras samtidigt på kunden, på kundens anläggning och mätpunkt hos rätt bolag. Det får aldrig skriva över ett annat värde utan att personalen bekräftar det.
  - Det följer med in i leverantörsbytet, så bytet använder samma anläggnings-ID som avtalet.
- **Samma sak för fullmakt, namn och övriga uppgifter:** det som anges vid utskick och signering följer med till nätägaren (fullmakten, kundens namn, personnummer eller org.nr och adress). Ingen uppgift ska behöva skrivas in två gånger.
- **Manuellt registrerade kunder:** signerade avtal och fullmakter ska kunna laddas upp, både när kunden läggs in och senare från kundkortet. Uppladdningen ska arkiveras med hash, synas under kundkortet och gå att använda för leverantörsbytet och mot nätägaren.
- **Läget i koden (kontrollerat 2026-12-20):**
  - Mallarna har redan fälten `anlaggning.id`, `anlaggning.omrades_id`, `anlaggning.elomrade` och `anlaggning.adress`.
  - Avtalsuppgifterna läser anläggnings-ID från kundens anläggning eller mätpunkt, men ett värde som anges vid utskick skrivs ännu inte tillbaka till kunden.
  - Kundintaget har fält för anläggnings-ID och uppladdning av signerat avtal och fullmakt.
  - Att uppladdade avtal mejlas till kunden ligger i patch 30.
  - Det som ska byggas och kontrolleras: tillbakaskrivningen till kunden vid utskick, kopplingen till leverantörsbytet, att uppgifterna följer med till nätägaren, och uppladdning från kundkortet för befintliga manuella kunder.

### 11.1 Ägarbeslut 2026-12-20: anläggnings-ID, områdes-ID och elområde är inte obligatoriska

- **Inte obligatoriska:** anläggnings-ID, områdes-ID och elområde behöver inte finnas när avtalet skickas eller signeras. Saknas de hämtas uppgifterna från nätägaren med stöd av fullmakten. Systemet gör det automatiskt.
- **Obligatoriska:** anläggningsadress, postnummer och ort. Systemet behöver dem för att hitta rätt nätägare och sedan sköta resten automatiskt.
- **Ändringar när arbetet återupptas:**
  - `anlaggning.id`, `anlaggning.omrades_id` och `anlaggning.elomrade` ändras från obligatoriska (`requiredIn: ALL` i `lib/contract-documents/fields.ts`) till frivilliga.
  - Mallarna skriver ut värdet när det finns, annars en text om att uppgiften hämtas från nätägaren med stöd av fullmakten.
  - Utskicket stoppas inte av att de saknas: `documentFacts` och signeringsflödet i steg C.
  - Anläggningsadress, postnummer och ort är kvar som obligatoriska.
- **Flöde efter signering:** adressen ger nätägaren, via den befintliga adressmatchningen (`lib/energy/pendingExactAddressResolution.ts`, `gridOwnerRequests.ts`). Därefter begärs saknade anläggningsuppgifter med fullmakten (`lib/customer-operations/facilityLookupAutomation.ts`). Svaret registreras på kunden och används i leverantörsbytet. Det kontrolleras att kedjan går hela vägen automatiskt, och luckor byggs.

### 11.2 Ägarbeslut 2026-12-20 (efter §11)

1. **Överskrivning:** personalen får skriva över anläggningsuppgifter efter signering och värden som nätägaren har verifierat, men bara efter uttrycklig bekräftelse och med auditrad.
2. **Mätpunkts-ID:** anläggnings-ID sparas även som mätpunkts-ID när det saknas.
3. **Fullmakt startar byte:**
   - En fullmakt som laddas upp på kundkortet startar byten som väntar på fullmakt.
   - Finns all information startar bytet.
   - Saknas uppgifter begärs de från nätägaren med fullmakten, och nästa steg börjar när svaret är godkänt.
4. **Uppladdning av fullmakter:** bolagets egen personal ska kunna ladda upp fullmakter från kundkortet, inte bara plattformens administratörer.
5. **Fastpris efter bindningstiden:**
   - Ett utgånget fast pris får inte fortsätta.
   - Bolaget får en notis innan bindningstiden går ut och väljer något av följande:
     - nya priser som avtalet automatiskt övergår till;
     - att avtalet automatiskt går vidare som ett fastprisavtal för områdets fastprisprodukt och priser.
   - Kundens förlängningsnotis ska ange det faktiska priset.
6. **Inloggningsmejl** (inbjudningar, lösenordsåterställning) går fortsatt från plattformens adress.
7. **Grenskydd för main:**
   - Kräv pr-certificate, clean-migration-replay, upgrade-migration-replay, verify och en godkännande granskning.
   - Sessionen får inte ändra GitHubs inställningar, så ägaren slår på det själv.

