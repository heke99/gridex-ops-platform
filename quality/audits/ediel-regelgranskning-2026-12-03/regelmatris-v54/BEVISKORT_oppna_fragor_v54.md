# Beviskort: öppna frågor v54 (bild- och textläsning)

Datum: 2026-12-06. Indata: de 72 filerna i Ediel-paketet (zip-paket och uppladdade filer), som bara lästs. Sidor med bilder eller lite text togs fram med `pdfimages -list` och ett ordantal per sida från `pdftotext` (259 träffsidor). Relevanta sidor renderades med `pdftoppm -r 120` och lästes visuellt.

**Bilder som lästs:**
- PRODAT 26-A: s. 25–36, alla meddelandemodeller Z03–Z18, särskilt Z13 och Z15; s. 97 (APERAK-diagram). 27-A: s. 36.
- UTILTS anvisning 25-A-5: s. 15–31, flödesfigurer och modeller inklusive figur 8 (S02); s. 102 (figur 25, kvittensflöde); s. 103–106 (APERAK-modeller och figur 28).
- UTILTS user guide: s. 45.
- T 24-A-6: s. 11, bild 1 (kvittensflöde).
- APERAK 05.B.5: s. 10–11, meddelandediagram.
- TGT PRODAT/UTILTS 6-0-6: s. 26–35, sekvensdiagram 6a–6e.
- AGT UTILTS och PRODAT: s. 8.
- Exempelsamling objekt: s. 1.
- NEMHB: s. 9.
- PK11–PK82: alla processbilder.

Bilderna gav nya belägg för fyra frågor: L-Ei1 (Z13/Z15), L-Svk22 och L-Svk30 (figur 25 och figur 28) och L-Svk31 (figur 8). För de övriga frågorna innehöll bilderna inget som rör frågan. Bland annat visar PK-processkartorna bara aktivitetsflöden, utan kvittenskoder.

**Utfall:** BESVARAD sätts bara när källan uttryckligen ger svaret. Ingen fråga blev BESVARAD.

**Sidnummer** avser PDF-sidan. Undantag är CP-SVK, där sidan är den tryckta.

## L-Ei1
- **Prövade filer:** EIFS 2025:1 12 kap. 8 §; PRODAT 26-A anvisning. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "Giltigt tillstånd saknas", B71–B76, fält 323, A75, syfte
- **Närmaste träff:** Bild Z13: «enumeration» Syfte Samtycke=B71 … Intresseavvägning=B76. Bild Z15: Status Giltigt=A74, Ogiltigt/saknas=A75 (sida: EIFS s.30; PRODAT s.33 (bild), s.35 (bild), s.75–76, s.125)
- **Utfall:** **FINNS INTE**. Ingen kod för syftet "Giltigt tillstånd saknas". Fält 323 och Z13-modellens enum Syfte har bara B71–B76. Närmast finns status A75 "Ogiltigt/saknas" i Z14/Z15, men det är en status, inte ett syfte.

## L-Ei3
- **Prövade filer:** EIFS 2025:1 1 kap. 4 §; T 24-A-6 kap. 2. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "tre vardagar", "saknad kvittens", "30 minuter", "tillhanda"
- **Närmaste träff:** Avsändaren ska aldrig behöva vänta mer än 30 minuter efter att ha sänt iväg sitt Ediel-meddelande på att få kvittenser (sida: EIFS s.2; T s.11 (bild 1))
- **Utfall:** **DELVIS**. Startpunkten för de tre vardagarna anges inte. T ger att avsändaren aldrig ska behöva vänta mer än 30 minuter efter att ha sänt. Det stöder det tillfälliga valet sändtid + 30 min, men bara som tolkning.

