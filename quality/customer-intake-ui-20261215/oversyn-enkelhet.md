# Översyn: vad som är fel och hur allt kan bli enkelt

Datum: 2026-12-15. Inget i systemet har ändrats under den här översynen; den är bara läsning och nedskrivning.

Så här är dokumentet ordnat:

1. Sammanfattning på en sida
2. Vad som är fel, område för område
3. Hur systemet är byggt i dag
4. Hur det borde se ut (målbild)
5. Vägen dit, steg för steg
6. Beslut som behövs från verksamheten
7. Bilaga: var i koden varje sak finns (för den som ska göra jobbet)

Huvudtexten är skriven utan tekniska ord. Där ett tekniskt namn ändå behövs står det i bilagan.

Fördjupning roll för roll: `rollgenomgang.md` (vad varje roll ser och kan göra, sida för sida, och besluten B11–B20) och `rollmatris.md` (vilka sidor varje roll kan öppna).

Hur översynen gjordes: sex granskare läste var sitt område (menyer och roller, kundresan, daglig drift, fakturering och avtal, plattform och kundportal, kodens ordning). Varje påstående kontrollerades sedan med stickprov i koden. Ingen har loggat in och klickat runt som varje roll, eftersom testmiljön för det saknas här. Det som står är alltså vad koden säger, inte vad en användare upplevt.

---

## 1. Sammanfattning på en sida

**Systemet kan mycket, men det visar allt på en gång.** Det finns 221 sidor. En handläggare har 20–28 menyval, plattformsägaren 80. Ungefär var tredje sida finns inte i menyn alls. Många sidor gör nästan samma sak under olika namn, och samma namn används för olika sidor.

**Det finns ingen enda "att göra"-lista.** Driften har sex olika översikter, sex larmlistor och tre meddelandelistor. Ingen av dem visar allt som behöver göras i dag.

**Kundresan är längre än den behöver vara.** Formuläret för ny kund har cirka 79 fält. Två av dem sparas aldrig. Efter att kunden signerat måste handläggaren själv komma ihåg att gå tillbaka två gånger och trycka på knappar. Det finns sex olika sätt att skapa en kund eller ett avtal, och de beter sig olika.

**Kundkortet säger ibland fel sak.** En nyss registrerad kund kallas "Aktiv". "Elleveransen är aktiv" visas innan leveransen har börjat. "Avtal klart" visas även när avtalet inte är signerat.

**Språket är ofta tekniskt.** Engelska ord, förkortningar och koder (till exempel "Control Tower", "Z03/Z04", "Batch 2B") syns för användare, särskilt i plattformsdelen.

**Rollerna är för många och för lika.** 16 roller, ofta med tre olika namn per roll. Flera går knappt att skilja åt. Ingen av standardrollerna kan i praktiken publicera eller pausa ett avtal i en säljkanal, och ingen kan sköta vissa köer för mätvärden och fakturaunderlag.

**Bakom skärmarna är det rörigt men inte farligt.** Skydden för vem som får se vad, och att bolag inte ser varandras uppgifter, är genomgående på plats. Det röriga är ordningen: gamla leveransfiler i projektets entré, samma sak utspridd i flera mappar, filer delade i "del 1–4" utan innehållsnamn, och ingen läsbar karta över databasen.

**Vägen framåt är att samla, byta namn och gömma, inte att bygga nytt.** Det mesta kan göras i små, säkra steg som inte rör behörigheterna: först namn och texter, sedan en översikt och en arbetslista, sedan kortare formulär, sist sammanslagning av sidor och kodmappar. Några saker kräver beslut från verksamheten först (se avsnitt 6).

---

## 2. Vad som är fel, område för område

### 2.1 Menyer och roller

- **Två helt olika menyer.** Bolagets personal ser 35 val i 8 grupper. Plattformsägaren ser 80 val i 9 grupper, och på mobil ligger alla 80 i en enda lång lista.
- **Nästan alla roller får en lång meny**, även de som bara ska läsa. Antal menyval per roll:

  | Roll | Menyval |
  |---|---|
  | Plattformsägare (plattformsläge) | 80 |
  | Plattformsägare (bolagsläge) | 31 |
  | Bolagsansvarig, Admin | 28 |
  | Kundtjänstchef | 26 |
  | Efterlevnad | 24 |
  | Driftchef, Ledning (läsa) | 23 |
  | Handläggare drift | 22 |
  | Kundtjänst | 21 |
  | Partneransvarig | 20 |
  | Sälj, Ekonomi (läsa) | 19 |
  | Partnerplattform (white-label) | 11 |
  | Prisansvarig | 10 |
  | Prisgodkännare | 6 |
  | Teknisk integration | 3 |

- **Konstigt innehåll per roll.** Ekonomi (som bara läser) ser "Arbetskö", "Lagkrav" och "Meddelanden". Kundtjänst ser fakturainställningar. Prisrollernas viktigaste grupp, "Avtal & pris", ligger sist, efter Inställningar.
- **Sidor utan menyval.** 66 av 159 fasta sidor i personaldelen finns inte i menyn. Exempel: driftöversikten, fakturaunderlag, import, datakvalitet, rapporter och prognos. Man hittar dem bara via knappar på andra sidor eller om man känner till adressen.
- **Menyval som aldrig syns.** Tre val i bolagsmenyn (larm vid överföring och två certifikatsidor) kräver en behörighet som ingen roll har.
- **Samma sida, olika namn**: "Registrera kund" och "Kundintag", "Revisionslogg" och "Audit logs", "Mätvärden" och "Mätvärdesåtkomst".
- **Olika sidor, samma namn**: tre sidor heter "Aktörstester", två "Osäkra matchningar", två "Portföljöversikt", två "Driftstatus", två "Driftöversikt".
- **Menynamnet stämmer inte med sidans rubrik**: "Fakturaunderlag" öppnar "Fakturor", "Bolagsstatistik" öppnar "Usage & plattformsfakturering", "Application Reference" öppnar "Ediel-inställningar".
- **Svåra namn**: "Operations", "Ediel Control Tower", "Inbound Mail Engine", "RBAC", "Go-live readiness", "Tenant-integritet", "Platform Control", och koder som "Z03/Z04", "PRODAT, UTILTS, CONTRL, APERAK", "L1-L7". "AI-lista" betyder inte artificiell intelligens utan en lista från elmarknaden, vilket lätt missförstås.
- **Många startsidor.** Efter inloggning hamnar personalen på en mellansida som bara har knappar vidare. Därefter finns minst nio olika översikter: Start, Översikt, Driftöversikt, Leveransflöden, Arbetskö, Driftuppgifter, Plattformens arbetskö, Edielöversikten och Driftstatus (två gånger). Från personaldelen finns ingen väg tillbaka till mellansidan.
- **Rollerna själva.** Det finns 16 roller och dessutom 7 "medlemsroller" i bakgrunden. Samma roll har upp till tre namn, till exempel "Kundtjänst manager", "Kundnära drift manager" och "Kundtjänstansvarig". Den som bjuds in ser ibland ett annat rollnamn än det som valdes. Skillnaden mellan "Bolagsansvarig" och "Admin" är bara att den förra får bjuda in användare; mellan "Driftchef" och "Handläggare drift" två små detaljer; "Ekonomi (läsa)" är en del av "Ledning (läsa)". Rollen för teknisk integration ska enligt sin beskrivning inte använda personaldelen men släpps ändå in.

