Källa: `../../beslut/BESLUTSTABELL_v53.tsv` (raderna VF-01–VF-14 och kolumnen Testkrav), `../../beslut/granskning_svar_v2.md`, `../../beslut/svar_2026-12-05_v2.md`, `../../beslut/kontroll_svar_38.tsv` och `../../beslut/kontroll_svar_v4_38v2.md`. Läge 2026-12-05.

# 96 Verifieringsfall och gränsfall

Den här filen samlar de prov som visar att bygget följer beslutstabellen. Del A är verifieringsfallen VF-01–VF-11 från svaren version 2 och VF-12–VF-14 från svaren på de 38 frågorna (omgång 7). Del B är gränsfallen (GF) som beslutstabellens testkrav kräver: värden under, på och över en gräns, och datum och klockslag runt sommartid, vintertid och årsskiftet. Varje fall har indata, förväntat utfall och källa. Status och fullständig regel står i [BESLUT.md](BESLUT.md).

Syntetiska identiteter som i resten av handboken (README §2.5): `11111` Gridex-bolaget som elhandelsföretag (DDQ), `33333` Gridex-bolaget som energitjänsteföretag (DGI), `22222` nätföretaget, `44444` balansansvarig, `55555` annan aktör. GSRN `735999000000000013`, `…0020`, `…0037`, `…0044`; org.nr `5560000001`. Ett ombud betecknas "ombud O" och får sitt id ur testprofilen.

Tidsangivelser: PRODAT-DTM i normaltid UTC+01 (`DTM+ZZZ:1:805`), UTILTS-DTM med `DTM+735:?+0100:406`, UNB-tid och frister i klocktimmar i svensk lokal tid. Sommartid 2027 börjar söndag 2027-03-28 kl. 02.00 och slutar söndag 2027-10-31 kl. 03.00.

Där utfallet bygger på en öppen fråga står "tills vidare"; provet ska då köras om när frågan besvarats.

---

## Del A. Verifieringsfall VF-01–VF-14

### VF-01 – Ombud och två bolag (1a2, Svk35, D7)

| | |
|---|---|
| Indata | (a) Två inkommande PRODAT till samma SMTP-adress med ombud O i UNB/S003. Det ena har `NAD+DO+11111:160:SVK`, det andra `NAD+DO+33333:160:SVK`. Båda bär samma affärsreferens (RFF+LI och BGM-id). (b) Ett tredje utbyte från 22222 med samma UNB/0020 som (a) men annan huvudman i NAD. (c) En fil till fel roll eller fel miljö. |
| Förväntat utfall | (a) Varje original binds till affärsparten i NAD och till det styrkta mandatet; identiska affärsreferenser i de två bolagens datarum ger aldrig affärseffekt i det andra bolaget. Kvittens sänds från den SMTP-adress originalet kom till och från den aktör originalet var adresserat till. Identitet, miljö, roll och mandat sparas per meddelande. (b) Återanvänt UNB/0020 från samma tekniska avsändare ger negativt CONTRL oavsett huvudman; UNB-dubblettkontrollen följer UNB-avsändaren och hålls skild från affärsdeduplicering. (c) Ingen affärseffekt och ingen kvittens från fel identitet; posten hamnar i handläggningskön (D1). |
| Källa | T 24.A rev 7 §4.2.1, §5.2.2 s. 27, §5.4.4 s. 30, Bilaga A.1.4 s. 41; tenantisoleringen är Gridex egen regel |

### VF-02 – Positiv och negativ Z14 (E29, Svk17)

| | |
|---|---|
| Indata | (a) Z14V från 22222 till 33333 med `NAD+UD+5560000001:SE1:260…`, `NAD+IT+735999000000000013::9+++Exempelgatan 1…` (233 = 209 i samma id-rymd, adress i 234), `CAV+A74` och känt LI. (b) Samma Z14V utan `NAD+UD`. (c) Samma Z14V utan `NAD+IT`. (d) Z14N (`CAV+Z96`, `CAV+A76`) utan UD och IT. |
| Förväntat utfall | (a) Positiv APERAK (34/100) och ett tillstånd per LIN. (b) Negativ APERAK med ERC 41, A904 227, A905 `Kund-id saknas` (A904 härledd), inget tillstånd. (c) Negativ APERAK med ERC 41, A904 233 (härledd), inget tillstånd. (d) Positiv APERAK; Z14N utan grupperna är korrekt. 233 skild från 209 ger 42/233. |
| Källa | P 26.A rev 4 §2.2 s. 23, modellerna s. 34–35, §2.6 s. 81 och 83, Bilaga 4 s. 121 och 125–126 |

