# 94 · Partnerunderlag för elhandel

Provet i `__tests__/invoice-partner-basis.test.ts` bygger syntetiska fakturarader och läser tillbaka XML, JSON, CSV och Excel samt granskar Capways anropsdata lokalt. Det omfattar uppmätt, helt och delvis uppskattad förbrukning samt kredit och ny debitering. Inget har skickats. XML är kontrollerad för välformning. Partnerns schemavalidering, import och kundvy återstår.

Vid 1 kr/kWh exklusive moms motsvarar uppskattade 120 kWh 150 kr inklusive moms. Rättelsen krediterar hela den preliminära debiteringen med −150 kr och debiterar uppmätta 100 kWh med 125 kr. Skillnaden är −20 kWh och −25 kr inklusive moms.

- Nordfins XML har `ConsumptionBasis` med `MEASURED`, `ESTIMATED`, `MEASURED_WITH_ESTIMATE` eller `RECONCILIATION`. `InvoiceType` skiljer kredit från debet. Rättelsen anger roll, ursprungsmånad, preliminär och slutlig mängd samt differens. JSON har motsvarande uppgifter i `electricity`.
- Nya CSV- och Excel-filer med uppskattning eller rättelse får en sista kolumn, **Förbrukningsunderlag**. Äldre leveranser återges med sin tidigare layout.
- Capways `debts[].description` anger nu helt eller delvis uppskattad förbrukning, kredit av preliminär debitering eller slutlig debitering efter rättelse. Provet kontrollerar även nettobelopp, moms och typ 2 för kredit respektive 1 för debet.

## Frågor inför ett separat godkänt partnertest

1. **Nordfin** Vilken version av importspecifikationen och XSD gäller för vår klientprofil och vilket ClientId gäller i prov? Godtas ovanstående elblock, koder och rättelsefält? Hur visas de för kunden?
2. **Nordfin** Vilket element och vilken sökväg kopplar hel- och delkredit till originalet? Är värdet vårt fakturanummer eller ert import-ID? Skicka godkända exempel för båda. [Frågan om originalreferens](../../docs/billing/nordfin-credit-reference-request.md) är fortsatt öppen. Ingen referens har gissats.
3. **Capway** Vilken tjänst, produkt, betalningskod, mall och kanal gäller i prov? Syns hela beskrivningen på fakturan, med vilken maxlängd? Behövs strukturerade fält för uppskattning, rättelsemånad och mängder? Vilket fält och ID länkar krediten till originalet?
4. **Båda** Bekräfta tecken för huvud, rader, kWh och moms vid kredit, avrundning i ören, hur noll anges samt om sista leveransdagen ingår. Godtas kredit och slutlig debitering tillsammans eller måste krediten först kvitteras? Vem sätter OCR och får betalningsreferensen vara tom?
5. **Båda** Vilka nycklar förhindrar dubbletter efter uteblivet svar? Hur hämtar vi kvitto eller status med fil- eller anrops-ID, radfel, godkända belopp och bevis på kopplingen till rätt original? Hur hanteras en delvis avvisad leverans?
