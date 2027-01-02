# 95. Från skickat leverantörsbyte till kundkortet

**Två råd krockade när svaret uteblev.** Kundkortet bad handläggaren att både kontakta nätägaren och skicka om ett utskick som redan hade gått iväg. Läsningen på kundkortet och i Ärenden visar nu uppföljningen utan omförsök när bevakningen av just det utskicket är orsaken. Ett godkänt sent svar på samma byte flyttar bevakningen till Lösta. Ändringen påverkar hur ärendena visas. Den skriver inte om historiska uppgifter, skickar inget och ändrar inga tidsfrister.

I `__tests__/grid-owner-response-cases.test.ts` finns fyra syntetiska bolag i en lokal databas. Varje prov börjar med en skickad Z03L, ett simulerat leveranskvitto och texten **Nätägaren ska svara**. Provet kör svarsbehandlingen eller tidsbevakningen och läser den inloggade handläggarens renderade kundkort samt leveransperioderna i databasen. Inget går till en riktig brevlåda.

| Fall | Kontroll på kundkortet och i databasen |
| --- | --- |
| Nej med felorsak | Negativ APERAK ger **Nätägaren nekade** och visar skälet. Rätta uppgiften och anmäl bytet igen. Ingen leverans. |
| Fel anläggning | Z04 med rätt ärendereferens och annan anläggning får inte bekräfta kundens byte. Vänta fortsatt på rätt svar. Ingen leverans. |
| Sent | Före fristen ingen uppgift. Efter fristen en uppgift, även vid omkörning. Kontakta nätägaren. Efter bekräftelsen går systemet vidare, en leveransperiod och ingen öppen uppgift på kundkortet. |
| Dubbelt | Ny inläsning av samma kuvert stoppas av databasens unikhetsvillkor. Omkörning av originalet och nya besked om samma byte ska lämna exakt en leveransperiod med ursprunglig källa. |
| Inget svar | Uppgiften om nätägarkontakt ligger kvar efter omkörningen. Bytet är inskickat. Ingen leverans eller uppmaning att skicka om. |

## Jämförelse med simuleringen

På grenen `simulering/2026-12` används [facit steg 1](https://github.com/heke99/gridex-ops-platform/blob/simulering/2026-12/quality/simulation-2026-12/FACIT-steg1.sv.md), [facit steg 2](https://github.com/heke99/gridex-ops-platform/blob/simulering/2026-12/quality/simulation-2026-12/FACIT-steg2.sv.md) och [samlad rapport](https://github.com/heke99/gridex-ops-platform/blob/simulering/2026-12/quality/simulation-2026-12/RAPPORT.sv.md).

- **N08** har samma spärr och synliga felorsak efter nej. Den rättade anmälan med nytt dokumentnummer i AT-18 ligger efter det här provets slut.
- **N07 och AT-19** täcker bekräftelse och omvänd kvittensordning. Det sena beskedet här kommer efter själva svarsfristen. **AT-43** gäller utebliven CONTRL och **AT-61** gäller varianten Z03LK. Ingen av dem ersätter Z04L-bevakningen för ett vanligt byte.
- **N22 och AT-17** innehåller dubbletter. Här kontrolleras att samma byte får en enda leverans och att kundkortet fortsätter visa godkänt byte. Exakt felkod i en utgående kvittens och transporten till nätägaren prövas separat.
- **AT-08** gäller en okänd anläggning på produktionsadressen från en särskild testaktör. Här kommer en annan anläggning i testmiljön. Kontrollen avser vad som händer med den befintliga kunden och det skickade bytet.
