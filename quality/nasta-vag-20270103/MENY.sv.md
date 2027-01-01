# K. Bolagsägarens 32 menyval

Provad Ops-version `d4fe4f3fbd06f1e656bcaa3d4e4a6ecb934d8d62`. Bredd 390 och 1280 px, höjd 900 px. Den viktigaste bristen gäller inställningarna för marknadspriser.

## Åtgärda först

1. **Marknadsdatapolicy** i `app/admin/pricing/market-sources/page.tsx`, runt rad 31–48. När listan med priskällor inte kan läsas visas endast sidhuvudet, precis som vid en lyckad tom läsning. Om källan kan läsas men bolagets inställningar saknas på grund av läsfel är Spara policy aktiv med påhittade standardvärden. I ett lokalt motprov syntes inaktiv, prioritet 100 och 180 minuter vid läsfel. Samma källa med korrekt läsning gav aktiv, 7 och 60 minuter. Sparfunktionen i `actions.ts` skulle skriva formulärets värden. Visa ”Priskällorna eller bolagets val kunde inte läsas. Försök igen.” Dölj formulär och testknapp vid endera felet. Visa ett separat tomläge när källorna har lästs utan fel. Prova även en källa som faktiskt saknar egna inställningar.
2. **Mätvärdesarkiv** i `app/admin/ediel/metering-archive/accessContext.ts` och `page.tsx`. När kontrollen av arkivbehörighet misslyckas står det ”Välj ett bolag där du har åtkomst” även med valt bolag. Visa ”Behörigheten kunde inte kontrolleras. Försök igen.” Håll arkivet stängt. När kontrollen lyckas men själva listan inte går att läsa syns redan ett tydligt fel. De fyra fallen i motprovet är läsfel vid behörighetskontroll, behörighet saknas, läsfel vid listning och lyckad tom lista.
3. **Språk**. Byt ”superadmin”, ”go-live” och ”live” på Bolagsinställningar till ”Gridex behöver godkänna driftstarten först”. Skriv ”Brevlåda för elmarknadens meddelanden” för ”Ediel-mailbox”. Vid kundregistrering bör uppmaningen om ”Ediel-id och rutten” kortas till ”Be Gridex kontrollera att nätägaren kan ta emot meddelanden”. I Energidelning räcker ”Svar som väntar på beslut” i stället för ”S-läge”. Behåll åtskillnaden mellan sommartid och vintertid, med klockslag som exempel före UTC-värdet. Byt ”Driftantal kunde inte hämtas” på Översikt till ”Antalet brådskande ärenden kunde inte hämtas”.

## Så genomfördes provet

- Menyn hämtades från `getAdminNavigationGroups` för `company_admin` i bolagsvyn med alla synliga menyval. En lokal provanvändare och ett påhittat bolag användes. Sidkomponenter, administratörslayout och Tailwind-stilar renderades lokalt. Inloggning, Next-navigering, länkkomponenter och databasanrop ersattes med provsvar.
- Två lägen per vy och bredd gav 128 sidvisningar. Grundläget har tomma listor och begränsade provsvar. På vissa sidor leder det till en reservvy redan i grundläget. I felläget misslyckas dataläsningarna utom det valda bolaget. För de 15 vyer som kastade fel lades den befintliga felkomponenten in manuellt. Felgränsens inkoppling i en körande Next-server provades inte. Två riktade motprov med fyra varianter vardera gav 16 ytterligare sidvisningar.
- Ingen sida blev bredare än fönstret. Kontrollen av text utanför sidan undantog avsiktligt rullbara och dolda ytor. 26 olika lokala sökvägar i sidinnehållet hade motsvarande sida eller exportfunktion. Inget rått provfel syntes.
- 82 synliga knappar i grundläget och 54 i felläget tog emot lokala klick, räknat över båda bredderna. Klicket stoppades innan något kunde skickas. Alla 86 skicka-knappar hörde till ett formulär. Utfällbara avsnitt öppnades och stängdes 60 respektive 32 gånger. 26 respektive 6 ofullständiga formulär underkändes av webbläsarens inbyggda kontroll.
- Sju menyknappar provades dessutom med den körande React-komponenten i båda bredderna. Fler verktyg, Mer i Kunder, Resurser, Mer och Alternativ i Registrera kund, Snabbfilter samt Inställningar öppnade en provmeny. Pil ned flyttade fokus till det första valet. Escape stängde menyn och återförde fokus. Försök igen anropade en lokal provfunktion vid båda bredderna. Inga menyval eller formulär skickades.
- Inga synliga knappar var avstängda i de två lägena. Tre låsta fält hade förklaring. Nätägare och elområde saknade val vid kundregistrering och bolaget var inte godkänt för drift i Bolagsinställningar. En aktiv knapp vid läsfel är däremot en risk på sidan för marknadspriser enligt ovan.
- Avgränsning. Detta täcker menyvyerna med syntetiska data, inte samtliga undersidor, behörigheter, laddade kundrader eller verkliga knappar för sparande och utskick. En nätspärr användes i Node och alla externa sidförfrågningar avbröts i Chromium. Inga riktiga tjänster kontaktades.

