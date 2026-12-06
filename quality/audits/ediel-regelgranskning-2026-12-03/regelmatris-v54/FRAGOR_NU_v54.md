# Frågor som behövs nu – byggmatris v54

2026-12-06, omgång 14. Det här är de 26 frågor som måste besvaras för att bygga Gridex OPS som elhandelsföretag (DDQ), energitjänsteföretag (DGI) och Ediel-ombud. Varje fråga gäller regler som gäller i dag. Skriv svaret på raden **Svar:**. Samma frågor finns i `fragor_nu_v54.csv` för Excel.

Frågor om regler som börjar gälla 2027 står i `PARKERAT_2027_v54.md` och tas inte med nu. Begäran om rättelser står i `RATTELSER_TILL_EDIEL_v54.md`. Frågor som inte hör hit (nätföretagets eget beteende, Skatteverket, fakturering utanför Ediel, administration, TGT och Gridex egna val) är borttagna; klassningen av alla 69 frågor står i `kontroll/KLASSNING_FRAGOR_omg14.tsv`.

| Mottagare | Frågor |
|---|---|
| Svenska kraftnät (Ediel) | 24 |
| Svenska kraftnät (Ediel) och Energimarknadsinspektionen | 1 |
| Energimarknadsinspektionen | 1 |
| Summa | 26 |

## N-01

**Till:** Svenska kraftnät (Ediel)

Ett mottaget PRODAT eller UTILTS har i NAD+MR ett korrekt Ediel-id som tillhör en annan aktör än mottagaren. Vilken ERC och vilken A903 (PRODAT) respektive A904 (UTILTS) ska det negativa APERAK ha? A903 100–110 har ingen kod för fel mottagare.

- **Vad källorna säger:** APERAK 05.B.5 §3.2 s. 9 och P 26.A s. 90: fel mottagare ger negativt APERAK (applikationsfel). Koden anges inte.
- **Tillfälligt val tills svaret finns:** Negativt APERAK, inte CONTRL. Meddelandet hålls för handläggning utan affärskvittens.
- **Berörda meddelanden och fält:** APERAK, PRODAT
- **Rader i matrisen:** P-35, TK-05-LUCKA, WD-17, RW-08-LUCKA
- **Tidigare nummer:** F-001 (omgång 13)

**Svar:** 

## N-02

**Till:** Svenska kraftnät (Ediel)

Ett mottaget meddelande har avsändarens och mottagarens Ediel-id ombytta i UNB (0004 och 0010), men NAD+MS och NAD+MR är rätt. Räknas det som fel mottagare? Ska negativt CONTRL, negativt APERAK eller inget negativt svar sändas, och med vilken kod?

- **Vad källorna säger:** Fel mottagare ger negativt APERAK; når meddelandet ingen applikation får negativt CONTRL sändas. Ombytta UNB-id nämns inte.
- **Tillfälligt val tills svaret finns:** Ingen affärseffekt; meddelandet isoleras och handläggs.
- **Berörda meddelanden och fält:** CONTRL 207, Kuvert (UNA, UNB, UNH, UNT, UNZ) UNB/S002/0004, Kuvert (UNA, UNB, UNH, UNT, UNZ) UNB/S003/0010, UTILTS 513, Z01, Z13, Z13 207, Z13S, Z14S, Z15S …
- **Rader i matrisen:** – (svaret påverkar 22 rader med annan säkerhet)
- **Tidigare nummer:** F-002 (omgång 13)

**Svar:** 

## N-03

**Till:** Svenska kraftnät (Ediel)

Ett företag som en elproducent har utsett enligt EIFS 2025:1 7 kap. 12 § (roll DGI) ska anmäla start och avslut av rapportering av produktionsmätvärden via Ediel. Vilket PRODAT-meddelande, vilken undertyp och vilken transaktionstyp gäller (t.ex. Z13 och Z18 med S17)? Krävs elanvändarens godkännande på Mina sidor, och gäller 21-dagarsfristen (Z14N med A76)?