### VF-03 – Kund-id och tillstånd (E50)

| | |
|---|---|
| Indata | (a) Egen Z18V från 33333 med `NAD+UD+19800101:1:260++…` (syntetiskt födelsedatum, DE1131 = 1, DE3055 = 260), känt F325 och GSRN `735999000000000044`. (b) Försök att bygga Z13V med samma id-typ. |
| Förväntat utfall | (a) Byggaren godtar Z18; tillståndet binds till rätt 325, mätpunkt och affärspart; födelsedatum ensamt styr aldrig behörighet. (b) Byggaren vägrar; om en sådan Z13 ändå når nätet avvisas den (42/227). |
| Källa | P 26.A rev 4 §2.6 s. 81–82 (260/1, prioritet 2), §2.2 s. 23, Bilaga 4 s. 126 |

### VF-04 – Fel upplösning i S02 (Svk31, E32, Svk23)

| | |
|---|---|
| Indata | En S02 (`23-DDQ-S02-S`) från 22222 till 11111 med två transaktioner: i transaktion 1 saknas enheten (fält 264); i transaktion 2 anges upplösning `15` eller `60` tillsammans med `802` (månad). Separat lokalt prov: upplösning `15:806`. |
| Förväntat utfall | Positivt CONTRL. Negativt APERAK `BGM+313`: transaktion 1 med ERC 41, A904 `264` (`MANDATORY FIELD MISSING`); transaktion 2 med ERC 42, A904 `508`. Prognosen blir inte gällande. Lokalt prov 15:806: 42/508. Mottaget APERAK med `264a` i stället för `264` godtas. |
| Källa | TGT 6.0.6 §6.1.2 s. 83 testfall U1.2.1 och U1.2.1b, U1.2.2 s. 84; TGT UTILTS Bilaga 1 testdata el 3-1-0-v2026 C51 |

### VF-05 – UTILTS gruppstorlek (E42, Svk26)

| | |
|---|---|
| Indata | E66 med i övrigt giltigt innehåll och 999, 1 000, 99 999 respektive 100 000 SG8 (SEQ) inom en SG5. |
| Förväntat utfall | 999, 1 000 och 99 999 SG8 tas emot med strömmande stöd och godkänns (den svenska profilen i U §3.9 s. 90 gäller). 100 000 träffar den svenska gruppgränsen; kontrollen hålls skild från filstorleks- och paketeringskontrollen. Kvittensnivån för 100 000 anges inte i källan; provet registrerar faktiskt utfall i systemtestet. Se GF-02 för SG5. |
| Källa | U 25-A-5 §3.8 s. 69 (figur 24 visar EDIFACT-standarden), §3.9 s. 77 och 90, §3.6.20 s. 48 |

### VF-06 – E66 med för få kvartar (Svk29, D3)

| | |
|---|---|
| Indata | (a) E66 till 11111 för ett normaltidsdygn med `15:806`, period ett dygn och värden för 22 timmar: 88 energikvartar och två mätarställningar, alltså 90 observationer. (b) Ett fullt dygn med två ställningar (98 observationer). (c) Fullt normaltidsdygn 2027-03-28 och 2027-10-31 (96 kvartar). (d) Mottaget ERR från motpart med E50 respektive E87 för fall (a). |
| Förväntat utfall | (a) Perioden är giltig, antalet fel: Gridex sänder ERR `STS+E01::260+41+E87::260`. (b) och (c) godkänns; övergångsdygnen ger inte E87. (d) Både E50 och E87 godtas. Timnumreringen i TGT-testdatan (sista sekvensnummer 24, 26 och 24 trots kvartsupplösning) är Öppen fråga (Svk-TD24, till Svenska kraftnät; brevfråga Svk 24, ej blockerande). Tills vidare: lokalt prov med 88 energikvartar och två mätarställningar, alltså 90 observationer; regeln för E50/E87 är beslutad (Svk29). |
| Källa | TGT 6.0.6 s. 96 (U2.2.4, U2.2.4b) och s. 103 (U3.2.2); TGT UTILTS Bilaga 1 testdata el 3-1-0-v2026 C513, C543, C114 samt C534, C567, C135; U 25-A-5 §3.7.2 fält 514 |

