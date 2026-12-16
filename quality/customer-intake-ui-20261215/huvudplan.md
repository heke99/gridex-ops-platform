# Huvudplan – alla punkter, en ägare

Datum 2026-12-16. Bara plan. **Inget rättas förrän ägaren säger start.**

Ägarens uppdrag (2026-12-16):
- *"du ska skapa en plan här och du ska äga alla punkter senare och rätta alla fel."*
- *"du ska få ta över api och jobben den skulle göra. dessutom ska du under tiden du rättar kolla efter andra fel i ui och api men kolla på att rensa det som inte behövs och säkerställa allt fungerar korrekt enligt roller."*

Planen har därför fyra delar utöver de kända felen:
- **Del L:** att ta över API-agentens jobb;
- **Del M:** att leta efter nya fel medan jag rättar;
- **Del N:** att rensa bort det som inte behövs;
- **Del O:** att bevisa att allt fungerar enligt rollerna.

Det här dokumentet är den enda listan över allt som ska göras: gränssnitt, roller, texter, API och struktur. Den här sessionen (gren `claude/happy-albattani-uq13mu`) äger varje punkt och rättar den. Övriga dokument i mappen är underlag:

| Dokument | Innehåll |
|---|---|
| `oversyn-enkelhet.md` | Fel område för område och målbild |
| `rollgenomgang.md`, `rollmatris.md` | Roll för roll, sida för sida |
| `plan-rattning.md` | Besluten B1–B20, undersökningar och kodbilaga |
| `textlista-personal.md` (260) och `textlista-kund-och-plattform.md` (339) | Varje text som ska ändras |
| `arkitektur-och-samordning.md` | Register, lager, områden, API-agentens 38 punkter |
| `plan-ui-och-api.md` | Zoner, databaskö, vågor, beslut 1–10 |
| API-agentens `ATGARDSLISTA.md` | På grenen `claude/adoring-goldberg-t8f65q`: varje API-punkt med filer och klart-kriterier |

---

## 1. Ägarskap

### 1.1 Jag äger

Varje punkt i avsnitt 4. För varje punkt gäller:
- jag skriver testet först;
- jag rättar och kör kontrollerna;
- jag lägger fram en liten PR och följer den tills den är inne.

