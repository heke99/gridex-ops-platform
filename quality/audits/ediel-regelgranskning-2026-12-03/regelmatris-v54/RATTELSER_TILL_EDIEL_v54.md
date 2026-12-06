# Rättelser till Ediel – byggmatris v54

Brev till Ediel kundtjänst, Svenska kraftnät. Utkast 2026-12-06 (omgång 14). Posterna R-01–R-15 motsvarar frågorna F-055–F-069 i omgång 13.

---

**Till:** Ediel kundtjänst, Svenska kraftnät  
**Från:** Gridex (Ediel-id 21660; elhandelsföretag, energitjänsteföretag och Ediel-ombud)  
**Ärende:** Begäran om rättelser i Ediel-anvisningarna

Hej,

När vi har gått igenom Ediel-anvisningarna rad för rad har vi hittat 15 ställen där två handlingar säger olika saker, där en handling säger emot sig själv eller där texten är inaktuell. Vi ber er rätta handlingarna eller tala om vilken lydelse som gäller. För varje punkt anger vi hur vi tolkar texten tills vidare. Några punkter gäller testhandledningen (TGT) och P 27.A; vi tar med dem eftersom felen kan påverka andra aktörer.

## R-01. Saknad APERAK-begäran i fält 313 (P Bilaga 4 mot T 24.A)

P 26.A r4 och 27.A r1 Bilaga 4 s. 122 säger att meddelandet ”får endast avvisas om fältet saknas eller inte är AB eller NA” (fält 313), medan T 24.A r7 §2.2 säger att ”En utelämnad begäran om APERAK ska inte behandlas som ett fel”. Vilken regel gäller, och kan Bilaga 4 rättas?

Underlag: T 24.A r7 s. 18 §2.2; APERAK 05.B.5 s. 10 §3.2: saknad begäran ”är det dock inte tillräckligt skäl för att avvisa meddelandet”.  
Så tolkar vi det tills vidare: Byggregel: en utelämnad APERAK-begäran är inte skäl för avvisning. Avvisa bara när fältet har ett annat värde än AB eller NA. Ett felaktigt meddelande ges negativt APERAK även om APERAK inte begärts.  
(Vår referens: R-01, K-01, tidigare F-055.)

## R-02. Versionskoden E2SE5A i P Bilaga 4

P 26.A r4 och 27.A r1 Bilaga 4 s. 122 anger fortfarande versionskoden ”E2SE5A (elmarknaden)”, som upphörde 2026-04-01. Gällande koder är E2SE6A och från 2027-04-01 E2SE7A (T 24.A r7 s. 19). Kan Bilaga 4 rättas?

Så tolkar vi det tills vidare: P 27.A r1 säger emot sig själv. UNH-beskrivningen s. 42 anger E2SE7A för el, och Bilaga 4 s. 122 anger E2SE5A. T 24.A r7 (2026-12-03) är nyast och mest specifik: E2SE5A upphörde 2026-04-01, E2SE6A gäller från 2026-04-01 och E2SE7A från 2027-04-01. Förslag till byggregel: följ T. Bilaga 4 är inaktuell.  
(Vår referens: R-02, K-02, tidigare F-056.)

## R-03. Gränsen för L654Q: ≥ 50 MW eller > 50 MW

Elmarknadshandboken 26B s. 146 anger L654Q för industriförbrukning ”≥ 50 MW”, medan Tidsserieprodukter 2026-09-28, P och eSett NBS anger ”> 50 MW”. Vilken gräns gäller, mäts den per uttagspunkt eller per anläggning, och ska flera abonnemang summeras (t.ex. 30 + 20 MW)?

Så tolkar vi det tills vidare: Tills Svk/eSett besvarat frågan: bygg L654Q som > 50 MW (exakt 50,000 MW omfattas inte).  
Punkten berör också eSett.  
(Vår referens: R-03, K-03, tidigare F-057.)

## R-04. Noteringen ”mikroproduktion” i Uppgifter i PRODAT och TGT Bilaga 1

Excelfilen ”Uppgifter i PRODAT” (april 2026) har kvar noteringar om ”mikroproduktion” (Q19 och Q21 för Z09 fält 210/211, Q98 för fält 319), och TGT Bilaga 1 har samma notering (B32, B69), medan P 26.A r4 s. 8 säger att reglerna för Z04D och Z09D ”har ändrats till att omfatta all produktion”. Kan fältmatrisen och testdata rättas?

