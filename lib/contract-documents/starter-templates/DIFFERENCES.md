# Startmallar: skillnader mot källdokumenten

Startmallarna i den här mappen är bolagets utgångspunkt när ägaren skapar sina
avtalsmallar (steg E i `quality/audits/samlad-atgardsplan-20261219/avtalsmallar-plan.md`).
Avsnitt 7 beskriver lagrättningen 2026-12-22, som gäller före avsnitt 1–6.
Åtta mallar är konverterade från bolagets åtta avtalsdokument. Sex mallar är
nyskrivna (Fastpris, Timpris och Portföljpris, privat och företag).

| Mall | Källa |
|---|---|
| `kvartspris.private.md` | Kvartspris, privat (`gridex_kvart_b2c`) |
| `kvartspris.business.md` | Kvartspris, företag (`Gridex_kvart_b2b`) |
| `rorligt_manadspris.private.md` | Rörligt månadspris, privat (`gridex_ma_nad_b2c`) |
| `rorligt_manadspris.business.md` | Rörligt månadspris, företag (`Gridex_Ma_nad_b2b`) |
| `mixpris_fast.private.md` | Mixpris Fast, privat (`gridex_mix_fast_b2c`) |
| `mixpris_fast.business.md` | Mixpris Fast, företag (`gridex_mix_fast_b2b`) |
| `mixpris_forvaltat.private.md` | Mixpris Förvaltat, privat (`gridex_mix_portfo_l_b2c`) |
| `mixpris_forvaltat.business.md` | Mixpris Förvaltat, företag (`gridex_mix_portf_b2b`) |
| `fastpris.private.md` | **Nyskriven text – granskas av ägaren** |
| `fastpris.business.md` | **Nyskriven text – granskas av ägaren** |
| `timpris.private.md` | **Nyskriven text – granskas av ägaren** (bygger på Kvartspris, privat) |
| `timpris.business.md` | **Nyskriven text – granskas av ägaren** (bygger på Kvartspris, företag) |
| `portfoljpris.private.md` | **Nyskriven text – granskas av ägaren** (bygger på Mixpris Förvaltat, privat) |
| `portfoljpris.business.md` | **Nyskriven text – granskas av ägaren** (bygger på Mixpris Förvaltat, företag) |

Ägarbeslut som nämns nedan är från 2026-12-20:

1. Bara bolagets ägare ändrar och publicerar mallar.
2. Företagsmallar får samma fullmaktsavsnitt (information och byte). Företrädaren
   signerar utan BankID och utan id-kontroll; företrädarens personnummer är frivilligt.
3. Enskild firma får företagsmallen plus ångerrätt och kryssruta för tidig start.
   Ångerrätten gäller uttryckligen bara enskild firma.
4. Avtalet utfärdas automatiskt i bolagets namn med tidpunkt, utan namn eller
   underskrift för bolaget, och ingås när kunden signerar.

Bolagets telefon är frivillig och får aldrig stoppa ett avtal (samordnarens
tillägg 2026-12-20).

## 1. Ren fältersättning (alla åtta konverterade mallar)

Det här räknas inte som innehållsändringar men listas för fullständighet:

- Källbolagets namn, organisationsnummer, adress, e-post och webbplats blev
  `{{bolag.namn}}`, `{{bolag.orgnr}}`, `{{bolag.adress}}`, `{{bolag.postnummer_ort}}`,
  `{{bolag.epost}}` och `{{bolag.webb}}`. Kortnamnet i löptexten blev `{{bolag.kortnamn}}`.
  Webbadressen för ångerrätt blev `{{bolag.angerratt_webb}}`.
- Varje `XXX` blev ett fält (`{{kund.*}}`, `{{anlaggning.*}}`, `{{avtal.*}}`, `{{pris.*}}`).
- Uppsägningstiden 14 dagar blev `{{avtal.uppsagningstid}}`. Fältet skriver själv ut enheten som
  avtalet har, till exempel "14 kalenderdagar" eller "1 månad"; månader räknas aldrig om till dagar.
  Meningen "med 14 kalenderdagars uppsägningstid" blev därför "med en uppsägningstid på …".
  Betalningsvillkoret 20 dagar blev `{{avtal.betalningsvillkor}}`.
- I företagsmallarna blev "Linköpings tingsrätt" `{{bolag.tingsratt}}`, reklamationsadressen
  `{{bolag.epost}}` och "Faktura via bankgiro" `{{avtal.betalningssatt}}`.
- Kryssrutor `☐` blev namngivna kryssrutor `[ ] nyckel: text`. Punktlistor `●` blev `- `.
- Tabeller blev mallens tabellformat (`|| rubrikrad ||`, `| cell | cell |`).

## 2. Ändringar i alla konverterade mallar

