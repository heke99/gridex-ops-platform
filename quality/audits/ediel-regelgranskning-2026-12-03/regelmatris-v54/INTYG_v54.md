# Intygande: byggmatris v54 (2026-12-06, omgång 19)

Byggmatrisen `Ediel_regelmatris_Gridex_OPS_v54.xlsx` är klar för att bygga Gridex OPS i rollerna elhandelsföretag (DDQ) och energitjänsteföretag (DGI), och som Ediel-ombud, Ediel-id 21660. Den maskinläsbara exporten är `regler_v54.jsonl.gz` och `regler_v54.csv.gz`. Omgång 15 förde in ägarens svar på de 69 frågorna. Omgång 16 och 17 rättade slutgranskningarna av omgång 15 och 16. Omgång 18 rättade det som slutgranskningen av omgång 17 fann (`kontroll/SLUTGRANSKNING_v54_omg17.md`, utlåtande GODKÄND MED RÄTTELSER). Omgång 19 för in ägarens svar på de fem kvarvarande luckorna L1–L5.

Siffrorna nedan är räknade på exporten efter omgång 19 (50 295 rader). Utlåtandena och felandelarna är granskarnas egna och gäller den omgång som granskades.

## Vad som intygas

Varje rad har en säkerhetsnivå. Antalet rader per nivå:

| Nivå | Rader | Betydelse |
|---|---:|---|
| KÄLLA | 31 934 | Regeln står i Ediel-källan; dokument, sida eller cell och citat anges |
| HÄRLEDD | 7 673 | Sammanläsning av angivna källor. 210 av raderna är märkta "Gridex tolkning 2026-12-06 (…)": ägaren har inte gjort valet, och valet är Gridex tolkning av källan eller härlett där källorna går isär |
| BESLUT | 71 | Bara ägarens egna val inom det källan tillåter: punkt markerad G eller Ä i `svar_2026-12-05.md` (37 rader), verksamhetsbeslut 2026-12-05 (4 rader) eller ägarens svar 2026-12-06 där svaret innehåller valet (30 rader, märkta "Ägarens beslut 2026-12-06 (F-nnn)"). Varje rad och ägarens text står i `kontroll/BESLUT_GENOMGANG_omg18.tsv` |
| GRIDEX | 960 | Gridex eget design- eller implementationskrav, inte en Ediel-regel. Hit hör också ägarens punkter vars hela val är Gridex interna design, till exempel D4, D5, D6, D14, E39, E40, E44, E45 och E46 |
| PROV | 5 128 | Provfall; kopplat till regel eller märkt med vad det prövar |
| INFO | 4 522 | Förklaring, rubrik eller navigering |
| LUCKA | 7 | Parkerad 2027-post där svaret säger att något fortfarande saknas |

Utanför avgränsningen DDQ/DGI: 3 478 rader med säkerheten UTANFÖR (oförändrat sedan omgång 14), i arkivfilen (fliken Utanför avgränsning) och `regler_v54_utanfor.jsonl.gz`. De ingår inte i bygget.

En rad är BESLUT bara när ägaren själv har gjort valet: en punkt markerad G eller Ä i `../beslut/svar_2026-12-05.md`, ett verksamhetsbeslut i `../beslut/verksamhetsbeslut_2026-12-05.md` eller ägarens svar 2026-12-06 där svaret innehåller valet. Testkrav ur källkontrollen (`svar_2026-12-05_v2.md`, VF-raderna), källkontrollens slutsatser och Gridex tolkningar är aldrig BESLUT. Ägarens punkter vars hela val är Gridex interna design (larm, bevakning, påminnelse, marginal, intern överlämning) är GRIDEX med hänvisning till ägarens punkt. Där ägarens svar avviker från Ediel-källan gäller källan (ägarens stående regel), och sådana rader är KÄLLA eller HÄRLEDD.

## Omgång 19

