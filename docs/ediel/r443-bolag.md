# R44.3 – bolag och funktioner

Källor är bolagslivscykel B01–B15, ombudsmodell P1–P7, IN.02 och avtalsfrister V20–V28 och V31 i byggpaketet. V20 prövar avtalsutgåvan mot daterade avtalsbevis. Matrisens externa beslut hämtas aldrig från en provkörning.

## Checklista för ny elhandlare

Sidan för plattformsadministratörer kontrollerar signeringsdag, referens, mandat för elhandel och separat kvitto. Flera öppna ombudsrelationer ger läsfel. Ett ofullständigt underlag får varken presenteras som komplett eller öppna formuläret för en andra registrering.

`supplierAgtComplete` i `lib/ediel/rulebook/companyLifecycle.ts` läser underlag för rollen supplier, för både PRODAT och UTILTS i den befintliga leverantörsprofilen. Båda behöver bekräftad provresurs, portal, valda system, version och positiv status utan omtest. Portalens förberedelsestatus portal_ready räcker inte. En annan roll kan varken ersätta eller ogiltigförklara leverantörens prov. För jämförelsen av två bolag måste det valda bolaget ingå.

Checklistan visar registrerade uppgifter. Den styr inte aktivering. Tabellen ediel_agt_readiness har ingen kolumn för miljö eller faktisk sändväg. Marknadsgodkännande måste fortfarande prövas med bevis för aktör, väg, funktion och aktuell version. Inga behörigheter utökas.

## Separat prövning av underlag

`assessLifecycle` granskar en kronologisk serie för ett bolag och en avgränsad funktion i taget. Anroparen ansvarar för att läsa verifierade källor. Inmatade referenser är inte i sig autentiserade. Returnerade faser beskriver prövningen och får inte användas som sändningsbeslut eller rätt att läsa kunddata.

- B01–B04 håller oklar roll, dubblett, saknat mandat och oklar väg för utredning. P4 kräver en intern avgränsning och ett eget kunduppdrag.
- B05–B07 skiljer återanvändbart systemprov från aktörens eget bevis. G09 bedöms separat med registrerad provkontext, teknisk miljö och 91100.
- B08–B11 bevarar första fristen, binder byte till samma huvudman och kräver ny prövning. Okänd förlustdag eller ofullständigt byte kräver ny genomgång med kompletterade underlag. V27 räknas från faktisk förlustdag. V24 gäller i jämförelsen för anmälningspliktiga byten.
- B12–B15 skiljer återkallelse, restposter, avslut och begränsad historik. Ingen vanlig åtkomst öppnas av en historikprövning.

Bevisens giltighet är halvöppen. V21 och V22 ger en separat bevakningsdag per publicerad roll och inget automatiskt besked. Varken databaslagring av denna prövning, automatiska portalbeslut, faktisk avstängning eller hantering av riktiga ärenden ingår i denna modul.

Kör lokalt med Node 22 och syntetiska data.

```bash
node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=1 __tests__/ediel-r443-company-lifecycle.test.ts __tests__/ediel-s12-supplier-onboarding.test.ts
```

## Giltighet i checklistan

Profil, roll, identitet och ombudsrelation använder samma tidpunkt med inkluderande start och exkluderande slut. En planerad profil visas separat och öppnar inte ett andra registreringsformulär. För kalenderdatum används svensk dag. Endast en aktuell aktiv standard-BRP räknas. Alternativa balansansvariga kan förekomma samtidigt.

Aktörens rutt måste vara aktiv och verifierad. Certifikatinventeringen kräver aktuell giltighet, krypteringsändamål och rätt miljö. Status i inventeringen styrker inte förtroendekedjan. Sidan saknar verifierat underlag för en bestämd mottagare. Därför visas förtroende och sammanlagd aktivering som ofullständiga även om certifikatet finns. Sidan fattar inga sändningsbeslut.

## V20 och V31

`selectAgreement` tar emot verifierad avtalshistorik för en funktion och väljer en entydig post på prövningsdagen. Giltighetsintervallen har exkluderande slut. A26 krävs för en ny part från juli 2026 och för alla från januari 2027. Ytterligare roller har egen publicering. Publiceringsdagen följer med över årsskiftet. Avsaknad av publiceringsdag ger inget 90-dagarsdatum.

`observeAgreementEnd` skiljer ordinarie uppsägning från varsel om ändrade avtalsvillkor. Mottagandet och uppsägningen ska avse samma beslut och avtalsperiod. Datum för uppsägning är preliminära tills originalvillkoren har stämts av. Tvåårsbevakningen gäller logg och utlämnande efter faktiskt EDI-avtalsslut. Den innebär varken rätt till utlämnande eller automatisk gallring. Avslut av kunduppdrag, ombud eller bolag är separata händelser.

Funktionerna är fristående. Registreringsflödet saknar flera uppgifter som behövs för att styrka avtalsutgåva, publicering och slut. De får inte härledas ur enbart avtalets referenstext eller underskriftsdag.