1. **Telefon var villkorad (gäller inte längre, se avsnitt 7).** Varje nämnande av bolagets telefon står i
   `{{#om bolag_telefon}}` med en motsvarande text utan telefon i
   `{{#om bolag_utan_telefon}}`. Utan telefon visas ingen tom rad "Telefon:".
   Texter som räknar upp kontaktvägar saknar då ordet telefon:
   - Uppsägning (privat): "Uppsägning kan lämnas skriftligen via e-post eller brev."
     I Kvartspris privat och Timpris privat står hela meningen om uppsägningstid i paret.
   - Uppsägning (företag): "Uppsägning kan lämnas via e-post eller brev." (Rörligt månadspris
     företag: "… via e-post eller brev till {{bolag.kortnamn}} kundservice.")
   - Ångerrätt: "Meddelandet kan lämnas via e-post, brev eller den elektroniska ångerfunktion …"
   - Bolagsblocket i början (och i Rörligt månadspris företag även avsnitt 9.4) finns i två
     versioner, med och utan telefonraden.
2. **Bolagets underskrift är borttagen (ägarbeslut 4).** Raderna "För Gridex El AB",
   organisationsnummer, "Företrädare", "Ort och datum" och "Underskrift" för bolaget ersattes
   av `[[underskrift:bolag]]`. Det visas som "För {bolagets namn} – Utfärdat elektroniskt
   {datum och tid}", utan namn och utan underskrift.
3. **Avtalet ingås när Kunden signerar.** "Avtalet ingås när den sista behöriga parten
   (företrädaren) har undertecknat" blev "Avtalet ingås när Kunden signerar." (i Rörligt
   månadspris företag: "när Kunden har undertecknat avtalet").
4. **Kundens underskrift.** Underskriftslinjerna ("Underskrift: ____", "Ort och datum")
   ersattes av `[[underskrift:kund]]`. Det visar namn, tidpunkt och signeringsmetod, och ett
   maskerat personnummer bara när ett sådant finns. Före signering visas en tom ruta.
5. **Godkännandet av villkoren är en obligatorisk kryssruta** `villkor.accept`. I privat-
   mallarna var det redan en kryssruta. I företagsmallarna var det en mening ("Genom
   undertecknande bekräftar Kunden …"); den blev kryssrutan "Kunden bekräftar genom sin
   företrädare att …".
6. **Fullmaktens giltighet.** "Fullmakten gäller från undertecknandet till dess att uppdraget
   slutförts, dock längst 90 dagar" blev `{{fullmakt.giltighet}}`. Giltigheten väljs när
   fullmakten skapas (lib/customers/poaValidity.ts) och en fast text om 90 dagar kunde
   strida mot den valda giltigheten.
7. **Kampanj är villkorad.** Raderna "Kampanj och rabatt" och "Kampanjperiod" och avsnittet
   om kampanjvillkor (2.1) står i `{{#om kampanj}}`. Utan kampanj visas inga tomma rader.
   Företagskällorna saknade kampanjrader. Ett erbjudande kan ha rabatt oavsett kundtyp, så
   ett företagsavtal kan ha kampanj, och renderingen nekar ett avtal med kampanj om mallen
   saknar `{{#om kampanj}}`. Därför har alla företagsmallar samma kampanjrader och samma
   2.1 Kampanjvillkor som privatmallen för produkten (samordnarens tillägg 2026-12-20;
   **ny text i de konverterade företagsmallarna – granskas av ägaren**).
8. **Avtalstid är villkorad.** Där källan hade "Avtalstid XXX" visar mallen "Tills vidare"
   (`{{#om tillsvidare}}`) eller "{{avtal.bindning_manader}} månader" och avtalets slutdatum
   (`{{#om tidsbestamt}}`). Raden "Avtalets slutdatum" visas bara för tidsbestämda avtal.
   Fastpris och Mixpris Fast visar i stället "Bindningstid" och "Bindningstidens slut", som är den
   sista bundna dagen. Texten om vad som händer sedan är villkorad: ett avtal som förlängs
   automatiskt löper vidare (`{{#om loper_vidare}}`), ett avtal utan automatisk förlängning
   får ingen ny bindningstid (`{{#om upphor_vid_slutdatum}}`). Fortsätter leveransen därefter gäller i
   Fastpris och Mixpris Fast samma prisregel som för ett avtal som förlängs (ägarbeslut F2, 2026-12-22;
   **ny text – granskas av ägaren**).
9. **Frivilliga kunduppgifter är villkorade.** Kundens telefon (`kund_telefon`), avvikande
   fakturaadress (`faktura_avvikande`) och beräknad årsförbrukning (`arsforbrukning`) visas
   bara när de finns. Validering kräver att frivilliga fält står inom sitt villkor.
10. **Ångerrätt är villkorad** (`{{#om angerratt}}`). I privatmallarna gäller villkoret alltid;
    i företagsmallarna bara för enskild firma (se avsnitt 3).
11. **Tidig leveransstart** är kryssrutan `anger.tidig_start` inom `{{#om angerratt}}`.
    Den är frivillig.
12. **Rubrikrad i pristabellen.** "Avtalsvillkor | Överenskommet pris och villkor" är tabellens
    rubrikrad. I textutdraget låg rubriken efter tabellen; ingen text ändrades.
13. **Fel från PDF-utdraget rättade:** "Leveransuppgifte r" blev "Leveransuppgifter", "1– 9"
    blev "1–9", nollbreddstecken togs bort, och meningar som var delade av fetstil slogs ihop.
14. **Avsnittsnumreringen** är kontrollerad. Alla mallar har sammanhängande avsnitt utan
    luckor. Luckor som syntes i textutdraget (till exempel 3.2 i Mixpris Fast privat och 6.2
    i Kvartspris företag) fanns i originalen och berodde på sidbrytningar; inga nummer ändrades
    i de konverterade mallarna utöver nya underavsnitt som anges nedan.
15. **Anläggnings-ID, områdes-ID och elområde är frivilliga** (ägarbeslut 2026-12-20, plan
    §11.1). Raderna står kvar i alla mallar. Saknas värdet skrivs "Uppgiften hämtas från
    nätägaren med stöd av fullmakten." Texten kommer från fältregistret (`fallback` i
    `fields.ts`), så raderna behöver inget `{{#om}}`-villkor och redan publicerade mallar
    fungerar oförändrade. Anläggningsadress med postnummer och ort är kvar som obligatoriska;
    de behövs för att hitta rätt nätägare.