## L-Svk1
- **Prövade filer:** APERAK 05.B.5 §3.2; PRODAT 26-A. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "fel mottagare", "recipient", NAD+MR, A208
- **Närmaste träff:** Om meddelandet skickades till fel mottagare sänds negativt APERAK. / "(applikationsfel)" (sida: APERAK s.9; PRODAT s.90)
- **Utfall:** **DELVIS**. Kvittenstypen framgår: fel mottagare ger negativt APERAK, som applikationsfel. Regeln gäller oberoende av meddelandetyp och därmed även UTILTS. Någon ERC-, FTX- eller fältkod anges inte.

## L-Svk14
- **Prövade filer:** T 24-A-6 §3, §4.2. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** UNB 0004/0010, "Sender identification", "Recipient identification"
- **Närmaste träff:** UNB 0004 Sender identification / 0010 Recipient identification – inget utfall för ombyte (sida: T s.13, s.23–24)
- **Utfall:** **FINNS INTE**. T beskriver UNB 0004/0010 och CONTRL-kontroller, men inte ombytta id med rätt NAD.

## L-Svk21
- **Prövade filer:** EIFS 7 kap. 12 §; PRODAT 26-A Z13; T 24-A-6; NEMHB. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "elproducent", "utsett", DGI, E18, Z13
- **Närmaste träff:** Nätföretaget ska ta emot anmälningar via Ediel-meddelanden från företag som elproducenten utsett för att starta och avsluta rapportering (sida: EIFS s.15; PRODAT s.33 (bild); T s.28; NEMHB s.142)
- **Utfall:** **DELVIS**. EIFS kräver att Ediel används för start och avslut men anger inget meddelande. Z13-modellen har typ Produktion=E18, och Application Reference 23-DGI-PRODAT finns för energitjänsteföretag. Undertyp, roll för elproducentens företag, godkännande och 21-dagarsfrist anges inte.

## L-Svk22
- **Prövade filer:** UTILTS 25-A-5 §3.6.19, figur 25, §5.2. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "UNH-UNT", "NAD+MR", "överföring", "meddelandehuvudet"
- **Närmaste träff:** Figur 25: "Anvisningskontroll, är meddelandehuvudet OK mot anvisningen? Nej → Sänd negativ APERAK … för hela meddelandet" (sida: UTILTS s.48, s.102 (bild), s.106 (bild))
- **Utfall:** **DELVIS**. Förbuden mot flera UNH och flera NAD+MR per kuvert är uttryckliga. Fel i huvudet före första transaktionen ger ett negativt APERAK för hela meddelandet (figur 25 och 5.2). ERC, A904 och SG1/DOC-referens för just paketeringsfelen anges inte, och inte heller hur flera UNH ska besvaras.

## L-Svk24
- **Prövade filer:** UTILTS 25-A-5 Bilaga 1, §5.3. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** 311, 509, A904, "Application Reference", "Underordnad roll"
- **Närmaste träff:** UNB/0026 311 … Giltiga koder för Application Reference; FTX+AAO++509::260 (exempel) (sida: UTILTS s.108 ff., Bilaga 1)
- **Utfall:** **FINNS INTE**. Fält 311 och 509 kontrolleras var för sig. Ingen regel anger vilket fält som pekas ut när de är oförenliga.

## L-Svk27
- **Prövade filer:** Tidsserieprodukter_20260928.xls. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** U108Q, UT304Q, UT305Q, E66, S01, 262, 510
- **Närmaste träff:** U108Q|…|UTILTS|E66|…|260a|262 … Ny hösten 2023, ersätter U108 / U108|…|S01|…|Utgick hösten 2023 (sida: flik Tidsserieprodukter rad 114, 123–126; Borttagna rad 531–533)
- **Utfall:** **DELVIS**. Produktlistan visar U108Q, UT304Q och UT305Q som E66. Fälten är 260a/262 för U108Q och 209/260a/262/510 för UT304Q/UT305Q. U108 var S01 och "Utgick hösten 2023". U108Q är "Ny hösten 2023, ersätter U108". Bytet är alltså dokumenterat, men inte motiverat, och något korrigerat exempel finns inte i exempelsamlingarna.

