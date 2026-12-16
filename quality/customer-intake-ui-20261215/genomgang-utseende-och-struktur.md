# UI-svep: utseende, mobil, tillgänglighet och struktur (2026-12-16)

Granskare: läsande UI-granskare. Inga filer i projektet har ändrats.

**Underlag:**
- Källkoden på nuvarande arbetskopia.
- `app/globals.css` byggdes med projektets egen Tailwind (`@tailwindcss/postcss`) mot testsidor i en egen mapp och renderades i Chromium (Playwright), i 390 och 1280 bildpunkters bredd. Uppmätta värden står vid fynden.
- En lokal utvecklingsserver startades inte, eftersom det saknas `.env` och det skulle kräva riktiga hemligheter. Övriga fynd bygger på källkoden.

**Inte upprepat:** det som redan står i `oversyn-enkelhet.md`, `rollgenomgang.md`, `textlista-personal.md`, `textlista-kund-och-plattform.md` och `huvudplan.md`. Det gäller menyernas antal och namn, roller, texter och ordval, kundkortets flikar, att formulären är långa, att "Teckna avtal" visar alla fält, felmeddelanden med databastext, och de stora filerna avtalssidan och kundformuläret. Här står bara nya fynd. Där ett fynd ligger nära något känt står det vad som är nytt.

**Allvar:** Hög = användaren ser fel eller kan inte läsa eller använda sidan. Medel = tydligt sämre att använda eller att underhålla. Låg = utseende eller ordning.

---

## 1. Sammanfattning

1. **Den gemensamma stilfilen skriver över sidornas egna färger och former** (U01–U06). Den här regeln var det viktigaste fyndet och är bekräftad i webbläsaren:
   - röda och gula varningsrutor i personaldelen får en grå ram;
   - ljus text i mörka kodrutor blir mörkgrå på svart, med kontrasten 2,7:1;
   - alla knappar får samma rundning;
   - kryssrutor blir 40 bildpunkter höga;
   - gallringsytans spalter blir alltid en enda spalt, även på dator.
2. **Fokusramen syns nästan inte.** Den gemensamma fokusmarkeringen har kontrasten 1,2:1 mot vit bakgrund (U07).
3. **På mobil går halva skärmen åt innan innehållet börjar**:
   - i kundportalen börjar innehållet 441 av 844 bildpunkter ner, och inget menyval visar var man är (U10);
   - i personaldelen tar den klistrade sidrubriken 171 bildpunkter hela tiden (U11), och 19 sidor har dessutom en andra rubrikruta med en andra h1 (U12).
4. **Tider visas i fel tidszon på cirka 25 ställen**, bland annat i revisionsloggen. Där används serverns tidszon i stället för svensk tid (U20).
5. **Samma byggsten finns i många kopior.** Det finns cirka 25 lokala varianter av statusmärke och nyckeltalsruta, 49 egna datumfunktioner trots att en gemensam finns, 9 egna räknefunktioner som beter sig olika vid fel, 150 egna utfällbara delar trots att en gemensam finns, och 5 färger för huvudknappen (U30–U35).
6. **Användaren får besked på tre olika sätt efter en knapptryckning.** Ett av sätten kastar fel och visar då hela felsidan i stället för ett meddelande (U40).

---

## 2. Fynd

### A. Gemensam stilfil (`app/globals.css`)