16. **Leveransstart får vara okänd.** Raden finns i alla mallar. När startdatumet inte är känt
    skrivs "Meddelas när leveransen är bekräftad", samma text som i det vanliga avtalet, och
    avtalets slutdatum anger att tiden räknas från leveransstart. Texterna kommer från
    fältregistret (`fallback` i `fields.ts`).

## 3. Ändringar i företagsmallarna

Gäller `kvartspris.business.md`, `rorligt_manadspris.business.md`,
`mixpris_fast.business.md` och `mixpris_forvaltat.business.md` (och de nya
företagsmallarna).

1. **Fullmakt tillagd (ägarbeslut 2).** "1. Avtalsparter" blev "1. Avtalsparter och fullmakt"
   med 1.1 Informationsfullmakt (`fullmakt.information`), 1.2 Fullmakt för uppsägning och
   leverantörsbyte (`fullmakt.byte`) och 1.3 Giltighet och återkallelse
   (`{{fullmakt.giltighet}}`), följt av "Separat godkännande av fullmakt" med
   `[[underskrift:kund]]` och meningen "Datum och tid framgår vid elektronisk signering av
   tillhörande signeringsintyg." Texten är privatmallarnas fullmakt anpassad till företag:
   "Kunden ger genom sin företrädare …", nätavtalet står i Kundens namn, och företrädaren
   bekräftar sin behörighet. Meningen om att fullmakten upphör vid utövad ångerrätt står
   inom `{{#om angerratt}}`.
2. **Ångerrätt för enskild firma (ägarbeslut 3).** Ett avsnitt "Ångerrätt för enskild firma"
   inom `{{#om angerratt}}` i avsnitt 9. Det säger uttryckligen att avsnittet gäller endast
   när Kunden är en enskild firma (enskild näringsidkare) och inte aktiebolag, handelsbolag,
   ekonomiska föreningar eller andra juridiska personer. Innehållet följer privatmallarnas
   ångerrätt (14 dagar, tidig start med proportionell betalning, återbetalning inom 14 dagar,
   ingen brytavgift). Kryssrutan `anger.tidig_start` står under UNDERSKRIFTER inom samma
   villkor. Villkoret `angerratt` sätts av renderingen när kundens organisationsnummer är ett
   personnummer (enskild firma), aldrig av mallen.
3. **Företrädaren (ägarbeslut 2).** Raden "Företrädare" är obligatorisk (`{{kund.foretradare}}`).
   Raden "Personnummer" visas bara när företrädarens personnummer finns
   (`{{#om foretradare_personnummer}}`). Ingen kontroll mot personnummer görs.
4. **Kundens underskriftsblock.** "För Kunden" behåller företagsnamn, organisationsnummer och
   företrädare; "Ort och datum" och underskriftslinjen ersattes av `[[underskrift:kund]]`.
5. **Rubrik.** "GRIDEX EL AB" blev `{{bolag.namn}}` (inte versaler, eftersom namnet kommer från
   bolagets inställningar).
6. **Kvartspris företag (och Timpris företag), särskilt samtycke.** "Namn: … Datum och tid: … Underskrift: …" blev
   `[[underskrift:kund]]` och meningen "Datum och tid framgår vid elektronisk signering av
   tillhörande signeringsintyg." Avslutningen blev "Genom Kundens underskrift och
   {{bolag.kortnamn}} elektroniska utfärdande accepterar parterna avsnitt 1–9 …".
7. **Rubriken UNDERSKRIFTER** står före kryssrutorna i Mixpris-mallarna, så att godkännandet
   och kryssrutorna hör till underskriftsavsnittet.

## 4. Rättade fel i Rörligt månadspris företag

Källan (`Gridex_Ma_nad_b2b`) var ett ifyllt avtal, inte en mall. Rättat:

1. **Kundens företagsnamn** i "Mellan … och …, nedan benämnt Kunden" var hårdkodat. Det blev
   `{{kund.namn}}`. Namnet återges inte någonstans i mallarna eller i den här filen.
2. **Datumet** var hårdkodat på två ställen (rubriken och "Avtalsdatum"). Det blev
   `{{avtal.avtalsdatum}}`.
