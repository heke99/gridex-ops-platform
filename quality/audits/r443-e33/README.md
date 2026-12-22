# E33 – underlag för databasproducenten

> **Ersatt 21 december 2026.** Spärren är införd som framåtmigrering `supabase/migrations/20261221100000_ediel_e33_settlement_recipient_guard.sql` med beteendeprov i `__tests__/ediel-r443-e33-settlement-guard.test.ts`. Migreringen speglar appens regel i `lib/ediel/utilts/settlementRecipientReview.ts` (paritet över 150 kombinationer), läser råmeddelandet och låser källan endast för inkommande E31/S01, och prövar ordinarie RPC, omtag samt direkta skrivningar med produktionens `service_role`-rättigheter. guard.sql nedan är historiskt förslag och ska inte köras.

Utgångspunkt är edc087f57 i PR #1567. guard.sql är ett förslag för granskning i en isolerad databas. Filen ingår inte i migreringskedjan och får inte köras direkt i drift.

## Vad proven visar

Med en syntetisk S01 för egen balansansvarig i produktionsläge skapade den befintliga lagringsfunktionen ett mottagningsbevis, ett kvittensbeslut, en serie, ett värde och ett kontrakt när de simulerade behörighetskontrollerna godkände anropet. Efter tillägget avbröts samma anrop och alla fem antalen blev noll. S01 i testläge kunde lagras och spelas om idempotent. Intern granskning är inget externt Ediel-fel.

Direktprovet använder förenklade tabeller. Rollen service_role har INSERT på kvittensresultat men saknar UPDATE. Direkt UPDATE ska nekas. En separat simulerad ägarfunktion provar ändringen med högre rättighet. Inget av proven visar att en otillåten skrivning har skett i produktion.

E31-provet använder syntetiska mottagarroller och en teknisk mätpunktsidentitet. Det kontrollerar DDK/S och DDQ/T i båda miljöerna före och efter den föreslagna spärren. DDQ/S kontrolleras med två källmeddelanden, samma mätserie och idempotent omtag. Den befintliga funktionen för positiv lagringskontroll ska neka tio avvikelser per miljö och godta återställt underlag. Detta verifierar lagringsvillkoren i en isolerad databas. Guidens produktkrav, låsning mellan sessioner och verkliga behörigheter återstår.

## Reproduktion från repots rot

Kör med projektets installerade beroenden i egen arbetskatalog. Båda proven använder PGlite i minnet.

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
node quality/audits/r443-e33/proof.mjs
config=$(mktemp --suffix=.mjs)
printf "%s\n" "export default {test:{include:['quality/audits/r443-e33/s01-guard.test.ts'],testTimeout:20000,hookTimeout:30000}}" > "$config"
node_modules/.bin/vitest run --config "$config" --no-cache --maxWorkers=1
```

## Återstående verifiering

Kontrollera hela behörighetskedjan, tenantisolering, samtidiga uppdateringar och låsordning. Prova kostnaden för tokenisering per rad i stora meddelanden. Kontrollera även att andra meddelandefamiljer, gamla ärenden och befintliga legitima kvittenser fortsätter fungera. Verifiera egen DDK separat från extern DDK efter IDE, E31 i båda miljöerna, S01 i test och produktion samt befintliga positiva beslut före ny sändning. Därefter krävs ordinarie framåtmigrering, manifest, schemagenerering, typkontroll och DB01 på slutversionen.
