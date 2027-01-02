# Gridex Ops · 109–116

Basen är [106–108](https://github.com/heke99/gridex-ops-platform/tree/39cca75b469fb5ce738d6aef83eebd84cb7b81de). [Proven för avslut och slutfaktura](../vaga-20270113/AVSLUT.sv.md) hör till den grenen. Alla körningar nedan använder lokala data och simulerade motparter. Ingen ändring i drift.

## 109. Ett leveransår i två bolag

[Provet och facit för varje månad](HELAR.sv.md) följer två kunder under 2028. Varje kund fick tolv giltiga fakturor efter kredit och ersättningsfaktura för februari. Samtliga 8 784 timmar per kund ingick en gång. Den sista fakturan gällde december. Nästa månad gav noll nya fakturor.

| Bolag | Energi efter rättelse | Belopp inklusive moms | Skillnad mot facit |
| --- | ---: | ---: | ---: |
| A | 10 982,25 kWh | 21 054,94 kr | 0 Wh och 0 öre |
| B | 21 958,50 kWh | 47 589,00 kr | 0 Wh och 0 öre |

Timvärdena förutsätts godkända. Provet omfattar registrerat prisvarsel, prisändring, flytt, nätägarens bekräftelse och numrering. Kundens mottagande simuleras. Handläggarens avslutande uppgifter prövas separat i 108.

## 110. Återkomst efter avbrott

[Resultat per kö och avbrottslängd](ATERHAMTNING.sv.md). Alla 23 fall godkändes i delkörningar. Kundmejl där tjänsten saknar nyckel före första försöket ligger kvar för ny kontroll. Vid ett dygn med svarskod 503 krävs manuell kontroll av vad leverantören tog emot. Vid oklart kvitto spärras omsändning. Tiderna gäller simulerade avbrott och en känd mängd sparade jobb.

## 111. Minnesåtgång för hela bygget

[Byggprov och mätmetod](BYGG.sv.md). Ett kallbygge på basens programkod med de nya inställningarna tog 670 sekunder. Serverkompileringens högsta uppmätta minne sjönk från 6 583 till 4 945 MiB. Typkontrollen stod för den nya toppen på 6 023 MiB. Alla 18 statiska sidor och tre storlekskontroller gick igenom.

## 112. Tid i GitHub Actions

[Förslag, kontroller och mätning på separat gren](https://github.com/heke99/gridex-ops-platform/blob/0cdbda78a28c8da5acd652664e08158655d1dadc/quality/vaga-20270114/CI.sv.md). Åtta delar behöver två fler samtidiga körplatser. Den tyngsta beräknade delen går från 5 538 till 4 153 sekunder. Den verkliga tiden beror bland annat på kötid, tillgängliga maskiner och paketcache. Inga aktiva arbetsflöden är ändrade här.

I en separat kontroll med de fem tillkommande provfilerna för 109–115 fördelades samtliga 3 545 filer exakt en gång. Högsta vikten blev 5 540 respektive 4 155 sekunder. Alla fem nya filer fick standardvikten två sekunder. Årsprovet och mätvärdesprovet tar avsevärt längre tid lokalt. Uppdatera vikterna med tider från GitHub Actions före slutligt val av antal delar.

## 113. Kundkortet och Ärenden

Tidigare saknades ett samlat besked om vem som väntar på underskrift. Det kunde leda till ett extra utskick. [Kundkontakt](../../lib/cases/signatureCases.ts) följer nu samma [leveransbesked](../../lib/customer-contracts/signatureDelivery.ts) som signeringshistoriken.

* Välj kunden för att se oskickade avtalsutkast. När avtalet väntar på underskrift syns det också i den gemensamma listan. Vid oklart utskick ska handläggaren kontrollera historiken innan någon ny länk skickas. Kunden visas som ansvarig först efter kvitto.
* En [svarstid för byte](../../lib/cases/switchDeadlines.ts) kräver ett entydigt underlag för samma anmälan, kund och bolag. Utan underlag står det **Ingen tidsfrist angiven**. Klockslag visas i svensk tid. Slutfakturan följer den sista svenska kalenderdagen.
* Kund- och avtalsbehörighet krävs. Skyddade kunder utelämnas från den nya källan. Inga länkkoder, meddelandetexter eller mottagaradresser hämtas till listan.

## 114. Bolagsägarens startsida

[Översikten](../../app/admin/OwnerDashboard.tsx) ersätter den allmänna startsidan för en aktiv ägare i valt bolag. Ägaren ser automatiken, egna beslut och förseningar. Behörighet och tilldelning avgör vilka beslut som visas. En utebliven läsning visas inte som noll. En ägare i ett annat bolag får inte tillgång till den här vyn genom sin roll där. Plattformens och handläggarnas startsidor finns kvar.

## 115. Mätvärden och månadskörning

[Avvikelser och kontrollkunder](MATAVVIKELSER.sv.md). Alla fyra prov godkändes med åtta avtal i tre bolag. Fel enhet ger nu ett konkret skäl för granskning. Vid saknade värden kontrolleras även påminnelsen efter väntetiden. Samma fakturautkast och ärenden behåller sina id vid omkörning. Vid sen rättelse ligger originalbeloppet kvar för beslut.

Under provningen fick två månadskörningar samma klockslag. Databasen väljer senaste körning efter tid och därefter id. När provklockan går fram fem minuter mellan körningarna kan databasen avgöra vilken som är senast. Ett dygn senare kan en ny påminnelse vara befogad. Provet skiljer nu på de två fallen. Den ordinarie spärren mot samtidiga månadskörningar är oförändrad.

## 116. Handböcker

* [Handläggarens steg](../vaga-20270112/HANDBOK.sv.md) följer kundregistrering, underskrift, anmälan via Ediel, svar, fakturagodkännande och val av fil.
* [Ägarens steg](../samling-20270102/AGARGUIDE.sv.md) beskriver bland annat vem som godkänner första anmälan och första mejlet.
* [Driftuppgifter](../../docs/handbok-driftuppgifter.md) beskriver vad som kontrolleras automatiskt och vad som behöver göras manuellt.

Knappnamnen har jämförts med sidorna i denna version. Den separata avtalspubliceringen hanteras av Claude.

## Kör om sid- och behörighetsproven

Resultatet var 164 godkända sidprov och 99 godkända databasprov i två körningar. Kör från projektets rot med installerade beroenden. Sidproven läser renderad HTML. Databasproven kör lokalt med PGlite och prövar även handläggarens åtkomst till rätt bolag.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 --hookTimeout=180000 --testTimeout=120000 \
  __tests__/case-overview-*.test.ts \
  __tests__/admin-dashboard-canonical-scope.test.ts \
  __tests__/first-mail-owner-ui.test.ts __tests__/first-z03-owner-ui.test.ts \
  __tests__/proof-ops-signature-history-delivery.test.ts
```