3. **Beloppen** var hårdkodade: påslaget i 3.3 blev `{{pris.paslag}}` och månadsavgiften i 3.4
   blev `{{pris.manadsavgift}}`. I pristabellen saknade raderna "Fast påslag" och
   "Fast månadsavgift" värden; de fick samma fält.
4. **Årsförbrukningen** var hårdkodad. Den blev `{{anlaggning.arsforbrukning}}` och meningen
   står inom `{{#om arsforbrukning}}`.
5. **Leveransstart** "Snarast möjligt" blev `{{avtal.leveransstart}}`.
6. **Kundtabellen** hade bara rubriker. Den fick fält, och raderna "Postnummer och ort",
   "Anläggningsadress", "Områdes-ID" och "Elområde" lades till (de behövs för
   leverantörsbytet och finns i de andra mallarna; ID och elområde är frivilliga, se
   avsnitt 2 punkt 15).
7. **Namngivna företrädare** för kunden och för bolaget (med namnförtydligande) togs bort.
   Kundens företrädare är `{{kund.foretradare}}`; bolaget har inget namn (ägarbeslut 4).
8. **Telefon** saknades i källan. Bolagsblocket i början och i 9.4 har nu telefonraden inom
   `{{#om bolag_telefon}}`, som i de andra mallarna. Uppsägningstexten har ett par med och
   utan telefon.
9. **Avsnitt 9.3:s numrerade lista** står som numrerade rader (utdraget hade nollbreddstecken efter
   siffrorna).
10. **Sidfoten** sist i dokumentet (bolagets namn, adress, organisationsnummer, e-post och webbplats)
    togs bort; uppgifterna finns i bolagsblocket och i 9.4.
11. **Avtalets ingående (9.5).** Meningen "Genom undertecknande … bekräftar Kunden …" blev
    kryssrutan `villkor.accept`.

## 5. Ändringar i enskilda privatmallar

- **Mixpris Fast och Mixpris Förvaltat:** "Rörlig andel: Återstående" visar nu den beräknade
  andelen: "{{pris.rorlig_andel}} %, återstående …". Andelen räknas som 100 minus den fasta
  eller förvaltade andelen och kan inte anges separat. Rubriken "Fast påslag på rörlig andel"
  stod på två rader i utdraget och är en rad.
- **Mixpris Fast:** de avslutande kryssrutorna är `villkor.accept`, `bekraftelse.fast_andel`
  och `anger.tidig_start`.
- **Mixpris Fast, efter bindningstiden (ägarbeslut 2026-12-20, plan §11.2 punkt 5; privat 5 och
  företag 5.2):** källan sade att hela förbrukningen övergår till Rörligt Månadspris. Nu meddelar
  bolaget 60–90 dagar innan bindningstiden går ut att det tidigare fasta priset inte gäller efter
  den sista bundna dagen. Ett nytt fast elpris för den fasta andelen väljs inte automatiskt utan
  gäller först när bolaget och kunden har kommit överens om det, och ingen ny bindningstid uppstår
  utan kundens godkännande. Faktureringen håller avtalet tills dess.
  Andelarna, påslaget och månadsavgiften ändras inte. Kunden kan avsluta till bindningstidens slut
  och därefter med uppsägningstiden, utan avgift. "Tidsbestämt avtal" och "tillsvidareavtal" blev
  "avtal med bindningstid" och "avtal utan bindningstid" i avsnitt 4 och 5
  (**ändrad text – granskas av ägaren**).
- **Mixpris Förvaltat:** de avslutande kryssrutorna är `villkor.accept`,
  `bekraftelse.forvaltning` och `anger.tidig_start`.
- **Kvartspris:** samtycket är `samtycke.kvartspris` med `[[underskrift:kund]]`.

## 6. Nyskrivna mallar – granskas av ägaren

Texterna nedan är nyskrivna, inte konverterade. Juridiska hänvisningar avser
elmarknadslagen (2026:1281). Mallarna citerar inte paragraferna; listan visar vilka
punkter varje avsnitt ska täcka så att ägaren kan granska dem.

### `fastpris.private.md` – nyskriven text – granskas av ägaren

Bygger på Mixpris Fast privat (avsnitt 1, 6–10) med nya avsnitt 2–5 och 11.

