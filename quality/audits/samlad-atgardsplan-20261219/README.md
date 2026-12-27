# Samlad åtgärdsplan: ånger, fullmakt, avtal, faktura och gränssnitt (2026-12-19)

Den här planen samlar allt arbete från de fem Claude-sessionerna och granskningen av avtal, fullmakter och fakturering från 2026-12-17. Den ersätter inte de detaljerade planerna. Den talar om vad som gäller nu, vem som gör vad, i vilken ordning, och hur CI hålls nere.

- **Samordnare:** sessionen på grenen `claude/quirky-bell-lr6qc0`. Samordnaren är ensam skrivare för den här filen. Andra agenter rapporterar till samordnaren.
- **Grund:** vår gren `b4ecd55b7d`, granskad 2026-12-22 mot main `75b07f46e8` och ops-dev.
- **CI:** grenen saknar PR. En push till den startar ingen körning.
- **Börja här:** avsnitt 2 (läget), 3.3 (nya fel som ska rättas), 6 (ordningen) och 8 (beslut).

---

## 1. Underlag som planen bygger på

| Underlag | Var | Innehåll |
|---|---|---|
| Granskning 2026-12-17 (102 punkter AVT-001–102) | Uppladdad HTML-fil, main `91471dc7` | 37 P0, 40 lokalt provade observationer. Avtal, fullmakter, ånger, pris, faktura, utskick, kundkort, Mina sidor, Ediel |
| Fullmakt, Ediel, signering, juridik | `claude/tender-sagan-ew7glv-handoff`, `quality/audits/fullmakt-ediel-signering-2026-12/` | PR #1546, rättning `28ec4538`, luckor L1–L9, steg 0–19, spår A–G, beslut B1–B7 |
| Avslutad fullmakt via kundsynk | `claude/dazzling-bell-18nh4w`, `quality/audits/poa-terminal-tenant-sync-20261219/` | Färdig patch för `tenantSync.ts` och test. Blockerad av gammal reservation från stängda #1107 |
| Avtal, prissättning, faktura | `claude/contract-plan-20261219`, `.agent-memory/contract-plan-20261219.md` m.fl. | PR #1544 (PR1), lokalt UI (PR3 del 1), PR2-listan, raderingslistan |
| Gränssnitt, roller, API | `claude/happy-albattani-uq13mu`, `quality/customer-intake-ui-20261215/` | Huvudplan H01–H214, fynd F001–F027, status 2026-12-19 |
| Fakturakedjan | `claude/intelligent-hypatia-579xcd`, `quality/audits/2026-12-19-faktura-kedjan/atgardsplan.md` | 26 fynd, arbetspaket FK-01–FK-15, beslut B1–B8 |
| Uppdrag: granskningsärenden | Användarens beskrivning 2026-12-19 | Kö och beslut för `customer_match_review_cases` |

Viktiga fakta från underlagen:
- Det finns inga kunder eller kundavtal i produktion. Efterhanteringen av gamla data är därför troligen liten, men den kontrolleras igen före körning.
- Gridex Web är ett eget repo. Den här sessionen kommer bara åt `gridex-ops-platform`. Webbens delar av punkterna markeras **Web** nedan.
- Kontrollen `targeted-regressions` är röd även på main. Orsaken är masterplan-taggar i tre testfiler som Codex äger. Den rättas inte i våra PR:er.

---

## 2. Läget 2026-12-22 (helgranskat)

Fem oberoende granskare och samordnaren har prövat hela planen mot koden, main, ops-dev och lagtexten. Tidigare lydelse finns i `historik-20261222.md`. Alla 489 kravrader från ursprungsunderlagen, med status, finns i `sparbarhet-20261222.md`.

| Fråga | Läge |
|---|---|
| Vår gren | `claude/quirky-bell-lr6qc0` på `b4ecd55b7d`, pushad. 37 commits efter main |
| Main | `75b07f46e8`. #1606 är inne |
| Våra migreringar | 97 väntar. De 64 befintliga funktioner de ändrar jämfördes med ops-dev. Två skiljer sig från det gamla schemat, men ingen av dem stoppar kedjan |
| **Nummerkrock** | `20261222100000`, `20261222200000` och `20261222500000` används redan av Ediel-sessionens migreringar i ops-dev. Alla våra okörda måste numreras om till efter `20261223520000` |
| ops-dev | 36 nya Ediel-migreringar är körda (`20261222050000`–`20261223520000`). Bara den första ligger på GitHub. Händelsen är känd och godkänd av ägaren (Ediel-sessionens handover 2026-12-22), men filerna behöver pushas innan vår kedja kan provas mot dem |
| Data | 0 kunder, 0 avtal, 0 webbansökningar, 5 bolag. 2 bolag saknar aktiv ägare, 4 saknar verifierad avsändardomän, 2 saknar telefonnummer |
| Nya värdelistor i ops-dev | Våra värden är jämförda med de nya CHECK-reglerna. Inget värde utanför listorna hittades (textsökning, inte körprov) |

### 2.1 Öppna PR:er som påverkar oss

| PR | Åtgärd |
|---|---|
| #1607 (Ediel-sessionen) | Rör vi inte. Delar bl.a. `underlayEngine.ts`, `switch-create-actions.ts`, `types.ts` och manifestet med oss. Den som går in sist synkar |
| #1468 | Synka och ta först. Inga konflikter. PR-texten lovar mer än koden gör om 403 och ska rättas. Sedan #1469–#1471 i ordning |
| #1525, #1513 | Synka, läs röda kontroller och ta in. Inga konflikter |
| #1537 | Tas in via vår gren med nytt migreringsnummer. Löser R14 |
| #1505 | Görs om på vår gren (fel bas, gammalt nummer) |
| #1174 | Kan stängas. Spärren finns redan i vår layout, och patch 05 går att lägga in |
| #1544, #1499 | Kan stängas: #1544 när vår gren är i main, #1499 efter Ediel-ägarens kontroll |

### 2.2 Fel i planen som är rättade

1. **Skenlås.** #1489, #1522 och #1565 låser inte våra UI-filer. GitHub visar filerna bara för att PR:erna har gammal bas. Alla UI-patchar utom 05 är inlagda.
2. **Migreringarna låg före main.** Main har redan skrivit om samma index och nyckelfunktion (`20261220000300`). Våra 86 okörda har bytt nummer från `20261219…` till `20261222…`. Kommentarer inne i SQL-filerna kan ännu nämna de gamla numren. Sista delen av numret är oförändrad.
3. **Mains nycklar för preliminär fakturering försvann.** Våra tre ångermigreringar behåller dem nu, och två bevakningar samma dag går att spara. Eget test.
4. **Behörighetsspärren per bolag (H20) togs bort igen.** `20261231530000` byggde på signeringsfunktionen från före `461000`. Den, och `551000`, bygger nu på den bolagsbundna versionen. Eget test.
5. **`20261231540000` hade stannat i ops-dev.** Där saknar funktionen en kommentar men är i övrigt lika. Migreringen godtar nu båda formerna.
6. **Rader som strider mot senare beslut:** plattformens avsändare för kundmejl är ersatt av "alla kundmejl från bolagets verifierade domän" (avtalsmallar-plan §10). "En fakturaavgift per samlad faktura" är ersatt av att avgiften är borttagen. Fullmaktens 12 månader räknas enligt den senare raden i 8.1. Samtycke till timpris krävs bara för tim- och kvartspris. "Aldrig över nätägarverifierat" är ersatt av §11.2.
7. **`/teckna-avtal` är en ansökan**, inte ett bindande köp. Knappen "Teckna elavtal" hör inte hemma där (H51).
8. **Kontrollerat och avfärdat:** H21 (läsning mellan bolag i `company_capabilities`). Policyn med `true` finns, men en begränsande policy kräver eget bolag. Kontrollerat i ops-dev. Att ta bort den onödiga policyn är städning.

Kontrollerat: alla 86 migreringar går igenom på mains schema och efter #1606:s migreringar, i en lokal Postgres 16. Undantag: #1606:s migrering `20261221400100` stannade på testdatabasens standardrättigheter, vilket troligen beror på testmiljön. Hela kedjan är inte körd på Postgres 17.

Tester 2026-12-22, efter R1–R15: hela sviten utom `__tests__/ediel-*` är grön (1614 filer, 21 319 test, 7 överhoppade). Båda typkontrollerna, ESLint på ändrade filer och de tre spärrarna är gröna. Kedjan med 97 migreringar går igenom på Postgres 16. Ediel-testerna är **inte** körda på det sammanslagna trädet.

---

## 3. Felen R1–R15 (rättade lokalt 2026-12-21, utom R14)

Rättade på `claude/qb24-sync-main` med tester som föll före rättningen. Inget är pushat eller kört i ops-dev. Två oberoende granskare gick igenom ändringarna i två omgångar, och deras fynd ingår nedan.

| Nr | Fel | Rättning |
|---|---|---|
| **R1** | Nytt pris efter bindningstiden kunde börja gälla utan besked i tid | Priset gäller bara om beskedet gått senast 60 dagar före med samma pris och månadsavgift. Annars hålls faktureringen med orsak (Ä3) |
| **R2** | Webbansökan skrev över en befintlig kund | Ansökan kopplas utan att skriva över. Personalen får en uppgift om vad som skiljer sig |
| **R3** | Ansökan med flera kundträffar gick inte att avgöra | Personalen väljer koppla, skapa ny eller avvisa |
| **R4** | Signerad fullmaktslänk startade inte jobbet när anläggningsuppgifter också saknades | Jobbet återupptas och begäran till nätägaren skickas |
| **R5** | Fullmakt utan koppling till avtalet nekades, liksom ny länk | Godtas för anläggningsuppgifter. För byte krävs fortfarande fullmakt för avtalet (Ä1) |
| **R6** | Avtalets id följde inte med till nätägaren | Id kontrolleras, skickas och sparas |
| **R7** | Uppföljningen mot nätägaren stängdes aldrig och syntes inte | Stängs när värdet är bekräftat och visas på kundkortet |
| **R8** | Uppladdad fullmakt med senare start eller ett enda syfte återupptog inget | Varje syfte prövas för sig, och senare start tas av timkörningen |
| **R9** | Mall i dagar stoppade avtal i månader | Mallen skriver avtalets egen enhet. Erbjudanden kan säljas med dagar internt, men inte på webb eller API |
| **R10** | Ändrad uppsägning i dagar sparades inte | Sparas eller nekas tydligt |
| **R11** | Redan fakturerat mätvärde stoppade hela körningen | Bara det berörda avtalet hålls |
| **R12** | Mallarna lovade rörligt pris efter bindningstiden | Texten följer ägarens beslut och vad systemet gör. Juridisk granskning återstår |
| **R13** | Avtal utan startdatum kunde inte skickas med mall | Text för okänt startdatum |
| **R14** | "Skapades och publicerades" visas fast inget sparades | **Kvar.** Rättas av #1537 (Ä9) |
| **R15** | Månad med bindningsslut mitt i hölls | Samma avgift tas en gång. Olika avgifter hålls (Ä12) |

Rättade fel som hittades under arbetet:

- **Kontokapning via portalen (finns på main enligt kodläsning).** En sökande med eget konto och någon annans personnummer fick åtkomst till den kundens portal. Nu krävs personalens godkännande på "Kontrollera kund", och en anläggning från en ansökan räknas inte som bevis. Personal kan inte längre skriva i portalens åtkomsttabeller direkt (`20261231833000`, `834000`). Ops-dev hade 0 kunder och 0 portalkonton vid kontrollen.
- **Nätägarsvar som krockar med våra uppgifter** gav databasfel i stället för ett ärende (`20261231841000`). Bekräftat i ops-dev.
- **Uppsägning i dagar lästes som 0 månader** vid slutdatum och nummerbyte, och som månader vid import.
- **Mixavtal med fast andel** hålls efter bindningstiden, som fastpris.
- **Sista bindningsdagen** skrevs en dag för sent i avtal och besked.

### 3.1 Vid driftsättning

- Migreringarna körs före koden. `20261231863000` måste ut samtidigt som koden, annars nekas alla fakturagodkännanden tills koden är ute.
- Sparade bolagsmallar för fastpris och mixpris, och mallar med fast text "kalenderdagar", måste uppdateras från startmallen.
- Nya nyckelvärden för audit19: `gridex_onboard_customer_graph_core` och `gridex_onboard_customer_graph_quote_commit_v2` (Codex).

### 3.2 Kända rester

- Prisversioner: större än vi trodde, se N6. Ett förlängt avtal med nytt pris kan aldrig faktureras.
- `FK-05` i en körning med flera underlag stoppar fortfarande hela körningen.
- En ansökan från det externa avtalsformuläret som kopplas till en befintlig kund får ingen portalbegäran att godkänna. Kunden kan koppla sig med e-post och personnummer.
- Avtalsnumret innehåller kundnumret. Det döljs för en obevisad sökande.
- Kvartspris, timpris och rörligt pris skriver "Tills vidare" även om avtalet har bindningstid (Ä14).
- `CustomerContractsCard.tsx` (rad 311 och 448) visar "— mån" för avtal i dagar. Ändras vid synken med main.
- `notice_days` saknas i portalens API och kräver en ny OpenAPI-version. Nordfins fil är oförändrad.
- Samma avvikande nätägarsvar skapar en ny öppen rad vid varje försök.

### 3.3 Nya fel från helgranskningen 2026-12-22 (resultat i 3.4)

S = samordnaren har läst kodvägen själv. G = granskarens fynd, ska bekräftas med ett rött test före rättning.

**Stoppar huvudflödet**

| Nr | Fel | Rättning | Bevis |
|---|---|---|---|
| **N1** | Ett vanligt leverantörsbyte startar aldrig automatiskt. Saknat inflyttningsdatum räknas som hinder. Fylls datumet i blir ärendet en inflyttning med fel meddelandeorsak. "Önskat startdatum" sparas som inflyttningsdatum. Finns även på main (AVT-096, P0) | Bara blockerande fel stoppar. Bytets typ sparas som ett eget val, skilt från startdatum. Samordnas med Ediel | S |
| **N2** | Fullmakt som laddas upp vid kundregistrering omfattar bara informationshämtning, inte byte | Samma omfattning som på kundkortet, eller uttryckligt val | S |
| **N3** | Saknat nätområde eller elområde stoppar bytet när anläggnings-ID finns | Slå upp via adress, annars fråga nätägaren (ägarbeslut §11) | S (test eller kodläst två gånger) |
| **N4** | Anläggnings-ID utan mätpunkts-ID vid registrering ger ingen mätpunkt | Skapa mätpunkten av anläggnings-ID (ägarbeslut) | S (test eller kodläst två gånger) |
| **N5** | Stoppat byte kan visas som att vi väntar på svar, fast inget är skickat | Visa hindren, även vid registreringen | S (test eller kodläst två gånger) |
| **N6** | Förlängt fastprisavtal med nytt pris kan aldrig faktureras. Varje månad hålls, även hela månader med bara det nya priset | Räkna bara prisversioner som gäller i perioden, i både kod och databas (ny migrering). Filen delas med #1607. Godkännande för delad månad | S (test) |
| **N7** | Nytt avtal kan inte kopplas till en pågående leverans | Kommando som byter avtal på leveransen från ett datum | S (test eller kodläst två gånger) |
| **N8** | Kreditnota på enskild faktura och rättelse efter faktura går inte att slutföra i gränssnittet | Knappar och flöde i fakturavyn, även för Capway | S (test eller kodläst två gånger) |
| **N9** | Ingen kan utses till ägare, även databasen nekar: valet "Ägare" sparas som bolagsadmin. Mallpublicering, förlängning och prisval kräver ägare | Plattformsadmin kan utse ägare | G, bolagen utan ägare S |

**Lag och kundinformation**

| Nr | Fel | Rättning | Bevis |
|---|---|---|---|
| **N10** | Ångerfunktion saknas där avtalet tecknas. Krav sedan 2026-06-19 (distansavtalslagen 2 kap. 10 a §). Den signerade sidan har bara text och länk till Mina sidor | Ångerfunktion på den signerade sidan och länk i bekräftelsen, samma ärende och kvitto | S |
| **N11** | Avtalssammanfattning saknas före signering, före förlängning och på Mina sidor. Gäller **även företag** (ellagen 9 kap. 18 §, EIFS 2024:2 3 kap. 8 §) | Gemensam sammanfattning, skild från villkoren | S |
| **N12** | Ångerinformationen är ofullständig i alla texter: den säger inte var ångerfunktionen finns. Då börjar fristen kanske aldrig löpa (2 kap. 2 § p. 10 och 12 §). Sen ånger nekas ändå alltid | Komplett text i mallar, villkorsmodul och mejl. Automatiskt nej bara när **fullständig** information kan visas, annars registreras ångern och prövas av personal | S |
| **N13** | Förlängningsbeskedet anger pris utan moms även till privatkunder. Avtalet visar med moms | Visa med moms för privat | S |
| **N14** | Prisbesked godtas 60 dagar före och saknar skäl. Fastpriset löper tills vidare, så 9 kap. 18 b § gäller | Senast den tidigaste av två kalendermånader och 60 dagar, tidigast 90 dagar. Skäl, villkor och uppsägningsrätt | S |
| **N15** | Portföljpris (båda) och förvaltat mixpris för företag lovar en övergång som systemet inte gör. Fastpris och mix som upphör säger inte vad som händer om leveransen fortsätter | Kräver beslut F2 | S (test) |
| **N16** | Mottagningsbeviset på ånger skickas inte utan verifierad domän och hålls inte för senare utskick. Kunden ser det på sidan och ärendet får en varning | Hållen utkorg och uppgift. Låst fil (Codex) | S (test) |
| **N17** | Byte av personnummer används även för ny avtalspart, utan identitetskontroll, prisvisning eller ångerrätt. Hela personnumret står i mejlets PDF | Flödet bara för rättelse. Ny person ger ny kund och nytt avtal. Maskera i PDF | S (test eller kodläst två gånger) |
| **N18** | Fakturan uppfyller ungefär 3 av 25 krav på information (förordning 2023:242 9–10 §§, EIFS 2024:2, från 2027 förordning 2026:1522). Lagbrott från första skickade faktura | FK-07: gemensam funktion, publik informationssida, energimix per bolag, alla kanaler, stopp när något saknas | S |
| **N19** | Förlängningsbesked och prisval saknar det skydd för kunder med skyddade personuppgifter som nu finns i ops-dev. Även nya sidor, mejl och PDF:er ska prövas | Samma spärr som på övriga kundtabeller | S (saknas i våra migreringar) |

