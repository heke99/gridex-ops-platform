# Schemalagda jobb i Gridex

Tiderna i `vercel.json` är UTC. Lägg till en timme på vintern och två på sommaren för svensk tid. Tabellen visar de 37 anropen i `vercel.json`. Inga egna körningar med `pg_cron` är definierade i det incheckade schemat eller migreringarna. Eventuella scheman som satts upp direkt i en driftmiljö ingår inte i kontrollen.

## Vem får veta att ett jobb har uteblivit?

Ett uteblivet anrop lämnar inget HTTP-svar. För Ediels mottagning i drift kontrollerar ett separat jobb när den senaste hämtningen började. För övriga jobb har vi inte hittat någon särskild automatiskt aviserad mottagare för just ett uteblivet anrop i koden. Tabellen anger var följderna kan synas. Där bara en logg, vy eller ett resultat anges behöver driftansvarig själv kontrollera det. Externa larm i driftmiljön är inte verifierade.

Larmmejl för en händelse går i första hand till den registrerade ansvariga när det finns en giltig mottagare, sedan till bolagets driftkontakt och i sista hand till driftens konfigurerade larmadress. Vissa plattformslarm går direkt till larmadressen. Kontrollera även larm utan mottagare och larm som inte har levererats.

| Jobb | När i UTC | Uppgift | Följd vid avbrott | Uppföljning |
| --- | --- | --- | --- | --- |
| `/api/internal/inbound-mail/cron?environment=production` | Varannan minut från minut 00 | Hämtar och fördelar inkommande Ediel i drift. | Filer väntar och svarstiden krymper. | Driftlarm i OPS för utebliven hämtning, fel eller kö. |
| `/api/internal/inbound-mail/cron?environment=test` | Var femte minut från minut 03 | Hämtar post för Edieltest. | Prov och kvittenser försenas. | Inget separat uteblivandelarm för test i schemat. |
| `/api/cron/ediel/drift-alarms?environment=production` | Var tionde minut från minut 06 | Kontrollerar inkorg, köer, kvittenser och kvarhållna ärenden. Rensar driftloggar. | Nya avvikelser och återgångar blir osynliga längre. | OPS visar driftlarmen. Försenad kvittens kan ge larmmejl. |
| `/api/ediel/outbox/process` | Varannan minut från minut 01 | Behandlar Edielutkorgen och tar hand om gamla reservationer. | Meddelanden väntar. Kontrollera leverans före omsändning. | Kölarm i OPS. Osäker leverans kan ge larmmejl. |
| `/api/internal/email/outbox/process` | Var femte minut från minut 02 | Förbereder ångerbekräftelser och går igenom bolagens mejlkö. Är kön längre än 25 brev fortsätter samma körning i upp till två minuter. | Brev och bekräftelser dröjer. | Utkorgens status och körlogg. |
| `/api/internal/manual-email/outbox/process` | Varje minut | Tar hand om manuella nätägarmejl och osäkra leveranser. | Förfrågningar försenas. | Länkad begäran vid osäker leverans. |
| `/api/internal/manual-inbound/cron?environment=production` | Varje minut | Läser svar på manuella nätägarförfrågningar, fem brevlådor åt gången. | Kundärenden kan stå still. | Postlådans status. |
| `/api/cron/pricing/spot-prices` | Varje timme vid minut 15 | Hämtar elområdenas spotpriser, även rättelser. | Prisunderlaget blir gammalt eller ofullständigt. | Importresultat per område. |
| `/api/cron/pricing/spot-settlement` | Dagligen 03.35 | Kontrollerar och låser månadens spotpriser per elområde. | Fakturor som behöver fastställda priser får vänta. | Lista över misslyckade områden i svaret. |
| `/api/cron/ediel/actor-readiness?mode=full` | Dagligen 02.25 | Går igenom certifikat, aktörer och rutter. | Ändrad beredskap syns senare. | Beredskapsvyn och körresultatet. |
| `/api/cron/ediel/actor-readiness?mode=gates` | Varje timme vid minut 17 | Provar bygget och kontrollerar bolag med aktiv Edielprofil. | Senaste självtest och bolagskontroll blir äldre. | Beredskapsvyn. Läs även delresultatet. |
| `/api/cron/ediel/ack-deadlines` | Varje minut | Bevakar kvittensfrister, aktörstest, återtag och vilande områdessvar. | Kortare tid att hinna svara eller rätta. | Ansvarig i OPS. Svarsrisk kan ge larmmejl. |
| `/api/cron/ediel/alarm-mail` | Varje minut | Samlar aktiva larm per bolag och mottagare och hanterar larmkön. | Berörda personer kan sakna mejl trots öppet larm. | Se larmstatus och kö. Själva avbrottet har ingen egen mottagare här. |
| `/api/cron/ediel/crl-refresh` | Varje minut | Förnyar spärrlistor för certifikat. | Giltighetsunderlaget kan bli för gammalt. | Larmadress för de spärrlistefel som ger larmmejl. |
| `/api/cron/ediel/crl-source-proposals` | Dagligen 04.37 | Tar fram förslag till källor för spärrlistor. | Nya källor upptäcks senare. | Körresultat och förslagslista. |
| `/api/cron/ediel/recipient-checks` | Var femte minut från minut 04 | Rättar först de delade nätägarna efter den senast publicerade registerfilen: dubbletter utan Ediel-id pensioneras, gamla kontaktuppgifter ersätts med historik och den vanliga verifieringen körs. Nätägare som stoppats prövas igen när ett giltigt certifikat har kommit, och de som bara har UTILTS i filen öppnas för mätvärden men inte för leverantörsbyte. Kontrollerar sedan nätägarnas certifikat i det publicerade registret, några åt gången och en i taget. Gör inget utan godkänd utfärdare. | Nya nätägare blir klara senare. Redan klara påverkas inte. | Läget på sidan för gemensamma godkännanden. |
| `/api/cron/ediel/recipient-certificate-refresh` | Dagligen 03.49 | Söker uppdateringar av mottagarcertifikat som närmar sig slutdatum. | Fler leveranser kan behöva vänta på giltigt certifikat. | Certifikatvyn och resultat per mottagare. |
| `/api/internal/webhooks/dispatch` | Var femte minut från minut 00 | Fördelar händelser och behandlar väntande webbanrop. | Anslutna system får information senare. | Leveransstatus per anrop. |
| `/api/internal/customer-operations/cron` | Var femte minut från minut 01 | Fortsätter kundansökningar, byten, flyttar och ärenden om saknade svar. | Kundresan försenas och frister kan passera. | Ansvarig i OPS. Vissa svarsrisker ger larmmejl. |
| `/api/internal/system/health` | Dagligen 02.35 | Läser plattformens hälsokontroller. | Fel i köer och data kan upptäckas senare. | Kontrollsvaret visar varningar och stopp. |
| `/api/internal/platform/grid-areas/import/cron` | Var tionde minut från minut 02 | Städar uppslag och fortsätter import av nätområden eller omprövar nätägarkopplingar. | Nya områdesgränser slår igenom senare. | Importhistoriken visar fel och behov av granskning. |
| `/api/cron/billing/monthly` | Var sjätte timme från 00.20 | Förbereder underlag, pris och utkast för föregående månad. | Färre utkast är klara för attest. | Bolagets körresultat och granskningsuppgifter. |
| `/api/cron/billing/invoice-export-retry` | Var femtonde minut från minut 08 | Prövar tillåtna försök igen och följer upp leverantörshändelser. | Misslyckade eller oklara fakturaleveranser står kvar. | Exporthistorik och granskningskö. |
| `/api/cron/billing/invoice-file-reconciliation` | Var tionde minut från minut 04 | Stämmer av tidigare skapade fakturafiler mot perioderna. | Perioden kan stå kvar i vänteläge. | Avstämningsresultat. |
| `/api/cron/billing/invoice-dispatch-period` | Var tionde minut från minut 07 | Stämmer av perioder för fakturautskick. | Periodlåset kan dröja. | Avstämningsresultat. |
| `/api/cron/analytics/daily` | Dagligen 03.45 | Uppdaterar månadsnyckeltal, datakvalitet och översiktslarm. | Översikten blir äldre. | Översikt och resultat per bolag. |
| `/api/cron/analytics/monthly` | Månadens första dag 04.50 | Bygger om månadsförbrukning och nyckeltal. | Månadsanalysen släpar efter. | Resultat per bolag. |
| `/api/cron/forecast/run` | Måndagar 04.05 | Beräknar prognoser för bolag med underlag. | Senaste prognosen blir äldre. | Prognoshistorik per bolag. |
| `/api/cron/metering/deadline` | Dagligen 07.00 och 08.00 | Kontrollerar mätvärden bara vid klockan 09 svensk tid. | Saknade serier kan upptäckas senare. Den andra tiden är ingen reservkörning. | Mätvärdeskontroll och resultat per bolag. |
| `/api/cron/data-quality/scan` | Dagligen 03.25 | Söker datakvalitetsfel och följer upp mätvärden och medgivanden. | Avvikelser syns senare. | Bolagets avvikelselista. |
| `/api/cron/reconciliation/daily` | Dagligen 05.10 | Jämför avtal, byten, underlag och export med registrerade förlopp. | Oförenliga uppgifter kan bli kvar. | Avstämningsresultat och fynd. |
| `/api/cron/reconciliation/end-to-end` | Dagligen 05.30 | Kontrollerar sammanhanget genom hela kundflödet. | Nya och lösta fynd syns senare. | Öppna avstämningsfynd. |
| `/api/cron/gdpr/customer-data-purge` | Dagligen 01.40 | Om funktionen är aktiverad prövas gallring av kunddata och filer. | Gallringsbara poster kan ligga kvar längre. | Körlogg och resultat per bolag. |
| `/api/cron/gdpr/ai-retention` | Dagligen 01.45 | Prövar vilka AI-importer som kan gallras. | Berörda uppgifter kan ligga kvar längre. | Resultatet visar misslyckade bolag. |
| `/api/cron/gdpr/portal-retention` | Dagligen 01.50 | Prövar portalåtkomst, gallring och tillhörande meddelanden när funktionen är aktiv. | Avslut och gallring kan dröja. | Körlogg och resultat per bolag. |
| `/api/cron/maintenance/test-customer-wipe-storage` | Dagligen 03.20 | Fortsätter lagringsrensning efter borttag av testkunder. | Filer kan ligga kvar längre. | Jobbets resultat och lagringskö. |
| `/api/internal/tenant-provisioning/cron` | Var tionde minut från minut 07 | Hämtar väntande jobb för att sätta upp bolag. | Nya bolag kan få vänta längre. | Status för respektive etableringsjobb. |

