# Del 32 – hinner 1 000 kunder få svar?

**Kön kan klara 1 000 svar inom 30 minuter under provets antaganden. Ett långsammare prov lämnade svar kvar.** Provet avser behandlingen av inkommande meddelanden utanför E66-omgångarna. Det mäter inte tiden innan ett mejl tagits emot, nätverkstid, väntan på en användare eller faktisk leverans ur utkorgen.

## Lokalt prov

[Prov av motorn](../../__tests__/r4456-inbound-answers-first.test.ts) med ett syntetiskt meddelande per kund, 1 000 olika id, två arbetare, högst 400 meddelanden per hämtning och en ständig E66-kö. Den simulerade klockan debiterar hela tiden per meddelande även om två arbetar samtidigt. Den ger ingen tidsvinst för parallell körning. Vi lägger första körningen sex minuter efter ankomst och börjar sedan en ny var sjätte minut. Det är ett valt provintervall, ingen garanti om schemaläggningen.

- Vid 300 ms per behandling hanterade motorn 400, 400 och 200 svar. Det sista blev klart vid minut 19. Alla id kom med i ordning och inget blev kvar. Första hämtningen varnade för stor kö efter sex minuter. Nästa två varnade för väntetiden på tolv respektive arton minuter, även när bara 200 återstod.
- Vid tio sekunder per behandling fanns en kö kvar efter fyra omgångar som började vid minut 6, 12, 18 och 24. Varje omgång varnade. Inget id tappades. Det finns då ingen grund för att lova leverans inom en halvtimme.
- [Databasprovet](../../__tests__/r4456-inbound-answers-waiting.test.ts) kontrollerar även kön mellan bolag, ålder från mottagning, reserverade svar, omtag och uppdelning mellan test och produktion. [Sidprovet](../../__tests__/ediel-poll-routing-outcome.test.ts) kontrollerar den synliga varningen.

## När det larmar

680648 räknar alla väntande i samma miljö, även under pågående reservation. Det äldsta svaret räknas från det tidigare av kötid och mottagningstid. Saknas mottagningstid används skapelsetiden i dess ställe. Varning ges direkt när fler än 400 väntar eller när äldsta svaret har väntat minst tio minuter. Från 30 minuter är texten skarpare. Även en saknad mätning ger varning.

Mottagningen skriver en varning i loggen vid hämtningen och markerar körningen i historiken under inkommande mejl. Kötal och ålder avser hämtningstillfället. Inga kund-id ingår i varningen. Kontrollera utkorgen och de enskilda tidsfristerna innan fler åtgärder vidtas. Larmet skickar inget mejl. Om hela jobbet står stilla krävs fortfarande separat bevakning av utebliven körning.