### 2.2 Kundresan för personalen

**Så går det till i dag, när allt fungerar:**

1. Kundregistret → "Ny kund". Ibland visas först en extra sida där man måste byta arbetsyta.
2. Ett långt formulär i 7 delar med cirka 79 fält (i praktiken fylls 20–30 i). Handläggaren väljer avtalsmall och signeringssätt och trycker "Skapa kund".
3. Kunden får e-post och signerar. Fullmakten ges samtidigt på signeringssidan.
4. Handläggaren måste själv gå tillbaka till kundkortet och trycka "Hämta uppgifter från nätägare", vänta på svar, gå tillbaka igen och trycka "Starta leverantörsbyte".
5. Leveransen startar av sig själv.

Det är minst 4 sidor och 8–10 klick, och två återbesök som ingen påminner om.

**Det som är fel:**

- Formuläret frågar efter saker som kunden ändå lämnar vid signeringen (fullmakt) och saker som bara nätägaren vet (anläggnings-id, nätområde, tre olika startdatum).
- Två fält, "Fullmaktsstatus" och "Kundbekräftelse", sparas aldrig.
- Ett fält, "Standardval för uppgiftsbegäran", styr i hemlighet vad en uppladdad fullmakt gäller för.
- För att koppla till en befintlig kund måste man klistra in ett internt kundnummer i stället för att söka.
- Formulärets felruta säger alltid "tekniskt eller formatmässigt fel", oavsett vad som gick fel.

**Sex vägar att skapa kund eller avtal, som beter sig olika:**

| Väg | Vad som händer |
|---|---|
| Formuläret | Det enda som skickar signeringslänk direkt |
| Massimport | Avtal kan få läget "Väntar signering" utan att någon länk skickats; kundkortet erbjuder sedan "Skicka **ny** länk" |
| Webbansökan via webbplatsens koppling | Går automatiskt |
| Webbansökan, knappen "Skapa kund" | Skapar kund men inget avtal |
| Publika sidan "Teckna avtal" | Skapar bara ett utkast utan avtal, trots att kvittot säger "Avtalet är mottaget" |
| Kundkortets "Nytt avtal" | Två egna formulär med annan ordning på valen och annan sida efteråt |

**Kundkortet:**

- Handläggaren ser 5 huvudflikar med 9 delar; plattformen 6 med 20.
- Dubbelt: "Avtal & fullmakt" ligger under Översikt medan "Avtal" ligger under en annan flik; kontaktuppgifterna visas två gånger; fliknamn stämmer inte med rubriken inne på sidan.
- Tekniskt: kontrollsummor ("Signaturhash", "PDF-hash"), interna id, "Prisversion", "Explicit slut", "Switch outbound har fallerat", "Move out", "Köad för Ediel-sändning". I kundregistret: "Alla operations", "Aktiva signaler".
- **Missvisande läge**: en nyss registrerad kund märks "Aktiv kund"; "Avtal och fullmakt är klara" visas så fort något avtal finns, även osignerat; "Elleveransen är aktiv" visas när bytet är bekräftat, inte när leveransen börjar; startdatum syns inte överst.
- Knappar som "Följ upp leverantörsbyte" leder till en flik handläggaren inte får se, och sidan hoppar då tyst tillbaka till Översikt.

**Texter:**

- Samma kundläge heter olika saker i registret och på kortet ("Aktiv"/"Aktiv kund", "Förbereds"/"Utkast").
- Valet "Skapa och markera som blockerad" ger ett läge som registret troligen visar med ett internt kodnamn och som inget filter hittar.
- Knappen "Signera avtal" för personal betyder egentligen "skicka länk". "Registrera kontakt" öppnar ett supportärende.
- Personal kan kryssa i "Villkor accepterade" och "Fullmakt finns" åt kunden i webbansökan. Det kan vara en juridisk risk, beroende på hur uppgiften används senare.

### 2.3 Daglig drift och meddelanden med nätbolagen

Meddelanden mellan elhandlare och nätbolag ("kunden byter till oss", "skicka mätvärden", "vi har tagit emot") kallas Ediel. Driftens jobb är att se till att de går iväg, att svar kommer och att inget fastnar.

- **83 sidor** i området, i fem grupper: dagligt arbete (cirka 15), översikter (6), kontroll av meddelanden och e-post (cirka 12), tekniska inställningar och tester (cirka 30), juridiska underlag och gallring (12).
- **Ingen enda lista över vad som ska göras i dag.** Arbetskön saknar stoppade utskick, ärenden från nätbolagen och lagkravsfrister. Bolagets driftperson har 11 ställen i menyn att titta på och ytterligare 4 utanför. Gridex egen drift behöver titta på minst ett tiotal sidor.
- **Nästan samma sak flera gånger:**
  - Köer: Arbetskö och Driftuppgifter läser delvis samma uppgifter. Till det kommer "Utskick som behöver åtgärdas", nätbolagsärenden, processbevakning, mejlgranskning och två listor med osäkra matchningar.
  - Översikter: startsidan, Driftöversikt, Operations, Ediel, Edielöversikten och Systemstatus. Två av dem har samma behörighetskrav och visar mest samma siffror.
  - Larm: sex olika larmlistor. Dessutom räknar systemet fram egna larm för meddelandeflödet som ingen sida visar.
  - "Redo att starta": tre ställen för närliggande steg.
- **Tekniska verktyg** (testcenter, certifiering, regelregister, adressering) är dolda i bolagens meny, vilket är bra. Men ungefär 15 av dem går ändå att öppna med en direktlänk för kundtjänst, driftpersonal och efterlevnad. Automationssidan visar utvecklarens interna etikett "Batch 2B".
- **Språket i Gridex egen drift** är tekniskt rakt igenom: "Outbound queue", "Inbound Mail Engine", "Route-readiness", koder i menyn, interna id, råa statusord som "unresolved", och byggrester som "Batch 4 · Foundation" och "Full avancerad modul byggs senare". Okända statusar görs automatiskt om till halvengelska ord.
- För bolagens användare finns redan en enklare "affärsvy" utan koder på flera sidor, vilket är bra.

