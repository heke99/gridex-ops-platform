# Dom: svara nätägaren

Utgångspunkt: a6c795e04. Migreringen måste vara körd innan koden driftsätts. Driftsätts tillsammans med `claude/ratta-svarslarm-20261231`. Inget riktigt meddelande har skickats.

## Tillåtna svar och källa

| Läge | Svar | Kod | Källa |
|---|---|---|---|
| Z04 eller Z05, varken anläggning eller ärende finns hos bolaget. Inte anvisning (Z26) eller mottagning av el (Z70) | Personen väljer "Vi känner inte igen anläggningen" | ERC 40, FTX 105 | PRODAT 26.A §3.3. KS ACK-08, ACK-T25 (Z05, Z06), ACK-T33 (även Z04) och tabellen "Vad som stoppar vad" i KS 3.2 |
| Z04 som svar på eget byte (Z22, Z23), anläggningen finns men ärendereferensen är inte bolagets | Personen väljer "Ärendereferensen är inte vår" | ERC 42, fält 226 | PRODAT 26.A §3.3. KS ACK-08 och tabellen i KS 3.2: okänt ärende besvaras med ERC 42 och fältnummer. ACK-T26 visar samma fält för Z14 |
| Personen väljer rätt byte | Ordinarie prövning avgör. Stämmer den skickas ja, annars skickas inget | ERC 100 | KS ACK-06, ACK-08 |
| Upprepat meddelande-id | Automatiskt | ERC 40, FTX 103 | KS ACK-09 |
| Z06 eller Z10 för okänd anläggning | Automatiskt | ERC 40, FTX 105 | KS ACK-T25 |
| Z14 med okänd ärendereferens | Automatiskt | ERC 42, fält 226 | KS ACK-T26 |
| Z10 med samma nya och gamla mätarnummer | Automatiskt | ERC 42, fält 224 | KS EL-T21 |
| Olika undertyper, flera eller upprepade referenser, rad utan identitet, eller känd anläggning som inte stämmer | Inget entydigt svar. Nätägarens kontakt visas | ingen | KS ID-05 och Q22. Ingen kod hittas på |

"Samma ärende igen" (ERC 40, FTX 104, KS ACK-10) erbjuds inte. Efter ett återtag ska ett nytt Z04 godkännas (AT-59), och systemet kan inte skilja lägena säkert.

## Så fungerar det

| Krav | Så fungerar det |
|---|---|
| Vem | Aktiv ägare i det egna bolaget, personer med dagens skrivrätt, och superadmin. Prövas i databasen med den inloggades session |
| Smal rätt | Ägaren får bara spara valet. Kvittensen skapas av samma automatik och samma väg som i dag |
| Ett svar | Valet låser meddelandet. Finns ett svar redan sparas inget. Kvittensvägens egna spärrar gäller |
| Sökning | Superadmin söker i alla bolag. Andra söker i bolaget som fick meddelandet och får annars "Finns inte hos er". Skyddade kunder visas som i dag |
| Annat bolag | Visas bara för superadmin. Kan inte kopplas. Svaret går från bolaget som fick meddelandet |
| Stänga | Uppgiften stängs själv när svaret är köat. För hand krävs en anteckning om hur nätägaren fick svaret. En stängd uppgift utan svar öppnas igen vid nästa prövning |
| Kanal | Uppgiften finns bara för PRODAT, därför alltid Ediel. Mejlsvar byggs i en egen del |

## Kontrollsumma

`20270120680140_answer_grid_owner.sql` sha256 `8ccd4136e453f87baeeaaaa963dc99470a48d2070486dd19b7466816b5fa6cb6`
