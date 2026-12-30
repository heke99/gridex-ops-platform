# Facit för steg 2, resten av Ediel

Skrivet före körningen. Källa är `quality/audits/ediel-regelgranskning-2026-12-03/` (KS = KRAVSPEC_OCH_SYSTEMDESIGN.md, v57 = regelmatris-v57, ÄB = ägarbeslut i v57). Facit är inte hämtat ur koden. Provas på main `f2a8b02f`.

"Nej, 42/227" betyder negativt APERAK med felkod 42 och fält 227. Alla godkända filer får CONTRL `1`.

## AT-fall

| Fall | Rätt resultat | Källa |
|---|---|---|
| AT-02 | Tre filer (styrtecken, avslutande blanktecken, `UNT+09`): CONTRL `4` på alla, ingen affärsbehandling. | KS ENV-07–09 |
| AT-03 | Inledande nollor i ett textfält: CONTRL `1`. | KS ENV-09 |
| AT-05 | Ett kuvert med två Z04 för två anläggningar: ett CONTRL `1`, två APERAK, båda ärenden bekräftade. | KS ENV-12, ACK-06 |
| AT-06 | UTILTS-kuvert med två meddelanden, rätt antal i UNZ: CONTRL `1`, inga mätvärden lagras, ärende. | v57 Svk22; OPPNA_FRAGOR Q3 |
| AT-08 | Z04 från 91100 till produktionsadressen för okänd anläggning: CONTRL `1` och negativt APERAK, inget ärende eller leverans i drift. | KS ID-07, TEST-21, ACK-T33 |
| AT-10 | Bolaget har båda rollerna. DDQ prövas mot leverans, DGI mot tillstånd. Två serier. Fakturan läser bara DDQ. | KS ID-02 |
| AT-11 | `NAD+DGI` med `23-DDQ-E66-T`: negativt APERAK 42, fält 311 eller 509, inget lagras. | KS ID-02; Q10; v57 E38 |
| AT-12, N03 | Ombud i UNB och bolag i NAD. Med mandat: positivt APERAK, svaret hör till bolaget. Utan mandat: negativt APERAK och ärende. | KS ID-03, ID-U4; ÄB D7 |
| AT-15 | Två anläggningar, den ena utan nätområde: ERC 100 för den första, ERC 41 fält 260 för den andra. Bara första ärendet bekräftas. | KS exempel B, ACK-06, ACK-08 |
| AT-16 | LIN 1 och 3: APERAK med funktion `27`, inget ärende ändras. | KS ACK-07 |
| AT-17 | Samma BGM-id i ny överföring: ERC 40, FTX 103, ingen ny effekt. | KS ACK-09 |
| AT-18 | Efter negativt APERAK: rättat Z03 får nytt BGM-id. | KS ACK-11 |
| AT-20 | Bolaget återtar före start (Z03C). Z04C: positivt APERAK, ärendet återtaget, ingen leverans eller faktura. | KS EL-06, EL-10 |
| AT-22 | Fält märkt X med okänd kod: positivt APERAK, fältet ignoreras. | KS ACK-19 |
| AT-23 | Z13V för privatkund utan syfte, och med födelsedatum som id: stopp med orsak. | KS ES-01, ES-03 |
| AT-24 | Z13VH med start över 3 år bakåt, och utan slutdatum: stopp. | KS ES-04 |
| AT-25 | Z14V med två av tre anläggningar: två tillstånd, den tredje saknar. | KS ES-07, ES-08 |
| AT-26 | Z14VH (S18) och Z14V med E18, båda A74: aktivt tillstånd, id från `RFF+Z09`, start från `DTM+90`. | KS ES-08 |
| AT-27 | Z14N A76: positivt APERAK, begäran nekad, ny Z13 först efter 21 dagar. | KS ES-09, ES-14 |
| AT-29 | Två transaktioner, en utan rätt: positivt APERAK för den första, UTILTS-ERR E50 för den andra, bara den första lagras. | KS UTL-08, ACK-15, exempel F |
| AT-30 | Z15 B79 med slut: värden före slutet lagras, efter slutet E50. | KS ES-11, UTL-08 |
| AT-31 | Z15C efter Z15: positivt APERAK, tillståndet aktivt igen. | KS ES-13 |
| AT-33 | 95 kvartar: E87. Värde `1.2345`: E51. Inget lagras. | KS UTL-05, UTL-06; v57 R-UTILTS-531-001 |
| AT-34 | Framtida period: APERAK 42/245. Slut före start: E50. Två dygn kvart: E50. | KS UTL-03, UTL-04 |
| AT-36 | Äldre registreringstid efter nyare: positivt APERAK, lagrad men inte aktuell. | KS MV-07; ÄB D13 |
| AT-37 | Samma dokument-id igen: APERAK `313`, 42/203. Omsändning med nya id och samma registreringstid: positivt APERAK, ingen ny aktuell revision. | KS MV-11, MV-U38 |
| AT-38, N18 | Kvalitet 21: positivt APERAK, sparas som preliminärt, visas men faktureras inte. | KS UTL-11 |
| AT-39 | E66 utan `RFF+TN`: positivt APERAK, lagras. | KS UTL-10 |
| AT-40 | Tidzon `+0200`, tidzon saknas, ogiltigt skede: APERAK `313` för hela meddelandet, inget lagras. | KS ACK-13 |
| AT-42 | Ombearbetning efter sänd kvittens: ingen ny kvittens. | KS ACK-05 |
| AT-43, EDIEL03.05 | Eget Z03 utan CONTRL i 30 minuter: larm. | KS ACK-03, GOV-05 |
| AT-44 | PRODAT krypterat med det äldre av två egna certifikat: läses. | KS TR-03, TR-05 |
| AT-46 | Kö: bolag B:s post är orörd när A körs. | KS ID-04 |
| AT-52 | Z06 för okänd anläggning: 40/105 eller 42/209, inget ändras. | KS ACK-T25 |
| AT-53 | Z14V med okänd ärendereferens: negativt APERAK 40 eller 42, inget tillstånd. | KS ACK-T26 |
| AT-54 | Z15 med ogiltig status: 42/322. Med ogiltig orsak: 42/324. Tillståndet orört. | KS ACK-T27 |
| AT-55 | Z10 med samma gamla och nya mätare: 42/224. Z04D utan fält 319: 41/319. | KS EL-T21, EL-T22 |
| AT-56 | Fel antal i UNT utan begärd kvittens: CONTRL `4` ändå. Riktigt meddelande utan begäran: CONTRL `1`. | KS ACK-01, ACK-T22 |
| AT-57 | Två APERAK för ett Z03, och en anläggning med två fel: rätt status per anläggning. | KS ACK-25, ACK-29 |
| AT-58 | Underadresser i UNB: svaren har parter och underadresser i omvänd ordning, UCI återger originalet. | KS ENV-14, ENV-15 |
| AT-59 | Z04C utan eget Z03C, sedan nytt Z04LK med samma referens och nytt datum: återtagen, sedan bekräftad med nya datumet. | KS EL-H04, EL-H05 |
| AT-60 | Z05C, sedan nytt Z05 med ny referens och nytt slut: slutdatum är det nya. | KS EL-H07 |
| AT-61 | Z03LK som bevakas: inget larm dag 3. | KS EL-H11 |
| AT-62 | Z03 över 14 månader fram, Z09F med mätmetod Z03, Z09D med både start och slut: stopp. | KS EL-20–22 |
| AT-63 | Z13V har `LIN+1` utan anläggning, inget nätområde, `NAD+UD` utan adress, `CAV+::::8716867000030`. | KS ES-18, ES-20 |
| AT-64 | Z13 mot nätföretag utan registrerat avtal: stopp. | KS ES-26 |
| AT-65 | Godkännande dag 22: positivt APERAK, inget tillstånd, ärende. Godkännande dag 21 som kommer dag 22: tillstånd. | KS D11; ÄB D11 |
| AT-66 | Saknat månadsvärde (`NULL`, 46) och senare värde: först saknat, sedan ny aktuell revision. | KS MV-N50, UTL-U21 |
| AT-67 | Samma anläggnings-id med E17 och E18: två serier. | KS MV-N53 |
| AT-68 | NAD i annan ordning: samma resultat. | KS UTL-N41 |
| AT-69 | 2 880 kvartar på månadsavräknad punkt, och ett dygn delat i 33 + 63: lagras. | KS UTL-N45, UTL-N46 |
| AT-70 | 26.A-kod godtas till och med 2027-04-14 och avvisas därefter. | KS GOV-08 |
| AT-71 | AI-lista med annan balansansvarig: avvikelselista, inget register ändras. | KS AI-01–04 |
| AT-72 | Mottagarens enda certifikat är spärrat: källan medger klartext över TLS med larm (T A.3.2.1). Leveransrapport ger larm. | KS TR-15–19, TR-21; v57 Svk34 |