### VF-07 – Sen rättelse och tid (D13, E13)

| | |
|---|---|
| Indata | (a) E66 för en period med 512 = T1, därefter en bekräftad rättelse med 512 = T2 > T1, därefter en äldre giltig transaktion med 512 = T1. (b) Rättelseavisering (PRODAT) sänd av nätet, men UTILTS-rättelsen kommer fram före aviseringen. |
| Förväntat utfall | (a) Den äldre transaktionen kvitteras positivt, sparas spårbart men blir inte aktuell; T2 står kvar. Samma revision med olika värden går till handläggning. (b) Positivt APERAK; värdena hålls i karantän utan visning eller fakturaeffekt och lagras som aktuella när aviseringen kommit. Tid för sändning, mottagning i konverteraren och tillhanda sparas var för sig. |
| Källa | U 25-A-5 §3.6.6 s. 37, §3.6.14 s. 43–45, §5.2 s. 107, Bilaga 1 s. 126 (532/512); T 24.A rev 7 §2.1–2.2 |

### VF-08 – Aktörstest och systemtest för UTILTS (D6, 1a6)

| | |
|---|---|
| Indata | Aktörstest med bolagets registrerade Ediel-id i leverantörsrollen mot testmotparten 91100: UL1 (S03), UL2–UL4, UL6 (E31-SCH), UE1 och UE2. Motsvarande TGT-fall U2.1.6, U2.1.1, U1.1.1, U3.1.2 och U3.1.1 med 92xxx-id och testmasterdata. |
| Förväntat utfall | AGT: UL2–UL4 och UE1–UE2 ger positivt CONTRL, negativt UTILTS och därefter APERAK från portalen när testobjektet saknas i produktionsapplikationen. TGT: positivt APERAK. UL2 och UE1 har KVART i titeln men timvärden i steg b; upplösningen verifieras mot portalens råfil. Ingen UNB 0035 i AGT. |
| Källa | AGT UTILTS 5.0.0 §3.2 s. 14, §3.2.2–3.2.4 s. 15–16, §3.4 s. 19–20; TGT 6.0.6; AGT PRODAT 5.0.2 §2.6–2.7 s. 7 |

### VF-09 – Återtaget ESCO-avslut (E19)

| | |
|---|---|
| Indata | (a) Z15V från 22222 till 33333 med `DTM+164:202703010000:203`, `RFF+LI:NET-LI-000013`, `RFF+Z09:TST-0000102`. (b) Motsvarande Z15C (`CAV+Z24`, `CAV+A74`) några dagar senare med nytt `DTM+137`. (c) Samma par med upphörande vid dygnsgränsen 2027-06-01 (sommartid). |
| Förväntat utfall | Huvudmän, mätpunkt, RFF+LI och RFF+Z09 matchas. DTM+164 i Z15C bär den tidigare planerade upphörandetiden (`202703010000`), DTM+137 tiden för det nya meddelandet. Tillståndet är aktivt igen. I (c) är DTM+164 `202706010000`, inte `202705312300`. |
| Källa | H 26B §10.2.1 s. 194; P 26.A rev 4 Bilaga 5 s. 141; P 27.A rev 1 Bilaga 5 s. 142–143; T 24.A rev 7 §7.9 s. 38 |

### VF-10 – UTILTS med återanvänd referens (D12)

