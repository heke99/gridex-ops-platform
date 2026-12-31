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

- `20270120680550_manual_mail_reply.sql`: `acee8567a86936b11295db5e2ba1392158bce2291b59e7e56b4e0c6fd4605ccf`