## Läsfel per menyvy

”Gemensamt fel” betyder att vyn kastade fel och den gemensamma komponenten visade ”Adminvyn kunde inte laddas” med Försök igen. Av de 17 övriga visade 15 ett eget meddelande om läsfel. De två avvikelserna återges ovan. Ett separat motprov med läsfel i `supplier_switch_requests` gav samma vy för Byten och flyttar.

| Vy | Sökväg | Vad användaren ser vid fel |
|---|---|---|
| Översikt | `/admin` | Flera antal kunde inte hämtas. |
| Lagkrav mot kund och nät | `/admin/operations/lagkrav` | Uppgifter kunde inte läsas med aktuell behörighet. Uppmaning att ladda om. |
| Händelser | `/admin/events` | Gemensamt fel |
| Portföljöversikt | `/admin/analytics/portfolio` | Gemensamt fel |
| Kunder | `/admin/customers` | Gemensamt fel |
| Fullmakter | `/admin/powers-of-attorney` | Gemensamt fel |
| Nya webbansökningar | `/admin/website-applications` | Gemensamt fel |
| Registrera kund | `/admin/customers/intake` | Både gemensam varning och fyra varningar för olika grunduppgifter. |
| Ärenden | `/admin/arenden` | Ärendena kunde inte läsas. Ladda om senare. |
| Meddelanden | `/admin/messages` | Gemensamt fel |
| Radering av kunduppgifter | `/admin/gdpr` | Gemensamt fel |
| Fakturor | `/admin/billing` | Gemensamt fel |
| Fakturapartner | `/admin/billing/integrations` | Gemensamt fel |
| Fakturainställningar | `/admin/billing/settings` | Gemensamt fel |
| Produktion | `/admin/billing/production` | Separata läsfel för inställningar och listor. Läs in igen. |
| Byten och flyttar | `/admin/operations/switches` | Leveransärendena kunde inte läsas. Läs listan igen. |
| Mätvärden | `/admin/metering` | Gemensamt fel |
| Maxeffekt att granska | `/admin/ediel/e66-peak-reviews` | Granskningarna kunde inte läsas. |
| Mätvärdesarkiv | `/admin/ediel/metering-archive` | Uppmaning att välja bolag trots att ett bolag är valt. |
| Lagringstid för mätvärden | `/admin/ediel/metering-retention` | Uppgifterna kunde inte läsas. Försök igen. |
| Analys | `/admin/analytics` | Analysunderlaget kunde inte läsas. Minska urvalet eller försök igen. |
| Utskick | `/admin/outbound` | Gemensamt fel |
| Datakvalitet | `/admin/data-quality` | Antalen kunde inte läsas. |
| Energidelning | `/admin/ediel/energy-sharing` | Svar och begäranden kunde inte läsas med aktuell behörighet. |
| Prövningar och frister | `/admin/ediel/rule-reviews` | Prövningarna kunde inte läsas med aktuell behörighet. |
| Elproducenter | `/admin/ediel/producer-mandates` | Uppgifterna kunde inte läsas med aktuell behörighet. |
| Sistahandsleverans | `/admin/ediel/last-resort` | Ärenden och formulär kunde inte läsas. Försök igen. |
| Avtal | `/admin/contracts` | Gemensamt fel |
| Marknadsdatapolicy | `/admin/pricing/market-sources` | Enbart sidhuvud eller felaktiga standardvärden vid delvis läsfel. |
| Bolagsinställningar | `/admin/company-settings` | Gemensamt fel |
| Kundinloggning | `/admin/customer-login` | Inloggningens status kunde inte läsas. Försök igen eller kontakta support. |
| Revisionslogg | `/admin/audit` | Gemensamt fel |

## Upprepa lokalt

1. Använd angiven Ops-version med installerade beroenden, Node 24 och Chromium. Kör helt lokalt mot låtsasbolaget. Välj bolagsvyn med rollen `company_admin`. Ange fönstret 390 × 900 och därefter 1280 × 900. Blockera nätverk och ersätt alla serveråtgärder med en lokal funktion som avbryter.
2. Gå igenom tabellen med tomma listor, därefter med simulerat läsfel (503) för allt utom provbolaget. Öppna utfällbara avsnitt, kontrollera sidbredd och fältförklaringar och avbryt klick innan formulär skickas. Jämför varje feltext med tabellen.
3. Vid marknadspriser, prova fel vid hämtning av källor, tom lista, en källa med fel vid hämtning av bolagets val och samma källa med aktiv, 7 och 60. Vid arkivet, upprepa de fyra behörighets- och listfallen i punkt 2 under Åtgärda först. Prova även menyknappar och Försök igen med lokala funktioner. En lyckad rättning ska visa olika texter för tom lista och fel samt förhindra ändring vid läsfel.
