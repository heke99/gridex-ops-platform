Källa: kontrollens fynd `hbkontroll/fynd.tsv` (90 rader av typen EGET_BESLUT, rad 15–104), handbokens filer efter rättelserna 2026-12-05 och regelmatris v52 (v52d).

# Egna beslut i bygghandboken – lista för godkännande

Här står alla beslut som handboken fattar själv och som inte står i v52. Kontrollen hittade 90 rader. Flera beslut står på flera ställen, så raderna är sammanslagna till 51 beslut, ett per rad, och ett nytt beslut har tillkommit: totalt 52. Nr 23 är nytt i den här omgången (enhetlig regel för Z04L inom 24 timmar).

Sortering: efter hur mycket beslutet påverkar bygget.
* **A. Stor påverkan:** styr hur varje meddelande eller kvittens byggs, eller avgör om något avvisas, godkänns eller får affärseffekt (tillstånd, leverans, mätvärden).
* **B. Medel:** styr ett enskilt fel- eller gränsfall i mottagningen, eller en larmregel med egen klocka.
* **C. Liten:** marginaler, loggtider och fall som Gridex inte möter i normal drift.

Kolumnen **Var** anger fil och avsnitt i handboken och, inom parentes, raderna i `fynd.tsv`. Kolumnen **Alternativ** anger vad som gäller om beslutet avvisas.

Så godkänns listan: skriv G (godkänn), A (avvisa, välj alternativet) eller Ä (ändra) per rad. Godkända beslut förs in i v52 eller i OPPNA_FRAGOR med eget ID. Därefter tas texten "eget beslut" bort i handboken.

## A. Stor påverkan

