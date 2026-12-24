# Ediel efter en databasåterställning

**Låt sändningen vara avstängd tills varje möjlig leverans har stämts av.** Ett meddelande som redan har accepterats hos transportören kan stå som köat i en äldre kopia. Även pausen kan ha försvunnit. Följ även [den allmänna återställningsplanen](../backup-restore-checklist.md) för arkiv, fakturor, övrig e-post och personuppgifter.

## Innan en kopia ansluts

1. Incidentansvarig noterar återställningspunkten och stopptiden i UTC. Pausa varje berört bolag med **Pausa sending** i produktionsberedskapen. Stoppa schemalagda jobb, manuella sändningar, omförsök och gamla arbetare, inklusive dem som kan skapa kvittenser. Kontrollera särskilt `/api/ediel/outbox/process` och inkommande post. Säkra nytillkommen post för senare behandling.
2. Isolera kopian från alla utgående transportvägar redan före start. Håll även gamla instanser isolerade. Kontrollera att inga anrop når leverantören. Ett redan påbörjat anrop kan avslutas efter stoppet. Bevara därför även sena besked. Kontrollera pausen igen efter återläsning i `ediel_production_state` och `ediel_send_locks`.
3. Säkra en oberoende journal för hela luckan och alla försök som var pågående vid återställningspunkten. Använd bevarade transaktionsloggar eller en senare intakt kopia, transportörens journal, arkivkvitton och motpartens svar. Skydda underlagen enligt ordinarie åtkomstregler. Lägg inga råfiler eller kunduppgifter i incidentloggen.

## Avstämning före omstart

| Kontroll | Åtgärd |
| --- | --- |
| Kö och transport | Stäm av `ediel_messages`, `ediel_outbox` och försöken och reservationerna i `gridex_ediel_transport` respektive `gridex_outbound_dispatch`. Sök även efter rader som helt försvann under luckan. Matcha bolag, miljö, juridisk part, transportavsändare, mottagare, originalets SHA-256, UNB, UNH, försöks-id och transportörens meddelande-id. |
| Redan accepterat eller oklart | Sänd inte igen, även om status är `prepared` eller `queued`. Detsamma gäller delvis accepterat, påbörjat, saknad kvittens, arkivspärr eller motsägande besked. Granska i `/admin/ediel/outbox` och meddelandets avstämning. Kontakta transportören och vid behov motparten. En passerad låstid bevisar inget om leverans. |
| Nummer | Kontrollera `gridex_ediel_wire_namespace.reservations` mot samtliga original, även skapade men ännu osända. Stäm av avsändarens nummerserie över alla företrädda bolag. Håll hela den berörda serien avstängd vid lucka. Ett ledigt nummer i kopian kan redan ha använts. |
| Frister | Jämför `ediel_sla_timers` med ursprungliga mottagnings- och sändningstider och kvittenser. Identifiera försvunna, återöppnade och förfallna frister. Eskalera förfallna eller oklara ärenden direkt. Behåll ursprunglig tidsgrund. Starta aldrig om fristen från återläsningstiden. |

**Om bevis saknas eller återställd kö skiljer sig från journalen, behåll isoleringen.** Återläs i första hand en kontrollerad, sammanhängande återställningspunkt med fullständiga försök, kvitton och reservationer. Om en sådan saknas krävs separat beslutad återställning av saknade uppgifter och ny avstämning. Ändra inga statusfält för hand, radera inga lås och använd inte omköning eller nya referenser för att komma förbi en oklar leverans.

Dokumentera avstämningsbeslut per bolag och delad avsändare. Kontrollera att endast styrkt osända, fortfarande giltiga uppdrag är valbara och att inga gamla arbetare körs. Använd ordinarie behörig återstart med aktuell beredskapskontroll och torrkörning via **Godkänn bolaget för produktion**. Öppna först avstämda flöden och följ upp första körningens unika försök, kvittenser och larm. Stoppa vid avvikelse.

## Upprepa lokalt

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-outbox-restore.test.ts` från projektroten. Provet skapar tre syntetiska bolag i PGlite och återläser två fristående databaskopior. Händelsetiderna simulerar två timmar. Provdata representerar transportbesked och frister. Ingen transportör anropas. Provet kör den riktiga köhämtningen och nummerreservationen i engångskopior. Kör aldrig dessa skrivande prov som hälsokontroll i drift.

I den äldre kopian erbjuder kön två poster varav en redan accepterats. Ett gammalt sändningslås övergår till osäker leverans. En försvunnen UNB-reservation tillåter återbruk i annat bolag, en löst frist ser förfallen ut och en ny saknas. I den kompletta kopian erbjuds endast de två osända posterna, nästa hämtning är tom och nummeråterbruk stoppas. Provet visar varför den äldre kopian ensam inte kan garantera enkel leverans. Det verifierar inte leverantörens återställningstjänst eller en verklig sändning.