Så tolkar vi det tills vidare: P §2.2 gäller: regeln omfattar all produktion; noteringen i Excelfilen används inte.  
(Vår referens: R-04, K-06, tidigare F-058.)

## R-05. ERC i TGT-testfall 9.2.1 (svensk och engelsk handledning)

I TGT-testfall 9.2.1 anger den svenska handledningen 6.0.6 ERC 42, medan den engelska anger ERC 41 för samma fall. Vilken är rätt, och kan den felaktiga versionen rättas?

Så tolkar vi det tills vidare: Kvittera enligt P 26.A/27.A §3.3 (ERC 41 när ett obligatoriskt fält saknas, ERC 42 vid fel innehåll); TGT-provet 9.2.1 jämförs mot svenska handledningen och avvikelsen mot engelsk text rapporteras, inte som fel i Gridex.  
(Vår referens: R-05, K-08, tidigare F-059.)

## R-06. 23-DDQ-PRODAT eller 23-DGI-PRODAT i TGT-handledningen

TGT-handledningen 6.0.6 s. 21 anger ”I meddelanden i tester på elmarknaden: 23-DDQ-PRODAT”, medan TGT PRODAT Bilaga 1 4-0-5 och P 26.A anger 23-DGI-PRODAT för energitjänsterollen. Kan handledningen rättas så att det framgår att DGI-fallen använder 23-DGI-PRODAT?

Så tolkar vi det tills vidare: Använd 23-DGI-PRODAT för Z13V, Z14V, Z15V och Z18V i energitjänsterollen (testdata och P 26.A är mest specifika).  
(Vår referens: R-06, K-09, tidigare F-060.)

## R-07. E66-T eller E66-S i TGT UTILTS Bilaga 1

TGT UTILTS Bilaga 1 3-1-0-v2026 säger emot sig själv (C189 ”Testdata - E66-T”, men C190 ”23-DDQ-E66-S” och D190 ”23-DGI-E66-S” för kvartsvärden). Enligt U 25-A-5 s. 53 betyder -T tim- och kvartsvärden. Kan bilagan rättas till -T?

Så tolkar vi det tills vidare: U s. 53 gäller: kvartsupplösning ger 23-DDQ-E66-T och till ESCO 23-DGI-E66-T.  
(Vår referens: R-07, K-10, tidigare F-061.)

## R-08. Fält 530a i E30 och S07 (U 25-A-5 tabell 3.7.2 mot SG11-noten)

U 25-A-5 tabell 3.7.2 s. 59 ger fält 530a (DTM+597) status D i E30, E66 och S07 (”Anges om mätarställningar skickas”), men noten till SG11 s. 96 säger att segmentet ”endast är med i E66 när mätarställningar skickas”. Får 530a förekomma i E30 och S07, och vilken kvittens och kod gäller när fältet saknas eller är felaktigt?

Så tolkar vi det tills vidare: Tabellen och exemplen gäller (mest specifika): 530a får skickas i E30, E66 och S07 när mätarställning skickas. Mottagaren behandlar fältet som Optional när villkoret inte är uppfyllt (T §7.5) och avvisar inte. För E66 med mätarställning ger saknat 530a ERC 41 med A904 530a.  
(Vår referens: R-08, K-11, tidigare F-062.)

## R-09. CAV+Z03 i Z13S-exemplet i P 27.A

P 27.A r1 §2.3 s. 36 säger att ”Enbart tidslängd 15 minuter och mätmetod 15 minuter förekommer vid energidelning”, men Z13S-exemplet på s. 139 har CAV+Z03 (”nätägaren avgör”). Kan exemplet rättas, och vilket APERAK ska ett Z13S med Z03 få?

Så tolkar vi det tills vidare: Normtexten §2.3 gäller: vid energidelning (S19) förekommer bara tidslängd 15 minuter och mätmetod 15 minuter; Z03 används inte i Z13S vid energidelning. APERAK-utfallet när Z03 ändå skickas anges inte i källan.  
(Vår referens: R-09, K-12, tidigare F-063.)

## R-10. Startdatum och slutdatum i samma meddelande eller samma anläggning (Z09D)

Elmarknadshandboken 26B s. 96 förbjuder startdatum och slutdatum för avtal ”i samma meddelande”, medan P 26.A/27.A (s. 30 och Bilaga 4 s. 123) har villkoret per anläggning (LIN) och kod 109 i A903. Gäller förbudet per meddelande eller per anläggning?