Omgång 19 för in ägarens svar på de fem kvarvarande luckorna L1–L5 (`../beslut/agarens_svar_luckor_L1-L5_2026-12-06.md`), kontrollerade mot källan i `../beslut/kontroll_svar_luckor_L1-L5.md`. 11 rader är ändrade eller nya; ingen annan rad har ändrats. SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 är stängda (LUCKA → HÄRLEDD, L4a): avdrag per kvart = min(andel × inmatning, uttag samma kvart), överskjutande energi regleras inte mot förvärvaren och ger inget avdrag i en annan kvart, och ersättning till överlåtaren är frivillig och ges bara enligt avtal (Energiföretagens vägledning 2026-09-21 steg 7 s. 5–6). De behåller sina ID, även där de slutar på -LUCKA. FT-07-LUCKA och V48-SE-R-DELEGATION är avsmalnade, fem luckor har ägarens svar i grunden, och ED-ANM-05 (HÄRLEDD) är ny: granskning, komplettering, register och bekräftelse av anmälan om energidelning (L3). 7 rader har säkerheten LUCKA (omgång 18: 10).

| Lucka (post) | Ägarens svar, kontrollerat mot källan | Rader |
|---|---|---|
| L1 (P-06) | Från 2027-07-01 omfattar elmarknadslagen 11 kap. 28 § även övertagande av mottagandet av el i en inmatningspunkt. P 27.A anger Z04A med Z26 generellt, men fält 513 är oanvänt i Z04 och ingen publicerad fältprofil eller validerat exempel finns för övertagande av inmatning. Införandelagen 25–26 §§ kräver inget PRODAT för kunder som behåller sin leverantör. Luckan står kvar. | LUCKA: Z04A-P27-INJECTION |
| L2 (P-08) | Fält 302 är rapportstartdatum (DTM+90, format 203). P 27.A anger ingen regel om retroaktiv start i Z13S; datumgränsen gäller bara Z13VH. Ingen regel gör ett passerat datum i sig till 42/302; ERC 42 med A904 302 gäller bara ett datum som är ogiltigt enligt en tillämplig regel. Tillfälligt val (handläggning) oförändrat. Luckan står kvar. | LUCKA: V48-U01 |
| L3 (P-11) | Elhandlaren granskar anmälan, begär komplettering, registrerar och bekräftar till deltagaren (scenario 1–4) eller till deltagaren eller organisatören (scenario 5–6) (Energiföretagens vägledning steg 3; elsystemförordningen 13 kap. 7 och 9 §§): införd som ED-ANM-05 (HÄRLEDD). Ingen Ei-föreskrift eller remiss anger handläggningsfrist, kvittenskod, avvisningsgrund eller rättelseförfarande (kontrollerat 2026-12-06); den delen står kvar. | LUCKA: V48-SE-R-DELEGATION; omgång 19: ED-ANM-05 (HÄRLEDD) |
| L4 (P-12) | Avdrag är huvudregel från 2027-01-01 (elmarknadslagen 14 kap. 6 §); inget avdrag bara i de fyra undantagen. a) Överskott: avdrag högst uttaget samma kvart, överskjutande energi regleras inte mot förvärvaren, och ersättning till överlåtaren är frivillig enligt avtal (Energiföretagens vägledning steg 7): stängt i SF-24-LUCKA, V48-AV-F04-LUCKA och V48-AV-R02 (HÄRLEDD). b–c) Ingen publicerad Ei-metod (13 kap. 12 §) för flera inmatningspunkter eller för omräkning efter fakturering; de står kvar. | LUCKA: FT-07-LUCKA, V48-U07-LUCKA, V48-U08; omgång 19: SF-24-LUCKA (HÄRLEDD), V48-AV-F04-LUCKA (HÄRLEDD), V48-AV-R02 (HÄRLEDD) |
| L5 (P-13) | Skyldigheten att offentliggöra sistahandsleverantören gäller från 2027-07-01 (elmarknadslagen 12 kap. 5 §). Ei har aviserat föreskrifter våren 2027 utan kanal, maskinläsbart format eller ikraftträdandedatum. Luckan står kvar. | LUCKA: Z04A-FUTURE-ACTOR |

