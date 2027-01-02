# 84. Kundkortet och Ärenden

På kundkortets flik Ärenden går det att välja läge, typ, nätägare, datum och söktext. Utan valt läge visas de fyra listorna. När fler än 20 ärenden finns i en lista följer kund och urval med till Visa alla. Kundkortets bolag och kund styr läsningen även om andra id står i sökfältens adress.

På kundkortet och när en kund är vald i Ärenden visas fakturautkast under Behöver åtgärd för den som får läsa fakturaunderlag. Finns en exportrad går länken till granskningen, annars till kundens fakturering. Ett utfärdat utkast försvinner ur listan. Översikten för alla kunder läser inga utkast. En exportrad används bara som länk, inte som en extra post. Ingen faktura ändras.

Under både Ärenden och Fakturering finns Visa och filtrera alla mätvärden. Välj månad, anläggning eller förbrukning och produktion. Månaden följer periodens start i svensk tid. Tabellen visar 48 mätvärden i taget och tidsförskjutningen skiljer höstens båda upprepade timmar åt. Den som har läsrätt ser aktuella värden med period och energi, även från äldre månader. Ersatta värden och värden i karantän ingår inte. Tvåmånadersöversikten över kompletta dagar finns kvar.

## Lokal kontroll

- I en lokal databas har samma provkund ett väntande byte, ett nekat byte, ett mejlärende hos nätägaren, en uppgift om saknade värden och ett fakturautkast. Kortet och Ärenden jämförs för varje urval. Den ursprungliga begäran och mejlärendet ska räknas en gång.
- Antalet timvärden för 28 dagar jämförs med hela den sidindelade listan. En annan bolagsanvändare ska inte se värdena. Provet omfattar även läsrätt till utkast, ett annat bolags utkast och en redan utfärdad faktura.
- Kör `__tests__/case-overview-live.test.ts` och `__tests__/case-overview-page.test.ts` med Vitest. Den första använder databasens radregler och renderar komponenterna lokalt. Ingen webbläsare eller extern leverans ingår.
