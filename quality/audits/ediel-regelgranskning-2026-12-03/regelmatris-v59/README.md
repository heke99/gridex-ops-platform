# Regelmatris v59 (omgång 24)

Omgång 24 rättar granskare B:s fynd C-1–C-6 i v58. Allt är dokumentarbete: ingen produktionskod och ingen sändning.

Status: **väntar på granskning** (`last: false` i `EXPORT_v59.json`). Bygger på v56–v58 i samma PR (#1370).

## Princip: allt följer matrisen

Omgång 21–23 klassade källor med mönster som skrevs för hand. Mönstren gav falska träffar och missar, och byggets kontroller delade samma mönster och kunde därför inte se felen. I v59 bygger varje beslut på projektets och matrisens egna underlag:

| Beslut | Grund |
|---|---|
| Vilken källa en hänvisning avser | Källregistret i `KRAVSPEC_OCH_SYSTEMDESIGN.md` §1.1 och matrisens egna käll-id (Käll-ID, prefix i Källställen). PRODAT 26.A = P, PX, P26, PRODAT_26_ONLINE, Document/3338 och 3361. PRODAT 27.A = P27, PN (matrisen: "PN 27.A (PRODAT-anvisning 27-A)"), PRODAT_27_ONLINE, NEWS_P27, Document/3378. Allt annat i registret är annan källa. |
| Vilka fält som är källfält | `kalla_dokument`, `kalla_sida`, hänvisningsetiketterna i `kalla_citat` (inte den citerade texten) och matrisens källkolumner. Listan över källkolumner är tagen ur en inventering av alla kolumnnamn i matrisen (`KALLKOLUMNER` i bygget). |
| Om en regel är bunden till 26.A | Bara matrisens egna formuleringar: `E2SE6A`, "Gällande 26.A" (giltighetskolumnen), "Profil PRODAT 26.A", "Välj 26.A", "Vid 26.A" och "enligt 26.A". En källhänvisning binder inte. S17 binder inte, eftersom matrisens 27.A-rader har S17 kvar (`FK-P27-PF-Z13V-223`). |
| Vilken 27.A-rad som tar över från 2027-04-01 | I första hand matrisens uttryckliga kopplingar: kolumnen "Återanvänd grundregel" och tvillingrader (`PF-`/`P27-PF-`, `FK-PF-`/`FK-P27-PF-`, `AP-PRODAT-`/`P27-AP-`, `P26-E2SE6A-`/`P27-E2SE7A-`). I andra hand en 27.A-rad för samma variant och fält. Z09FG betyder Z09F och Z09G, och matrisens kolumn Meddelande går före fältet `meddelande`. |

## Nytt fält

`tackning_27a` gäller rader som omgång 21–24 klassat som 26.A med slutdatum 2027-03-31. Fältet anger den 27.A-rad som tar över från 2027-04-01, eller luckraden när ingen sådan rad finns. Det rättar C-5: täckningen står nu i själva matrisen och inte bara i ändringsposternas motivtexter.

## Rättelser

| Fynd | Åtgärd |
|---|---|
| C-1 | Rader som citerar P 27.A i något källfält har fått utgåvan "26.A r4 + 27.A r1" och inget slutdatum. Rader som också har annan källa än PRODAT, till exempel Elmarknadshandboken, T, U, EIFS eller TGT/AGT, har fått öppet slut. Källkolumner som Källa, Dokument eller kanal och Kompletterande källa ingår nu. |
| C-2 | Rader som enligt matrisens egna formuleringar är bundna till 26.A slutar 2027-03-31, även om de har andra källor. Det gäller till exempel `V02` och `MSG-P-Z08H`. |
| C-3 | 63 rader där slutdatumet byggde på att texten nämner S17 är omklassade efter sina källfält. |
| C-4 | Luckorna är omräknade efter täckningen ovan. V25-Z09FG-raderna täcks av Z09F- och Z09G-raderna, och AP-PRODAT-raderna täcks av `P27-AP-…`. Tomma luckor är stängda (INFO) och luckor med rader är öppna. |
| C-5 | `tackning_27a` anger rätt 27.A-rad, till exempel `P27-AP-UNH0057` och `FK-P27-PF-Z10M-240`. |
| C-6 | PN räknas som P 27.A. Inga rader behövde ändras: PN-raderna citerar också andra källor, eller fick redan rätt utgåva i v58. |

## Kontroll mot granskarens facit

Granskarens radlistor ligger i `facit/` och ingår i exporten med sha256. Facitkontrollerna i bygget (`facit_C1`–`facit_C6`) läser listorna och använder egna, enkla villkor, inte byggets klassning. En rad i C-1-listan får bara sluta med 26.A om den själv nämner `E2SE6A` eller "Gällande 26.A".

## Begränsningar

- Källdokumenten finns inte i repot. Klassningen bygger på radernas egna källfält och matrisens kopplingar.
- Rader som omgång 21–23 inte rörde och som har öppet slut får ingen ny utgåvemärkning. Det ligger utanför C-1–C-6.
- Luckorna `V56-LUCKA-27A-*` är öppna och prövas i steg 7.