| | |
|---|---|
| Indata | (a) Två utbyten från 22222 med samma UNB/0020. (b) Nytt kuvert med återanvänt dokument-id (BGM/C106/1004, fält 203). (c) Nytt kuvert och nytt dokument-id men återanvänt transaktions-id (IDE+24, fält 505). (d) Omsändning av oförändrade värden med nytt 505. (e) Försök till UTILTS-omsändning från Gridex utan registrerad överenskommelse. |
| Förväntat utfall | (a) Negativt CONTRL. (b) Negativt APERAK `313/42/203` för hela meddelandet, utan transaktionskontroller. (c) `313/42/505` för den transaktionen. (d) Godkänns; 512/532 och leveransperioden är oförändrade, ingen ny revision. (e) Blockeras i byggaren. |
| Källa | U 25-A-5 §3.6.14, §3.9 s. 72 och 77, §5.2, Bilaga 1 s. 122–123; T 24.A rev 7 §2.1.2 s. 13, §4.2.1 |

### VF-11 – UTILTS-ERR och separat kvittens (E41)

| | |
|---|---|
| Indata | (a) Mottagen E66 med funktionsfel (perioden ligger utanför leveransen) i en i övrigt giltig UTILTS. (b) Mottaget ERR på egen S07. |
| Förväntat utfall | (a) Gridex sänder ERR: `BGM+ERR::260+<eget id>+9+AB'`, originalets meddelandetyp och BGM-id i SG6/RFF (503, 504), originalets IDE-id i `RFF+TN` (529), `STS+E01::260+41+E50::260'` (528 = 41, 531), eget unikt 505 i `IDE+24`, samma originalmeddelande i alla transaktioner. (b) Gridex sänder CONTRL och APERAK som refererar till ERR-meddelandets dokument- och transaktions-id, aldrig ERR på ERR; transaktionen läggs i handläggning utan automatisk omsändning. |
| Källa | U 25-A-5 §3.4 s. 29, §3.7.4 s. 66–68, §3.9 s. 72, kap. 4 s. 103; TGT 6.0.6 (`STS+E01::260+41+E87::260`) |

### VF-12 – S03 med fel skede (E17)

| | |
|---|---|
| Indata | Mottaget S03 från 22222 till 11111 med `BGM+S03::260+<id>+9'`, BPI `23-DDQ-S03-S`, `NAD+DDQ` och läsbart huvud, men (a) `MKS+23+E02::260'` och (b) `MKS+23+E03::260'` i stället för `E04`. Övriga fält är korrekta. |
| Förväntat utfall | Positivt CONTRL. Negativt APERAK för hela meddelandet före transaktionskontroll: `BGM+313+<nytt unikt APERAK-id>+9'`, `ERC+42::260'`, `FTX+AAO++502::260+INCORRECT DATA E02'` i (a) och `…E03'` i (b), `DOC+S03:SVK:260+<originalets BGM/1004>'`, A509 = `DDQ` hämtad från originalets NAD och eget `RFF+DM`. BGM/4343 och `RFF+ACW` finns inte med, och inget ERR E29 sänds. Ingen prognos lagras. |
| Källa | U 25-A-5 §3.7.1 s. 51, §3.9 s. 74, §5.3 s. 108–109, §5.5 s. 113–118; Beslut 2026-12-05 (E17) |

### VF-13 – UNA saknas (Svk33, E43)

| | |
|---|---|
| Indata | (a) Mottaget PRODAT-utbyte med `UNB+UNOC:3+…` utan UNA, där Ediels tryckbara tecken `: + . ? '` används. (b) Samma utbyte med `UNA:+.? '`. (c) UNA med avvikande men läsbara tecken. (d) Utbyte utan UNA som använder syntaxversionens egna standardavgränsare. |
| Förväntat utfall | (a) Negativt CONTRL med 0083 = 4, eftersom UNOC utan UNA använder samma separatorer som UNOB; ingen import. (b) Positivt CONTRL och normal APERAK-kontroll. (c) och (d) tills vidare enligt driftvalet i Svk33: tecknen läses enligt UNA respektive standarden, och negativt CONTRL sänds bara när en syntaxregel träffar och giltig returväg finns; provet körs om när Svk33 besvarats. |
| Källa | ISO 9735:1988/Amd.1:1992 bilaga D not 1; T 24.A rev 7 §2.1.2 s. 13, §4.1.1 s. 23; Beslut 2026-12-05 (Svk33, delvis) |

### VF-14 – Löpnummer i LIN (Svk3, D10)