- **Vad källorna säger:** EIFS 2025:1 7 kap. 12 §: nätföretaget ska ta emot anmälningar via Ediel-meddelanden från företag som elproducenten utsett. Meddelandet anges inte.
- **Tillfälligt val tills svaret finns:** Start med Z13 och avslut med Z18 som för andra berättigade parter; flödet byggs och testas men aktiveras inte skarpt förrän processen är bekräftad.
- **Berörda meddelanden och fält:** PRODAT, Z13
- **Rader i matrisen:** – (svaret påverkar 5 rader med annan säkerhet)
- **Tidigare nummer:** F-003 (omgång 13)

**Svar:** 

## N-04

**Till:** Svenska kraftnät (Ediel)

Vilken kvittens gäller när en överföring bryter mot paketeringsreglerna: (a) UTILTS med flera UNH eller flera olika NAD+MR i samma överföring (U 25-A-5 s. 48), (b) PRODAT med olika PRODAT-funktioner inom samma UNB–UNZ (P 27.A r1 s. 15)? Ange kvittenstyp, om svaret ges per UNH eller per överföring, samt ERC och A903/A904.

- **Vad källorna säger:** U 25-A-5 s. 48 och P s. 15 förbjuder blandningen. Fel i huvudet ger negativt APERAK på hela meddelandet. Koden anges inte.
- **Tillfälligt val tills svaret finns:** Överföringen importeras inte och går till larm och handläggning.
- **Berörda meddelanden och fält:** PRODAT
- **Rader i matrisen:** FP-07-LUCKA
- **Tidigare nummer:** F-004 (omgång 13)

**Svar:** 

## N-05

**Till:** Svenska kraftnät (Ediel)

En mottagen UTILTS har giltiga koder i fält 311 (BPI) och fält 509 (underordnad roll), men kombinationen är oförenlig. Ska negativt APERAK ange A904 311 eller 509, och med vilken ERC?

- **Vad källorna säger:** Kombinationsfelet beskrivs inte. Saknat fält 509 ger ERC 41 med A904 509.
- **Tillfälligt val tills svaret finns:** Ingen affärseffekt; negativt APERAK med ERC 42 och A904 509 (härlett, inte uttryckligt).
- **Berörda meddelanden och fält:** UTILTS, UTILTS 509
- **Rader i matrisen:** U-06-S2-LUCKA, RU-02-LUCKA
- **Tidigare nummer:** F-005 (omgång 13)

**Svar:** 

## N-06

**Till:** Svenska kraftnät (Ediel)

Vilken kvittensnivå (APERAK eller UTILTS-ERR) och vilken kod (ERC och A904, eller orsak i STS+E01) gäller för en mottagen UTILTS där (a) BPI-suffixet -T eller -S inte stämmer med upplösningen, (b) kvarts- och månadsvärden eller mätmetoderna E66-T och E66-S blandas i samma meddelande, (c) flera olika anledningar till transaktionen förekommer i samma meddelande?

- **Vad källorna säger:** U 25-A-5 förbjuder blandningarna (s. 42). Närmast: TGT 6.0.6 s. 83 ger ERC 42 med A904 508 när upplösningen inte passar periodtypen.
- **Tillfälligt val tills svaret finns:** Hela meddelandet handläggs; isolerat fel suffix ger ERC 42 med A904 311.
- **Berörda meddelanden och fält:** E66, S02 311
- **Rader i matrisen:** V15-U-E66-SUFFIX, V15-U-E66-PAKETERINGSORSAK-LUCKA, Svk30-LUCKA, V15-U-E66-MÄTMETODSSKIFTE
- **Tidigare nummer:** F-006 (omgång 13)

**Svar:** 

## N-07

**Till:** Svenska kraftnät (Ediel)

Vilken kvittens och kod ska elleverantören sända när ett mottaget S02 har negativt värde i fält 515, när E98 enligt U 25-A-5 s. 132 bara gäller E30 och aggregerade värden? Ska S02 för en dygnsavräknad anläggning utan bilateral överenskommelse avvisas, och med vilken kod?

