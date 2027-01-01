# SIM-77. Okänd form på kvalitetskoden i E66

## Beslut

En handläggare behöver avgöra svaret när kvalitetskoden inte kan tolkas. Ingen ny svarskod har införts.

- Projektets [svenska UTILTS 25-A-5-underlag](../../docs/ediel/utilts-25a5/source-manifest.json) redovisar jämförelsen av de svenska källtabellerna. [UG-128-8 och UG-128-9](../../docs/ediel/masterplan-v2/registers/utilts_guide_checks.json) anger kategori 8 i C601/9015 och kvalitet 21, 46, 56, 113 eller 125 i C555/4405. [Fält 520](../../docs/ediel/masterplan-v2/registers/utilts_application_fields.json) hör till kvantiteten i SG11. Tolkningen av STS följer [SG11 på sidan 97](../../lib/ediel/utilts/canonicalObservationScope.ts).
- De kontrollerade uppgifterna ger inget entydigt stöd för att tolka `46::260` som ett ensamt `46` eller välja en särskild negativ svarskod. Ett uteblivet värde med `46` följer fortsatt den vanliga vägen.
- [ACK-FRIST-30MIN](../../lib/ediel/rules/kvittens/ACK-FRIST-30MIN.ts) räknar från mottagningen. Listan över stannade filer visar ärendets redan sparade frist, även när ingen serie har godkänts. Ett nytt försök ger ingen ny frist.

## Provet

På `2431a03164af738d16a378a7932bf9b0a1adef58` gav en syntetisk fil med `QTY+136:NULL` och `STS+8+46::260` redan ett kritiskt ärende i `ediel_unresolved_items` med 30 minuters frist. Texten var allmän. I listan över stannade filer saknades fristen när ingen kvalificerad serie fanns. Den uteblivna kunduppgiften är en annan sak än det filbundna ärendet.

[Mejlprovet](../../__tests__/r4456-e66-steg.test.ts) använder lokal databas och spärrad leverans. Det kontrollerar att `46` får positiv APERAK när den begärts. För `46::260` kontrollerar det att bara CONTRL köas, att inga mätvärden sparas och att ett enda kritiskt ärende och samma frist återstår efter omprövning. [Sidprovet](../../__tests__/r4456-stuck-e66-page.test.ts) kontrollerar svensk tid och att inget felsvar föreslås.