| | |
|---|---|
| Indata | Mottaget Z04L från 22222 med tre anläggningar och LIN-löpnummer (a) `2, 3, 4`, (b) `1, 3, 4`, (c) `1, 3, 2` och (d) ett LIN utan löpnummer (DE1082 saknas). |
| Förväntat utfall | (a)–(c) Negativt APERAK för hela meddelandet: BGM 27, `ERC+42::260'`, `FTX+AAO++314::260+Felaktigt Sekvensnummer <värde>'` (A904 314). (d) BGM 27, `ERC+41::260'` med A904 314 och `Sekvensnummer saknas`. Ingen A903 i något fall, och ingen anläggning tillämpas. |
| Källa | P 26.A rev 4 Bilaga 4 s. 122 (fält 314), §3.3 s. 95–96, §3.5 s. 100 och 105; Beslut 2026-12-05 (Svk3, härlett) |

---

## Del B. Gränsfall ur beslutstabellens testkrav

### GF-01 – L654Q under, på och över 50 MW (Svk16)

| Indata (industriförbrukning, MW) | Förväntat utfall | Källa |
|---|---|---|
| 49,999 | Ingen L654Q; ordinarie kvartsprodukt (t.ex. L639Q) | P 26.A rev 4 §2.6 s. 71; P 27.A rev 1 s. 71; Tidsserieprodukter 2026-09-28 rad L654Q |
| 50,000 | Klassificeras inte automatiskt; läggs i konfigurationsgranskning. Tills vidare, eftersom P, P27 och produktlistan anger "> 50 MW" och H §7.1.7 anger "≥ 50 MW" (Svk16, öppen) | P s. 71; H 26B §7.1.7 s. 146 |
| 50,001 | L654Q | P s. 71 |

### GF-02 – SG8 och SG5 i UTILTS (E42, Svk26)

| Indata | Förväntat utfall | Källa |
|---|---|---|
| 999 SG8 i en SG5 | Godkänns | U §3.9 s. 90 |
| 1 000 SG8 i en SG5 | Godkänns (svensk profil 99 999; figur 24 visar EDIFACT-standarden) | U §3.8 s. 69, §3.9 s. 90 |
| 99 999 SG8 i en SG5 | Godkänns med strömmande stöd | U §3.9 s. 90 |
| 100 000 SG8 i en SG5 | Träffar den svenska gruppgränsen; prövas skilt från filstorlek och paketering | U §3.9 s. 90 |
| 999 SG5 i ett meddelande | Godkänns; Gridex egna meddelanden delas vid 999 | U §3.9 s. 77, §3.6.20 s. 48 |
| 1 000 SG5 i ett meddelande | Träffar SG5-gränsen; kontrolleras skilt från SG8-gränsen | U §3.9 s. 77, §3.6.20 s. 48 |

### GF-03 – DTM+164 (F327) sommar och vinter (E19)

| Indata | Förväntat utfall (DTM+164) | Källa |
|---|---|---|
| Egen Z18V, upphörande vid dygnsgränsen 2026-12-15 (vintertid) | `DTM+164:202612150000:203` | P 26.A rev 4 Bilaga 5 s. 141; P 27.A rev 1 §2.2 s. 19 fält 327 |
| Egen Z18S, upphörande vid dygnsgränsen 2027-06-15 (sommartid) | `DTM+164:202706150000:203`, inte `202706142300` | P Bilaga 5 s. 141 (junidatum med 0000) |
| Upphörande vid dygnsgränsen på övergångsdygnen 2027-03-28 och 2027-10-31 | `…202703280000…` respektive `…202710310000…` | E19 |
| Z15C som återtar en Z15 med `DTM+164:202706150000:203` | Z15C behåller `202706150000` (se VF-09) | H §10.2.1 s. 194; P Bilaga 5 s. 141 |
| DTM+137 i samma Z18S, skapad 10:00 sommartid | `…0900` (vanlig tidpunkt räknas om till normaltid) | P §2.6 s. 45 |

### GF-04 – 21-dagarsgränsen (D11, E12, Svk18)

Exemplet antar att Z13 inkom till nätet 2027-02-01 kl. 10.00 (Gridex sändtid används som uppskattad startpunkt när nätets mottagningstid saknas). Dagen då Z13 inkom är dag 0, och fristen löper ut samma veckodag tre veckor senare, måndag 2027-02-22 (lag 1930:173 1 §; Beslut 2026-12-05 (Svk18, härlett)). Slutdagen räknas hela dagen.