| Nr | Beslut | Varför (vad källan saknar eller säger) | Var | Alternativ | Rekommendation |
|---|---|---|---|---|---|
| 1 | Fast sändordning i PRODAT SG8. SG14: stigande kod Z02…Z09, Z12…Z17, Z22…Z25. SG16: MG, Z02, VC, Z05, Z06, Z07, Z08, ANJ, LI, Z09. SG17: UD, IT, IV, Z02. Mottagningen godtar valfri ordning. Alla exempel följer ordningen. | P §2.6 s. 78–85 och bilaga 5 s. 128–142 föreskriver ingen ordning, och bilagans exempel använder olika ordning. Utan fast ordning blir utfilerna inte reproducerbara, och regressionstester mot exemplen går inte att skriva. | 10 §7 och §16 (fynd 21, 22, 23, 26) | Fri ordning vid sändning; tester jämför då segmentmängder i stället för text. | Godkänn. Beslutet påverkar inte motparten. |
| 2 | BGM 27 (hela meddelandet avvisat) för alla huvudfel, även fel i 207, 208 och 312. | v52 anger 27 uttryckligen bara för 205/206, 40/103 och 40/110. För 207, 208 och 312 är valet mellan 27 och 34 öppet (oppna2_R1, oppna2_R2). P §3.5 s. 100 säger att fel i meddelandehuvudet avvisar hela meddelandet. | 10 §15 (efter tabellen); 30 §3 och §9 (fynd 67, 68, 104) | BGM 34 med ERC per objekt för 207, 208 och 312. | Godkänn. Linjen följer P §3.5. |
| 3 | Vid mottagning av motpartens APERAK godtas både BGM 27 och 34 vid huvudfel (40/110, 40/103). En negativ APERAK hanteras som avvisning oavsett ERC (t.ex. vid fel mottagare, F208). | Samma öppna frågor som nr 2 (oppna2_R2). Motparten kan välja 34. Källan anger inte vilket ERC som gäller för fel mottagare. | 20 §7.6 och §8 nr 5–6 (fynd 42, 43) | Avvisa APERAK som inte följer v52:s tolkning. Då riskerar vi att missa motpartens avvisning. | Godkänn (följer handbokens grundprincip: ta emot tillåtande). |
| 4 | Gridex sänder alltid DTM+178 (tidpunkten då originalet kom tillhanda) i PRODAT-APERAK. | Fältet är O (AP-PRODAT-A901). Det behövs för spårbarhet av 30-minutersfristen. | 30 §4 och §9; exempel i 13, 14, 15, 18, 21, 22, 30 (fynd 70) | Utelämna DTM+178. | Godkänn. |
| 5 | En SG3 (ERC) per anläggning i APERAK, med 209 och 226, även när anläggningen har flera register (flera LIN). | P anger inte hur kvittensen grupperas när en anläggning har flera LIN. | 30 §9 (fynd 71) | En SG3 per LIN. | Godkänn. Ger ett utfall per affärsobjekt. |
| 6 | A905 (citerat felvärde) kortas så att texten ryms i an..70. Specialtecken föregås av `?`. | P §3.3 anger formatet an..70 men inte vad som görs när värdet är längre. | 30 §6 och §9 (fynd 65, 69) | Utelämna A905 när texten blir för lång. | Godkänn. |
| 7 | Fast ordning för funktionskontrollerna i UTILTS: E55 → E10 → E49 → E29 → E50 → E73 → E61 → E62 → E51 → E87 → E98/E97/E90 → E14. Första träffen ger 531, och en transaktion får bara en avvisningsorsak. | U bilaga 2 anger koderna men ingen ordning och inte om flera orsaker får anges. | 47 §6.1 och §8 (fynd 95, 96) | Ange alla träffade orsaker (flera SG? per transaktion). | Godkänn. En orsak per transaktion är enklast att testa. |
| 8 | 30-minutersfristen för UTILTS-kvittens räknas från att filen kom till Gridex brevlåda. Alla kvittenser för ett original sänds samlat när sista transaktionen är behandlad. | T §2 s. 11 definierar "mottagaren tillhanda" men säger inte om kvittenser per transaktion ska sändas var för sig eller samlat. | 40 §22 (fynd 73) | Sänd varje kvittens så snart transaktionen är behandlad. | Godkänn, med larm enligt nr 44. |
| 9 | Ett återtag (t.ex. Z03C, Z05C) som kommer före sitt original hålls i kö tills originalet har behandlats eller ärendets tidsgräns har passerat. Uteblir originalet blir det ett handläggningsärende. | P §2.1 s. 15 säger att avsändare och mottagare ska ha rutiner så att återtag inte behandlas före originalet, men anger inget utfall. | 10 §12 punkt 4 och §16; 14 §3, §8 punkt 5 och §9 (fynd 24, 27, 35, 36, 37) | Avvisa återtaget med negativ APERAK (42/226). | Godkänn. |
| 10 | En rättelse efter negativ APERAK sänds med nytt BGM-id, nytt UNB/0020 **och nytt LI** (Z03, Z18). | P §3.2 s. 90 kräver nytt meddelande-id men säger inget om ärendereferensen. Med samma LI kan rättelsen tas för en ärendedubblett (40/104). | 12 §8 punkt 4 och §9; 23 §6 och §8 nr 6 (fynd 31, 33, 59, 61) | Behåll LI; ärendet följs då på LI över försöken. | Godkänn. Länka försöken internt. |
| 11 | Efter negativt CONTRL sänds hela PRODAT-meddelandet om med nytt UNB/0020. Samma BGM-id behålls när affärsinnehållet är oförändrat och originalet stoppades vid syntaxkontrollen. | T-35 och KRAV-3086540 kräver ny 0020 men säger inget om BGM-id. Originalet nådde aldrig applikationen, så samma id ger ingen dubblett. | 01 §2.2 och §8 nr 7 (fynd 18, 20) | Nytt BGM-id vid varje omsändning. | Godkänn. |
| 12 | Ett positivt Z14 vars godkännande (F326) ligger mer än 21 dagar efter vår Z13 kvitteras som tekniskt korrekt, men inget tillstånd skapas automatiskt. Ärendet går till handläggning, och både godkännandetid och begärans tillhandatid sparas. | E 12 kap. 10 § anger tre veckor men inte vad mottagaren gör med ett för sent godkännande. | 21 §6.2; 24 §2.2, §3 rad 9 och §4 (fynd 48, 62, 63, 64) | Avvisa med negativ APERAK, eller skapa tillståndet ändå. | Godkänn. |
| 13 | Mätvärden (E66) i aviseringsfallet läggs i karantän. Filen kvitteras positivt, och värdena frisläpps när aviseringen kommer. | U anger inte hur mottagaren gör när mätvärden kommer före PRODAT-aviseringen. | 41 §8 (fynd 76) | Avvisa med ERR E10 och vänta på omsändning. | Godkänn. Undviker onödiga avvisningar. |
| 14 | E66 för en anläggning som bolaget inte (längre) har: ERR E10 om anläggningen är helt okänd för bolaget, E50 om den är känd men perioden ligger utanför leveransen. | U bilaga 2 skiljer inte mellan E10 och E50 för en anläggning som finns i bolagets historik. | 41 §8; 47 §8 (fynd 75, 98) | Alltid E10. | Godkänn. |
| 15 | S05 från en balansansvarig som bolaget inte har avtal med avvisas med UTILTS-ERR E18. | E18 är i U bilaga 2 främst avsett för svar på Request. Ingen annan kod passar. | 45 A6 och A8; 47 §6.1 och §8 (fynd 85, 86, 94, 97) | E29 (ogiltig tidsserie), eller ingen avvisning och handläggning. | Godkänn E18. Ta upp med Ediel vid aktörstest. |
| 16 | E31-T (dygnsavräkning) och UTILTS med okänd processtyp i BPI avvisas med negativ APERAK 42/311 för hela meddelandet. | 23-DDQ-E31-T är tryckt i U men spärrad för DDQ sedan 2017 (U §3.1.3 fotnot 8). Källan anger ingen felkod för en spärrad eller okänd BPI. | 44 §1 och §8; 45 A8 (fynd 82, 83, 87) | Ta emot utan avvisning och larma. | Godkänn. |
| 17 | S03 med skede E02 eller E03 är ett huvudfel: negativ APERAK 42/502 för hela meddelandet. | Skedet är en giltig kod, men fel för typen enligt U §3.9 s. 74. Källan anger inte om felet ska ge APERAK eller ERR. | 43 §8 (fynd 81) | ERR E29 per transaktion. | Godkänn. |
| 18 | Larm om ingen Z15 har kommit när F327 (begärt rapportstopp) i vår Z18 har passerats. | Källan säger bara att nätet ska sända Z15 "snarast" och anger ingen siffra. | 22 §3 och §8 nr 3; 23 §3 och §8 nr 4 (fynd 51, 53, 57, 60) | Ingen bevakning. | Godkänn. |
| 19 | F327 (DTM+164) i vår Z18 byggs som en dygnsgräns: 00:00 svensk civil tid, omräknad till normaltid, om inget annat har avtalats. | E 12 kap. 10 § s. 31 säger att rapporteringen upphör vid nästkommande dygnsskifte men anger inte vilket klockslag Z18 ska ange. | 23 §2 (fynd 55) | Ange tidpunkten då kunden återkallade. | Godkänn. |
| 20 | Ett tillstånd upphör vid F327 oavsett status i Z15V (även `A74`) och oavsett orsakskod (B77–B80, E37). Status och orsak sparas. | Källan anger inte vad en positiv status eller en viss orsakskod i Z15 betyder för tillståndet. | 22 §8 nr 2 och 6 (fynd 52, 54) | Låt orsakskoden styra (t.ex. B79 = kundens återkallelse via nätet). | Godkänn. |
| 21 | Profilbytet 2027-04-01: en Z14 i E2SE7A godtas som svar på en Z13 som sändes i E2SE6A och kopplas på LI. Avvikelser går till handläggning. | v52 håller öppet hur motparten känner igen en äldre LI och svarsprofil (VD-02, REV4-FLOW-06). | 20 §8 nr 8; 21 §8 nr 6 (fynd 45, 50) | Avvisa Z14 i ny profil på begäran i gammal profil. | Godkänn. |
| 22 | Z14 med rapportstart (302) före vår begärda start ger 42/302. Z14VH med rapportslut (321) efter vårt begärda slut ger 42/321. Båda på objektnivå. | H tillåter bara samma eller senare start men anger ingen felkod. För slutet säger källan inget. | 21 §6.1 (fynd 46, 47) | Godta och lagra nätets period. | Godkänn. |
| 23 | Z04L inom 24 timmar (från 2027-01-01): fristen löper från nätets mottagning av Z03L. Gridex bevakar från egen sändtid för Z03L (tidigaste kända tidpunkt). Löpande timmar utan helgflytt; larmet är bokstavligt. Om Z03L kom till nätet senast 2026-12-31 gäller tredje dagen. Går 24 timmar räknat från sändtid ut 2027-01-01 eller senare, larmar Gridex vid det tidigaste av de två. | Branschbeskedet (V46-B01, GT7-02) räknar från nätets mottagning, som Gridex inte känner till. Helgregeln (V46-SV-HELG-OCH-CUT-OFF) och årsskiftet (V46-SV-ARSSKIFTE) är öppna i v52. Före rättelsen hade 13, 95 och 99 olika ankare. | 12 §2 och §9; 13 §2 och §9; 95 §2 rad 19; 99 §2.2 och §6 nr 5 (fynd 14, 111; nytt beslut) | Bevaka från nätets positiva APERAK (DTM+178 eller mottagningstid). | Godkänn. Larmet kommer tidigast, och fristen följer källan. |

