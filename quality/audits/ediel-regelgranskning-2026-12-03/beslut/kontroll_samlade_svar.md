# Kontroll av samlade svar 2026-12-05 (`samlade_svar_2026-12-05_agaren.md`)

Kontrollerat 2026-12-05 mot följande källor:
- T: teknisk anvisning 24.A rev 7 (ediel.se Portal/Document 3314)
- Rotcert: presentation om nytt rotcertifikat (Document 3270)
- U: UTILTS-APERAK 25-A-5
- P: PRODAT 26.A
- TGT: testhandledning PRODAT-UTILTS 6.0.6
- CP-SVK v5 och CPS-SVK v5

Utfall: **Stämmer**, **Delvis** (stämmer bara delvis eller behöver rättas), **Fel** och **Ej verifierad** (källan gick inte att nå).

| Påstående | Utfall | Källa | Rättelse |
|---|---|---|---|
| Ei 1: konsekvensutredningen (2024-103804, handling 0069, s. 72) knyter det sjunde syftet till den berättigade partens begäran | Ej verifierad | Ei:s diarium gick inte att nå (404), och handlingen hittades inte vid sökning | Frågan står kvar oförändrad. Det som är styrkt är EIFS 2025:1 12 kap. 8–9 §§ och att P/P27 bara har B71–B76 i fält 323. |
| Svk 7: samma konsekvensutredning, s. 42 | Ej verifierad | Samma som ovan | Ingen ändring av Svk 7. |
| CP-SVK v5 har OID 1.2.752.54.9.2.16.1 | Stämmer | CP-SVK v5 och CPS-SVK v5, rad "Objektidentifierare" | Punkten hör till Svk 19 (spärrkontroll/CP-SVK) i brevet, inte till Svk 17. Svk 17 gäller 0035. |
| Ediel dokumenterar två CA, Steria CA v2 och Expisoft CA v3 | Stämmer | T bilaga A.3.4 anger CDP för "EDIEL CA v2,o=Steria" och "EDIEL CA v3,o=Expisoft". Ändringslogg 2020-04-03: Steria byts till Expisoft. Rotcert: v3 utfärdat 2022-09-01, och applikationer ska lita på båda utfärdarna | Namnen är "EDIEL CA v2" (O=Steria AB) och "EDIEL CA v3" (O=Expisoft AB). Att policyn beror på Gridex certifikatkedja är en slutsats, inte en källuppgift. |
| Positiv CONTRL ska skickas även utan begäran, med UCI/0083=1 | Delvis | T §2.1: CONTRL "ska alltid skickas som svar på alla andra typer av Ediel-meddelanden", och avsändaren ska alltid begära det i UNB/0031. T §2.1.1: 0083 = 1 eller 4 | Formuleringen "utan begäran" finns inte i källan. Källan säger att CONTRL alltid ska sändas, och att avsändaren alltid ska begära det. Påståendet följer alltså av regeln men står inte uttryckligen. Koden 0083=1 stämmer. |
| UNB/0031 ska utelämnas i CONTRL | Stämmer | T UNB-tabellen, 0031: "Ska utelämnas i ett CONTRL-meddelandet för undvika att begära CONTRL på CONTRL" | – |
| En CONTRL kvitteras aldrig med en ny CONTRL | Stämmer | T §2.1.2: "CONTRL ska däremot INTE skickas som kvittens på ett mottaget CONTRL" | – |
| UTILTS §3.6.20 rekommenderar högst 999 transaktioner | Stämmer | U §3.6.20 s. 48: rekommendation om högst 1 Mb och högst 999 UTILTS-transaktioner (SG5/IDE) per interchange | Begränsningen gäller hela interchangen (UNB–UNZ) och är en rekommendation. Den omfattar också 1 Mb. |
| Diagrammet anger högst 999 förekomster av SG5/IDE | Fel | Meddelandediagrammet (U §3.8) visar SG5 som "C 99999". Värdet 999 för SG5 står i segmenttabellerna i §3.9 ("Segmentgruppen skickas högst 999 gånger … se 3.6.20"), och där har SG8 99999 | Rätt formulering: diagrammet (UNSM) visar 99 999 för SG5, och den svenska profilen i §3.9 begränsar SG5 till 999 och SG8 till 99 999. Vår regel E42 i v53/v54 (högst 999 SG5 och 99 999 SG8 per SG5) stämmer med §3.9. Den ska hänvisa till §3.9 och §3.6.20, inte till diagrammet. |
| "99 999 gäller för andra grupper" | Delvis | U §3.9: SG8 och APERAK SG4 = 99999 | Formuleringen är för vag. Ange vilka grupper det gäller: SG8 i UTILTS och SG4 i APERAK. |
| eSett: A02 är negativ kvittens på meddelandenivå, och 999 är en felkod | Ej verifierad | eSett-anvisningen hittades inte. Sökning på esett.com gav ingen kodtabell | Används inte som regelkälla förrän eSett-anvisningen eller NEG-guiden för kvittenser har lästs. |
| UTILTS-APERAK: BGM/1001 = 312 är positiv och 313 negativ | Stämmer | U kap. 5, BGM: "312 Acknowledgement message (positiv)", "313 Application error message (negativ)" | Lägg till ur källan: 313 används också vid fel i inledningen av UTILTS. 312 och 313 i BGM/1001 är inte samma sak som fälten 312/313 i UTILTS. |
| Testflaggan 0035: portalen sänder TGT utan flagga och validerar den inte | Stämmer | TGT §2.17: testflaggan valideras inte, allt som kommer in räknas som test, och "Testsystemet skickar inte testflagga i UNB i TGT" | Gäller TGT. För AGT hänvisar §2.17 till AGT-handledningarna. Speglingsfrågan i Svk 17 (0035 i CONTRL vid bilateral flaggad trafik) är fortfarande öppen. |
| Återanvänt UNB/0020 ger negativt CONTRL (0083 = 4) | Stämmer | T §2.1.1 (dubbletter av interchange-id är inte tillåtna) och §2.1.2 (dubblettkontroll, minst ett fel ger negativt CONTRL) | Kontrollen görs bara mot "aktiva" meddelanden i EDI-loggen, inte över all tid. |
| Dubbelt BGM/1004 i UTILTS ger 42/203 | Stämmer | U bilaga 1: BGM/C106/1004, fält 203, "Felkod 42 används om dokument id ej är unikt över tid" | – |
| Dubbelt IDE+24 i UTILTS ger 42/505 | Stämmer | U bilaga 1: SG5/IDE+24/C206/7402, fält 505, felkod 42 om transaktionsnumret inte är unikt över tid | – |
| Bruten LIN-sekvens i PRODAT ger BGM 27 | Stämmer | P, BGM/1225: kod 27 används när det saknas en sekvens av anläggningarna eller de kommer i fel ordning | Kod 27 används bara i undantagsfall. Kan minst en anläggning läsas in används 34. |

