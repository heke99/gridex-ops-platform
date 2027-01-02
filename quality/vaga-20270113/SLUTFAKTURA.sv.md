# 108. Slutfaktura efter avslut och rättade mätvärden

[Provet för två bolag](../../__tests__/r4456-two-company-chain.test.ts) följer samma två kunder från leverantörsbyte till slutavräkning. Båda använder en gemensam brevlåda hos ombudet och samma nätägare. Varje kund har en anläggning för uttag och en för produktion.

## Vad ska hamna på slutfakturan?

Leveranserna upphör den 4 december 2026 kl. 00.00 svensk tid. Därmed återstår 72 timmar i december, från och med den 1 december till och med den 3 december. Nätägaren skickar den 5 december en rättelse för den 2 december. Brevlådan läser sedan samma brev med samma id en gång till. Antalet kvittenser får inte öka. Provet räknar de 24 ersatta timmarna separat och kontrollerar att det andra bolagets mätvärden är oförändrade.

| Uppgift | Exempel El 2 | Exempel El 3 |
| --- | ---: | ---: |
| Först rapporterat uttag | 168 kWh | 192 kWh |
| Rättelse | −24 kWh | +24 kWh |
| Uttag på slutfakturan | 144 kWh | 216 kWh |
| El inklusive moms | 252 kr | 432 kr |
| Ersättning för produktion | 360 kr | 540 kr |
| Att betala | 0 kr | 0 kr |
| Kvar efter avräkning | 108 kr | 108 kr |

Båda månadskörningarna görs om. Provet kontrollerar bolag, kund, periodens båda gränser, mängd, prisrad, avräkning och bokförda belopp. En upprepad godkännandeåtgärd mot ett redan använt fakturaunderlag ska stoppas.

* Exempel El 2 lägger ett brev till rätt kund i sin lokala kö. Ingen nollfaktura ska gå till Nordfin.
* Exempel El 3 använder egen fil. Provet skapar den och kontrollerar mängd, belopp, sparat saldo och självfakturanummer. Ett nytt försök ska returnera samma fil.
* I ett separat steg krediteras novemberfakturan i Exempel El 2. Då tillkommer 36 kr till saldot i just det bolaget. Slututbetalning ska vara spärrad tills handläggaren har avslutat uppgifterna för slutfakturering. Provet använder åtgärden från Uppgifter för båda bolagen och kontrollerar vem som avslutade varje uppgift. Efter bekräftade utbetalningar om 144 respektive 108 kr ska båda saldona vara noll.

## Körning och avgränsning

Kör hela filen i ordning. Varje del utgår från tillståndet som den föregående delen skapat.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --maxWorkers=1 --bail=1 __tests__/r4456-two-company-chain.test.ts
```

Samma prov går även att köra i [tillfällig PostgreSQL 17](AVSLUT.sv.md) med `bash quality/vaga-20270113/pg17.sh --billing`. Där använder databasen sin egen klocka. Testet sätter startmarkeringen för kvittenser i den isolerade databasen före provbreven. Med en senare databasdag upphör alla fyra leveranser när beskedet kommer. Med provklockan före slutdagen upphör de fyra i tidskörningen. I båda fallen ska slutdagen vara densamma och varje leverans avslutas en gång.

Vid omplanering ändrar PostgreSQL tidstämpeln för planeringen. I det egna bolaget jämförs därför samtliga andra fält i avräkningsplanen. Kontrollen av grannbolaget omfattar även den tidstämpeln. Två självfakturor kan ha samma utfärdandedag. Provet sorterar då även på nummer och jämför varje nummer med beloppet för rätt månad.

Testet använder syntetiska bolag, behörigheter, tidpunkter och originalfiler. Det börjar med ett förberett byte, läser inkommande meddelanden genom mejlmotorn och använder ordinarie fakturering. En lokal brygga ersätter nätverket. Ingen faktura, betalning eller e-post skickas. Rättelsen kommer efter leveransslutet och före den första fakturan för december. Rättelse av en redan skickad slutfaktura är ett annat fall.