Nivåbyten: LUCKA → HÄRLEDD 3 (SF-24-LUCKA, V48-AV-F04-LUCKA, V48-AV-R02), och 1 ny rad (ED-ANM-05, HÄRLEDD). Avsmalnade luckor: FT-07-LUCKA och V48-SE-R-DELEGATION. Ägarens svar i grunden, regeln oförändrad: V48-U01, Z04A-P27-INJECTION, Z04A-FUTURE-ACTOR, V48-U07-LUCKA och V48-U08. Avdrag är huvudregel från 2027-01-01 (elmarknadslagen 14 kap. 6 §); inget avdrag, med handläggning, gäller bara i lagens fyra undantag. De nya citaten (Energiföretagens vägledning 2026-09-21 steg 3 och 7, elsystemförordningen 13 kap. 7 och 9 §§) finns ordagrant i källtexterna. Alla maskinella kontroller ger 0 fel (KONTROLL_v54.md, omgång 19); bland dem att exakt 7 rader är LUCKA, att ED-ANM-05 finns i exporten och i arbetsboken, och att bara de 11 raderna skiljer sig från omgång 18. Inget nytt stickprov: ändringarna gäller 11 rader, och var och en är läst mot ägarens svar och källan.

## Omgång 18

Omgång 18 rättar slutgranskningen av omgång 17 (`kontroll/SLUTGRANSKNING_v54_omg17.md`, GODKÄND MED RÄTTELSER, R1–R5 och de icke blockerande punkterna). 84 rader är ändrade. Nivåbyten: BESLUT → GRIDEX 5, BESLUT → HÄRLEDD 9, HÄRLEDD → BESLUT 1. Testkraven VF-01, VF-02, VF-04, VF-06, VF-08, VF-10, VF-12, VF-14 är HÄRLEDD med märkningen Gridex tolkning, som syskonraderna (S17-01). PF-Z18V-324 har samma nivå och motivering som de andra E30-raderna (S17-02). Ägarens E11 (G) är införd: BGM-id behålls för ett oförändrat PRODAT-meddelande, och för UTILTS gäller källan (313/42/203) enligt ägarens stående regel; raden är BESLUT (S17-03). Historiska beslutshänvisningar och ersatta driftval är strukna ur regel- och kolumntexterna (S17-04). 19 rader i fliken AI BI positionsfacit och 7 V22-C-rader har citat som belägger radens egen regel (S17-05). Ei3 följer ägarens svar Ei nr 3, och ägarens punkter om Gridex interna larm, påminnelser och marginaler (D4, E40, E44, E45, E46) är GRIDEX som D5, D6, D14 och E39 (S17-06).

| Fynd i slutgranskningen av omgång 17 | Rättelse i omgång 18 | Rader |
|---|---|---:|
| S17-01: sex VF-rader var BESLUT men är testkrav till härledda regler | VF-01, VF-02, VF-04, VF-06, VF-08, VF-10, VF-12, VF-14 är HÄRLEDD med märkningen Gridex tolkning och ett ordagrant citat ur källan. VF-08 (gränsfall) och VF-01 bedöms på samma sätt, eftersom inget testkrav är ägarens val | 8 |
| S17-02: E30-valet var BESLUT i PF-Z18V-324 men HÄRLEDD i de andra E30-raderna | PF-Z18V-324 är HÄRLEDD (Gridex tolkning E30) med samma motivering; "Beslut 2026-12-05 (E30):" är ersatt av "Härlett (E30 i beslutstabellen, inte ägarens val):" i alla rader där det stod | 8 |
| S17-03: E11 förde inte in ägarens G-text | E11 är BESLUT: BGM-id behålls för ett oförändrat PRODAT-meddelande (ägarens E11, G); för UTILTS gäller källan (313/42/203) enligt ägarens stående regel. "Ägarens svar E11 lämnade BGM-frågan öppen" är struket | 1 |
| S17-04: beslutshänvisningar och ersatta driftval i KÄLLA- och HÄRLEDD-rader | "Beslut 2026-12-05 (X, stängd i omgång N …)" och "Ersatt/Tidigare driftval: …" är strukna ur regel- och kolumntexten; "Beslut 2026-12-05 (E17)" och "(Svk4, UTILTS)" är ersatta av "Gridex tolkning"; Z1518-K-F226-ORIGINAL-NOTFOUND har "Ägarens svar 2026-12-06 (F-015)" i grunden | 35 |
| S17-05: generiska citat | 19 rader i AI BI positionsfacit och 7 V22-C-rader citerar nu sin egen position eller regel (AI 14.A.3 s. 8–10; P 26.A r4 Bilaga 4 s. 125) | 26 |
| S17-06: Ei3 och ägarens interna designpunkter | Ei3 följer ägarens svar Ei nr 3 (bevakning från dokumenterad sändning) och är märkt Gridex tolkning; samma startpunkt i D14, EIFS-D-01-04-003 och L-Ei3. D4, E40, E44, E45, E46 är GRIDEX som D5, D6, D14 och E39 | 8 |
| Anmärkningar: H2, citat och regelfragment | V30-TID-KÄLLA-11 (H2), nya citat i V31-AK-Z18V-227-42, V18-Z04LK-12 och E-12-05, hela regeltexten i R-UTILTS-X-255 | 5 |

