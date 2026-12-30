# Facit för steg 3, 4 och 5. Skrivet innan fallen kördes

Källor: `docs/billing/rounding-policy.md` (AVR), regelmatris v57, kravspecifikationen (KS), planens ägarbeslut (ÄB). Saknas källa: BLOCKERAD.
Alla belopp räknas med egen räknare i heltal (tiotusendels öre), aldrig med systemets kod.

## Steg 3
| Fall | Rätt svar | Källa |
|---|---|---|
| MAIN03.01–03 | November 2026: 30 dygn och 720 timmar, varje värde har exakt ett källmeddelande, inget värde saknas eller räknas två gånger. Varje fil läses en gång. | ÄB, MV |
| MAIN03.04 | Underlagets kWh = summan av de gällande värdena. | MV |
| MAIN03.05 | Avbrott eller ny körning: samma underlag, inga dubbla rader. | plan |
| MAIN04.01–03 | Utkast = Σ(timme × spot) + påslag + månadsavgift, radvis avrundat; moms 25 % på summan; samma utkast vid upprepning. | AVR 1–2 |
| MAIN04.04, 04.05 | En behörig person räcker. Upprepat godkännande ändrar inget. | ÄB |
| MAIN05.03–06 | Samma fil två gånger ger samma byte. Utloggad nekas. Saknat eller ogiltigt id ger 400 eller 404, aldrig 500. | plan |
| SITE01.01–05 | Två anläggningar har var sitt underlag. Ingen kWh eller avgift på fel anläggning. Avslutad anläggning faktureras till slutdagen. Olika elområden får var sitt pris. | plan |
| TERM01.01–04 | Bindning räknas i kalendermånader, med sista dagen i kortare månad: 31 jan + 1 = 28 feb, 29 feb 2028 + 12 = 28 feb 2029. Tillsvidare har ingen slutdag. | avtalskod, plan |
| TERM01.05 | Ändrat pris gäller från sin dag. Äldre period behåller sitt pris. | plan |
| TERM02.01 | Viktat: 1 kWh × 1,00 + 3 kWh × 0,20 = 1,60 kr (snittet hade gett 2,40). | plan |
| TERM02.02, N16 | Negativt spotpris ger negativ elrad. Solel: spot minus 2 öre, lägst 0 öre. Förbrukning och produktion är skilda. | ÄB |
| TERM02.03 | 0 kWh ger månadsavgiften och inget annat. | plan |
| TERM02.05–07 | 28 mars 2027: 23 timmar, 92 kvartar. 31 oktober 2027: 25 timmar, 100 kvartar. De två timmarna 02 är olika tider i UTC. | svensk tid |
| TERM02.08 | 100,015 blir 100,02 och 0,015 blir 0,02; moms 25,01 på summan; 125,05. | AVR, ägarens fall |
| TERM03.01–05 | Bara leveransdagarna. Dag 1 i nya perioden hör till den nya. Månadsavgift enligt avtalet. | N11 |
| DELIVERY01.01, 02, 04, 05 | Fakturans e-post och adress = kundens fakturauppgifter vid godkännandet. Saknad adress stoppar med tydlig orsak. Senare ändring ändrar inte godkänd faktura. | plan |
| BILLNEG01.01, 02 | Två samtidiga: ett utkast, en godkänd, en händelse. | plan |
| BILLNEG01.03, MAIN05.02 | Samma fil igen ger samma rader och byte. | plan |
| BILLNEG01.04, N19 | Ny E66: utkast märks, godkänd faktura är orörd, rättelse blir egen spårbar post. | KS MV-06 |
| BILLNEG01.05 | Hel kredit speglar beloppen exakt och pekar på originalet. | AVR 3 |
| CUSTODY01.03–05 | Låst källa går inte att radera. Fristående post får rensas enligt regel. Återläst kopia har samma kontrollsummor. | plan |
| N12 | Ångrat före start: återtag sänds eller begärs, ingen leverans, ingen faktura, varning visas. | KS EL-06, AT-20 |
| N13 | Fullständigt avtal går vidare utan granskare. En avvikelse blir ett ärende. | ÄB 2026-12-29 |
| N14, N15 | Osäker eller styrande text i en bilaga ändrar inget. Ärende skapas. | ÄB |

## Steg 4
| Fall | Rätt svar |
|---|---|
| AUTH01.01–05 | Eget bolag läses. Kundroll och annat bolag nekas. Utloggad nekas. Bolagsbyte visar bara valt bolag. |
| AUTH01.06 | Ingen servicenyckel i det som skickas till webbläsaren. |
| API01.01–05 | Giltig partner skapar. Fel bolag eller för smal behörighet ger 401 eller 403. Samma nyckel igen ger samma svar och ingen dubblett. Utgången fullmakt nekas. |
| EVENT01.01–05 | Fel signatur nekas. Samma händelse två gånger ger en effekt. Fel hos mottagaren ger nytt försök, inte "klart". |
| UI01.01–05 | Sidan visar samma id, belopp och status som databasen. Fel visas med orsak och nästa steg. |
| N21 | Nytt bolag har inga uppgifter från andra och visar vad som saknas. |

## Steg 5
N22: varje sänt meddelande har svar eller ärende. Varje mottaget meddelande har svar eller ärende. Inget finns i fel bolag. Två körningar från tomt ger samma antal. N20: SENARE.
TERM02 ånger: 14 dagar efter 10 december 2026 är 24 december. Julafton, juldagen, annandagen och söndagen 27 december räknas inte som sista dag, så sista dagen är måndag 28 december (lagen om beräkning av lagstadgad tid).
