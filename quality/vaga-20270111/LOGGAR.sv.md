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

I nio testfiler gick 81 prov igenom med en arbetare och blockerade externa nätanrop. De omfattade även återupptaget ärendestopp, prisimport, analys av nästa bolag, inloggningsfel och besked till användaren. De nya kontrollerna finns i `server-error-privacy.test.ts`, `s-case-site-scope-and-retry.test.ts` och `scenario-spot-month-verified-days.test.ts`.

Avgränsningen är viktig. Proven gäller de angivna konsolanropen och förutsätter applikationens egna namn för åtgärder och jobb. De visar inte vad alla andra logganrop, externa loggtjänster eller driftmiljön skriver. Ärendetext och spårbarhet i databasen har egna lagringsregler och ändras inte här.