Alla 40 nya eller ändrade citat i KÄLLA- och HÄRLEDD-rader finns ordagrant i källtexterna (maskinell sökning efter normalisering av versaler, avstavning och blanktecken).

Rättade påståenden från omgång 17 (R5):

- **"Efter omgång 17 är BESLUT bara rader där ägarens G- eller Ä-text eller ägarens svar 2026-12-06 innehåller valet" stämde inte.** Sex VF-rader var testkrav (S17-01). Efter omgång 18 har alla 71 BESLUT-rader ägarens text: 37 med en G- eller Ä-punkt, 4 med ett verksamhetsbeslut och 30 med ägarens svar 2026-12-06. Ingen BESLUT-rad är ett testkrav. Varje rad står med ägarens text i `kontroll/BESLUT_GENOMGANG_omg18.tsv`.
- **"Ingen KÄLLA- eller HÄRLEDD-rad har 'Beslut 2026-12-05 (X)' utan 'härlett' i regeltexten" stämde inte bokstavligt.** Sex rader hade "Beslut 2026-12-05 (X, stängd i omgång 4 …)" (S17-04). Efter omgång 18 finns ingen sådan hänvisning i någon rad. I regeltexten i KÄLLA- och HÄRLEDD-rader står "Beslut 2026-12-05" bara i formen "Beslut 2026-12-05 (X, härlett)" (29 rader), som betyder att regeln är härledd ur beslutstabellen och inte är ägarens val.

## Granskningsutlåtanden omgång 12–17

| Omgång | Granskning | Utlåtande | Resultat | Rättat i |
|---|---|---|---|---|
| 12 | `kontroll/SLUTGRANSKNING_v54_omg12.md` | GODKÄND MED RÄTTELSER | KÄLLA 2 fel av 200 (1,0 %, 95 % KI 0,3–3,6 %); HÄRLEDD 0 av 100 (95 % KI 0–3,7 %); ny felklass om 24-timmarsregeln för Z04L (S12-02) | Omgång 13 |
| 13 | Ingen oberoende slutgranskning | – | Eget stickprov: KÄLLA 0 fel av 50 (95 % KI 0,0–7,1 %) och HÄRLEDD 0 av 30 (0,0–11,4 %) | – |
| 14 | Ingen oberoende slutgranskning | – | Frågelistan rensad; bara maskinella kontroller | – |
| 15 | `kontroll/SLUTGRANSKNING_v54_omg15.md` | GODKÄND MED RÄTTELSER | KÄLLA 1 fel av 100 (1,0 %, 95 % KI 0,03–5,4 %); HÄRLEDD 1 av 50 (2,0 %, 0,05–10,6 %); 8 av 84 införda rader hade fel nivå, och beslutsmärkningen var ofta missvisande (S15-04). Omgång 15:s eget stickprov gav enligt granskningen 6 fel av 40 | Omgång 16 |
| 16 | `kontroll/SLUTGRANSKNING_v54_omg16.md` | INTE GODKÄND | KÄLLA (802 omklassade) 0 fel av 100 (95 % KI 0,0–3,6 %); HÄRLEDD (212 omklassade) 5 av 50 (10,0 %, 3,3–21,8 %), över gränsen 3 %; 9 av 87 BESLUT-rader var inte ägarens val (21 med inkonsekventa rader och rubrikrader); INTYG hade påståenden som inte stämde. Omgång 16:s eget stickprov (0 fel av 40) kontrollerades inte rad för rad | Omgång 17 |
| 17 | `kontroll/SLUTGRANSKNING_v54_omg17.md` | GODKÄND MED RÄTTELSER | Hela matrisen: KÄLLA 0 fel av 100 (95 % KI 0,0–3,6 %), HÄRLEDD 0 av 120 (0,0–3,0 %; 1 av 120 med gränsfallet Ei3); helgflytt 0 fel av 36; spärrlistan 0 av 10; 6 av 84 BESLUT-rader var inte ägarens val (8 med gränsfall); två påståenden i INTYG stämde inte. Omgång 17:s eget stickprov (0 fel av 40) gick att återskapa | Omgång 18 |