Det gäller också hela API-delen och API-agentens jobb:
- **API-punkterna 5–38** är mina sedan 2026-12-16, bekräftat av ägaren direkt till API-agenten.
- **Uppföljningen av API-agentens fyra PR (#1468–#1471)** tar jag också över:
  - omkörningar;
  - granskare;
  - uppdatering från huvudgrenen;
  - merge i rätt ordning;
  - körboken för partnernycklar.

  Överlämningen sker vid en bestämd punkt (H160), så att en part i taget skriver på deras grenar. Tills dess sköter API-agenten den.

### 1.2 Det jag inte får göra själv – och vem som gör det

Projektets regler kräver att vissa saker görs av en viss part. Där äger jag förberedelsen och uppföljningen, men själva handlingen görs av någon annan.

| Vad | Vem gör handlingen | Vad jag gör |
|---|---|---|
| Bygga om databasbilden efter en ny databasändring | Ordinarie producent | Skriver databasändringen och testerna, ställer den i kön, följer upp |
| Ändringar i elmarknadens röda zon (`plan-ui-och-api.md` 3.1) | Codex-agenten R44.3 | Beskriver felet och ber om ändringen i #840, eller ber om en avgränsad överlämning av exakt fil |
| Ny utgåva av gränssnittsbeskrivningarna (API 20–22) | Utgåveansvarig | Förbereder underlaget |
| Köra engångsrättningen för partnernycklar (API 4) i test, förproduktion och produktion | Databasägaren | Kontrollerar efteråt att det fungerar |
| Stänga de fem gamla Codex-utkasten (beslut 6) | Ägaren, eller jag om ägaren ber om det | – |
| Lägga in i huvudgrenen | Leveransägaren, efter två oberoende granskare | Jag mergar aldrig min egen PR |

### 1.3 Regler för varje punkt

Detaljerna står i `plan-ui-och-api.md` avsnitt 3 och 5:
- **Zoner:** röd zon rörs aldrig. I gul zon ändras bara texter och vilka knappar som visas, och bara när Codex-agenten inte arbetar i filen.
- **Databaskö:** elmarknadens DB176 går först. Sedan en databasändring i taget, med tidsnummer efter den senaste i huvudgrenen.
- **Före varje steg:** hämta huvudgrenen, kontrollera öppna PR och #840, och skriv en kort anmälan i #840 när en fil i gul zon tas.
- **Efter varje steg:**
  - typkontroll, lint och RBAC-granskning;
  - tvåbolagsmatrisen (citerade rader högst tre rader bort);
  - tester för berörda filer;
  - elmarknadens gränssnittskontroller om gul zon berörs.
- **Test som visar beteendet**, inte tester som läser koden som text. Varje ändrad rättighet testas i en riktig databas i minnet, både mot appens roller och mot ett annat bolag.
- **Två oberoende granskare** per PR.

---

## 2. Beslut – alla tagna

| Beslut | Innehåll |
|---|---|
| B1–B20 | Mina förslag i `plan-rattning.md` avsnitt 2 gäller. Ägaren gav mandatet: "du tar besluten som du anser bäst" |
| Ägarens tillägg 2026-12-15 | B12: adress på kundens begäran. B14: driften svarar i supportärenden. B17: handläggare, driftchef och bolagsansvarig skickar fakturor. Tre ändringar behålls |
| 1A | Nya bolag: webbplats, Mina sidor och händelser på, övriga av |
| 2A | Utvecklarsidan på svenska |
| 3A | Notislistan via kopplingen tas bort. E-post och lagkravsnotiser finns kvar |
| 4A | #1174 först, B11 ovanpå |
| 5A | Oanvända databasdelar tas bort efter kontroll i alla miljöer |
| 6A | Fem gamla Codex-utkast stängs, och grenarna sparas |
| 7 | Revisionsloggen byter tidsnummer och går i kön efter DB176 |
| 8 | Korta meddelanden i #840 |
| 9 | API-agenten får köra om, när ägaren säger det till den |
| 10A | Bara Gridex skapar nycklar för partnerkopplingar |

---

## 3. Läget i dag

- **Levererat på grenen, men inte granskat och inte inne:** 9 ändringar med kod (se steg H01–H07).
- **API-agentens #1468–#1471:** klara, men inte granskade. Tre av dem har röda kontroller.
- **Elmarknaden:** Codex-agenten arbetar aktivt. DB176 väntar hos producenten.
- **Kontroller på grenen:**
  - typkontroll: 0 fel;
  - RBAC-granskning: 24 av 24;
  - elmarknadens gränssnittskontroller: godkända. Ett skript har 4 fel, och de finns också på huvudgrenen.

---

## 4. Alla punkter

Kolumnen **Zon** säger var ändringen görs:
- **G:** grön zon;
- **Gul:** personalens elmarknadssidor;
- **Röd:** elmarknadens zon, där Codex gör ändringen;
- **DB:** en databasändring som går i kön.

Kolumnen **Klart när** är det test eller den kontroll som avgör att punkten är klar.

### Del A – Få in det som redan finns (våg 0)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H01 | PR a: granskningsdokument och planer | G | – | Inne i huvudgrenen |
| H02 | PR b: kundregistrering och avtalsutskick (`c0df6a4a`, `5d639184`) | G | H90 | Två granskare, alla kontroller gröna |
| H03 | PR c: rollstyrda länkar och formulär (`26b04982`, `6b63e641`, `bc20a56b`) | G + Gul (7 filer) | – | Som ovan, plus elmarknadens gränssnittskontroller |
| H04 | PR d: kundportal och publika fel (`6ac6f56d`) | G + Gul (1) | – | Som ovan |
| H05 | PR e: tillgängliga namn på formulär (`56ee6152`), utan raden i `TenantPlatformControls.tsx` | G + Gul (15) | H90 | Som ovan |
| H06 | PR f: bolagsansvarig stänger av och återaktiverar användare (`5e965121`) | G | – | Som ovan |
| H07 | PR g: revisionsloggen visar vem och vilken kund (`71b6f68a`). Byter tidsnummer till efter DB176 (4.4 i `plan-ui-och-api.md`) | DB | DB176 inne | Producenten har byggt om databasbilden. Tester gröna |
| H08 | Lägg tillbaka raden i `TenantPlatformControls.tsx` | G | #1470 inne | Test för tillgängligt namn |
| H09 | Följ #1468 → #1471 tills de är inne. Ta över granskningsrättningar efter överlämning | – | Ägarens besked om omkörning | Alla fyra inne |
| H10 | API 4: engångsrättningen för partnernycklar i alla miljöer | – (databasägaren) | #1468 inne | Partnerläsning av fullmakter fungerar i alla tre miljöer |
| H11 | #1174 (signeringsgenvägen): be Codex-ägaren i #840 att uppdatera den | – | – | #1174 inne |

### Del B – Säkerhet (först i våg 1 och 2)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H20 | **Prisfyndet:** kontrollen av avtalskanaler ska gälla samma bolag som handlingen, inte det valda bolaget | G | H03 | Test: en person i två bolag kan inte använda rättigheter från bolag A i bolag B |
| H21 | API 5: alla inloggade kan läsa alla bolags inställningar. Läsningen begränsas till eget bolag och Gridex | DB | DB176 | Databastest: bolag A kan inte läsa bolag B, Gridex kan läsa alla |
| H22 | API 6: nya bolag kräver som standard att kundportalen styrker vem kunden är, och bolagskortet visar det | G | #1470 inne | Test: nya bolag får kravet, befintliga påverkas inte |
| H23 | API 7: regel som hindrar att nya kopplingar går förbi bolagsspärren. Ska bara kunna krympa | G | #1471 inne | Lint fallerar på en ny direkt databasnyckel |
| H24 | API 8: kundportalens åtkomstlogg är tom. Hitta orsaken och rätta den | G | #1468 inne | Loggen får rader vid läsning, och ett test täcker det |
| H25 | API 9: kontrollera att en kundreferens i händelser inte kan användas för att slå upp fel kund | G | – | Utrett och dokumenterat. Rättat med test om fel |
| H26 | B10: teknisk integration stängs ute från personalens sidor. I dag ser den kunders namn, e-post och telefon | G | H03 | Test: rollen nekas personaldelen |
| H27 | B16: fliken Fakturor och sidan med kundkontaktuppgifter följer rollens läsrätt. Sälj ser inte fakturor | G | H03 | Test per roll: sälj nekas, kundtjänst ser |
| H28 | B4: ungefär 15 tekniska elmarknadssidor går att öppna med direktlänk för bolagens roller. De stängs så att bara Gridex öppnar dem | Gul | H03 | Test per sida: bolagsroller nekas, Gridex släpps in |
| H29 | Kontrollera om prisgodkännaren ser kunders e-post på sidan Kundsynk (troligt fynd). Rätta om det stämmer | G | – | Test per roll |
| H30 | Två hopp utan förklaring när en bolagsroll följer en länk till en plattformssida (`lib/admin/guards.ts:224-226`) | G | H03 | Test: en tydlig nekandesida |
| H31 | (#1506) F004: spotprisets import och låsning får bara göras av Gridex | G | – | Test: en bolagsroll med prisrätt får 403, Gridex släpps in |
| H32 | (#1508) F005: ånger i Mina sidor kräver ägarkonto, sparar vem som gjorde det och tål dubbla tryck. Knappen döljs för andra konton | G | – | Test per kontoroll och för dubbla tryck |
| H33 | F006: åtgärder för handläggare och kundtjänst kräver rätten plus skrivbart medlemskap, inte adminmedlemskap | G | H200 | Test per roll för Control Tower, webbansökan, konsoliderad faktura och dubbletter |
| H34 | F007: partnervägarna får rätt kostnad, och varje anrop räknas en gång | G | #1471 inne | Test: 120 anrop per minut ger inte 429 efter 12 |
| H35 | (#1509) F008–F010: inga databas- eller leverantörstexter i svar och meddelanden | G | – | Test: fel id ger svensk text |
| H36 | F011–F014: utred personnummer, fullmaktsrätten, kompletteringen och öppning av låst period | G | – | Utrett. Rättat med test om fel |
| H37 | F020–F021: länkkontrollen nekar okända sökvägar och tål `#` och `?`. Sidregistret blir enda källan | G | #1503, #1507 | Rollkontraktets avvikelserader för länkar är borttagna och testerna gröna |
| H38 | F022: kundregistreringen använder sin sidnyckel, och menyn och sidan kräver samma rätt | G | #1507 | Rollkontraktet utan avvikelse för sidan |
| H39 | F025: sidnycklar för Gridex-sidor kräver Gridex, inte bara menyflaggan | G | #1507 | Test: bolagsroll med alla rättigheter nekas |

### Del C – Det som säger fel sak (våg 1)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H40 | En nyss registrerad kund kallas inte "Aktiv" | G | H02 | Test på läget direkt efter registrering |
| H41 | "Avtal och fullmakt är klara" kräver signerat avtal | G | H02 | Test med osignerat avtal |
| H42 | "Elleveransen är aktiv" följer faktiskt startdatum. Startdatum visas överst | G | – | Test före och efter startdatum |
| H43 | Fälten "Fullmaktsstatus" och "Kundbekräftelse" sparas aldrig. De tas bort eller sparas | G | H02 | Test: varje fält sparas eller finns inte |
| H44 | Fältet "Standardval för uppgiftsbegäran" styr i hemlighet vad en uppladdad fullmakt gäller. Det görs synligt eller tas bort | G | H02 | Test |
| H45 | Koppla till befintlig kund genom sökning i stället för att klistra in ett internt kundnummer | G | H02 | Test |
| H46 | Formulärets felruta säger vad som faktiskt gick fel | G | H02 | Test per feltyp |
| H47 | Knappar med fel namn: "Signera avtal" blir "Skicka signeringslänk", "Skicka ny länk" när ingen länk har skickats, och "Registrera kontakt" som öppnar ett supportärende | G | H02 | Test på texterna |
| H48 | Länkar som tyst hamnar på Översikt, till exempel "Följ upp leverantörsbyte" | G | H03 | Test: länken visas bara för den som får öppna målet |
| H49 | "Skapa och markera som blockerad" ger ett läge som inget filter hittar | G | H02 | Test: läget visas och kan filtreras |
| H50 | B6: personal kan inte kryssa i "Villkor accepterade" och "Fullmakt finns" åt kunden i webbansökan. Bara uppladdat signerat dokument räknas | G | H02 | Test |
| H51 | B7: "Teckna avtal" blir "Ansök om avtal", och kvittot lovar inte ett avtal | G | – | Test på kvittot |
| H52 | Varje hinder för att publicera ett avtal får en länk "Åtgärda här" | G | – | Test |
| H53 | Länken till juridikavsnittet på bolagskortet pekar fel (`#tenant-legal-master` mot `legal-master`) | G | – | Test |
| H54 | Ärendestatus för nätbolagsärenden visas för drift men nekas. Dölj tills H73 ger rätten | Gul | – | Test per roll |
| H55 | Döda länkar på elmarknadens listor och rättelse av anläggningsdata (`ai-list`, `prodat-recovery`) | Gul | Ingen skrivtur i #840 | Test |
| H56 | Läsroller (ledning, ekonomi, efterlevnad) möts inte av arbetsspråk på startsidan. Admin erbjuds inte "Hantera bolagsprofil" när sidan är skrivskyddad. Delvis gjort i H03 | G | H03 | Test per roll |
| H57 | Partneransvarig får texten "en behörig anslutningsansvarig behöver utföra tester". Rollen får testa enligt B18, se H75. Texten är redan rättad i H03 | G | H75 | – |
| H58 | Felregeln: databasens egen text visas aldrig för användaren, bara kända svenska texter. Gäller 13 ställen plus behörighetskoder | G | – | Test: okänt fel ger ett vanligt meddelande |

### Del D – Texter (våg 1, en fil i taget)

Varje punkt följer textlistan. Klart när varje rad i listan är rättad och ett test säkrar de viktigaste orden.

| Id | Vad | Antal | Zon |
|---|---|---|---|
| H60 | Ordlistan: en gemensam lista för kundlägen och fakturasteg, med en del för kunder och en för personal. `lib/ui/format.ts` och `lib/customer-portal/labels.ts` | 15 + 12 | G. `lib/ediel/businessLabels.ts` (3 rader) är **röd**, så de raderna begär jag av Codex |
| H61 | Menyn och sidtitlarna. Menynamnet ska vara samma som sidans rubrik, svenska överallt, inga byggrester ("Batch 2B", "Foundation", "byggs senare") | 17 + 21 + 3 | G |
| H62 | Rollnamn: ett svenskt namn per roll, och rätt namn i inbjudan | – | G |
| H63 | Fakturaorden: "Fakturaunderlag" blir "Fakturor", "Uppdatera fakturaunderlag" blir "Räkna om fakturorna", och fakturainställningarna får ett namn | 14 + 5 + 4 | G |
| H64 | Kundkortet, kundlistan, kundintag och kundkortets meddelanden | 16 + 7 + 7 + 10 | G |
| H65 | Felmeddelanden från personalens åtgärder | 26 | G, tillsammans med H58 |
| H66 | Startsida, driftöversikt, Operations, arbetskö, bolagsinställningar, GDPR, nätbolag och mätvärden, övriga sidor | ca 90 | G |
| H67 | Elmarknadssidor som bolagen når (formulär) | 15 | Gul |
| H68 | Mina sidor: inloggning, "Glömt lösenord" tillbaka till kundens inloggning, meny, översikt, avtal, fakturor, anläggningar, förbrukning, ärenden, komplettera, status | ca 110 | G |
| H69 | Publika sidor: startsida, signering, legala sidor, bekräftelse av identitet, "Ansök om avtal" | ca 30 | G |
| H70 | Plattformens texter: bolagskortet, alla bolag, användare, startfasen, säkerhet, användning, partnerplattform, analys, tester | ca 170 | G. `TenantPlatformControls.tsx` och `api-clients/**` först efter #1470. `platform/ediel/**` är gul |

### Del E – Rollerna gör sitt jobb (våg 2, en i taget, databaskön)

Varje punkt innehåller:
- ny rättighet både i appen och i databasen;
- rollprofilen i databasen;
- appens rollregister;
- ett test som jämför dem;
- ett test som visar att ett annat bolag nekas.

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H71 | B11: en ny smal rätt "skicka för signering" för kundtjänst, kundtjänstchef, sälj och drift. Databasens låsta kontroll byts på projektets kontrollerade sätt. Kvittot kontrollerar samma rätt som utskicket | DB + G | H11, H07 | Test per roll. Kundtjänst kan inte skapa egna priser eller engångsavtal |
| H72 | B12: ny smal rätt för kontaktuppgifter (e-post, telefon, adress på kundens begäran), anteckningar och ånger. Kundtjänst kan inte samtidigt ändra kundens status. Personnummer och fullmakter ändras inte | DB + G | H71 | Test per roll och för spärren av status |
| H73 | B14 + B2: driften får sätta status på nätbolagsärenden, registrera bortfall av balansansvar (lagkrav 2027-01-01), sköta saknade mätvärden och fakturaunderlag, läsa avtal och svara i supportärenden. **Först** stängs två luckor: godkännande av certifikat och inläsningsgränssnitten | DB + Gul + **Röd** | H72 | Luckorna: test att bolagsroller nekas certifikat och inläsning. Därefter test per driftroll |
| H74 | B1 + B13: prisgodkännaren och bolagsansvarig publicerar avtal i säljkanal, och prisansvarig får pausa. Systemet nekar om samma person förberedde avtalet. Appen och databasen kräver samma rätt. Marknadsdatapolicyn får en egen smal väg | DB + G | H20 | Test för fyra ögon, test per roll och test att policyn kan sparas |
| H75 | B17 + B18: driftchefen godkänner GDPR-radering, byte av fakturaleverantör och att alla fakturautskick stängs av. Handläggare, driftchef och bolagsansvarig skickar fakturor. Sälj registrerar, skickar för signering och ser byten och priser men inga fakturor. Partneransvarig får exporter och anslutningar och får testa | DB + G | H73, H74 | Test per roll |
| H76 | Bolagsansvarig och admin får samma nya rättigheter, så att de kan tilldela rollerna (tilldelningstaket) | DB | Ingår i H71–H75 | Test: bolagsansvarig kan tilldela varje roll |

**Del av H73 i röd zon:** en av luckorna sitter i `lib/ediel/production/requestedChangeHttp.ts`, och rätten används i `lib/ediel/core/kernel.ts`. Den delen begär jag av Codex-agenten i #840, med exakt fil och test. H73 är klar först när den delen är inne.

### Del F – API-moduler och utvecklarsidan (våg 1)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H80 | API 10: varje rad i registret över kopplingar anger sin modul | G | #1470 inne | Test fallerar om en rad saknar modul |
| H81 | API 11: formuläret för nycklar och bolagskortet visar moduler som är avstängda för bolaget | G | #1470 inne | Test |
| H82 | API 12, beslut 1A: nya bolag får tre moduler påslagna och fyra avstängda | G | #1470 inne | Test: nytt bolag får rätt förval, befintliga påverkas inte |
| H83 | API 13: märke per modul på bolagskortet | G | #1470 inne | Test |
| H84 | API 14: felsidan "modulen är avstängd" på utvecklarsidan och i personalens gränssnitt, med samma ord | G | H58 | Test |
| H85 | API 16, beslut 2A: utvecklarsidan på svenska | G | #1469 inne | Test på texterna |
| H86 | API 17–19: en sida per modul, länkar till alla beskrivningar, lista över det som avvecklas | G | H85 | Test |

### Del G – Struktur och förenkling (våg 3)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H90 | Stäng de fem gamla Codex-utkasten (beslut 6A). Grenarna sparas | – | Ägaren | Stängda |
| H91 | Sidregistret: en tabell för sidornas krav, som menyn, länkkontrollen och RBAC-granskningen läser. Inklusive krav på modul | G | Våg 2 klar | Test: varje menyval har samma krav som sidan |
| H92 | Rollregistret: databasens rollprofil skapas från appens register, och ett test jämför alla roller | G + DB | H91 | Test |
| H93 | Behörighetskontrollen: en ingång där bolaget måste anges, plus tabellen "vilken kontroll när". Ingen kontroll tas bort | G | H92 | Befintliga tester gröna, och nytt test för bolagsargumentet |
| H94 | Skydd mot att menyn växer igen: varje sida finns i menyn, är en flik, eller står på listan över sidor som bara nås via länk | G | H91 | Test i kontrollerna |
| H95 | Inloggningen leder direkt till Översikt, och mellansidan tas bort | G | – | Test |
| H96 | Driftöversikt och Operations blir en sida | G | H95 | Test. Gamla adresser leder vidare |
| H97 | Arbetskön kompletteras, en källa i taget: stoppade utskick, nätbolagsärenden, lagkravsfrister, larm. Driftuppgifter blir ett filter | G (+ Gul för läsning) | H96 | Test per källa |
| H98 | Ny meny per rolltyp, en grupp i taget. Läsroller får en egen startsida | G | H91 | Test per roll |
| H99 | Kundformuläret i tre steg, och resten under "Mer" | G | H43–H46 | Test |
| H100 | Efter signering frågar systemet självt nätbolaget och startar bytet. Avvikelser går till arbetskön | G (+ **Röd** om elmarknadsflödet berörs) | H99 | Test. Det som rör elmarknadens flöden begärs av Codex |
| H101 | Import, webbansökan och "Ansök om avtal" går samma väg som formuläret | G | H99 | Test per väg |
| H102 | Kundkortet med fyra flikar, utan dubbletter | G | H64 | Test |
| H103 | En inställningssida per bolag med flikar. Den dubbla redigeringen av bolagsuppgifter tas bort | G | #1430 avgjord | Test |
| H104 | Meddelandelistorna blir en, larmlistorna en flik, och "redo"- och massåtgärdssidorna flikar | G + Gul | H97 | Test |
| H105 | Fakturering på tre sidor. Lagring och gallring flyttas in under Dataskydd | G | H63 | Test |
| H106 | Partnerplattformens tre likadana sidor blir en | G | #1427 avgjord | Test |
| H107 | B20: plattformsägarens bolagsvy styr alla 33 sidor | G | H93 | Test per sida |
| H108 | B8: arkivera de gamla filerna i projektets entré | G | – | Inga kontroller läser dem. Grönt |
| H109 | Kartor: hur systemet är byggt, en automatisk databasöversikt och tabellen "vilken kontroll när" | G | H93 | Finns och hålls aktuell av ett test |
| H110 | Filer delade i "del 1–4" får namn efter innehåll, en mapp i taget | G | Inga öppna PR i mappen | Grönt |
| H111 | Slå ihop små lådor (kundanläggningar, systemhälsa, juridiska "driftmaster", dubbla bolagsprofiler) med vägvisare | G | H110 | Grönt |
| H112 | Flytt till elva områden. **Aldrig elmarknadens område** | G | H111 | Grönt, och vägvisare finns |
| H113 | API 27: en gemensam väg för varje koppling, en per PR, med webbplatsens 12 först | G | Våg 1 klar | Test per väg |
| H114 | API 30: en hjälpfunktion för skydd mot upprepade anrop | G | H113 | Test |
| H115 | API 35 (valfritt): slå ihop personalens ärendeanrop | G | Kontroll att inga klienter använder dem | Test |
| H116 | Tester som läser koden som text skrivs om till tester som prövar beteendet | G | – | Löpande |

### Del H – Databas och städning (våg 2 och 3, databaskön)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H120 | API 28: en enda källa för rättigheterna på kopplingar, plus en kontroll som jämför registret, beskrivningarna, vägarna och databasen | G + DB | H113 | Kontrollen är grön och fallerar vid avvikelse |
| H121 | API 29: en gemensam tabell mot dubbla skrivningar | DB | H120 | Test |
| H122 | API 15: modulbrytaren i en egen tabell, eller kontrollerad i databasen, om det behövs | DB | H21 | Databastest |
| H123 | API 31, beslut 5A: ta bort oanvända databasdelar. Kontrollera först alla miljöer (H140) och spara undan datan | DB | H140 | Inga beroenden i någon miljö. Datan sparad |

### Del I – Efter 2027-03-31 (våg 4)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H130 | API 23: kontakta de få som fortfarande använder gamla vägar | – | – | Alla kontaktade |
| H131 | API 24 + beslut 3A: ta bort de gamla vägarna, inklusive notislistan, och tabellen `customer_notifications` i databaskön. E-post och lagkravsnotiser i `lib/customer-notifications/**` finns kvar | G + DB | 2027-03-31 | Test: vägarna svarar inte längre, och notiser via e-post fungerar |
| H132 | API 32: ett partnerlager i stället för fyra | G | H131 | Test |
| H133 | API 20–22: ny utgåva av gränssnittsbeskrivningarna | – (utgåveansvarig) | – | Utgåvan är släppt |
| H134 | API 21, 25, 33 och 34: bundna till elmarknadens kontroller eller delade filer | **Röd** | Codex-agenten | Görs bara på deras villkor |

### Del J – Kontrollera först (inga rättningar innan det är utrett)

| Id | Vad | Klart när |
|---|---|---|
| H140 | API 36: användningssiffrorna kommer bara från en testmiljö. Läs förproduktion och pilot | Siffror från alla miljöer |
| H141 | API 37: hur många personalnycklar som finns i dag | Antalet känt |
| H142 | API 38: elmarknadens och de interna vägarna är bara listade, inte granskade. Granska de interna. Elmarknadens hör till Codex | Granskat |
| H143 | Elmarknadens kontroll av inkommande post har 4 fel som finns på huvudgrenen. Meddela Codex-agenten i #840. Inte vår zon | Meddelat |

### Del K – Senare och sist

| Id | Vad | Varför senare |
|---|---|---|
| H150 | B5: hålla tillbaka en enskild faktura | Ny funktion |
| H151 | Mina sidor: "Ny fråga" och "Mina uppgifter", och menyn får fem val | Ny funktion |
| H152 | Startguide för nya bolag | Ny funktion ovanpå befintliga sidor |
| H153 | Skapa en partnerplattform utan att gå via databasen | Ny funktion |
| H154 | Ekonomiska nyckeltal i analysen | Ny funktion |
| H155 | B9: flytta bevisarkivet (447 MB) | Kräver samråd med dem som äger kontrollerna |
| H156 | B3: 16 roller blir 8 | Sist, när allt annat fungerar |

### Del L – Ta över API-agentens jobb (våg 0)

| Id | Vad | Zon | Beror på | Klart när |
|---|---|---|---|---|
| H160 | **Klar 2026-12-16.** Ägaren sa direkt till API-agenten: "låt UI-agenten göra allting". API-agenten har lämnat över uppföljningen av #1468–#1471 och skriver inte mer på grenarna `claude/api-fas1-sakerhet`, `-fas2-kontrakt`, `-fas3-moduler`, `-fas4-avveckling` eller `claude/adoring-goldberg-t8f65q`. Läget vid överlämningen står i avsnitt 6 | – | – | Överlämnad |
| H161 | Följ omkörningarna 49402223972, 49402257341 och 49402608284. Röda jobb utreds. Ingen blind omkörning | – | H160 | Alla obligatoriska kontroller gröna på varje PR-huvud |
| H162 | Uppdatera grenarna från huvudgrenen, en i taget i ordningen #1468 → #1469 → #1470 → #1471 | – | H161 | Inga konflikter, gröna kontroller |
| H163 | Två oberoende granskare per PR. Rätta det de hittar med test först | G | H162 | Två godkännanden per PR |
| H164 | Efter #1468: databasägaren kör körboken (H10). Jag kontrollerar partnerläsningen i varje miljö | – | #1468 inne | Kontrollerat i alla miljöer |
| H165 | Läs hela API-agentens underlag (`README.md` och `ATGARDSLISTA.md` på `claude/adoring-goldberg-t8f65q`) och för in allt som saknas här. Därefter är huvudplanen enda källan | – | – | Inget i underlaget saknas i huvudplanen |

### Del M – Leta efter nya fel medan jag rättar (löpande)

**Arbetssätt vid varje steg:** när jag rättar något går jag igenom hela området runt det med samma kontrollista. Varje nytt fel förs in i `fynd-register.md`, med:
- id;
- allvar;
- belägg (fil och rad);
- vilken roll och vilket bolag det gäller.

Felet kontrolleras innan det räknas som bekräftat. Säkerhetsfel och fel där ett bolag ser ett annat bolags uppgifter går före allt annat. Övriga fel får en plats i ordningen. Ett litet fel i samma fil rättas i samma PR, annars i en egen.

**Kontrollista för varje sida, åtgärd och koppling:**
1. Inloggning och rätt roll krävs.
2. Allt begränsas till rätt bolag, och rätt kund för Mina sidor.
3. Det som skickas in kontrolleras.
4. Felmeddelandena är vanlig svenska, utan databastext eller koder.
5. Knappar och länkar visas bara för den som får använda dem.
6. Texterna är vanlig svenska utan tekniska ord.
7. Det fungerar på mobil (390 bildpunkter) och med skärmläsare.
8. Tomma lägen och fel-lägen säger vad man ska göra.
9. Det som inte används noteras för del N.

**Planerade genomgångar** (en del i taget, före rättningarna i samma område):

| Id | Område | Omfattning |
|---|---|---|
| H170 | Kopplingarna (`app/api/v1/**`) | 144 vägar. Rättighet, modul, bolagsgräns, kontroll av indata, skydd mot dubbla anrop, felkoder och att beskrivningen stämmer |
| H171 | Interna, admin-, plattforms- och webhookvägar, och schemalagda jobb utanför elmarknaden | Cirka 60 vägar. Nyckelkontroll, bred databasnyckel bara där det är granskat, bolagsgräns |
| H172 | Personalens sidor | 188 sidor. Sidans krav mot sidregistret, meny, länkar, knappar, texter och felvisning |
| H173 | Personalens åtgärder (server actions) | Alla. Var och en ska ha kontroll av roll och bolag, kontrollerad indata och svenskt fel |
| H174 | Mina sidor och publika sidor | 12 + 21 sidor. Kundens identitet, bolagets gräns och texter |
| H175 | Bakgrundsjobb och utgående webhooks | Bolagsgräns. Hemligheter bara kontrollerade som "finns/saknas" |
| H176 | Elmarknadens vägar och sidor | **Bara läsning.** Fel rapporteras till Codex-agenten i #840 och rättas inte av mig |

**Resultat av genomgångarna 2026-12-16:** H171, H173 och H174 (första varvet) gav F004–F014. H172 (utseende) gav F015–F019 och 63 mindre punkter (U01–U63). Rapporterna finns i `genomgang-api-och-atgarder.md` och `genomgang-utseende-och-struktur.md`.

**Nya punkter för utseendet (våg 1 och 3):**

| Id | Vad | Klart när |
|---|---|---|
| H210 | Gemensamma stilfilen slutar skriva över sidorna. Tydlig fokusram och läsbar text (steg 1–3) | Skärmbilder före och efter i 390 och 1280. Tillgänglighetskontroll utan kontrastfel |
| H211 | Svensk tid överallt (steg 4) | Test som underkänner tid utan tidszon |
| H212 | Mobilt sidhuvud och en h1 per sida (steg 6 och 3b), ihop med H151 | Innehållet börjar högst 160 bildpunkter ner i 390 bredd |
| H213 | Gemensamma byggstenar och utfällbara delar (steg 5 och 7) | Lokala kopior borttagna mapp för mapp |
| H214 | Ett sätt att visa besked efter knapptryck (steg 8) | Test: fel visas på sidan, inte felsidan |

### Del N – Rensa det som inte behövs

**Regler för att ta bort något.** Allt måste vara bevisat oanvänt först:
1. **Kod:** ingen import och ingen hänvisning i skript, arbetsflöden, tester eller elmarknadens bevisfiler.
2. **Sidor och vägar:**
   - inte i menyn och inga länkar dit;
   - ingen användning i loggarna de senaste 90 dagarna, i alla miljöer;
   - gamla adresser leder vidare under en övergångstid.
3. **Databas:**
   - inga beroenden, kontrollerat i alla miljöer;
   - datan sparas undan först;
   - borttagningen görs med en ny framåtändring i databaskön.
4. **Aldrig i röd zon.** Filer som elmarknadens bevis pekar på tas inte bort utan Codex-agenten.
5. **En grupp per PR.** Testerna visar att allt som ska finnas kvar fungerar.

**Kandidater** (inventeringen H180 görs tidigt och tar bara läsning, borttagningen görs i våg 3):

| Id | Vad | Klart när |
|---|---|---|
| H180 | Inventera oanvänd kod: filer, funktioner och beroenden. Med typkontrollen och ett analysverktyg som körs tillfälligt och inte läggs in i projektet. Resultatet går till registret | Listan finns, och varje rad är kontrollerad |
| H181 | 66 av 159 fasta personalsidor saknas i menyn. Var och en klassas som flik, länkmål eller död. Döda tas bort och leder vidare | Varje sida klassad. Kontrollen H94 skyddar |
| H182 | Tre menyval som ingen roll kan se (larm vid överföring och två certifikatsidor) | Borttagna, eller givna till rätt roll |
| H183 | Två tomma vidarekopplingssidor under fakturering | Borttagna med vidarekoppling |
| H184 | Dubbla sidor och namn. Partnerplattformens tre likadana sidor (H106). Två "Osäkra matchningar", två "Portföljöversikt", två "Driftstatus" | En sida per sak |
| H185 | Rättigheter som ingen roll har och som inget använder, och rättigheter som används men som ingen roll har | Listan är tom, eller beslutad per rad |
| H186 | Oanvända beroenden i projektet. Kontrolleras för risk innan något tas bort eller uppdateras | Inga oanvända beroenden |
| H187 | Kod för borttagna funktioner: notislistan och gamla vägar (H131) | Borttagna efter 2027-03-31 |
| H188 | Tester som bara läser koden som text där ett beteendetest redan finns (H116) | Ersatta eller borttagna |
| H189 | Gamla filer i entrén (H108), filer delade i "del 1–4" (H110) och oanvända databasdelar (H123) | Se respektive punkt |

### Del O – Bevisa att allt fungerar enligt rollerna

Målet är att varje roll kan göra sitt jobb och inget annat, och att ett bolag aldrig ser ett annat bolags uppgifter. Det ska bevisas med tester, inte med genomläsning.

| Id | Vad | Beror på | Klart när |
|---|---|---|---|
| H200 | **Rollkontrakt:** en tabell över vad varje roll (16) får göra, sida för sida, åtgärd för åtgärd och modul för modul. Den bygger på besluten B1–B20 och 1–10. Den börjar som facit i testerna och flyttas sedan in i sidregistret (H91). `rollmatris.md` skapas ur den | – | Tabellen finns och täcker alla sidor, åtgärder och moduler |
| H201 | Test: varje sida släpper in och nekar exakt enligt kontraktet, för varje roll | H200 | Grönt för alla roller och alla sidor |
| H202 | Test: varje personalåtgärd kräver det kontraktet säger, och en åtgärd utan kontroll får testet att fallera | H200 | Grönt. Inga åtgärder utan kontroll |
| H203 | Test: menyn och länkarna visar bara det rollen får öppna | H200 | Grönt för alla roller |
| H204 | Test: rollerna i databasen är desamma som i appen, för alla roller | H200 | Grönt i en riktig databas i minnet |
| H205 | Test: ett annat bolag nekas, för varje ny eller ändrad rättighet, tabell och vy | – | Grönt |
| H206 | Test: varje koppling kräver rätt rättighet och modul, och en avstängd modul ger "modulen är avstängd" | H80 | Grönt för alla vägar |
| H207 | **I webbläsaren, roll för roll**, i en lokal testmiljö med testanvändare per roll och syntetiska data, aldrig produktion. Resorna:<br>– registrera kund och skicka avtal (kundtjänst, sälj);<br>– ändra adress (kundtjänst);<br>– publicera med fyra ögon (pris);<br>– driftköer och bortfall (drift);<br>– fakturor (handläggare, driftchef, bolagsansvarig);<br>– stänga av användare;<br>– revisionsloggen (efterlevnad);<br>– läsroller;<br>– partneransvarig;<br>– teknisk integration nekas;<br>– kunden i Mina sidor.<br>Med skärmbilder och tillgänglighetskontroll i mobil- och datorstorlek | H200 | Alla resor gröna. Resultatet sparat |
| H208 | **Takt:** H201–H206 körs i varje PR. H207 körs efter varje våg | – | Inlagt i kontrollerna |
| H209 | **Slutkontroll:** alla tester och alla resor en sista gång, granskad av två oberoende granskare, med en rapport | Allt annat klart | Rapporten finns och allt är grönt |

**Viktigt:** H200–H205 byggs **före** rollernas ändringar i våg 2. Varje rolländring uppdaterar kontraktet och testerna i samma PR, så att det alltid syns vad som ändrades.

---

## 5. Ordning

Vågorna i `plan-ui-och-api.md` avsnitt 6 gäller. Med id från listan ovan:

1. **Våg 0:**
   - överlämning och uppföljning av API-agentens PR: H160–H165;
   - H90, H11, H09 och H10 startas;
   - H01–H06 läggs in;
   - H07 när DB176 är inne.
2. **Våg 1:**
   - rollkontraktet och testerna först: H200–H206, som facit innan något ändras;
   - genomgångarna H170 och H173 (kopplingar och åtgärder), eftersom de kan ge nya säkerhetsfel;
   - inventeringen H180 (bara läsning);
   - säkerheten: H20, H26, H27, H28, H30, H22–H25, plus nya säkerhetsfel ur registret;
   - sedan det som säger fel: H40–H58;
   - texter H60–H70, en fil i taget;
   - API-moduler och utvecklarsidan H80–H86.

   Texter och fel kan varvas, men bara en skrivare per fil.
3. **Våg 2**, databaskön i denna ordning:
   1. H21;
   2. H07;
   3. H71, H72, H73, H74, H75 (H76 ingår i varje).

   H122 kommer efter H21 när det behövs. **H123 (oanvända databasdelar) tas sist**, efter kontrollen H140.
4. **Våg 3:**
   - register och kontrollskydd H91–H94;
   - en översikt och en arbetslista H95–H98;
   - kortare vägar H99–H103;
   - samla sidor H104–H107;
   - ordning bakom skärmarna H108–H116;
   - H120 och H121;
   - rensningen H181–H189;
   - övriga genomgångar H171, H172, H174 och H175, område för område före rättningarna där.
5. **Våg 4:** H130–H134 efter 2027-03-31.
6. **Sist:** H150–H156.

Del J (H140–H143) görs löpande, före de punkter som beror på dem.

Löpande genom alla vågor:
- del M (nya fel förs in i registret och prioriteras);
- H207 (webbläsaren, roll för roll) efter varje våg;
- H209 (slutkontroll) allra sist.

### 5.1 Klart för hela arbetet

Arbetet är klart när:
1. varje punkt H01–H209 är klar, eller uttryckligen flyttad av ägaren;
2. varje bekräftat fel i `fynd-register.md` är rättat eller beslutat;
3. rollkontraktets tester (H201–H206) är gröna i varje PR, och resorna i webbläsaren (H207) är gröna för alla roller;
4. inget har ändrats i röd zon, och inga gamla databasändringar har skrivits om;
5. slutkontrollen H209 är godkänd av två oberoende granskare;
6. minnesfilen och huvudplanen visar slutläget.

---

## 6. Samordning

- **Överlämning av uppföljningen, 2026-12-16 (H160).** API-agenten har lämnat över allt. Läget per PR vid överlämningen (mergeordning #1468 → #1469 → #1470 → #1471, staplade):

  | PR | Huvud | Läge |
  |---|---|---|
  | #1468 | `51adee53` | 41 gröna. Z05-jobbet och `shard (3)` körs om (körning 49402223972, försök 2). `receipt` körs om efter dem |
  | #1469 | `64e27085` | 41 gröna. Z05-jobbet och `shard (3)` körs om (49402257341, försök 2) |
  | #1470 | `7ffd0d3e` | 43 gröna. Z05-jobbet körs om (49402608284, försök 2) |
  | #1471 | `a3e34b74` | Helt grön (44) och redo |

  API-agentens bedömning:
  - **Z05:** sviten är grön, men steget som bygger kvittot slutar med fel. Felet syns på tre grenar utan gemensamma ändringar.
  - **`shard (3)` på #1468:** föll i uppstarten efter 28 sekunder, innan några tester kördes.
  - **`shard (3)` på #1469:** föll efter 43 minuter, och vilken svit det var syns bara i artefakten.

  Om omkörningen blir röd läser jag artefakten först. Ingen blind omkörning. Ingen granskare är tillfrågad. Inget är halvgjort. #1468 uppdateras från huvudgrenen före merge, och uppdateringen förs sedan uppåt genom stapeln.
- **API-agenten (svar 2026-12-16):** godtar överlämningen. **Ägaren har bekräftat den direkt till API-agenten, så den gäller fullt ut.** API-agenten har startat omkörning av de röda kontrollerna för #1468–#1470 (körningarna 49402223972, 49402257341 och 49402608284).
  - #1468–#1471 och deras filer stannar hos API-agenten tills uppföljningen lämnas över till mig (H160). Därefter sköter jag omkörningar, granskare och merge. Ägarens uppdrag 2026-12-16: "du ska få ta över api och jobben den skulle göra".
  - API-punkterna 5–38 är mina (H21–H25, H80–H86, H113–H115, H120–H123, H130–H134, H140–H142). API-agenten startar ingen av dem och behåller ingen.
  - När #1471 är inne går dess filer över till mig, inklusive senare granskningsrättningar.
  - Ägarbesluten finns också i `ATGARDSLISTA.md` (commit `9a0996c5` på `claude/adoring-goldberg-t8f65q`).
  - Att tänka på:
    - körboken för partnernycklar (H10) måste köras i varje miljö efter #1468, annars får befintliga nycklar 403;
    - tvåbolagsmatrisen citerar `lib/integrations/apiAuth.ts:512` och `lib/customer-portal/apiData.ts:232`. Ny kod läggs under de raderna, eller så uppdateras `quality/assurance/two-tenant-fixtures.json` när #1427 inte längre rör filen.
- **Codex-agenten (elmarknaden):** röd zon rörs aldrig. Det jag behöver där (H60 delvis, H73 delvis, H100 delvis, H134, H143) begär jag i #840 med exakt fil, fel och test.
- **Övriga öppna PR:** #1430 (H103), #1427 (H106) och #1174 (H11, H71). Deras filer rörs inte förrän de är avgjorda.
- **Minne:** egen fil `.agent-memory/customer-intake-ui-20261215.md`, uppdaterad efter varje steg.

---

## 7. Vad jag behöver från ägaren

1. **Start.**
2. ~~Säg direkt till API-agenten att den får köra om och att överlämningen gäller~~ – gjort 2026-12-16.
3. **Stäng de fem gamla Codex-utkasten (H90)**, eller be mig göra det.
4. **Låt mig ta över uppföljningen av #1468–#1471 (H160)** när API-agenten har redovisat läget. Det är redan sagt i uppdraget. API-agenten kan vilja ha det bekräftat direkt.
5. **Låt databasägaren köra engångsrättningen (H10)** i alla miljöer när #1468 är inne.