Bakgrund: Tailwind 4 lägger sina klasser i ett eget lager (`@layer utilities`). Regler i `globals.css` som står utanför lagret vinner därför alltid över sidans egna klasser, hur specifika klasserna än är. Den gemensamma stilfilen var tänkt att "ena utseendet", men tar i praktiken bort skillnader som sidorna medvetet har satt.

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U01 | Färg, varningar | **Hög** | `app/globals.css:224-226` | Alla rundade rutor med ram får grå ram (#e2e8f0). Det gäller även röda felrutor (`border-red-200`) och gula varningar (`border-amber-300`). Uppmätt: felrutans ram blev `rgb(226,232,240)` i stället för röd. Varningar och fel ser därför mer lika ut som vanlig information i hela personaldelen. Raderna 164–186, som ger rätt varningsfärg, skrivs över av den senare regeln | Ta bort regeln på rad 224. Låt sidornas egna ramfärger gälla |
| U02 | Kontrast | **Hög** | `app/globals.css:205-207` (med `!important`) | `text-slate-100/200/300` tvingas till #475569. Det är meningen för ljus bakgrund, men gör ljus text i mörka rutor nästan osynlig (kontrast 2,66:1, krav 4,5:1). Bekräftat i webbläsaren. Drabbar bland annat råa meddelanden och e-post i `app/admin/inbound-mail/[id]/page.tsx:380,385`, ansökningsdata i `app/admin/website-applications/[id]/page.tsx:277`, bevis i `app/admin/system/tenant-integrity/page.tsx:183`, `app/admin/contracts/page.tsx:1267` och `app/admin/platform/go-live/[companyId]/route-wizard/page.tsx:339`. Troligen även flera sidor under elmarknaden, som inte är granskade här | Ta bort tvånget för 100–300, eller begränsa det till rutor som inte är mörka. Bättre: rätta de få sidor som verkligen har för ljus text och ta bort hela "kontrastvakten" |
| U03 | Typografi, hierarki | Medel | `app/globals.css:201-203`, `172-174` | `text-slate-400/500/600` blir alla #334155. `text-emerald-700/800/900` blir alla samma gröna. Det finns alltså ingen skillnad mellan huvudtext och hjälptext, eller mellan rubrikgrönt och märkesgrönt. Hjälptexter, datum och förklaringar väger lika mycket som innehållet, och sidorna känns täta | Bestäm tre textnivåer (huvud, stöd, svag) som klarar 4,5:1 och använd dem direkt i komponenterna. Ta bort tvångsreglerna |
| U04 | Knappar | Låg | `app/globals.css:151-153` | Alla knappar i personaldelen får rundningen 0,9rem. Runda "piller" (`rounded-full`) och små knappar (`rounded-lg`) ser likadana ut. Uppmätt: 14,4 px på båda. Sidornas val syns inte, och det går inte att se vilken stil koden avser | Ta bort regeln. Inför en knappkomponent (se U35) |
| U05 | Formulär | Medel | `app/globals.css:231-236` | Alla `input` får `min-height: 2.5rem` och rundning 1rem, även kryssrutor och radioknappar. Uppmätt: kryssrutan blir 13 × 40 px, så raden blir hög och rutan hamnar högst upp i stället för mitt för texten. Datum- och filfält får samma rundning som textfält | Begränsa regeln till text-, nummer-, datum- och e-postfält samt `select` och `textarea` (`:not([type=checkbox]):not([type=radio]):not([type=file])`) |
| U06 | Layout, gallring | Medel | `app/globals.css:255-257` | I gallringsytan (`app/retention/**`) blir alla rutnät en spalt, även på dator, eftersom regeln står över `md:grid-cols-2`. Uppmätt: en spalt på 1280 px. Formulären i `finance-copies`, `invoice-files` och `process-journals/workspace.tsx` och bolagsväljaren blir onödigt långa | Ta bort regeln. Lägg `min-w-0` på barnen i stället, om det är radbrytning som var problemet |

### B. Fokus, rubriker och landmärken

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U07 | Fokus | **Hög** | `app/globals.css:56-59` | Den gemensamma fokusramen för länkar och knappar är grön med 22 % täckning: kontrast 1,23:1 mot vitt, där kravet är 3:1. Den som använder tangentbordet ser inte var fokus är på element utan egen fokusstil | Använd en hel färg, till exempel `#047857`, i 2–3 px med `outline-offset: 2px` |
| U08 | Fokus | Medel | `app/login/page.tsx:126,151,159`, och 28 filer med `outline-none` | Inloggningen och 27 andra filer tar bort ramen och ersätter den med en ljus ring (`focus:ring-slate-200/300`, `indigo-100`, `sky-100`), också cirka 1,2:1. Fokus i inloggningen syns knappt | Ta bort `outline-none`, eller använd en ring i 3:1 (till exempel `focus-visible:ring-emerald-700`) |
| U09 | Rubriker | Medel | `app/admin/page.tsx:328+341`, `app/admin/platform/usage/page.tsx:81+93`, `app/admin/operations/grid-owner-requests/[id]/page.tsx:399+404` och `465+487`, `app/admin/operations/switches/[id]/page.tsx:447+469`, `app/admin/mail-review/[id]/page.tsx:29+32` | Två h1 på samma sida: `AdminHeader` gör en, och sidan gör en till med ett annat namn. Startsidan har till exempel "Driftöversikt" och sedan "Dagens översikt för …". En skärmläsare hör två sidnamn. Seende ser två rubriker som säger nästan samma sak | En h1 per sida. Ge `AdminHeader` en plats för extra innehåll, så att sidans egen ruta kan visas utan egen h1 |
| U09b | Rubriker, portal | Medel | `app/portal/layout.tsx:30-32` | Kundportalens ram har h1 "Mina sidor", och varje sida har en egen h1 till ("Mina fakturor" och så vidare). Det blir alltid två h1 | Gör "Mina sidor" till vanlig text eller logotyp. Sidans rubrik ska vara den enda h1 |
| U09c | Landmärken | Låg | 57 filer i `app/admin/**` med egen `<main>`, till exempel `app/admin/metering/page.tsx:42`, `app/admin/operations/lagkrav/page.tsx:35`, `app/admin/customers/segments/page.tsx:113`, `app/admin/controltower/page.tsx:100`; och `app/portal/loading.tsx` | Sidor och laddningslägen lägger en `<main>` inuti ramens `<main id="admin-main">`. Skärmläsaren hittar då flera huvudområden, och "Hoppa till innehållet" landar fel | Byt till `<div>` eller `<section>` i sidorna. Ramen äger `<main>` |

### C. Mobil (390 px) och sidhuvuden

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U10 | Portal, mobil | **Hög** | `app/portal/layout.tsx:24-105` | Renderat i 390 px: rubriken, 9 menyknappar i fyra rader, e-postrutan och "Logga ut" tar 441 av 844 bildpunkter. Kunden ser bara sidans rubrik på första skärmen. Inget menyval visar var man är, eftersom det saknas `aria-current` och aktiv stil, och menyn saknar `aria-label` | På mobil: en rad med sidans namn och en menyknapp, eller en kort flikrad som går att rulla i sidled. Aktivt val med `aria-current="page"` och tydlig stil. E-post och "Logga ut" under ett kontoval. Görs tillsammans med H151 (fem menyval), så att det bara görs en gång |
| U11 | Personal, mobil | Medel | `components/admin/AdminHeader.tsx:25-27` | Sidhuvudet sitter fast (`sticky`, minst 88 px) med märke, bolagsnamn, h1 och undertext. Uppmätt: 171 px fast högst upp i 390 px, alltså 20 % av skärmen hela tiden. Fokuserade fält och ankarlänkar hamnar under huvudet (WCAG 2.4.11, fokus får inte döljas) | Låt huvudet sitta fast bara från `lg`. Visa inte undertexten på mobil, eller lägg den i sidans innehåll |
| U12 | Personal, dubbla rubrikrutor | Medel | 19 sidor med `AdminHeader` följt av en egen stor ruta med liten versal överrad, h1 och beskrivning, till exempel `app/admin/page.tsx:337-360`, `app/admin/platform/usage/page.tsx:89-100` | Två rubrikrutor efter varandra med nästan samma innehåll. På mobil hamnar arbetsytan ännu längre ner. Beskrivningarna skrivs dessutom i fetstil (se U36) | En rubrikruta per sida: `AdminHeader` med valfri plats för knappar. Den egna rutan behåller bara knapparna |
| U13 | Personal, mobil | Låg | `app/admin/layout.tsx:96-111` | "Logga ut" och e-postadressen finns bara längst ner på sidan, under allt innehåll. På långa sidor, som kundkortet och bolagskortet, måste man rulla till botten för att logga ut. E-posten visas dessutom i sidhuvudet på dator, alltså två gånger | Flytta "Logga ut" till sidomenyn eller ett kontoval högst upp. Visa e-posten på ett ställe |
| U14 | Personal, mobilmeny | Medel | `components/admin/AdminSidebar.tsx:124-130`, `87`, `111`; `components/admin/CustomerIntakeWorkspace.tsx:32` | Valet "Gå till sida" byter sida så fort valet ändras, och bolagsvalet skickar formuläret direkt. Med tangentbord, och i vissa webbläsare redan med piltangenterna, byts sidan eller bolaget innan användaren har bestämt sig (WCAG 3.2.2). Att listan är lång är redan känt. Det nya här är beteendet | Lägg till en "Gå"- eller "Byt"-knapp, eller ersätt med en riktig meny med länkar |
| U15 | Personal, meny på dator | Låg | `components/admin/AdminSidebar.tsx:139` | Menygruppernas nyckel innehåller sidans adress. Vid varje sidbyte stängs därför de grupper användaren själv har öppnat | Ta bort `pathname` ur `key` och låt öppet eller stängt läge följa användaren |
| U16 | Tabeller, mobil | Medel | Tre olika mönster: 1) rullning i sidled (cirka 57 filer med `overflow-x-auto` och `min-w-full`); 2) rader som blir kort vid olika brytpunkter: `max-xl` i `app/admin/users/page.tsx:345` och `app/admin/billing/page.tsx:675`, `max-lg` i `app/admin/work-queue/page.tsx:828`, `md` i `app/admin/customers/page.part-2.tsx:353`; 3) tabell utan något alls i `app/admin/gdpr/page.tsx:170,278`, `app/admin/gdpr/[caseId]/page.tsx`, `app/admin/facility-requests/page.tsx` och `app/admin/platform/api-clients/page.tsx` | Listorna beter sig olika på mobil. I kortmönstret döljs kolumnrubrikerna (`sr-only`), så seende ser värden utan etikett, till exempel en siffra utan "Anläggningar". I mönster 3 blir tabellen bredare än skärmen. Bara 7 filer har `<caption>` och 10 har `scope="col"` | En gemensam tabellkomponent med ett mönster: rullning i sidled med fast första kolumn, eller kort där varje värde har en synlig etikett. Samma brytpunkt överallt |

