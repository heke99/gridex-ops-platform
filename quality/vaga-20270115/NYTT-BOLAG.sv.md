# 125 · Från registrering till första kund

## Vad kontrolleras automatiskt?

Proven använder en lokal plattform med publicerad katalog, inga skarpa mottagare och inga bolagsspecifika undantag. De är skrivna för denna gren. Körresultat från Chromium och PGlite saknas ännu.

- `new-company-screen-start.test.ts` jämför de publicerade versionernas id för 28 avtalsmoduler och rollkatalogen före registrering och direkt efter att första administratören tackat ja. Kontrollerna ligger före nästa besök av registratorn. De omfattar också 19 svenska mejlmallar och motsvarande händelseregler, kontakt, väntande domänverifiering, elva uppgifter, testläge och avstängda driftsflaggor.
- `new-company-shared-ediel.test.ts` skapar ett nytt bolag via den ordinarie databasfunktionen. Det får inte använda gemensamma val före aktivering. I ett förberett aktivt läge jämförs hela det syntetiska urvalet med ett befintligt bolag, inklusive en nätägare och två utfärdarkedjor. En invändning hos det nya bolaget får inte spärra det gamla. Inga registerbeslut kopieras. Detta är ett stickprov, ingen inventering av driftens register.
- `new-company-first-contract-chain.test.ts` är motprovet med tom behörighetskatalog. En rollbeskrivning ger inte i sig rättigheter. `company-start-defaults.test.ts` prövar upprepad registrering, tidigare beslut och pausade bolag.
- `r4456-new-principal-lifecycle.test.ts` innehåller själva aktiveringen och stegen fram till fakturaunderlaget. Gemensamma mallar är inte publicerade priser, signerade avtal eller sändrätt.

## När behövs en person?

| Steg | Ansvar och skäl |
| --- | --- |
| Registrera | Plattformens registrator styrker juridisk part, kontaktuppgifter och första administratör. Administratören accepterar sin egen inbjudan. |
| Användare | Bolagets administratör väljer övriga personer och roller. Inga andra bolags medlemskap eller individuella undantag ärvs. |
| Marknadsidentitet | Bolaget anger Ediel-id, roller, startdag och nätområden. Vid ombud krävs ett giltigt mandat för just det bolaget. |
| Balansansvar | Bolaget anger balansansvarig och giltighet. Där handling krävs granskas den oberoende för rätt område, period och riktning. |
| Avsändare | Bolaget verifierar avsändardomänen och kontaktuppgifterna. Ansvarig kontrollerar mottagningsvillkor, brevlåda och eget avsändarcertifikat när det behövs. |
| Gemensamma mottagare | Plattformens granskare godkänner gemensamt underlag en gång. Nya eller spärrade kedjor, ändrade vägar och lokala invändningar kräver egen granskning. Ett nytt bolag ska inte upprepa ett oförändrat gemensamt beslut. |
| Avtal och pris | Bolaget granskar egna uppgifter, väljer pris, område och kanal samt publicerar erbjudandet. Egna avvikelser måste beslutas separat. |
| Integrationer | Ansvarig väljer de API-rättigheter, webbanslutningar och fakturapartner som faktiskt används. Nycklar och exporttillstånd delas inte mellan bolag. |
| Aktivering | Plattformen aktiverar bolaget. Ansvariga verifierar tillämpliga prov, profiler och kvittensvägar och godkänner drift separat. Aktivering ensam öppnar inte produktion. |
| Första kund | Kunden skriver under och lämnar tillämplig fullmakt. Ägaren gör det första kundbundna beslutet där det krävs. Sändning följs upp mot kvitto före fortsatt körning. |

Ingen ändring av driftsvillkoren ingår. En redan publicerad gemensam katalog kan återanvändas utan nytt godkännande per post. Hela vägen till drift kräver fortfarande personliga beslut.