Gränserna är 2 % för KÄLLA och 3 % för HÄRLEDD. Punktskattningarna i de senaste stickproven ligger under gränserna. Inget stickprov är stort nog för att statistiskt visa att felandelen i hela matrisen understiger gränserna: för KÄLLA ligger den övre KI-gränsen på 3,6 %, för HÄRLEDD på 3,0 %.

## Kontroll i omgång 18

- **Inget nytt stickprov.** Slutgranskningen av omgång 17 bedömde rättelserna som mekaniska och avgränsade och angav att det räcker att läsa om alla BESLUT-rader och de rader som R2 och R3 berör.
- **Alla 71 BESLUT-rader** är lästa mot ägarens text: 0 rader saknar ägarens text, och ingen är ett testkrav (`kontroll/BESLUT_GENOMGANG_omg18.tsv`). Raderna som R2 och R3 berör (PF-Z18V-324, E30-raderna och E11) är lästa mot källan och ägarens text.
- **Alla maskinella kontroller ger 0 fel** (KONTROLL_v54.md, omgång 18). Bland dem: ingen BESLUT-rad saknar ägarens text eller är ett testkrav; alla VF-rader är HÄRLEDD eller KÄLLA; ingen rad med E37-valet för Z18 är BESLUT, och alla HÄRLEDD-rader som hänvisar till E30 har märkningen Gridex tolkning (E30); ingen rad har "Beslut 2026-12-05 (X, stängd …)", "Ersatt driftval:" eller "Tidigare driftval:"; ingen rad räknar Ei3-fristen från Gridex sändtid plus 30 minuter; nya citat finns ordagrant i källtexterna.
- Fältkatalogen och R/D/O stämmer cell för cell mot "Uppgifter i PRODAT" och mot UTILTS §3.7.
- De maskinella kontrollerna kan inte avgöra om en rad avgör en källkonflikt som ingen har avgjort. Det fångas bara av läsning, som i slutgranskningarna och stickproven ovan.

## Vad som inte intygas

