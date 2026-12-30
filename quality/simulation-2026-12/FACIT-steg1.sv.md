# Facit för steg 1

Skrivet före körningen. Källa är `quality/audits/ediel-regelgranskning-2026-12-03/` (KS = KRAVSPEC_OCH_SYSTEMDESIGN.md, v57 = regelmatris-v57). Facit är inte hämtat ur koden.

Datum i kravspecens exempel flyttas till datum som passar dagens klocka. Reglerna är desamma.

| Fall | Rätt resultat | Källa |
|---|---|---|
| N01 | E66 med `23-DDQ-E66-T` och `NAD+DDQ` prövas mot leverans. E66 med `23-DGI-E66-T` och `NAD+DGI` prövas mot tillstånd. Två skilda serier. Fakturan läser bara DDQ-serien. | KS ID-02, AT-10; T 24.A §5.2.3 s. 27–28 |
| N02 | `UNB+UNOC:3+<id>:ZZ+<motpart>:ZZ`. Ingen tredje del i avsändaren, i både PRODAT och UTILTS. | KS ENV-14; v57 ENV-UNB-S002-0008; T 24.A s. 24 |
| N07 | Z03L ut, CONTRL och APERAK in, Z04L in, CONTRL och APERAK ut, leverans startar på startdagen kl. 00.00 svensk tid, E66 lagras, fakturautkast = kWh × pris + avgifter + moms enligt handräkning. | KS EL-01, EL-04, AT-14, AT-19 |
| N08 | Negativt APERAK på Z03: anmälan avvisad, ingen leverans, ingen faktura, orsaken syns och ett ärende/larm finns. Rättat Z03 har nytt BGM-id. | KS EL-01, ACK-11, ACK-21, AT-18, exempel C |
| N09 | Z13V ut, Z14V in ger aktivt tillstånd, E66 lagras bara i tillståndets period, Z18V avslutar. Rapportering upphör vid nästa dygnsskifte. E66 för tid efter avslut: UTILTS-ERR E50, inget lagras. | KS ES-01, ES-07, ES-11, UTL-08, AT-28, AT-30 |
| N10 | CONTRL `1`, därefter UTILTS-ERR med `STS+E01::260+41+E55::260`. Inget värde lagras. | KS UTL-U27; v57 U-K-130-1-04, U4-ERR-AU-ORSAK; U 25-A-5 Bil. 2 s. 130 |
| N11 | A har period till bytesdagen, B från bytesdagen. Varje bolag läser bara egna meddelanden, värden och perioder. Inga timmar i båda bolagens underlag. | KS ID-04, AT-09, AT-45 |
| AT-01 | Giltigt Z04: ett CONTRL med `UCI+<original 0020>+<orig. avsändare>:ZZ+<orig. mottagare>:ZZ+1`. UNB 0031 utelämnas. Samma Application Reference som originalet. | KS ENV-06, ACK-02 |
| AT-04 | Samma överföring två gånger (ny leverans, samma UNB 0020): första CONTRL `1`, andra CONTRL `4`. En affärseffekt. | KS ENV-10, exempel H |
| AT-07 | Z04 med `NAD+DO` som inte är något bolags id: CONTRL `1`, negativt APERAK ERC 42 fält 208, obunden handläggningspost, ingen effekt. | KS ID-05, ACK-30; OPPNA_FRAGOR Q22 "tills svar finns" |
| AT-09 | Z04 till A och Z04 till C med samma `RFF+LI` och samma BGM-id: två positiva APERAK, två ärenden, ingen korsmatchning, A ser bara sitt. | KS ID-04 |
| AT-13 | Z03L med start om 13 dagar: stopp med orsak. 14 dagar: köas. 14 månader + 1 dag: stopp med orsak. | KS EL-04; H §10.2.1 s. 192 |
| AT-14 | Z03L har alla uppgifter i EIFS 10 kap. 1 §: eget och nätföretagets Ediel-id, anläggnings-id, områdes-id, balansansvarig, kundens identitet, namn och adress, orsak, mätmetod, startdatum. Innehåll och ordning jämförs mot exempel A. | KS EL-01, exempel A |
| AT-19 | Z04 före APERAK: positiva kvittenser, ärendet bekräftat. Senare positivt APERAK ändrar inget och ger inget fel. | KS EL-16; v57 P-34-SVAR, SF-03 |
| AT-21 | Z05L för aktiv leverans: positivt APERAK, leveransen får slutdatum, faktureringen upphör efter slutet. | KS EL-09 |
| AT-28 | E66 till energitjänstföretag utan tillstånd: UTILTS-ERR E50, inget lagras. Med tillstånd: positivt APERAK, 96 värden lagras och syns i bolagets API. | KS UTL-08, exempel E |
| AT-32 | E66 för 2026-03-29 och 2026-10-25 med 96 kvartar vardera, `DTM+735:?+0100:406`: positivt APERAK, 96 värden per dygn, första kvarten börjar kl. 23.00Z dagen före. | KS UTL-01; U §3.6.1; EIFS 1 kap. 2 § |
| AT-35 | Ny E66 för samma period med senare `DTM+597` och ändrat värde i kvart 17: positivt APERAK, ny revision aktuell, den gamla kvar men inte aktuell, API ger nya värdet, fakturan får besked om ändrat underlag. | KS MV-06, exempel G |
| AT-41 | Arbetaren stoppas efter kvittensbeslut men före sändning. Efter omstart går exakt en kvittens ut med samma innehåll. | KS ACK-20 |
| AT-45 | Användare i A anropar API med B:s meddelande-id, ärende-id och mätpunkt: 404 eller 403 på alla. | KS ID-04 |

Gemensamt för alla fall: inga otillåtna följder i andra bolag, och inget meddelande utöver de väntade.