## Nya fall

| Fall | Rätt resultat | Källa |
|---|---|---|
| N04 | Med registrerad överenskommelse: en E73 med rätt objekt och period, ingen dubblett. | KS UTL-U46, GOV-H04 |
| N05 | Utan överenskommelse: ingen E73, ärende i stället. Annan UTILTS fungerar. | KS GOV-H04, D15 |
| N06 | UTILTS-ERR E16 på E73: ärende, inget nytt automatiskt försök. | KS UTL-U27 |
| N17 | Kvartsmätt kund får kvartsvärden, månadsmätt kund månadsvärde. Rätt underlag för båda. | KS AT-32, AT-66, AT-69 |
| N23 | Databas eller mejl nere: arbetet fortsätter efteråt utan tapp eller dubblett. | KS ACK-20, AT-41 |
| N24 | Pausat bolag: inget nytt sänds, mottagning och kvittens fortsätter. | `docs/ediel/aktivera-bolag.md` |

## EDIEL-fallen

| Fall | Rätt resultat | Källa |
|---|---|---|
| 01.01, 01.03 | CONTRL och APERAK åt båda håll har originalets referens. | KS ACK-02, ACK-08 |
| 01.04 | PRODAT krypteras med mottagarens certifikat, UTILTS går över TLS. | ÄB 2026-12-28 |
| 01.05 | UNB-, MIME- och affärsreferens är tre skilda uppgifter. | KS 3.7, ACK-08 |
| 02.01 | Samma fil två gånger ger en effekt. | KS ENV-10 |
| 02.02 | Samma referens, annat innehåll: syns som avvikelse, ingen effekt. | KS ENV-10, ACK-09 |
| 02.03, 02.04 | Rättelse ersätter bara rätt period. Senare före tidigare enligt AT-19 och AT-36. | KS MV-06, MV-07, EL-16 |
| 02.05 | Fel part nekas. | KS ID-05 |
| 02.06 | Trasig fil ger CONTRL `4` eller ärende, aldrig tystnad. | KS ENV-07 |
| 03.01 | 4xx: väntar och försöker igen, en leverans. | KS exempel D |
| 03.02 | 5xx: syns som misslyckad och larmar. | KS TR-21 |
| 03.03 | Okänt utfall: sänds inte om blint. | KS exempel D, ACK-12 |
| 03.04 | Stopp mitt i arbetet: återhämtas, en leverans. | KS ACK-20 |