**Pris**

| Nr | Fel | Bevis |
|---|---|---|
| **N20** | Baspris utan avgiftsrader ger ingen varning, så påslag och månadsavgift kan falla bort (AVT-009, P0). Inte visat att det kan uppstå i dag | S |
| **N21** | Mina sidor visar bara ett av två påslag (AVT-038) | S |
| **N22** | Borttagna tillval kommer tillbaka från katalogen (AVT-049) | S |
| **N23** | Pris med bara blanksteg blir 0 kr (AVT-048) | S |
| **N24** | Priskontrollen missar start-, administrations- och brytavgift samt tillval (AVT-012) | S |
| **N25** | Tidsbegränsad rabatt utan startdatum tar aldrig slut (AVT-056) | S |
| **N26** | Bundna dagar hålls när nytt pris saknas. Försenade mätvärden ger ingen uppgift till personalen. Uppskattad förbrukning stoppas, fast lagen tillåter den och kräver faktura minst kvartalsvis | Dela månaden, larma, preliminär faktura före kvartalsgränsen | S (test) |

**Mindre**

| Nr | Fel | Bevis |
|---|---|---|
| **N27** | "Elleveransen är aktiv" utgår från att bytet är klart, inte från faktiskt startdatum (H42 var felaktigt markerad som klar) | S |
| **N28** | Trasig länk på bolagskortet (H53), en rad. Filen låses av #1537 | S |
| **N29** | Uppgiften om overifierad domän syns i Driftuppgifter men inte i Arbetskön | Visa den i Arbetskön, länk i menyn | S |
| **N30** | Förlängningssidorna prövar behörigheten i fel bolag när `?company=` används | S (test eller kodläst två gånger) |
| **N31** | Betalningsreferensen är tom i Nordfinfilen. Måste lösas före första Nordfinfakturan | S |
| **N32** | *Tidigare fel i planen:* bevakning av slutfaktura finns (slutdag + 42 dagar). Kvar: förfallodagen syns inte, och bevakningen kan stängas utan utfärdad faktura | Visa, larma och kräv faktura | S (test) |
| **N33** | Telefon och webbplats är frivilliga i avtalet, och egna mallar kontrolleras inte för klagomål, tvist, ersättning och förlängning (ellagen 9 kap. 17 §) | Obligatoriskt i fält och mallkontroll | S |
| **N34** | Företagsmallar säger att prisändring framgår av nästa faktura. Lagen kräver särskilt meddelande minst två veckor före (9 kap. 18 b §) | Rätta mallarna | S |
| **N35** | Bolaget kan säga upp avtal medan ett klagomål om grunden är obesvarat (9 kap. 23 c §) | Spärr vid leverantörens uppsägning | G |
| **N36** | Avtal utan mall visar pris utan moms för privat, och saknar bolagsuppgifter, bindning och uppsägning före knappen | Rätta signeringssidan | S |
| **N37** | Telefon- och fältförsäljning: anbudet ska bekräftas skriftligt respektive lämnas på papper (2 kap. 3 a och 5 §§). Säljkanal registreras inte | Beror på om bolagen säljer så, F9 | G |
| **N38** | "Avtalet är mottaget" visas för en ansökan på `/teckna-avtal` | Rätta texten | G |
| **N39** | Förbrukningshistorik: 12 månader hämtas, lagen kräver tre år (förordning 14 §) | Portalen | G |

### 3.4 Resultat: rättat lokalt på `claude/lag-samla`

**N1–N39 är byggda med tester, utom N28.** N28 är en rad i `app/admin/companies/[id]/page.tsx`, som #1537 låser. Inget är pushat eller kört i ops-dev. Tabellen i 3.3 är kvar som beskrivning av felen.

| Område | Vad som gäller nu |
|---|---|
| Byte (N1–N5, §11) | Anläggnings-ID, nätområde och elområde är aldrig obligatoriska. Signerat avtal utan mätpunkt får den en gång när nätägaren svarar (`995600`). Bytet går sedan vidare |
| Ny kund på tidigare kunds adress | Övertagande efter bekräftat slut, även anmält i förväg (`990100`–`990400`). Mätvärden, uppskattning och slutfaktura hålls isär per kund (`998400`) |
| Avtalsbyte på pågående leverans (N7) | `980000`–`995500`. Kredit följer kunden eller betalas tillbaka |
| Förlängning (N6, N11, N13, N14, N15, N19, N30, F2) | Avtalet säger vad som händer efter bindningstiden. Besked med nytt pris, skäl och sammanfattning i rätt tid, annars fortsätter gamla priset |
| Ånger (N10, N12, N16, F1) | Ångerfunktion på signerade sidan, i mejl och på Mina sidor. Personalen registrerar och beslutar om ersättning. Nej ges bara när fullständig information kan visas |
| Säljkanal (N37, F9) | Telefon- och hemförsäljning kräver kanal, uppladdat avtal och fullmakt när anläggnings-ID saknas |
| Faktura (N8, N18, N26, N31, N32, F10) | Lagstadgad information, kreditnota, preliminär faktura med avstämning, månadsdelning, betalsätt per bolag och kund |
| Pris (N20–N25) | Offert, avtal och faktura räknar lika öre för öre (`quote-equals-invoice.test.ts`) |
| Övrigt (N9, N17, N27, N29, N33–N36, N38, N39) | Ägare kan utses, personnummerflödet bara för rättelse, mallkontroll, klagomålsspärr, tre års förbrukning |

**Struket:** "Spärr före byte utan styrkt nätavtal" (AVT-091). Nätägarens svar på Z03 är kontrollen.

**Öppet hinder i Ediel-zonen (ägaren 2026-12-22: vänta med överlämningen)**

`lib/ediel/prodat/compatAdapter.ts:645-673` kräver tre signerade underlag per avtal (mätmetod, balansansvarig, kundens uppgifter) innan Z03 byggs. Ingen kod, migrering eller skärm skriver nyckel- och registertabellerna bakom dem (`gridex_brp_changes.registry_grounds`, `issuer_keys` och representationerna i `gridex_brp_declaration_intake`, `gridex_contract_source_intake`, `gridex_network_registry_sources`). Det gäller även grenen i #1607. **Inget skarpt byte kan skickas förrän detta är löst.** Förslag: ta uppgifterna ur det signerade avtalet och bolagets sparade balansansvariga, om Ediels regler tillåter det. Vidare: från 2027-04-01 kräver koden regelpaketet E2SE7A, som saknas i ops-dev.

**PAUSAT 2026-12-23 av ägaren: "avvakta med ditt byggande till att ediel är klar".** Inget byggs, slås in eller pushas, och DEL B startas inte, förrän ägaren säger att Ediel är klart.

- **Gällande plan, till Codex 2026-12-27: [codex-20261227/PLAN.md](codex-20261227/PLAN.md).**
- **Ny granskning 2026-12-25 mot dagens main: [granskning-20261225/README.md](granskning-20261225/README.md).** Den ersätter ordningen nedan.
- Slutversion: `e6577b4934` på `claude/lag-synk`, ovanpå main `8f26edb089`. Våra 208 migreringar heter `20261231*`. Inget är kört i ops-dev.
- När arbetet återupptas: slå in main, kör `numrera.py --torr` och välj ett `--dag` efter main:s högsta nummer, spela om hela kedjan, kör hela testsviten och låt två oberoende granskare gå igenom slutversionen.
- Omgranskning av faktureringen på `e6577b4934`: inga P0 eller P1. Kvar att rätta när arbetet återupptas:
  - **P2-A:** samlingsfaktura med flera anläggningar krediteras och avgörs som "krediterad" för en av dem. De andra anläggningarna kan då aldrig faktureras, utan varning (`20261231999100` och `20261231999998`). Rättning: beslutet svarar `credited_rebill` för samlingsfakturor, eller omfaktureringen hoppar över anläggningar som redan har ett nytt underlag.
  - **P2-B:** `__tests__/ediel-r443-protected-read-guard.test.ts` rad 76 söker `/^2026122\d/` och ser inte våra migreringar `20261231*`. Med `/^202612[23]\d/` är den grön. Lägg till det i `ediel-testfixturer.patch`.
- Hela testsviten på `e6577b4934`: 54 055 gröna, 74 röda. 73 ligger i sju Ediel-testfiler (62 i `ediel-db01-native-source-basis`). Ett är vårt:
  - **P2-C:** `platform-admin-assigns-company-owner-sql.test.ts` rad 175. Main:s `20261222060000` ger med avsikt inte ägaren rättigheter i OPS egen användarhantering (`p_allow_platform`). En ägare som utser en annan ägare nekas fortfarande, men med `staff_permission_denied` i stället för `staff_role_not_assignable`. Uppdatera provet. Fråga ägaren om bolagets ägare ska kunna hantera användare i OPS; kontrollera först vad ägaren kan göra där i dag.
- Uppgifter från Ediel-sessionen 2026-12-24 (information, inget ägargodkännande):
  - Spärren för nya affärer (del 1.1) ligger i main (`803b1e27ce`) och uppges vara i produktion, avstängd.
  - Migreringsnummer under `20261231800000` uppges vara upptagna. Våra `20261231*` måste därför få nya nummer när vi återupptar arbetet (`numrera.py --dag`, och höj `TAK`).
  - NY.12: startdatum i Z03L är uppgivet till sista ångerdagen + 4 och i Z03LK till + 1. Pröva mot vår kod och gällande regelutgåva.
  - Avtal från kundkortet uppges sakna fakturaadress (`lib/customer-contracts/db.ts` runt rad 948). Stäm av med Ediel-samordnaren före ändring.
- Väntar på Ediel: förslag 1 och 2, steget för provkörning, `ediel-testfixturer.patch`, godkännande av `@pdf-lib/fontkit`, ny schemafil och nya typer.

**Läget 2026-12-22 kväll:** underlagen, Z03-vägen, sändlåset, kvarblivna testutskick och kontrollen av automationskontot är lösta utanför Ediel-koden. Kvar i Ediel-koden är förslag 1 och 2 i [ediel-hinder-forslag.md](ediel-hinder-forslag.md) och steget för provkörning. **Ägaren: vänta med Ediel.** Förslagen är inte införda, och steget byggs inte förrän ägaren säger till. Skarpa byten kan inte skickas förrän dess.

Fler punkter i Ediel-zonen, funna av kundresetestet (oförändrade av oss):

1. `lib/ediel/routeProfileProductionReadiness.ts:287-292, 348-364`: en ny väg kan aldrig godkännas, eftersom "inte godkänd" i sig är ett hinder. Åtgärderna i `app/admin/ediel/route-readiness/actions.ts` används inte av någon sida.
2. Samma fil, `228-229, 301`: låsstatus läses ur en kopia som inte uppdateras efter godkänd första sändning.
3. `lib/ediel/routeMaterializer.ts:130`, `route-readiness/actions.ts:22`, vyn `gridex_company_route_readiness_v` och `gridex_materialize_company_operational_routes`: PRODAT utan kod blir Z01, och indexet `ediel_route_profiles_platform_actor_route_uidx` tillåter bara en kod per väg. Inget skriver Z03.
4. `lib/ediel/flows/prodatSwitch.ts:142, 188` och `compatAdapter.ts` ca 639: det tysta standardvärdet "test" bör bli ett fel. Vår kod skickar nu alltid miljön.
5. `lib/ediel/flows/shared.ts:138`: en kvarbliven testbegäran utan meddelande stoppar samma byte i produktion.
6. `lib/ediel/production/contractInvoicee.ts`: postnummer och land normaliseras inte.
7. `app/admin/platform/go-live/[companyId]/route-wizard/actions.ts` skapar vägen med "PRODAT", men `routeDecisionEngine` väntar "23-DDQ-PRODAT".
8. `__tests__/ediel-z03-dispatch-window.test.ts` (låst för oss) behöver tre mockar för de nya kontrollerna, annars är tre fall röda: `resolveSwitchEnvironment` → `{ ok: true, environment: input.requested ?? 'production' }`, `ensureSwitchSendBasis` → `{ ok: true, written: false }`, `missingSwitchSignedSources` → `[]`. Med dem är filen grön, 33 av 33.