### D. Tider och format

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U20 | Tider | **Hög** | 28 ställen med `toLocaleString('sv-SE')` utan `timeZone`, bland annat `app/admin/audit/page.tsx:38` (revisionsloggen), `app/admin/users/page.tsx:26`, `app/admin/users/[id]/page.tsx:29`, `app/admin/companies/page.tsx:84`, `app/admin/companies/[id]/users/page.tsx:89`, `app/admin/companies/[id]/TenantPlatformControls.tsx:140`, `app/admin/operations/tasks/page.tsx:649`, `app/admin/partner-exports/page.tsx:193`, `app/admin/customer-info-requests/page.tsx:548`, `app/admin/billing/import/page.tsx:69`, `app/admin/billing/ai-parser/page.tsx:89`, `app/admin/contracts/page.tsx:483`, `app/admin/company-settings/page.tsx:106`, `app/admin/platform/work-queue/page.tsx:51`, `app/admin/platform/usage/page.tsx:23`, `app/auth/company-invite/page.tsx:31`, `components/admin/customers/CustomerBusinessActionsCard.tsx:147` och `CustomerProcessTimeline.tsx:83` | Sidorna visas på servern. Där används serverns tidszon (i molnet normalt UTC). Tiden visas då 1–2 timmar fel jämfört med sidor som använder `Europe/Stockholm` (21 ställen) och `formatAdminDateTime` i `lib/ui/format.ts:22`. I revisionsloggen och vid fakturaimport kan det leda till fel slutsatser om vem som gjorde vad och när. **Kontrollera först**, med en körning där `TZ=UTC` | Använd `formatAdminDateTime` och `formatAdminDate` överallt. Ett test som underkänner `toLocaleString('sv-SE')` utan `timeZone` i `app/**` |
| U21 | Format | Låg | 49 lokala `formatDate`/`formatDateTime` i `app` och `components`, trots `lib/ui/format.ts:17,22` | Samma datum visas på olika sätt på olika sidor, med eller utan sekunder och med olika tecken för tomt värde ("—", "–", "-", "Saknas") | Samma åtgärd som U20 |