## B. Medel

| Nr | Beslut | Varför (vad källan saknar eller säger) | Var | Alternativ | Rekommendation |
|---|---|---|---|---|---|
| 24 | Dubbel kvittens för samma objekt: det första godkända utfallet står kvar. En konflikt (100 och negativt) går till utredning. | P anger inte vad mottagaren gör med två APERAK på samma objekt. | 30 §7 nr 7 (fynd 66) | Senaste kvittensen gäller. | Godkänn. |
| 25 | Samma CCI, RFF-kvalificerare eller NAD-roll två gånger i en SG8 ger ERC 42 för fältet. | Utfallet är öppet i v52 (oppna2_R2, R2-DUBBEL). | 10 §7 och §16 (fynd 25) | Negativt CONTRL, eller ERC 41. | Godkänn. |
| 26 | Z02 med rätt kod men fel kedja (L/LK mot vår Z01) ger 42/223. Fält 209 i Z02 jämförs mot vår egen Z01. | Bilaga 4 s. 122 säger "avsänd Z03", medan s. 125 och bilaga 1 knyter Z02 till Z01. Källan saknar egen felkod för kedjemiss. | 11 §6b och §9 (fynd 28, 29, 30) | Jämför mot Z03 enligt s. 122, och handläggning i stället för felkod. | Godkänn. |
| 27 | Giltiga men oförenliga 217/242/254 i mottagen Z04 ger 42/242 och handläggning. | Felkoden är öppen i v52 (oppna2_R1). | 13 §9 (fynd 34) | 42/217 eller 42/254. | Godkänn. |
| 28 | Kund-id som är formellt rätt men inte knutet till anläggningen ger 42/227 "Felaktigt Kund-id <värde>". | Källan har ingen egen felkod (oppna_B). | 12 §6 (fält 227) och §9 (fynd 32) | Ingen avvisning; handläggning. | Godkänn. |
| 29 | Saknad UD-grupp i positivt Z14 ger ingen avvisning tills besked finns. | Bilaga 4 listar inte Z14 för UD (oppna2_R3). | 21 §6.1 och §8 nr 3 (fynd 49) | 41/227. | Godkänn. |
| 30 | `E37` i mottaget Z18 avvisas inte tills besked finns. Gridex sänder aldrig E37 i Z18. | Koden är öppen i v52 (oppna_A, fält 324). | 90 §11 nr 3 (fynd 101) | 42/324. | Godkänn. |
| 31 | S02 för en dygnsavräknad anläggning utan avtal kvitteras positivt. Prognosen lagras inte som gällande, och Gridex larmar. | Det finns ingen styrkt felkod (V36-GRÄNS-05). | 42 §6 (fynd 78) | ERR E29. | Godkänn. |
| 32 | S02 med TIM i stället för SCH: 42/311 när BPI är -T, och 42/508 när upplösningen är 15:806. | Källan anger inte vilket A904 som gäller. | 42 §8 (fynd 79) | 42/508 i båda fallen. | Godkänn. |
| 33 | Preliminära andelstal L915 där 262 är en BRP som bolaget inte har avtal med i området enligt Gridex data ger E29. Annars godkänns de. | Källan säger inte om DDQ ska avvisa L915 för en BRP utan avtal. | 43 §8 (fynd 80) | Godkänn alltid och larma. | Godkänn. |
| 34 | S05-produkter utöver 5031 och M346Q tas emot bara när en avtalad produkt finns i Gridex produktregister; annars E29. | S05 är bilateral, och U anger inte vilka produkter som är tillåtna. | 45 A8 (fynd 88) | Ta emot alla giltiga produkter. | Godkänn. |
| 35 | Bilateral maxeffekt-E66 tas inte emot utan avtal. Om produkt 8716867000016 kommer utan avtal: UTILTS-ERR E29 (koden är giltig i bilaga 1, så ingen APERAK). | Maxeffekt sänds bara efter bilateral överenskommelse (U §3.2.4), men källan anger inget utfall utan avtal. | 41 §8 (fynd 77) | Ta emot och lagra. | Godkänn. |
| 36 | Mottagen E73/E74 (Gridex är varken MDR eller DEA) besvaras med ERR E14 per transaktion. Ingen negativ APERAK, eftersom koderna är giltiga. | Källan förutsätter att mottagaren är MDR/DEA. | 46 §6 och §8 (fynd 90, 91) | Negativ APERAK på BPI. | Godkänn. |
| 37 | Korrigerade slutliga andelstal som kommer efter fristen godkänns och ersätter tidigare värden när 532 är senare. Ingen E50. | EIFS 9 kap. 7 § kräver rättelse men anger ingen sista dag. | 44 §8 (fynd 84) | E50 för sen rättelse. | Godkänn. |
| 38 | Otillåten rollkod i 509 (t.ex. BY) ger 313/42/509 `INCORRECT DATA BY`. A509 utelämnas, eftersom koden inte finns i listan. | U anger inte hur A509 fylls när koden saknas i listan. | 50 §9 (fynd 100) | A509 med mottagen kod. | Godkänn. |
| 39 | Tre-vardagarsrutinen vid utebliven kvittens (E 1 kap. 4 § tredje st.) används också för Z13 och Z18. | Rutinen gäller formellt E kap. 7–11, inte kap. 12. Samma linje finns i OPPNA_FRAGOR D14. | 20 §3 och §8 nr 7; 23 §3; 95 rad 5 (fynd 41, 44, 56) | Ingen eskalering för Z13/Z18. | Godkänn (stöds av D14). |
| 40 | Uteblivet svar på egen Request (E73/E74): larm efter avtalad tid, eller efter fem vardagar om avtalet saknar tid. | Källan anger ingen svarsfrist (UTILTS-REQUEST-RESPONSE). | 46 §2 och §8 (fynd 89, 92) | Ingen bevakning; endast manuell uppföljning. | Godkänn. |
| 41 | UTILTS-ERR på egen S07, E73 eller E74 ger larm och handläggning, ingen automatisk omsändning. | Källan anger inte vad avsändaren gör med en ERR. | 47 §8 (fynd 99) | Automatisk omsändning efter rättelse. | Godkänn. |
| 42 | UTILTS SG8 tas emot upp till 99999 förekomster. | Det är öppet om max är 999 eller 99999. | 40 §22 (fynd 72) | Avvisa över 999. | Godkänn (ta emot tillåtande). |
| 43 | Om UNA saknas eller anger andra tjänstetecken tolkas utbytet med standardtecknen respektive enligt UNA. Utfallet följer syntaxkontrollen. | v52 håller frågan öppen. | 00 §14 nr 1 (fynd 16) | Negativt CONTRL om UNA saknas. | Godkänn. |
| 44 | Internt larm när ett UTILTS-original inte har fått alla kvittenser inom 25 minuter (egen marginal mot 30 minuter). ERR sänds så snart som möjligt därefter. | Ingen källa anger följden av en sen ERR. | 47 §2 (fynd 93) | Larm först vid 30 minuter. | Godkänn. |

