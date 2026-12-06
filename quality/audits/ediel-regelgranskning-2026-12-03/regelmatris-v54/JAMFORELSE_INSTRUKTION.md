# Jämförelse av Gridex OPS mot regelmatris v54

Den här instruktionen är för en agent som ska jämföra koden i Gridex OPS mot regelmatris v54, regel för regel. Matrisen beskriver hur rollerna DDQ (elhandelsföretag) och DGI (energitjänsteföretag) ska skicka, ta emot och kvittera PRODAT, UTILTS, APERAK och CONTRL. Instruktionen ändrar ingen kod och säger inget om hur koden ser ut i dag. Kodställena nedan är startpunkter för sökningen.

## 1. Filer

| Fil | Innehåll | Används till |
|---|---|---|
| `regler_v54.jsonl.gz` och `regler_v54_meta.json` | gzip med JSON Lines: en post per rad. Metadata (antal, fält, antal per säkerhetsnivå) står i `regler_v54_meta.json`. En post per regel och fält (53 264 poster): 6 630 fältrader ur fliken **Fältkatalog DDQ DGI** och 46 634 regelrader ur 474 byggflikar. Varje post har alla kolumner från sin flikrad i `kolumner`. | Maskinell jämförelse. Huvudfilen. |
| `regler_v54.csv.gz` | Samma poster och gemensamma fält, men utan `kolumner`. | Filtrering i kalkylark. Slå upp `flik` och `rad` för hela raden. |
| `Ediel_regelmatris_Gridex_OPS_v54.xlsx` | Byggflikarna med kolumnerna Regel-ID v54, Säkerhet, Säkerhetsgrund, Förväntat beteende, Testfall, Källdokument, Källsida, Källcitat och Prövar regel längst till höger i varje tabell (de fyra sista från omgång 8). Fältkatalogen har samma uppgifter. | Läsning av en enskild regel i sitt sammanhang. |
| `LUCKLISTA.md` (och fliken **Lucklista**) | Luckor med tillfälligt val (L-…), rättelseposter (K-…) och ämnesposter L-V54-… för byggrader som inte är källbelagda. | Uppslag när en post har Säkerhet `LUCKA` eller en K-post. |
| `bygghandbok/` | Handboken med EDIFACT-exempel per meddelande. `bygghandbok/BESLUT.md` är beslutsloggen. | Exempel på hela meddelanden och beslut. |
| `../beslut/BESLUTSTABELL_v54.tsv` | Beslutstabellen (169 poster). Regler med Säkerhet `BESLUT` hänvisar hit med ID. | Uppslag av ägarbeslut. |

Flikarna Start här, Flikregister, Ändringar v54, Välj meddelande, Fältuppslag och Lucklista har inga regelrader och finns inte i JSON. Fältuppslag är ett uppslag där varje rad pekar på en fältrad i en byggflik, och den fältraden finns i JSON. Flikarna Produktfält prognos och bud, Z09D marknadsprofiler och Z09FG marknadsprofiler har bara rubriker och inga rader (S5-16).

## 2. Fälten i en post

