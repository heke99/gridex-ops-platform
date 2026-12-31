# Dom: mejl när ett meddelande måste besvaras inom 30 minuter

Utgångspunkt: 5aab05b1d. Migreringen måste vara körd innan koden driftsätts. Schemafil, databastyper och fingeravtryck tas av det vanliga exportflödet. Inget riktigt mejl har skickats.

| Krav | Så fungerar det |
|---|---|
| Vilka meddelanden | Mottagna i drift med öppen uppgift och högst 30 minuters svarstid. Aldrig test |
| Bekräftelse på byte eller inflyttning utan matchande byte | Alltid till alla aktiva ägare i bolaget, ett mejl per meddelande. Kan inte väljas bort |
| Övriga meddelanden | Till vald person som får svara i bolaget. Annars till ägarna |
| Ingen ägare | Varning på uppgiften och på go-live-sidan. Mejlet går till vald person |
| Varken ägare eller vald person | Bolagets driftkontakt, sedan plattformens larmadress, som för andra larm |
| Antal | Ett direkt och en påminnelse när 10 minuter återstår. Äldre larm om samma meddelande tas ur kön |
| Stängd uppgift | Inget mejl. Det prövas både när mejlet köas och precis före utskick |
| Fel | Utskickskön försöker igen. Uppgiften och go-live-sidan visar att mejlet inte gick iväg |
| Innehåll | Vad som hänt, bolag, klockslag i svensk tid och länk. Inga kunduppgifter, referenser eller koder |
| Vem som får svara | Uppgiften visar bolagets aktiva ägare och personer med behörigheten. Rätten och svarsknappen byggs i `claude/ratta-svara-ediel-20270101` och ska driftsättas samtidigt |

Anvisning och mottagning av el räknas som övriga meddelanden, eftersom de inte bekräftar något byte.

## Kontrollsummor (sha256)

- `20270120680120_answer_alarm_mail.sql`: `a7d2a2a22abefee915d6ff9629aaac41599cbaef3937f4e5b760af1340d2b4a8`