## C. Liten

| Nr | Beslut | Varför (vad källan saknar eller säger) | Var | Alternativ | Rekommendation |
|---|---|---|---|---|---|
| 45 | Varje frist får ett förlarm (när få minuter eller timmar återstår) och ett larm när fristen har passerats. | T-40 och KRAV-29E356A kräver bevakning men inget förlarm. | 95 §1 (fynd 102) | Bara larm vid passerad frist. | Godkänn. Förlarmets tid sätts per frist i konfigurationen. |
| 46 | Gridex sänder Z03 en dag före gränsen på 14 dagar respektive 4 kalenderdagar, som säkerhetsmarginal. | Q11 avgör bara räknesättet (kalenderdagar utan helgflytt). Marginalen finns inte i v52. | 12 §9 (fynd 103) | Sänd senast på gränsdagen. | Godkänn, eller gör marginalen till en bolagsinställning. |
| 47 | Dubbletter av UNB/0020 känns igen i minst 30 dagar (utväxlingsloggens lagringstid). | WD-09 anger inte hur länge dubbletter ska kännas igen. | 01 §8 nr 6 (fynd 19) | Kortare eller längre fönster. | Godkänn. |
| 48 | Filnamn i MIME är frivilligt. Om det anges får det innehålla US-ASCII-bokstäver, siffror, `-`, `_` och `.` (punkt inte först), inga blanksteg, och bör vara unikt. | T anger tecknen men nämner inte siffror; v52 (T7-XML-FILNAMN) tillåter siffror. | 00 §8.2 och §14 nr 9 (fynd 15, 17) | Inga siffror i filnamn. | Godkänn. |
| 49 | Z09B med fel BRP före bytet rättas med ett nytt Z09B med rätt BRP och samma 216. Den nyaste giltiga uppgiften gäller. | Källan anger ingen särskild rättelseväg för Z09B. | 17 §8 punkt 3 och §9 (fynd 38, 40) | Återtag och nytt ärende. | Godkänn. |
| 50 | Z18 sänds aldrig med födelsedatum som kund-id. | Förbudet gäller uttryckligen bara Z13. | 23 §5 (fält 227/228) (fynd 58) | Samma regler som i Z13 utan förbud. | Godkänn. |
| 51 | Fält 262 och 510 för E66-produkterna U108Q, UT304Q och UT305Q berör inte DDQ/DGI. Om produkterna någon gång tas emot följer Gridex tidsserieproduktlistan. | Frågan är öppen i v52. | 41 §8 (fynd 74) | – | Godkänn. |
| 52 | Två DTM+92 (eller två DTM+93) i samma Z09D-objekt: handboken väljer inget utfall. Gridex sänder aldrig så, och Z09D tas inte emot av Gridex. | Källan anger inget utfall, och v52 håller frågan öppen (oppna2_R1). | 17 §9 (fynd 39) | – | För in som öppen fråga; inget att godkänna. |