| Fält | Betydelse |
|---|---|
| `id` | Radens befintliga ID när det är unikt i matrisen (till exempel `FK-PF-Z01L-311`, `Z04L-LK-TIME`, `E42`); de är stabila mellan versioner. Annars `R-<meddelande>-<fält>-<nr>`, till exempel `R-Z03C-X-004` (`X` = inget fältnummer i raden). R-ID numreras i flik- och radordning och är **inte** stabila mellan versioner (S5-15): använd `flik` och `rad` eller `befintligt_id` för att följa en sådan rad. |
| `sakerhet` | `KÄLLA`, `HÄRLEDD`, `BESLUT`, `GRIDEX`, `PROV`, `INFO` eller `LUCKA`. Se avsnitt 3. |
| `sakerhet_grund` | Fullständig (inte avkortad). KÄLLA: vilka sidor eller celler regeln kontrollerades mot och vilka nyckeltermer som stod där, följt av radens källkolumner. HÄRLEDD: källorna som läses samman. BESLUT: beslutets ID; från omgång 15 även "Ägarens beslut 2026-12-06 (F-nnn)" med källan som tolkas. Från omgång 16 är BESLUT bara rader där ägaren själv har gjort valet; HÄRLEDD med "Gridex tolkning 2026-12-06 (F-nnn)" är Gridex val. Från omgång 17: Ägartexten för "Beslut 2026-12-05" är `../beslut/svar_2026-12-05.md` med G, Ä och A (ägarens val); `svar_2026-12-05_v4.md` är källkontrollen och avgör inte valet. Där ägarens svar avviker från Ediel-källan gäller källan (ägarens stående regel, `../beslut/verksamhetsbeslut_2026-12-05.md`). En rad är BESLUT när dess avgörande val, det som inte står i källan, står i ägarens G- eller Ä-text; annars är den KÄLLA eller HÄRLEDD. Från omgång 18: En rad är BESLUT bara när ägaren själv har gjort valet: en punkt markerad G eller Ä i `../beslut/svar_2026-12-05.md`, ett verksamhetsbeslut i `../beslut/verksamhetsbeslut_2026-12-05.md` eller ägarens svar 2026-12-06 där svaret innehåller valet. Testkrav ur källkontrollen (`svar_2026-12-05_v2.md`, VF-raderna), källkontrollens slutsatser och Gridex tolkningar är aldrig BESLUT. Ägarens punkter vars hela val är Gridex interna design (larm, bevakning, påminnelse, marginal, intern överlämning) är GRIDEX med hänvisning till ägarens punkt. LUCKA: varför raden inte är källbelagd; från omgång 15 är alla LUCKA-rader parkerade 2027-poster och grunden börjar med "2027, parkerad (P-nn)". INFO: varför raden inte är en byggregel. |
| `lucka` | ID i lucklistan. På en rad med Säkerhet LUCKA är det luckan som gör raden öppen. På en rad med annan säkerhet anger det ett öppet gränsfall (till exempel L-Svk9 vid upprepad kvalificerare) eller en rättelsepost (K-…); själva regeln har då säkerheten i `sakerhet`. Inga dubbletter. |
| `typ`, `flik`, `rad` | `fält` (Fältkatalog DDQ DGI) eller `regel` (byggflik), samt fliken och Excelraden. |
| `befintligt_id`, `meddelande`, `variant`, `falt` | Radens egna ID, meddelande eller undertyp (till exempel `PRODAT Z04`, `Z04L`, `E66`) och fältnummer enligt Ediel (till exempel `209`, `UNB/0031`). |
| `giltig_fran`, `giltig_till` | Giltighet. PRODAT 26.A r4 gäller till och med 2027-03-31 och 27.A r1 från 2027-04-01. Tomt betyder att raden inte anger något datum. |
| `roll`, `riktning` | DDQ eller DGI och om Gridex `skickar`, `tar emot` eller båda. `ej angiven` betyder att raden inte anger riktning. |
| `regel` | Regeln, hämtad ur radens byggregel- eller mottagningskolumn (eller ur Källtext när regelcellen bara var en URL eller "Föreskrift"). För fältrader med KÄLLA är det fältets status, väg och format. |
| `forvantat_beteende` | En testbar mening om vad Gridex OPS ska göra. |
| `testfall` | Indata och förväntat utfall. Fältraderna har TF1 (fältet saknas), TF2 (otillåtet värde) och TF3 (Gridex bygger meddelandet). Hänvisningar till VF-, GF-, VT- och VD-fall står efter "Se". |
| `kalla_dokument`, `kalla_sida`, `kalla_citat` | Källdokument, sida (eller cell) och ordagrant citat ur källan. Alltid ifyllda för KÄLLA och HÄRLEDD. Vad citatet belägger framgår av `citat_typ`. |
| `citat_typ` | Omgång 9. `statustabell`: fältets rad i §2.2-tabellen (Uppgifter i PRODAT 26-A eller P 27.A r1 s. 14–25); belägger status och notering, efter " … " kan ett utdrag om väg eller format följa. `utdrag`: ordagrant utdrag på angiven sida som innehåller regelns fältnummer, kod, element eller segment (maskinellt filter), eller fallbeskrivning med samma fallnummer. `manuellt utdrag`: utdrag som lästs manuellt mot sidan. `beslut`: citat ur läs- eller kontrollbesluten. Ett `utdrag` belägger fältets väg och namn och ibland inte allt i regeln; läs sidan i `kalla_sida` vid tvekan. |
| `provar_regel` | Bara för PROV: ID för regeln som testfallet prövar, eller `okopplad`. Från omgång 10 är ett prov kopplat bara när provraden själv anger regelns ID, fältnummer eller kod och regeln har samma variant (t.ex. Z14VH, inte Z14N eller Z13). `okopplad` betyder att provet prövar meddelandet och fälten enligt indata; det hindrar inte bygget. |
| `kolumner` | Alla övriga kolumner i flikraden. Det är underlaget när meningarna ovan är för korta. |

