# 83. Vad syns i serverloggen vid fel?

Två lokala prov fångade feltext och fyra påhittade markörer i loggen före rättningen. De lägger markörerna i namn, personnummer, e-post och API-nyckel samt i fri text, tekniska detaljer, råd och nästlade fält. Proven jämför konsolens argument innan de skrivs ut. Ett misslyckat prov anger endast fältnamnen.

Efter rättningen skriver de provade felvägarna följande uppgifter.

| Händelse | Uppgifter som finns kvar |
| --- | --- |
| Internt API | Anropsnamn, spårnummer och teknisk felkod. För inloggning även nätverkstillstånd, känd feltyp och status. |
| Personalens API | Fast händelsenamn och teknisk felkod. |
| Företagsuppgifter, avtal och misslyckad lagring av avtalsfel | Referens, typ av åtgärd där den finns och teknisk felkod. |
| Avbrott vid stopp av ett kundärende | Ärendets interna id och teknisk felkod. |
| Schemalagd analys | Händelse, jobb, spårnummer, teknisk felkod och bolagets interna id om körningen kommit till ett bolag. |
| Fel när en prishändelse ska sparas | Händelsetyp och teknisk felkod. |
| Inkommande och utgående mejl | Händelse, antal fel i ett parti eller teknisk felkod och i förekommande fall spårnummer, driftsmiljö och fast felkategori. |
| Övriga provade schemalagda jobb | Händelse och teknisk felkod. Beroende på jobb även spårnummer, steg, miljö, inställningsproblem, elområde eller månad. |

I nio testfiler gick 81 prov igenom med en arbetare och blockerade externa nätanrop. De omfattade även återupptaget ärendestopp, prisimport, analys av nästa bolag, inloggningsfel och besked till användaren. De nya kontrollerna finns i `server-error-privacy.test.ts`, `s-case-site-scope-and-retry.test.ts` och `scenario-spot-month-verified-days.test.ts`.

## Schemalagda jobb

Uppföljningen omfattar 16 vägar för mejl, Ediel, fakturering, filrensning, spotpris, avstämning, bolagsstart, kundjobb, webbaviseringar och kartimport. När ett valfritt steg saknar en databastabell får konsolen bara stegets namn och den kända schemakoden. Tolv prov föll före den första rättningen och tio inför den andra. Ett äldre prov krävde att leverantörens text skrevs ut. Det kräver nu bara spårnummer och antal.

I uppföljningen godkändes 63 prov i sju filer med samma nätspärr. I den körningen ingår också två prov från den första omgången. [Jobbprovet](../../__tests__/cron-error-privacy.test.ts) använder riktiga anropsfunktioner med simulerade arbetare och databasfel. Det provar även fel under fortsatt köhantering och när själva körningsloggen inte kan sparas. [Kundjobben](../../__tests__/poa-mail-review-cron-isolation.test.ts) har en separat kontroll av vilka fält som skrivs ut.

## Avgränsning

Proven gäller de angivna konsolanropen och förutsätter applikationens egna namn för åtgärder och jobb. De visar inte vad alla andra logganrop, externa loggtjänster eller driftmiljön skriver. Ärendetext och spårbarhet i databasen har egna lagringsregler och ändras inte här.