### E. Dubbla komponenter

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U30 | Statusmärken | Medel | 7 `StatusBadge` (`app/admin/companies/page.tsx:87`, `companies/[id]/users/page.tsx:107`, `platform/legal-templates/page.tsx:47`, `components/admin/customers/CustomerOperationsCard.tsx:99`, `components/admin/masterdata/MeteringPointsTable.tsx:28`, `CustomerSitesTable.tsx:31`, `GridOwnersTable.tsx:13`), 4 `Pill` (`app/admin/page.tsx:127`, `messages/page.tsx:107`, `messages/[id]/page.tsx:34`, `components/admin/customers/CustomerLegalReadinessCard.tsx:97`), `ContractStatusBadge` i portalen och cirka 50 egna färgtabeller | Samma läge kan ha olika färg på olika sidor. "Info" visas till exempel i sky, blue eller indigo, och "fel" i red eller rose. Användaren kan inte lita på att färgen betyder samma sak | En `StatusBadge` med fasta toner (ok, väntar, fel, info, neutral) och en tabell från läge till ton, intill `STATUS_LABELS` |
| U31 | Nyckeltalsrutor | Låg | `StatCard` ×7, `KpiCard` ×3, `MetricCard` ×2, `Card` ×4, `Stat` ×2, `Kpi`, `Metric` (till exempel `app/admin/controltower/page.tsx:82`, `operations/page.tsx:46`, `operations/tasks/page.tsx:105`, `operations/switches/page.tsx:130`, `work-queue/page.tsx:876`, `data-quality/page.tsx:122`, `events/page.tsx:246`, `facility-requests/page.tsx:119`, `system-health/page.tsx:30`, `system/tenant-integrity/page.tsx:241`, `platform/usage/page.tsx:33`, `platform/analytics/page.tsx:151`, `components/admin/analytics/CustomerPortfolioViews.tsx:14`) | Översikterna ser olika ut: olika storlek, olika rundning, siffran över eller under etiketten, och ibland en länk, ibland inte. Ett okänt värde visas som "—" på vissa sidor och som "0" på andra (se U32) | En `StatCard` med `label`, `value` (där `null` visas som "Okänt"), `hint`, `href` och `tone` |
| U32 | Räkna i sidan | Medel | 9 egna `safeCount`/`safeRows`: `app/admin/page.tsx:78`, `controltower/page.tsx:49,62`, `inbound-mail/page.tsx:131,141`, `companies/[id]/page.tsx:242`, `companies/[id]/TenantPlatformControls.tsx:266`, `work-queue/page.tsx:287`, `system/auth-diagnostics/page.tsx:9` | Vid fel returnerar inkorgssidan `null` ("okänt", enligt egen kommentar "a failed count is unknown, never zero"). Driftöversikten returnerar i stället `0` om en tabell eller kolumn saknas. Samma fel kan alltså visas som "0 att åtgärda" på en sida och "okänt" på en annan, och en nolla kan lugna fel | En gemensam räknefunktion i `lib/`, som alltid ger "okänt" vid fel. Sidan visar då "Kunde inte räknas" |
| U33 | Utfällbara delar | Medel | 150 egna `<details>` i `app/admin` och `components/admin`. Den gemensamma `components/admin/ui/AdminDisclosurePanel.tsx` används i 14 filer | Den gemensamma komponenten öppnar sig när ett obligatoriskt fält inuti är tomt (`onInvalidCapture`) och när någon länkar dit. De egna gör inte det. Om ett obligatoriskt fält ligger i en stängd `<details>` händer ingenting när man trycker "Spara": webbläsaren kan inte visa felet. **Kontrollera** vilka av de 150 som innehåller fält med `required` | Använd `AdminDisclosurePanel` för alla utfällbara delar som innehåller formulär |
| U34 | Laddningslägen | Låg | 11 `loading.tsx`: `app/admin/loading.tsx` har ingen inre marginal, är animerad och har `aria-live`. De andra 10 (till exempel `app/admin/customers/loading.tsx`, `billing/loading.tsx`, `operations/loading.tsx`, `app/portal/loading.tsx`) har `min-h-screen`, egen bakgrund och `p-6`/`p-8`, men ingen animation och ingen text | Laddningen ser olika ut från sida till sida. Kommentaren i `app/admin/loading.tsx` säger att helskärmsvarianter gjorde navigeringen långsammare, men de finns kvar. Ingen variant har text för skärmläsare ("Laddar …"). Portalens variant lägger en extra `<main>` och en annan bakgrund (slate-50 mot ramens slate-100) | En `Skeleton`-komponent med dold text "Laddar …" och `aria-busy`. Ingen `min-h-screen` och ingen egen bakgrund |
| U35 | Knappar | Medel | Huvudknappar i fem färger: `bg-emerald-700` (137), `bg-emerald-800` (65), `bg-slate-950` (57), `bg-slate-900` (19), `bg-black` (3). Rundning `rounded-lg`, `xl`, `2xl` och `full` om vartannat | Användaren kan inte se vilken knapp som är huvudvalet. Svart och grönt används för samma sorts åtgärd ("Spara", "Skicka") på olika sidor, ibland på samma sida (till exempel `app/admin/billing/page.tsx:533` svart och grönt bredvid varandra) | En `Button` med varianterna `primary` (grön), `secondary` (vit med ram), `danger` (röd) och `ghost`, och ett läge för väntan (se U41) |
| U36 | Typografi | Låg | 176 stycken brödtext i `font-bold`/`font-black` (`text-sm font-bold leading-6`); 127 h2 i `font-black` mot 411 i `font-semibold`; h1 i tre vikter | Allt är fetstil, så inget sticker ut. Långa beskrivningar i fetstil är svåra att läsa | Brödtext i normal vikt. Rubriker i `semibold`. Ta bort `font-black` utom för siffror i nyckeltal |
| U37 | Formulärfält | Låg | 4 egna `Field` (`app/admin/billing/settings/DueDayDeviationForms.tsx:19`, `components/admin/customers/contracts/ContractForms.tsx:80`, `CustomerProfileSummary.tsx:34`, `CustomerSitesBusinessView.tsx:18`) och `Section` ×3. Bara 8 filer kopplar fel till fältet med `aria-invalid`/`aria-describedby`. Obligatoriska fält märks på fyra sätt ("Obligatoriskt", "(valfritt)", "(valfri)" eller inte alls) | Fel visas i en ruta överst men pekar inte ut fältet. Skärmläsaren säger inte vilket fält som är fel | En `FormField` med etikett, hjälptext, felmeddelande kopplat via `aria-describedby`, och ett sätt att märka valfria fält |

