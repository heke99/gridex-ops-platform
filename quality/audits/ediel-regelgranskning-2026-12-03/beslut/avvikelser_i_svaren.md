# Avvikelser i svaren 2026-12-05

Kontroll av `svar_2026-12-05.md` mot källtexterna. Detaljerna står per rad i `kontroll_av_svaren.tsv`. Alla 124 punkter är prövade (132 rader, eftersom vissa punkter har flera påståenden). Punkter utan egen källhänvisning är prövade mot den Ediel-källa som reglerar frågan.

Källor: PRODAT/APERAK 26.A rev 4 och 27.A rev 1, UTILTS/APERAK 25-A-5, Generella tekniska regler 24.A rev 6 och **rev 7** (ediel.se Document/3314, hämtad 2026-12-05), Svensk Elmarknadshandbok 26B, TGT 6.0.6, AGT PRODAT 5.0.2, CP-SVK ver 5, AI-listan 14-A-3, APERAK 05.B.5, PK-beskrivningarna, Tidsserieprodukter 2026-09-28, Uppgifter i PRODAT 26-A (xlsx), TGT PRODAT Bilaga 1 el 4-0-5 (xlsx), EIFS 2025:1, SFS 2026:1281, 2026:1282, 2026:1522, 2023:242, 1999:1078, 1930:173 och EU 2023/1162. Rev 7 har samma lydelse som rev 6 i alla avsnitt som kontrollerades. Sidnummer för T avser rev 7.

## Antal per utfall

| Utfall | Rader |
|---|---|
| STÄMMER | 113 |
| STÄMMER DELVIS | 16 |
| STÄMMER INTE | 1 |
| FINNS INTE I KÄLLAN | 0 |
| KAN INTE PRÖVAS | 2 (Ei-webbsida i 1a nr 3, Jurist 3 dataskyddslag/IMY) |

Regel från ägaren: där svaret avviker från källan gäller källan. Raden "För in" anger vad som ska gälla.

## STÄMMER INTE

**E53 – klartext och utgången spärrlista.** Svaret förbjuder automatisk klartext och pausar sändning när certifikat eller giltig CRL saknas. Det säger också att undantag kräver "uttryckligt profilbesked".
- Källan, T rev 7 Bilaga A.3.2.1 s. 44 (samma i rev 6 och i A.4.5 s. 53): "Om det inte går att hämta ny CRL från någon CDP så används närmast föregående CRL, även om dess giltighetstid har gått ut. Detta är en händelse som skall generera ett larm". Och: "Om inget certifikat erhållits för mottagaren så skall meddelandet skickas i klartext … Detta är en händelse som skall generera ett larm". T §3.1 s. 20 tillåter okrypterad PRODAT bara "i undantagsfall vid tillfälliga fel". TLS krävs alltid.
- Profilbeskedet finns alltså redan. Svaret är strängare än källan. Med svarets regel stoppas PRODAT som T kräver ska skickas, och 30-minuterskvittenser och frister kan missas.
- Motstående regel: CP-SVK ver 5 §4.4.7 c säger att certifikat inte ska accepteras om spärrkontroll inte kan genomföras. Konflikten T–CP finns kvar i rev 7 (se Svk 34).
- **För in:** följ T A.3.2.1. Använd senaste CRL även om den gått ut, och larma. Saknas certifikat: sänd PRODAT i klartext över TLS, och larma. Allt detta bara som undantag vid tillfälligt fel. Ett strängare driftval (paus) får bara införas som eget beslut med motivering, och konflikten med CP §4.4.7 c ska ligga kvar som fråga till Svk. Svaret ändrar övergångsregeln i OPPNA_FRAGOR Q26 ("de tekniska reglerna följs, med larm"). Den regeln har stöd i källan och ska stå kvar.

## STÄMMER DELVIS