## 3. Säkerhetsnivåer och hur en avvikelse rapporteras

Från omgång 6 bygger säkerheten på innehållet i varje rad. I omgång 10 är rader med delvis stöd i källan delade: KÄLLA- eller HÄRLEDD-delen har radens ID och LUCKA-delen samma ID med `-LUCKA`. Jämför koden mot båda raderna. I omgång 11 har delningar från triagen samma mönster (källdel med radens ID, luckdel `-LUCKA`); en besvarad eller delvis besvarad del har ID `-SVAR` och Gridex egna satser som flyttats ur en källrad har ID `-GRIDEX`. I omgång 12 har Gridex egna satser som flyttats ur en rättad källrad också ID `-GRIDEX`, och varje LUCKA-rad pekar på en fråga ("Fråga i frågefilen: F-nnn" i `sakerhet_grund`). I omgång 13 har Ediel-delen av en rad som delvis var en Gridex-regel ID `-EDIEL`. Ett ID behåller sitt suffix när nivån ändras: suffixet anger varifrån raden kom, nivån står i `sakerhet` (se `id_suffix` i `regler_v54_meta.json`). Rader utanför avgränsningen DDQ/DGI (3 478) finns inte i exporten utan i `regler_v54_utanfor.jsonl.gz` med säkerheten UTANFÖR; jämför inte koden mot dem. I omgång 9 är slutgranskningens rättelser införda: designval har GRIDEX, EIFS-text som var kopplad till fel beslut har KÄLLA, och varje BESLUT-ID i `sakerhet_grund` finns i beslutstabellen. I omgång 8 är läs- och kontrollbesluten införda (manuell läsning av LUCKA-rader och en kontrollrunda av KÄLLA- och HÄRLEDD-grupper), och nivåerna GRIDEX och PROV är nya.

| Säkerhet | Antal | Betydelse | Om koden avviker |
|---|---|---|---|
| `KÄLLA` | 31 934 | Byggbar regel. Ordagrant citat, dokument och sida står i `kalla_citat`, `kalla_dokument` och `kalla_sida`. För PRODAT-fält är den tryckta statusen kontrollerad mot §2.2-tabellen. | Rapportera som **FEL**. Citera källan. |
| `HÄRLEDD` | 7 669 | Entydig sammanläsning av angivna källställen, med citat och sida. Från omgång 16 även Gridex tolkning av källan där varken källan eller ägaren avgör valet: grunden börjar då med "Gridex tolkning 2026-12-06 (F-nnn)", och regeltexten säger vad som är Gridex tolkning. | Rapportera som **FEL** och ange att regeln är härledd. Läs källorna innan rapporten. |
| `BESLUT` | 71 | Ägarens eget val inom vad källan tillåter: G/Ä-punkt 2026-12-05, verksamhetsbeslut eller ägarens svar 2026-12-06. ID i `sakerhet_grund`; ägarens text i `kontroll/BESLUT_GENOMGANG_omg18.tsv`. | Rapportera som **FEL MOT BESLUT** med beslutets ID. |
| `GRIDEX` | 960 | Gridex eget design- eller implementationskrav, inte en Ediel-källregel; också ägarens punkter vars hela val är Gridex interna design (till exempel D4, D5, D6, D14, E39, E40, E44, E45 och E46). | Rapportera som **AVVIKELSE MOT GRIDEX-KRAV**, aldrig som FEL mot Ediel. |
| `PROV` | 5 128 | Testfall. `provar_regel` anger regeln som prövas (4 139 är `okopplad`). Pekar aldrig på INFO. | Kör testfallet; ett fel i ett kopplat prov rapporteras mot regeln i `provar_regel` med den regelns säkerhet (pekar den på LUCKA rapporteras LUCKA). Ett okopplat prov prövar meddelandet/fältet enligt indata; det är ett Gridex regressionsprov, hindrar inte bygget och är aldrig ensam grund för FEL. |
| `INFO` | 4 522 | Förklaring, rubrik, navigering, exempelkatalog eller testdata. Ingen byggregel. | Jämför inte. |
| `LUCKA` | 10 | Allt annat. Luckans post står först i `lucka` och i LUCKLISTA.md. | Kontrollera att koden följer det tillfälliga valet i lucklistan. Rapportera avvikelse som **LUCKA**, aldrig som FEL. |

