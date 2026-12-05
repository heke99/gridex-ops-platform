# Gridex EL AB – kvarvarande Ediel-frågor

Källkontrollerat den 5 december 2026. Nedan finns tre fristående mejlutkast. Numreringen 1–24 i utkastet till Svenska kraftnät följer den inskickade listan. Punkt 25 fångar den separata skillnaden mellan PRODAT-exemplen och testdata för ordinarie ESCO-avslut.

## Till Svenska kraftnäts Edielkundtjänst

**E-post** ediel@svk.se  
**Ämne** Kvarvarande frågor om PRODAT, UTILTS och tekniska regler

Hej,

Gridex EL AB bygger Ediel-stöd för elhandelsföretag och energitjänsteföretag. Vi har kontrollerat PRODAT/APERAK 26.A rev 4 och 27.A rev 1, UTILTS/APERAK 25-A-5, Generella tekniska regler 24.A rev 7, Svensk Elmarknadshandbok 26B och TGT 6.0.6 med testdatabilagor. Vi önskar besked om följande fall.

För kvittensfrågorna får ni gärna ange meddelandetyp, vad som avvisas, antal svar, BGM-fält, ERC, A903/A904, vid behov A905 samt original- och returidentitet. Ange vilken version svaret gäller för. En syntetisk indatafil och den förväntade råkvittensen räcker som exempel.

1. **UTILTS med fel juridisk mottagare.** Anta att UNB och transporten leder till en verifierad teknisk mottagare, men att NAD+MR innehåller ett korrekt formaterat Ediel-ID för ett annat bolag som mottagaren saknar mandat att ta emot för. UTILTS §5.2 och Bilaga 1 s. 122 beskriver huvudkontrollen. Vilket exakt applikationssvar ska lämnas och till vilken returidentitet?

2. **PRODAT fält 313, BGM/4343.** T §2.2 s. 18 beskriver utebliven APERAK-begäran som en omständighet som i sig ej är ett fel. P/P27 Bilaga 4 s. 122 anger att en avvisning med anledning av fält 313 förutsätter att fältet saknas eller har annat värde än AB/NA. Bilagan kräver ingen ovillkorlig avvisning. Hur ska ett i övrigt giltigt Z02 hanteras när 313 saknas? Ange separat vad som gäller om fältet finns men har ett otillåtet värde. Bekräfta om den generella kontrollen av ett otillåtet fältvärde i det senare fallet ger ERC 42 och A904=313.

3. **Z04A/Z26 för sistahandsleverans från 1 juli 2027.** P27 §2.1 s. 15 anger att en obefogad Z04A bör avvisas. Bilaga 4 s. 125 anger kontroll av giltigt nätområde i fält 260 och mottagarens roll. Vilka uppgifter eller vilket register ska mottagaren använda för att verifiera grunden för överföringen enligt elmarknadslagen 11 kap. 22–28 §§? Ange kvittensutfall dels när mottagaren saknar rollen i området, dels när rollen stämmer men grunden för överföringen saknas. [Elmarknadslagen](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/elmarknadslag-20261281_sfs-2026-1281/)

4. **Dubblerad PRODAT-kvalificerare i ett syntaxgiltigt meddelande.** Ange utfallet för dubbelt `CCI++Z13` inom samma transaktion, fält 223, och för dubbelt `RFF+LI`, fält 226. För vartdera fallet behövs utfall vid identiska respektive motstridiga värden. Vilken omfattning och vilken ERC/A903/A904 gäller?

5. **Två DTM+92 eller två DTM+93 i Z09D.** P Bilaga 4 s. 123 anger A903=109 när både startfält 210 och slutfält 211 finns. Kopplingen till ERC 40 står i P §3.3 s. 94. Vilket utfall gäller vid upprepning av bara 210 respektive bara 211 inom samma transaktion?

6. **Ombytta tekniska parter i UNB med korrekta affärsparter i NAD.** När UNB/0004 och UNB/0010 är syntaktiskt giltiga men ombytta, ska något svar lämnas om verifierad returväg finns? Ange i så fall kvittens, egna UNB-parter och originalparter i UCI, eller motsvarande APERAK-referens. Vad gäller om returvägen är oklar? Vi utgår från att T §2.1.2 skiljer syntaxkontroll från kontroll av parternas identitet.

7. **ESCO Z13/Z14/Z15/Z18 med gasprofil.** Svensk el använder `23-DGI-PRODAT` och tillämplig elversion. Ange utfallet när bara UNB/0026, fält 311, har `27-DDQ-PRODAT`, när bara UNH/0057, fält 312, har `E2SE6B` och när båda är fel. För felaktigt 311 anger P/P27 Bilaga 4 s. 122 förväntad BPI i PRODAT:s APERAK, medan T §5.2.3 beskriver spegling av originalets BPI. T ger stöd för originalets BPI i CONTRL, och Bilaga 4 ger stöd för korrigerad BPI i APERAK när mottagaren kan fastställa förväntad profil. Bekräfta exakt BPI och UNH-version i svaren på respektive mutation.