1. **D6 – TGT/AGT.** Sakuppgiften stämmer, men 92xxx står i TGT §2.16 s. 21 och §3.1.1 s. 25, inte i §2.3. **För in:** hänvisa till TGT §2.16 och §3.1.1 samt AGT §2.6–2.7.
2. **D11 och E12 – sent positivt Z14.** EIFS 12 kap. 10 § tredje stycket: har elanvändaren inte godkänt "inom tre veckor från det att berättigade parter meddelat nätföretaget … ska tillståndet betraktas som ogiltigt". Svaret säger att ingen universell 21-dagarsspärr ska finnas. **För in:** treveckorsregeln är generell för Z13. Ett godkännande som ligger efter tre veckor ger inget giltigt tillstånd. Det kvitteras tekniskt och går till handläggning, i linje med EGNA_BESLUT nr 12.
3. **D12 – omsändning med samma UNB-id.** P §4.1 s. 110 tillåter omsändning bara när meddelandet inte kom fram. U §3.6 s. 46 tillåter omsändning av EDIFACT-filer bara efter överenskommelse. T §2.1.1 s. 13 gör ett återanvänt interchange-id till syntaxfel. **För in:** omsänd bara vid fel i överföringen (PRODAT) eller efter överenskommelse (UTILTS). Ange inte att samma UNB-id får återanvändas.
4. **E1 – sändordning.** P föreskriver ingen ordning för SG14-grupperna, och bilaga 5 i P27 s. 139–141 använder olika ordning i olika exempel. **För in:** EGNA_BESLUT nr 1 står kvar, med fast ordning vid sändning och valfri ordning vid mottagning. Svarets krav på uttryckligt medgivande för annan ordning ska inte föras in.
5. **E9 – 42/226 vid återtag.** P Bilaga 4 s. 125 ger regeln uttryckligen: "Z0xC, Z1xC – samma som i motsvarande … meddelande som ska annulleras". Den gäller också Z02, Z04L/LK, Z05L, Z14 och Z15. **För in:** för dessa typer har 42/226 stöd i källan. Kö före original (P §2.1 s. 15) är förenligt.
6. **E16 – E31-T.** 23-DEA-E31-T finns (U §3.7.2 s. 53), men DEA är nätägaren som aggregator. Fotnot 8 på s. 20: sedan 2017-08-01 skickas inte E31 för dygnsavräkning (TIM) till balansansvariga och leverantörer. **För in:** E31-T till DDQ har ingen användning. EGNA_BESLUT nr 16 bygger på fotnoten och ändras bara om felkoden byts. Svaret byter 42/311 mot "fältet som faktiskt är fel", vilket är förenligt men inte stöds av någon kod i källan.
7. **E29 – NAD+IT i positivt Z14.** P §2.2 s. 23 ger R för fält 233 och 234 i Z14. Bilaga 4 s. 126 räknar bara upp "Z02, Z04, Z05, Z06". **För in:** sänd alltid NAD+IT i positivt Z14. Vid mottagning ska konflikten mellan §2.2 och Bilaga 4 hållas öppen (samma typ som UD, Svk 17).
8. **E36 – inkommande E73/E74.** Enligt U §3.1.3 s. 18–19 är mottagaren alltid nätägaren (MDR/MDA). UTILTS-Request används bara efter bilateral överenskommelse (§3.3 s. 27), och E14 ska "undvikas i möjligaste mån" (Bilaga 2 s. 133). **För in:** DDQ/DGI kan inte vara mottagare. En inkommande E73/E74 är alltid felriktad och ska hanteras som fel mottagare. Svaret ersätter EGNA_BESLUT nr 36 (ERR E14), och det har stöd i källan.
9. **E52 – 235/236.** P Bilaga 3 s. 120: "För anläggningsadressen (NAD+IT) ska postnummer och postort anges om det är möjligt." **För in:** skicka 235/236 alltid när uppgiften finns.
10. **Svk 2 – sidhänvisning.** Texten om ERC vid fel i huvudet står på P s. 105, inte s. 104 (s. 104 är NAD+DO). **För in:** P §3.5 s. 100 och 105.
11. **Svk 18 – 21 dagar.** H 26B §11.3 anger ingen startpunkt. EIFS 12 kap. 10 § gör det: "från det att berättigade parter meddelat nätföretaget". **För in:** fristen räknas från den berättigade partens Z13 enligt EIFS 12 kap. 10 §. Gridex sändtid används som tidigaste kända tidpunkt.
12. **Svk 19 och Q16 – Z24 för återtag.** Z24 är kancellering (undertyp C) och får bara användas för Z03, Z04, Z05 och Z15 (P27 Bilaga 4 s. 124). Kancellering av Z13/Z14 används inte (ändringslogg s. 8). **För in:** ett tillstånd avslutas med Z18 (och Z15 från nätet). Z24 används bara för att annullera Z15.
13. **Svk 32 – UNB 0035.** T §4.2.1 s. 25: 0035 "Anges endast för testmeddelanden. Ange kod 1 … utelämnas annars". AGT §2.7 s. 7: inga testflaggor i portalens testfiler. **För in:** regeln enligt T. Öppet är bara testsystemets förväntan.
14. **Svk 34 – spärrkontroll.** Konflikten T A.3.2.1 mot CP §4.4.7 c finns kvar i rev 7, men byggbeslutet att pausa är strängare än T. **För in:** som under E53.
15. **Jurist 1 – lagringstid enligt EU 2023/1162.** Det finns ingen gemensam tid, men tillståndets informationsobjekt har en "Tidsstämpel för den tidpunkt då den berättigade parten måste radera de mottagna uppgifterna". **För in:** radering per tillstånd styrs av den tidsstämpeln när den finns.