**Varning.** En rad med LUCKA eller INFO är aldrig ensam grund för FEL. En LUCKA betyder inte att regeln är fel, bara att den inte kunde beläggas; leta efter en KÄLLA-, HÄRLEDD- eller BESLUT-rad för samma meddelande och fält. Om ingen sådan finns, rapportera som LUCKA. En maskinell kontroll av nyckeltermer kan inte se gråmarkering (Bilaga 4) eller källor utanför underlaget (EU 2023/1162, eSett, UN-katalogerna); sådana rader är inte KÄLLA.

En fältrad har Säkerhet efter fältregeln även när ett gränsfall vid mottagning är öppet. Luckans ID står då i `lucka` och i kolumnen Lucka. Exempel: L-Svk9 (251 rader) gäller bara upprepad CCI++Z13 (fält 223) och upprepad RFF+LI (fält 226) i PRODAT. Pröva fältregeln enligt `sakerhet` och upprepningen som LUCKA. UNA har samma nivå i CONTRL och i kuvertet (KÄLLA, T §4.1.1 s. 23); L-Svk33 gäller bara mottagning av saknad eller avvikande UNA.

## 4. Arbetsgång

1. **Välj omfång.** Filtrera på `meddelande`, `variant`, `falt`, `riktning` och giltighet. Exempel: alla fält som DDQ tar emot i Z04L och som gäller 2026:

   ```python
   import gzip, json
   meta = json.load(open('regler_v54_meta.json', encoding='utf-8'))
   P = [json.loads(l) for l in gzip.open('regler_v54.jsonl.gz', 'rt', encoding='utf-8')]
   assert len(P) == meta['antal']
   sel = [p for p in P if p['typ'] == 'fält' and p['variant'] == 'Z04L'
          and 'tar emot' in p['riktning'] and p['giltig_till'] in ('', '2027-03-31')]
   kalla = [p for p in sel if p['sakerhet'] == 'KÄLLA']
   ```

   Exemplet är kört i katalogen `regelmatris-v54` i omgång 6 (se `KONTROLL_v54.md`).

2. **Hitta koden.** Börja i tabellen i avsnitt 5. Sök sedan med `git grep` på fältnummer, segment och kod (till exempel `git grep -n "A903" -- lib/ediel`).
3. **Jämför regel för regel.** Läs `forvantat_beteende` och kontrollera i koden:
   - att sändningen bygger fältet med rätt segment, element, kvalificerare och format;
   - att mottagningen gör den kontroll som står i kolumnen Kontroll vid mottagning;
   - att kvittensen har rätt ERC, A903, A904 och A905 (PRODAT), A902 och A904 eller UTILTS-ERR-kod (UTILTS) och UCI/0083 (CONTRL).
4. **Pröva med testfallet.** Kör ett befintligt test eller skriv ett nytt med indata och utfall från `testfall`. Ett test ska anropa koden och inte jämföra källtext.
5. **Rapportera.** En rad per post: `id`, `sakerhet`, utfall (`OK`, `FEL`, `FEL MOT BESLUT`, `LUCKA`, `SAKNAS I KODEN` eller `EJ PRÖVAD`), kodställe (fil och rad), test som visar utfallet och kort motivering. Ange posternas `id` exakt, så att rapporten kan slås ihop med JSON-filen.