## Sammanslagning av kontrollens 90 rader

| Beslut nr | fynd.tsv-rader (EGET_BESLUT) |
|---|---|
| 1 | 21, 22, 23, 26 |
| 2 | 67, 68, 104 |
| 3 | 42, 43 |
| 4 | 70 |
| 5 | 71 |
| 6 | 65, 69 |
| 7 | 95, 96 |
| 8 | 73 |
| 9 | 24, 27, 35, 36, 37 |
| 10 | 31, 33, 59, 61 |
| 11 | 18, 20 |
| 12 | 48, 62, 63, 64 |
| 13 | 76 |
| 14 | 75, 98 |
| 15 | 85, 86, 94, 97 |
| 16 | 82, 83, 87 |
| 17 | 81 |
| 18 | 51, 53, 57, 60 |
| 19 | 55 |
| 20 | 52, 54 |
| 21 | 45, 50 |
| 22 | 46, 47 |
| 23 | – (nytt beslut; följd av MOTSÄGELSE-raderna 14, 111) |
| 24 | 66 |
| 25 | 25 |
| 26 | 28, 29, 30 |
| 27 | 34 |
| 28 | 32 |
| 29 | 49 |
| 30 | 101 |
| 31 | 78 |
| 32 | 79 |
| 33 | 80 |
| 34 | 88 |
| 35 | 77 |
| 36 | 90, 91 |
| 37 | 84 |
| 38 | 100 |
| 39 | 41, 44, 56 |
| 40 | 89, 92 |
| 41 | 99 |
| 42 | 72 |
| 43 | 16 |
| 44 | 93 |
| 45 | 102 |
| 46 | 103 |
| 47 | 19 |
| 48 | 15, 17 |
| 49 | 38, 40 |
| 50 | 58 |
| 51 | 74 |
| 52 | 39 |

Summa: 90 rader (15–104) → 52 beslut, varav 1 nytt i den här omgången. Alla 90 rader är täckta.
