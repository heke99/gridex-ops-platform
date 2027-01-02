# 39 – Capway

Inga konton har ändrats. Inget har skickats till Capway, en kund eller ett annat bolag. Allt provades lokalt med påhittade uppgifter. Inga nya databastabeller behövdes.

## Före sändning

- Bara uttryckligen angivna 0, 6, 12 och 25 procent godtas. Även motsvarande andelar i databasen godtas. En okänd sats, exempelvis 7 eller 24,9 procent, får aldrig koden för noll procent. Beloppen kontrolleras i ören. En beskattad rad får skilja högst ett öre på grund av fördelning av avrundning. Noll procent kräver noll moms.
- Bolaget måste ange tjänst, betalningsprodukt och leveranssätt för den valda miljön. Koder för betalning, utskrift och blankett måste vara ifyllda eller uttryckligen bortvalda med `null`. Ett tomt fält eller en saknad inställning räcker inte. Ingen annan kunds eller miljös inställningar lånas.
- Kontroll sker innan förfallodagen registreras och innan sändning påbörjas. Vid stopp lämnas ett öppet ärende för bolaget, kunden och fakturan. En omkörning återanvänder ärendet. Den som handlägger behöver kontrollera den låsta fakturan eller bolagets inställningar. Beräkningen ändras aldrig här.

## När någon hämtar status

Varje läsning från leverantören får ett separat kvitto i bolagets befintliga granskningslogg, `audit_logs`, med åtgärd `capway_status_reconciled`. Kvittot gäller den enskilda fakturaposten och visar om uppgifterna stämde överens, skiljde sig, saknades eller inte kunde tolkas. Det jämför fakturans och köpets status vid läsningens början med de två uppgifterna i leverantörens fakturasvar. För ekonomi, köp och återkrav sparas vilka svar som saknades. Inga kundadresser, råa svar eller externa feltexter sparas i kvittot. Misslyckad lagring ger ingen bekräftelse.

Den vanliga återrapporteringen styr fortsatt bokförda betalningar, köp, krediteringar och tidpunkter. Äldre svar får inte skriva över dem. Vid avvikelse eller utebliven återrapportering måste en handläggare utreda skillnaden. Ingen ny automatisk körning har lagts till.

## Återstår före användning

Bolagets kodvärden och vilka fält som får väljas bort måste bekräftas av leverantören före drift. Det går inte att avgöra med lokala prov. För flera enheter, kredit och finansiering kvarstår behovet av verkliga godkännandekvitton enligt [tidigare genomgång](../vaga-20270107/CAPWAY.sv.md). Inget sådant prov ingick i uppdraget.

## Lokala prov

Vitest kördes med nätspärr och en arbetare. Först visade de nya proven 24 fel i moms och koder samt sex fel i avstämningen. Efter rättningen gick följande igenom.

- 193 prov i tio filer för Capway, köp, månadsavstämning, skyddade uppgifter och avdrag.
- 95 prov för status, behörighet och separation mellan bolag.
- 17 prov med databas i minnet för avdrag och överföring. Två försök med okänd moms gav ett enda ärende och inget leverantörsanrop. Ett avstämningskvitto kunde läsas tillbaka i rätt bolag.
- Även provet för rättelser efter uppskattad förbrukning gick igenom i en separat körning tillsammans med belopps- och filproven. De tidigare kontrollerna av exempelfilernas exakta innehåll är kvar.

## Motprov efter granskning

En faktura med felaktig moms eller saknade koder som redan väntar på nytt försök läggs åt sidan för kontroll. Under lås kontrolleras att bolag, export, status och tidpunkter fortfarande stämmer. Ingen ny försökstid sätts. Med två bolag och plats för en faktura åt gången kan det andra bolaget få sin tur. Uppdateringsfel och samtidiga ändringar har egna motprov.

Endast exakta kända köpbesked godtas vid avstämningen. Exempelvis räknas inte `NotPurchasedWithoutRecourse` som ett godkänt köp. Avstämningen ändrar inte den signerade återrapporteringen.
