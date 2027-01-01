# 85. Grundinställningar för Gridex El 2

Ett lokalt databasprov godkändes i PGlite. Det använder två fiktiva bolag och produktens funktioner för registrering, grundinställningar och godkännande av den första administratörens inbjudan. Det utgår från samma databas och kataloger som det befintliga bolagsprovet, inklusive ändringen för första kontaktpersonen i 680652.

Provet sparar grundinställningarna för det första bolaget. Det ändrar sedan en mejlmall, en händelseregel och en startuppgift i det bolaget innan det andra registreras. Efter registreringen jämförs det andra bolaget med den sparade utgångspunkten. Till sist görs motsvarande ändringar även i det andra bolaget och det första läses om.

| Kontroll | Utfall |
| --- | --- |
| Startuppgifter, mejlmallar och händelseregler | Samma elva startuppgifter och samma mallar och regler från början. En upprepad körning av mejlinställningarna gav samma innehåll och antal rader. Ändringar stannade i respektive bolag. |
| Drift och leverans | Båda i svensk testmiljö under införande. Automatisk väg i Ediel med låst manuellt mottagarval. Produktion i Ediel, automatisk fakturering och fakturaexport avstängda. |
| Behörigheter och ansvar | Varje administratör har ett enda medlemskap i provbolagen och kan bara välja sitt eget bolag. Första bytet och driftkontakten har rätt ansvarig. |
| Avsändare | Två skilda avsändare knutna till respektive administratör. Signeringsmejl spärras i väntan på verifierad domän. |
| Uppgifter som ska vara tomma | Inga beslut för första bytet, avtalstilldelningar, juridiska undantag eller paket, balansansvarsinställningar, API-klienter, kunder, kundavtal, fakturor eller köade Ediel- eller mejlutskick. |

[Provet](../../__tests__/gridex-el-second-defaults.test.ts) gäller de kontrollerade fälten och tabellerna vid bolagsstart. Det omfattar inte driftdata, externa konton, domänverifiering eller faktiskt utskick. Inget bolag skapades i drift.