8. **L654Q vid exakt 50 MW.** P/P27 s. 71 och produktkatalogens rad för L654Q anger över 50 MW. Handbok 26B §7.1.7 s. 146 anger minst 50 MW. Vilken produkt gäller vid exakt 50 MW, och vilken publicering ska justeras? [Tidsserieprodukter](https://www.ediel.se/Portal/Document/2702)

9. **Energidelningstillstånd upprättat med S17 januari–mars 2027.** För nya energidelningsflöden anger P27 §2.3 S19 från 1 april. Hur avslutas ett äldre aktivt tillstånd? Ange för både Z18 och Z15 exakt värde i UNH/0057, fält 223, fält 325 och hur fält 226 i Z15 matchar Z18. Ange perioderna 1–14 april respektive från 15 april separat. Ett positivt råfilsexempel med båda meddelandena vore till hjälp. [PRODAT 27.A](https://www.ediel.se/Portal/Document/3378) · [ETG 27 oktober 2026](https://www.ediel.se/Portal/Document/3380)

10. **Företag utsett av elproducenten.** Rätten att få mätresultat i inmatningspunkten skickade till ett utsett företag följer i dag av 9 a § i förordning (1999:716) och från 1 januari 2027 av elsystemförordningen 10 kap. 18 §. EIFS 7 kap. 12 § anger Ediel för start och avslut. Vilken aktörsroll, Application Reference, meddelandetyp, undertyp och vilka identitets- och uppdragsfält används? Är detta samma tillståndsprocess som Z13/Z14/Z18 för en berättigad part, och vilket underlag ska nätföretaget förvänta sig från det utsedda företaget? Vi frågar Ei separat om vilken rättslig betydelse ett kundgodkännande och treveckorsfristen har i detta fall. [Förordning 1999:716](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/forordning-1999716-om-matning-berakning-och_sfs-1999-716/) · [Elsystemförordningen 10 kap.](https://data.riksdagen.se/dokument/sfs-2026-1522.html#K10)

11. **Flera UTILTS-meddelanden eller flera NAD+MR.** UTILTS §3.6.19 anger ett meddelande per kuvert. Vi avser i övrigt syntaxgiltig EDIFACT med korrekt UNZ-räknare. Vilket applikationsutfall gäller för två UNH med samma MR, två UNH med olika MR och två MR i ett enda UNH? Ange antal svar och originalreferens i SG1/DOC för varje fall. T §§2.1.2–3 styr syntaxkontrollen och UCI refererar till originalkuvertet. Bekräfta även hur många CONTRL som ska returneras i det otillåtna fler-UNH-fallet.

12. **Oförenliga men var för sig giltiga 311 och 509 i UTILTS.** När till exempel `23-DDQ-…` i UNB kombineras med rollen DGI i NAD, vilket fält anges i A904 om avsedd affärsroll är oklar? Ange även fallet där rätt roll kan härledas entydigt. Vi utgår från regeln om A509 från originalet i UTILTS §5.3 och undrar vilket fält som ska pekas ut som fel.

13. **Dygnsupplöst UTILTS för dygnsavräknad anläggning utan mätarställningar.** Vi avser upplösningen `1:804` och en transaktion längre än ett dygn, där den erforderliga bilaterala överenskommelsen finns. För de angivna transaktionsorsakerna anger UTILTS §3.6.18 s. 47 ett dygn när avräkningsmetoden ej är månad. Bilaga 2 s. 130–131 anger i motsvarande gren att dygnsupplösning får omfatta minst ett dygn och högst en hel kalendermånad. Vilken gräns gäller för sändning respektive mottagning? Om ett dygn är gränsen, bekräfta om en längre leveransperiod i fält 245 ger UTILTS-ERR med E50.

14. **E66 för U108Q, UT304Q och UT305Q.** Produktkatalogen anger 262 för U108Q och 262/510 för UT304Q och UT305Q. UTILTS §§3.7.2 och 3.9 ger inget tydligt stöd för motsvarande NAD/PIA i E66. Kan ni publicera ett giltigt E66-exempel per produkt med exakt BPI, produktidentifiering, segment och kvalificerare för de obligatoriska uppgifterna? Den aktiva kvartprodukten U108Q anges som E66 och den historiska timprodukten U108 som S01 i katalogens flik för borttagna produkter. Bekräfta att E66 gäller den aktiva produkten och vilken publicering som behöver ändras. [Tidsserieprodukter](https://www.ediel.se/Portal/Document/2702)

15. **Paketeringsfel i UTILTS.** Ange utfall separat för blandning av kvart och månad i ett meddelande, för blandade anledningar i fält 223 och för ett BPI-suffix som inte stämmer med transaktionens upplösning. UTILTS §§3.6.18–19 avgränsar paketeringen. För en i övrigt korrekt S02 med månadsupplösning `1:802` och ett felaktigt `-T` pekar huvudtabellen på fält 311. Bekräfta det isolerade fallet och ange utfallet för de andra kombinationerna.

16. **S02 med negativ energi eller utan avtal.** Handbok 26B §7.1 s. 134 och 140–141 beskriver att negativ prognosenergi ej ska förekomma och att S02 för dygnsavräknad punkt förutsätter bilateral överenskommelse. Vilken kvittens används för negativt 515? Ska mottagaren alltid avvisa ett i övrigt korrekt S02 när den bilaterala överenskommelsen saknas, och med vilket exakt utfall? TGT:s upplösningsprov för 508 gäller ett separat fel.

17. **Testflagga i CONTRL vid flaggad bilateral trafik.** Ska själva CONTRL-kuvertet bära UNB/0035=1 när originalet har 0035=1? T §4.2.1 beskriver flaggad testtrafik. Portalens TGT använder en egen testuppställning utan flagga. Vi önskar en regel eller råkvittens för det bilaterala fallet.

18. **UNA i syntaxgiltiga avvikelser.** T §4.1.1 kräver den svenska UNA vid sändning. För UNOC:3 med Ediels tryckbara separatorer utan UNA ger den refererade grundsyntaxen ett syntaxfel. Om originalreferenser och returväg går att fastställa följer negativt CONTRL enligt T §§2.1.2–3. Vilket mottagningsutfall gäller separat för en syntaktiskt giltig alternativ UNA och för utebliven UNA när kuvertet faktiskt använder syntaxversionens standardavgränsare?

19. **Spärrkontroll och utgången CRL.** Vilken policy och vilket avtalsvillkor gäller för det aktuella Edielcertifikatet när ingen ny CRL kan hämtas och den senast sparade listan har löpt ut? T Bilaga A.3.2.1 beskriver föregående lista med larm. CP-SVK ver 5 §4.4.7 c anger att certifikatet ej ska godtas om spärrkontrollen ej kan genomföras. Beskriv separat den tillåtna hanteringen för mottagarens PRODAT/S/MIME-certifikat respektive TLS-servercertifikatet, och hänvisa till beslutad policy. [Edielavtalet och certifikatdokumenten](https://www.ediel.se/Info/2026edielavtal)

20. **Å, Ä eller Ö i identitetsfält.** T §6 förbjuder de svenska tecknen i identiteter och subadresser. Vilket utfall gäller för en i övrigt syntaktiskt läsbar fil vid fel i UNB/0004, UNB/0010, subadressen respektive affärspartens NAD-identitet? Ange i vilka fall svar går att returnera och på vilken verifierad adress.

21. **Elleverantörens uppsägning samma dag.** Från 1 januari 2027 gäller anmälningsskyldigheten i elmarknadslagen 12 kap. 12 §. Handbokens Z08H/Z05L beskriver hävning. Vilken kanal, meddelandetyp, undertyp och vilka fält ska användas för uppsägningen enligt 12 §? Finns ett samordnat övergångsförfarande om anvisningen ännu saknas? [Elmarknadslagen 12 kap. 12 §](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/elmarknadslag-20261281_sfs-2026-1281/)

22. **24-timmarsbyte, helg och årsskifte.** Branschens besked anger Z04L inom 24 timmar från mottagen Z03L vid godkänt byte från 1 januari 2027. EU 2026/855 art. 1 anger tekniskt byte inom högst 24 timmar och möjlighet att utföra det varje arbetsdag. Enligt art. 12 börjar art. 3 om referensmodellen tillämpas 31 december 2026. Kan ni ange sista sändningstid för Z04L för en fullständig Z03L som kommit in torsdag 31 december 2026 kl. 16.00 respektive fredag 8 januari 2027 kl. 16.00, svensk tid, och vad som gäller om Z03L mottas under helg? Bekräfta också om och hur Z05L till den frånträdande elhandlaren motsvarar EU:s steg 1.17 och följer samma tidsgräns. Handbok 26B §4.1.8 anger simultan sändning av Z04L och Z05L i den beskrivna processen. [Branschbeskedet](https://www.energiforetagen.se/kc/plattformar/elmarknadsutveckling/Aktuellt/tekniskt-leverantorsbyte-pa-24-h/) · [EU 2026/855](https://eur-lex.europa.eu/eli/reg_impl/2026/855/oj/eng)

23. **Nätföretagets underrättelser enligt EIFS 11 kap. 14–17 §§.** Vilken av Svenska kraftnät beslutad kanal och teknisk profil gäller för vardera 14–16 §§? Ange hur kanalen uppfyller EIFS 1 kap. 4 § och vem som är mottagare. Handbok 26B §§7.2.3–4 beskriver Online Service för angivna struktur- och andelstalsfall, vilket ger visst stöd för 17 §. Bekräfta också kanalen för återstående fält och förändringar enligt 17 §. [EIFS 2025:1 s. 24–25](https://ei.se/download/18.5094606019684fe27e01895/1746156902909/EIFS-2025-1-om-m%C3%A4tning-och-rapportering-av-%C3%B6verf%C3%B6rd-el.pdf#page=24)

24. **Testdata för UTILTS U2.2.4 och U3.2.2.** I TGT UTILTS Bilaga 1 el 3-1-0-v2026 anger C513 och C543 i leverantörsbladet samt C114 i ESCO-bladet 15 minuter med kvalificerare 806. Samma blad anger sista observations-ID 24, 26 respektive 24 i C534, C567 och C135. Versionsblad D73 beskriver en ändring från timme till kvart. TGT 6.0.6 s. 96 och 103 beskriver en leveransperiod på ett dygn med energivärden för 22 timmar och godtar E87 eller E50 för det avsiktliga periodfelet. 22 timmar motsvarar 88 energikvartar. Bekräfta exakt antal energiobservationer, eventuella separata mätarställningar och värden i observations-ID i respektive portalfixtur. Kan ni publicera rättad testdata eller de råfiler som testsystemet använder? [Ediels systemtest och testdata](https://www.ediel.se/Info/systemtest)

25. **B79 i PRODAT-exempel för Z18/Z15.** Handbok 26B §11.4.1 och testdata till TGT 6.0.6 fall 6.2.2 och 9.1.2 (TGT PRODAT Bilaga 1 el 4-0-5, testkund 61 och 75) använder B80 för ordinarie avslut från ESCO. Testkund 74 i TGT 9.1.1 har ett Z15 med B79 vid kundåterkallelse. P26 Bilaga 5 s. 141–142 och P27 s. 142–143 parar däremot ett Z18 med ett Z15, båda med B79 i fält 324. I vilket fall ska ESCO initiera en Z18 med B79, och vilket svar förväntas? Alternativt, är det en exempelkorrigering som behövs?

Vi har också tre dokumentationsfrågor.

- **Fält 312.** E2SE5A står kvar i P/P27 Bilaga 4 s. 122. Vi använder huvudtabellernas elversioner E2SE6A och E2SE7A utifrån giltighetsdatum och T §1.4. Kan tabellraden uppdateras och det exakta avvisningsutfallet för en utgången version anges?
- **Fält 217/242/254.** Vilken ERC och vilket A903/A904 ska användas när kombinationen är otillåten men varje värde är giltigt för sig? Bekräfta uttryckligen om 42/242 är avsett eller om det finns olika regler beroende på vilken del som är fel.
- **Fält 217 i Z13S.** P27:s exempel på s. 139 använder Z03 i Z13S, där nätägaren avgör mätmetod. Z14S-exemplet visar Z04 för den bekräftade kvartsmätmetoden. Kan skillnaden mellan begäran och bekräftelse skrivas uttryckligen i §2.3?

Med vänliga hälsningar  
Gridex EL AB

---

## Till Energimarknadsinspektionen

**E-post** registrator@ei.se  
**Ämne** Tillämpning av EIFS 2025:1 och uppsägningsanmälan enligt elmarknadslagen

Hej,

Gridex EL AB bygger stöd för elhandelsföretag och energitjänsteföretag. Vi behöver följande förtydliganden om de regler som styr informationsutbytet med nätföretag.

1. **Syftet ”Giltigt tillstånd saknas” enligt 12 kap. 8 §.** I vilka situationer ska värdet anges och av vem? PRODAT fält 323 har B71–B76, medan Sveriges rapportering om nationell praxis anger även den sjunde beteckningen. Vi ser samtidigt i 12 kap. 9 § kravet på ett giltigt tillstånd inför delning, och i 11 § kravet att registrera fall där mätvärden tillgängliggjorts utan giltigt tillstånd. Är den sjunde beteckningen avsedd för utgående begäran, för registeruppgifter eller för ett annat angivet förfarande? Om den hör till begäran, vilken publicerad kod eller kanal ska användas? [EIFS 2025:1](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251) · [Sveriges rapport om nationell praxis, Table IV H33/H39](https://ei.se/download/18.3c954e58197a1e93afe3718/1751284253694/Rapportering-av-nationell-praxis.xlsx)

2. **Tre vardagar vid saknad kvittens enligt 1 kap. 4 §.** Andra stycket anger 30 minuter från tillhanda för kvittensen. Vilken exakt händelse startar de tre vardagarna i tredje stycket, med vardagsbegreppet i 1 kap. 2 §? Ta gärna ett exempel där ett berört meddelande kommer tillhanda fredag 8 januari 2027 kl. 16.00, svensk tid. Ange första räknade vardag och sista dag och tidpunkt för att uppmärksamma mottagaren.

3. **Samma-dagsanmälan från 1 januari 2027.** Har Ei beslutat om eller planerar Ei föreskrifter enligt bemyndigandet i elsystemförordningen 12 kap. 24 § första stycket 1? Vilken mottagningsväg och vilka uppgifter ska användas för att uppfylla elmarknadslagen 12 kap. 12 § från ikraftträdandet? Om en nationell övergångslösning finns, ange giltighetsdatum och länk till beskedet. [Elmarknadslagen](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/elmarknadslag-20261281_sfs-2026-1281/) · [Elsystemförordningen 12 kap.](https://data.riksdagen.se/dokument/sfs-2026-1522.html#K12)

4. **Dagberäkning och helgdagar.** I 11 kap. 6 § räknas fristen efter mottagandet av en fullständig anmälan. Tolfte respektive trettionde dagen i 7 kap. 5 § räknas efter mätdygnet. Bekräfta kalenderberäkningen och ange om 2 § lagen (1930:173) flyttar respektive slutdag när den infaller på lördag eller helgdag. Ett exempel per frist vore till hjälp. [Lag 1930:173](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-1930173-om-berakning-av-lagstadgad-tid_sfs-1930-173/)

5. **Underrättelser till Svenska kraftnät eller dess utsedda mottagare.** Hur tillämpas Ediel-kravet i 1 kap. 4 § för 11 kap. 14–17 §§? Kan registrering i eSett Online Service uppfylla kravet för någon av de här underrättelserna, och i så fall vilka? Vi avser att be Edielkundtjänsten om den tekniska mappningen.

6. **Företag utsett av elproducenten.** Hur ska nätet styrka producentens begäran och utnämning enligt 9 a § förordning (1999:716), från 1 januari 2027 enligt elsystemförordningen 10 kap. 18 §, vid start och avslut enligt EIFS 7 kap. 12 §? Ska processen också omfattas av kundgodkännande och treveckorsfrist enligt 12 kap. 9–10 §§, eller finns ett särskilt förfarande för den producentutsedda mottagaren? [Elsystemförordningen 10 kap.](https://data.riksdagen.se/dokument/sfs-2026-1522.html#K10)

Med vänliga hälsningar  
Gridex EL AB

---

## Till bolagets jurist eller dataskyddsombud

**Ämne** Mätvärden, bevarandetider och kundidentifiering i Ediel

Hej,

Vi behöver ett dokumenterat ställningstagande för Gridex EL AB och en beslutsmodell som även fungerar för andra ansvariga bolag som använder plattformen. Ange gärna för varje behandling vem som är personuppgiftsansvarig, syftet, rättslig grund, vilken åtkomst som får fortsätta, när bevarandetiden börjar räknas, när gallring ska verkställas och vilka undantag som ska dokumenteras.

1. **ESCO:s redan mottagna data efter upphört marknadstillstånd eller återkallat samtycke.** EIFS 12 kap. 10 § styr nätföretagets stopp av rapporteringen vid nästa dygnsskifte efter avslutat tillstånd. Vi behöver bedöma det mottagande bolagets fortsatta behandling separat. Ange per ändamål och dataklass vilka uppgifter som måste raderas eller kan bevaras, på vilken grund och hur eventuell uttrycklig raderingstid i tillståndsunderlaget ska följas upp. Ange även vilken åtkomst som kan motiveras av exempelvis en konkret rättslig förpliktelse eller ett aktivt rättsligt anspråk. GDPR artikel 7.3 gäller samtyckets återkallelse och artikel 17 anger radering och undantag. [GDPR artiklarna 5–7 och 17](https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=sv) · [EIFS 2025:1](https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251)

2. **Bevarande per roll och dataklass.** Fastställ regler för Ediel-original, kvittenser, normaliserade mätvärden, månadsstatistik, ärenden, ärendebilagor och andra kunduppgifter hos elhandelsbolaget respektive energitjänsteföretaget. T §7.7.1 anger minst 30 dagar för utväxlingsloggen. Räkenskapsinformation omfattas av bokföringslagen 7 kap. 2 § och bevaras till och med utgången av det sjunde året efter kalenderåret då räkenskapsåret avslutades. Bedöm vilka mätvärdesversioner, underlag och bilagor som fyller den funktionen. Bedöm också hur kundens rätt till historisk förbrukningsinformation i förordning (2023:242) 14 §, från 1 januari 2027 elsystemförordningen 12 kap. 17 §, påverkar vilken information som måste kunna tas fram. Ange konkreta tider och startpunkter för övrig data, samt villkor för gallringsstopp och faktisk radering. [Bokföringslagen](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/bokforingslag-19991078_sfs-1999-1078/) · [Elsystemförordningen 12 kap.](https://data.riksdagen.se/dokument/sfs-2026-1522.html#K12)

3. **Personnummer och samordningsnummer som kund-ID i PRODAT.** P §2.6 s. 82 kräver överenskommelse med elanvändaren för att använda personnummer som kund-ID och anger hur samordningsnummer behandlas. Vi behöver fastställa vilken grund enligt GDPR artikel 6 som bär användningen per roll och syfte. Bedöm dessutom om användning utan samtycke är klart motiverad enligt dataskyddslagen 3 kap. 10 § eller om GDPR-samtycke krävs i den konkreta situationen. Ange hur Ediel-överenskommelsen bör dokumenteras och vilken information kunden ska få enligt artikel 13 eller 14. [Dataskyddslagen 3 kap. 10 §](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-2018218-med-kompletterande-bestammelser_sfs-2018-218/) · [IMY om personnummer och samordningsnummer](https://www.imy.se/verksamhet/dataskydd/det-har-galler-enligt-gdpr/introduktion-till-gdpr/personuppgifter/personnummer/)

Med vänliga hälsningar  
Gridex EL AB

---

## Internt källfacit före svar från mottagarna

P är PRODAT 26.A rev 4, P27 är PRODAT 27.A rev 1, U är UTILTS 25-A-5, T är teknisk anvisning 24.A rev 7 och H är handbok 26B. Byggunderlaget avser de uttryckliga reglerna och de publicerade testfallen. De angivna svaren från myndigheter, nätföretag och bolagets jurist har ännu inte inhämtats.

[PRODAT 26.A](https://www.ediel.se/Portal/Document/3338) · [PRODAT 27.A](https://www.ediel.se/Portal/Document/3378) · [UTILTS 25-A-5](https://www.ediel.se/Portal/Document/3364) · [Teknisk anvisning 24.A](https://www.ediel.se/Portal/Document/3314) · [Handbok 26B](https://www.elmarknadshandboken.se/Dokumentation/Texter/NEMHB.pdf) · [TGT och testdatabilagor](https://www.ediel.se/Info/systemtest)

| ID | Svar som går att styrka nu | Det exakta besked som återstår |
|---|---|---|
| Svk 1 | NAD+MR är juridisk mottagare i UTILTS. U §3.9 och §5.2 placerar ett konstaterat fel i huvudkontrollen. Skydda bolagsgränsen innan affärseffekt. | ERC, fält och säker retur vid en giltig annan parts identitet. |
| Svk 2 | P §2.2 gör 313 frivilligt i Z01 och obligatoriskt i Z02. T §2.2 och P Bilaga 4 ger olika besked om utelämnande. CONTRL enligt T §§2.1–2.1.2 gäller separat. | Om mottagaren ska godta ett annars korrekt Z02 utan fältet, och exakt applikationssvar vid saknat respektive otillåtet värde. UTILTS (BGM/4343) ingår inte: fallet är avgjort i U §3.9 s. 72 (Svk4, omgång 8). |
| Svk 3 | P27 §2.1 anger att obefogad Z04A bör avvisas. Fält 260 kontrolleras mot område och roll enligt Bilaga 4 s. 125. Elmarknadslagen 11 kap. 22–28 §§ styr överföringen vid förlorat balansansvar. | Vilka grunder mottagaren kan verifiera och vilken negativ kvittens varje fel ger. |
| Svk 4 | P §2.5 tillåter upprepning av grupperna i grundsyntaxen. De svenska uppgifterna är fält 223 och 226. Syntaxgiltiga dubbletter prövas i applikationskontrollen. | Kod, fält och omfattning för identiska respektive motstridiga förekomster. |
| Svk 5 | P Bilaga 4 s. 123 anger 40/109 när både 210 och 211 finns i Z09D. | Utfallet för dubbel förekomst av ett enda kvalificerarvärde. |
| Svk 6 | T §2.1.2 avgränsar syntax från partskontroll. Ett CONTRL som kan returneras över verifierad väg bär originalets UNB-parter i UCI enligt §2.1.3. | Om svar ska sändas och vilket svar ombytta identiteter ska ge. |
| Svk 7 | P §2.4.1 avgränsar Z13–Z18 till el. Rätt Application Reference är `23-DGI-PRODAT` och 0057 väljs enligt gällande elprofil. | Felkod vid felaktigt 311, 312 och båda, samt specifik APERAK-BPI vid fel i 311. |
| Svk 8 | Kodlistan och P/P27 anger strikt över 50 MW. Enligt den skrivna kodgränsen kvalificerar exakt 50 MW därför ej för L654Q. H §7.1.7 anger minst 50 MW. | Samordnad produktregel vid exakt 50 MW. |
| Svk 9 | S17 används i den inledande energidelningen. P27 §2.3 anger S19 för ordinarie energidelning från 1 april. Bilaga 4 s. 125 kräver känt ID i 325 och matchande 226 när ett motsvarande Z18 finns. | Övergångsregeln för ett redan aktivt S17-tillstånd i båda riktningarna. |
| Svk 10 | Rätten till producentens utsedda mottagare finns i 1999:716 9 a § och kvarstår från 2027 enligt 2026:1522 10 kap. 18 §. EIFS 7 kap. 12 § anger Ediel för start och avslut. | Exakt roll, profil, fält och om den ordinarie godkännandeprocessen i 12 kap. tillämpas. |
| Svk 11 | U §3.6.19 kräver ett meddelande per kuvert. T §§2.1.2–3 anger att syntaxkontrollen läser UNZ-räknaren och att UCI refererar till originalkuvertet. En i övrigt syntaxgiltig fil kan uppfylla dessa kontroller trots felaktig svensk paketering. | Antal CONTRL för det otillåtna fler-UNH-fallet samt typ, antal, kod och originalreferens för applikationsutfallet. |
| Svk 12 | T §5.2.3 kräver förenliga roller. U §5.3 styr A509 från originalet. | Om A904 ska vara 311 eller 509 i kollisionsfallet. |
| Svk 13 | U §3.6.18 beskriver ett dygn för den angivna sändningssituationen. U Bilaga 1 s. 125, fält 508, tillåter `804` endast efter överenskommelse. Bilaga 2 s. 130–131 anger upp till en hel kalendermånad för dygnsupplösning i motsvarande gren, under leveransperiod 245 med felorsak E50. | Vilken periodgräns som har företräde och om E50 ska användas för en längre transaktion i det specificerade fallet. |
| Svk 14 | Produktkatalogen anger de tre E66-produkterna och respektive 262/510. Aktiv U108Q är en kvartprodukt under E66, och historisk U108 är en annan kod för timprodukt under S01. U:s segmenttabell ger en konflikt för fälten. | Giltiga filer, segment och BPI per produkt, samt bekräftelse av katalogens aktuella mappning. |
| Svk 15 | U §§3.6.18–19 avgränsar blandad upplösning och anledning. En isolerad felaktig BPI på en annars giltig månads-S02 träffar huvudfält 311 enligt S02-tabellen. | Exakt kvittens för respektive sammansatt paketeringsfel och vilket fel som ska prioriteras. |
| Svk 16 | H §7.1 anger att negativa S02-värden ej ska förekomma och beskriver bilateral överenskommelse för dygnsavräknad punkt. U:s E98-kontroll avser andra teckenfall. | Exakt S02-kvittens för negativt 515 respektive frånvaro av överenskommelse. |
| Svk 17 | T §4.2.1 definierar 0035 för flaggad testtrafik. Testportalen använder sin egen testuppställning utan flagga. | Spegling av 0035 i CONTRL vid flaggad bilateral trafik. |
| Svk 18 | Utelämnad UNA tillsammans med Ediels tryckbara separatorer i UNOC:3 ger ett syntaxfel. T anger negativt CONTRL vid användbar originalreferens och returväg. | Mottagningsbeslut för de två särskilda, syntaxgiltiga profilavvikelserna. |
| Svk 19 | T A.3.2.1 beskriver en tidigare CRL som reserv med larm. CP-SVK v5 §4.4.7 kräver aktuell spärrkontroll. TLS-serverns spärrkontroll regleras separat i T A.2.2.1. | Företräde för den faktiskt avtalade certifikatprofilen och tillåten åtgärd för respektive certifikattyp. |
| Svk 20 | T §6 förbjuder Å, Ä och Ö i identitetsfält och subadresser. T §2.1.2 skiljer syntax från identitet. | Exakt kvittens, fält och returväg per identifierare. |
| Svk 21 | Elmarknadslagen 12 kap. 12 § kräver anmälan på uppsägningsdagen från 1 januari 2027. H §§1.4.5 och 10.2.1 beskriver Z08H och Z05L för hävning. | Publicerat format, fält och eventuell tillfällig mottagningsväg för den nya laganmälan. Tills en gemensam kanal är styrkt behöver rätt systemansvarig bekräfta sin faktiska mottagningsväg för bolaget. |
| Svk 22 | Branschbeskedet anger högst 24 timmar från mottagen Z03L vid godkänt byte. EU 2026/855 tabell III.1 steg 1.17 omfattar avisering till berörda direkt efter att begäran validerats. H §4.1.8 anger simultan Z04L/Z05L i den beskrivna processen. | Svensk tidsberäkning över helg och brytpunkt samt formell mappning av Z05L till steg 1.17. |
| Svk 23 | EIFS lägger underrättelserna på nätföretaget. H §§7.2.3–4 ger stöd för Online Service i vissa §17-fall. | Kanal, mottagare, fält och relation till Ediel-kravet per 14–17 §§. |
| Svk 24 | TGT s. 96 och 103 beskriver ett dygn med energivärden för 22 timmar och godtar E87 eller E50 i det provet. Det motsvarar 88 energikvartar med den upplösning Excel och versionsbladet anger. De publicerade observationsraderna slutar på andra ID:n. | Exakta råfiler, antal mätarställningar och rättad testbilaga. Internt ID Svk-TD24 (ej blockerande); regeln för E50/E87 (Svk29) är beslutad. |
| Svk 25 | H §11.4.1 och TGT 6.2.2/9.1.2 använder B80 för ordinarie ESCO-avslut. TGT 9.1.1 använder B79 i Z15 vid återkallelse. P:s och P27:s exempel visar B79 i både Z18 och Z15. | När just B79-paret ska användas och hur det kvitteras. |
| Ei 1 | EIFS 12 kap. 8 § listar sju värden. P/P27 har endast B71–B76 i 323. Kravet på giltigt tillstånd följer av 9 §. | När den sjunde beteckningen ska användas och eventuell Ediel-kod. |
| Ei 2 | Kvittensens 30 minuter räknas från tillhanda. Regeln om uppmärksammande inom tre vardagar avser berörda förfaranden enligt 7–11 kap. | Exakt utgångspunkt och sista tidpunkt för trevardagarsfristen. |
| Ei 3 | Elmarknadslagen anger samma dag. Elsystemförordningen 12 kap. 24 § ger Ei bemyndigande att föreskriva om anmälan. | Aktuell föreskrift, formellt övergångsbesked eller bekräftad mottagningsväg hos rätt systemansvarig. |
| Ei 4 | Startpunkterna står i EIFS 11 kap. 6 § och 7 kap. 5 §. 2 § lag 1930:173 har en huvudregel om framflyttning för åtgärdsfrister när slutdagen infaller på angivna dagar. | Beräkningen av sista dagen för varje omfrågad EIFS-frist. |
| Ei 5 | Skyldigheten och Ediel-ordalydelsen finns i EIFS. Handboken ger stöd för vissa strukturärenden i Online Service. | Om en Online Service-åtgärd uppfyller själva underrättelseskyldigheten i respektive fall. |
| Ei 6 | Producentens begäran och utnämning har särskilt förordningsstöd. EIFS 12 kap. 9–10 §§ reglerar giltighet och tre veckors godkännandetid för den beskrivna elanvändarprocessen. | Vilket underlag som styrker producentens utnämning och om 12 kap. även tillämpas i det särskilda fallet. |
| Jurist 1 | EIFS 12 kap. 10 § styr nätets rapportstopp. GDPR art. 5–7 och 17 styr fortsatt behandling och radering hos mottagaren. Återkallat samtycke påverkar inte tidigare laglig behandling, och fortsatt behandling för ett ändamål kräver giltig grund. | Bolagets prövning per ändamål, dataklass, tillståndsvillkor och eventuellt undantag. |
| Jurist 2 | Utväxlingslogg minst 30 dagar enligt T §7.7.1. Räkenskapsinformation enligt BFL 7 kap. 2 §. Kundens tillgång till historik enligt förordning (2023:242) 14 § respektive elsystemförordningen 12 kap. 17 §, med angivna förutsättningar. | Exakta policyfrister för respektive övrig dataklass, behandlingens startpunkt för klockan, gallringsstopp och faktiskt raderingsförfarande. |
| Jurist 3 | GDPR art. 6 kräver en grund. Dataskyddslagen 3 kap. 10 § ställer ett tilläggskrav för behandling av personnummer eller samordningsnummer utan samtycke. Ediel-överenskommelsen är ett separat profilkrav. För att samma handling ska fungera som GDPR-samtycke måste själva samtycket uppfylla art. 4.11 och 7, bland annat kraven på frivillighet, specifikt ändamål, information och entydighet. | Vilken grund som är tillämplig i varje konkret behandling och vilket stöd som krävs i kundflödet. |
