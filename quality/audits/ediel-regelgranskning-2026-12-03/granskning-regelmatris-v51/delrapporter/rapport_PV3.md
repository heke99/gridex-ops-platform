# Rapport PV3: PRODAT-variantflikar, grupp 3 (52 flikar)

## Läskvitto
- Brief: V51BRIEF.md och PVBRIEF.md. Gruppfil pgrupp3.tsv (52 flikar, 4 289 regelrader).
- Källor som lästs: PRODAT/APERAK 26.A r4 (7cf0aa5d, §2.1, §2.2 s.16–24, §2.6 s.44, 53, 59, 66–71, 75, §3.2–3.6 s.88–108, Bilaga 1–4 s.111–127, Bilaga 5 s.131/135), PRODAT 27.A r1 (05d37d42, §2.2-tabell, omslag, §1.7), Elmarknadshandboken 26B (2f05f067: s.32–33, 69–75, 82–89, 93–106, 191–195, 202–203), EIFS 2025:1 tryckt (1 kap. 4 §, 10 kap. 3 §, 11 kap. 6–13 §§), tekniska regler 24.A rev 7 (s.11–18), SFS 2026:1281 (11 kap. 19–32 §§, 12 kap. 12 §), UTILTS 25-A-5 (s.6, 42–48, 67, 83, 113–118, 126–131), TGT 6.0.6 (testfall 1.3.3, 4.3.3, 5.4.1).
- Vårt underlag: KRAVSPEC (EL-21, EL-33, ES-18, ACK-24, ACK-34, rad 943), OPPNA_FRAGOR (Q22, Q24, Q30).
- Ingenting i användarens filer eller i repot har ändrats. Skript ligger i v51work/PV3/.

## Metod
1. Regelrader valdes ut maskinellt med briefens ordlista. Raderna delades upp i distinkta påståenden (cirka 1 150 textfragment). Varje distinkt regel prövades en gång mot källsidan och utfallet gäller alla rader som bär regeln.
2. Maskinella kontroller:
   - P26/P27 §2.2-tabellen (73 fält × 13 funktioner) tolkades till JSON och jämfördes med kolumnen för tryckt status. Det gav 0 avvikelser på 3 137 rader i flikarna 0202, 0225, 0268, 0329, 0360 och 0619.
   - Z06-kombinationerna (1 610 rader) jämfördes med produkttabellen på P26 s.71. Alla rader stämmer utom 30, och de 30 är korrekt villkorade (Z06G utan den frivilliga 217).
   - Bilaga 2-statusen för register 2+ gav 0 avvikelser.
3. Små flikar lästes helt. Felkod, A903/A904, fast text, frist och sidhänvisning kontrollerades i varje distinkt regel.

## Viktigaste fynden (7 st)
1. **MOTSÄGER_VÅRT_UNDERLAG (TROLIGT), 232+ rader:** Matrisen avvisar mottagen mätmetod Z02 i el med ERC 42/217. Det gäller 230 rader i Z06 el fältkombinationer, Z04L LK källbeslut r29 och V16-Z06-K02. Källan förbjuder att Z02 *sänds* (§2.6 s.59, §1.7 s.8). Men Bilaga 4 s.123 listar fortfarande Z02 som giltig vid mottagning, och §1.7 s.10 säger att L917+Z02 inte ska leda till negativt APERAK. Vårt underlag (EL-21/EL-33) säger "avvisas inte".
2. **INTERN_MOTSÄGELSE (BEKRÄFTAT), 12 rader:** Kvittensregler Z04A/Z25 ger 42/A904 314 vid fel i LIN-sekvensen. Z13/Z14-, Z03L-, Z05C- och Z04A-fältkontrollflikarna säger att 314-felet inte ger någon ERC. Källan (Bilaga 4 s.122) anger bara kod 27 och helavvisning.
3. **INTERN_MOTSÄGELSE (TROLIGT):** Z04L LK källbeslut r33 och r39 ger ERC 41 för saknat 240 och 251, som båda är gråmarkerade fält. Fältkontroller Z04A/Z25 r42 säger att ingen automatisk negativ kvittens ska ges. Bilaga 4 s.121 säger att grå fält inte behöver kontrolleras "oavsett om de finns med eller inte", och vårt ACK-34 säger samma sak.
4. **OFULLSTÄNDIG (BEKRÄFTAT), 24 rader:** 313-raderna i fältmatriserna saknar beslut för det fall att kvittensbegäran saknas. Källorna säger olika: P26 Bilaga 4 s.122 tillåter avvisning, medan T r7 §2.2 s.18 säger att det inte är ett fel. Matrisens egen Kvittensregler r133 redovisar konflikten, men fältmatriserna hänvisar inte dit. Vårt ACK-24/Q30 har ett beslut.
5. **SAKNAS_I_MATRISEN (BEKRÄFTAT):** P26 §2.1 s.15 trycker undertypskoden för Z06E som Z34, medan resten av källan anger E34. Matrisen använder E34, vilket är rätt, men avvikelsen saknas i Källavvikelser.
6. **FEL_HÄNVISNING (BEKRÄFTAT):** Exempelankare r51 hänvisar UNB/UNZ-kontrollerna till T r7 "§4.2". Rätt avsnitt är §2.1.2 på samma sida (s.13).
7. **FEL_HÄNVISNING (BEKRÄFTAT):** Frister Z01/Z02 r10–11 har katalogkällan "handbok 26A s.197" (i vår kod). Gällande handbok är 26B, och tabellen står i §10.2.1 PDF s.193.

## Bekräftat korrekt (urval, inga fynd)
- 30 min för APERAK (P26 s.88), 30 min för Z02 (Bilaga 1 s.111, HB s.33), CONTRL normalt inom 3 min och senast inom 30 min (T s.12), utebliven kvittens påtalas inom tre vardagar (EIFS 1:4).
- EIFS 10:3: fyra kalenderdagar respektive samma dag. EIFS 11:8: dagen före respektive tre kalenderdagar. EIFS 11:10, 11:12, 11:6–7 (omedelbart).
- HB §4.1.11: Z05C senast dagen före. §10.2.1-fristerna för Z04A, Z04C, Z05L och Z08H.
- SFS 2026:1281 11 kap. 22–28 och 32 §§ samt 12 kap. 12 §.
- ERC 40/41/42/100, A903 100–110 med fasta texter, A904-regeln, A905-texter, BGM 27/34. §3.6-exemplen 41/209, 41/210, 42/260, 40/105, 40/107. Z09D 40/109 och TGT 5.4.1. Z13VH utan framtida datum och "senast gårdagen". Z14N A76/A13.
- UTILTS: 312/313, "MANDATORY FIELD MISSING"/"INCORRECT DATA", STS+E01 41, F531-listan.

## Det som INTE hanns med
- UTILTS-flikarna (0710, 0755, 0757, 0810) prövades bara som stickprov mot U5. U3 (25.A r3), Basse och NBS finns inte i underlaget.
- Körbevis-, Git- och kodflikar (0198, 0260, 0344, 0345, 0546, 0551, 0536) har inga källpåståenden att pröva och har bara lästs.
- P27-sidhänvisningar prövades bara genom statusjämförelsen, inte sida för sida.
- Påståenden från EMHB-nyheter, Ei-vägledning och EU 2026/855 prövades inte.
- Gråmarkeringen i Bilaga 4 syns inte i texten. Fynd 3 bygger därför på matrisens och vårt underlags avläsning av PDF:en.

## Täckning
4 289 regelrader. 4 263 kontrollerades på regelnivå (de 26 som återstår finns i kod- och körbevisflikar). Se tackning_PV3.tsv.
