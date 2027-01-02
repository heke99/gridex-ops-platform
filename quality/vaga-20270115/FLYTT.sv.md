# 131 · Kundflytt på kundkortet

På fliken Kunduppgifter kunde en handläggare inte öppna utflytt utan plattformens livscykelverktyg. Den egna panelen återanvänder befintliga skrivare för ny anläggning och utflytt. Den ger ingen åtkomst till generell uppsägning, arkivering, radering eller undantaget för ett bekräftat byte.

| Situation | Förväntat utfall |
| --- | --- |
| Inflytt för aktiv kund | Ny förbrukningsanläggning med inflyttningsdatum och adress. Kontrollera efter omladdning. Något godkännande från nätägare eller nytt avtal följer inte av att anläggningen sparats. |
| Utflytt | Hela kundrelationen avslutas direkt efter uttrycklig bekräftelse. Uppföljning begärs. Vid framtida utflytt eller flytt från bara en av flera anläggningar används ärende i stället. |
| Fel datum | Saknat eller ogiltigt kalenderdatum stoppas före skrivning. Framtida utflytt stängs inte i förtid. |
| Dödsbo | Handläggaren kontrollerar företrädare och registrerar ett ärende på vald kund. Inget automatiskt avslut görs. |
| Ångrad flytt | Ett osparat utkast kan avbrytas. Återtag av redan registrerat beslut måste handläggas med hänsyn till avtal och nätägarens besked. Ärendet är ingen återställning. |

## Lokal körning

Använd en återställbar lokal databas med avstängda externa transporter, e-post och jobb. Starta från en ren kopia vid varje körning. Webbläsarprovet ändrar lokala data. Använd en syntetisk inloggning i ett enda bolag med rollen handläggare drift samt behörigheterna `cases.read` och `cases.write` för ärendeproven. En handläggare utan ärendebehörighet ser en hänvisning till kundtjänst.

Ange `GRIDEX_MOVE_LOCAL_PASSWORD` i den lokala processen och låt `GRIDEX_MOVE_FIXTURE_PATH` peka på en privat JSON-fil. Den ska innehålla `isolatedNoDelivery` satt till true efter kontroll, `email` under example.invalid och fyra olika kund-UUID i `moveIn`, `moveOut`, `estate` och `cancel`. Använd aktiva kunder utan pågående byte. Kunden för inflytt ska sakna den nya adressen och kunden för utflytt ska ha en leverans som får avslutas.

```bash
./node_modules/.bin/vitest run __tests__/customer-move-handler.test.ts __tests__/k23-ops-move-out-handler-permission.test.ts __tests__/customer-profile-contacts-business-view.test.ts __tests__/customer-sites-business-view.test.ts
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 GRIDEX_MOVE_LOCAL_E2E=1 ./node_modules/.bin/playwright test e2e/browser/customer-move-local.spec.mjs --project=chromium --workers=1
```

Vid överlämning var terminalen otillgänglig. 13 isolerade JavaScript-fall kördes med testdubblar för behörighet, datumet i dag, formulär, databas och skrivare. Den riktiga kalenderkontrollen ingick. Två giltiga fall nådde avsedd skrivare och elva stoppades. Fyra webbläsarprov kunde registreras i en syntaktisk kontroll. Typkontroll, Vitest och Chromium återstår, liksom kontroll av faktiska nätägarsvar, avtal, slutvärden och slutfaktura.