### 2.4 Fakturering, priser och avtalsutbud

**Fakturering:**

- Det mesta sker automatiskt en gång i månaden. Faktureraren arbetar på 3–4 sidor med 8–10 knappar, men det finns 12 sidor under fakturering. Fyra syns inte i menyn och saknar länkar (underlagslistan, import, datakvalitet och en granskningssida för inlästa dokument). Två är tomma vidarekopplingar.
- Knappen "Uppdatera fakturaunderlag" gör inte det namnet säger; den förbereder fakturautkast. Att skapa underlag görs med en annan knapp på en sida som inte finns i menyn.
- Godkännande sker bara för alla på en gång. Det går inte att hålla tillbaka en enskild faktura.
- Fem ord för nästan samma sak: godkänn, attestera, utfärda, skapa fil, skicka. Samlingsfakturor använder andra ord än vanliga fakturor.
- Tre inställningssidor med nästan samma namn: "Fakturaintegrationer", "Fakturainställningar", "Faktureringsinställningar".
- Ingen standardroll är en ren fakturerare. Rätten att exportera fakturor finns bara hos admin- och driftroller.
- Analysdelen saknar helt ekonomiska nyckeltal som fakturerat belopp och intäkt.

**Avtal och priser:**

- Bara plattformsägaren kan skapa och prissätta avtal. Elbolagets prisansvarig kan i praktiken bara slå på eller pausa ett avtal i en säljkanal – och troligen inte ens det, eftersom ingen standardroll har den behörigheten.
- Den som skapar ett avtal måste förstå cirka 15 begrepp: avtalsprodukt, produktserie, avtalsversion, prisversion, prisplan, prislista, kampanj, kampanjversion, villkorsversion, tilldelning, kanal, publicering, juridiskt läge, juridiska tillägg och juridikprofil. Till det kommer åtta livslägen och tre (eller sju, beroende på var man tittar) kanallägen. Formuläret har 44 fält.
- Varningar som "Prislistan är inte låst" eller "E-postmallar saknas" visas utan länk till var man rättar det.
- Plattformsägaren kallas på tre sätt i texterna: "platform admin", "superadmin" och "Gridex".

**Språk:** engelska rollnamn ("Pricing manager", "Finance readonly"), "Forecast-policy", "monthly/hourly", "providerstatus", "Kör Batch 4C-migrationen först", "Lazy-loadad", "foreign keys", "Dry-run", "Storage-byte", "Fjärr-URL:er".

**Lagring och gallring** har en egen arbetsyta med egen inloggning och utloggning, utanför personaldelen. Menyn där har 5 länkar men det finns 6 sidor. GDPR-sidorna är mest begripliga, men "Importera raderingslogg (JSON)" är en it-uppgift.

### 2.5 Plattform, bolag, användare och inställningar

**Att starta ett nytt elbolag:**

- Det finns ingen sammanhållen guide. Arbetet sprids över 15–18 sidor: ett kort formulär för att skapa bolaget, ett mycket långt bolagskort med ett dussin avsnitt (bland annat e-post i sju delsteg), och 6–8 andra sidor för avtal, juridik, API-nycklar, tre olika testsidor, driftstart och kommunikationsvägar. Sedan tar bolaget över på sina egna inställningssidor.
- Ingenting talar om i vilken ordning stegen ska göras. Bolagskortets kontrollpanel visar sex rutor men saknar användare och fakturering.
- Bolaget har två lägen samtidigt ("Tenant · Onboarding" och "Produktion · Ej godkänd") och det framgår inte hur de hänger ihop.
- Länken till juridikavsnittet på bolagskortet pekar fel.
- Det finns en andra väg att skapa en elhandlare ("Ny elhandlare bakom ombud").
- En partnerplattform (white-label) kan inte skapas i systemet; sidan säger "via SQL".

**Plattform, partnerplattform och bolag:**

- Skillnaden syns dåligt. Plattformssidor märks "Platform Control" på engelska; partnerplattformens sidor märks "Bolagsyta" trots att de visar flera bolag.
- Tre av fyra sidor för partnerplattformen visar exakt samma tabell under olika rubriker.
- Partnerplattformens roll saknar beskrivning i rollistan och har ingen sida för att hantera användare, trots att beskrivningen lovar det.
- Användare hanteras på tre olika ställen.

**Inställningar finns på minst 9 ställen** i fem olika menygrupper. Bolagsuppgifterna kan redigeras på två sidor med nästan samma fält – en för plattformen och en för bolaget – med två olika sparfunktioner, vilket kan ge motstridiga ändringar. Faktureringsinställningar ligger under Fakturering, inte under Inställningar. E-postinställningar finns bara inne på bolagskortet.

### 2.6 Kundportalen och de publika sidorna

- Kundens inloggning ser ut som personalens, med exempeladressen "namn@bolag.se". "Glömt lösenord" leder till en sida märkt "Gridex CIS", och tillbakalänken går till personalens inloggning.
- Portalens meny har 8–9 val där "Status", "Ärenden" och "Komplettera" överlappar.
- Kunden kan inte själv ställa en fråga eller starta ett ärende, och det finns ingen sida för egna uppgifter (byta e-post eller lösenord).
- Branschord syns fortfarande: "uppgiftsbegäran", "kundflöde", "fakturaunderlag", "fakturapartner", "preliminära underlag".
- "Teckna avtal" visar inte vilket bolag, avtal eller pris det gäller, visar alla fält samtidigt (både personnummer och företagsnamn), förklarar inte var man hittar anläggnings-id och länkar inte till villkor eller ångerrätt. Den skapar dessutom inget avtal (se 2.2).
- Webbplatsens startsida riktar sig till elbolag, inte till elkunder.
- Signeringssidan är däremot tydlig och skriven på bra svenska.

### 2.7 Felmeddelanden

- Det finns två principer för felmeddelanden i koden som säger emot varandra. Den ena visar databasens egen text, med detaljer och tips, rakt till användaren. Den andra döljer databastexten och visar ett vanligt meddelande. Den första används på 13 ställen.
- På flera sidor kan behörighetskoder eller rå databastext nå skärmen.

---

## 3. Hur systemet är byggt i dag

Tänk dig ett kontor:

| Del | Vad det är | Hur stort |
|---|---|---|
| Skärmar | Sidorna personal och kunder ser | 221 sidor |
| Knappar | Det som sparar eller ändrar något | 127 filer med sådana åtgärder |
| Brevlådor | Ingångar som andra system använder (webbplatsen, partner, nätbolagens meddelanden, ärendetjänst, interna jobb) | 317 ingångar |
| Väckarklockor | Jobb som körs på schema (hämta mejl, skicka meddelanden, hämta spotpriser, fakturera, gallra) | cirka 30 |
| Arkivet | Databasen | cirka 1 000 tabeller i 90 avdelningar, uppbyggd av 1 803 ändringar i följd |
| Verkstaden | Koden bakom skärmarna | 62 lådor; en av dem (nätbolagsmeddelandena) är nästan hälften |

Totalt är det cirka 480 000 rader kod i 2 540 filer, plus cirka 2 400 testfiler.

**Det som är bra:**

- Skydden är på plats. Varje sida och knapp kontrollerar behörighet, och bolagen skiljs åt både i koden och i databasen. Översynen hittade inga försvagade skydd.
- Det finns en aktuell, maskinskriven helbild av databasen.
- Det finns många automatiska kontroller.

**Det som är rörigt:**

- **Entrén är belamrad.** Cirka 70 av 105 filer i projektets rot är gamla följesedlar, patchinstruktioner, ändringslistor och loggar från juli–augusti 2026. Inget använder dem.
- **Samma sak i flera lådor.** "Kund" finns i sju lådor, "avtal" i tre, "drift" i tre med nästan samma namn. En låda som heter ungefär "driftmaster" handlar egentligen om juridiska texter. Roller beskrivs på två ställen. Felmeddelanden har två regelböcker med motsatt hållning.
- **Delade pärmar.** 57 filer är delade i "del 1, del 2 …" bara för att hålla dem under 2 000 rader. Delarna har siffror i stället för innehållsnamn och hänvisar till varandra kors och tvärs. Exempel: hela kundkortet ligger i "del 4" av en sida som i sig bara är tre rader.
- **Passerkontrollen har många skyltar.** Kärnan är gemensam och bra, men runt den finns ett femtontal olika sätt att fråga "får den här personen göra detta?", med olika namn och olika beteende vid nej (ibland skickas man vidare, ibland får man ett fel). Schemalagda jobb kontrollerar sin nyckel på två olika sätt. Det finns ingen skriven regel för vilket sätt som gäller var.
- **Arkivet saknar innehållsförteckning för människor.** Helbilden är 274 000 rader. Det finns ingen kort beskrivning av vad som finns och varför. Arkitekturbeskrivningen är tre rader.
- **Kvalitetskontrollerna är svåra att överblicka**: 295 kommandon, 63 automatiska kontrollflöden, 8 olika inställningar för typkontroll (varav 2 rester), och 43 tester som läser koden som text i stället för att pröva hur den beter sig.
- **Stora filer** blandar visning, regler och databas: avtalssidan (1 743 rader, egentligen två olika sidor i en fil), fakturaunderlagsmotorn (1 787), adressmotorn (1 591), kundformuläret (1 571).

---

## 4. Hur det borde se ut (målbild)

Principen genom hela målbilden: **visa bara det som behövs för uppgiften, kalla samma sak samma sak överallt, och låt systemet säga till när något ska göras.** Inget i målbilden försvagar behörigheter eller bolagsgränser.

### 4.1 Menyer per rolltyp

| Rolltyp | I dag | Efteråt |
|---|---|---|
| Handläggare | 21–22 val | cirka 10: **Att göra** (arbetskö med lagkrav och datakvalitet) · **Kunder** (sök, registrera, nya ansökningar, fullmakter) · **Byten och flyttar** · **Frågor till nätbolag** · **Meddelanden** · **Mätvärden** · **Historik** |
| Fakturerare | 19 val, mest fel saker | **Fakturering** (månadens fakturor, faktura, saknade mätvärden, export, krediteringar) · **Kunder** (sök) · **Rapporter**. Inställningar bara för den som får ändra dem |
| Chef / bolagsadmin | 23–28 val | **Översikt** (en sida) · **Rapporter** · **Att göra** (läsa) · **Kunder** · **Avtal och priser** · **Bolaget** (användare, uppgifter, fakturainställningar, kundinloggning, historik) |
| Plattformsägare | 80 lösa val | cirka 7 grupper: **Bolag** (alla bolag, användare och roller, uppstart) · **Drift i dag** (en arbetskö, systemstatus, att granska) · **Meddelanden med nätbolag** · **Anslutning till nätbolag** (aktörer, kommunikationsvägar, certifikat, beredskap) · **Test** (ett testcenter) · **Underlag och gallring** · **Säkerhet och system**. Tekniska undersidor nås inifrån huvudsidorna |

Inloggningen leder direkt till Översikt. Mellansidan försvinner. Varje menynamn är samma som sidans rubrik. Varje namn finns bara en gång.

**Så blir det färre val utan att något försvinner:** närliggande sidor blir flikar på en gemensam sida, och varje flik visas bara för den som får öppna den. Gamla adresser fortsätter att fungera och leder vidare till den nya platsen. Ingen behörighet ändras.

| Nytt menyval (bolaget) | Ersätter dagens |
|---|---|
| Översikt | startsidan, Driftöversikt, Leveransflöden och mellansidan efter inloggning |
| Arbetskö (med filter) | arbetskö, lagkrav, datakvalitet, driftuppgifter, kontroll av kunddata, utskick som behöver åtgärdas, redo för byte, saknade mätvärden, saknade fakturaunderlag |
| Frågor till nätbolag | uppgiftsbegäran och anläggningsuppgifter |
| Meddelanden | meddelanden och utskick |
| Fakturering (flikar) | fakturor, underlag, kvalitet, import, dokumentgranskning, krediteringar, export |
| Rapporter (flikar) | analys, portfölj, prognos, avvikelser, rapporter |
| Kunder (flikar) | kundregister, dubbletter, import |
| Bolagsuppgifter (flikar) | bolagsinställningar och kundinloggning |
| Fakturainställningar (flikar) | faktureringsinställningar och fakturaintegrationer |
| Avtal och priser | avtal, marknadsdata och villkorsändring |

| Ny grupp (plattformen) | Innehåll |
|---|---|
| Bolag | Alla bolag (uppstart, juridik, aktörstest och partnerplattform som flikar), Användare och roller, Statistik |
| Drift i dag | Översikt, Plattformens arbetskö (med mejlgranskning och båda listorna med osäkra matchningar), Systemstatus, Händelser |
| Kunder och avtal | Kunder, Ansökningar, Fullmakter, Avtal, Priser |
| Meddelanden med nätbolag | en meddelandevy, Kontrollvy, Regler |
| Anslutningar | Aktörer och nätbolag, Kommunikationsvägar, Certifikat, Beredskap, E-post |
| Test | ett testcenter |
| Underlag och gallring | juridiska underlag som en lista, gallring |
| Säkerhet och system | Revisionslogg, kopplingar till andra system, säkerhet och diagnostik, partnerplattformar |