## L-Svk30
- **Prövade filer:** UTILTS 25-A-5 §3.6.19, figur 25. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "upplösning", "anledning till transaktionen", BPI, Z54
- **Närmaste träff:** Det är INTE tillåtet att … skicka kvarts- och månadsupplösning i ett och samma UTILTS-meddelande … flera olika anledning till transaktionen (sida: UTILTS s.48, s.102 (bild))
- **Utfall:** **DELVIS**. Blandad upplösning och flera anledningar är uttryckligen förbjudna. Huvudfel ger ett APERAK för hela meddelandet. Nivå, kod och fält per fall anges inte, och inget sägs om BPI-suffix kontra upplösning.

## L-Svk31
- **Prövade filer:** UTILTS 25-A-5 Bilaga 2, §3.2.1, §3.2.3. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** S02, 515, "tecken", E98, "bilateral överenskommelse"
- **Närmaste träff:** Kontrollera tecken på (energi-)volymen i E30 och för aggregerade värden. E98 (sida: UTILTS s.21 (bild), s.22, s.132)
- **Utfall:** **DELVIS**. E98 "Measurement has a wrong sign" finns, men gäller uttryckligen E30 och aggregerade värden, inte S02. Inget krav på bilateral överenskommelse för S02 hittades (det kravet finns för E30/E72). Bilden av S02 (figur 8) visar 12 Energiprognos-observationer utan teckenregel.

## L-Svk33
- **Prövade filer:** T 24-A-6 §3, §4.1. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** UNA, "separatorer", "Service String advice"
- **Närmaste träff:** UNA segmentet ska alltid skickas / "korrekta separatorer används (enligt vad som anges i UNA)" (sida: T s.13, s.23)
- **Utfall:** **DELVIS**. UNA ska alltid sändas, och UNA har företräde framför UNB. CONTRL kontrollerar "korrekta separatorer (enligt vad som anges i UNA)". Utfallet vid avvikande men läsbara tecken, eller vid saknad UNA med standardavgränsare, anges inte.

## L-Svk34
- **Prövade filer:** T 24-A-6 Bilaga A; CP-SVK ver 5 §4.4.7. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** CRL, "spärrlista", "4.4.7", "företräde"
- **Närmaste träff:** T: "används närmast föregående CRL … skall generera ett larm" / CP: "skall certifikat inte accepteras" (sida: T s.44; CP-SVK s.17)
- **Utfall:** **FINNS INTE**. Konflikten kvarstår. T säger föregående CRL plus larm, och CP-SVK §4.4.7 c säger att certifikatet inte accepteras. Ingen källa anger vilken som har företräde.

## L-Svk36
- **Prövade filer:** T 24-A-6 kap. 6; PRODAT 26-A. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "å, ä, ö", "subadress", "ISO 8859-1"
- **Närmaste träff:** det inte är tillåtet att använda å, ä, ö, Å, Ä, Ö i fält som används för identifiering … Inte heller subadresser (sida: T s.34; PRODAT s.110)
- **Utfall:** **DELVIS**. Förbudet är uttryckligt: åäö får inte förekomma i identifierande fält eller subadresser. Kvittens och kod per identifierare anges inte.

## L-Svk9
- **Prövade filer:** PRODAT 26-A §3.x felkoder. Hela korpusen har också genomsökts i text: PRODAT 26-A/27-A, UTILTS anvisning och user guide, T, APERAK 05.B.5, TGT, AGT, exempelsamlingarna, NEMHB, PK11–PK82, EIFS, CP/CPS-SVK och produktlistorna.
- **Sökord:** "dubblett", CCI++Z13, RFF+LI, 103, 104, "upprepa"
- **Närmaste träff:** 104 Samma ärende mottaget tidigare … jämför ärendereferens i SG16/RFF+LI/1154 (fält 226) (sida: PRODAT s.66, s.80, s.94)
- **Utfall:** **FINNS INTE**. Koderna 103/104 gäller dubbletter mellan meddelanden (BGM/1004 och ärendereferens fält 226), inte upprepade CCI++Z13 eller RFF+LI inom samma transaktion.
