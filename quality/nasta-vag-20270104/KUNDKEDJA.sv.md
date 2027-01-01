# Från webbansökan till fakturautkast

Grundversionen för provet är `2431a03164af738d16a378a7932bf9b0a1adef58`.

## Bekräftat fel

Solkunden räknades två gånger i samma månad. När nätägaren anmälde inmatning via Z04D och skickade 96 kvartsvärden kom ett stopp från mätvärdeskontrollen och ett från kontrollen av separat ersättning. Den senare raden saknade kundkoppling. Då kunde även andra kunders färdiga utkast försvinna från körningen.

Rättningen kopplar stoppet till kunden när leveransperiod, mätvärden och eventuellt avtal hör ihop. Samma kund räknas en gång. Vid motstridiga uppgifter finns det bredare stoppet kvar. Inmatning kräver fortfarande separat hantering. Kontrollen av andra kunders utkast finns i `ediel-r443-supply-period-billing.test.ts`.

## Kör lokalt

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --reporter=verbose --maxWorkers=1 --testTimeout=60000 \
  __tests__/website-customer-to-draft.test.ts \
  __tests__/r4456-internal-customer-to-draft.test.ts \
  __tests__/ediel-r443-supply-period-billing.test.ts
```

Sju provbolag har var sitt fall. Privatkund och företag prövar totalsumman mot webbens låsta pris. Solprovet följer en förbrukningskund som även matar in el och kontrollerar att det tidigare utkastet försvinner vid omkörning. Vid flytt prövas sista dygnet och månaden efter. Ånger, nekat byte och saknade mätvärden får inte ge något utkast.

Provet börjar med webbens ansökningsdata, en publicerad provprodukt, reserverad ansökan och accepterad offert. OPS normaliserar ansökan, skapar kund, avtal och mätpunkt och förbrukar offerten i PGlite. Priset som sparades för webbavtalet ska följa med till utkastet. Signeringsbevis, nätägarens uppgifter och transporten av Z03 är simulerade. Provet omfattar inte webbläsaren, signeringstjänsten eller en verklig mottagare. Under Z04D stängs en lokal trigger som uppdaterar kundöversikten av tillfälligt på grund av PGlites stackgräns.