## Frågor i brevet som stängs eller smalnar av

- **Stängs:** inga frågor i brevet stängs helt. De verifierade punkterna gäller interna antaganden, inte de besked som återstår i facit.
- **Svk 17 smalnar av:** TGT-delen är besvarad, eftersom portalen varken sänder eller validerar 0035 (TGT §2.17). Kvar står speglingen av 0035 i CONTRL vid bilateral trafik.
- **Svk 19 smalnar av:** CP-SVK v5 OID och de två CA (EDIEL CA v2/Steria och v3/Expisoft) är styrkta. Kvar står vilken profil som har företräde i Gridex faktiska kedja och vad som är tillåtet vid CRL-avbrott.
- **Svk 4 och Svk 9 (dubbletter) smalnar av för UTILTS:** 42/203 och 42/505 är styrkta. För PRODAT är kod och fält för dubblerade grupper fortfarande öppna.
- **Svk 11 smalnar av:** gränsen 999 SG5 och 99 999 SG8 i §3.9 är styrkt. Paketeringsfrågan står kvar.
- **Oförändrade:** Ei 1 och Svk 7, eftersom konsekvensutredningen inte är verifierad. eSett-koderna är inte heller verifierade.

## Regler som ska in i v54

1. **E42:** behåll gränserna (999 SG5 och 99 999 SG8 per SG5). Rätta hänvisningen till U §3.9 (segmenttabeller) och §3.6.20 (rekommendation, även 1 Mb per interchange). Hänvisa inte till diagrammet, som visar 99999.
2. **D2:** CONTRL sänds på alla mottagna Ediel-meddelanden utom CONTRL. UNB/0031 utelämnas i egen CONTRL, och UCI/0083 är 1 eller 4 (T §§2.1–2.1.2, UNB 0031).
3. **Ny UTILTS-dubblettregel:** BGM/1004 som inte är unikt över tid ger APERAK 313 med ERC 42 och FTX 203. IDE+24 som inte är unikt ger 42/505 (U bilaga 1).
4. **D12 och E11:** ett återanvänt UNB/0020 ger negativt CONTRL. Dubblettkontrollen görs mot aktiva meddelanden i EDI-loggen.
5. **UTILTS-APERAK:** BGM/1001 = 312 för positiv och 313 för negativ kvittens, även vid fel i inledningen.
6. **D6 och E54:** i TGT sänds inte 0035 och den valideras inte (TGT §2.17).
7. **E53 och Svk 19:** förtroendelager för EDIEL CA v2 (Steria) och v3 (Expisoft), med CDP enligt T A.3.4. CP-SVK OID 1.2.752.54.9.2.16.1 anges som policyreferens.
8. **E2 och Svk 2:** behålls. BGM 27 används vid bruten LIN-sekvens eller fel LIN-ordning, och 34 när minst en anläggning kan läsas in.

Ingen regel tas in i v54 på grundval av konsekvensutredningen (s. 42 eller s. 72) eller av eSett A02/999 förrän källorna har lästs.