| Indata | Förväntat utfall | Källa |
|---|---|---|
| Positivt Z14 med F326 = 2027-02-22 kl. 10.00 (exakt tre veckor) | Tillstånd skapas | E 12 kap. 10 § tredje st. s. 31 |
| Positivt Z14 med F326 = 2027-02-22 kl. 23.59 (slutdagen) | Tillstånd skapas | E 12 kap. 10 § tredje st.; lag 1930:173 1 § |
| Positivt Z14 med F326 = 2027-02-23 kl. 00.00 (dagen efter slutdagen) | Positiv APERAK, inget giltigt tillstånd, handläggning, ny begäran krävs | E 12 kap. 10 § tredje st.; H §11.3.5 s. 202 |
| Positivt Z14 som kommer 2027-02-24 men med F326 = 2027-02-20 | Tillstånd skapas (godkännandetiden tas från F326, inte ankomsttiden) | P 26.A rev 4 fält 326; D11 |
| Ny Z13 för samma omfattning dag 20 (2027-02-21) | Byggaren spärrar; om den ändå sänds svarar nätet Z14N A13, som tolkas som pågående period | H §11.3.6 s. 202 |
| Ny Z13 dag 21 (2027-02-22) | Spärrad: dag 21 är fristens slutdag; om den ändå sänds svarar nätet Z14N A13 (Svk18) | H §11.3.2 och §11.3.6 s. 202 |
| Ny Z13 dag 5 efter ett aktivt Z14N A13 | Spärrad till 2027-02-23; ett aktivt nekande avslutar inte perioden (Svk18) | H §11.3.6 s. 202 |
| Ny Z13 dag 22 (2027-02-23) | Tillåten | H §11.3.6 s. 202 |
| Ny Z13 med tillkommande anläggning dag 5 | Tillåten direkt | H §11.3.6 s. 202 |
| Z13 inkom lördag 2027-03-20 kl. 10.00; perioden passerar övergången till sommartid | Slutdag lördag 2027-04-10 (samma veckodag), som flyttas till måndag 2027-04-12 eftersom sista dagen infaller på en lördag (lag 1930:173 1–2 §§) | Ei2, Svk18; E 12 kap. 10 § |
| Z13 inkom onsdag 2027-10-20 kl. 10.00; perioden passerar övergången till vintertid | Slutdag onsdag 2027-11-10, hela dagen i lokal tid | Ei2, Svk18 |

### GF-05 – Z04L inom 24 timmar (E23, Svk38)

| Indata (Gridex sändtid för Z03L, lokal tid) | Förväntat utfall (Gridex larm) | Källa |
|---|---|---|
| 2026-12-31 23.30 | Om nätet tog emot Z03L senast 2026-12-31 gäller tre dagar (H 26B s. 69). Mottagningstiden är okänd, så Gridex larmar vid den tidigaste av fristerna: 2027-01-01 23.30 | H 26B s. 69; branschbesked 2026-09-04 |
| 2027-01-01 00.10 | 24 timmar: larm 2027-01-02 00.10 | Branschbesked 2026-09-04 |
| Fredag 2027-01-08 16.00 | Larm lördag 2027-01-09 16.00 (ingen helgflytt, tills vidare) | Svk38 (öppen) |
| Lördag 2027-03-27 12.00 (sommartid börjar natten därpå) | 24 löpande timmar: larm söndag 2027-03-28 13.00 lokal tid | E23 |
| Lördag 2027-10-30 12.00 (vintertid börjar natten därpå) | 24 löpande timmar: larm söndag 2027-10-31 11.00 lokal tid | E23 |
| Positiv APERAK på Z03L kommer 20 minuter efter sändning | Påverkar inte startpunkten; bevakningen räknas aldrig från APERAK | E23 |

### GF-06 – Kvittens inom 30 minuter (E8, E44)

