# Simulering 2026-12: samlad rapport

Allt är påhittade uppgifter i en avskild lokal miljö. Ingen produktkod, migrering, prov eller CI-fil är ändrad. Inget riktigt meddelande är sänt.

- **Provad version:** steg 1 på main `206e96ea`, steg 2 och framåt på main `f2a8b02f` (med #1649).
- **Källor för rätt svar:** `FACIT-steg1.sv.md`, `FACIT-steg2.sv.md`, `FACIT-steg3-5.sv.md`. Facit skrevs före körningen.
- **Bevis:** en fil per fall i `bevis/`. Proven finns i `sim/`. Uppsättning och steg 1 i detalj: `RAPPORT-steg0-1.sv.md`.
- **Lokala tider är inte produktionstider.**
- Rapporten skapas av `fynd.py`. "Rör öppen PR" gäller filerna i #1647, #1648 och #1649.

## Läget

| Steg | Läge |
|---|---|
| 0 Uppsättning | klart |
| 1 Tjugo fall | klart: 12 godkända, 8 fel |
| 2 Ediel, alla fall | klart så långt det går lokalt. Fall som inte är provade står nedan |
| 3 Avtal, mätvärden, faktura | pågår |
| 4 Inloggning, API, sidor | pågår |
| 5 Femtio kunder | pågår med 12 kunder, sedan 50 |
| 6 Effektivitet | läsning klar, ren mätning av sidor och nattjobb återstår |

## Godkända fall
**Steg 2:** AT-02 (styrtecken, fel antal, saknat slut), AT-03, AT-05 och AT-06 (gemensam brevlåda), AT-15, AT-16, AT-20, AT-22, AT-27, AT-29, AT-30b, AT-36, AT-37, AT-38/N18, AT-39, AT-42, AT-43, AT-46, AT-54, AT-55 (Z04D utan 319), AT-56, AT-58, AT-60, AT-63, AT-67, AT-68, AT-69, EDIEL02.01, EDIEL02.02 (gemensam brevlåda), EDIEL02.05, EDIEL03.01, 03.02, 03.03, 03.05, N05, N23, N24.

**Steg 3:** BILLNEG01.01, 01.02, 01.04, TERM01 (utom SIM-20), TERM02 (utom SIM-21), TERM02.02 (minuspris), TERM02.03 (0 kWh ger bara fast avgift), TERM02.08, TERM03.02 (avslut mitt i månaden), TERM03.05 (leverantörsbyte utan dubbel faktura), preliminärt dygn stoppar fakturan, MAIN04.03, 04.04, 04.05 (pris per timme, summa, moms, behörighet, ingen dubblett), PROV.A26, fakturafilen och dess nummer. En kredit kan inte överstiga fakturan.

**Steg 4:** AUTH01.01, 01.03, 01.05, 01.06, API01.03, 01.04, 01.05, EVENT01.01, 01.03, 01.04, 01.05, N21. Jobbadresser kräver nyckel. Ingen tabell visar ett annat bolags rader för en handläggare. Mina sidor räknar månadsförbrukning rätt vid överlapp och sommartid.

## Prövat med repots egna prov, inte som eget helt flöde
| Fall | Underlag |
|---|---|
| AT-44 äldre certifikat, AT-72 klartext med larm | r4456-certificate-in-service, ediel-recipient-readiness |
| AT-61 Z03LK | r4456-z09d-plan |
| AT-64 Z13 utan nätavtal | ediel-grid-owner-utilts-agreement |
| AT-65 tidsgräns 21 dagar | ediel-r443-smode-repeat, -responses, -retroactive |
| AT-72 klartext utan certifikat | ediel-prodat-plaintext-no-certificate-native |
| EDIEL01.05, 02.03 rättelse, samma innehåll, avbrott | ediel-utilts-consumption-native: 158 av 159 prov. Det sista kräver en miljövariabel som jag inte satte |
| AT-71 AI-lista | ediel-ai-list-format, ediel-ai-bi-inbound-registration, r4456-bi-list |
| N14, N15 osäker bilaga och text som försöker styra AI | manual-mail-ai-reader, manual-mail-ai-resume, manual-mail-document-routing |

De 18 enhetsprovsfilerna gav 475 godkända prov och inget fel.

## Inte provat, med skäl
| Fall | Skäl |
|---|---|
| N04, N06 (E73) | Mitt upplägg saknar mätarens strukturperiod. Utan avtal nekas E73 rätt |
| AT-26 | Provdatan slutar 2026-12-31 och perioden måste ha passerat. Kan köras tidigast 2027-01-01 |
| AT-70 | Gäller efter 2027-04-14. Klockan i databasen har inte ändrats |
| N03 med mandat | Kräver ett registrerat ombudsmandat. Utan mandat täcks av AT-12 |
| N13 automatisk signering | Signeringen byggs om i #1647, som inte är på main |
| API01.01, 01.02 | Kräver adressuppslag hos en extern tjänst |
| MAIN06.01–03 | Fakturapartnerns filformat är inte känt |
