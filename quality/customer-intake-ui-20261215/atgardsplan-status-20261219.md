# Åtgärdsplanen: läget 2026-12-19

Det här är läget för hela planen för gränssnitt, roller och kopplingar (API). Dokumentet ska fungera som utgångspunkt när flera Claude-agenter samarbetar.

Varje rad har ett id (H01–H214) från huvudplanen `huvudplan.md` i samma mapp. Där finns fler detaljer och vad som räknas som klart. Felen (F001–F027) finns i `fynd-register.md`.

Huvudgrenen var `f8324870b` när läget togs fram.

---

## 1. Kort sammanfattning

- **Klart och inne i huvudgrenen:** 15 PR med cirka 30 punkter. Det gäller:
  - rollernas knappar, länkar och sidor;
  - kundregistreringen;
  - tillgängliga namn;
  - avstängning av användare;
  - spotpriset;
  - ånger i Mina sidor;
  - svenska feltexter;
  - länkkontrollen;
  - sidnycklarna;
  - driftrollerna;
  - nekandesidan;
  - utestängning av teknisk integration;
  - svenska menynamn och rollnamn;
  - kundtexterna i Mina sidor.
- **Väntar på något annat:** 6 PR och några punkter. De väntar på ett beslut från ägaren, på databaskön, på en logg vi inte kommer åt, eller på att Codex-agentens öppna PR blir klara.
- **Inte påbörjat:** ungefär två tredjedelar av punkterna. Den största återstående delen är:
  - rollernas nya rättigheter, som kräver databaskön;
  - de flesta texterna;
  - kopplingarnas moduler;
  - utseendet;
  - förenklingen;
  - testerna i webbläsaren roll för roll.

---

## 2. Klart (inne i huvudgrenen)

| PR | Punkter | Vad som gjordes |
|---|---|---|
| #1500 | H01 | Granskningsdokument och huvudplan |
| #1501 | H02 (+H04) | Kundregistreringen kan skicka avtal direkt. Fel i kundportalen och publika sidor rättade |
| #1502 | H05 | Fält och knappar har namn som skärmläsare kan läsa |
| #1503 | H03, delar av H56 och H57 | Knappar, länkar och formulär visas bara för roller som får använda dem. Döda länkar borta |
| #1504 | H06 | Bolagsansvarig kan stänga av och återaktivera användare |
| #1506 | H31 (F004) | Bara Gridex kan importera och låsa spotpriset |
| #1507 | H200–H203 | Rollkontraktet: tester som visar att sidor, meny och länkar följer varje roll |
| #1508 | H32 (F005) | Bara kontots ägare kan ångra ett avtal i Mina sidor. Det sparas vem som gjorde det, och dubbla tryck ger samma kvitto |
| #1509 | H35 (F008–F010) | Personalen ser vanlig svenska i stället för databastext |
| #1510 | H37 (F020, F021) | Länkkontrollen följer sidregistret |
| #1511 | H38, H39 | Kundregistreringen har en egen sidnyckel. Sidor som bara är för Gridex nekar bolagens roller |
| #1512 | H33 (F006) | Driftens åtgärder kräver rätten och ett skrivbart medlemskap, inte adminmedlemskap. Control Tower har ett krav per kötyp |
| #1545 | – | Två kontroller väntar sig den svenska etiketten för juridikprofilen |
| #1551 | H26, H30, H61 (meny och sidrubriker), H62, H68 | Se avsnittet under tabellen |
| #1554 | H68b | Kundens statusar säger "byte av elavtal" och "Elmätare". Kunden och personalen har egna texter om underlaget till bytet |

Detta gjordes i #1551:
- En tydlig sida visas när någon saknar behörighet.
- Konton som bara är teknisk integration stängs ute från personalens sidor.
- Menynamn och rollnamn är på svenska.
- Kundtexterna i Mina sidor är enklare.