**Från Ediel-sessionen 2026-12-22 (uppgifter, #1607 kontrollerad mot GitHub):**

- #1607 är i main (`e43bc03e30`, 2026-12-22 19:59 UTC). Högsta migrering där är `20261223920100`. Ediel-sessionen har reserverat `20261226200000`, `300000`, `400000` och `410000`.
- Synken med main görs lokalt på `claude/lag-synk`. Migreringarna får nya nummer med ett skript som kan köras om.
- Ediel-sessionen uppger att ägaren har lämnat dessa regler till vår DEL B: NY.07–NY.11, NY.36–NY.40, NY.57, PB.05, PB.07, PB.11, PB.13, PF.15 och PF.16. Bekräftas av ägaren innan de byggs. Regeltexten är privat och får inte läggas i Git.
- Den gemensamma spärren för bolag under aktörstest byggs där. Vi bygger ingen egen.

**Vid sammanslagning med #1607** (uppgifter från Ediel-sessionen 2026-12-22, prövas vid sammanslagningen)

- `20261223820000` ersätter `gridex_store_billing_underlay`. Vår `20261231341000` kräver den gamla kroppens hash och behöver en ny migrering som behåller båda ändringarna.
- Interna larmmejl köas utan `email_audience`. De får inte räknas som kundmejl och hållas av `verifiedSenderRule`.
- Kontrollen för skyddade kunder (`protectedCustomerAccess`) i `app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts` och `app/api/admin/customer-documents/[documentId]/route.ts` ska finnas kvar.

**Ägarbeslut 2026-12-22, roller:** kundtjänst, sälj, ägare och bolagsadmin får göra leverantörsbyten och registrera signerade avtal. Säljare och kundtjänst får skicka signeringslänkar. Certifikat, Ediel-hantering, priser, mallar och krediter ingår inte.
Ägare och bolagsadmin får dessutom kreditera, fakturera om, registrera betalningar och återbetalningar samt lägga till och godkänna manuella fakturarader. Inga andra roller; en ekonomiperson kan få rätten personligt.

**Vid driftsättning, utöver 3.1**

- Migreringar och kod läggs ut tillsammans. `875000` går efter koden.
- `postgres` är inte superanvändare i ops-dev. Migreringskedjan prövas därför med samma rättigheter i ett bestående test.
- Alla `20261222…` numreras om efter Ediel-sessionens högsta nummer vid sammanslagning med #1607.
- Bolagen publicerar om egna mallar och alla erbjudanden till privatkunder, fyller i telefon, webbplats, fakturainformation och minst två betalsätt. Partner skickar `sales_channel`. Bolagens egna webbplatser behöver en ångerlänk.

---

## 4. Återstår per område

Tabellen är en översikt. **Den tidigare meningen "allt som inte nämns här är klart" var fel:** 115 rader var kvar utan att stå i planen. `sparbarhet-20261222.md` har den fullständiga listan. "Klar" där är inte alltid omprövat mot koden; kolumnen Kontroll visar det.

Saknades helt i planen och tas nu upp:

- **Avtal och pris:** AVT-009, 010 (prisfälten säger inte om moms ingår), 012, 013, 019, 038, 048, 049, 056, 058, 096. "Lägg till avgift" i prismotorn, frysta prisrader på kundkortet, och att offerten räknar anläggningar medan fakturan alltid räknar en.
- **Fullmakt och identitet:** dokumentläsning till granskning (L6), gemensam kontroll av personnummer och mätpunkts-ID (L7, 4.4), mejltolkning (5.1–5.5, Codex), dödsbo och socialnämnd registreras aldrig (J6), arkivknapp.
- **Gränssnitt:** H07, H08, H22, H27, H34 och större delen av H80–H189, som bara står i huvudplanen.
- **Efterhantering:** ny kontroll av att de fem bolagen är redo för drift.

| Område | Klart | Återstår |
|---|---|---|
| **Ånger** | AVT-031, 035, 045–047, 051, L8 | Köade marknadsmeddelanden stoppas vid ånger (Codex). Ersättning vid tidig start når ingen faktura. Ånger återkallar inte fullmakten. Webben: ruta för tidig start |
| **Fullmakt** | F1, L1, L2, AVT-024, 026, 043, 061–070, 074–084, 093, 097, 098 | Giltighetsval i automatisk signeringslänk och i kundregistreringen. Gemensam spärr före varje användning (Codex). `scope` sparas alltid som leverantörsbyte |
| **Signering och avtalsdokument** | AVT-021, 022, 032–034, 039, 094, 095, 6B kort sikt | Eget besked när valt slutdatum har passerat. Internt id skrivs ut när avtalsnummer saknas. ~~Spärr före byte utan styrkt nätavtal (AVT-091)~~ (struket, se 3.4). BankID är uppskjutet |
| **Avtalsmallar** | Steg A, B, D, E, §7–§10 (texterna rättas enligt N11, N13, N15) | §11.2 punkt 3, byte startar när allt finns (N1–N5). Webbansökan och partner-API använder inte mallen. Tredelad mix saknar mall |
| **Villkor och bolag** | AVT-039, 041, 057 | AVT-001–008, 036, 040, 042, 050, 052. Inget är gjort. Tas efter beslut om #1537 |
| **Pris och faktura** | FK-02–05, 09, 11, 12, 14, AVT-059, 060, F-skatt, kreditkedjan | FK-01 (kanalkoder, avvaktar), FK-06 (sparad kopia och kreditnota), **FK-07** (lagstadgad fakturainformation, ej gjord), **FK-08** (fakturor på kundkortet, ej gjord), FK-10 (rader i blandad fil, OCR), FK-13 U3 (Codex). Manuella fakturarader, enhetsspärr, brytavgift som aldrig faktureras, AVT-017, 018, 020, brutto och netto på samma mätare, portföljavgift per anläggning |
| **Förlängningar** | Besked, sida och prisval finns, men leder inte till faktura (N6) och beskedet ska rättas (N13, N14) | Prisval för mixavtal (Ä11). Tidsbestämda avtal får ingen fortsättning efter slutdatum, så leverans därefter hålls ofakturerad |
| **Granskningsärenden** | L3, 4.2, 4.5, R2, R3 | – |
| **Utskick, kundkort, Mina sidor** | AVT-085–090, 099, 100 (Ops), UI-patcharna för kundkort och portal | AVT-053–055 (Codex), webbens del |
| **Gränssnitt, roller, API** | H20, H25, H29, H36 och det som låg på main | H42 (N27), H53 (N28), H41, H40, H43–H50, H52, H54–H76, H23, H28, H200-serien. #1468–#1471 |
| **Ediel (Codex eller Ediel-sessionen)** | – | TRANSPORT-5, TRANSPORT-1 och INBOUND-1 finns kvar på main. TRANSPORT-2 och UTILTS-1 är inte avgjorda. Z01 skickar inte avtalet |

---

## 5. Krockar att hålla reda på

- **Synk med main:** konflikter i `components/admin/customers/contracts/actions.ts`, `lib/customer-contracts/db.ts` och manifestet.
- **#1607** är aktiv. Dess filer ändras inte av oss. Efter dess merge provas dess spärr mot överlappande underlag mot delade månader.
- **Migreringsnummer:** se 2. Krocken gör att en körning per nummer kan hoppa över våra filer.
- **`lib/customer-contracts/agreementPdf.ts`** är ändrad i vår gren och hänvisas av ett Ediel-arbetsflöde. Kontrollsummor gås igenom med Ediel-sessionen före main.
- **`lib/customer-legal/portalWithdrawal.ts`** ägs av Codex. N12 och N16 kräver överlämning av filen.
- **N1** påverkar marknadsmeddelanden. Ändringen stäms av med Ediel-sessionen före skrivning.
- **Fastlåsta funktioner i audit19**, `scripts/ediel-rule-traced-routes.json`, `supabase/schema.sql` och typer uppdateras av respektive producent.

---

## 6. Ordning framåt

1. **Ediel-sessionen pushar de 35 körda migreringsfilerna.** Tills dess kan vår kedja inte provas mot ops-dev:s verkliga schema.
2. **Synka vår gren** med main, numrera om de 97 migreringarna, lös konflikterna och kör hela verifieringen, även Ediel-testerna.
3. **N1–N5, bytet.** N1 kan gå som egen liten rättning mot main.
4. **N6–N8, faktura efter förlängning och rättelse.** N9, ägarrollen, samtidigt.
5. **N10–N19, lag och kundinformation**, samt R14/#1537 och FK-07.
6. **N20–N26, pris.** N27–N32 tas när respektive fil ändå är öppen, men N31 före första Nordfinfakturan.
7. **#1468 och #1525** kan gå parallellt med 2–6 och ska vara inne före första kunden.
8. **Vår gren till main i delar:** (a) migreringar med serverkod, (b) signering och mallar, (c) fakturakedjan, (d) gränssnitt. Två oberoende granskare per del. PR skapas bara när ägaren säger till.
9. **Migreringar i ops-dev** efter ägarens godkännande. Dubblettrapporten för kundnummer körs först.
10. **Före driftsättning:** `SIGNATURE_EVIDENCE_SECRET` (minst 32 tecken), verifierade domäner, ägare och telefonnummer i alla bolag, grenskydd, juridisk granskning av mallarna.
11. **Efter första driftsättningen:** FK-08, resten av villkorspaketet, gränssnittsplanen, Capway och Nordfin när svaren finns.

Före första riktiga kund ska N1–N25 och FK-07 vara klara, och varje ingång provas i ett helt flöde **utan** simulerad beredskapskontroll: ansökan → signering → byte → faktura → förlängning → faktura. Det saknades, och därför syntes inte N1 och N6.

---

## 7. Verifiering

Arbetet sker lokalt på en gren utan PR, så det startar ingen CI. Före varje PR körs båda typkontrollerna, hela vitest-sviten, ESLint på ändrade filer, `check-migration-versions`, serviceroll-spärren (2327 mot 2336), `ediel-normative-authority-guard`, `ediel:masterplan-v2:test-coverage -- --check` och en körning av hela migreringskedjan. Loggen läses före varje omkörning.

På main är två arbetsflöden röda för att hemligheter saknas, inte för fel i koden: "Tenant isolation invariants" (databas) och "Vercel production deploy" (manuell).

### 7.1 Relaterade fel och det som påverkas

Ägarens krav 2026-12-19: planen ska också klara fel som dyker upp under arbetet. Ett fel som hänger ihop med det vi ändrar, eller med det som ändringen påverkar, rättas i samma arbete.

1. **Påverkansanalys före och efter varje ändring.** För varje funktion, tabell, databasfunktion, status eller text som ändras listas alla anropare och mottagare (`app/`, `lib/`, `supabase/migrations/`, `__tests__/`). Deras befintliga tester körs och ingår i verifieringen.
2. **Relaterat fel i egna filer.** Samma grundorsak, samma flöde, eller ett fel som ändringen avslöjar eller orsakar: rättas med ett eget test som faller före och går igenom efter, i en egen commit. Det redovisas som "relaterad rättning".
3. **Relaterat fel i andras filer eller röd zon.** Ändras inte. Det rapporteras till samordnaren med fil och rad, bevis (fallerande test eller återskapande), följd och föreslagen ändring. Samordnaren lägger det i rätt delspår, i ett nytt delspår, eller begär det av Codex i #840.
4. **Följdfel efter sammanslagning.** När delspåren slås ihop kör samordnaren hela vitest-sviten, typkontrollerna och SQL-proven. Ett nytt fel som beror på våra ändringar rättas innan något levereras. Fel som redan finns på main redovisas separat och blandas inte in.
5. **Ingen glidning.** Fel utan samband med ändringen eller dess påverkan blir egna punkter i avsnitt 4, inte en del av pågående delspår.
6. **Redovisning.** Varje delspår avslutas med avsnittet "Relaterade fel och påverkan": vilka anropare som kontrollerades, vilka tester som kördes, vilka relaterade rättningar som gjordes och vilka fel som rapporterades vidare. Samordnaren för in dem i avsnitt 13.

---

## 8. Beslut som väntar på ägaren

**Ägarens besked 2026-12-22: det som krockar med lagen ändras till lagen.** Det gäller före alla äldre svar i 8.1.

| Nr | Gäller nu | Grund |
|---|---|---|
| **F1a** | Ånger 14 dagar som regel. Saknas bevis för att kunden fått ångerinformationen nekas inte ånger automatiskt, utan prövas av personal | Distansavtalslagen 2 kap. 12 § |
| **F1b** | Avtalssammanfattningen visas före signering och följer även med efteråt | Ellagen 9 kap. 18 § |
| **F1c** | Knappen heter "Teckna elavtal med betalningsskyldighet" | Distansavtalslagen, beställning med betalningsskyldighet |

**Övriga frågor:**

| Nr | Fråga | Förslag |
|---|---|---|
| **F2** (Ä3, Ä5, Ä11) | **Besvarad 2026-12-22.** Fastprisavtal förlängs automatiskt. Varje bolag väljer: nytt fast pris (bolagets pris för den perioden) eller rörligt månadspris | Lagens villkor går först, se nedan |
| **F3** (Ä4, Ä12) | Månadsavgift vid förlängning och ändring mitt i en månad | Produktens avgift, annars avtalets. Avgiften den första i månaden gäller hela månaden |
| **F4** (Ä14) | Får kvartspris, timpris och rörligt pris ha bindningstid? | Nej |
| **F5** (Ä15) | Gäller priset kunden ansökte på även om erbjudandet avpubliceras? | Ja, under en angiven svarstid |
| **F6** | Efter hur många dagar utan mätvärden skickas en preliminär faktura? Lagen kräver faktura minst kvartalsvis | 45 dagar |
| **F7** | Vem är ägare i de två bolag som saknar en? | Ägaren väljer |
| **F9** | **Besvarad 2026-12-22.** Bolagen kan sälja via telefon och hemma hos kunden. Avtalet laddas upp på kundkortet, och fullmakt om anläggnings-ID saknas | Lagens villkor går först, se nedan |
| **F10** | **Besvarad 2026-12-22.** Varje bolag väljer själv ursprungsgarantier eller residualmix och vilka betalsätt kunden erbjuds. Byter kunden betalsätt ska det synas hos fakturaleverantören, på kundkortet och via API för supporten | Minst två betalsätt, ingen kund missgynnas och högst faktisk kostnad som avgift (ellagen 9 kap. 29 §). Vilket fält Capway och Nordfin använder för betalsätt är inte bekräftat |
| **F8** | Ska även företag få besked två månader före prisändring? | Ja, samma regel för alla |

**F2, så gäller lagen:**

- Förlängningen och valet ska stå i avtalet när kunden tecknar (ellagen 9 kap. 17 § p. 7).
- Besked med nytt pris, skäl och uppsägningsrätt senast den tidigaste av två månader och 60 dagar före (15 och 18 b §§), med sammanfattning (18 §).
- Går beskedet inte i tid gäller inte det nya priset. Gamla priset fortsätter tills ett nytt besked har löpt ut.
- Ingen **ny bindningstid** eller brytavgift enbart för att kunden varit tyst. Lagtexten som lästs förbjuder det inte uttryckligen, men det är en osäker och möjligen oskälig klausul. Ny bindningstid kräver att kunden godkänner den. Bör bekräftas av jurist.
- Rörligt månadspris är inte dynamiskt pris, så särskilt samtycke krävs inte. Tim- och kvartspris får inte väljas som automatisk fortsättning.

**F9, så gäller lagen** (distansavtalslagen 2 kap.):

- Telefon på bolagets initiativ: anbudet bekräftas skriftligt efter samtalet, och kunden accepterar skriftligt därefter. Annars är avtalet ogiltigt och kunden inte betalningsskyldig (3 a §). Kunden ska upplysas om det.
- Hemma hos kunden: information och kopia på papper, eller digitalt om kunden samtycker (5 §).
- Ångerrätt 14 dagar i båda fallen. Säljkanal och dessa uppgifter registreras när avtalet laddas upp eller skickas.

**Avgjorda utan ny fråga:**

| Fråga | Svar | Grund |
|---|---|---|
| Ä1 | Ja, alla kundens anläggningar, när den signerade texten omfattar dem | Beslut i 8.1 |
| Ä2 | Uppgift och internt mejl | Beslut "bolaget notifieras" |
| Ä6 | Ja | "Rätta 1468 på grenen" |
| Ä7 | Ja, telefon och webbplats är obligatoriska redan nu | Ellagen 9 kap. 17 § |
| Ä8 | Ja, kunden informeras | Fullmakt med bevis går till nätägaren |
| Ä9 | Tas in via vår gren | R14 kvarstår annars |
| Ä10 | 28 februari | Samma princip som fullmaktens slutdag |
| Ä13 | Inte nu | Webb och API kan bara visa månader |
| Ä15, fristen | Från dagen avtalet ingås, alltså bolagets godkännande när det krävs | Distansavtalslagen 2 kap. 12 § |
| Ä16 | Ja | Ägarens svar om fullmaktens omfattning |

Senare: svar från Capway och Nordfin, BankID, och om portföljpriset ska publiceras varje period.

### 8.1 Ägarens svar 2026-12-19

| Fråga | Svar |
|---|---|
| D1, D2, D9, D14 | Klara (lås släppta, #1546 mergad, kvitto i #840, läsfrågor gjorda) |
| D6 / D16 typsnitt | Ja, `@pdf-lib/fontkit` och Noto Sans om det behövs |
| D4 fullmakt efter signerat avtal | Separat signeringslänk till kunden |
| D5 fullmakt utan slutdatum | Gäller 12 månader från godkännandet |
| D7 företagskund | Fullmakten skickas direkt till behörig företrädare |
| D8 köpknapp | Ägaren vill ha "Teckna elavtal"/"Teckna avtal". Samordnaren har föreslagit "Teckna elavtal med betalningsskyldighet" på grund av 2 kap. 9 § distansavtalslagen. **Avgjort, se F1c** |
| D15 utlämnad kopia | Syften och kanaler godkända. Utlämning till tredje part stoppas när fullmakten är ogiltig |
| D16 omkoppling | Ja, personal får koppla om arkivet uttryckligen, med skäl och logg |
| Behörighet "Kontrollera kund" | Godkänd |
| Ånger | Alltid 14 dagar från tecknandet, för konsumenter och enskild firma. Ingen förlängning till ett år (**ersatt av F1a**) |
| Tidig start | Ja, uttrycklig begäran vid signering |
| D3 #1544 | Skickas när Codex är klar |
| Fullmakt för flera anläggningar | En fullmakt inom samma bolag och kund gäller alla kundens anläggningar; varje utskick binds till sin anläggning och mätpunkt. Ingen granskning bara för flera anläggningar |
| Testdata i ops-dev | Radera allt. Raderat: 228 prisförfrågningar med 429 tillhörande energiflödeshändelser, 6 manuella utgående mejl, 3 manuellt inkomna mejl (med 3 händelser). Kvar: 2 supportbilagor i lagringen (kräver lagrings-API eller panelen) och 43 inkommande Ediel-mejl (rörs inte utan nytt besked, påverkar Codex Ediel-data) |
| Gammal textkolumn för ändamål | Godtas (redan så: ett uttryckligt ändamål när signerad lista saknas; aldrig `all` eller standardvärdet) |
| Fullmaktens 12 månader (öppna detaljer) | Sista dag = samma datum 12 månader senare (inklusive); räknas från godkännandet även om giltig-från är senare; dokument utan kopplad fullmakt nekas också utlämning till myndighet/tvist. Väntar på bekräftelse |
| Svar 2v | Aktiebolag (och företag utan personnummer som organisationsnummer) har ingen ångerrätt. Sen ånger (efter 14 dagar) nekas, och kunden får ett mejl om att kontakta bolagets kundtjänst; mejlet är en mall per bolag med bolagets kundtjänstuppgifter. Företrädarfullmakt via e-postlänk gäller direkt. Nyaste fullmakten vinner över en platsbunden |
| Svar 2v (forts.) | Fullmaktslänken gäller 7 dagar. Fullmaktens giltighet räknas från signeringsdatum, eller från den tidpunkt dokumentet anger. Nytt krav: när personal skickar avtal och/eller fullmakt väljer de att fullmakten gäller från i dag eller ett visst datum, och hur länge; valet speglas i fullmaktstexten och PDF:en som skickas ut |
| B1 Capway (2026-12-19) | a) Samordnaren väljer det bästa: `itemCount` = kWh och `itemNetAmount` = pris per kWh; en testfaktura får visa resultatet. b) Capway skriver ut säljarens juridiska namn, org.nr, momsnummer och F-skatt, och uppgifterna skickas från oss. c) Capways befintliga kanalkoder. d) En kreditnota syns som avdrag på nästa faktura. e) Faktura-PDF går att hämta via API |
| B2 | Valet "månadsavgift för aktiva dagar" tas bort ur formuläret |
| B4 | Tidsviktat aritmetiskt månadsmedel stämmer med villkorstexten |
| B5 | Bygg fullständiga rader för blandad månadsfil, redan nu om det går |
| B6 | Capway och Nordfin används skarpt. Fakturafilen under kundkortet behöver ingen nummerserie i dag |
| B7 | Ja. Utfört 2026-12-19 i ops-dev (bara antal): produktion har 0 fakturor och 0 avtal, så D1–D5 är alla 0 |
| B8 | Tills vidare skapar Gridex en egen PDF-kopia, tills kopian hämtas från Capway |
| D10 körbok partnernycklar | Ägaren bekräftar. Körd i staging 2026-12-19: ops-staging fick partnerscope på 4 testnycklar (bara tillägg), 1 testnyckel för manuell kontroll; web-pilot och commerce-pilot saknar API-tabellerna. Torrkörning i ops-dev: 0 nycklar får scope automatiskt; 1 nyckel ("Gridex hemsida · Mina sidor") har läst fullmakt via partnervägen 2 gånger 2026-10-20 och förlorar den läsningen vid driftsättning av #1468 (manuellt beslut). Steg 2 körs i ops-dev precis före och efter driftsättningen |
| Fakturaavgift (2026-12-19) | Ägaren: fakturaavgiften sätts per avtal och är skild från fast månadsavgift. Samordnaren har kontrollerat lagtexten: 9 kap. 27 § ellagen (1997:857) förbjuder elleverantören att ta ut avgift för att tillhandahålla fakturor; 9 kap. 29 § begränsar avgift för betalningssätt till kostnaden. Spärren behålls tills ägaren tagit ställning; fältet hålls separat |
| Rabatt (2026-12-19) | Fält för hur många månader rabatten gäller. Ett avtalserbjudande kan ha en rabatt som alla som tecknar det får. Kampanjfälten kopplas till erbjudandets rabatt |
| Fullmaktens 12 månader (2026-12-19) | En standard: från startdagen till och med dagen före samma datum 12 månader senare (2027-01-15 → 2028-01-14), både som standard och vid uttryckligt val. Signering efter vald startdag: gäller från signeringsdagen med samma slutdag. Platsbunden fullmakt behåller sin nuvarande regel |
| Svar 3v (2026-12-19) | 1) Fakturaavgiften tas bort helt (fast månadsavgift kvar). 2) Kanalkoder för papper och e-faktura: avvakta. 3) F-skatt som bolagsuppgift: ja. 4) Kreditavdrag syns i portal och betalningsmatchning: ja. 5) Faktura som blir 0 kr skickas, överskott flyttas till nästa: ja. 6) Makulerad faktura släpper kreditnotor: ja. 7) Kontaktens e-post aldrig reserv för faktura: ja. 8) Avstämning krediterar sparade rader exakt, rabatttak räknas om: ja. 9) Produktion ska synas på fakturan (hur mycket kunden producerat). 10) Fakturera till marknadens slutdag, men inte efter kundens utflytt. 11) Körboken i ops-dev före och efter driftsättning av #1468: ja; nyckeln "Gridex hemsida · Mina sidor" får tappa partnerläsningen. 12) Prisböcker: förklarade (15 prislistor från juli–augusti 2026, 10 publicerade och kopplade till var sitt avtalserbjudande, 5 utkast utan koppling); beslut väntar. 13) Be Codex om typer för #1505: ja (#840). 14) Egen avsändare per bolag: ja. 15) De 43 Ediel-mejlen raderas inte |
| Codex | Frågor om kundövergripande fullmakt i Z03, Ediel-testkrocken (AVT-102) och testkund-seeden ställda i #840: https://github.com/heke99/gridex-ops-platform/issues/840#issuecomment-7869183538 |
| Köpknappens text | **Ersatt av F1c.** Tidigare beslut: "Teckna elavtal" med liten text direkt under om betalningsskyldigheten. Samordnaren har påpekat att EU-praxis (art. 8.2, C-249/21) ser till knappens egna ord; ägaren valde ändå liten text under. Läggs in av spåret för ånger och tidig start |