Plattformen går då från 80 lösa val till cirka 27 val i 8 grupper. En chef i bolaget får cirka 16–19, en handläggare cirka 12 och en fakturerare cirka 6. Antalen efteråt är uppskattningar.

### 4.2 Kundresan

| | I dag | Efteråt |
|---|---|---|
| Sidor till skickat avtal | 1–2 | 1 |
| Fält före "Skicka" | cirka 79 (20–30 i praktiken) | cirka 12 |
| Sidor till leveransstart | 4 eller fler | 2 (registrering och kundkort) |
| Manuella klick efter signering | 2 klick och två egna återbesök | 0 när allt går som det ska; en uppgift i arbetskön bara om något stoppar |
| Vägar att skapa avtal | 6, olika beteende | 1 gemensam väg med samma val överallt |
| Kundläge | två listor, en tidslinje och ett kort som säger olika | ett kundläge i 6 steg, med datum och nästa steg överst |

- **Formuläret i tre steg**: 1) Kund (namn, personnummer, e-post, telefon). 2) Adress och önskad start. 3) Avtal och "Skicka för signering". Faktura, prisavvikelser, uppladdat signerat avtal och nätbolagsuppgifter göms under "Mer".
- **Tas bort**: fälten som inte sparas, de tre extra startdatumen (de kommer från nätbolaget), det inklistrade kundnumret (ersätts av sökning).
- **Kundkortet får fyra flikar**: Översikt (läge, datum, nästa steg) · Avtal (avtal och fullmakt tillsammans) · Kunduppgifter · Historik. Kontrollsummor, id och sändningsdetaljer visas bara för plattformen.
- **Efter signering** frågar systemet självt nätbolaget om anläggningsuppgifter och startar bytet. Avvikelser hamnar i arbetskön.

### 4.3 Daglig drift

| I dag | Efteråt |
|---|---|
| 6 översikter | 1 **Driftläge** för bolaget, 1 för Gridex |
| Arbetskö, Driftuppgifter, nätbolagsärenden, stoppade utskick, processbevakning, lagkrav | 1 **Att göra i dag**, med filter för typ och frist |
| 3 listor med osäkra matchningar och mejlgranskning | 1 **Behöver granskas** (flik i Att göra, bara Gridex) |
| 6 larmlistor (och larm som inte syns) | 1 **Larm** (flik i Att göra), där alla larm syns |
| 3 meddelandelistor, utkorg och utskick | 1 **Meddelanden till och från nätbolag** |
| Byten, två "redo"-sidor och tre massåtgärdssidor | **Leverantörsbyten** med flikarna *Att skicka* och *Att starta* |
| Uppgiftsbegäran, anläggningsuppgifter, nätbolagsförfrågan | 1 **Frågor till nätbolag** |
| Tre sidor om datakvalitet | 1 **Datakvalitet** |
| cirka 30 tekniska sidor | Samlas i **Teknik (Gridex)** i fyra grupper |
| cirka 10 test- och certifieringssidor | Samlas i **Test och certifiering (Gridex)** |
| 12 sidor för juridiska underlag och gallring | 1 **Juridiska underlag** med flikar |

Bolagets drift går från cirka 30 ställen att hålla koll på till **8 sidor**. Gridex får samma 8 plus Behöver granskas och Larm. De övriga cirka 50 sidorna finns kvar men bara i två tydligt avgränsade Gridex-områden.

### 4.4 Fakturering, priser och avtal

| | I dag | Efteråt |
|---|---|---|
| Fakturasidor | 12, varav 4 utan ingång och 2 tomma | 3: **Månadens fakturor**, **Faktura**, **Inställningar**. Import och dokumentgranskning flyttas till kundintaget; datakvalitet bakom "Avancerat" |
| Ord för fakturasteg | godkänn, attestera, utfärda, skapa fil, skicka | **Granska → Godkänn → Skicka** (eller Skapa fil), samma för alla fakturor |
| Fakturainställningar | 3 nästan likadana namn | 1 sida med två flikar: villkor och fakturaleverantör |
| Begrepp för avtal | cirka 15, 8 + 7 lägen | 3 synliga: **Avtal**, **Pris**, **Säljs i**. Versioner skapas automatiskt. Lägen: Utkast, Till salu, Pausad, Stängd |
| Prisansvarig hos elbolaget | 1 sida och knappar som ingen standardroll når | En guide per avtal: Pris → Villkor → Kanaler → Klart. Varje hinder har en länk "Åtgärda här" |
| Lagring och gallring | Egen arbetsyta, 6 sidor, 5 i menyn | Under Dataskydd i personaldelen, en lista per typ av uppgift |

### 4.5 Plattform, bolag och kundportal

| Område | I dag | Efteråt |
|---|---|---|
| Starta ett bolag | 15–18 sidor, ingen ordning, två lägen | **En startguide** med 6 numrerade steg: Bolagsuppgifter · Användare · Avtal och juridik · Kundmejl och webb · Test · Driftstart. Varje steg visar klart/inte klart och leder till rätt sida. Ett samlat läge: Under uppstart / I test / I drift / Pausad |
| Bolagskortet | Mycket lång sida, cirka 12 avsnitt | Flikar: Översikt · Uppgifter · Juridik · E-post · Nätbolagsmeddelanden · Avancerat |
| Testsidor | 5 ingångar | 1 testsida per bolag; det centrala testcentret blir ett Gridex-verktyg |
| Roller | 16 roller, upp till 3 namn per roll | **8 synliga roller** med ett svenskt namn var: Bolagsansvarig · Drift · Kundtjänst · Kundtjänstansvarig · Pris (med godkännande som tillägg) · Ekonomi och ledning (läsa) · Revision (läsa) · Integration (teknisk, dold). Bakgrundsrollerna visas aldrig |
| Användare | 3 sidor | 1 lista med bolagsfilter för plattformen; bolaget behåller sin egen |
| Märkning | Engelska och fel märkning | Tre tydliga märken: **Gridex plattform**, **Partnerplattform**, **Ditt bolag** |
| Partnerplattform | 3 identiska sidor | 1 sida **Mina bolag** med kolumner för test och driftstart |
| Inställningar | 9 ställen | 1 **Inställningar** per bolag med flikar: Bolagsuppgifter · Fakturering · Fakturakoppling · Kundinloggning · E-post · Användare. Plattformen redigerar samma formulär |
| Kundportal | 8–9 val, personalens inloggning | 5 val: **Översikt · Fakturor · Avtal · Förbrukning och anläggningar · Ärenden** (med "Ny fråga" och kompletteringar). Ny sida **Mina uppgifter**. Egen inloggning med bolagets namn |
| Teckna avtal | Generiskt formulär som inte skapar avtal | Visar bolag, avtal och pris överst, fält efter kundtyp, hjälptext ("finns på din elfaktura"), länk till villkor och ångerrätt, och går samma väg som övriga avtal |