## Vad återstartsprovet visar

Provet `r4456-cron-restart.test.ts` läser schemat och anropar varje jobb fyra gånger. Först försvinner svaret efter första eller andra databasanropet. De återstående databasförsöken i det anropet misslyckas också. Efter att ett eventuellt körlås har löpt ut startar två anrop samtidigt. Sist körs jobbet en gång till. Tre syntetiska bolag delar en lokal databas. PGlite kör en SQL-sats åt gången medan anropen till jobben överlappar.

- Nätområdesimporten har en pågående import med en gemensam fortsättningspunkt. Ett samtidigt anrop får HTTP 409. Detsamma gäller de båda avstämningarna, kundgallring, portalgallring och städning av provkundsfiler.
- Ett tidigare avbrott i varje utkorg per bolag ger nio osäkra leveranser. Kontrollera leveransen innan något skickas om. Hälsokontrollen svarar med HTTP 503 för de tre osäkra Ediel-leveranserna. Provets larm samlas i ett mejl per bolag hos den lokala ersättningen för mejltjänsten.
- Alla fyra elområden får 2 880 kvartar vardera för november. Den avbrutna månadskörningen får en hänvisning till sin ersättare. Samtliga tre bolag slutför förberedelsen. Det finns inga fakturerbara underlag i detta prov. Inga fakturor utfärdas. Upprepade prognoser får var sin körhistorik.
- Varje bolag har två olika öppna datakvalitetsfel efter alla körningar. Inga dubbla uppgifter skapas.