---

## 9. Efterhantering av data

Ingen punkt är körd. Först torrkörning med rapport, sedan staging, sist produktion, och bara med ägarens godkännande.

| Efter | Åtgärd |
|---|---|
| Delspår 1 | Ompröva ånger som markerats sen trots att den var i tid. Lista ärenden där tidig start bara styrks av leveransdatum |
| Delspår 3 | Produktion (ops-dev) har inga fullmakter kvar, så inget att återställa där. Staging kan rensas fritt |
| Steg 3, 5, 6 | Lista Z01 och Z03 som skickats utan giltig fullmakt eller efter ånger |
| Delspår 4 | Ta upp intag som fastnat i `needs_review` |
| #1546 steg 9 och J1 | Kör om bekräftelser och slutbesked som fastnat |

---

## 10. Regler för alla agenter

1. Läs färsk main, #840, #766 och öppna PR:er före varje steg.
2. Säg till samordnaren vilken punkt och vilka filer du tar. Du börjar när det är bekräftat.
3. En skrivare per fil. Rör inte filer i någon annans öppna PR eller i röd zon (Codex): `lib/ediel/**`, `lib/time/**`, `lib/inbound-mail/**`, `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`, `lib/customer-legal/obligations.ts`, `preliminaryBilling.ts`, `.github/**`, typer och manifest.
4. Test först. Varje effekt har ett beteendetest som anropar koden och faller utan rättningen.
5. Bolagsgränsen är viktigast. Varje paket har ett test där ett annat bolag nekas.
6. Bara framåtriktade migreringar. Gamla original och kontrollsummor skrivs aldrig om.
7. Två oberoende slutgranskare per PR. Den som skrev ändringen granskar inte sin egen version. Merge görs av den seriella leveransägaren.
8. Efter merge: kvitto i #840, en rad i `.agent-memory/handover.md`, släppta reservationer.
9. Inga hemligheter och inga riktiga kunddata i kod, tester eller minne.

---

## 11. Länkar för andra agenter

- Den här planen: https://github.com/heke99/gridex-ops-platform/blob/claude/quirky-bell-lr6qc0/quality/audits/samlad-atgardsplan-20261219/README.md
- Fullmaktsplanen: `quality/audits/fullmakt-ediel-signering-2026-12/01-samlad-atgardsplan.md` (på samma gren)
- Kundsynken: https://github.com/heke99/gridex-ops-platform/tree/claude/dazzling-bell-18nh4w/quality/audits/poa-terminal-tenant-sync-20261219
- Avtalsplanen: https://github.com/heke99/gridex-ops-platform/blob/claude/contract-plan-20261219/.agent-memory/contract-plan-20261219.md
- Gränssnittsplanen: https://github.com/heke99/gridex-ops-platform/blob/claude/happy-albattani-uq13mu/quality/customer-intake-ui-20261215/atgardsplan-status-20261219.md
- Fakturakedjan: https://github.com/heke99/gridex-ops-platform/blob/claude/intelligent-hypatia-579xcd/quality/audits/2026-12-19-faktura-kedjan/atgardsplan.md

---

## 12. Logg