### F. Besked efter en knapptryckning

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U40 | Återkoppling | Medel | Tre sätt: `useActionState` med meddelande på plats (24 filer); `redirect` med `?message=`/`?status=` (11 filer); `Promise<void>` som kastar `Error` (32 åtgärdsfiler, till exempel `app/admin/operations/control-actions.ts:65-73`, som anropas via inbäddade åtgärder i `app/admin/outbound/page.tsx:148-158` och `app/admin/operations/page.tsx:318`) | När det lyckas händer ingenting synligt, sidan bara laddas om. När det misslyckas ersätts hela sidan av "Adminvyn kunde inte laddas" (`app/admin/error.tsx`), och användaren tappar sitt sammanhang. Samma sorts knapp ger olika besked på olika sidor | Ett mönster: åtgärden returnerar `{ok, message}` och sidan visar det i en ruta med `role="status"` eller `role="alert"`. Inbäddade `'use server'` i sidfiler (8 filer) flyttas till `actions.ts` |
| U41 | Väntan | Låg | 90 filer har något väntläge (`useFormStatus`/`pending`), 120 filer har formulär med `action=` | Många knappar ger ingen signal medan de arbetar, till exempel "Logga in" (`app/login/page.tsx:157`). Det leder till dubbelklick och dubbla åtgärder. Det gäller framför allt `Promise<void>`-åtgärderna i U40 | Bygg in väntläge i `Button` (U35) |
| U42 | Besked utan uppläsning | Låg | `app/login/page.tsx:101-111`, `app/teckna-avtal/page.tsx:22-24`, `app/login/forgot-password`, `update-password`, `app/auth/company-invite`, `app/auth/action`, `app/admin/platform/legal-templates`, `company-actor-status`, `contracts/villkorsandring`, `network-owners` | Felet eller bekräftelsen efter en omladdning visas utan `role="alert"`/`role="status"`. En skärmläsare säger inte "Fel e-post eller lösenord" | Lägg till `role` i en gemensam `Notice`-komponent |
| U43 | Bekräftelser | Låg | `window.confirm` i `components/admin/customers/CustomerProfileCard.tsx:333,437,481` och `components/admin/customer-login/CustomerLoginSetup.tsx:140`; andra sidor har egna bekräftelsesteg i sidan (till exempel `app/admin/customers/[id]/withdrawal-decision-form.tsx`) | Webbläsarens egen ruta på engelska eller enligt systemets språk, och utan bolagets stil, för just de farligaste åtgärderna: radera testkund och arkivera kund | En `ConfirmButton` med bekräftelse i sidan, som redan finns som mönster på andra ställen |