- **Vad källorna säger:** Elmarknadshandboken 26B s. 140: negativa värden ska inte förekomma; s. 141: meddelandet avvisas ”troligen” med negativt APERAK. Koden anges inte.
- **Tillfälligt val tills svaret finns:** Kvitteras utan felkod; prognosen blir inte gällande och larm går.
- **Berörda meddelanden och fält:** S02 515
- **Rader i matrisen:** OBJ-C-SIGN-ERC
- **Tidigare nummer:** F-007 (omgång 13)

**Svar:** 

## N-08

**Till:** Svenska kraftnät (Ediel)

Hur ska mottagaren kvittera ett utbyte där UNA anger andra avgränsare än Ediels fasta tecken: negativt CONTRL, positivt CONTRL och negativt APERAK, eller godtas det?

- **Vad källorna säger:** T 24.A r7 §4.1.1 s. 23: UNA ska alltid skickas med angiven syntax; utfallet vid brott anges inte. Utbyte utan UNA ger negativt CONTRL.
- **Tillfälligt val tills svaret finns:** Tecknen läses enligt UNA; negativt CONTRL sänds bara när en syntaxregel träffar.
- **Berörda meddelanden och fält:** CONTRL
- **Rader i matrisen:** Svk33-LUCKA
- **Tidigare nummer:** F-008 (omgång 13)

**Svar:** 

## N-09

**Till:** Svenska kraftnät (Ediel)

Vilken kvittens (CONTRL eller APERAK), ERC och A903/A904 gäller när Å, Ä eller Ö förekommer i ett identifierande fält (anläggnings-id, serie-id, mätarnummer, dokument-id) eller i en subadress i UNB?

- **Vad källorna säger:** T 24.A kap. 6 s. 34: å, ä och ö är inte tillåtna i identifierande fält. CONTRL prövar inte anvisningen (T s. 12).
- **Tillfälligt val tills svaret finns:** Meddelandet avvisas inte enbart för detta utan går till handläggning.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** FW-08-LUCKA
- **Tidigare nummer:** F-009 (omgång 13)

**Svar:** 

## N-10

**Till:** Svenska kraftnät (Ediel)

Ett mottaget PRODAT har samma uppgift två gånger i samma anläggning (LIN), t.ex. två CCI++Z13 (fält 223), två RFF+LI (fält 226) eller två DTM+92 utan DTM+93 i Z09D. Vilken ERC och A903/A904 gäller, avvisas anläggningen eller hela meddelandet, och spelar det roll om värdena är lika eller olika?

- **Vad källorna säger:** T 24.A r7 §2.1.2 s. 12: upprepning som UNSM tillåter prövas i APERAK, inte i CONTRL. Koden anges inte.
- **Tillfälligt val tills svaret finns:** ERC 42 med A904 för fältet (härlett, inte uttryckligt).
- **Berörda meddelanden och fält:** CONTRL, Z04L, Z05L 226, Z09D 210
- **Rader i matrisen:** V18-Z04L-K02-LUCKA, Z05-K-LK-SAME-LI-LUCKA, Z09D-K-DUP-92, Svk9
- **Tidigare nummer:** F-010 (omgång 13)

**Svar:** 

## N-11

**Till:** Svenska kraftnät (Ediel)

Vad gäller för ett mottaget Z15C: (a) får fält 322 vara A75 när kancelleringen gäller ett ogiltigt tillstånd, eller ska det alltid vara A74; (b) ska Z15C bära originalets DTM+693 oförändrat; (c) sänds Z15C också när den berättigade parten återtar ett eget Z18?

- **Vad källorna säger:** Z15 får bära A74 eller A75 (P s. 75); det enda Z15C-exemplet (s. 143) har A74. A75 i Z15C är inte förbjudet.
- **Tillfälligt val tills svaret finns:** A75 i ett mottaget Z15C avvisas inte på kodgrund; övriga avvikelser går till handläggning.
- **Berörda meddelanden och fält:** Z15C
- **Rader i matrisen:** TF-24-LUCKA, FT-17-LUCKA, V31-KOM-074, V31-KOM-076, V31-KOM-077, V31-KOM-078-LUCKA
- **Tidigare nummer:** F-014 (omgång 13)

**Svar:** 

## N-12

**Till:** Svenska kraftnät (Ediel)