Annat som är klart:
- **H90:** fem gamla Codex-utkast är stängda: #913, #1044, #1048, #1049 och #1269. Grenarna är sparade.
- **H143 (F001):** felet är anmält till Codex-agenten i #840.
- **H160:** API-agentens arbete (#1468–#1471) är överlämnat till mig.
- **Genomgångar** med rapporter i mappen:
  - H171, H173 och H174, första varvet: `genomgang-api-och-atgarder.md`;
  - H172 (utseendet): `genomgang-utseende-och-struktur.md`;
  - första inventeringen för rensningen, H180: `genomgang-rensning.md`.

---

## 3. Påbörjat men väntar

| PR eller punkt | Läge | Vad som behövs | Vem |
|---|---|---|---|
| #1468 (API fas 1: partner- och supportbehörigheter, synlig åtkomstlogg. Ingår: H24) | Grön, godkänd av två granskare, inte inlagd | Partnernycklarnas engångsrättning (H10) måste köras i **varje miljö före driftsättning**. Annars förlorar partner läsåtkomsten | **Ägaren** bekräftar att den körs, och databasägaren kör den |
| #1469–#1471 (API fas 2–4: kontrakt, moduler, avveckling) | Staplade på #1468, inte granskade | Uppdateras från huvudgrenen en i taget. Två granskare per PR. Kontrollerna körs en gång | API-spåret (se avsnitt 5), efter #1468 |
| #1505 (H07: revisionsloggen visar vem och vilken kund) | Utkast | Databasändringen DB176 (#1499) måste byggas av producenten först | Databasproducenten |
| #1513 (H210: gemensamma stilfilen och fokusramen) | Godkänd av två granskare. En kontroll (`clean-migration-replay`) faller varje gång | Hela loggen finns bara i en fil som inte går att hämta härifrån. Någon måste läsa den | **Ägaren** laddar ned filen, eller en agent med åtkomst utreder |
| H08 | Ej påbörjad | Lägg tillbaka en rad i `TenantPlatformControls.tsx` när #1470 är inne | API-spåret |
| H10 och H164 | Ej påbörjad | Körboken för partnernycklarna i alla miljöer. Därefter kontrolleras partnerläsningen | Databasägaren och ägaren |
| H11 (#1174, signeringsgenvägen) | Öppen PR hos någon annan | Behöver göras klar av sin ägare. H71 bygger på den | Ägaren till #1174 |

---

## 4. Kvar att göra

### 4.1 Låst av andras öppna PR (rör inte filerna förrän de är klara)

Codex-utkasten **#1489** och **#1522** ändrar följande filer:
- kundsidorna;
- bolagsinställningarna;
- inbjudningssidan `app/auth/company-invite`;
- `lib/customer-portal/apiData.ts`;
- `app/portal/komplettera/page.tsx`;
- `lib/admin/apiGuards.ts` och `lib/admin/hrefAccess.ts`;
- bolagsgränsmatrisen i `quality/assurance/two-tenant-*`.

Därför väntar dessa punkter:
- **H27** (B16): fliken Fakturor och kundkontakter följer rollens läsrätt.
- **H40–H50:** fel på kundkortet och i kundformuläret, till exempel "Aktiv" direkt efter registrering, fält som aldrig sparas och knappar med fel namn.
- **H62, sista delen:** rätt rollnamn i inbjudan.
- **H64:** texter på kundkortet och i kundlistan.
- **H68, rest:** sidan Komplettera säger "Mätpunktsuppgift".
- **B10 för kopplingar:** teknisk integration utestängd även i `apiGuards.ts`.
- **H95:** inloggningen leder direkt till Översikt.

Andra öppna PR:
- **#1427:** H106, partnerplattformens tre likadana sidor.
- **#1430:** H103, en inställningssida per bolag.

### 4.2 Säkerhet (görs först)

| Id | Vad | Var |
|---|---|---|
| H20 | Kontrollen av avtalskanaler ska gälla samma bolag som handlingen, inte det valda bolaget (prisfyndet) | Fri |
| H21 | Alla inloggade kan läsa alla bolags inställningar. Läsningen ska begränsas | Databaskön |
| H22 | Nya bolag kräver att kundportalen styrker vem kunden är | Efter #1470 |
| H23 | Regel som hindrar nya kopplingar från att gå förbi bolagsspärren | Efter #1471 |
| H25 | Kan en kundreferens i händelser användas för att slå upp fel kund? Ska utredas | Fri |
| H28 | Cirka 15 tekniska elmarknadssidor går att öppna med direktlänk. De stängs för bolagens roller | Gul zon. Personalens elmarknadssidor, försiktigt |
| H29 | Ser prisgodkännaren kunders e-post på sidan Kundsynk? | Fri |
| H34 (F007) | Partner får fel kostnad per anrop och räknas dubbelt | Efter #1471 |
| H36 (F011–F014) | Utred fyra misstänkta fel: hela personnummer, fullmaktsrätt, att läsarkonton kan komplettera, och att en låst period kan öppnas med samma rätt som låser den | Fri. F013 rör `komplettera`, som är låst av #1489 och #1522 |
| H205 och H206 | Tester som visar att ett annat bolag nekas, och att kopplingar kräver rätt modul | H206 efter #1470 |

### 4.3 Det som säger fel sak

- **H51:** "Teckna avtal" blir "Ansök om avtal", och kvittot lovar inget avtal.
- **H52:** varje hinder för att publicera ett avtal får en länk "Åtgärda här". Rör avtalssidan, se avsnitt 6.
- **H53:** fel länk till juridikavsnittet.
- **H54:** nätbolagsärendets status visas för drift men nekas. Gul zon.
- **H55:** döda länkar på elmarknadens listor. Gul zon.
- **H56:** startsidan för läsroller. Resten av punkten.
- **H58:** databasens egen text visas aldrig. 13 ställen återstår, och en del anropas från elmarknadens kod.

Låsta av öppna PR (se 4.1): H40–H50.

### 4.4 Texter (en fil i taget)

| Id | Vad |
|---|---|
| H60 | Gemensam ordlista för kundlägen och fakturasteg. Tre rader i `lib/ediel/businessLabels.ts` är röd zon och begärs av Codex |
| H61, rest | Menynamn för elmarknaden, inkommande e-post och API-klienter |
| H63 | Fakturaorden: "Fakturaunderlag" blir "Fakturor" |
| H65 | 26 felmeddelanden från personalens åtgärder |
| H66 | Startsida, drift, arbetskö, bolagsinställningar, GDPR, nätbolag och mätvärden. Cirka 90 texter |
| H67 | Elmarknadssidornas formulär. Gul zon |
| H69 | Publika sidor. Cirka 30 texter |
| H70 | Plattformens texter. Cirka 170 texter. Delar kommer först efter #1470 |
| Små förslag | Kundetiketten "Behöver granskas" blir till exempel "Vi kontrollerar uppgifterna". "Vi förbereder bytet till oss" och "…bytet av elavtal" görs lika |

### 4.5 Rollerna gör sitt jobb (databaskön, en i taget, efter DB176)

Varje punkt består av:
- en ny rättighet i appen och i databasen;
- rollprofilen;
- ett test per roll;
- ett test att ett annat bolag nekas.

| Id | Vad |
|---|---|
| H71 | Ny rätt "skicka för signering" för kundtjänst, kundtjänstchef, sälj och drift. Kräver H11 |
| H72 | Kundtjänst ändrar kontaktuppgifter och adress på kundens begäran, men inte status |
| H73 | Driften sätter status på nätbolagsärenden, registrerar bortfall av balansansvar (lagkrav 2027-01-01) och svarar i supportärenden. En del ligger i röd zon och begärs av Codex |
| H74 | Fyra ögon vid publicering av avtal i säljkanal |
| H75 | Driftchefen godkänner GDPR-radering. Handläggare, driftchef och bolagsansvarig skickar fakturor. Sälj ser inga fakturor |
| H76 | Bolagsansvarig kan tilldela alla roller |
| H204 | Test: rollerna i databasen är desamma som i appen. Bör göras före H71 |

### 4.6 Kopplingarnas moduler och utvecklarsidan (efter #1469 och #1470)

- **H80–H83:** varje koppling har en modul, avstängda moduler syns, nya bolag får rätt förval, och varje modul har ett märke.
- **H84:** sidan "modulen är avstängd".
- **H85:** utvecklarsidan på svenska.
- **H86:** en sida per modul.
- **H170:** genomgång av 144 kopplingar.

### 4.7 Utseende

- **H210:** #1513, se avsnitt 3.
- **H211:** svensk tid överallt (F016).
- **H212:** mobilt sidhuvud och en h1 per sida (F017).
- **H213:** gemensamma byggstenar (F018).
- **H214:** ett enda sätt att visa besked efter knapptryck (F019).

### 4.8 Struktur, förenkling och rensning (våg 3)

- **H91–H94:** sidregister, rollregister, en ingång för behörighetskontrollen och skydd mot att menyn växer.
- **H96–H107:** en översikt, en arbetskö, ny meny per roll, kortare kundformulär, och färre dubbla sidor.
- **H108–H116:** städning bakom skärmarna.
- **H120 och H121:** en källa för kopplingarnas rättigheter, och skydd mot dubbla skrivningar.
- **H122 och H123:** modulbrytaren i databasen och borttagning av oanvända databasdelar. Görs sist, efter kontrollen H140.
- **H181–H189:** ta bort oanvända sidor, kod och beroenden. Bara när det är bevisat oanvänt.
- **H175 och H176:** genomgång av bakgrundsjobb, och genomgång av elmarknaden där vi bara läser.

### 4.9 Kontrollera först (bara läsning)

- **H140:** användningssiffror från alla miljöer.
- **H141:** antal personalnycklar.
- **H142:** granska de interna kopplingarna.
- **F002 och F003:** två kontrollskript faller även på huvudgrenen.
- **Elmarknadstestet z05:** faller mellan 00:00 och 01:00 svensk tid, eftersom testet jämför med fel datum. Det är Codex-agentens test och är anmält i #1554.

### 4.10 Senare

- **H130–H134:** efter 2027-03-31. Kontakta kvarvarande användare, ta bort gamla vägar och notislistan (beslut 3A), och ta fram en ny utgåva av beskrivningarna.
- **H150–H156:** nya funktioner. Till exempel att hålla tillbaka en faktura, en startguide för nya bolag och att 16 roller blir 8 (sist).

### 4.11 Bevis och slutkontroll

- **H207:** resor i webbläsaren roll för roll, i en lokal testmiljö med syntetiska data, med skärmbilder i mobil- och datorstorlek. Körs efter varje våg.
- **H208:** rolltesterna körs i varje PR. Det görs i dag för H200–H203.
- **H209:** slutkontroll med två oberoende granskare. Görs sist.

---

## 5. Förslag till uppdelning mellan agenterna

Varje spår har egna filer, så att två agenter aldrig skriver i samma fil. En agent tar ett spår i taget.

| Spår | Punkter | Kan starta nu? |
|---|---|---|
| 1. Kopplingar (API) | #1468–#1471, H08, H22–H24, H34, H80–H86, H170, H206 | #1468 när ägaren har bekräftat körboken. Resten i ordning efter den |
| 2. Säkerhet | H20, H25, H29, H36 (utom F013), H205, H204 | Ja |
| 3. Databaskön (**bara en agent**) | H21, H07 (#1505), H71–H76, H122, H123 | Efter DB176. Ordning: H21 → H07 → H71 → H72 → H73 → H74 → H75 |
| 4. Texter | H51, H53, H60, H63, H65, H66, H69, H70, H58, de små förslagen | Ja. En fil i taget. Inte filerna i 4.1 |
| 5. Utseende | #1513 (utredning), H211–H214 | Ja |
| 6. Webbläsartester | H207 (testanvändare per roll, syntetiska data) | Ja. Bara nya testfiler |
| 7. Utredningar | H140–H142, F002, F003, H175 | Ja. Bara läsning |
| Väntar | Kundsidorna (4.1), H28, H54, H55, H67 (gul zon), våg 3 och 4 | Senare |

En **samordnare** (förslagsvis den här sessionen) äger:
- `huvudplan.md`;
- den här filen;
- `fynd-register.md`.

Andra agenter skriver inte i dem. De rapporterar till samordnaren, som för in uppgifterna.

---

## 6. Regler för samarbetet

1. **Röd zon rörs aldrig.** Codex-agenten äger elmarknaden och har förtur. Det gäller:
   - `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`;
   - `app/api/ediel/**`, `app/api/{admin,internal,cron}/ediel/**`, `lib/ediel/**`;
   - `scripts/*ediel*`, `scripts/helpers/**`;
   - `__tests__/ediel*`, `__tests__/helpers/**`;
   - `.github/workflows/**`, `.agent-memory/masterplan-*`;
   - `lib/inbound-mail/**`;
   - `lib/customer-legal/obligations.ts` och `preliminaryBilling.ts`;
   - `lib/billing/invoiceApprovedDispatch.ts` och `underlayIntervals.ts`;
   - `app/admin/companies/actions.ts` och `app/admin/companies/[id]/page.tsx`;
   - `lib/time/**`, `vercel.json`;
   - `supabase/schema.sql`, typfilerna och manifesten.

   Det som behövs där begärs i #840, med fil, fel och test.
2. **Avtalssidan och produkterna rörs inte** utan ägarens besked.
3. **En skrivare per fil.**
   - Kontrollera öppna PR innan du börjar.
   - Rör inte filer som finns i någon annans öppna PR.
   - Rör inte andra sessioners `claude/*`-grenar.
4. **Reservera innan du skriver.** Säg till samordnaren vilket id du tar och vilka filer du rör. Du börjar när det är bekräftat.
5. **Databasändringar** går i kön, en i taget, hos en agent. De görs bara framåt. Gamla ändringar skrivs aldrig om.
6. **Färre PR och mindre CI.** Samla flera punkter i en PR per spår när filerna hänger ihop.
   - Pusha sällan.
   - Avbryt dina egna gamla körningar.
   - Läs alltid loggen innan du kör om något. Kör om högst en gång, och bara vid tydligt fel i infrastrukturen.
7. **Två oberoende granskare** innan något läggs in.
   - Den som skrivit koden granskar den inte själv.
   - Merge görs fäst vid granskat huvud, och bara när allt är grönt och utan konflikter.
8. **Bolagsgränsen är viktigast.**
   - Ett bolag får aldrig se ett annat bolags uppgifter.
   - Rättigheter, kontroller och spärrar får aldrig försvagas.
9. **Kontroller som ofta glöms bort:**
   - Kör `two-tenant-matrix-manifest` när du ändrar filer som bolagsgränsmatrisen pekar på.
   - Sök även i `e2e/browser/*.spec.mjs` när du ändrar en omdirigering eller en text.
10. **Inga hemligheter och inga riktiga kunddata** i kod, tester eller minne.
11. **Texter för kunder och personal** skrivs på vanlig svenska utan tekniska ord.
12. **Minnet:**
    - varje agent har en egen minnesfil;
    - minnesfilen uppdateras efter varje steg;
    - varje merge får en rad i handover.

---

## 7. Beslut som behövs från ägaren

1. Bekräfta att körboken för partnernycklarna (H10) körs i varje miljö före driftsättningen av #1468. Då kan #1468 läggas in.
2. Ladda ned felloggen för #1513 (`clean-migration-replay`), eller låt en agent utreda den på annat sätt.
3. Välj vem som är samordnare, och vilka agenter som tar vilka spår i avsnitt 5.
4. Ska de små textförslagen i 4.4 göras nu?