## 5. Var i koden man letar

Sökvägarna nedan finns i repot. De kontrollerades med `git ls-files` och `git grep` 2026-12-05, först på commit `7a31c780`, sedan på `0eb2ca44` (matrisen i omgång 5) och i omgång 6 på `b81eca30`: alla 78 kodsökvägar finns. Kontrollera dem igen om koden har ändrats.

| Del av regelmatrisen | Flikar och poster | Kodställen att börja i |
|---|---|---|
| Kuvert och syntax (UNA, UNB, UNH, UNT, UNZ) | Fältkatalog, `meddelande` = Kuvert; EDIFACT-kuvert; Segmentstruktur; UNSM-flikarna | `lib/ediel/core/edifactTokenizer.ts`, `lib/ediel/core/edifactParser.ts`, `lib/ediel/core/una.ts`, `lib/ediel/core/unb.ts`, `lib/ediel/core/unh.ts`, `lib/ediel/core/unt.ts`, `lib/ediel/core/unz.ts`, `lib/ediel/core/unsmGrammar.ts`, `lib/ediel/core/syntaxValidator.ts`, `lib/ediel/core/edifactValidation.ts` |
| CONTRL (sändning och mottagning) | Fältkatalog, `meddelande` = CONTRL; fliken CONTRL; beslut D2, D12, E11 | `lib/ediel/contrlEngine.ts`, `lib/ediel/ack/buildContrl.ts`, `lib/ediel/ack/technicalSyntaxAuthority.ts`, `lib/ediel/rulebook/contrlRulebook.ts` |
| Dubbletter (UNB/0020, BGM/1004, IDE+24) | Beslut D12, E11, U-DUBB-01; fält 203 och 505 | `lib/ediel/core/dedupe.ts`, `lib/ediel/inbound/duplicateResponses.ts`, `lib/ediel/ack/ackCorrelation.ts`, `lib/ediel/core/receivedUtiltsHeaderValidation.ts`, `lib/ediel/core/receivedUtiltsTransactionValidation.ts` |
| PRODAT: tolkning och fältkontroll | Fältkatalog, `meddelande` = PRODAT Zxx; PRODAT per undertyp; PRODAT 27A per undertyp; flikarna per undertyp | `lib/ediel/prodat/parseProdat.ts`, `lib/ediel/prodat/parser.ts`, `lib/ediel/prodat/validateProdat.ts`, `lib/ediel/prodat/prodat26AFieldMatrix.ts`, `lib/ediel/prodat/prodatFieldRules.ts`, `lib/ediel/prodat/prodatSubtypeRequirement.ts`, `lib/ediel/core/receivedProdatObjectValidation.ts`, `lib/ediel/rulebook/prodatRulebook.ts`, `lib/ediel/rulebook/fieldMatrix.ts` |
| PRODAT: byggande per undertyp | Byggregel vid sändning; flikarna Z01–Z18 | `lib/ediel/prodat/buildProdat.ts`, `lib/ediel/prodat/z03.ts`, `lib/ediel/prodat/z04.ts`, `lib/ediel/prodat/z05.ts`, `lib/ediel/prodat/z06.ts`, `lib/ediel/prodat/z09.ts`, `lib/ediel/prodat/z10.ts`, `lib/ediel/prodat/z13.ts`, `lib/ediel/prodat/z14.ts`, `lib/ediel/prodat/z15.ts`, `lib/ediel/prodat/z18.ts` |
| APERAK för PRODAT (ERC, A903, A904, A905, BGM/1225) | Fältkatalog, `meddelande` = APERAK för PRODAT; kolumnen Felkod i PRODAT-raderna; APERAK fält | `lib/ediel/aperakEngine.ts`, `lib/ediel/ack/buildAperak.ts`, `lib/ediel/ack/errorCodeMapper.ts`, `lib/ediel/prodat/prodatAperak.ts`, `lib/ediel/prodat/prodatAperakText.ts`, `lib/ediel/rulebook/ackGuidePolicy.ts`, `lib/ediel/rulebook/aperakRulebook.ts` |
| UTILTS: tolkning, fältkontroll och paketering | Fältkatalog, `meddelande` = UTILTS E66, S07, E31, S05, S02, S03, E73, E74; Fält per meddelande; beslut E42 | `lib/ediel/utilts/parseUtilts.ts`, `lib/ediel/utilts/validateUtilts.ts`, `lib/ediel/utilts/packagingGuide.ts`, `lib/ediel/utilts/resolution.ts`, `lib/ediel/utilts/e66.ts`, `lib/ediel/utilts/e31.ts`, `lib/ediel/utilts/s02.ts`, `lib/ediel/utilts/s03.ts`, `lib/ediel/core/receivedUtiltsFunctionalValidation.ts`, `lib/ediel/rulebook/utiltsRulebook.ts`, `lib/ediel/rulebook/utiltsFieldMatrix.ts`, `lib/ediel/rulebook/utilts25A5.ts` |
| UTILTS-ERR och APERAK för UTILTS | Fältkatalog, `meddelande` = UTILTS ERR och APERAK för UTILTS; beslut E41, U-APERAK-01 | `lib/ediel/ack/buildUtiltsErr.ts`, `lib/ediel/utilts/utiltsErrorReason.ts`, `lib/ediel/utilts/utiltsAperak.ts`, `lib/ediel/rulebook/utiltsAckPolicy.ts` |
| Version och giltighet (26.A, 27.A, 25.A-5) | `giltig_fran`, `giltig_till`; PRODAT 27A per undertyp; PRODAT 27A övergång | `lib/ediel/rulebook/versionSelector.ts`, `lib/ediel/core/versionRegistry.ts`, `lib/ediel/core/edifactReferenceConstraints.ts` |
| Certifikat, kryptering och spärrkontroll | Certifikat och kryptering; beslut E53 och Svk34 (L-Svk34) | `lib/ediel/transport/smime.ts`, `lib/ediel/transport/encryption.ts`, `lib/ediel/transport/exception/previousCrl.ts`, `lib/ediel/certificates/actorCertificateRefresh.ts` |
| Tillstånd och energidelning (Z13–Z18, syfte B71–B76) | Flikarna för Z13, Z14, Z15 och Z18; L-Ei1 | `lib/ediel/prodat/prodatReportingPermissionTypes.ts`, `lib/ediel/prodat/prodatIncomingReportingPurpose.ts`, `lib/ediel/prodat/receivedZ14ReportingContext.ts`, `lib/ediel/permissions/z15HandleTermination.ts` |
| Befintliga tester och godkända regler | – | `__tests__/ediel-ack-01-contrl.test.ts`, `__tests__/ediel-ack-02-prodat-aperak.test.ts`, `__tests__/ediel-ack-04-05-utilts-ack.test.ts`, `quality/audits/ediel-masterplan-v2/coverage.json`, `docs/ediel/acknowledgements.md` |