| Avsnitt | Innehåll | Juridisk punkt |
|---|---|---|
| 2. Beställning och pris | Fast elpris, månadsavgift, bindningstid och bindningstidens slut (`tidsbestamt`), kampanjrader och 2.1 Kampanjvillkor (`kampanj`). | Bindningstid och pris anges tydligt före avtalet. |
| 3. Pris, möjligheter, kostnader och risker | 3.1 vad det fasta priset omfattar, 3.2 månadsavgift, 3.3 möjligheter (förutsägbarhet), kostnader och risker (följer inte marknadspriset, ingen kostnadsgräns, brytavgift, ingen garanti). | 12 kap. 23 §: information om möjligheter, kostnader och risker. |
| 4. Pris- och villkorsändringar | Priset ligger fast under bindningstiden; villkorsändring meddelas senast två månader i förväg med rätt att säga upp. | Ändringsmeddelande och uppsägningsrätt. |
| 5. Leverans, bindningstid och förtida upphörande | Bindningstid 12, 24 eller 36 månader eller annan överenskommen tid. 5.1 uppsägning; 5.2 meddelande tidigast 90 och senast 60 dagar innan bindningstiden går ut med det nya fasta priset, avtalet fortsätter automatiskt tills vidare med det nya fasta priset (ett pris som bolaget bestämmer eller bolagets fastprisprodukt för elområdet; ägarbeslut 2026-12-20, plan §11.2 punkt 5), utan ny bindningstid och med rätt att avsluta utan avgift; 5.3 flytt; 5.4 brytavgift. | 12 kap. 11 §: meddelande 60–90 dagar före bindningstidens slut. 12 kap. 8 §: brytavgiften får bara motsvara den direkta ekonomiska förlusten; ingen avgift vid ångerrätt eller utan förlust; redovisning på begäran. |
| 8. Ångerrätt | Som i övriga privatmallar, med återbetalning och prissäkring. | Distansavtal: 14 dagars ångerrätt, tidig start med proportionell betalning. |
| 11. Avtalets ingående och underskrift | `villkor.accept`, `bekraftelse.fast_pris` ("Kunden bekräftar att Kunden tagit del av bindningstiden, det fasta priset och villkoren för förtida upphörande"), `anger.tidig_start`. | Inget samtycke till dynamiskt pris (produkten är inte dynamisk). |

### `fastpris.business.md` – nyskriven text – granskas av ägaren

Avsnitt 1 är företagsmallarnas avsnitt 1 med fullmakt. Avsnitt 2–5 är nya och motsvarar
privatmallen (5.1 leveransstart, 5.2 bindningstid och bindningstidens slut med meddelande 60–90
dagar före och automatisk fortsättning tills vidare med ett nytt fast pris utan ny bindningstid, 5.3 uppsägning,
5.4 ersättning vid förtida upphörande begränsad till den direkta ekonomiska förlust bolaget kan
styrka, 5.5 betalningsansvar). Avsnitt 6–9 följer Mixpris Fast företag. Ångerrätt för enskild
firma inom `{{#om angerratt}}`. Under UNDERSKRIFTER: `villkor.accept`, `bekraftelse.fast_pris`
och `anger.tidig_start`. Juridiska punkter: 12 kap. 23 § (avsnitt 3), 12 kap. 11 § (5.2),
12 kap. 8 § (5.4); ångerrätt bara för enskild firma (ägarbeslut 3).

### `timpris.private.md` – nyskriven text – granskas av ägaren

Kvartspris privat med timpris i stället för kvartspris:

| Avsnitt | Ändring mot Kvartspris privat | Juridisk punkt |
|---|---|---|
| 1.1 Informationsfullmakt | "förutsättningar för timmätning". | |
| 2–3 Pris | Priset gäller per leveranstimme från dagen före-marknaden i Kundens elområde. "När spotpriset fastställs per kvart är timpriset medelvärdet av timmens kvartspriser." | Dagen före-marknaden fastställer priser per kvart; meningen anger hur timpriset bildas. |
| 3.4 Dynamisk prissättning och marknadsrisk | Risker med timpris (priset kan variera kraftigt mellan timmar). | 12 kap. 23 §: möjligheter, kostnader och risker med dynamiskt elpris. |
| 5. Leverans | Leveransen förutsätter timmätning; annars informeras Kunden och kan avstå utan kostnad. | Timpris förutsätter mätning per timme (ägarens krav 2026-12-20). |
| 11. Särskilt samtycke | `samtycke.timpris` (bevis `dynamic_price_consent`) med `[[underskrift:kund]]`. | Uttryckligt samtycke till dynamiskt elpris. |

### `timpris.business.md` – nyskriven text – granskas av ägaren

Kvartspris företag med samma ändringar som privatmallen (timpris per leveranstimme,
medelvärde av kvartspriser, timmätning, samtycke `samtycke.timpris`), plus fullmakt
(ägarbeslut 2) och ångerrätt för enskild firma (ägarbeslut 3).

### `portfoljpris.private.md` – nyskriven text – granskas av ägaren

Ägarens uppdrag 2026-12-20: en mall för avtal där hela förbrukningen prissätts genom den
förvaltade inköpsportföljen (100 % förvaltat, ingen rörlig och ingen fast andel). Produktnyckeln
är `portfoljpris` och namnet är "Portföljpris", samma namn som erbjudandekatalogen, kundportalen
och signeringssidan använder för en portföljprisprodukt. Ett avtal av typen `portfolio`, eller ett
mixavtal, som enligt prissnapshoten är 100 % förvaltat får mallen
(`lib/customer-contracts/documentProduct.ts`).

Mallen bygger på Mixpris Förvaltat privat: samma avsnittsnumrering, fullmakt (1), kryssrutor,
underskriftsblock, ångerrätt (8), reklamation (9) och övriga bestämmelser (10). Skillnaden är att
hela förbrukningen prissätts genom inköpsportföljen. Raderna och texterna om förvaltad andel,
rörlig andel och sammanvägt pris är borttagna, och fälten `pris.forvaltad_andel` och
`pris.rorlig_andel` gäller inte produkten (valideringen nekar dem). Alla priser, avgifter, portföljnamn,
tider och datum är fält: `pris.inkopsportfolj`, `pris.paslag`, `pris.manadsavgift`,
`avtal.leveransstart`, `avtal.bindning_manader`, `avtal.slutdatum`, `avtal.uppsagningstid`,
`avtal.betalningsvillkor`, `pris.kampanj` och `pris.kampanjperiod`. Mallen kan användas både
tills vidare och tidsbestämt (Mixpris Förvaltat privat har bara tills vidare).