Provets adresser, prisdata och områdesdata är syntetiska. Hämtning av riktiga filer, postlådor, certifikat och externa leveranser ingår inte. Vissa köer är tomma. Gallringsjobben körs med provinställningar. Självprovet för aktivering saknar leveranskvittot från ett verkligt bygge och ger därför inget klartecken.

## Kvittenser vid stor volym

Mejlhämtningen startar varje jämn minut och utkorgen minuten efter. En fil som kommer mellan två hämtningar får normalt sin CONTRL inom tre minuter.

**Två körningar samtidigt.** En hämtning håller brevlådan och förlänger sin tid medan den läser. Dör den släpps brevlådan efter två minuter. En sorteringsuppgift som en död körning höll tas om efter sex minuter. Ingen körning lever längre än fem minuter, så två körningar arbetar aldrig med samma uppgift. Ett svar läggs i kön en gång per fil. Varje meddelande i utkorgen tas av en körning, och en rad från en död körning prövas igen efter tio minuter.

**Ordning.** Kvittenser går före egna affärsmeddelanden. CONTRL går före APERAK och UTILTS-ERR för samma fil. Bolagen turas om, oavsett hur mycket vart och ett har i kön. Egna affärsmeddelanden från ett bolag till samma motpart går alltid i den ordning de skapades. Väntar ett av dem så väntar de senare till samma motpart.

**Övriga meddelanden.** Varje körning börjar med att köa CONTRL för de hämtade E66-filerna. Sedan besvaras PRODAT, APERAK och övriga UTILTS för alla bolag, och sist arbetar körningen vidare med E66-filerna. En lång kö av E66 hos ett bolag försenar därför inte andra bolags svar. Övriga meddelanden får tid till 150 sekunder in i körningen, eller minst 40 sekunder om hämtningen drog ut på tiden, men aldrig efter 200 sekunder. E66 får resten.