| Indata (tid från att originalet kom Gridex tillhanda) | Förväntat utfall | Källa |
|---|---|---|
| Alla kvittenser klara 25:00 | Internt eskaleringslarm går om något original saknar kvittens vid 25:00 | E44 |
| Kvittens sänd 29:59 | Inom fristen | E 1 kap. 4 §; T §2 s. 11 |
| Kvittens sänd 30:00 | Inom fristen ("inom 30 minuter") | E 1 kap. 4 § |
| Kvittens sänd 30:01 | Fristen överskriden; larm | E 1 kap. 4 § |
| Stort original där kvittenserna samlas | Samlad kvittens hinner inom fristen; annars delas den | E8 |

### GF-07 – UNB-dubblett i minst 30 dagar (E47)

| Indata (samma UNB/0020 från samma avsändare) | Förväntat utfall | Källa |
|---|---|---|
| Dag 29 | Negativt CONTRL | T §2.1.2 s. 12, §7.7.1 s. 38 |
| Dag 30 | Negativt CONTRL | E47 |
| Dag 31 | Beror på konfigurerat fönster (minst 30 dagar); utfallet registreras. Affärsdedupliceringen gäller oberoende av detta | E47 |

### GF-08 – Versionsövergången 2027-04-01 (D9, E21, Svk13)

| Indata | Förväntat utfall | Källa |
|---|---|---|
| Mottaget PRODAT i `E2SE6A` 2027-04-14 | Tas emot | T §1.4 s. 4 |
| Mottaget PRODAT i `E2SE6A` 2027-04-15 | BGM 27, ERC 42 med A904 312 och `Felaktigt Version E2SE6A` (Svk13, härlett) | T §1.4 s. 4; P §3.5 s. 100 |
| Mottaget PRODAT i `E2SE5A` | BGM 27, 42/312 (Svk13, härlett) | P Bilaga 4 s. 122 (inte underhållen) |
| Z13 sänd 2027-03-31 i `E2SE6A`, Z14 mottagen 2027-04-02 i `E2SE7A` | Korreleras på aktörer, miljö, LI, punkt och period och godtas | E21 |
| Egen omsändning 2027-04-01 av ett meddelande som först byggdes 2027-03-31 | Byggs i `E2SE7A` (versionen vid sändning) | T §1.4 s. 4 |

### GF-09 – Avdrag vid energidelning (ED-ANM-04)

| Indata (en kvart) | Förväntat utfall | Källa |
|---|---|---|
| Uttag 10 kWh, inmatning 8 kWh, andel 25 % | Tilldelning 2 kWh, avdrag 2 kWh, kvar att fakturera 8 kWh | ESF 13 kap. 11 § (andel); Energiföretagens vägledning s. 5–6 (taket, härlett); EML 14 kap. 6 § |
| Uttag 1 kWh, inmatning 8 kWh, andel 25 % | Tilldelning 2 kWh, avdrag 1 kWh, kvar 0 kWh; 1 kWh ger inget avdrag och förs inte till nästa kvart | ED-ANM-04; Energiföretagens vägledning s. 5–6 |
| Inmatningsanläggning i SE3 och uttagspunkt i SE4, andel 25 % | Anmälan registreras; inget avdrag och handläggning (olika elområden; Gridex driftval, avdrag behöver inte göras) | EML 14 kap. 3 § och 6 § andra st. 1; ED-ANM-02 |
| Inmatning 10 kWh i kvart k, uttag 10 kWh i kvart k+1, andel 100 % | Inget avdrag; värden från olika kvartar blandas aldrig | ED-ANM-04; `V48-K11` |
| Bolaget saknar egen energidelningstjänst, kunden har anmält mottagande | Avdrag görs ändå från 2027-01-01 | 1a3 |

### GF-10 – Rättelse av mätvärden inom 14 dagar (Ei4)

| Indata | Förväntat utfall | Källa |
|---|---|---|
| Fel i mätvärde upptäckt dag 0 | Bevakning till och med dag 14 | E 7 kap. 9 § med allmänt råd; H kap. 6 s. 125 |
| Korrigerat debiteringsgrundande värde omrapporterat dag 14 | I tid | Ei4 |
| Korrigerat värde omrapporterat dag 15 | Sent; larm och kontakt med nätet | Ei4 |

### GF-11 – Tre vardagar vid utebliven kvittens (D14, E39, Ei3)