Vilken ERC och A903/A904 ska energitjänsteföretaget (DGI) ge när ett mottaget Z15C har en ärendereferens (fält 226) som inte motsvarar något mottaget Z15?

- **Vad källorna säger:** P Bilaga 4 s. 125: Z15C följer samma regler som Z15. TGT 6.0.6 s. 78: okänd ärendereferens i Z14V ger ERC 40 eller 42.
- **Tillfälligt val tills svaret finns:** ERC 42 med A904 226 (härlett, inte uttryckligt).
- **Berörda meddelanden och fält:** Z15 203
- **Rader i matrisen:** Z1518-K-F226-ORIGINAL-NOTFOUND
- **Tidigare nummer:** F-015 (omgång 13)

**Svar:** 

## N-13

**Till:** Svenska kraftnät (Ediel) och Energimarknadsinspektionen

Hur ska syftet ”Giltigt tillstånd saknas” (EIFS 2025:1 12 kap.) kodas i PRODAT, när fält 323 bara tillåter B71–B76? Ska en ny kod införas eller A75 i fält 322 användas, och i vilka situationer ska syftet anges?

- **Vad källorna säger:** P 26.A s. 76: giltiga koder B71–B76; s. 75: A75 betyder att tillståndet är ogiltigt eller saknas.
- **Tillfälligt val tills svaret finns:** Syftet sänds inte; det hanteras som intern avvikelse som stoppar automatisk mätvärdesåtkomst. Fält 323 får bara B71–B76.
- **Berörda meddelanden och fält:** PRODAT 323, Z13 323
- **Rader i matrisen:** GP7-06-LUCKA, ES-27-LUCKA
- **Tidigare nummer:** F-017 (omgång 13)

**Svar:** 

## N-14

**Till:** Svenska kraftnät (Ediel)

Vilken ERC och A903 ska ges när ett mottaget Z09E eller Z06E (E34) avser annat än dödsfall eller konkurs och det saknas bilateral överenskommelse mellan parterna?

- **Vad källorna säger:** Elmarknadshandboken 26B s. 113: mot aktörer utan överenskommelse ska meddelandet avvisas. Koden anges inte.
- **Tillfälligt val tills svaret finns:** Felkoden och nivån väljs som för närmaste fel som källan beskriver; avvikelsen går till handläggning.
- **Berörda meddelanden och fält:** Z06E 207
- **Rader i matrisen:** E34-K-BILAT-OTHER-PARTY-LUCKA
- **Tidigare nummer:** F-022 (omgång 13)

**Svar:** 

## N-15

**Till:** Svenska kraftnät (Ediel)

Hur rättas ett felaktigt Z09F vars giltighetsdatum redan har passerat, när varken Z09F eller Z09G får ha retroaktiv tidpunkt? Får ett Z09G ha samma, nu passerade, datum, och ska nätet då svara positivt eller negativt (vilken ERC och A903)?

- **Vad källorna säger:** Elmarknadshandboken 26B s. 104–105: ”Varken Z09F eller Z09G får innehålla retroaktiv tidpunkt”; handboken anger också återtag med Z09G med samma datum.
- **Tillfälligt val tills svaret finns:** Ett passerat Z09F rättas inte automatiskt; rättelsen tas manuellt med nätföretaget.
- **Berörda meddelanden och fält:** Z09F, Z09FG 216
- **Rader i matrisen:** R-Z09F-X-001-LUCKA, Z09F-G-K-UNDO-F-PAST
- **Tidigare nummer:** F-025 (omgång 13) och F-020 (delfrågan om passerat Z09F)

**Svar:** 

## N-16

**Till:** Svenska kraftnät (Ediel)

Vilken ERC och A903/A904 ska elhandelsföretaget ange i negativt APERAK på ett mottaget Z04L eller Z04LK som nätet enligt anvisningen inte borde ha skickat, t.ex. för ett Z03 som redan avvisats med negativt APERAK?

- **Vad källorna säger:** Anvisningen säger att avsändaren inte ska skicka Z04 i detta fall. Svarskoden anges inte.
- **Tillfälligt val tills svaret finns:** Felkoden och nivån väljs som för närmaste fel som källan beskriver; avvikelsen går till handläggning.
- **Berörda meddelanden och fält:** Z04L 203
- **Rader i matrisen:** Z04L-LK-PROV-ORIGINAL-REJECTED
- **Tidigare nummer:** F-026 (omgång 13)

