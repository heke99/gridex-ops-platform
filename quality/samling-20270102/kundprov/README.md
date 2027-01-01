# Del 25 · Första kunden i lokal databas

Kör från repots rot med projektets installerade beroenden. Kommandot blockerar utgående nättrafik och använder en ny PGlite-databas per provfil.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 --reporter=verbose \
  __tests__/r4456-internal-customer-to-draft.test.ts \
  __tests__/withdrawal-stops-switch-sql.test.ts
```

Det första provet kör kundintag i admin, uppladdning av en påhittad fullmakt, meddelandetolkning, leverans, mätvärden och intern månadsfakturering. Det använder schemaexporten och lägger till migreringar med `installJourneyMigrations`. Fyra bolag delar en provdatabas. Varje bolag får sitt eget fall.

| Fall | Kontroll |
| --- | --- |
| Bekräftat byte | Fullmaktsreferensen följer med i Z03. Z04 öppnar leveransen. E66 ger 24 kWh och ett internt utkast på 36 kr inklusive moms. Omtag ger samma utkast. |
| Utflytt för samma kund | December väntar på nätägaren. Z05 stänger perioden vid svensk midnatt efter 1 december. Bara ett dygn faktureras. Januari saknar underlag. |
| Nej från nätägaren | En negativ APERAK matchas mot dokumentreferensen på Z03. Bytet får avslag och handläggaren får ett brådskande ärende. Ingen leverans eller fakturering. |
| Uteblivet svar | Ett enda ärende öppnas efter svarsfristen. Ingen leverans eller fakturering. |
| Mätvärden saknas | Bekräftad leverans kräver granskning. Inget utkast skapas. |
| Kunden ångrar sig | Ett separat redan anmält byte får faktureringsspärr och manuell granskning. Det andra SQL-provet prövar även ånger innan utskick och hantering av köade byten. |

Administratörens provsession, extern signering, filförvaring, transportkvittot för Z03 och nätägarens meddelanden är simulerade. Provet kontrollerar att inga riktiga fakturor, exportjobb eller försändelser skapas. Svar får ligga som osända utkast i den lokala kön. Ingen driftmiljö eller extern motpart behövs.