| Indata | Förväntat utfall (tills vidare, Ei3 öppen) | Källa |
|---|---|---|
| Egen Z13 sänd fredag 2027-01-08 16.00, ingen kvittens | Påtalas efter 16.30; senast inom tre vardagar räknat från 16.30: onsdag 2027-01-13 | E 1 kap. 4 § tredje st.; H §10.1.10 s. 190 |
| Egen Z18 sänd tisdag 2027-01-05 16.00 (dagen före trettondedag jul) | Senast måndag 2027-01-11 (onsdag 2027-01-06 är helgdag) | E 1 kap. 2 § (vardag) |

### GF-12 – Intern marginal för Z03 (E46, Ei2)

| Indata (önskad leveransstart) | Förväntat utfall | Källa |
|---|---|---|
| Z03L för start 2027-02-15 | Extern gräns: nätet tillhanda senast 2027-02-01. Intern gräns (en kalenderdag marginal): 2027-01-31. Båda visas | H §4.1 s. 68, §1.2.3 s. 69 |
| Z03C för start 2027-02-15 | Extern gräns: 2027-02-11 (4 kalenderdagar före). Intern gräns: 2027-02-10 | E 10 kap. 3 §; H §10.2.1 s. 192 |
| Extern gräns som infaller på en lördag | Den externa gränsen flyttas till måndagen (lag 1930:173 2 §); Gridex intern gräns ligger kvar en kalenderdag före den oflyttade dagen | Ei2 (beslutat, härlett) |

### GF-13 – Dygnets längd vid tidsomställning (D3)

| Indata | Förväntat utfall | Källa |
|---|---|---|
| Civilt dygn 2027-03-28 (PRODAT-datum, visning) | 23 timmar, 92 kvartar | D3 |
| Civilt dygn 2027-10-31 | 25 timmar, 100 kvartar | D3 |
| UTILTS-dygn i normaltid samma datum (`DTM+735:?+0100:406`) | 96 kvartar | U §3.6.1–3.6.2 s. 35 |
| Mätvärde med decimaler | Lagras som exakt decimaltal utan avrundning | D3 |

### GF-14 – Z04A före och efter 2027-07-01 (Svk5)

| Indata | Förväntat utfall | Källa |
|---|---|---|
| Z04A mottagen 2027-06-30 utan registrerad bilateral överenskommelse | Tas emot och behandlas | H 26B §4.1.2 s. 74; D15 |
| Z04A mottagen 2027-07-01 när elhandlaren förlorat sitt balansansvar och det inte återställts | Tas emot (sistahandsleverantör) | EML 11 kap. 22–28 §§ |
| Z04A mottagen 2027-07-01 när Gridex kan konstatera att förutsättningarna saknas | Tills vidare negativt APERAK 42/223 (härledd, Svk5 öppen) | P27 §2.1 s. 15 |
| Z04A mottagen 2027-07-01 där enda skälet är konkurs | Utlöser inte godkänd Z04A; handläggning | EML 11 kap. 23 § |
| Z04A mottagen 2027-07-01 med fält 260 för ett nätområde där Gridex-bolaget inte är sistahandsleverantör | Fält 260 underkänns; tills vidare negativt APERAK 42/223 när förutsättningarna uppenbart saknas, annars handläggning (Svk5 öppen) | P27 Bilaga 4 s. 125 |
| Samma Z04A mottagen 2027-06-30 | Tas emot och handläggs | H 26B §4.1.2 s. 74 |

### GF-15 – Uppsägning samma dag (Svk37, Ei5)

| Indata | Förväntat utfall (tills vidare) | Källa |
|---|---|---|
| Uppsägning 2026-12-31 | Ingen anmälningsplikt enligt den nya lagen | SFS 2026:1282 1 § |
| Uppsägning 2027-01-01 | Uppsägningsdag, mottagarbindning och svarslogg registreras; bevakning till slutet av samma civila dag; inget Ediel-meddelande sänds | EML 12 kap. 12 § |
| Uppsägning med obesvarat klagomål om grunden | Stoppas | EML 12 kap. 25 § |
| Leverans efter uppsägningen | Fortsätter tills en upphörandegrund inträder | EML 12 kap. 10 § |