## Rader som ändrar EGNA_BESLUT.md

| Svar | EGNA nr | Ändring | Har svaret stöd i källan? |
|---|---|---|---|
| E1 | 1 | Godta inte valfri ordning | Nej. Behåll nr 1. |
| E15 | 15 | Ingen E18 för S05 enbart för att avtal saknas | Ja. E18 står i U under avsändarkontroll och "typiskt" för Request. |
| E16 | 16 | Ingen generell 42/311 för E31-T | Delvis. Se punkt 6 ovan. |
| E24 | 24 | Konflikt fryser automation i stället för att första utfallet står kvar | Källan säger inget. Eget val. |
| E33 | 33 | Ingen generell E29 för preliminära andelstal | Förenligt. |
| E36 | 36 | Ingen ERR E14; behandla som fel mottagare | Ja. |
| E37 | 37 | Senare 532 ersätter inte automatiskt slutliga andelstal | Källan säger inget. Eget val. |
| E53 | (OPPNA Q26) | Paus i stället för T:s regel | Nej. Strängare än T. |

E2, E4, E14, E17, E23 och D14 bekräftar befintliga beslut och har stöd i källan.

## Övrigt att notera

- E23 och Svk 38: kravet på 24 timmar från mottagen Z03L är ett branschbesked (Elmarknadsutveckling 2026-09-04, B11), inte en föreskrift. P27 innehåller inte "24 timmar". H 26B s. 69 anger fortfarande "inom tre dagar från mottagen Z03L/LK".
- E42 och Svk 26: figur 24 i U (s. 69) har SG5 = 99999 och SG8 = 999, alltså ombytt mot texten i §3.9 (SG5 999, SG8 99999).
- Svk 13: Bilaga 4 s. 122 i både 26.A och 27.A anger fortfarande E2SE5A för fält 312.
- Svk 20: Z13S-exemplet i P27 (s. 139) har mätmetod Z03, vilket strider mot §2.3 ("Enbart … mätmetod 15 minuter").
- D9 och E21: T §1.4 s. 4 ger en övergångsperiod på två veckor för föregående version. Den bör anges i regeln.
- PK-beskrivningarna, APERAK 05.B.5 och xlsx-filen "Uppgifter i PRODAT" har lästs, men ingen av dem ändrar något utfall.