Juridiska hänvisningar avser elmarknadslagen (2026:1281, i kraft 2027-01-01) om inget annat anges.

| Avsnitt | Innehåll | Juridisk punkt |
|---|---|---|
| 1. Avtalsparter och fullmakt | Som Mixpris Förvaltat privat. | 12 kap. 14 § 1: elleverantörens namn, adress, telefonnummer och webbplats. Telefonraden visas bara när bolaget har ett nummer (ägarbeslut 6.4); se anmärkningen nedan. |
| 2. Beställning och pris | Produkten, avtalstid (`tillsvidare` eller `tidsbestamt` med månader och slutdatum), leveransstart, inköpsportfölj, "Hela elförbrukningen genom inköpsportföljen", påslag, månadsavgift, kampanjrader och 2.1 Kampanjvillkor (`kampanj`), "Brytavgift: Ingen", betalningsvillkor och uppsägningstid. Priser inklusive moms. | 12 kap. 14 § 2–4, 6 och 8: när avtalet ingås, leveransstart, avtalstid, tjänsten, betalning och uppsägning. Moms: konsumentpriser anges inklusive mervärdesskatt (prisinformationslagen 2004:347); motorn räknar på moms för privatmallar. |
| 3.1–3.3 Förvaltat elpris, förvaltning och beräkning | Spotpriset i Kundens elområde justerat för utfallet av prissäkringar inom den namngivna portföljen. Bolaget beslutar självständigt om prissäkringar inom portföljen (prissäkringsgrad 0–100 %). Utfallet (betalda minus mottagna avräkningsbelopp) fördelas på portföljens förbrukning per elområde och leveransperiod och räknas om till öre/kWh; samma pris för all förbrukning i portföljen inom samma elområde och period. Kunden får ingen äganderätt till prissäkringsinstrumenten och kan inte styra enskilda prissäkringar. | 12 kap. 14 § 4–5: tjänsten och elleverantörens åtagande. Avtalsvillkorslagen (1994:1512) 10 §: villkoren ska vara klara och begripliga; ramen för bolagets beslut (portfölj, 0–100 %, elområde och period) står i avtalet. |
| 3.4 Rörliga inköpskostnader | Som Mixpris Förvaltat privat, men tillkommer på det förvaltade elpriset. Ingen dubbeldebitering. | 12 kap. 14 § 4. |
| 3.5 Elhandelspris per leveransmånad | Förvaltat elpris + rörliga inköpskostnader + påslag, på faktisk förbrukning; fastställs i efterhand; det slutliga priset per period framgår av fakturan. | 12 kap. 26 §: fakturering på uppmätt förbrukning. |
| 3.6 Månadsavgift | Som Mixpris Förvaltat privat. | |
| 3.7 Möjligheter, kostnader och risker | Möjligheter (prissäkring vid olika tidpunkter kan jämna ut prisvariationer), kostnader (allt som ingår), risker: inte ett fast pris, kan bli högre eller lägre än spotpriset, **inget pristak**, ingen garanti för besparingar. | 12 kap. 23 § krävs bara för avtal med dynamiskt elpris eller fast löptid och pris. Portföljpriset är inget av dem, men informationen tas med som god sed eftersom den gör avtalet tydligare. Inget särskilt samtycke enligt 12 kap. 24 §: ett förvaltat månadspris är inte ett dynamiskt elpris. |
| 3.8 Redovisning av utfallet | Fakturan per leveransmånad visar förvaltat elpris, rörliga inköpskostnader, påslag, månadsavgift, rabatter och moms; frågor om beräkningen till kundservice. | Motsvarar Mixpris Förvaltat ("Det slutliga elhandelspriset framgår av Kundens faktura" och fakturans priskomponenter). Mixpris-texten har ingen annan redovisning (till exempel publicerade portföljpriser); ägaren kan lägga till en sådan. |
| 4. Pris- och villkorsändringar | Tills vidare: påslag och månadsavgift får justeras vid dokumenterade kostnadsförändringar, åt båda hållen. Tidsbestämt: påslag och månadsavgift ligger fast under avtalstiden. Spotpris, rörliga kostnader och förvaltningens utfall är inte villkorsändringar. Ändring av påslag, månadsavgift eller villkor meddelas särskilt senast två månader i förväg med ändringen, skälen, villkoren och rätten att säga upp avtalet avgiftsfritt. | 12 kap. 17 §: särskilt meddelande med uppsägningsrätt, skälen vid prisändring, två månader för konsument. Samma två månader som bolagets övriga privatmallar. Avtalsvillkorslagen 11 § med 36 § avtalslagen (oskäliga villkor): mallen ändrar inte påslag eller månadsavgift ensidigt under en avtalad avtalstid. |
| 5.1–5.2 Leveransstart och avtalstid | Tills vidare utan bindningstid, eller tidsbestämt: meddelande tidigast 90 och senast 60 dagar före avtalstidens utgång, övergång till Rörligt Månadspris tills vidare med samma påslag och månadsavgift, ingen ny bindningstid. | 12 kap. 11 §: information 60–90 dagar före avtalstidens slut om tidpunkten och konsekvenserna. 12 kap. 14 § 7: vad som gäller vid förlängning. Övergången följer Mixpris Förvaltat företag och Fastpris; ägaren kan i stället välja fortsatt Portföljpris tills vidare. |
| 5.3 Uppsägning | Uppsägningstid som fält, även under avtalstiden. | 12 kap. 14 § 8. |
| 5.4 Avslut utan brytavgift | "Ingen särskild brytavgift utgår enligt denna produkt" (samma mening som Mixpris Förvaltat), även vid uppsägning före avtalstidens slut; bolaget bär kvarvarande prissäkringar; byte av elleverantör är kostnadsfritt. | 12 kap. 7 § andra stycket: byte kostnadsfritt för konsumenter och små företag. 12 kap. 8 §: avgift för förtida uppsägning får bara tas ut för el till **fast pris**; ett förvaltat portföljpris är inte ett fast pris för kunden. 12 kap. 14 § 9. |
| 6. Mätning, fakturering och betalning | Som Mixpris Förvaltat privat, med det förvaltade elpriset bland fakturans priskomponenter. Slutfaktura inom sex veckor (6.1). | 12 kap. 9 §, 26 §, 28 § (fakturan utan avgift) och 30 § (flera betalningssätt). |
| 7. Överlåtelse av avtal och ansvar | Som Mixpris Förvaltat privat. | 12 kap. 14 § 10. |
| 8. Ångerrätt | Som Mixpris Förvaltat privat (14 dagar, tidig start med proportionell betalning, återbetalning inom 14 dagar, ingen brytavgift eller kostnad för prissäkringar). | Lagen (2005:59) om distansavtal och avtal utanför affärslokaler, 2 kap. 10–15 §§. |
| 9–10. Reklamation, tvist och övrigt | Som Mixpris Förvaltat privat (Energimarknadsbyrån, ARN, www.ei.se). | 12 kap. 14 § 11–12, 12 kap. 18 §. |
| 11. Avtalets ingående och underskrift | `villkor.accept` (med avtalssammanfattningen), `bekraftelse.forvaltning` (obligatorisk, nu även för `portfoljpris`: förvaltning, prissäkring, möjligheter, kostnader och risker, hela förbrukningen genom portföljen, inte fast pris och inget pristak) och `anger.tidig_start` inom `{{#om angerratt}}`. | 12 kap. 15 §: sammanfattningen. Avtalsvillkorslagen 10 §: kunden bekräftar uttryckligen produktens risker. |

