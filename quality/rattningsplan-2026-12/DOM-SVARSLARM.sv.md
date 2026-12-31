# Dom: mejl när ett meddelande måste besvaras inom 30 minuter

Utgångspunkt: 5aab05b1d. Rättning av aaea325f2 enligt samordningen i #1655. Migreringen måste vara körd innan koden driftsätts. Schemafil, databastyper och fingeravtryck tas av det vanliga exportflödet. Inget riktigt mejl har skickats.

| Krav | Så fungerar det |
|---|---|
| Vilka meddelanden | Mottagna i drift med öppen uppgift och högst 30 minuters svarstid. Aldrig test |
| Bekräftelse på byte eller inflyttning utan matchande byte | Alltid till alla aktiva ägare i bolaget, ett mejl per meddelande. Kan inte väljas bort |
| Övriga meddelanden | Till vald person som får svara i bolaget. Annars till ägarna och i sista hand driften |
| Ingen ägare | Varning på uppgiften och på go-live-sidan. Omatchade bekräftelser går alltid till driften även om en person är vald |
| Varken ägare eller vald person | Bolagets driftkontakt, sedan plattformens larmadress, som för andra larm |
| Antal | Ett per meddelande och mottagaradress. Högst en påminnelse om det första mejlet skickades till samma adress innan 10 minuter återstod. Ett äldre larm räknas bara vid bekräftat utskick till den adressen |
| Stängd uppgift | Inget svarslarm om uppgiften är stängd. Om bara en granskning återstår får mottagaren länken till meddelandet utan krav på svar. Detta prövas i samma låsning som mottagaren precis före utskick |
| Långt köstopp | En omatchad bekräftelse når mottagaren även efter ett dygn. Om svarstiden gått ut framgår det när mejlet skickas |
| Fel | Utskickskön försöker igen. Uppgiften och go-live-sidan visar att mejlet inte gick iväg |
| Innehåll | Vad som hänt, bolag, klockslag i svensk tid och länk. Inga kunduppgifter, referenser eller koder |
| Vem som får svara | Uppgiften visar bolagets aktiva ägare och personer med behörigheten. Rätten och svarsknappen byggs i `claude/ratta-svara-ediel-20270101` och ska driftsättas samtidigt |

Anvisning och mottagning av el räknas som övriga meddelanden, eftersom de inte bekräftar något byte.

## Kontrollsummor (sha256)

- `20270120680120_answer_alarm_mail.sql`: `c15de0ba90ef40f8992aedb7f754fdda3e8090a7742ac0d094ba96f2bc201f2d`