Så tolkar vi det tills vidare: P gäller (nyast och mest specifik): när både 210 och 211 finns i samma dokument (LIN) i Z09D ges ERC 40 med 109 i A903, per anläggning; övriga korrekta anläggningar godkänns och hela meddelandet avvisas inte.  
(Vår referens: R-10, K-13, tidigare F-064.)

## R-11. Spärrlista som inte kan hämtas: T 24.A r7 mot CP-SVK v5

T 24.A r7 (A.3.2.1 s. 44 och A.4.5 s. 53) säger att närmast föregående spärrlista används och att larm ges när ny spärrlista inte kan hämtas, medan CP-SVK ver 5 §4.4.7 c s. 25 säger att certifikatet då inte ska godtas. T är också motsägelsefull om marginaltider (A.3.5 s. 49 mot A.4.8 s. 54). Vilken regel har företräde, och vilka marginaltider gäller?

Så tolkar vi det tills vidare: T 24.A r7 gäller (nyast och mest specifik för Ediel): använd närmast föregående CRL och larma, som förlitande parts dokumenterade riskbeslut enligt CP §1.3.5. Marginaltider konfigureras, inte hårdkodade.  
(Vår referens: R-11, K-14, tidigare F-065.)

## R-12. E37 i fält 324 för Z18

Kodlistan för fält 324 (P 26.A/27.A s. 77 och Bilaga 4 s. 125) tillåter E37 utan begränsning, medan modellen för Z18 (s. 36) bara har B77–B80 och Handboken s. 203 knyter E37 till Z15. Får E37 användas i Z18?

Så tolkar vi det tills vidare: Modellbilden och Handboken gäller för Z18: skicka E37 bara i Z15 när nätavtalet upphör, inte i Z18; avvisa inte E37 i en mottagen Z18 på kodgrund.  
(Vår referens: R-12, K-15, tidigare F-066.)

## R-13. Kundstatus (fält 310) vid konkurs

Elmarknadshandboken 26B s. 113–114 kräver kundstatus i Z09E, Z06E och Z05LK även vid konkurs, men P 26.A/27.A (s. 21, s. 73 och Bilaga 4 s. 124) begränsar fält 310 till dödsfall med koden Z41. Ska fält 310 utelämnas vid konkurs, eller finns en kod för konkurs?

Så tolkar vi det tills vidare: P gäller (mest specifik för meddelandet): 310 sätts till Z41 bara vid dödsfall. Konkurs kommuniceras som dödsfall via Z09E/Z06E och Z05LK, men utan 310.  
(Vår referens: R-13, K-16, tidigare F-067.)

## R-14. Fält 262 och 510 i E66 för U108Q, UT304Q och UT305Q

Tidsserieprodukter 2026-09-28 anger fält 262 för E66-produkterna U108Q, UT304Q och UT305Q och fält 510 för UT304Q och UT305Q, medan U 25-A-5 s. 51 trycker ”-” för 262 i E66. Vilken gäller? Är bytet från S01 till E66 för U108Q avsiktligt, och kan ett korrigerat exempel publiceras?

Underlag: Tidsserieprodukter_20260928, Tidsserieprodukter!AA123 = 262, AB123 = 510 (UT304Q/UT305Q).  
Så tolkar vi det tills vidare: Katalogen gäller per produkt (mest specifik): 262 i E66 godtas för U108Q, UT304Q och UT305Q, och 510 för UT304Q och UT305Q.  
(Vår referens: R-14, K-17, tidigare F-068.)

## R-15. Meningen om summerad kvartsmätt månadsvolym i Elmarknadshandboken s. 152

Elmarknadshandboken 26B s. 152 säger att den summerade kvartsmätta månadsvolymen rapporteras separat (”mer om det i avsnitt 7.2”), men hanteringen togs bort (versionshistorik 23B s. 224) och produkterna utgick 2020 (Tidsserieprodukter, Borttagna A434–A444). Kan meningen tas bort?

Så tolkar vi det tills vidare: Katalogen gäller (nyast och mest specifik): ingen separat delvolymserie byggs; det finns ingen aktiv produkt.  
(Vår referens: R-15, K-18, tidigare F-069.)

Vi tar gärna emot svar per punkt med hänvisning till R-numret.

Med vänlig hälsning  
Gridex
