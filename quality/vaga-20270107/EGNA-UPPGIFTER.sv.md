# När ett godkänt bolag behöver godkännas igen

Bolagets sändningar kunde stoppas när en nätägarväg saknade register-id i själva vägprofilen. Samma id fanns redan på kommunikationsvägen eller i bolagets koppling till nätägaren. Kontrollen av bolagets egna uppgifter läste bara vägprofilen.

## Lokalt prov

Vi utgick från två godkända provbolag. Provdata och det godkända utgångsläget sattes upp direkt i PGlite. Skrivningarna som jämförs går genom databasens ordinarie utlösare. Samma skrivning körs med föregångaren och med 680647. En återställning till samma utgångsläge mellan skrivningarna gör att inget nytt godkännande behövs i jämförelsen.

| Skrivning | Före | Med 680647 |
| --- | --- | --- |
| Ny verifierad väg med register-id på kommunikationsvägen | Hela bolaget spärrat | Bolaget kvar i drift |
| Hämtat mottagarcertifikat ersätter ett manuellt, koppling via kommunikationsvägen | Hela bolaget spärrat | Bolaget kvar i drift |
| Samma byte med koppling via bolagets nätägare | Hela bolaget spärrat | Bolaget kvar i drift |

Före rättningen var orsaken `configuration_changed`. Sändlåset var på och listan över ändringar att godkänna innehöll `routes`.

## Vad som fortfarande kontrolleras

Om profilen saknar register-id måste alla alternativa kopplingar peka på samma registerväg. Bolag, meddelandetyp, mottagare, elmarknad, nätägarroll och produktionsmiljö kontrolleras. En koppling enbart via bolagets nätägare räcker för att känna igen en förnyelse på en befintlig väg. En ny väg behöver register-id på profilen eller kommunikationsvägen, så att sändningen kan kontrolleras mot registret.

Bolagets avsändare och subadress, egen brevlåda, transportprofil och egna certifikat kräver fortfarande godkännande vid ändring. Ett hämtat certifikat som ersätter ett manuellt ska höra till samma mottagare. Kontrollerna när en väg öppnas och när ett meddelande ska skickas är kvar. Migreringen ändrar ingen sparad bild, häver inget befintligt sändlås och skickar ingenting.

Kör provet från projektroten med Node 22 och lokala beroenden.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 __tests__/ediel-own-registry-changes.test.ts
```