| Tid | Händelse |
|---|---|
| 2026-12-22 | R1–R13 och R15 rättade lokalt på `claude/qb24-sync-main` i fyra spår, granskade i två omgångar av två oberoende granskare. Kontokapning via portalen stängd. R14 väntar på #1537. Inget pushat, inget kört i ops-dev |
| 2026-12-21 | Hela planen granskad mot koden och main `eecc320158`: main inslagen, 86 migreringar omnumrerade till `20261222…`, kedjan rättad (H20-spärren, nycklar för preliminär fakturering, pinnar), UI-patcharna 01–36 utom 05 inlagda. Lokalt på `claude/qb24-sync-main`, inte pushat. Före det: fast pris efter bindningstiden (`20261231820000`), ägarbeslut 1–4 (`811000`, `812000`) och två granskningsrundor av #1468 |
| 2026-12-19 | Granskningen och alla fem grenar lästa. #1546 och `28ec4538` sammanslagna i `claude/quirky-bell-lr6qc0`. Baslinjen grön lokalt (7 testfiler, 97 tester). Delspår 1–5 startade |
| 2026-12-19 | Avsnitt 3.2 tillagt: relaterade fel och det som påverkas rättas i samma arbete. Instruktionen skickad till alla fem delspår |
| 2026-12-19 | Ägaren: #1546 mergad (`05604050`). Tolv gamla lås frisläppta skriftligt i #840 (proxyn nekar borttagning av taggar). Delspår 6–8 startade: manuella mejl, fullmakt och ärende per avtal, kundkort och samtycke |
| 2026-12-19 | Delspår 2 klart och sammanslaget (5 commits, 649 tester gröna, typkontroller gröna) |
| 2026-12-19 | Ägaren bekräftar ordningen: ångerinformation får gå före bekräftelse-PDF:en när arkivsteget fallerar |
| 2026-12-19 | Ägaren: bara gridex-ops-dev är produktion (web-pilot, ops-staging och commerce-pilot är staging). I ops-dev fanns inga fullmakter, inga omfattningar och inga kunder; de fyra kvarvarande raderna i `power_of_attorney_events` (testhändelser från augusti) raderades på ägarens order. Lagringen innehåller inga fullmaktsdokument |
| 2026-12-19 | Delspår 7 klart och sammanslaget (AVT-097, 098, 102 plus relaterat fel, 3 commits). Delspår 3 klart och sammanslaget (7 commits, migration `20261231110000` registrerad i manifestet). 15 testfiler, 291 tester gröna på grenen |
| 2026-12-19 | Delspår 1 (ånger i portalen, migration `20261231100000`) och delspår 4 (kundmatchning, migration `20261231120000`) klara och sammanslagna. Båda migrationerna registrerade. Sökvägen `/admin/customers/match-reviews` lagd i `adminPathAccess.ts`. 24 testfiler, 832 tester gröna (4 tidsgränser under last gick igenom vid omkörning) |
| 2026-12-19 | Delspår 8 (kundkort och prissamtycke: AVT-032, 033, 085, 086, migration `20261231160000`) klart och sammanslaget. Migrationen registrerad. 11 testfiler, 178 tester gröna |
| 2026-12-19 | Delspår 5 (fullmaktsdokument: AVT-061, 062, 064, 065/024, 068, migration `20261231130000`) klart och sammanslaget. Migrationen registrerad. Samordnaren uppdaterade två befintliga tester till att GET bara läser och återställning görs med POST, samt ett flyttat ankare i tvåbolagsmatrisen |
| 2026-12-19 | Delspår 6 (manuella mejl: AVT-075–084, migration `20261231150000`) klart och sammanslaget. Migrationen registrerad. Fyra befintliga tester skärpta till ny regel (fel anläggning väljs aldrig, bara signerad omfattningslista ger rätt). 81 testfiler, 2056 tester gröna. Alla åtta delspår klara |
| 2026-12-19 | Hela testsviten på grenen: 2312 filer gröna, 10 röda (alla Ediel). Nio av dem faller likadant på main `05604050` (114 tester) och är inte orsakade här. Den tionde (`ediel-at-z01l-z01lk-supplier-profile`, 4 tester) orsakades av delspår 7. Avtalsfiltret i fullmaktsfrågan flyttat till koden (beteendet oförändrat). Kvar är en verklig konflikt med Codex, se avsnitt 13. Lint: 0 fel |
| 2026-12-19 | Andra vågen startad (ånger 14 dagar och tidig start, fullmaktens giltighet och typsnitt, fullmaktslänk och företrädare, adminkö, fullmakt för flera anläggningar). Adminkön klar och sammanslagen (6 av 7 punkter, migration `20261231200000` registrerad, 181 tester gröna). Punkt 5 (länkar till Kontrollera kund) hoppades över: öppna Codex-PR #1522 och #1489 rör filerna |
| 2026-12-19 | Fullmaktens giltighet och typsnitt klart och sammanslaget: 12 månader som standard (migration `20261231180000` registrerad), Noto Sans via `@pdf-lib/fontkit` 1.1.1, omkoppling av arkiv, utlämning till tredje part nekas utan giltig fullmakt, arkivknappar. Fem ankare i tvåbolagsmatrisen omräknade. 40 testfiler gröna |
| 2026-12-19 | Sammanslaget: tillsvidarefakturering hela vägen (mätvärdeskontroll, bestämd tid till avtalets slutdatum, slutfakturans text, samma värde i kod och databas; migrationer `20261231410000`–`412000`); roller och gränssnitt (portalens kompletteringar bara för kontoägaren `20261231460000`, avtalsbehörighet bunden till bolaget `20261231461000`, dokumentrelationer kräver kundläsrätt, svenska felmeddelanden, utlämnad kopia visar nekande som text, gemensamma bevishjälpare); avtal (dynamiska avtalstexter från fryst avtal och kundtyp, ångertext för konsument/enskild firma och ingen ångerrätt för AB, fullmakt först och ångerblankett sist i PDF, Noto Sans, webbens tidigaste start och rabattperiod). Rättning: 6B följer planens källa (rå IP sparas även för avtalet, personnummer i avtalets identitetssnapshot, maskerat på signeringssidan); hjälparen som tog bort personnumret är borttagen. 7 testfiler röda efter sammanslagningen, egen agent rättar och tar fram API-dokumentversion 2026-12-19.1 |
| 2026-12-19 | Ägaren: "kör alla områden i planen". Startade/utökade agenter med egna filer: fullmakt (giltighetsval överallt, dynamisk PDF/mejl, API; därefter AVT-026, 028, 067, 069, 070, 072, 074, 6A), avtal och API (rabatt, dynamiska avtalsdokument, API; därefter AVT-015/016/037, 021, 022, 073, 032/033, 094, 017–019, 6B i avtalsfilerna), manuella mejl (AVT-075–084, systemhälsa), granskningsärenden och kundidentitet (4.2, 4.5, spår 4 och 7 i avsnitt 13), gränssnitt/roller/bolag (H-planen, H20, H36 F012/F013, AVT-039, 057, 085–090, 099, 100, 6B), tillsvidarefakturering (inkl. mätvärdeskontrollen), paket för låsta filer. Utanför: Codex-filer (Ediel, AVT-020, 029/071, 053–055, 101, steg 6), Web, PR2 efter #1499/#1505 |
| 2026-12-19 | Granskningsärenden och kundidentitet sammanslaget: matchning på `legal_identity_key` i SQL och TypeScript (10- och 12-siffrigt personnummer räknas som samma person; "skapa separat kund" nekas när identiteten finns; migration `20261231451000` stoppar om funktionens kropp inte har väntad hash), bolagsbunden resolver för granskningsärenden (`20261231450000`), unikt externt kund-id per bolag med skrivskyddade dubblettrapporter som körs före migrationen (`20261231452000` stoppar vid dubbletter och väljer aldrig själv), portalen tar inte första raden vid dubblett, "Anläggning klar" bedöms på avtalets egen mätpunkt, publik registrering fallerar om ett tvetydigt resultat saknar granskningsärende. Låsta sidor som patch `ui-paket/10-match-review-contract-link.main.patch`. 10 testfiler (73 tester) och typkontroll gröna |
| 2026-12-19 | Fullmakt överallt sammanslaget: vald giltighet skrivs ut i PDF och bekräftelsemejl ("från och med X till och med Y"), gemensam statushjälpare (Giltig/Kommande/Utgången/Återkallad), valfritt `validity` i webb- och partner-API med kontroll i server och databas (migration `20261231420000`), senare startdag köar bytet till den dagen, arkivfel ger specifik 409 i alla anropare, 6A återkallelse för personal och kund (migration `20261231421000`, servicerollen, revisionsrad, skäl krävs). Gamla arkiverade PDF:er matchar fortfarande. 88 testfiler (1157 tester) och båda typkontrollerna gröna |
| 2026-12-19 | 6B sammanslaget enligt planen: avtalet sparar rå signerar-IP (hashbundet i signatursnapshot och i `customer_legal_acceptances.accepted_ip`) och personnummer i identitetssnapshot (migration `20261231480000`, kräver väntad funktionskropp); produktion nekar signering utan `SIGNATURE_EVIDENCE_SECRET` (minst 32 tecken) innan något sparas; "Stämmer inte" (migration `20261231481000`, servicerollen, samma bolag och kund) återkallar öppna länkar och skapar personaluppgift med revisionsrad, avtalet förblir väntande. Signeringssidan som patch `ui-paket/11`. 17 testfiler (189 tester) och typkontroll gröna |
| 2026-12-19 | Röda tester efter sammanslagningarna rättade och API-dokumentation 2026-12-19.1 utgiven (webb, kundportal, personal, fullmaktsarkiv). Kundportalen: `remaining_amount` = fakturans eget belopp att betala; nya valfria `credit_deducted_amount`, `amount_to_pay`, `deducted_credit_notes`. Webben: `powerOfAttorney.validity`, 422/409-koder, `valid_from`/`valid_until` i svaret. Äldre versioner byte-identiska. Ånger-regler laddas lat i leveransstarten (stängt vid fel). Kvar rött: `role-contract/pathRegistry` (patch 01) och Ediel-filer som faller likadant på basen. 120 testfiler (1591 tester), båda typkontrollerna och `verify-openapi-release` gröna |
| 2026-12-19 | Anläggningskontrollen får avtalet även i leverantörsbytets orkestrering, kundsynken och kunddatajobbet, bara när avtalet hör till samma bolag, kund och anläggning (`lib/customer-operations/siteBoundContract.ts`). Kvar utan avtal (saknar avtalsuppgift): informationsförfrågningar, profiluppdatering, nätägarens Z02-svar, kundkortets automationsformulär (kräver UI-beslut om vilket avtal). 21 testfiler (317 tester) och typkontroll gröna |
| 2026-12-19 | Ägarens svar: (2) nyare väntande fullmakt blockerar den äldre, ingen ändring av AVT-072; (3) "Stämmer inte" sätter avtalet till signering misslyckad; (4) fullmakten omfattar information om kunden, kundens avtal, begäran om anläggnings-id och när kunden kan flytta till oss; (5) kundportalens synk tar emot `validity`; kompletteringar i Mina sidor bara av kontoägaren (redan byggt, F013). Fråga 1 (tomma externa id) förklarad. Tre agenter startade |
| 2026-12-19 | Ägaren bekräftade fråga 1: tomma externa kund-id undantas från unikhetskravet. Redan byggt (unikt index med `WHERE nullif(btrim(external_customer_id), '') IS NOT NULL`); ingen ändring. Övriga svar bekräftade på nytt |
| 2026-12-19 | "Stämmer inte" sätter avtalet till signering misslyckad via befintligt händelsekommando (statusmaskin, avtalshistorik, domänhändelse, outbox, revision), migration `20261231500000` med hashkontroll av föregångaren; signerat eller avslutat avtal nekas; upprepat klick ändrar inget; personalen kan skicka ny länk. 3 testfiler (27 tester) och typkontroll gröna. Följdrättning startad: ny länk efter misslyckad signering ska gå via `signature_retry_requested`, och öppen länk på redan misslyckat avtal ska återkallas med uppgift |
| 2026-12-19 | Kundportalens synk tar emot `validity` med samma tolkning som webb och partner (422 `POWER_OF_ATTORNEY_VALIDITY_INVALID`/`_ELAPSED`, 422 om `validity` och `valid_from`/`valid_to` motsäger varandra, gamla fält fungerar), databasen upprepar kontrollen för synkens rader (migration `20261231510000`); dokumenterat i 2026-12-19.1 (ej publicerad, omgenererad; äldre versioner byte-identiska). 29 testfiler (342 tester), typkontroll och `verify-openapi-release` gröna |
| 2026-12-19 | AVT-026/067 enligt ägarbeslutet: inventering av alla vägar som ger fullmakt visade samma rättigheter överallt (byte ger nätägardata och avtalsuppgifter; anläggningsuppslag ger nätägardata och mätvärden); ingen vidgning. Ny spärr: nya rader med signerat underlag måste ha exakt de rättigheter underlaget ger (migration `20261231520000`). Fullmaktens PDF (ny layout 3, layout 1–2 verifierbara), bekräftelsemejl, länksidan, avtalets fullmaktsavsnitt och registret listar uttryckligen vad fullmakten omfattar (`lib/customers/poaPurposes.ts`). Signeringssidan som patch `ui-paket/12`. 73 testfiler (851 tester) och typkontroll gröna |
| 2026-12-19 | Ny länk efter misslyckad signering registreras som `signature_retry_requested` via händelsekommandot (historik, domänhändelse, outbox; metadata `signature_status: pending`), migration `20261231530000`; "Stämmer inte" på redan misslyckat avtal återkallar öppna länkar och skapar personaluppgift utan statusändring, migration `20261231531000`; båda med hashkontroll av föregångaren. Tidigare felnycklar i metadata ligger kvar som historik. 5 testfiler (104 tester) och typkontroll gröna |
| 2026-12-19 | Fullmaktens datum: synk och webb använder Stockholmsdagen för godkännandet, omfattningen får samma sista dag som fullmakten (vald eller standardregeln), vald senare start följer med, onboardingkommandot och databasens materialisering (migration `20261231540000`) rättade på samma sätt. 12 testfiler (110 tester), typkontroll och juridisk paketregression gröna |
| 2026-12-19 | Ägarens svar: (a) API:erna (webb, partner, synk) nekar en fullmakt vars valda period redan har gått ut; (b) dokumenten nämner mätvärden när anläggningsuppslag ingår (redan byggt i `lib/customers/poaPurposes.ts`); (c) partneruppladdade fullmakter ger byte och information som övriga. Två agenter startade för (a) och (c) |
| 2026-12-19 | Avtalsdatum i svensk tid: sju avtalsfunktioner använde UTC-datum (`current_date`) där Stockholmsdagen avsågs; erbjudandets första och sista dag, intern kanal, manuell bindning, kvitton vid skapande, redigering, signering och import rättade (migrationer `20261231550000`, `20261231551000`, hashkontroll och oförändrad profil). Arkivering och kanalpublicering är Ediel-låsta (audit19-pinnen) och rapporterade. 5 testfiler (86 tester) och typkontroll gröna. Obs: `20261231551000` förutsätter `20261029105939`, som saknas i ops-dev; migrationen stoppar då hellre än att skriva |
| 2026-12-19 | Resterande UTC-datum rättade: externa avtalsintagets erbjudandefönster, Mina sidors relation (avtalets sista dag räknas som aktiv hela Stockholmsdagen, migration `20261231580000`), tidigaste startdag på webben, stängningsdatum i portalens gallringsmejl, fullmaktskontroll vid webbansökans provisionering (migration `20261231581000`; funktionen senast ändrad av Ediel-märkt migration, kan släppas om Codex invänder). Utflyttning var redan rätt. 26 testfiler (312 tester) och typkontroll gröna |
| 2026-12-19 | Partnerfullmakter ger samma rättigheter som övriga enligt ägarbeslutet: byte ger nätägardata och avtalsuppgifter, angivet anläggningsuppslag (`facility_information_lookup`) ger även mätvärden; omfattningen fryses som partnerns egen uppgift om eget dokument med dokumentets sha256 (migration `20261231570000`, endast `partner_api`); svaren returnerar `purposes`; personalens godkännande fungerar utan ändring. Relaterat fel rättat: partnerns core-API lagrade flytt som byte. 36 testfiler, 368 tester gröna; `two-tenant-matrix-manifest` röd tills patch 13 läggs på (låst fixturfil) |
| 2026-12-19 | Utgången fullmaktsperiod nekas i webb-, partner- och synk-API (vald period och standardperioden 12 månader, mot Stockholmsdagen), efter idempotensuppslaget så att ett upprepat anrop får sitt ursprungliga svar; databasen upprepar kontrollen för nya rader (migrationer `20261231560000`, `20261231561000`). Två webbfel rättade: `validity` avvisades som okänt fält och nekande gav 500. 2026-12-19.1 omgenererad (opublicerad). Sammanslaget med partnergrenen (konflikt i `core.ts` löst med båda sidorna). 103 testfiler (1228 tester), båda typkontrollerna, `verify-openapi-release` och `api:compatibility` gröna |
| 2026-12-19 | Ägarbeslut: flyttfullmakter (alla källor, även partner) ger samma informationsrättigheter som bytesfullmakter: kunduppgifter och anläggningsuppgifter från nätägaren inklusive anläggnings-id, kundens avtal hos nuvarande leverantör och när kunden kan flytta. Agent startad |
| 2026-12-19 | Ägaren: "kör alla andra områden i planen". Avstämning av alla öppna rader mot koden (head `d9eb07ab63`): drygt 60 rader med status Kö/Pågår är redan klara (se migrationer `20261231100000`–`581000` och loggen ovan). Kvar: Codex (steg 6, ersättning, AVT-020, 029/071, 053–055, 063 Z03-grinden, PR2), låsta med eller utan patch (#1537 AVT-001–008/003–006 m.fl., signeringssidan AVT-073, `underlayEngine.ts` AVT-017–019/058, `page.part-4.tsx` FK-08), webb (4.1, AVT-092, kryssruta tidig start), ägarbeslut (BankID, kanalkoder, kredit utan Capway, kreditavdrag i Capways försäljningsväg, brevlåda för manuella mejl, 6B-frågor, 90 dagars respit, avtalsval i kundkortets automation, dubblettsammanslagning). Byggbart delat i sex paket utan delade filer: fullmaktsuppföljning (AVT-069/070/074/093, kundens återkallelse i portalen, blockerare vid upplåsning), ånger- och avtalsmejl (AVT-021/088, sen ånger utan e-post, mall), avtalsvillkor (AVT-015/016/037/039, `contracts.close`, stavfel), API (AVT-087/089–091/094/100), faktura våg 2 (FK-06/07/10, kredit i fakturafilen, mätvärde faktureras en gång), interna datum (GDPR, intern period). Paket 1–3 startade; 4–6 startar när minnet räcker |
| 2026-12-19 | Flyttfullmakter ger informationsrättigheter enligt ägarbeslutet: nätägardata och avtalsuppgifter, mätvärden när anläggningsuppslag anges; aldrig bytesrätt (Z03-grinden och alla bytesvägar kräver `supplier_switch`). Regeln i TS och databas (migration `20261231590000`: uppdateringsregel, insättningsspärr och partnertrigger, hashkontroll). Hål stängt: manuell rad med bytestext men flyttlista godtogs i platsens processkontext. Anläggningsuppslag räknas nu som mätvärden (rad 20v). Texter i PDF (layout 4; 1–3 verifierbara), mejl, länksida, register, partner-API. Patch 13 omgenererad. 6 testfiler (116 tester) och typkontroll gröna |
| 2026-12-19 | Paket 2 sammanslaget: varje nekad sen ånger ger personaluppgift i avtalets bolag (öppen och hög prioritet om kunden inte nåddes, annars stängd som logg; migration `20261231610000`); sammanfattning, avtalspaket och bekräftelse skickas som tre mejl efter signering med rubrik per avtal (AVT-021/088); nya mallar och regler sås per bolag utan att skriva över sparade (migration `20261231611000`). 8 testfiler (68 tester) och typkontroll gröna |
| 2026-12-19 | Paket 3 sammanslaget: avtalets löptid från en källa (`lib/customer-contracts/contractTerm.ts` och SQL-funktioner, migration `20261231620000` med hashkontroll); fel rättat: förnybart avtal fick bindningsslut som sista dag (PDF sa tidsbestämt, faktureringen stannade); uppsägning i dagar (`notice_days`); PDF anger juridiskt bolag med org.nr och adress, varumärket separat (AVT-039); `contracts.close` och kanalbehörigheter i rollkatalogen; "Plattformens". Patch 17b (onlineSigning, webbmejl) tillämpad direkt efter paket 2; patch 17 (avtalsformulär) väntar på Codex-PR. 28 testfiler (402 tester), båda typkontrollerna gröna. Migrationen måste köras före koden |
| 2026-12-19 | Paket 1 sammanslaget: upplåsning efter fullmaktslänk stänger lösta blockerare som systemaktör med revisionsrad (migration `20261231600000`); kunden ser och återkallar fullmakter i Mina sidor `/portal/fullmakter` (bara kontoägaren; navigeringslänk som patch 15); rent informationsuppdrag skiljs från bytespaket (AVT-093); varje arkiverat original sparas som egen version (AVT-069); utdrag per mottagare som kan verifieras mot originalet (AVT-070/074, registreras med varje utskick, bilagan är fortfarande hela PDF:en); återkallad fullmakt kan inte återställas (testet rättat). 25 testfiler (285 tester) och typkontroll gröna |
| 2026-12-20 | Paket 5 sammanslaget: fakturakopia som PDF ur frysta uppgifter, aldrig omräknad (FK-06, `lib/billing/invoiceCopyPdf.ts`); kunden laddar ner fakturan i Mina sidor, 404 för annan kunds eller bolags faktura (FK-07, knappen som patch 18); fakturafilen anger säljare, krediterad fakturas nummer och decimaltal utan exponent (FK-10); kreditnota dras även i den neutrala fakturafilen (migration `20261231641000`); databasgaranti att ett mätvärde bara faktureras i ett slutligt underlag, stoppar med antal vid befintliga konflikter, rapport `scripts/sql/meter-value-billed-once-conflicts.sql` (migration `20261231640000`). Texten för kredit som inte dras automatiskt rättad. 53 testfiler (680 tester) och typkontroll gröna |
| 2026-12-20 | Paket 4 sammanslaget (inga migrationer): AVT-087 `portal_references` i webbsvaret och på portalens fullmakter; AVT-089 `assignment` och svensk `heading` per fullmakt; AVT-090 `covered_facility_references` och `facility_reference` på avtal; AVT-100 avtalshistorik per anläggning sidindelad, 404 för annat bolags anläggning, `start_date_basis`; AVT-091 kundens försäkran om nätavtal lagras som bevis (ingen spärr före Z03); AVT-094 webbköp med dynamiskt pris kräver separat samtycke till riskinformationens version (422 `dynamic_price_consent_required`/`_outdated`, tidigare 500). Schemapatch 20 tillämpad direkt (filen är olåst). 2026-12-19.1 omgenererad, äldre versioner oförändrade. 40 testfiler (482 tester), typkontroll, `verify-openapi-release` och `api:compatibility` gröna |
| 2026-12-20 | Paket 6 sammanslaget: fem GDPR-funktioner (mottagningsdatum, omprövningsdatum, `GDPR-`/`GDPR18-`-referenser) använder Stockholmsdagen (migration `20261231650000`, inga audit19-låsta), personalens GDPR-formulär och reskontrans filnamn, interna perioder i batch 2B/2C, sekel för 10-siffrigt personnummer följer Stockholmsdagen (84 av över 100 000 kombinationer ändras, alla födda samma dag strax efter midnatt; SQL-nyckeln och TS överens). Låsta filer och aktörstestets filnamn som patch 19. 30 testfiler (342 tester) och typkontroll gröna |
| 2026-12-20 | Ägarbeslut: alla krediter dras, i alla leveransvägar, precis som fakturan ska vara (även Capways försäljningsväg och Nordfin-filer). Agent startad |
| 2026-12-20 | Slutkontroll efter alla sex paket: hela testsviten utom Ediel, 1494 filer (19 383 tester): 1489 gröna, 3 överhoppade, 2 röda. Båda röda kräver patchar på låsta filer: `role-contract/pathRegistry` (patch 01, `adminPathAccess.ts`) och `two-tenant-matrix-manifest` (patch 13, fixturen). Patch 13 omgenererad med två nya flyttade ankare (`apiData.ts`, portalens PDF-väg); testet grönt med patchen. Båda typkontrollerna gröna. `.pr1489`/`.pr1522`-varianterna av patch 13 saknar de två nya ankarna och måste göras om när PR:erna mergas |
| 2026-12-20 | Alla krediter dras enligt ägarbeslutet: Capway direkt, Capways försäljningsväg (reservation i samma transaktion som skapandet, släpps bara vid tydligt avslag från Capway, fakturan blir då osåld med personalfel; aldrig såld med fel belopp; inställningen `purchase_credit_rows: false` stoppar före anrop), fakturafil och Nordfin (`RemainingAmount` = att betala, kreditrader, ingen exponentform). En gemensam beräkning oberoende av leverantör (migration `20261231660000`). Två relaterade fel rättade: två fakturor för samma kund i en fil fick hela filen nekad; makulering gav två frisläppningar. 65 testfiler (777 tester), båda typkontrollerna gröna. Kvar: blandad månadsfil (N1, audit19-låst, Codex, beslut B5); frågor till Capway och Nordfin om kreditrader |
| 2026-12-20 | Ägarens svar: (1) bindningstiden börjar oftast vid leveransstart och längden varierar per avtal; fullmaktens slutregel och bindningstiden hänger inte ihop; (2) befintliga avtal rättas inte, alla nya avtal följer det nya systemet; (3) nätägaren får hela fullmakten med signeringsbevis och hash; (4) original som Capway krediterat räknas för avdrag men granskas av bolaget och läggs in manuellt, med stöd i UI; (5) sammanfattningen skickas efter signering (redan byggt); (6) samtycke till kvartspris skickas alltid och står i avtalen; (7) BankID, Capways kanalkoder, B5/B6, dubblettsammanslagning och frågorna till Capway/Nordfin tas sist; (8) saknade migrationer körs mot ops-dev när Ediel är klart. Fyra agenter startade för 1, 3, 4 och 6 |
| 2026-12-20 | Manuellt kreditavdrag sammanslaget (`claude/qb22-manual-credit-deduction`, migration `20261231690000`): personalen med `billing_adjustment.full_credit_decide` godkänner avdrag av en kreditnota vars original leverantören krediterat, med orsak och revisionsrad; ångra tills avdrag gjorts; kortet visar "Väntar på granskning" och "Godkänd för avdrag av …". 138 tester gröna, typkontroll ren |
| 2026-12-20 | Hela fullmakten till nätägaren sammanslagen (`claude/qb22-grid-owner-full-poa`, ingen migration): arkiverad PDF byte-identisk och kontrollerad mot lagrad sha256 före varje utskick, signeringsbevis med rå IP i mejlet, utlämningen loggas; patch 22 är hela ändringen för main. 76 filer, 1836 tester gröna. Integritetsmeningen saknas i kundtexterna, se 27v |
| 2026-12-20 | Bindningstid från leveransstart sammanslagen (`claude/qb22-binding-from-supply-start`, migration `20261231670000`): nya avtal får `binding_start_basis = supply_start`, bindningen räknas från faktisk, sedan bekräftad, sedan planerad leveransstart med avtalets egna månader; befintliga avtal oförändrade; oberoende av fullmaktsregeln. Läsarna `commitment.ts` och `underlayContractCoverage.ts` tillämpade direkt; portalens fråga är patch 23. Måste köras före koden. 47 filer, 621 tester, båda typkontrollerna gröna |
| 2026-12-20 | Resterande sammanslaget (`claude/qb22-remainders`, migration `20261231710000`): 3v processkontext väljer nyaste användbara fullmakt, 21v `move_out` i portalens scopes och okända scopes nekas, 22v beredskapsvyn har de två nya avtalsmejlen, 23v uppdragsrubriker från `poaPurposes.ts` och tenantSync skickar uppdraget, 25v API-guider. Patch 25 (+ variant för #1567) |
| 2026-12-20 | Samtycke till kvartspris sammanslaget (`claude/qb22-quarter-hour-consent`, migration `20261231700000`): en gemensam regel (`lib/pricing/quarterHourPriceConsent.ts`) för timpris, kvartspris och avtal vars prisdata har kvarts- eller timintervall, i alla kanaler inklusive partner-API:ts `/contracts`; PDF-avsnittet SAMTYCKE TILL KVARTSPRIS och mejlens versionsrad visar samtycket; databasen nekar nya avtal utan samtycke, befintliga orörda; API-release 2026-12-19.1 omgenererad (äldre byte-identiska). Patch 24 för låsta filer |
| 2026-12-20 | Central kontroll efter de fem QB22-paketen: tre testfejkar saknade `customer_legal_records` som samtyckeskoden nu läser (rättat). Hela sviten utom Ediel: 1504 filer, 1501 gröna, 1 röd (`two-tenant-matrix-manifest`, kräver patch 13), 3 överhoppade; båda typkontrollerna 0 fel. Patchserien staplad: varianter för 10, 17 och 24 |
| 2026-12-20 | Ägarens svar på 28v: påminnelser till nätägaren ska bifoga hela fullmakten (agent startad, `claude/qb22-grid-owner-reminder-poa`); IP-hashen visas bredvid rå IP; fullt personnummer i arkiverad PDF godtas; ångra kreditgodkännande efter släppt avdrag är tillåtet. Agent för signeringssidans tester med patch 11/24 startad (`claude/qb22-sign-page-tests`) |
| 2026-12-20 | Signeringssidans tester sammanslagna (`claude/qb22-sign-page-tests`): tio testfiler mockar `signingIdentity`, `server-only` och samtyckesfunktionen så att de går igenom både med och utan patch 11/24, utan lösare påståenden; patch 26 lägger till positiva tester (maskerat personnummer, samtyckesruta) att tillämpa efter serien. 72 filer, 909 tester gröna |
| 2026-12-20 | Påminnelser till nätägaren med hela fullmakten sammanslaget (`claude/qb22-grid-owner-reminder-poa`, migration `20261231720000`): samma fullmakt, väg och sha256 som första utskicket, signeringsbevis i mejlet, utlämningslogg; nekas med orsak till granskning om fullmakten upphört, bytts eller arkivet ändrats. Delade funktioner för bilaga, bevis och mejltext. Redan köade påminnelser utan bilaga stoppas av arbetaren till granskning |
| 2026-12-20 | Lagkontroll kvartspris: elmarknadslagen (2026:1281, i kraft 2027-01-01) kräver särskilt samtycke endast för dynamiskt elpris (12 kap. 24 §; definitionen följer avräkningsintervallet, i dag kvart) och information om möjligheter, kostnader och risker för dynamiskt pris och fast löptid och pris (23 §). Ägaren: informationen för fast pris finns redan i villkor och PDF. Samtycke krävs bara för kvarts- och timpris, som byggt. GitHub-kön kontrollerad: 163 köade körningar, nästan alla från Codex egna grenar och PR:er, ingen från `claude/quirky-bell-lr6qc0` |
| 2026-12-20 | Avtalsmallar steg A+E sammanslaget (`claude/qb23-contract-templates-core`, migration `20261231730000`): mallmodell per bolag, produkt och kundslag, bara ägaren publicerar, publicerade versioner låsta; tolk, fältregister, kontroll, HTML- och deterministisk PDF-rendering; tolv startmallar (åtta från ägarens dokument, fyra nyskrivna för fastpris och timpris), skillnader i `DIFFERENCES.md`. 145 tester gröna. Steg B (redigerare), D (avtalsuppgifter) och åtkomst till signerat avtal (kundkort, kopia, portal) pågår; steg C (utskick och signering) startar efter D. Se `avtalsmallar-plan.md` |
| 2026-12-20 | Avtalsmallar steg D sammanslaget (`claude/qb23-contract-document-facts`, migrationer `20261231740000`, `20261231741000`): `loadContractDocumentFacts` (bolag, kund med enskild firma, företrädare, anläggning, avtal, pris från bunden prisbild, kampanjperiod, portföljnamn, moms i procent, fullmaktens frysta giltighet), produktnyckel för sex produkter, företrädare och kampanjmånader på avtalet (låsta efter signering), tre bolagsinställningar (ångerrättsadress, tingsrätt, betalningssätt); manuella mix- och portföljavtal binds nu som katalogerbjudanden. Patch 28. 24 filer, 405 tester gröna |
| 2026-12-20 | Avtalsmallar steg B sammanslaget (`claude/qb23-contract-template-editor`, migration `20261231750000`): redigeraren `/admin/company-settings/avtalsmallar` (lista per produkt och kundslag, redigering, förhandsvisning som PDF, publicering bara för ägaren, läsläge för övriga), avsnittet Avtalsinställningar (ångerrättssida, tingsrätt, betalsätt) med ägarskrivaren `gridex_update_company_contract_document_settings_v1` och auditrad; menyposten och sidregistreringen i låsta filer ligger i UI-patch 29 | Avtal |
| 2026-12-20 | Portföljpris sammanslaget (`claude/qb23-portfolio-template`, migration `20261231780000`): ny produktnyckel för avtal som prissätts till 100 % genom förvaltad portfölj, mallar för privat och företag (prisberäkning, ingen äganderätt till säkringar, inget pristak, ingen brytavgift enligt 12 kap. 7–8 §§, avisering 60–90 dagar, ångerrätt för privat och enskild firma), mappning från 100 % portfölj; texten markerad för ägarens granskning | Avtal |
| 2026-12-20 | Avtalsmallar: förlorad uppdatering stängd (`20261231781000`): ett sparat utkast utan förväntat utkast-id kan inte längre skriva över ett annat befintligt utkast; samma text är fortsatt idempotent (PGlite-test, två bolag) | Avtal |
| 2026-12-20 | Djupgranskning av Codex Ediel-arbete (`056040508d..048577ec46`) och de 112 öppna PR:erna klar: [ediel-granskning-20261220.md](ediel-granskning-20261220.md). Hög: main saknar grenskydd, portalnyckel läser alla kunder i bolaget (rättning #1468), kundintag kan hamna under fel bolag (rättning #1525). Medel bl.a. schemaavvikelse på ops-dev (`ends_at` m.fl. är `timestamptz`, migration `20261219000200` stoppar där) och Z03 efter utgången fullmakt | Granskning |
| 2026-12-20 | Pausen lyft av ägaren. origin/main `048577ec46` sammanslagen i grenen (`12739e58d7`), tre konflikter lösta som union; migrations-, normativ- och tenantkontroller gröna; typkontroll app (`--incremental false`, 11 GB) och tester gröna. `npm run typecheck` (6 GB) tar slut på minne efter Codex 637 filer | Integration |
| 2026-12-20 | Migration `20261219809000` körd på ops-dev efter ägarens godkännande: `customer_contracts.starts_at`, `ends_at` och `termination_notice_date` är nu `date` (svensk kalenderdag). Provkörning först (rullades tillbaka); första provet stoppades eftersom `gridex_admin_dashboard_summary` returnerar `company_dashboard_summary_v`, så den vyn byter nu innehåll på plats och behåller identitet, alternativ och grants; den andra vyn och triggern återskapas. Efterkontroll: typer `date`, vyer med `security_invoker` och grants, trigger finns, funktionen svarar, versionen registrerad. Inga avtal fanns, så ingen data ändrades. PGlite-test 3 gröna. Codex `20261219000200` kan nu köras där | Databas |
| 2026-12-20 | Förnyelse- och avtalsslutsnotiser (`790000`–`792000`, patch 32), verifierad avsändare för alla kundmejl (`800000`, `801000`, patch 33) och avtalsmallar steg C med frivilliga anläggningsfält §11.1 (`770000`, `771000`, patch 31) sammanslagna; ui-paketets patchserie ombyggd mot ny bas | Avtal |
| 2026-12-20 | §11 klar: uppladdning av signerat avtal från kundkortet, fullmakt arkiveras vid uppladdning, bytet bundet till avtalet och dess mätpunkt, anläggningsuppgifter vid utskick skrivs tillbaka till anläggning och mätpunkt (`20261231810000`, bekräftelse vid annat värde, aldrig över nätägarverifierat eller efter signering), nätägare tas fram från adressen för manuella kunder med signerat avtal; patch 34 | Avtal |
| 2026-12-19 | Kredit: originalet visar alltid hela beloppet, krediten syns för kunden bara på fakturan där den dras av; kreditering begränsas till beloppet att betala (migration `20261231380000`, besked "Högst X kr kan krediteras"); personalens kort för kommande kredit (läsfunktion `20261231381000`, komponent `CustomerPendingCreditCard`, monteras när #1489/#1522 släpper kundkortet); gemensam text för alla kreditvyer. 80 testfiler gröna, typkontroll grön |
| 2026-12-19 | Fakturering stoppar vid marknadens slutdag men aldrig efter avtalets slut (migration `20261231390000`). Raderingsfunktion v2 (`20261219400000`) sammanslagen, installerad i ops-dev (spärrarnas kroppar kontrollerade mot koden före och efter) och körd för Gridex El AB: 10 prisplaner, 14 prisversioner, 75 priskomponenter, 56 baskomponenter, 12 avtalsprodukter, 33 produktversioner, 14 juridiska paketversioner med 283 dokument, 12 publiceringar, 20 tilldelningar, 27 kanaler och 10 prismigreringsgranskningar raderade (revision `58c93f63…`). Kvar: 2 prismigreringsgranskningar utan prisversion |
| 2026-12-19 | Kreditnotor (delavdrag med rest till nästa faktura, släpps vid makulering, belopp att betala i portal och betalningsmatchning; migrationer `20261231330000`–`332000`), leverans utan kontakt-e-post som reserv, P7-avstämning (`20261231340000`), produktion på fakturan, fakturering till marknadens slutdag om kunden inte flyttat tidigare (`20261231341000`, omnumrerad från 350000 som krockade) och juridiska mejl från plattformens avsändare tills domänen är verifierad, enkel domänverifiering och plattformsadminens avsändarformulär via samma kontroll (`20261231370000`) sammanslagna. ops-dev: ingen domän delas mellan bolag (läsfråga). Raderingsfunktionen `20261219360000` installerad i ops-dev (version registrerad i migrationshistoriken; kontrollen av osignerade prisrevisioner hoppar över tabellen om den saknas, eftersom ops-dev saknar `20261029105939`). Körd för Gridex El AB: 11 prisböcker, 73 prisboksrader, 12 avtalserbjudanden, 6 publika erbjudanden, 13 publiceringsversioner, 11 prisalternativ, 32 områdespriser, 10 livscykelärenden, 2 prisplaner raderade (revision `791c941b…`). Kvar: 10 prisplaner och 14 versioner som används av 29 avtalsproduktversioner och 10 prismigreringsgranskningar, samt 12 publiceringar utan versioner. Ett första anrop träffade fel bolag ("gridex el 2", ingen katalog): inget raderades, en revisionsrad skrevs |
| 2026-12-19 | F-skatt och avsändare per bolag sammanslaget: bolagets F-skatt styr Capways säljaruppgifter (migration `20261231350000`); kundmejl går från bolagets egen avsändare bara när domänen är verifierad, annars plattformens avsändare med bolagets svarsadress; ingen kan använda ett annat bolags domän (migration `20261231351000`); ny sida `/admin/company-settings/avsandare-och-f-skatt`. Raderingsfunktion för oanvänd avtalskatalog (migration `20261219360000`, bara servicerollen, bekräftelsesträng, nekar vid användning, revisionsrad) sammanslagen; inte körd mot någon databas |
| 2026-12-19 | Fakturakedjan del 2 sammanslagen: FK-03 (fakturarader sparas vid utskick, migration `20261231280000`), FK-01 (frysta leveransuppgifter vid godkännande, `20261231281000`), FK-04 (svensk tid för datum till Capway), FK-02 (kreditnota dras på nästa Capway-faktura, `20261231282000`), FK-11 (säljaruppgifter), FK-14 (kWh och pris per kWh, momssatser, namn), förberedd PDF-hämtning från Capway |
| 2026-12-19 | Fakturakedjan del 1 sammanslagen: FK-05 (en rättelse stoppar inte månadskörningen), FK-09 (gränstimmen vid månadsskifte faktureras exakt en gång), FK-13 U4 (energiriktning mot avtalet). FK-12: valet aktiva dagar borttaget, manuell rabatt når de frysta prisraderna (månader krävs), kampanjfälten märker rabattraden, samlingsfaktura nekas om fakturaavgift > 0 (migration `20261231300000`), timspot utan upplösning prissätts per timme. Fullmaktens standard 12 månader slutar dagen före samma datum (migration `20261231310000`) |
| 2026-12-19 | UI och säkerhet sammanslaget: H20 (avtalsåtgärder och webbpublicering kontrolleras mot handlingens bolag), H29 (Kundsynk döljer kontaktuppgifter utan kundläsrätt), H25 (motstridiga kundidentiteter i portalens API ger 409), H36 F011 (maskerat personnummer i bytesformuläret) och F014 (återöppning av period kräver `billing.settings.manage`), delar av H63 och H65. Verifiering efter alla sammanslagningar: 255 testfiler (3303 tester) gröna, typkontroller gröna. Spärren för direkta databasanrop med servicerollen åtgärdas av egen agent |
| 2026-12-19 | Tredje vågen, del 2: leveransstart hålls till efter ångerfristen utan begäran om tidig start (ingen migration; fjärde beskedet till Codex i #840: https://github.com/heke99/gridex-ops-platform/issues/840#issuecomment-7869756862). Avtal och priser (AVT-059 ingen separat fakturaavgift för el, AVT-060 rabattens slut i pristexten, exempelfaktura för mix) sammanslaget tillsammans med avtalsplanens gren (#1544 och avtalsformulärets steg). Fullmaktens giltighet väljs vid utskick (migration `20261231260000`), och en giltig kundövergripande fullmakt stoppar ny länk |
| 2026-12-19 | Tredje vågen, del 1: beredskapsvyn och fullmaktslänkens uppföljning (schema varje timme, upplåsning av köade jobb), sen ånger nekas med mejl till bolagets kundtjänst (mall `withdrawal.portal_late_notice`), svensk tid i mejl, personaltext vid öppet ångerärende. Ingen migration. UI-agent: felorsaker för #1505 och #1513 dokumenterade (D11). Agenter för avtalsdelen och för giltighetsval på fullmakten startade |
| 2026-12-19 | Andra vågen klar och sammanslagen: ånger 14 dagar för konsument och enskild firma, uttrycklig tidig start, knappen "Teckna elavtal" med text under (migration `20261231170000`); separat fullmaktslänk med företrädare (migration `20261231190000`, egen sida `/admin/customers/[id]/fullmaktslank` eftersom Codex-PR #1522/#1489 rör kundkortets sida); länkfullmakt hålls tills arkivet är bundet; kundövergripande fullmakt för manuella nätägarmejl (migration `20261231210000`). 220 testfiler, 3816 tester gröna; typkontroller gröna |
| 2026-12-19 | (äldre) Beslut D1, D2 och D9 obesvarade. Tills vidare: kundsynken stannar lokalt, inget pushas till #1546, ingen kommentar i #840 |
| 2026-12-22 | Helgranskning av alla områden mot kod, main `75b07f46e8`, ops-dev och lagtext. 32 nya punkter (N1–N32), planens läge, status, ordning och ägarfrågor rättade, 489 krav spårade. Ingen kod ändrad | Samordnare |

---

## 13. Relaterade fel som hittats

**Statuskolumnen är historik.** Raderna är prövade mot koden 2026-12-21. Det som fortfarande är öppet står i avsnitt 3 och 4. Övriga rader är klara, avfärdade eller hör till Codex.

| Delspår | Fel | Fil | Åtgärd |
|---|---|---|---|
| 2 | Portalen visar raka fristen (19 dec) medan PDF och mejl visar 21 dec | `app/portal/avtal/page.tsx:194,201` | Skickat till delspår 1 |
| 2 | Signeringssidan listar en avböjd fullmakt bland villkoren efter signering | `app/sign/contract/[token]/page.tsx:179-184` | Kö. Kräver att kvittots RPC returnerar fullmaktsvalet |
| 2 | Webbens mejl påstår att PDF:en innehåller bevisinformation | `lib/website/customerApplicationCommunication.ts:83-84` | Kö. Samma text som i `onlineSigning.ts` |
| 2 | Bekräftelsemejlet visar teknisk referens och rubriken "Juridiska versioner:" | `lib/email/emailTemplates.ts:49-50`, standardmall i `20260716223000…sql:855` | Kö. Föreslås "Villkor och information:" |
| 2 | Redan arkiverade PDF:er visar avböjd fullmakt som lämnad och rak frist | Arkiverade original | Beslut: rättad information till berörda kunder. Original ändras aldrig |
| 3 | Ediels testkund-seed skickar om `signed_at` och ändrar avslutade fullmakter; nya databasspärren stoppar en omkörning | `lib/ediel/portalTestCustomer.ts:1038-1050` | Codex zon. Måste rättas före eller med migration `20261231110000` innan den når main |
| 3 | Test förväntar att återställd återkallelse rensar `revoked_at` | `__tests__/data-attribution-poa-company-point-sql.test.ts:177-181` | Kö. Uppdateras eller noteras |
| 3 | OpenAPI saknar 409-koderna `POWER_OF_ATTORNEY_REFERENCE_CONFLICT` och `POWER_OF_ATTORNEY_IMMUTABLE` | `docs/openapi/customer-portal-v1.json` | Kö (valfritt) |
| 3 | `gridex-aud-003-clean-replay-cleanup.test.ts` faller (4 tester) även utan migrationen | Test | Fanns före. Ej orsakat av delspåret |
| 7 | Z01-byggaren läser bara `processType` och ignorerar blockeringar och `selectionReady` | `lib/ediel/intent/renderers/customerMasterdataZ01.ts:97-105` | Codex zon. Föreslås: skicka avtalet och neka när urvalet inte är klart |
| 7 | "Anläggning klar" om någon mätpunkt på platsen har identitet, även om avtalets egen saknar | `customerIntakeOrchestrator.ts:182-234` | Kö. Kräver att anroparna skickar avtalet |
| 7 | Anropare utan avtal stannar nu för granskning när platsen har två avtal | `facilityResponseOrchestrator.ts:69`, `automation.part-1.ts:608,740`, `automation.part-2.ts:138`, `app/admin/customers/actions.part-2.ts:1103` | Kö. Skicka avtalet för att ta bort falska stopp |
| 7 | Syfteskontrollen godtar bredare omfattning än Z03-spärren | `customerSiteProcessContext.ts` | Kö. Gemensamt syftesvillkor |
| 1 | Personalens ångerregistrering kollar inte om ett öppet ångerärende redan finns; portal + personal ger två ärenden | `supabase/migrations/20261123211910_register_scoped_contract_withdrawal.sql:93` | Kö. Ny framåtmigrering: koppla till öppet ärende först |
| 1 | Codex steg 6 (ersätta köade Ediel-meddelanden) behöver haka på uppföljningsuppgiften `customer_withdrawal_followup` | `lib/ediel/**` | Codex zon. Meddelat i planen |
| 1 | Supabase-typer och schema saknar ny funktion och nya index | Genererade filer | Regenereras vid PR (röd zon) |
| 4 | Oanvänd omslagsfunktion stänger ärendet utan omkörning och utan bolag | `lib/customers/canonicalOnboarding.ts:290` | Kö. Ta bort eller leda via nya funktionen |
| 4 | Databasens resolver saknar bolagsparameter | `gridex_resolve_customer_match_review_case` | Kö. Nya funktionen kontrollerar bolaget före anrop |
| 4 | Misslyckad läsning av granskningsärendet ignoreras | `lib/external-contracts/intake.ts:519` | Kö (låg) |
| 4 | Länk från ansökans dubblettkort till "Kontrollera kund" saknas; texten hänvisar till support | `app/admin/website-applications/[id]/page.tsx:326,569` | Kö |
| 8 | Onlinesignering skickar inte signeringsförsökets id till samtycket; bundet till text och erbjudande men inte försök | `lib/customer-contracts/onlineSigning.ts:876-881` | Kö. Lägg till `signatureRequestId` med test |
| 8 | Fullmaktskortet släpper `manualMail` och `documentAuditPage` från svaret | `components/admin/customers/CustomerAuthorizationDocumentsCard.tsx:39-44` | Kö. Historiklistan gör ett extra anrop tills vidare |
| 8 | Relationsrouten läste utan bolagsfilter (skydd på djupet, ingen bevisad läcka) | `app/api/admin/customer-documents/relations/route.ts` | Rättat i delspåret med test |
| 8 | Samtycke kontrollerades inte mot bolag och kund; bara ett samtycke per dag och avtal | `dynamicPriceConsent.ts`, migration | Rättat i delspåret med test |
| 5 | Adminsidan för fullmakter saknar knapp för att skapa eller återställa arkiv; aldrig arkiverade fullmakter ger nu 404 | `app/admin/powers-of-attorney/page.tsx:56` | Kö. Knapp som skickar skäl med POST och visar `X-Poa-Evidence-Status` |
| 5 | Anropare av `ensurePoaPdfArchive` gör `poa_acceptance_identity_uncertain` och `poa_pdf_unsupported_characters` till generiska fel | `customerApplicationLegal.ts:1088,1329`, `customerApplicationOnboarding.ts:593`, `customerApplicationProcess.ts:456`, `tenantSync.ts:1267`, `onlineSigning.ts:467`, `requestMissingFacilityInformationCore.ts:476`, `manualSupplierInformationRequest.ts:179`, `actions.part-2.ts:125` | Kö. Tydliga statusar |
| 5 | Verifierad webbfullmakt blev oläsbar i portalen eftersom bevishashen täckte `signed_at` | `poaDocuments.ts` | Rättat i delspåret (V2-hash) med test |
| 5 | Kan skriva över `document_path` på befintlig fullmakt så gammal arkivsökväg tappas | `app/admin/customers/actions.part-2.ts:107-122` | Ej bekräftat. Förslag: neka när sökväg redan finns |
| 6 | Systemhälsosidan saknar fälten kontrollresultat, beslut och skäl; återköning av manuella rader nekas tills dess | `app/admin/system-health/page.tsx:309` | Kö |
| 6 | Grenen för bolagsmejl sväljer fel i adminloggen | `app/admin/system-health/actions.ts:68-75` | Kö |
| 6 | Databasregeln för leverantörsutskick godtar fortfarande `general`-kontakter | `20261018183448_manual_mail_automatic_application.sql:596-611` | Kö. Framåtmigrering |
| 6 | Beredskapsvyn visar "behöver granskning" som "kan inte användas" | `lib/customers/sitePoaReadiness.server.ts` | Kö |
| 7 | **Blockerar main för delspår 7.** Codex-testet kräver gamla urvalet (nyaste öppna förfrågan på anläggningen, `limit 1`) och fixturens bytesförfrågan saknar avtalskoppling, så startdatum blir avtalets (07-16) i stället för förfrågans (07-15) | `__tests__/ediel-at-z01l-z01lk-supplier-profile.test.ts:144-149,377` | Codex zon. Fixturen ska koppla förfrågan till avtalet och frågeformen uppdateras; Z01-byggaren ska respektera `selectionReady` |
| 2v | Signerade avtals-PDF:er ersätter tecken utanför Latin-1 med `?` (Łódź blir fel) | `lib/customer-contracts/agreementPdf.ts:139` | Kö. Samma Noto Sans-lösning; ägs av spåret för ånger och tidig start just nu |
| 2v | "Lämna ut kopia" är ett vanligt GET-formulär; ett nekande visar rå JSON | Dokumentkortet | Kö. Klienthanterad felvisning |
| 2v | Typsnittsfilen läses från `assets/`; driftsättningen kan behöva `outputFileTracingIncludes` | `next.config.ts` | Kontrolleras vid förhandsdriftsättning |
| 2v | **Leveransstart hålls inte tillbaka** till efter ångerfristen utan begäran om tidig start. PDF och sida säger redan att start sker tidigast efter fristen | `lib/customer-portal/supplierSwitchOrchestration.ts`, Z03 i `lib/ediel` | Kö. Orkestreringen kan rättas här; Z03 är Codex zon |
| 2v | Personalens ångerregistrering får nytt fel `contract_withdrawal_case_already_open` utan vänligt meddelande | `app/admin/customers/[id]/actions.part-4.ts` | Klart (meddelande med ärendets adress) |
| 2v | Webbens signering saknar kryssruta för tidig start | Webbflödet | Kö |
| 2v | Bekräftelsemejl visar `signed_at` som rå ISO-tid; personalmenyn säger fortfarande "Signera avtal" | Mejlmallar, `layout.tsx:67` | Tiden klar (svensk tid i alla mejl). Menytexten väntar: öppna PR #1174 skriver om samma rad |
| 2v | Beredskapsvyn visar kundövergripande fullmakt som ej klar för anläggningsuppgifter | `lib/customers/sitePoaReadiness.server.ts` (`poaCoversFacility`) | Klart. Nyaste giltiga vinner |
| 2v | Fullmaktslänk: ingen schemalagd omkörning av arkiv/bekräftelse; bytesjobb som väntar på fullmakt köas inte om vid godkännande | `lib/customers/poaSigningLink.ts` | Klart. Schema varje timme (minut 23), `CRON_SECRET` som övriga schemajobb |
| 3v | Länksidan kör om arkiv och bekräftelse vid varje visning av godkänd länk (idempotent men onödigt) | `app/fullmakt/*` | Kö |
| 3v | Platsens processkontext utan avtal låter en nyare återkallad fullmakt avsluta kedjan; beredskapsvyn väljer nyaste användbara | `customerSiteProcessContext.ts` | Kö (en skrivare, samordnas med AVT-102) |
| 3v | Leverantörsbytets beredskap kontrollerar inte fryst godkännande som pekar på annan anläggning | `sitePoaReadiness.server.ts` | Kö |
| 3v | "Giltig fullmakt finns"-kontrollen för länken (TS och SQL) räknar bara platsbunden fullmakt | `poaSigningLinkAdmin`, SQL | Beslut 2026-12-19: ja, om fullmakten är giltig för samma bolag och kund. Görs av agenten för giltighetsval (samma filer) |
| 3v | Upplåsning av köade jobb stänger inte `customer_blockers`-rader (kräver personalaktör) | `poaSigningLinkUnblock.ts` | Kö |
| 3v | Sen ånger från kund utan e-post lämnar ingen logg som personal ser | `portalWithdrawal.ts` | Kö |
| 3v | Ny mall `withdrawal.portal_late_notice` visas som saknad valfri mall tills mallarna sätts om per bolag | Automationsberedskap | Kö |
| 3v | #1505 röd: genererade typer och schema saknas för migrationen; #1513 röd i ren migreringskörning, orsak okänd (loggen ligger i en GitHub-artefakt som nätverket stoppar) | Se `quality/customer-intake-ui-20261215/d11-ci-felorsak-20261219.md` | Väntar: typinsamling hos Codex/leveransägaren, eller tillgång till artefakter |
| 3v | Spärren för direkta databasanrop med servicerollen: 2346 mot baslinjen 2336. Våra nya filer har lagt till anrop. Måste flyttas till de bolagsfiltrerade hjälparna före main | `scripts/check-service-role-tenant-ratchet.cjs` | Kö, före PR |
| 3v | Rabatt per kund på manuellt avtal når aldrig fakturan (rabatten saknas i de frysta prisraderna) | `lib/customer-contracts/db.ts` `prepareManualCanonicalBinding` | Bekräftat. Ägarfråga: hur många månader gäller rabatten (formuläret saknar fält) |
| 3v | Kampanjfälten (namn, kod, version) påverkar inget pris men formuläret säger att faktureringen använder dem | `ContractForms.tsx` | Bekräftat. Ägarfråga: koppla till rabatt eller märka som referens |
| 3v | Fakturaavgift är nu alltid 0 kr för el (9 kap. 27 § ellagen (1997:857)); beslutet "högsta fakturaavgiften på samlingsfaktura" blir därmed 0 kr. Förvaltningsavgift för portfölj per faktura är tillåten | `lib/pricing/electricityInvoiceFee.ts` | Ägaren informeras |
| 3v | Manuellt avtal på kundkortet och kundregistreringen tar emot fakturaavgift vid sparning (stoppas först vid prissättning) | Kundkort, kundregistrering | Kö (filer i Codex-PR #1522/#1489) |
| 3v | Krock med Codex öppna PR: `frozenPriceDisplay.ts` (#1537), `adminPathAccess.ts` (#1565), `customer-legal-flow-wiring.test.ts` (#1567) | — | Löses vid sammanslagning, den som mergar sist |
| 3v | Fullmakt med framtida startdag låser inte upp köade byten på startdagen (ingen ny kontroll schemaläggs) | `poaSigningLinkUnblock.ts` | Kö |
| 3v | Bolag som redan sparat mallen `poa.signing_link_confirmation` behåller texten "gäller i 12 månader" | Mejlmallar per bolag | Kö |
| 3v | Signering efter vald slutdag visar det allmänna felet "inte signerat" på avtalssidan | `app/sign/contract/[token]` | Kö |
| 3v | Z03: portalens ögonblicksbild kan gå förbi startspärren; `prepareAndQueueEdielZ03` kör inte spärren; `edielAutomation.ts:193` släpper igenom när id saknas | Codex område | Frågat i #840 |
| 3v | Webbens prisuppgift visar marknadens tidigaste start (idag + 14) men konsument utan tidig start får signering + 15 dagar eller senare | `app/api/v1/website/quote/route.ts` | Kö |
| 3v | H20 rest: `app/admin/contracts/actions.ts` och `lib/contracts/permissions.ts` (öppna Codex-PR) använder fortfarande valt bolag; databasens `gridex_contract_actor_has_permission` är inte bolagsbunden | Avtalsbehörighet | Kö (efter #1489/#1522), migration behövs |
| 3v | H36 F012: dokumentrelationernas route släpper in med bara `poa.read` och visar revisionslogg. Ingen standardroll har det utan kundläsrätt | Dokumentrelationer | Latent, kö |
| 3v | H36 F013: kundportalens läs- och fakturakonton kan skicka in kompletteringar (rollen kontrolleras inte) | `submitPortalCompletionAction`, `gridex_submit_portal_completion_v1` | Bekräftat, låst av #1489/#1522 |
| 3v | H53 fel juridiklänk, H63 och H65 resten | Bolagssidan, fakturasidor, kundåtgärder | Låsta av öppna PR. Fria filer i H65 återstår (cis, outbound, profil, webhooks m.fl.) |
| 4v | FK-13 U3 blockerad: datumkontrollen i `lib/ediel/flows/utiltsSupplierRequest.ts:91-93` (Codex) kräver UTC-datum; producenterna kan inte ändras ensamma | Codex område | Fråga till Codex |
| 4v | Codex #1002 är ersatt: idén finns redan på main (`segmentBounds`). Förslag: stäng | #1002 | Fråga till Codex |
| 4v | Ingen databasgaranti att ett mätvärde bara finns i ett fakturerat underlag (FK-09 skyddar bara vid månadsgräns i motorn) | Underlag, databas | Kö (migration hos databasproducenten) |
| 4v | Mätare med både brutto- och nettoförbrukning kan faktureras dubbelt | Underlag | Kö |
| 4v | Månadsfält för manuell rabatt i `ContractForms.tsx` och kampanjtexten i formulären saknas (filer låsta av Codex #1489/#1522/#1537); manuell rabatt nekas med tydligt besked tills dess | Kundkortets avtalsformulär | Kö efter Codex-PR |
| 4v | Förvaltningsavgift per faktura dras en gång per anläggning på samlingsfaktura | Prismotor | Kö |
| 4v | P7: avstämning efter kapad rabatt hämtar inte sparade rader (beror på FK-03) | Underlag, pris | Efter FK-03 |
| 4v | PDF-notisen säger "12 månader från godkännandet" utan slutdatumregeln | `lib/email/fullmaktPdf.ts` | Kö (text) |
| 4v | Kanalkoder för papper och e-faktura saknas i repot; Capway-anslutningen behöver `channel_codes.paper` och `channel_codes.e_invoice`, annars stoppas fakturan före utskick | Capway-inställningar | Ägaren: ange koderna från Capway |
| 4v | F-skatt har ingen kolumn; skickas bara när anslutningen har `seller_f_tax_approved: true` | Bolagsuppgifter | Klart: `companies.f_tax_approved`, anslutningen bara reserv |
| 4v | Faktura med avdragen kreditnota: `amount_inc_vat` visar fakturans egen summa; betalningsmatchning och portalen visar inte avdraget | Fakturor, portal | Kö |
| 4v | Kreditnotor som dragits på en faktura som sedan makuleras släpps inte tillbaka | Capway-kreditering | Kö |
| 4v | Kreditavdrag på försäljningsvägen och i fakturafilen saknas | Capway sale, fakturafil | Kö |
| 4v | Leveransberedskapen använder äldre ordning (kontakt-e-post som reserv) medan utskicket aldrig gör det | `effectiveInvoiceDelivery.ts` | Ägarfråga |
| 5v | Ny sida saknas i sökvägsregistret; testet `role-contract/pathRegistry` är rött tills raden `'/admin/company-settings/avsandare-och-f-skatt': key('company.settings')` läggs in | `lib/admin/adminPathAccess.ts` | Låst av Codex #1565. Läggs in före PR |
| 5v | Bolagssidorna länkar inte till nya sidan för avsändare och F-skatt | `app/admin/companies/[id]/page.tsx`, `app/admin/company-settings/page.tsx` | Låsta av #1537/#1489/#1522 |
| 5v | Juridiska och kritiska mejl utan verifierad domän blockeras i stället för att gå från plattformens avsändare (gäller även sen-ånger-mejlet) | E-postutskick | Ägarfråga |
| 5v | Plattformsadminens avsändarformulär (`email-actions.ts`) kan fortfarande sätta valfri avsändare; nekas först vid verifiering och i databasen | `companies/[id]` | Ägarfråga: begränsa eller ersätt med nya sidan |
| 5v | Domäner som redan delas mellan bolag i produktion får fel vid nästa verifiering | Databas | Läsfråga före driftsättning |
| 5v | Raderingen lämnar `contract_publications` utan versioner, prisregler utan erbjudande och rader i felregister som pekar på raderade id | Katalog | Noteras; funktionen redovisar antalen |
| 6v | ops-dev saknar migrationen `20261029105939` (osignerade prisrevisioner) trots att den finns på main | ops-dev | Drift. Kontrolleras före nästa driftsättning |
| 6v | Original från Capway visar hela beloppet att betala medan portalen drar av krediten på originalet; risk att krediten syns två gånger | Portal, Capway | Beslut 2026-12-19: originalet visar hela beloppet; krediten syns för kunden bara på nästa faktura; personalen ser kommande kredit på kundkortet. Agent startad |
| 6v | Kreditering i stället för makulering släpper inte avdrag; samma kredit kan ges två gånger | Kreditnotor | Beslut 2026-12-19: kreditering begränsas till beloppet att betala. Agent startad |
| 6v | Portalens fakturasida visar hela beloppet som "Att betala" | `app/(portal-detail)/portal/fakturor/[id]/page.tsx` | Låst av #1522/#1489 |
| 6v | Go-live-kontrollen räknar saknad verifierad avsändare som blockering | `lib/ediel/platformGoLive.ts` | Codex zon. Bör bli varning |
| 6v | Bolagskortets avsändarformulär och text om blockerade juridiska mejl | `app/admin/companies/[id]/page.tsx` | Låst. Ersätts med länk till nya sidan |
| 6v | Prissnapshot som slutar på avtalets slutdag stoppar dagarna fram till marknadens slutdag | Prismotor | Beslut 2026-12-19: fakturera till marknadens slutdag men aldrig efter avtalets slut. Agent startad |
| 7v | Avtal som avslutats av annat skäl än upphörd leverans (t.ex. flytt) förlängs inte till marknadens slutdag | Fakturering | Beslut 2026-12-19: stämmer |
| 7v | Tillsvidareavtal utan slutdatum förlängdes inte efter leveransens slutdag | Fakturering | Beslut 2026-12-19: faktureras enligt uppsägningstid eller till bekräftat upphörande. Agent startad, inklusive allt som påverkas (pris, slutfaktura, texter) |
| 8v | Kundens API: `remaining_amount` betyder nu fakturans eget belopp att betala; OpenAPI och API-dokumentet säger "totalt minus krediterat" | `docs/openapi/customer-portal-v1.json` | Kräver ny dokumentversion |
| 8v | Kreditnota på faktura som inte gått via Capway dras aldrig av; personalkortet visar "Dras inte av automatiskt" | Kredit | Ägarfråga |
| 8v | Kontrollen för mätvärden stoppar dagar efter leveransens slutdag, så förlängningen till marknadens slut faktureras aldrig | `meterValueBillingMatcher.ts`, `billingGate.ts` | Agent rättar |
| 9v | AVT-075–084 och systemhälsans fält fanns redan (delspår 6). Nytt: tydliga statusar när fullmaktens arkiv inte kan skapas i manuella mejl; ärlig logg vid återköning som ångras | Manuella mejl | Klart, sammanslaget |
| 9v | Övriga anropare av `ensurePoaPdfArchive` gör fortfarande om identitets- och teckenfel till allmänna fel (kan återanvända `poaArchiveFailureIssue`) | `customerApplicationLegal.ts`, `customerApplicationOnboarding.ts`, `customerApplicationProcess.ts`, `tenantSync.ts`, `onlineSigning.ts`, `actions.part-2.ts`, `poaSigningLink.ts` | Skickat till fullmakts- och avtalsagenterna |
| 9v | Manuella mejl till nätägare och leverantör går från bolagets bevakade brevlåda (svar läses där), inte bolagets kundavsändare | Manuella mejl | Ägarfråga |
| 10v | Paket för låsta filer klart: 9 ändringar i `ui-paket/` (avsändarsidans sökväg, bolagskortets avsändarlänk, bolagsinställningar, portalens fakturabelopp, "Teckna elavtal", fakturaavgiften bort ur formulären, rabattens månader och kampanjtext, "Kontrollera kund", kommande kredit på kundkortet). Varje ändring finns mot grenen och mot respektive Codex-PR. Alla 9 går att lägga in; 84 testfiler gröna och typkontroller gröna med alla inlagda | `quality/audits/samlad-atgardsplan-20261219/ui-paket/README.md` | Läggs in när respektive PR är sammanslagen |
| 10v | Stavfel "Platformens" | `app/admin/companies/[id]/TenantPlatformControls.tsx:608` | Kö (låg) |
| 10v | Prissidan nämner "kr/faktura" som exempel på enhet | `app/admin/pricing/page.tsx:145` | Kö (låg), avtalsagenten |
| 11v | `SIGNATURE_EVIDENCE_SECRET` (minst 32 tecken) måste finnas i alla miljöer före driftsättning; annars nekas onlinesignering och identitetsbekräftelse | Driftsättning | Före main |
| 11v | Avtalsbehörigheten kräver nu behörighet i rätt bolag; kontrollera roller i staging som förlitat sig på annat bolags behörighet. `contracts.close` saknas i `lib/rbac/catalog.ts` | Roller | Kontrolleras före main |
| 11v | Faktureringskonton i portalen kan inte längre skicka kompletteringar (bara kontoägaren) | Portal | Ägarfråga |
| 11v | 6B enligt planen: rå IP för avtalet, personnummer i avtalets identitetssnapshot, maskerat personnummer med "Stämmer inte" på signeringssidan (låst) | `onlineSigning.ts`, SQL för signering | Klart 2026-12-19; sidan som patch 11 |
| 11v | AVT-017–019/058, 021, 073, 094, webbens kryssruta för tidig start som bevis | Pris, mejlmallar, signeringssida | Låsta filer eller kräver schemaändring och ny API-version; kö |
| 11v | `underlayEngine.ts` ändrad trots att den ingår i Codex #1567 (olika rader) | Fakturering | Kräver överlämning före main |
| 12v | audit19-pinnen för onboardingfunktionen måste uppdateras till `75bbd130…` (migration `20261231451000`); kräver DB05-ägarens scope. Andra 20261219-migrationer kan lägga till oregistrerade skrivare till `audit_logs` | Revision | Före main |
| 12v | Kvarvarande anrop av anläggningskontrollen utan avtal (`infoRequests.ts`, kundkortets åtgärder, `tenantSync.ts`, profiluppdatering, `supplierSwitchOrchestration.ts`, `automation.part-2/3.ts`) beter sig som tidigare | Kundautomation | Delvis klart 2026-12-19; resten saknar avtalsuppgift eller kräver UI-beslut |
| 12v | Före driftsättning: kör dubblettrapporterna (`scripts/customer-identity-readonly-report.sh`) före `20261231451000`/`20261231452000`; ägaren beslutar om sammanslagning av dubbletter. Tomma externa id undantas från unikhetskravet (ägarbeslut 2026-12-19: ja; redan byggt i `20261231452000`) | Drift | Ägarfråga |
| 13v | Låsta filer för fullmaktsgiltighet: `autoSendSigningLink.ts` (`poaValidity`), `customers/actions.part-2.ts` (giltighet från formuläret, `poaArchiveFailureIssue`), `CustomerIntakeForm.tsx` (`PoaValidityFields`); kundens återkallelse saknar plats i portalen | Fullmakt, UI | Patch när Codex-PR mergas |
| 13v | AVT-072 krockar med Ediel-beslut D6-Z03-FULLMAKT (nyare väntande rad blockerar äldre fullmakt); AVT-067 och AVT-026 (vad varje syfte tillåter mot varje mottagare); AVT-028 rest (mall vars text anger annan giltighet) | Fullmakt | Ägarbeslut |
| 13v | AVT-069, 070, 074 (originalversioner, utdrag per mottagare, verifierbart utdrag) | Fullmakt | Designarbete, kö |
| 13v | "Ånger återkallar fullmakt" kräver låst `portalWithdrawal.ts` och steg 6 (#1536); kan anropa `gridex_revoke_power_of_attorney_v1` | Ånger | Codex |
| 13v | Webbens och portalens API-dokumentation: `validity`, `valid_from`/`valid_until`, 409 `POWER_OF_ATTORNEY_REFERENCE_CONFLICT`/`_IMMUTABLE` och arkivfelskoder | API | Läggs i dokumentversion 2026-12-19.1 |
| 14v | 6B-frågor: ska avtal utan fullmakt neka saknad IP (nu tillåtet); ska produktion utan `VERCEL_ENV` kräva hemligheten; ska "Stämmer inte" sätta avtalet till `signature_failed` (nu väntande) | Signering | Ägarfrågor |
| 14v | `two-tenant-matrix-manifest.test.ts` ändrad (radnummer för INV-11, PAR-01, PAR-03) men finns i Codex #1489/#1522 (andra rader) | Tester | Kräver överlämning före main |
| 14v | Kundportalens sync tar `valid_from`/`valid_to`, inte `validity`; ska sync-API:t ta emot `validity`? | API | Klart 2026-12-19 |
| 15v | Synken utan vald giltighet tar `valid_from` från datumdelen i `accepted_at` i stället för Stockholmsdagen | Fullmakt, synk | Klart 2026-12-19 |
| 15v | En vald period som redan har gått ut lagras som utgången fullmakt i stället för att nekas (webb, partner, synk) | API | Klart 2026-12-19 |
| 16v | Webbens fullmaktsomfattning sätter `valid_from` men inte `valid_to` (`customerApplicationLegal.ts` ~1600) | Fullmakt, webb | Klart 2026-12-19 |
| 16v | Partnerfullmakter saknar signerat underlag och får därför inga informationsrättigheter; ska de få byte plus information? Ska dokumenten nämna mätvärden när anläggningsuppslag ingår? Ska `ONLINE_POA_TERMS_VERSION` höjas när patch 12 läggs på? | Fullmakt | Ägarbeslut 2026-12-19: partner får byte och information; mätvärden nämns. Agent |
| 17v | Möjligen samma datumfel i avtalsfunktioner (`v_contract.starts_at::date`, schema.sql ~96727/97039) | Avtal | Granskat 2026-12-19; sju rättade, se logg |
| 18v | Ediel-låsta datumfel: `gridex_archive_contract_product` och `gridex_publish_contract_channel` (UTC-dag; API/partnerkanal stänger vid början av sista dagen); `gridex_sync_public_offer_to_canonical` och `gridex_ensure_internal_contract_publication` öppnar webbkanaler vid UTC-midnatt | Avtal, Ediel | Codex (audit19-pinnen) |
| 18v | Övriga UTC-datum: `lib/external-contracts/intake.ts:253`, `gridex_submit_customer_move_out_v1`, `gridex_portal_relationship_state_v1` (avtalet räknas som avslutat på sin egen sista dag) | Avtal, portal | Klart 2026-12-19 |
| 19v | UTC-datum kvar utanför kundflöden: GDPR-funktioner (personalens datum, referenser), personnummer med 10 siffror född i dag strax efter midnatt, interna perioder i `batch2b/2cAutomation.ts`, personalsidor i `app/admin/gdpr`, `app/admin/page.tsx`, kundkortets del 4; audit19-låsta: `gridex_onboard_customer_graph_quote_commit_v2`, raderings- och gallringsfunktioner | GDPR, intern | Klart 2026-12-20 utom audit19-låsta (Codex) och patch 19 |
| 19v | Portalens 90 dagars respit räknas från början av avtalets sista dag (ankaret behölls så befintliga avisering matchar) | Portal | Ägarfråga, låg |
| 20v | `two-tenant-matrix-manifest` röd på grenen tills `ui-paket/13` läggs på (fixturen låst av #1489/#1522) | Tester | Före main |
| 20v | Ska partnerns flyttfullmakt ge informationsrättigheter (nu inga)? `customerSiteProcessContext.poaAllowsOperation` räknar inte anläggningsuppslag som mätvärden; fullmakt med tom lista kan fyllas i senare (`20261231110000`) | Fullmakt | Klart 2026-12-19 |
| 21v | Flytt: manuella nätägarsvar under flyttfullmakt går till manuell hantering (`gridex_manual_reply_poa_current_v1`, inkommande e-post, Codex); portalens `publicDto` visar inga omfattningar för flytt; partner ska informeras om att MOVE_OUT med anläggningsuppslag nu ger 201; manuell uppladdning bör kontrollera postad omfattningslista | Fullmakt | Codex / kö |
| 22v | Befintliga förnybara avtal har bindningsslut som sista dag; datarättning kräver torrkörning och ägarens godkännande. Ska bindning sluta samma datum eller dagen före (som fullmakten)? Avtalsmallar har bara uppsägning i månader (`app/admin/contracts/actions.ts` låst #1544) | Avtal | Ägarfrågor |
| 22v | Sammanfattningen skickas efter signering (före signering kräver ändrad inbjudningsfunktion); vyn `gridex_tenant_email_dispatch_readiness_v` saknar de två nya mejlen; avtal som väntar på bekräftelse kan få PDF två gånger vid driftsättning | Mejl | Ägarfråga / kö |
| 23v | AVT-070: ska nätägare och nuvarande leverantör få utdraget i stället för hela fullmakten, eller båda? Blockerare utan anläggning stängs bara om kunden saknar annan öppen anläggning. Rubriktexter för informationsuppdrag bör flyttas till `poaPurposes.ts`; anropare skickar ännu inte uppdragstyp | Fullmakt | Ägarfråga / kö |
| 24v | Kreditavdrag på Capways försäljningsväg (kräver Capways besked) och i Nordfin-filer; beslut B5 (blandad månadsfil) och B6 (numrering); kopian visar säljarens nuvarande registrering, inte den vid utfärdandet; motorns hantering av `billing_meter_value_already_billed` ligger i `underlayEngine.ts` (#1567); ingen PDF-kopia för kreditnotor än; reservation finns kvar om en stoppad fil aldrig skapas om | Faktura | Ägarbeslut 2026-12-20: alla krediter dras; agent. Övrigt kö/Codex |
| 25v | Publika erbjudandet visar inte riskinformationen i förväg; markdownguiderna för API saknar fälten; fullmaktens täckning använder inte den vid signering frysta anläggningen; ska kvartsavräkning utan dynamisk avtalstyp kräva samtycke; ska äldre härledda referenser bytas i en senare version | API | Kö / ägarfrågor |
| 26v | Fråga till Capway: får en köpbar faktura (`purchasable: true`) bära negativa kreditrader så att beloppet blir det reducerade (även 0 kr), köper `Purchase` till det beloppet, och vilken status ges vid avslag? Fråga till Nordfin: godtas negativa kreditrader i `InvoiceSpecification` med `RemainingAmount` som belopp att betala? Ska original som Capway markerat krediterat räknas? | Faktura | Externa frågor / ägarfråga |
| 27v | Kundtexterna säger inte att fullmakten och signeringsbeviset (med IP-adress) skickas till nätägaren. Förslag efter "… som bevis." i `fullmaktTerms.ts`, avtalssigneringssidan (låst #1489/#1522), fullmaktens PDF och integritetspolicyn: "Fullmakten skickas i sin helhet till din nätägare tillsammans med signeringsbeviset (tidpunkt, signeringsmetod, ditt namn, maskerat personnummer, IP-adress och dokumentets kontrollsumma), så att nätägaren kan kontrollera att vi har rätt att företräda dig." Ändrad villkorstext kan ändra villkorshashen | Fullmakt, GDPR | Ägarfråga |
| 28v | Följdfrågor: påminnelser till nätägaren utan bilaga (AVT-077); `accepted_ip_hash` är vanlig SHA-256 av IP:n; arkiverad PDF visar fullt personnummer (6B); fullmaktens hash i Z01 (Ediel, Codex). Kreditavdrag: ångra tillåts efter släppt avdrag, orsak vid ångra frivillig, texten "…eller krediterades hos fakturaleverantören" för ej skickad; migration 690000 före koden | Fullmakt, Faktura | Ägarbeslut 2026-12-20: (1) påminnelser bifogar hela fullmakten, klart (migration `20261231720000`; AVT-077 gäller nu: första utskick och varje påminnelse/eskalering till nätägaren har exakt en bilaga, fullmakten från första utskicket); (2) lagrad `accepted_ip_hash` visas bredvid rå IP, redan gjort; (3) fullt personnummer i arkiverad PDF till nätägaren godtas, ingen ändring; (4) ångra efter släppt avdrag är tillåtet, nuvarande beteende behålls. Z01-hash och övriga kreditfrågor kvar |
| 29v | Bindning: undertecknat tidsbestämt avtals `ends_at` fryses av Ediels bevarandelås (`record_c40a…_guard_v1`, Codex) och följer inte en senare bekräftad start; uppsägningskvitto före bekräftad start behåller planerat slut; importerade avtal får nya regeln; `lifecycle.ts` har egen startregel; `invoiceFileExport.ts` efter schemaregenerering | Avtal | Codex / ägarfråga |
| 30v | Rester: webbens anropare (`customerApplicationLegal.ts:364` låst, `publicContracts.part-1.ts:233`) bör skicka uppdraget; manuell uppladdning sparar `scope: supplier_switch` även för enbart flytt; egen pakettext för flyttfullmakt? (ägarfråga); schema.sql och genererade typer för vyn (Codex); fem regressionsskript röda sedan tidigare (`gridex-batch-6/7/8-1`, `website-application-idempotency-hardening`, `release-openapi-2026-10-04.1`) | Fullmakt, API | Kö / ägarfråga |
| 31v | Kvartspris: ska alla avtal ha samtycket (risktexten passar inte fast/månad)? Portfölj och avtal som bara mäts per kvart? Sparade mejlmallar utan `{{legal_versions_summary}}` visar inte samtycket; partnerns 422 saknar risktext och `/contracts` finns inte i partnerns publika OpenAPI | Pris, API | Ägarbeslut 2026-12-20: särskilt samtycke bara för dynamiskt pris (kvart, och timme som strängare), enligt elmarknadslagen (2026:1281) 12 kap. 24 § från 2027-01-01. Fast pris: informationen om möjligheter, kostnader och risker (12 kap. 23 §) finns redan i bolagets fastprisvillkor och förhandsinformation som godkänns före signering och står i PDF:en; ingen ändring. Rörligt månadspris: inget särskilt krav. Mejlmallar och partner-OpenAPI kvar |
| 32v | Påminnelse nekas om arkivet genererats om efter första utskicket (annan sha256). Ska den nyare arkivversionen godtas? Påminnelser till nuvarande leverantör har fortfarande ingen bilaga. Fyra regressionsskript (`gridex-facility-missing-path-hardening`, `gridex-manual-grid-owner-information-request`, `gridex-manual-grid-owner-live-fixes`, `gridex-website-api-power-of-attorney`) röda redan före ändringen | Fullmakt | Ägarfråga / kö |
| 33v | Avtalsmallar: ~~bolagsinställningarna saknar skrivare och UI~~ (klart: `20261231750000` och avsnittet Avtalsinställningar i mallredigeraren); ~~100 % förvaltade portföljavtal saknar mall~~ (klart: `portfoljpris`, `20261231780000`); kvar: schema.sql och genererade typer bakom nya kolumner och den utökade produktlistan (Codex); mix med tre delar saknar mall | Avtal | Codex / ägaren |
| 34v | Portföljpris och övriga mallar, ägarfrågor: (1) efter tidsbestämd period övergång till Rörligt månadspris (används nu) eller fortsatt Portföljpris tills vidare? (2) två månaders avisering till företagskunder eller lagens minimum? (3) publicera portföljpriset per period utöver fakturan? (4) **12 kap. 14 § 1 kräver elleverantörens telefonnummer i avtalet** – mallarna visar telefonraden bara när numret finns (ägarbeslut 6.4), så avtal utan nummer saknar en obligatorisk uppgift tills numret läggs in | Avtal | Ägaren |