### 4.6 Koden och filerna

| Område | I dag | Efteråt |
|---|---|---|
| Projektets entré | 105 filer, cirka 70 historiska | cirka 30 filer. Historiken flyttas till det befintliga arkivet för dokument |
| Kund | 7 lådor | 1 låda för kund med tydliga underavdelningar: register, anläggningar, ärenden, kundservice, portal, drift |
| Drift | 3 lådor med nästan samma namn | 1 låda för drift med underavdelningar; den juridiska delen flyttas till juridik |
| Avtal | 3 lådor | 1 låda: utbud, kundavtal, ansökan |
| Juridik | 2 lådor och 2 nästan likadana bolagsprofiler | 1 låda: plattform, bolag, kund |
| Felmeddelanden | 2 regelböcker med motsatt hållning | 1, där databasens text aldrig visas för användaren |
| Roller | Beskrivs på 2 ställen | 1 ställe |
| Behörighetskontroll | cirka 15 sätt | Samma kärna, samlad bakom en ingång, med en kort tabell "vilken kontroll när". Alla schemalagda jobb kontrollerar nyckeln på samma sätt |
| Delade filer | 57 filer med "del 1–4" | Delar med namn efter innehåll (t.ex. "kvittenser", "meddelanden") |
| Databasen | 1 803 ändringar, ingen översikt | En kort, automatiskt uppdaterad översikt per avdelning. Gamla ändringar rörs inte |
| Kommandon och kontroller | 295 kommandon, 8 typinställningar | cirka 10 huvudkommandon ("snabb kontroll", "full kontroll", "databaskontroll") och ett register över resten. 6 typinställningar |

---

## 5. Vägen dit, steg för steg

Varje steg är litet, kan granskas för sig och testas innan nästa börjar. Ordningen är störst nytta och minst risk först. Steg som ändrar vem som får se vad är markerade och kräver beslut först.

### Etapp 1 – Namn och texter (ingen ändrad funktion)

1. Ett namn per sak: menynamn = sidans rubrik, inga dubbla namn, svenska överallt. Ta bort byggrester ("Batch 2B", "Foundation", "byggs senare").
2. Rätt rollnamn: ett svenskt namn per roll, rätt namn i inbjudan.
3. Fakturaorden: "Fakturaunderlag" → "Fakturor", "Uppdatera fakturaunderlag" → "Räkna om fakturorna", ett namn för fakturainställningarna.
4. Kundportalens inloggning och texter i vardagsspråk; "Glömt lösenord" leder tillbaka till kundens inloggning.
5. Rätta länken till juridikavsnittet på bolagskortet.
6. En gemensam lista med ord för kundlägen och fakturasteg, som alla sidor använder.

### Etapp 2 – Rätta det som säger fel sak

7. Ny kund ska inte kallas "Aktiv". "Avtal klart" ska kräva signerat avtal. "Leverans aktiv" ska följa faktiskt startdatum.
8. Ta bort eller rätta fälten som inte sparas eller styr något i hemlighet.
9. Knappar med fel namn ("Signera avtal", "Skicka ny länk", "Registrera kontakt") och länkar som tyst hamnar på Översikt.
10. Felmeddelanden: databasens text visas aldrig för användaren.
11. Varje publiceringshinder för avtal får en länk "Åtgärda här".

### Etapp 3 – En översikt och en arbetslista

12. Inloggningen leder direkt till Översikt; mellansidan tas bort.
13. Driftöversikt och Operations blir en sida.
14. Arbetskön kompletteras, en källa i taget: stoppade utskick, nätbolagsärenden, lagkravsfrister, larm. Driftuppgifter blir ett filter i arbetskön.
15. Ny meny per rolltyp enligt 4.1, en grupp i taget. Sidor som inte används av rollen göms ur menyn men finns kvar; gamla adresser leder vidare.
15b. Skydd mot att menyn växer igen: en automatisk kontroll att varje menyval har samma krav som sidan, och att varje sida antingen finns i menyn, är en flik eller står på en uttrycklig lista över sidor som bara nås via länk.

### Etapp 4 – Kortare vägar

16. Kundformuläret i tre steg; resten under "Mer".
17. Efter signering frågar systemet självt nätbolaget och startar bytet; avvikelser till arbetskön.
18. Import, webbansökan och "Teckna avtal" går samma väg som formuläret.
19. Kundkortet med fyra flikar.
20. Startguide för nya bolag, ovanpå befintliga sidor.
21. En inställningssida per bolag med flikar; den dubbla redigeringen av bolagsuppgifter tas bort.
22. Kundportalen med fem val, "Ny fråga" och "Mina uppgifter". "Teckna avtal" görs om.

### Etapp 5 – Samla sidor

23. Meddelandelistorna blir en; larmlistorna blir en flik; "redo"- och massåtgärdssidorna blir flikar.
24. Fakturering på tre sidor; lagring och gallring flyttas in under Dataskydd.
25. Partnerplattformens tre sidor blir en.
26. **Kräver beslut:** tekniska sidor flyttas till Gridex-områden och stängs för bolagens roller (ändrar vem som får öppna dem).

### Etapp 6 – Ordning bakom skärmarna

27. Städa projektets entré (egen ändring, ingen kod påverkas).
28. Skriv kartor: en sida om hur systemet är byggt, en automatisk databasöversikt och tabellen "vilken kontroll när".
29. Byt "del 1–4" till namn efter innehåll, en mapp i taget.
30. Slå ihop små lådor (kundanläggningar, systemhälsa, den juridiska "driftmaster"-lådan, dubbla bolagsprofiler) – först med hänvisningar, sedan flytt, sist bort med hänvisningarna.
31. Samla behörighetskontrollerna bakom en ingång utan att ta bort någon kontroll; alla schemalagda jobb använder samma nyckelkontroll.
32. Slå ihop kund-, avtal- och driftlådorna i flera små ändringar.
33. Gruppera kommandona; skriv om tester som läser koden som text till tester som prövar beteendet.
34. **Kräver beslut:** flytta det stora bevisarkivet (447 MB) utanför projektet.

### Etapp 7 – Roller (sist)

