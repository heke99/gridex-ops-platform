# 92. Filter på kundkortet och i Ärenden

I Chromium var sökfältets ledtext för ljus och fältens ramar svåra att se. Provet mäter färgerna som webbläsaren använder på vit bakgrund. Gränsen för vanlig text är 4,5 och för fältets kant 3. Ändringen gäller filtren för ärenden och mätvärden.

| Del | Före | Efter |
| --- | ---: | ---: |
| Ledtext i sökfältet | 3,41 | 7,58 |
| Fältram | 1,23 | 4,76 |

## Vad provet gör

En inloggad handläggare öppnar kundkortets flik Ärenden vid 375 × 812 och 1 440 × 960 bildpunkter. Databasen har 5 000 kunder med uppgifter, fakturor och mätvärden i valt bolag samt 250 kunder i vart och ett av 20 andra bolag. Uppgifterna är påhittade.

1. Välj läge, typ, nätägare, datum och söktext. Under **Behöver åtgärd** minskar antalet ärenden från 23 till 21.
2. Öppna mätvärdena, välj månad och anläggning. Produktion ger ingen träff. Förbrukning ger 48 kvartsvärden på första sidan och ett på nästa sida. Ärendeurvalet finns kvar.
3. Följ **Visa alla 21 i Ärenden**. Kontrollera kund, filter och träffar. Förfina sökningen till ett enda ärende och kontrollera att rätt kund är kvar.

Provet använder Tab och Skift+Tab, kontrollerar att varje filterkontroll ryms på skärmen och har synlig fokusram samt skickar formulären med Enter. Fem vyer per skärmbredd kontrolleras för sidbredd och kontrast. Axe lämnar en del texter utan bedömning. En kompletterande mätning använder webbläsarens färger på synlig text, ledtext och fältramar mot elementens bakgrundsfärger. Den bedömer inte bilder eller toningar.

Omprovet i Chromium 158 och lokal PostgreSQL 17 gick igenom i båda storlekarna. Dokumentbredden höll sig inom skärmen. I de tio vyerna klarade samtliga 2 051 textmätningar och 62 fältramar gränserna. Samma element kan förekomma i flera vyer.

## Kör lokalt

Använd samma förberedelser för PostgreSQL 17 som i [82](SKARMAR.sv.md) och Playwright med Chromium som i [80](MOBIL.sv.md). Kör från repots rot.

```sh
GRIDEX_FILTER_CHECK=1 bash quality/vaga-20270111/screens/run.sh
```

Vid egen Chromium-installation går det att ange sökvägen med `GRIDEX_LOCAL_CHROMIUM`. Varje formuläranrop och sidbyte går till de riktiga serverkomponenterna i provprocessen. Webbläsaren är frånkopplad. Provet täcker inte klientens start i Next.js, fysisk telefon, skärmläsare eller andra webbläsare.
