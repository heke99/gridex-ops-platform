# Falskt positiva sakfrågor

De här sakfrågorna markerade granskarna som FEL eller SAKNAS I KODEN. Vid den oberoende felkontrollen visade det sig att koden gör rätt, att regeln inte gäller Gridex roll eller att matrisen tolkar källan för strängt.

Varje sådan rad har fått ett nytt utfall i `JAMFORELSE_v54_mot_main.jsonl.gz`. Skälet står i fältet `fp_skal`, och den ursprungliga bedömningen står kvar i `utfall_granskare`.

| Sakfråga | Verifierare | Påstående | Nytt utfall (rader) | Skäl |
|---|---|---|---|---|
| E-AI-NATFALT | v1 | AI-detalj 12–17 (nätets fält) kontrolleras inte vid mottagning | UTANFÖR-ANM 17 | Nätföretagets skyldighet ligger utanför Gridex roll. UTANFÖR-ANM; en mjuk varning vore ett robusthetsförslag. |
| E-BI-D06 | v1 | BI-detalj 6 kontrolleras inte | UTANFÖR-ANM 3 | Nätföretagets skyldighet. UTANFÖR-ANM. |
| E-ALLMAN-APERAK-05B | v1 | Allmän APERAK (A 05.B.5) för DELFOR/MSCONS saknas | UTANFÖR-ANM 123 | Utanför avgränsningen enligt uppdraget. UTANFÖR-ANM. |
| G-SVK23-264A | v1 | Fältnummer 264a i mottagna svar | EJ PRÖVAD 1 | Mottagningsdelen är uppfylld. EJ PRÖVAD för sändningen. |
| G-V01-MATFORESKRIFT | v1 | Mätföreskrift efter mättid (före och efter 2025-06-01) | UTANFÖR-ANM 1 | Nätets skyldighet. UTANFÖR-ANM. |
| V2-Z09E-ADR | v2 | Z09E sändning: 231/232 krävs i koden, matrisen säger D (när adressen finns) | OK 2 | D-cellen i Z09 kommer av gruppens undertypsvillkor, inte av ett adressvillkor; "fylls i om den finns" gäller 229 (adressrader). Koden (E=required) följer §2.2. Matrisen överläser källan. Båda raderna granskade. |
| V2-240 | v2 | Fält 240 (serie-id, bara gas) i el-Z05/Z09 | OK 1 | Gridex tar emot Z05 och sänder aldrig 240 i el (Z09 = -). Att ett medskickat oanvänt fält accepteras är rätt enligt §7.5. |
| V2-249 | v2 | Fält 249 (födelsedatum) i mottagen Z06F/G | OK 2 | Mottagning utan negativ kvittens är det källan kräver. Att värdet lagras utan kundkoppling är intern datahantering, inte en Ediel-regel. Båda raderna granskade. |
| V2-BGM1004 | v2 | Saknat BGM/1004 ger positiv CONTRL och 41/203 i stället för negativ CONTRL | OK 1 | TGT-fallet har samtidigt fel segmentantal i UNT, som ger negativ CONTRL i koden; fallet klaras alltså. Isolerat saknat 1004 är inte syntaxfel i UNSM och hanteras enligt Bilaga 4. Medvetet val med test. |
| V2-316 | v2 | Saknat 316 (land, gråmarkerat) i mottagen Z14/Z15 ger 41/316 | OK 11 | Behöver inte kontrolleras är en befrielse, inte ett förbud; fältet är obligatoriskt enligt §2.2 och därmed får mottagaren avvisa när det saknas. Z1518-K-F316-MISSING säger själv "ingen tvingande negativ APERAK". Matrisens "Ingen kontroll" överläser källan. Alla 11 rader granskade. |
| V2-OMBUD-ECP | v2 | Ombud: separata ECP-endpoints och EIC-V per företrädd aktör | UTANFÖR-ANM 1 | Regeln gäller ECP-trafik med Svk på balansmarknaderna, inte Gridex roll som ombud för PRODAT/UTILTS (SMTP/S/MIME). En rad. |
| V2-ED-UTANFOR | v2 | Energidelning: överlåtarens, organisatörens och nätets skyldigheter (avtalsinnehåll, sammanfattning, organisatörsfaktura, offentliga organ, transportvillkor, nätets mätning) | UTANFÖR-ANM 44 | Inte Gridex roll som DDQ/DGI. Blir relevant bara om Gridex själv blir organisatör, vilket ägaren inte beslutat. Alla 44 rader granskade på id och förväntat beteende. |
| C1-24H-NAT | v3 | 24-timmarsregeln för Z04L/Z05L (EU 2026/855 från 2026-12-31, branschbeskedet från 2027-01-01) saknas i koden | UTANFÖR-ANM 29 | Skyldigheten att sända inom 24 timmar ligger hos nätföretaget och är utanför Gridex roll. Gridex del (att mäta och larma på nätets 24 h) prövas i C1-Z04-BEVAKNING. |
| C2-7111-CONTRL | v3 | Produktkod placerad i 7111 (an..3) ger negativ CONTRL i stället för matrisens APERAK 41/242 | OK 70 | Koden följer T 24.A: formatfel i 7111 är syntaxfel och avvisas med CONTRL innan applikationskontroll. Matrisens kombinationsrader (Fältavsteg 242_SAKNAS_I_FÖRSTA_7110, ERC 41) är fel mot källan för alla 70 rader och ska rapporteras separat som matrisfel. |
| C2-Z04AD-FRIST | v3 | Katalogens frister för nätets Z04A och Z04D avviker från EIFS och handboken | UTANFÖR-ANM 5 | Nätets sändfrist, utanför Gridex roll. Katalogtexten är oprecis men saknar effekt (LÅG om den någon gång används för bevakning). |
| C2-DATUM-2027-01 | v3 | Rader med giltighet 2027-01-01 som bara fått SAKNAS på grund av datumet | EJ PRÖVAD 3 | Ett datum i raden är ingen avvikelse. Innehållet prövades inte av granskaren, så utfallet ska vara EJ PRÖVAD. |
| F-E74 | v3 | Ingen E74-byggare (begäran om aggregerade serier) | UTANFÖR-ANM 492 | Valfritt bilateralt meddelande som medvetet inte är infört. Gridex sänder inget felaktigt E74. Det är en funktionslucka, inte ett fel mot källan. |
| F-S07 | v3 | Ingen S07-byggare | UTANFÖR-ANM 87 | Valfritt bilateralt meddelande som medvetet inte är infört (samma bedömning som F-E74). |
| F-REGKOD | v3 | Ingen kodlista eller helgtabell för räkneverkstyper (RFF+AES/527) | UTANFÖR-ANM 140 | Kodvalet är nätets skyldighet. Tolkning av tariffperioder för fakturering är ett verksamhetsbehov, inte en Ediel-avvikelse. |
| C2-MATRIS-225 | v3 | P26-R4-10-NO-OLD-METER: matrisen är inbördes motstridig (regel: 41/225; kolumnen Förväntat källutfall: positiv APERAK eftersom 225 är grått) | – | Behöver inte gör kontrollen frivillig, inte förbjuden. Koden följer regeltexten och §2.2 (R). Matrisens kolumn läser in ett förbud som källan inte har. Raden är inte FEL och ingår inte i radfilen. |

**Omklassade rader totalt:** OK 98, UTANFÖR-ANM 955, AVVIKELSE MOT GRIDEX-KRAV 5, EJ PRÖVAD 6, FEL 2. I antalet ingår också enstaka rader inom bekräftade sakfrågor som inte hörde dit.