35. **Kräver beslut:** gå från 16 till 8 roller enligt 4.5. Det ändrar behörigheter i databasen och görs därför sist, när allt annat är på plats.

**Samordning:** steg som flyttar många filer (främst etapp 6) måste samordnas med övriga pågående arbeten i projektet enligt projektets regler för reservation och en skrivare per fil.

---

## 6. Beslut som behövs från verksamheten

| Nr | Fråga | Varför det spelar roll |
|---|---|---|
| B1 | Vilken roll ska få publicera och pausa avtal i säljkanaler? | I dag har ingen standardroll den rätten, så knapparna syns aldrig för bolagen |
| B2 | Ska det finnas en fakturerarroll, och vilken roll ska sköta köerna för mätvärden och fakturaunderlag? | Ingen standardroll har rätt att skriva fakturaunderlag eller skicka meddelanden, så flera köer fungerar bara för plattformen |
| B3 | Ska rollerna bli 8 i stället för 16, och vilka slås ihop? | Påverkar alla användare; görs sist |
| B4 | Ska tekniska sidor stängas helt för bolagens roller? | I dag kan cirka 15 tekniska sidor öppnas med direktlänk av kundtjänst, drift och efterlevnad |
| B5 | Ska en enskild faktura kunna hållas tillbaka? | Det finns ingen sådan funktion i dag |
| B6 | Ska personal kunna kryssa i "Villkor accepterade" och "Fullmakt finns" åt kunden? | Möjlig juridisk risk |
| B7 | Ska "Teckna avtal" på webben skapa ett riktigt avtal, eller heta "Ansök om avtal"? | Kvittot säger i dag att avtalet är mottaget, fast inget avtal skapas |
| B8 | Arkivera eller radera de gamla filerna i projektets entré? | Historiken finns kvar i versionshanteringen oavsett |
| B9 | Ska bevisarkivet (447 MB) flyttas utanför projektet? | Kräver samordning med dem som äger kontrollerna |
| B10 | Ska rollen för teknisk integration stängas ute från personaldelen? | Enligt sin beskrivning ska den inte använda den, men släpps ändå in och ser tre menyval |

---

## 7. Bilaga: var i koden varje sak finns

"S" = kontrollerat i koden. "T" = troligt, inte helt verifierat. Radnummer gäller commit 6b63e641 på grenen `claude/happy-albattani-uq13mu`. Tidigare kända fynd finns i `role-review.md` i samma mapp och upprepas inte här.

### Menyer och roller

- Bolagsmeny `lib/admin/navigation.ts:40-132`, plattformsmeny `:134-278`, val `:309-319`, behörighetsfilter `:280-307` (S).
- Omsortering till verksamhetsgrupper `lib/admin/businessNavigation.ts:6-32`; "Avtal & pris" efter Inställningar `:17-18,32` (S).
- Mobilmeny med alla val `components/admin/AdminSidebar.tsx:122-133` (S).
- Antal per roll: framräknat genom att köra menyfiltret mot rollprofilerna `lib/admin/accessModel.ts:207-595` (S).
- Teknisk integrationsroll `accessModel.ts:590-594` ("Ska normalt inte använda admin-UI") släpps in via `lib/admin/guards.ts:182-184` (S).
- Ekonomi ser arbetskö via `accessModel.ts:148-150` (S).
- Menyval som kräver behörighet ingen har `navigation.ts:97-99` (S).
- Sidor utan menyval: jämförelse av 221 sidor mot menylänkar (S). Driftöversikten `app/admin/controltower/page.tsx`, Operations `app/admin/operations/page.tsx:390`, länkade bara från `app/admin/page.tsx:455,537` och `app/dashboard/*` (S).
- Dubbla namn `navigation.ts:61/167`, `:92/182`, `:118/267`; samma namn `:129,208`, `:50,126`, `:258` och `app/admin/ediel/unresolved/page.tsx:40` (S).
- Menynamn ≠ rubrik `navigation.ts:81` mot `app/admin/billing/page.tsx:309`; `:140` mot `platform/usage/page.tsx:82`; `:256` mot `ediel/settings/page.tsx:358` (S).
- "Platform Control" `components/admin/AdminHeader.tsx:21`, `app/admin/layout.tsx:98` (S).
- Inloggning till mellansidan `lib/auth/postLoginDestination.ts:3`, mellansidan `app/dashboard/page.tsx:135-176` (S).
- Menytester som måste följa med när menyn ändras: `__tests__/business-navigation-audit-regression.test.ts`, `__tests__/admin-navigation-tenant-visibility.test.ts`, `__tests__/admin-navigation-match.test.ts` (S). Flikar per behörighet kan byggas med befintliga `getAdminPageRequirement` och `hasPermissionRequirement` (`accessModel.ts:597-637`), som redan används i `app/dashboard/access.ts` (S).
- Tre namn per roll `accessModel.ts:434`, `lib/rbac/catalog.ts:70`, `lib/tenant/companyUserRoles.ts:51`; medlemsroller `companyUserRoles.ts:14-22`; inbjudan visar medlemsroll `app/auth/company-invite/page.tsx:79` (T).

### Kundresan

- Formulärets delar `components/admin/customers/CustomerIntakeForm.tsx:631,804,1074,1254,1351,1441,1505`; sex datumfält `:991-1000,1104-1113,1129-1180`; kundnummer som fritext `:1475-1484`; felrubrik `:623-626` (S).
- Fält som inte sparas: läses in `app/admin/customers/actions.part-1.ts:950-954`, används inte i skapandet `actions.part-2.ts:722-1140` (S).
- Dolt val för fullmaktens omfattning `actions.part-2.ts:810-816` (S).
- "Aktiv" direkt `actions.part-2.ts:857` (S). "Avtal klart" `lib/customers/customerCardSnapshot.ts:437`, `lib/customer-operations/customerCardTenantView.ts:70` (S). "Leverans aktiv" vid bekräftat byte `customerCardTenantView.ts:74` (S).
- Manuella knappar efter signering `customerCardTenantView.ts:147-161`, `components/admin/customers/CustomerBusinessActionsCard.tsx:317-327` (S).
- Signeringslänk bara från formuläret `actions.part-3.ts:210`, `actions.part-2.ts:1125`; "Skicka ny länk" `app/admin/customers/[id]/layout.tsx:175,182` (S).
- Webbansökan utan avtal `app/admin/website-applications/actions.ts:1191-1194`; personal kryssar åt kunden `website-applications/[id]/page.tsx:384-391` (S).
- "Teckna avtal" utan avtal `lib/external-contracts/intake.ts:433-436,458-466`, kvittotext `lib/external-contracts/publicIntakeFlash.ts:1-2` (S).
- Flik som tyst faller tillbaka `app/admin/customers/[id]/page.part-4.tsx:99-105`, länkar dit `components/admin/customers/contracts/helpers.ts:375,387,619,629,651` (S).
- Två listor med kundlägen `app/admin/customers/page.part-1.tsx:717-737` och `lib/customers/statusLabels.ts:3-25` (S). Läget för "blockerad" finns inte i databasens regel `supabase/migrations/20260629120000_*.sql:13-23` (T).

