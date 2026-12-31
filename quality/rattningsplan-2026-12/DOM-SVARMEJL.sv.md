# Dom: svara på nätägarens mejl i samma tråd

Bygger på E2 (`claude/ratta-e2-automatiska-varden-20261231`). Migreringen måste vara körd innan koden driftsätts. Schemafil, databastyper och fingeravtryck tas av det vanliga exportflödet. Inget riktigt mejl har skickats.

| Krav | Så fungerar det |
|---|---|
| Vem | Superadmin i alla bolag, aktiva ägare i sitt eget bolag. Ingen andra person |
| Mottagare | Bolagets godkända nätägarkontakt. Aldrig ur mejlets text. Saknas den leder sidan till kontaktuppgifterna |
| Avsändare | Brevlådan som mejlet kom till, med bolagets namn. Finns den inte: bolagets egen, och bytet visas |
| Samma tråd | In-Reply-To och References från det sparade mejlet, prövade mot otillåtna tecken |
| Utskick | Befintlig utkorg med alla spärrar, även godkännandet av första mejlet |
| Dubbletter | Samma text på samma mejl ger ett svar |
| Förhandsvisning | Krävs. Ändras adress, brevlåda, ärende eller text måste svaret visas igen |
| Synligt | På mejlets sida och på kundkortet |
| Bilagor | Ingår inte ännu. Det står i rutan |

## Kontrollsummor (sha256)

- `20270120680160_manual_mail_reply.sql`: `0f36e50f61f79e2850b6783a946b8c4840b43cd07f8683b6a3abff6d55230447`
