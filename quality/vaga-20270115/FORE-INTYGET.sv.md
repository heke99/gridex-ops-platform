# 129 · Före intyget

Öppna Produktionssättning för bolaget som plattformsadministratör. Listan visas ovanför intyget när bolaget inte är i drift. Den använder befintliga läsningar och skriver ingenting. Statusen Finns visar att ett värde har hittats. Kontrollera kräver en bedömning, exempelvis av certifikatets ägare, ändamål och giltighet. Okänt betyder att kontrollen saknar läsbart underlag.

| Moment | Vem gör vad |
| --- | --- |
| Bolagets uppgifter | Bolaget lämnar identitet, roller, adresser och kontaktpersoner. Plattformen kontrollerar ombud och mandat där de används. Vid egen transport måste certifikatet knytas till rätt bolag. Sidan för delade certifikat får inte användas för detta. |
| Elhandel | Bolaget utser balansansvarig. Handläggaren kontrollerar giltighet och eSett. Energitjänst utan elhandel får inga sådana krav i listan. |
| Aktörstest och intyg | Superadmin kontrollerar godkända prov per bolag och roll. Gemensamma plattformsprov och eventuella stoppade meddelanden bekräftas i befintligt formulär. |
| Driftstart | Befintlig driftkontroll, öppning av godkända nätägarvägar, provkörning och aktivering sköts av systemet. Kvarstående fel måste åtgärdas. Ett sparat intyg är inget kvitto på drift. |
| Efter driftstart | Godkännaren granskar första utskicken enligt gällande regler. Publicering, pris, villkor, fakturering och webbintag kontrolleras separat. |

## Prov

Kör `npm exec -- vitest run __tests__/before-attestation.test.ts __tests__/go-live-start-settings.test.ts __tests__/r4456-production-attestation.test.ts` i isolerad miljö. Kontrollera länkar med superadmin på tre provbolag. Försök även som vanligt bolagskonto och kontrollera att plattformssidan förblir skyddad.

Provet använder elhandel, energitjänst och båda rollerna samt 170 syntetiska nätägare i öppet respektive stängt visningsläge. Det provar inte själva öppningen av vägarna eller någon leverans. I denna miljö har bara den isolerade JavaScript-logiken och en statisk kontroll av länkmål kunnat köras. Typkontroll, Vitest och webbläsarkontroll återstår.