### G. Formulär på publika sidor

| Id | Område | Allvar | Fil:rad | Vad användaren upplever | Förslag |
|---|---|---|---|---|---|
| U50 | Teckna avtal | Medel | `app/teckna-avtal/page.tsx:38-93` | Inget fält har `autoComplete`. Mobilen fyller inte i namn, e-post, telefon och adress (WCAG 1.3.5). Postnummer och personnummer saknar `inputMode="numeric"`, så fel tangentbord visas. Bara e-post är märkt `required`, och inget fält visar vad som måste fyllas i. Att alla fält visas samtidigt är redan känt. Det här är nytt | `autoComplete` (`given-name`, `family-name`, `email`, `tel`, `street-address`, `postal-code`, `address-level2`), `inputMode`, och tydlig märkning av obligatoriska fält. Görs tillsammans med omgörningen av "Teckna avtal" |
| U51 | Portalens fakturalista | Låg | `app/portal/fakturor/page.tsx:68-97` | Hela raden är en enda länk med titel, period, förfallodag, belopp, läge och kWh. Skärmläsaren läser upp allt som länkens namn. Period och förfallodag saknar synlig etikett i mobilläge | Låt fakturans titel vara länken, med `dl`/`dt` för värdena. Eller ge länken ett kort namn med `aria-label` ("Faktura januari 2027, 1 234 kr") |