**Svar:** 

## N-17

**Till:** Svenska kraftnät (Ediel)

Fälten 214, 218 och 259 är obligatoriska i Z04 ”om mätarställningar skickas i MSCONS/UTILTS” (Uppgifter i PRODAT, Q38, Q51 och Q62). Hur avgör mottagaren av Z04 om villkoret är uppfyllt, och vilket APERAK gäller om fälten då saknas?

- **Vad källorna säger:** Ett D-fält vars villkor inte är uppfyllt räknas som Optional (T §7.5). Räkneverkskod 259 signalerar ställningar.
- **Tillfälligt val tills svaret finns:** Fälten behandlas som valfria; ett Z04 utan dem avvisas inte.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** – (svaret påverkar 0 rader med annan säkerhet)
- **Tidigare nummer:** F-027 (omgång 13)

**Svar:** 

## N-18

**Till:** Svenska kraftnät (Ediel)

Vilken ERC och A904 (223 eller 202) ska negativt APERAK ha när ett Z14 har transaktionstyp S18 (historiska mätvärden) som svar på ett Z13 med S17 (start eller avslut av datadelning), eller S17 som svar på ett Z13 med S18?

- **Vad källorna säger:** PRODAT-APERAK 26.A s. 65: S17 gäller Z1xV och S18 Z1xVH. Koderna är var för sig giltiga i Z14.
- **Tillfälligt val tills svaret finns:** Z14 godtas inte som svar på begäran. Felkoden och nivån väljs som för närmaste fel som källan beskriver; avvikelsen går till handläggning.
- **Berörda meddelanden och fält:** Z13 202
- **Rader i matrisen:** Z1314-K-TRANS-SWAPPED
- **Tidigare nummer:** F-028 (omgång 13)

**Svar:** 

## N-19

**Till:** Svenska kraftnät (Ediel)

Ett Z15 har ärendereferens (fält 226) från ett tillstånd och tillstånds-id (fält 325) från ett annat. Ska mottagaren svara ERC 42 med A904 226 eller 325, eller ERC 40 med A903 (vilken kod)?

- **Vad källorna säger:** Felklassen anges inte.
- **Tillfälligt val tills svaret finns:** Felkoden och nivån väljs som för närmaste fel som källan beskriver; avvikelsen går till handläggning.
- **Berörda meddelanden och fält:** Z15 209
- **Rader i matrisen:** Z1518-K-F226-A209
- **Tidigare nummer:** F-029 (omgång 13)

**Svar:** 

## N-20

**Till:** Svenska kraftnät (Ediel)

Hur ska mottagaren kvittera (CONTRL, APERAK eller UTILTS-ERR, och med vilken kod) ett UTILTS som helt saknar BPI i UNB 0026?

- **Vad källorna säger:** U 25-A-5: suffixet -T eller -S i UNB 0026 ska spegla upplösningen. Helt saknad BPI anges inte.
- **Tillfälligt val tills svaret finns:** Meddelandet importeras inte och går till handläggning.
- **Berörda meddelanden och fält:** UTILTS
- **Rader i matrisen:** RU-06-LUCKA
- **Tidigare nummer:** F-031 (omgång 13)

**Svar:** 

## N-21

**Till:** Svenska kraftnät (Ediel)

Ska A509 i negativt UTILTS-APERAK återge en otillåten rollkod från originalets fält 509 (t.ex. BY), eller ska A509 utelämnas?

- **Vad källorna säger:** U 25-A-5 s. 109: A509 hämtas från det mottagna meddelandet om fältet finns. BY är ingen giltig kod (s. 116).
- **Tillfälligt val tills svaret finns:** A509 återger originalets värde, även en ogiltig kod.
- **Berörda meddelanden och fält:** APERAK
- **Rader i matrisen:** AP-UTILTS-A509
- **Tidigare nummer:** F-032 (omgång 13)

**Svar:** 

## N-22

**Till:** Svenska kraftnät (Ediel)