Det som tiden inte räcker till står i en väntelista och tas i nästa körning, inte efter en växande väntetid. Bolagen turas om och tidsbrist räknas inte som ett försök. Ett meddelande som har avbrutit fem körningar lämnar listan och hämtas då igen genom brevlådans vanliga omtag.

**E66.** Varje varv behandlar en fil per bolag. Varven fortsätter tills inget är kvar eller tills 200 sekunder har gått. Ett bolag kan alltså få många filer klara i samma körning.

**Stora filer.** En fil arbetar högst omkring 20 sekunder per varv när den väl är sparad. Sedan lämnar den plats åt nästa fil och fortsätter i nästa varv eller nästa körning. Inget görs om. Sparandet av hela filen sker i ett steg. Serierna prövas mot filen innan databasens gemensamma lås tas. Bara själva sparandet görs under låset, och där väntar inloggning, kvittenser och andra bolags filer. Ett sparande görs åt gången. Får det inte plats inom 15 sekunder försöker filen igen i nästa körning, och det räknas inte som ett fel på filen. Tar sparandet längre än 45 sekunder sparas inget, och filen blir ett ärende med svarstiden. Ingen ny fil påbörjas senare än 220 sekunder in i körningen. Högst 1 MB och 999 serier läses, som i UTILTS-anvisningen 25-A-5 avsnitt 3.6.20.

Uppmätt lokalt i PostgreSQL 17 på en hårt belastad dator med fyra kärnor. Det är inte uppmätt i drift. En fil som arbetar längre än två minuter per körning gör att nästa hämtning börjar fyra minuter efter den förra. Sista kolumnen räknar med det, men inte med väntan på andra filer.

| Innehåll | Filstorlek | Arbetstid | Körningar | Alla svar klara efter |
| --- | --- | --- | --- | --- |
| 500 serier, 24 timvärden | 861 kB | 19 minuter | 6 | omkring 22 minuter |
| 160 serier, 96 kvartsvärden | 990 kB | 16 minuter | 5 | omkring 18 minuter |
| 20 serier, 744 timvärden (en månad) | 940 kB | 9 minuter | 3 | omkring 10 minuter |
| 5 serier, 2 976 kvartsvärden (en månad) | 948 kB | 13 minuter | 4 | omkring 15 minuter |

De två första raderna är uppmätta före den sista förbättringen av långa serier. Ingen körning i de två sista raderna tog längre än 220 sekunder. En månadsfil med 14 880 värden ryms alltså inte i en enda körning, men den delas på flera och blir besvarad inom 30 minuter.

Arbetet växer i takt med antalet värden, inte i kvadrat. En serie med fler än 100 värden sparar varje värde med sin egen del av avtalet och avtalets kontrollsumma. Hela avtalet finns oförändrat en gång per serie. Långa serier sparas 32 värden åt gången, korta 8. En rättelse av en redan sparad månadsserie är inte uppmätt. Den jämförs fortfarande med hela det tidigare avtalet för varje värde och tar längre tid.

**Största filen.** Högst 1 MB och 999 serier läses. 200 serier med kvartsvärden för ett dygn blir omkring 1,2 MB och ryms inte. En större fil får CONTRL i tid och blir direkt ett ärende som säger att filen är större än 1 MB. Inget sparas. 999 serier är inte uppmätt.

| Serier i filen | Spara filen under det gemensamma låset |
| --- | --- |
| 200 | 3–5 sekunder |
| 500 | omkring 8 sekunder (före ändringen 10) |

**Uppskattad kapacitet.** Antalet databasanrop är uppmätt i prov med syntetiska filer. Tiderna bygger på antagandet 10 ms per anrop och ungefär en sekund hos e-postservern. De är inte uppmätta i drift.

| Del | Uppmätt | Uppskattat per timme |
| --- | --- | --- |
| Hämta, sortera och besvara | omkring 160 anrop per fil | 3 000 filer |
| Sända | omkring 48 anrop per meddelande, fyra åt gången | 8 000 meddelanden |

Kommer 10 000 filer samma morgon tar mottagningen då drygt tre timmar. Omkring 1 500 filer hinner få svar inom 30 minuter. Flaskhalsen är att filerna hämtas och sorteras en i taget från en gemensam brevlåda. Sändningen har marginal, om e-postleverantören tillåter fyra samtidiga anslutningar. Antalet ändras med `EDIEL_OUTBOX_LANES` (1–20).
