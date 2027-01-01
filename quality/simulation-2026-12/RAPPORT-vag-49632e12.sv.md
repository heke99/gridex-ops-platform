# Omkörning av simuleringen på vågen (PR #1654)

- **Kod:** `49632e12360416e1f9b149ce4757bdc24fd4dac5`, egen lokal databas byggd från noll, byggd webbapp.
- **Datum:** 1 januari 2027. Bara påhittade uppgifter. Inget riktigt meddelande, mejl eller faktura är sänt.
- **Ingår inte:** H:s ändringar (680260–680263). FART-A är därför inte körd och räknas inte som fel.
- **Bevis:** `bevis-vag/<fall>.json`. Fallen körs med `sim/kor.sh <arbetskopia> <fil> [fall]`.

## Resultat

**Inget fel som stoppar drift hittades i det som kördes.**

Hela kedjan fungerar: avtal → Z03 → ja och nej → inflyttning → mätvärden → fakturautkast → faktura och fil → avflytt. Energitjänst och ånger fungerar också.

| Del | Fall | Utfall |
|---|---|---|
| Avtal, Z03, ja-svar, start | AT-01, N02, N07 | rätt |
| Nej-svar, rättning och ny anmälan med knappen | N08, N08c, AT-57 | rätt |
| Mätvärden ett dygn per fil, 30 filer, 720 kWh | N07 | 30 positiva svar, rätt summa |
| Fakturautkast, faktura, fil | N07, MAIN04-KEDJA, MAIN04-KEDJA-B, MAIN05-FIL | rätt belopp |
| Rättat mätvärde efter utkast | AT-35 | utkastet spärras och ett ärende skapas |
| Avflytt och leverantörsbyte bort | TERM03.02, AT-20, AT-21, AT-60 | rätt |
| Energitjänst: tillstånd, värden, nätägarens stopp | N09, AT-28-fortsatt, AT-30, AT-31 | rätt, utom Z18V i testmiljön (SIM-15) |
| Ånger före sändning | N12 | inget Z03 sänds, uppgiften "Pröva kundens ånger" skapas |

## Rättat

Provat genom körning:

SIM-01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 14, 16, 18, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 32, 33 och 72.

- **SIM-26:** handläggaren trycker på "Skicka igen med rättade uppgifter". Ett nytt ärende och ett nytt Z03 med nytt BGM-id skapas.
- **SIM-72:** med fler bolag i databasen än förra gången gör `/admin/companies` 10 frågor (förut cirka 2 600) och `/admin/platform/usage` 5 (förut cirka 2 850). Tiden för den senare gick från cirka 12 s till 0,15 s.

Ändringen finns i koden men felet är inte återskapat här: SIM-13 (ny inläsning av aktörsregistret) och SIM-28 steg 1 (låsordning).

## Kvar

Inget av detta stoppar drift.

| Nr | Vad | Bevis |
|---|---|---|
| SIM-60 (till största delen rättad) | Fel klockslag på fem ställen, se nedan. Arbetskön visar rätt tid. | SIM-60-tid |
| SIM-12 (delvis rättad) | Tre svar väntar fortfarande på en människa inom 30 minuter: Z04 för okänd anläggning, Z10 med ny mätare och nytt Z04 efter återtag. Uppgift med frist skapas. | AT-08, AT-60, AT-59 |
| SIM-15 | Z18V går inte att sända i testmiljön: `prodat_receiver_not_ready:missing_prodat_route` | N09, AT-28-fortsatt |
| SIM-17 | Motpart med oregistrerad underadress får inget svar. Ägarbeslut. | AT-58b |
| SIM-19 | Blanktecken sist i ett fält godtas. Ägarbeslut. | AT-02 |
| SIM-31 | Timvärde med fyra decimaler godtas. Ägarbeslut. | UTL-06-TIM4 |
| SIM-65 | Sparande av mätvärden. Hör till H och provas i nästa körning. | – |

### SIM-60: så återskapas det

1. Skapa en uppgift med `created_at` 2026-07-01T22:30Z.
2. Öppna `/admin/operations/tasks`. Sidan visar 2026-07-01 22:30:00. Rätt är 2 juli 00:30.

Provat i webbappen: `app/admin/operations/tasks/page.tsx:790`.

Samma mönster (ingen tidszon anges), sett i koden men inte kört:

- `app/admin/operations/switches/[id]/page.tsx:143`
- `app/admin/operations/grid-owner-requests/[id]/page.tsx:56`
- `components/admin/customers/CustomerEdielOperationsCard.tsx:84`
- `app/admin/ediel/ai-list/page.tsx:216`

## Nytt

| Nr | Allvar | Vad |
|---|---|---|
| SIM-77 | låg, stoppar inte | E66 där kvalitetskoden har oväntad form får bara CONTRL |

**SIM-77, så återskapas det:** sänd ett annars rätt E66 där en timme är `QTY+136:NULL` följt av `STS+8+46::260`. Med `STS+8+46` blir svaret positivt APERAK. Med `::260` blir felet `utilts_quantity_quality_unsupported` (`lib/ediel/utilts/meteringObservationParser.ts:213`, `lib/ediel/utilts/canonicalObservationScope.ts:60`). Filen ligger kvar i steget `qualification` utan APERAK eller UTILTS-ERR. Ingen uppgift fanns när provet slutade, och svarsfristens larm är inte provat för just det här fallet. Vilket svar som är rätt enligt källan är inte kontrollerat.

## Fel i provriggen, inte i produkten

- **N07 och MAIN04-KEDJA-B** sände flera dygn i en serie. Det nekas nu med rätta (SIM-11). Proven sänder ett dygn per fil.
- **AT-30** saknade publicerad åtkomst till värdena. Med den är fallet rätt.
- **AT-66** hade fel kod för saknat värde.
- **N08b** saknade fakturaadress. N08c har den.
- **Avvikelser som beror på gammalt facit eller riggen:** AT-12, AT-13 (ersatt av AT-13b), AT-18 och N08 (gamla vägen, ersatt av knappen), AT-33 (slut före start får 42/245), N04, N07 (första beloppsraden, kontrollräkningen stämmer), N10 (ersatt av M1-N10-OMR), UI01, AT-28 (ersatt av AT-28-fortsatt) och filnedladdningen i MAIN04 (ersatt av MAIN05-FIL).

## Inte kört

- Bolagets första Z03 i produktion med ägarens ja, och riktig certifikatkedja. Simuleringen går i testmiljö.
- SIM-61 till 64, 66 till 71 och 73 till 76 (CI, städning och texter).