Vilket värde ska CONTRL ange i UNB 0026 när originalets 0026 (Application Reference) är tomt?

- **Vad källorna säger:** UNB 0026 i CONTRL och APERAK ska ha samma värde som i det mottagna meddelandet.
- **Tillfälligt val tills svaret finns:** 0026 utelämnas i CONTRL när originalets 0026 är tomt.
- **Berörda meddelanden och fält:** PRODAT
- **Rader i matrisen:** KRAV-7E88640-LUCKA
- **Tidigare nummer:** F-037 (omgång 13)

**Svar:** 

## N-23

**Till:** Svenska kraftnät (Ediel)

Vad ska A255 innehålla i negativt PRODAT-APERAK när det mottagna meddelandet saknar BGM 1004 (fält 203), och vilken ERC och A903 gäller? Eller ska det alltid ge negativt CONTRL?

- **Vad källorna säger:** TGT 6.0.6 s. 47: PRODAT utan BGM/1004, tillsammans med ett annat syntaxfel, ger negativt CONTRL. Fallet med bara fält 203 saknat anges inte.
- **Tillfälligt val tills svaret finns:** Negativt CONTRL; inget APERAK sänds.
- **Berörda meddelanden och fält:** PRODAT 203
- **Rader i matrisen:** FP-04-LUCKA
- **Tidigare nummer:** F-039 (omgång 13)

**Svar:** 

## N-24

**Till:** Svenska kraftnät (Ediel)

P 26.A s. 67 säger att koden Z26 (Z04A) ”i övrigt” bara får användas efter bilateral överenskommelse. Gäller det också Z04A vid anvisning enligt lag (Elmarknadshandboken s. 75, EIFS 11 kap. 12 §), eller bara andra användningar av Z26?

- **Vad källorna säger:** P 26.A s. 67 och P 27.A s. 66: Z26 får i övrigt bara användas efter bilateral överenskommelse. Inget undantag nämns.
- **Tillfälligt val tills svaret finns:** P läses bokstavligt: Z26 kräver bilateral överenskommelse även vid anvisning enligt lag.
- **Berörda meddelanden och fält:** Z04A
- **Rader i matrisen:** Z04A-BILAT-CLARIFICATION
- **Tidigare nummer:** F-041 (omgång 13)

**Svar:** 

## N-25

**Till:** Energimarknadsinspektionen

EIFS 2025:1 1 kap. 4 § kräver att mottagaren uppmärksammas på saknad kvittens inom tre vardagar. Räknas de tre vardagarna från avsändningen, från ankomsten till mottagarens EDI-system eller från när 30-minutersfristen för kvittens har löpt ut?

- **Vad källorna säger:** EIFS 2025:1 1 kap. 4 §: ”Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar.” Kvittens ska ske inom 30 minuter från att meddelandet kom mottagaren tillhanda.
- **Tillfälligt val tills svaret finns:** De tre vardagarna räknas från egen sändtid plus 30 minuter; bevakningen larmar före tredje vardagen.
- **Berörda meddelanden och fält:** UTILTS, Z01, Z06F
- **Rader i matrisen:** R-Z01-X-002-LUCKA, R-Z06F-X-012-LUCKA, R-UTILTS-X-014-LUCKA
- **Tidigare nummer:** F-043 (omgång 13)

**Svar:** 

## N-26

**Till:** Svenska kraftnät (Ediel)

Vilka tidsserier, produkter och mottagare omfattas av beskedet om avveckling av timversioner, och från vilket datum upphör timversionen av E66 till elhandelsföretag?

- **Vad källorna säger:** Tidsserieprodukter: Q-produkterna är aktiva; timprodukterna (t.ex. K120, L120, L639, U1010) utgick i listan från maj 2025. Själva beskedet finns inte i underlaget.
- **Tillfälligt val tills svaret finns:** Både tim- och kvartsversion tas emot; Q-produkterna är de aktiva.
- **Berörda meddelanden och fält:** Allmänt (inget enskilt fält)
- **Rader i matrisen:** V43-KANAL-R02
- **Tidigare nummer:** F-054 (omgång 13)

**Svar:** 