### H. Struktur i koden bakom sidorna

Avtalssidan och kundformuläret är redan kända. Här står bara de stora filer som inte nämnts.

| Id | Område | Allvar | Fil:rad | Vad det betyder för användaren och underhållet | Förslag |
|---|---|---|---|---|---|
| U60 | Stora sidfiler | Medel | `components/admin/customers/CustomerEdielOperationsCard.tsx` (1 721 rader, 29 funktioner), `app/admin/companies/[id]/page.tsx` (1 657, 40 funktioner, 6 databasfrågor), `app/admin/companies/[id]/TenantPlatformControls.tsx` (1 474), `app/admin/operations/integrity/page.tsx` (1 226), `app/admin/operations/switches/[id]/page.tsx` (1 174), `app/admin/operations/grid-owner-requests/[id]/page.tsx` (1 125, två helt olika sidvarianter med var sin h1), `app/admin/website-applications/page.tsx` (1 095, 24 funktioner), `app/admin/operations/page.tsx` (1 088), `app/admin/outbound/page.tsx` (929), `app/admin/work-queue/page.tsx` (883, 7 databasfrågor), `app/admin/inbound-mail/page.tsx` (813) | Visning, databasfrågor, behörighetsbeslut och formatering ligger i samma fil. Varje liten ändring av utseendet kräver granskning av hela filen. Det är därför fynd som U09 och U32 upprepas | Dela vid säkra gränser: `data.ts` (hämtning), `view-model.ts` (rena funktioner som går att testa) och `*View.tsx` (visning). Börja med `companies/[id]` och `grid-owner-requests/[id]`, som redan har två tydliga varianter |
| U61 | Databas i sidor | Medel | 54 av 145 sidfiler anropar `.from(...)` direkt, och 26 använder `supabaseService` (bred nyckel) i sidfilen, till exempel `work-queue/page.tsx`, `data-quality/page.tsx`, `billing/quality/page.tsx`, `pricing/portfolio-settlements/page.tsx` och `inbound-mail/[id]/page.tsx` (7 frågor var) | Inget fel för användaren i dag. Men bolagsfiltret måste läggas till för hand på varje rad i varje sida, och det går inte att testa utan att rendera sidan. Detta hör ihop med H93 men gäller visningslagret | Flytta läsningarna till `lib/<område>/read*.ts` med bolagsfiltret som obligatoriskt argument. Sidan anropar bara den funktionen. Ingen behörighet ändras |
| U62 | Väntetid | Låg | `app/admin/work-queue/page.tsx:509-516` | Läsningen görs i block om 100, två gånger per block (test och produktion), efter varandra. Arbetskön blir långsammare ju fler ärenden det finns | `Promise.all` över miljöerna, eller en läsning för båda. Mät före och efter |
| U63 | Bakgrunder | Låg | Rotens `body` har `bg-slate-50` (`app/layout.tsx:23`), men stilfilens gradient vinner. Personaldelen har `#f7fbf8` plus egen gradient, `/dashboard` har `#f6faf7` och portalen `bg-slate-100` | Fyra nästan likadana bakgrunder. Övergången mellan mellansidan och personaldelen blinkar lite | En bakgrundsfärg i `:root`, och ta bort de lokala |

---

## 3. Förslag i små steg

Varje steg kan granskas och testas för sig. Inget steg ändrar behörigheter eller bolagsgränser. Steg 1–3 rör bara utseende och kan göras före våg 3. Övriga steg passar in i del G, efter de punkter som anges.

**Steg 1 – Stilfilen slutar skriva över sidorna** (U01, U02, U04, U05, U06, U07)
- En PR, bara `app/globals.css`. Ta bort raderna 151–153, 201–207 och 224–226. Begränsa 231–236 till textfält. Ta bort 255–257. Gör fokusramen 56–59 till en hel färg.
- Kontroll: skärmbilder före och efter av inkorgsmeddelande, bolagskort, kundkort, startsida och gallring, i 390 och 1280 px. En tillgänglighetskontroll (axe) för kontrast och fokus.
- Risk: sidor som förlitat sig på tvångsfärgen kan bli för ljusa. Därför steg 2.