### Daglig drift

- 83 sidor, varav 56 under `app/admin/ediel/` (S).
- Arbetskö och Driftuppgifter läser samma uppgifter `app/admin/work-queue/page.tsx:465`, `lib/operations/db.part-1.ts:1065` (S); arbetskön saknar utskick, nätbolagsärenden och lagkrav (S, sökning i filen).
- Samma behörighetskrav för två översikter `controltower/page.tsx:93`, `operations/page.tsx:390` (S).
- Två "Driftstatus" `app/admin/company-actor-status/page.tsx:27`, `app/admin/system-health/page.tsx:187` (S).
- Larm som inte visas: skrivs av `lib/ediel/ops/driftAlarms.ts:240-267`, ingen sida läser dem (S; att de inte syns någon annanstans är T).
- Tekniska sidor öppna med direktlänk: kräver bara läsrätt för kommunikation, t.ex. `app/admin/ediel/rule-log/page.tsx:13`, `business-incidents/page.tsx:6`; rollerna med den rätten `accessModel.ts:413,468,507` (S).
- "Batch 2B" `app/admin/operations/automation/page.tsx:95` (S). Byggrester `ediel/masterdata-reconciliation/page.tsx:21,28`, `ediel/certification/page.tsx:83` (S). Okända lägen till engelska `lib/ui/format.ts:142-143` (T).
- Driftlådorna: `lib/ops/` (systemhälsa), `lib/opsMaster/readiness.ts` (juridiska texter), `lib/operations/` (byten m.m.); två översiktsmotorer `lib/operations/controlTower.ts` och `lib/ediel/operations/controlTower.ts` (S).

### Fakturering, priser, avtal

- Knappen som gör annat än den heter `app/admin/billing/page.tsx:610-616` → `app/admin/billing/actions.ts:75-77`; underlag skapas i `billing/underlays/GenerateUnderlayForm.tsx:84-98` (S).
- Sidor utan ingång: `billing/underlays`, `import`, `quality`, `ai-parser`; vidarekopplingar `partner-invoices`, `export-center` (S).
- Bara samlat godkännande `billing/page.tsx:619-629` (S).
- Tre inställningsnamn `navigation.ts:82`, `billing/integrations/page.tsx:107`, `billing/settings/page.tsx:57` (S).
- Prissidor bara för plattform: `requirePlatformAdminAccess` i sju sidor under `app/admin/pricing/` (S).
- Ingen standardroll har kanalpublicering eller paus: saknas i `accessModel.ts`, finns bara i `lib/rbac/catalog.ts:293-305` (T, profiler i databasen kan skilja sig).
- Kanallägen med 4 respektive 7 värden `lib/contracts/lifecycle.ts:64` och `lib/customer-contracts/types.ts:30-37` (S).
- Avtalssidan är två sidor i en fil `app/admin/contracts/page.tsx:205-676` och `:910-1743` (S).
- Lagring med egen arbetsyta `app/retention/layout.tsx` (S).

### Plattform, bolag, portal

- Bolagskortet `app/admin/companies/[id]/page.tsx` (1 657 rader); fel länk `:481` (pekar på `#tenant-legal-master`, avsnittet heter `legal-master` på `:769`) (S).
- Två lägen `app/admin/companies/[id]/layout.tsx:38-51` (S).
- Partnerplattform "via SQL" `app/admin/platform/white-labels/page.tsx:97` (S); tre identiska sidor `app/admin/whitelabel/{companies,actor-testing,go-live}/page.tsx` (S, jämfört).
- Dubbel redigering av bolagsuppgifter `app/admin/company-settings/page.tsx` och `companies/[id]/page.tsx:555-760` (S att de överlappar, T att det ger motstridiga ändringar).
- Portalmeny `app/portal/layout.tsx:36-92`; "Gridex CIS" `app/login/forgot-password/page.tsx:30` (S).
- "Teckna avtal" `app/teckna-avtal/page.tsx:9-104`; startsida `app/page.tsx:90-104` (S).

### Kodens ordning

- 105 filer i roten (S, `git ls-files`). De historiska nämns bara i `scripts/supabase-types-manifest.json` (S). Filer i roten som används och ska ligga kvar: `VERIFICATION.md`, `field-511-products-25-a-3.json`, `PROJECT_E2E.yaml`, `PROJECT_E2E_TENANTS.yaml`, konfigurationsfiler, `README.md`, `AGENTS.md`, `CLAUDE.md` (S).
- Två regelböcker för fel: `lib/errors.ts:7-21` visar databasens text med detaljer och tips; `lib/errors/safeActionErrors.ts` döljer den (S).
- Roller på två ställen: `lib/rbac/catalog.ts` och `lib/admin/accessModel.ts:207` (S).
- 57 delade filer (S); gränsen på 2 000 rader kommer från `AGENTS.md` (S); exempel `app/admin/customers/[id]/page.tsx` (3 rader) → `page.part-4.tsx` (S).
- Behörighetskärnan `lib/admin/guards.ts`; lager ovanpå i `lib/admin/apiGuards.ts`, `lib/admin/actionPresentation.ts`, `lib/ediel/actionAccess.ts`, `lib/auth/requirePermissionServer.ts` (skickar vidare i stället för att ge fel, `:21`), `lib/contracts/permissions.ts`; bolagsgränser i `lib/tenant/scope.ts`, `adminScope.ts`, `entityGuards.ts` (S).
- Schemalagda jobb: 30 i `vercel.json` (S); 11 använder `lib/automation/scheduledAuth.ts`, 16 kontrollerar nyckeln själva, t.ex. `app/api/cron/pricing/spot-prices/route.ts:18` (S enligt granskaren).
- Databasbild `supabase/schema.sql` (274 384 rader), ingen mänsklig översikt i `docs/database/`; `docs/codebase/ARCHITECTURE.md` är 3 rader (S).
- 295 kommandon i `package.json`, 63 kontrollflöden, 8 typinställningar varav `tsconfig.ediel-brp-certification-copy.json` och `tsconfig.ediel-retention-original-copy.json` bara nämns i historik (S). 43 tester läser källfiler som text (S enligt granskaren).