Observation när instruktionen skrevs (ingen granskning): `git grep -n "E2SE7A" -- lib/ediel` gav inga träffar. Profilen för 27.A från 2027-04-01 bör därför sökas särskilt när posterna med `giltig_fran` = `2027-04-01` jämförs.

## 6. Regler för jämförelsen

- Jämför bara mot poster med rätt giltighet. Under två veckor efter 2027-04-01 hanteras även den föregående versionen (T 24.A r7 §1.4; beslut Svk19).
- Kolumnen Element i fältkatalogen visar värdeelementet (till exempel `CAV/C889/7110`) och kvalificeraren inom parentes för fält som bärs i CCI/CAV (S5-12). Jämför formatet mot värdeelementet.
- R/D/O i kolumnen "R/D/O i undertypen" gäller undertypen. "R/D/O i källan (huvudtyp)" är tryckt status i P §2.2 och har kontrollerats mot källan för alla PRODAT-, UTILTS-, APERAK- och CONTRL-rader.
- Ett fält som inte används i undertypen (–) får inte ge negativ APERAK eller negativt CONTRL om det skickas med (T 24.A r7 §7.5).
- Ändra inte matrisen för att den ska stämma med koden. Avvikelser rapporteras. Om matrisen är fel mot källan rapporteras det separat med källhänvisning.
- Lucklistans tillfälliga val gäller tills den som kan svara har svarat. Rapportera inte en lucka som stängd utan svar.