**Steg 2 – Ljus text som verkligen är för ljus** (U03)
- Sök efter `text-slate-400/300` på vit bakgrund och byt till stödtextfärgen (`text-slate-600`). En PR per mapp (`companies`, `customers`, `billing`, `operations`, `platform`).
- Kontroll: axe ger noll kontrastfel på de sidor som ändrats.

**Steg 3 – Fokus och rubriker** (U08, U09, U09b, U09c)
- 3a: Ta bort `outline-none` i inloggning och portal.
- 3b: En h1 per sida. `AdminHeader` får en plats för knappar, och portalens "Mina sidor" blir vanlig text.
- 3c: Ta bort de egna `<main>` i sidor och laddningslägen.
- Kontroll: ett test som räknar h1 och `main` i renderad HTML för ett urval av sidor.

**Steg 4 – Tider i svensk tid** (U20, U21)
- Byt till `formatAdminDateTime`, en mapp per PR. Börja med `audit`, `users` och `companies`.
- Kontroll: ett test som underkänner `toLocaleString('sv-SE')` utan `timeZone`, och en körning med `TZ=UTC`.

**Steg 5 – Gemensamma byggstenar** (U30, U31, U34, U35, U37, U42, U43)
- 5a: `components/ui/` med `Button`, `StatusBadge`, `StatCard`, `Notice`, `FormField`, `Skeleton` och `ConfirmButton`. Bara nya filer, med tester.
- 5b: Byt in komponenterna en mapp i taget. Varje PR tar bort de lokala kopiorna i den mappen.
- Kontroll: skärmbilder före och efter. Ett test att inga nya lokala `StatusBadge`/`StatCard` tillkommer.

**Steg 6 – Mobil** (U10, U11, U12, U13, U14, U15)
- 6a: Portalens sidhuvud. Görs tillsammans med H151, fem menyval. Mål: innehållet börjar högst 160 px ner i 390 px.
- 6b: Personalens sidhuvud sitter bara fast på dator. En rubrikruta per sida.
- 6c: "Logga ut" i menyn. Mobilmenyn och bolagsvalet byter först efter ett knapptryck.
- Kontroll: skärmbilder i 390 px. Mät var innehållet börjar.

**Steg 7 – Tabeller och utfällbara delar** (U16, U33, U51)
- 7a: En `DataTable` med ett mönster för mobil och synliga etiketter.
- 7b: Hitta `<details>` med `required` inuti och byt till `AdminDisclosurePanel`.
- Kontroll: ett test som skickar formuläret med tomt fält i stängd panel. Panelen ska öppnas och felet visas.

**Steg 8 – Besked efter knapptryck** (U40, U41)
- Gör om `Promise<void>`-åtgärderna så att de returnerar `{ok, message}`, en fil i taget. Börja med `operations/control-actions.ts`.
- Kontroll: ett test som visar att fel visas på sidan och att felsidan inte öppnas.

**Steg 9 – Ordning bakom sidorna** (U32, U60, U61, U62, U63) – i våg 3, efter H110
- 9a: En gemensam räknefunktion som ger "okänt" vid fel. Byts in på de 9 ställena.
- 9b: Dela de stora filerna, en per PR, i hämtning, beräkning och visning. Ordning: `grid-owner-requests/[id]`, `companies/[id]`, `work-queue`, `operations`.
- 9c: Flytta databasläsningar från sidor till `lib/`, med obligatoriskt bolagsargument.
- Kontroll: befintliga tester gröna, nya enhetstester för beräkningsdelen, och mätning före och efter för U62.

**Steg 10 – Publika formulär** (U50)
- Lägg till `autoComplete`, `inputMode` och märkning av obligatoriska fält i "Teckna avtal". Görs tillsammans med omgörningen av "Teckna avtal".

---

## 4. Begränsningar

- Ingen sida renderades med riktiga data. Fynden A och C (U01–U07, U10, U11) är bekräftade genom att projektets egen stilfil och de verkliga klasserna renderades i Chromium. Övriga fynd bygger på källkoden.
- U20 (tidszon) och U33 (fält i stängda paneler) behöver kontrolleras med en körning innan de räknas som bekräftade.
- Elmarknadens sidor (`app/admin/ediel/**`) är inte granskade. U02 och U07 gäller troligen också där, eftersom stilfilen gäller hela personaldelen.
- Antalen (till exempel 137 gröna knappar och 150 `<details>`) kommer från textsökning och är ungefärliga.