- **LUCKA-rader (7):** de hör till de parkerade 2027-posterna P-06, P-08, P-11, P-12, P-13 i `PARKERAT_2027_v54.md`. Bygg inte regeln förrän det som saknas finns.
- **Rader utan ordagrant källcitat (21 av de 41 som slutgranskningen av omgång 16 fann):** BESLUT: E6, E22, E38, RT-11; GRIDEX: D4, E40; HÄRLEDD: E1, FT-17-LUCKA, H-7.5.1-09, L654Q-EXAKT, R-Z01-X-002-LUCKA, RT-05, Svk26, Svk28, V31-KOM-076, V31-KOM-078-LUCKA, Z1314-K-TRANS-SWAPPED, Z1518-K-F226-ORIGINAL-NOTFOUND; KÄLLA: EIFS26-8-05, N27-04, VF-05. BESLUT-raderna citerar ägarens text; för KÄLLA-raderna finns källan inte lokalt (EIFS 2026:8, ETG 2026-10-27) eller sammanfattar raden flera exempel; HÄRLEDD- och GRIDEX-raderna har sidhänvisning eller ägarens svar som citat. Utanför de rader som prövats i omgång 16–18 är citaten inte prövade i hela materialet.
- **Gridex tolkning (210 rader):** ägaren har inte gjort valet. Ägaren kan bekräfta eller ändra valen; listan står i `kontroll/RATTADE_RADER_omg16.tsv`, `kontroll/RATTADE_RADER_omg17.tsv` och `kontroll/RATTADE_RADER_omg18.tsv` (märkning "Gridex tolkning").
- **Helgflytt:** lag (1930:173) 2 § tillämpas på fristerna i EIFS 2025:1 som Gridex tolkning (Ei2). Ägaren skrev att tillämpningen på varje enskild marknadsfrist behöver Ei-besked; därför lägger Gridex sin egen åtgärd senast den ursprungliga dagen.
- **Helgflytt vid frister knutna till leveransstarten (H1):** lag (1930:173) 2 § kan flytta sista dagen till eller förbi leveransstarten. Det gäller EIFS 2025:1 10 kap. 3 § andra stycket (återtagande "så långt som möjligt senast samma dag som leveransstart") och 11 kap. 8 § första stycket och 10 § ("senast dagen före leveransstart"). Raderna låter Gridex godta motpartens åtgärd nästa vardag. Det är en bokstavlig tillämpning, och effekten är inte prövad mot Ei-beskedet. Gridex egen åtgärd läggs alltid senast den ursprungliga dagen.
- **Rader vars ID slutar på -LUCKA:** SF-24-LUCKA och V48-AV-F04-LUCKA är HÄRLEDD sedan omgång 19. ID:t är kvar för att hänvisningarna ska stå fast; säkerheten och kolumnen Lucka avgör, inte ID:t.
- **Anmälan om energidelning (ED-ANM-05):** handläggningsfrist, kvittenskod, avvisningsgrund och rättelseförfarande saknar källa (V48-SE-R-DELEGATION). Vägledningen steg 3 anger inget Ediel-meddelande för bekräftelsen (steg 4–5 anger Z09D, Z09F och Z13); att Gridex inte sänder någon Ediel-transaktion för bekräftelsen är Gridex tolkning (omgång 19b).
- **Startpunkten för de tre vardagarna vid utebliven kvittens (Ei3):** källan anger den inte. Gridex följer ägarens svar Ei nr 3 (bevakning från dokumenterad sändning) tills Ei har bekräftat fristankaret.
- **Hänvisningar av formen "Beslut 2026-12-05 (X, härlett)":** de står kvar i regel- eller kolumntexten i en del KÄLLA- och HÄRLEDD-rader och betyder att regeln är härledd ur beslutstabellen. De är inte ägarens val.
- **Stickprovens precision:** inget av stickproven är stort nog för att statistiskt visa att felandelen understiger gränserna; de visar punktskattningarna ovan.
- **Okopplade provfall (cirka 4 100):** de saknar uttrycklig koppling till en regel, men det står vad de prövar. Detta hindrar inte bygget.
- **Rubrikrader:** 85 KÄLLA-rader från delningen i omgång 11 vars regeltext var en rubrik har fått källans mening tillagd (S12-03). 85 sådana rader har ett citat som består av flera delar eller tabellceller och har kvar rubriken; sakinnehållet står i citatet.
- **Gridex-satser i äldre KÄLLA- och HÄRLEDD-rader:** rader som inte rättats i omgång 11–18 kan ha kvar satser som "Bedöm syntaktiskt giltig extra uppgift …" eller "vid mottagning godtas både …" (slutgranskningen S11-07). Sakinnehållet stämmer men felklassen är inte rättad i hela materialet.
- **Rättelser att begära hos Ediel:** R-01–R-15 i `RATTELSER_TILL_EDIEL_v54.md`. Där ägarens svar anger vilken källa som gäller följer matrisen den. För R-08 (fält 530a i S07) följer matrisen Gridex tolkning, och för R-11 (spärrlistan) följer den Ediel-anvisningen T enligt ägarens stående regel. Handlingarna är inte rättade.
- **Hänvisningen H §4.2.2 (F-035):** rättelsen står bara i `kontroll/AGARSVAR_INFORDA_omg15.tsv`, eftersom frågans rader ligger i arkivet.
