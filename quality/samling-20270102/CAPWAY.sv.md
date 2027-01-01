# Capway inför första fakturan

Läsgranskning av samlingen med runda 7. Inga anrop till leverantören. Underlaget är [integrationsbeskrivningen](../../docs/gridex-batch-1-2-5-3-capway-foundation.md), [de två fakturaexemplen](../../docs/billing/capway-exempel-produktion.json), [leverantörsvalet](../../docs/ops-invoice-providers-and-file-export.md) och [betalningsvillkoren](../../docs/billing/billing-configuration.md). Exemplen är underlag för jämförelsen. De visar inget godkännande från Capway.

## Vad som återstår

| Kontroll | Vad koden gör | Bevis som behövs före användning |
|---|---|---|
| Anslutning | I lib/integrations/billing/capway använder auth.ts formulär, client credentials, valfria scope och audience samt tidsbegränsad cache. Testknappen i app/admin/billing/integrations/actions.ts gör en Ping. | Bekräfta format, miljö och behörigheter för faktura och köp per bolag. En godkänd Ping visar bara att anslutningen fungerar. |
| Leverantörskoder | payloadBuilder.ts använder bland annat Invoicing och INVOICE som reservvärden via inställningarna. Betalnings-, utskrifts- och blankettkod kan vara tomma. Varken debtGroup eller accountChartCode sätts på fakturaraderna. Båda saknas också i exemplens rader. | Begär godkänd kodlista för varje bolag, kanal och tjänst. Fastställ uttryckligen vilka tomma eller utelämnade fält som godtas. |
| Belopp | Exemplen med 1 000 enheter har 760 i både itemNetAmount och rowPrincipalAmount. Byggaren sätter hela nettot på båda, med separat moms och includingVAT avstängt. Den kontrollerar ören mot låsta rader. | Kontrollera privat och företag med samma antal, avrundning, negativa rader och nettokrediter. Begär kvitto på att raderna aldrig multipliceras en gång till. |
| Moms | vatCodeForRate i payloadBuilder.ts avrundar till helt procenttal. Förutom 25, 12 och 6 faller även okända nivåer tillbaka på SE0. | Avvisa okänd eller saknad sats före export om den inte redan avvisats uppströms. Prova saknad sats, 7 procent, 0, 6, 12 och 25. Noll ska kunna styrkas. |
| Betalningsvillkor | Den frysta fristen förs över som paymentCondition och dueDate. Byggaren ensam har ett golv på en dag och standard 20. Policyn anger minst 20 för nya fakturor. | Följ godkännande till det slutliga meddelandet med 19, 20 och 30 dagar. Äldre låsta villkor måste behållas. |
| Köp och omtag | client.ts skapar via PUT och har separat köp. lib/billing/invoiceApprovedDispatch.ts har spärr mot nytt köp vid osäkert resultat. | Bekräfta vanlig fakturaservice, köp med respektive utan regress samt manuellt läge. Stäm av både förlorat skapandesvar och förlorat köpsvar mot samma faktura. Kräv ett enda köp. |
| Händelser | lib/billing/providerWebhooks.ts och providerEventProcessor.ts kopplar och behandlar händelser. Den interna läsningen i provider-status/route.ts hämtar faktura, ekonomi, köp och regress. Den sparar inte läget. | Bestäm vilket flöde som ansvarar för status, hur en utebliven händelse hämtas och vem som följer upp. Visa att dubletter, sena besked, delvis svar och fel bolag hanteras. En uppdaterad vy bevisar inget sparat läge. |
| Tvist och kredit | Intern väg för tvist finns. Negativ total kan ge debtPrincipalType 2. Klientmetoden deprecate saknar direkt anrop i app och lib. | Bekräfta om makulering behövs utöver kredit, hur ursprungsfakturan kopplas och hur en bestridd faktura stoppas och återupptas. Begär separata kvitton för kredit och tvist. |

## Beslutsunderlag

Bifoga leverantörens godkända fältlista, testmiljö, bolag, scenario, maskerat referensnummer, förväntat och mottaget belopp i ören, händelseordning och slutstatus. Godkänn varje finansieringsform separat. Spara inga kunduppgifter eller autentiseringsuppgifter i ärendet. Dokumentationen i repot räcker inte för att intyga driftklar leverans.