### `portfoljpris.business.md` – nyskriven text – granskas av ägaren

Bygger på Mixpris Förvaltat företag på samma sätt som privatmallen: avsnitt 1 med fullmakt
(ägarbeslut 2), 6–9 och "Ångerrätt för enskild firma" inom `{{#om angerratt}}` (ägarbeslut 3) är
oförändrade utom att "portföljens faktiska utfall" blev "inköpsportföljens faktiska utfall" (6.3).
Avsnitt 2–5 motsvarar privatmallen med företagens formuleringar. Priserna anges exklusive moms.

| Avsnitt | Ändring mot Mixpris Förvaltat företag | Juridisk punkt |
|---|---|---|
| 2. Beställning och pris | Inköpsportfölj och "Hela elförbrukningen genom inköpsportföljen" i stället för förvaltad och rörlig andel; raden "Brytavgift: Ingen"; kampanjrader och 2.1 Kampanjvillkor inom `{{#om kampanj}}`, som i Mixpris Förvaltat företag (se avsnitt 2 punkt 7). | 12 kap. 14 § 2–4, 6 och 8. |
| 3. Prisberäkning | Som privatmallen 3.1–3.8 (förvaltat elpris, bolaget beslutar om prissäkringar inom portföljen, ingen äganderätt till prissäkringsinstrumenten, fördelning per elområde och period, rörliga inköpskostnader, pris per leveransmånad på fakturan, möjligheter, kostnader och risker med inget pristak, redovisning). | 12 kap. 23 § som god sed (inte krav för produkten). Avtalslagen 36 §. |
| 4. Pris- och villkorsändringar | Tidsbestämt avtal: påslag och månadsavgift ligger fast. Ändringar meddelas särskilt senast **två månader** i förväg med skäl och rätt att säga upp avgiftsfritt. | 12 kap. 17 § kräver två veckor för andra än konsumenter. Mallen ger två månader som privatmallarna; ägaren kan korta tiden till två veckor. |
| 5.2 Avtalstid | Meddelande tidigast 90 och senast 60 dagar före avtalstidens utgång (Mixpris Förvaltat företag: "inom lagstadgad tidsfrist"), övergång till Rörligt Månadspris tills vidare med samma påslag och månadsavgift, ingen ny bindningstid. | 12 kap. 11 §, 12 kap. 14 § 7. |
| 5.3–5.4 Uppsägning och avslut | Uppsägning även under avtalstiden; "Ingen särskild brytavgift utgår enligt denna produkt", även före avtalstidens slut. | 12 kap. 7–8 §§: kostnadsfritt byte och ingen brytavgift utan fast pris för små företag. Mallen tar inte ut någon avgift av något företag. |
| UNDERSKRIFTER | `villkor.accept` (avsnitt 1–9), `bekraftelse.forvaltning` (obligatorisk; finns inte i Mixpris Förvaltat företag) och `anger.tidig_start` inom `{{#om angerratt}}`. | Ångerrätten för enskild firma är ett ägarbeslut (3); distansavtalslagen gäller bara konsumenter. |

