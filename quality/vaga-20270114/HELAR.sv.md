# 109. Ett helt leveransår i två bolag

[Årsprovet](../../__tests__/r4456-delivery-year.test.ts) följer varsin privatkund med fast pris utan avgifter. Bolagen har varsin nummerserie med samma startvärde. Efter varje fakturering och rättelse jämförs även fakturor och krediter i det andra bolaget.

## Oberoende facit för 2028

[Beräkningen](facit.mjs) använder en fast timtabell och heltal i Wh och öre. Den importerar inget och läser varken provdata, fakturor eller produktkod. Netto avrundas till närmaste öre per faktura, därefter avrundas 25 procent moms på det nettot. Halva ören avrundas uppåt. [Facit per månad](facit.json) innehåller även ursprunglig och rättad februari.

| Bolag | kWh per timme | Öre/kWh före och efter 1 mars | kWh efter rättelse | Netto kr | Moms kr | Att betala kr |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| A | 1,25 | 140 → 156 | 10 982,25 | 16 843,95 | 4 210,99 | 21 054,94 |
| B | 2,50 | 160 → 176 | 21 958,50 | 38 071,20 | 9 517,80 | 47 589,00 |

## Förlopp

1. Nätägaren bekräftar bytet med Z04. Leveransen börjar den 1 januari. För en Ediel-bekräftad leverans följer fakturamånaden normaltid (UTC+1). SQL skapar timvärden mellan dessa gränser. Dygnen kontrolleras även efter Stockholms lokala klocka. Skottdagen har 24 timmar, 26 mars har 23 och 29 oktober har 25. Applikationsklockan går till tredje dagen i nästa månad. Ordinarie månadsautomatik väljer föregående månad. Varje underlag kontrolleras mot rätt avtal, mätvärden, prisversion och fakturabelopp. Godkänd faktura får nummer och samma nummer återkommer vid omkörning.
2. Den 1 januari registreras särskilt meddelande om nytt pris med skäl och uppsägningsrätt. Start den 29 februari och fel bolag nekas. Avtalstillägget arkiveras, granskas och aktiveras i testflödet. Ändringen gäller från den 1 mars klockan 00 svensk normaltid.
3. Efter julifakturan ersätts timmen klockan 12 på skottdagen med 3,50 kWh i A och 1,00 kWh i B. Rättelsejournalen öppnar ett ärende. Ekonomiansvarig helkrediterar ursprungsfakturan. Efter beslut räknas februari om med februaripriset. Kredit och beslut provas två gånger. Årssumman omfattar original, kredit och ersättningsfaktura.
4. Flytt den 31 december avslutar avtal och stänger mätpunkt. En uppföljning inväntar bekräftelse. Nätägarens Z05 knyts till samma leverans innan december faktureras. December är den tolfte månaden och slutfakturan. Leveransen slutar vid årsskiftet. Flyttuppgiften och kontrollen av slutfakturan ligger kvar för handläggaren. En kvittens från nätägaren slutför inte handläggarens granskning av mätvärden och faktura. Januarikörningen i februari 2029 ska ge noll fakturor. Tolv giltiga fakturor ska tillsammans bära exakt 8 784 olika timvärden per bolag.

## Avgränsning

Provet körs i PGlite med förskjuten klocka i både applikation och databas. Leveransens slut måste ha passerat också enligt databasens klocka. Testet behåller den kontrollen. [Provhjälparen](../../__tests__/helpers/agentSupplyChain.ts) väljer PRODAT 27.A för 2028 och 2029. Registrens rader kommer från migreringarna. Befintliga scenarier använder fortfarande 26.A.

Provet börjar med signerade avtal och förberedda utgående bytesanmälningar. Systemet läser in syntetiska Z04 och Z05 genom ordinarie flöde. Timvärdena, även rättelsen, är redan godkända när de läggs in. Journal, beslut och kredit är ordinarie databasfunktioner. Källkontrollerna `stored_contract_v1` och `bases_v1` för mätvärden är förberedda som i [fakturaprovens gemensamma databas](../../__tests__/helpers/billingUnderlayFixture.ts). Leveransens källa och avslut prövas lokalt av ordinarie funktioner. E66-tolkning prövas separat. Testet använder ett syntetiskt avtalstillägg och registrerar varslet utan att posta brev. En simulerad kvittens markerar den godkända, numrerade fakturan och dess exportpost som skickade. Därefter ska månadens urval vara tomt. Inga externa leverantörer kontaktas.

## Lokalt resultat

Båda bolagen stämde med facit på varje faktura och över hela året, ned till en Wh och ett öre. De tolv gällande fakturorna per bolag omfattade 8 784 unika timmar. Den krediterade februarifakturan och kreditnotan tog ut varandra.

Efter varje månads inläsning uppdaterar `ANALYZE` databasens statistik för mätvärden, källor och fakturarader. Omprovet med lokal basbild tog 187 sekunder inklusive start. Själva årsprovet tog 134 sekunder. Sätt `GRIDEX_YEAR_TRACE=1` för att se när varje månad börjar.

## Kör om lokalt

```sh
node quality/vaga-20270114/facit.mjs | cmp - quality/vaga-20270114/facit.json
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run __tests__/r4456-delivery-year.test.ts --maxWorkers=1
```