## 7. Lagrättning 2026-12-22 – gäller alla fjorton mallar och ersätter det som sägs ovan

**Sparade bolagsmallar ändras inte av detta.** En mall som ett bolag har publicerat från en äldre
startmall saknar avsnitten nedan. Nya avtal kan inte skickas med den förrän bolagets ägare har hämtat
den nya startmallen, fört in bolagets egna ändringar och publicerat på nytt. Avtalsmallssidan visar
vilka mallar det gäller. Redan skickade avtal påverkas inte.

Paragraferna avser ellagen (1997:857) 9 kap. och, från 2027-01-01, elmarknadslagen (2026:1281) 12 kap.

| Ändring | Lagkrav |
|---|---|
| Bolagets telefon och webbplats är obligatoriska. Villkoren `bolag_telefon` och `bolag_utan_telefon` är borttagna. Ägarbeslut 6.4 om frivillig telefon gäller inte längre, eftersom lagen kräver numret. | 9 kap. 17 § 1; 12 kap. 14 § 1 |
| Varje innehåll som lagen kräver och som inte redan garanteras av ett fält är märkt med en egen rad, `[[avsnitt:nyckel]]`. Raden skrivs aldrig ut. | 9 kap. 17 §; 12 kap. 14 § |
| Pris- och villkorsändring: särskilt meddelande skilt från fakturan, med skäl, villkor, dag och rätt att säga upp utan avgift. Privat två månader, företag två veckor, Portföljpris företag två månader. Texterna om att ändringen framgår av nästkommande faktura är borttagna. | 9 kap. 18 b §; 12 kap. 17 § |
| Fastpris (5.2): avtalet förlängs automatiskt till ett nytt fast elpris eller ett rörligt månadspris enligt bolagets val (ägarbeslut F2, 2026-12-22). Meddelandet lämnas tidigast 90 dagar och senast den tidigaste dagen av två månader och 60 dagar före. Utan meddelande i tid höjs inte priset. Ingen ny bindningstid eller brytavgift utan kundens uttryckliga godkännande. | 9 kap. 15, 17 § 7 och 18 b §§; 12 kap. 11, 14 § 7 och 17 §§ |
| Mixpris Fast (5 och 5.2): samma regel för den fasta andelen. | Som ovan |
| Fastpris och Mixpris Fast utan automatisk förlängning: leveransen avbryts inte om kunden varken har bytt eller sagt upp. Avtalet gäller då tills vidare med samma prisval, besked och rätt att lämna utan avgift som ovan. Ingen ny bindningstid (ägarbeslut F2, 2026-12-22). | 9 kap. 14, 15, 17 § 7 och 18 b §§; 12 kap. 10, 11, 14 § 7 och 17 §§ |
| Övriga avtal som upphör: avtalet säger att leveransen enligt lag fortsätter tills kunden har bytt eller slutat ta ut el. Löftet om övergång till Rörligt Månadspris i Portföljpris och företagens Mixpris Förvaltat, Kvartspris och Timpris är borttaget. | 9 kap. 14 §; 12 kap. 10 § |
| Rabatt: "Ordinarie månadsavgift" blev "Månadsavgift", och efter kampanjperioden gäller "avtalets priser och avgifter utan rabatt". Rabatten ska inte framstå som en prissänkning. | Prisinformationslagen (2004:347) 7 a § |
| Mixpris Fast 3.6: möjligheter, kostnader och risker med den fasta delen. | 9 kap. 23 a §; 12 kap. 23 § |
| Ångerrätt: hur och var ångerfunktionen finns, upp till ett år längre rätt om informationen uteblivit och ångerblanketten som bilaga. Avsnittet tilltalar kunden med "du" så att orden är desamma som på webben och i mejlet. | Distansavtalslagen (2005:59) 2 kap. |
| Ersättning, klagomål, tvistlösning och var information finns. | 9 kap. 17 och 19 §§; 12 kap. 14 och 18 §§; distansavtalslagen 2 kap. 2 § |

**Två saker som kräver systemstöd.** Den exakta meningen "Elpriset efter bindningstiden är antingen ett
nytt fast elpris eller ett rörligt månadspris." i Fastpris är det som databasen söker efter i det signerade
avtalet innan ett fastprisavtal får gå över till rörligt månadspris. Ändra den inte utan att ändra kontrollen.
Mixpris Fast har en egen mening om den fasta andelen och får inte den övergången automatiskt.
