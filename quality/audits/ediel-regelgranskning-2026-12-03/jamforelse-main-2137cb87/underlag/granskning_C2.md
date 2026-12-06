# Område C2 – jämförelse av Gridex OPS main (2137cb87) mot regelmatris v54

Område: Z06 (E/F/G), Z04A (anvisning, Z25-grenar), Z04D/Z10M, Z08H/Z08LK, Z09B, Z09D, Z09E/F/G, Z10 och tillhörande frister. 8 236 rader, en rad per id i `ut_C2.tsv` (kontrollerat: 8 236 unika id, 6 kolumner).

## Metod i korthet

- **Sändning (Gridex skickar Z09B, Z09D start/slut, Z09E, Z09F, Z09G, Z08H, Z08LK, Z03H):** riktiga meddelanden byggdes med produktkoden (befintliga preparer-tester kopierades till en sond utanför repot, `renderProdat`-sond för Z09E/F/G, Z08H/LK och Z03H). Fältmatrisraderna jämfördes maskinellt mot det byggda meddelandet: R-fält ska finnas, UTELÄMNA/D-FALSKT ska saknas.
- **Mottagning (Gridex tar emot Z04A/Z04H/Z04D, Z05H, Z06E/F/G, Z10M):** fältstatus jämfördes mot `lib/ediel/prodat/prodat26AFieldMatrix.ts`, undertypsregler i `prodatSubtypeRequirement.ts` och villkoren i `prodatDependentConditionEngine.ts`. Felbeteendet kördes sedan med `resolveCanonicalRuntimeDecision` på strukturfixturer (`__tests__/helpers/structuralOwnerFixtures.ts`):
  - alla 1 610 kombinationer i fliken *Z06 el fältkombinationer*,
  - 205 av 239 *Z06 fältprover*,
  - 37 Z04D-fältprov (körda med Z04-fixtur eftersom fältreglerna är desamma),
  - riktade Z10M-prov.
- **Befintliga tester:** 18 testfiler i området kördes, 426 tester gröna, bland dem `ediel-at-z09b-z09d-supplier-profile`, `ediel-at-z09f-z09g-supplier-profile`, `ediel-at-z06f/z06g-supplier-component`, `ediel-at-z10m-supplier-acceptance` och `ediel-national-supply-rescission-operation`.
- **Giltighet 2027-…:** raderna prövades mot om koden har datumstyrt stöd.

## (a) Antal per utfall

| Utfall | Antal |
|---|---|
| OK | 4 335 |
| SAKNAS I KODEN | 2 285 |
| EJ PRÖVAD | 962 |
| FEL | 654 |
| FEL MOT BESLUT | 0 |
| AVVIKELSE MOT GRIDEX-KRAV | 0 |
| LUCKA | 0 (inga LUCKA-rader i området) |

Fördelat per säkerhet:

| Säkerhet | OK | SAKNAS I KODEN | FEL | EJ PRÖVAD |
|---|---|---|---|---|
| KÄLLA | 2 561 | 1 892 | 34 | 223 |
| HÄRLEDD | 1 704 | 385 | 620 | 397 |
| PROV | 70 | 5 | – | 144 |
| GRIDEX | – | 2 | – | 196 |
| BESLUT | – | 1 | – | 2 |

De 2 253 SAKNAS-raderna med giltighet från 2027-04-01 dominerar. Av de 654 FEL-raderna är 584 kombinationsrader för Z06F/G. Bakom dem ligger tre rotorsaker, se B1–B3.

## (b) Viktigaste FEL och SAKNAS, per sakfråga

### B1. Ingen egen kodkontroll för 217 och 254, och produktkontrollen körs bara för Z06 (FEL, KÄLLA/HÄRLEDD)

**Källa**

- P 26.A r4 s. 21 och 69 (R-Z06F-X-003): ”Z31 Profiled settlement, meter dependent … Z32 Continuous based settlement”.
- P 26.A r4 s. 22 (P26-R4-10-SAME-METERS, se B5).
- Mottagarens kontroll i Z04A-matrisen: ”Håll produkt ur giltig matris och faktiska F217/F254 ihop”.

**Kodställe**

- `lib/ediel/prodat/prodat26AFieldMatrix.ts:68` (217) och `:77` (254) saknar `allowedValues`.
- `lib/ediel/rulebook/prodatProductScope.ts:79` avbryter för allt utom Z06.

**Visat i sond**

- Mottaget Z04 (L, och därmed Z04A/Z04H/Z04D med samma fältregler) med 217=Z99, 254=Z99, 242=L999Q eller 242=l639q ger **positiv CONTRL och positiv APERAK**.
- Z10M med 217=Z99 ger positiv APERAK (V17-Z10M-32).
- I Z06 avvisas meddelandet, men felet läggs alltid på 242 (ERC 42/A904 242) i stället för på 217 eller 254. Det gäller 264 kombinationsrader (254 fel) och 220 kombinationsrader (217 fel), samt Z06E-raderna för 217/254 i *E fältmatris*.
- Motstridiga upprepade CCI-par (V17-Z04D-FORM-*-DUBBEL) godtas också.

**Berörda rader:** Fält för Z04A/Z25, rader för fält 217/242/254 (12); Z04D/Z10M fält (12); E fältmatris Z06E 217/254 (8); Z04D fältprov (14); P26-R4-04D-OLD-PRODUCT och -WRONG-SETTLEMENT; Z04AZ25-R-METER; V17-Z10M-32; R-Z06F-X-003.

### B2. Mottagen 217=Z02 avvisas i Z06 (FEL, HÄRLEDD)

**Källa:** ”Z02 sänds aldrig i el. Mottagen Z02 avvisas inte (P 26.A Bil. 4 s. 123; §1.7 s. 10)”. P26.A s. 8: ”mätmetod ’tim’ utgått efter den 1 januari 2025 (kod Z02)”.

**Kodställe:** `lib/ediel/rulebook/prodatProductScope.ts:57`. `compatibleContext` tillåter bara Z04, och Z01/Z04 för L917.

**Visat i sond:** Z06F/G med 217=Z02 och en annars förenlig produkt och avräkning ger negativ APERAK 42/242. Det gäller 30 kombinationsrader med facit ”OTILLÅTEN VID SÄNDNING · AVVISAS INTE VID MOTTAGNING”, samt V16-Z06F/G-TUPPEL-*-Z02-*.

### B3. Övriga avvikelser i Z06-kontrollen (FEL, HÄRLEDD)

- **Gemener godtas.** `l641q` normaliseras med `toUpperCase` före kontroll (`prodatProductScope.ts:106`). Källfacit: ”Avvisa egen förekomst”. Gäller V16-Z06F/G-FORM-242-GEMEN.
- **Extra innehåll i 1131 avvisas.** `CAV+:X::L641Q` ger negativ APERAK 42/242, men källfacit säger att extra X-innehåll inte ensamt får ge negativ APERAK. Gäller V16-*-FORM-242-X-1131.
- **L654Q saknar startdatum.** Produktlistan i `lib/ediel/prodat/prodatMeterChangeFacts.ts:3` är odaterad, så L654Q godtas även före 2026-10-01. Gäller P26-R4-Z06-F242-L654Q och V16-*-DATUM-L654Q-DAGEN-FORE. Felet saknar praktisk betydelse efter 2026-10-01.
- **Produktkod i 7111 avvisas med CONTRL, inte APERAK.** 'L639Q' i 7111 ger negativ CONTRL (UNSM-längd, an..3) i stället för matrisens APERAK ERC 41/242. 70 kombinationsrader är satta som FEL, men det är troligen en **matrisfråga**: syntaxfel ska enligt T 24.A gå före applikationskontroll, så koden följer sannolikt källan.

### B4. Z09B: månadsspärren saknar undantag (FEL, KÄLLA/HÄRLEDD)

**Kodställe:** `supabase/migrations/20260930200545_ediel_brp_change_source_origination.sql:226`. Källan håller Z09B med `one_calendar_month_notice_boundary` när now() > effective_at − 1 månad. Parametern `notice` är alltid `true` (default i alla anrop, även i senare omslag 20260930211156 och 20260930230653).

**Källa**

- NEMHB 26B s. 103: ”…efter mottagen Z04 (L/LK/A/D), skicka Z09B på samma datum som övriga anläggningar”.
- H s. 95: ”Z09B med leveransstartdagen som giltighetsdatum när Z04D har mottagits”.

**Följd:** grenarna Z09B-LATE-Z04-STARTS-BEFORE/-AFTER, Z09B-LATE-COMMON-QUALIFICATION, Z09B-Z04D-PRODUCTION-BRP och Z09B-K-F216-HIST kan inte sändas.

**Dessutom:** kravet att ett ordinarie övertagande börjar första dagen i en kalendermånad kontrolleras inte (Z09B-NORMAL-STATUTORY-TIME). Fristkatalogen `lib/ediel/rulebook/deadlinePolicy.ts:123` och SQL-spärren är två separata implementationer.

### B5. Z10M-mottagning (FEL, KÄLLA)

- **216 kl 06:00 godtas.** Källa P 26.A r4 bilaga 1 s. 112: ”Där ska alltid stå kl 00:00 … på elmarkanden”. Ger positiv APERAK; ingen tidskontroll finns (`lib/ediel/prodat/prodatDateValidation.ts`). Gäller P26-R4-10-ELECTRIC-WRONG-TIME och -SVAR samt V17-Z10M-20.
- **Lika mätarnummer godtas.** Källa P 26.A s. 22: ”Z10: fält 224 får ej ha samma värde som fält 225”. RFF+MG lika med RFF+Z02 ger positiv APERAK; ERC 42/224 saknas. Gäller P26-R4-10-SAME-METERS och V17-Z10M-36.
- **OK i samma sond:** saknat 216, 223, 508 eller 217 ger 41, och fel 223 eller 508=0 ger 42.
- **Motsägelse i matrisen:** raden P26-R4-10-NO-OLD-METER har regeltext ”negativ APERAK ERC 41/225”, men kolumnen ”Förväntat källutfall” säger att 225 är grått och ska ge positiv APERAK. Koden ger 41/225 och är satt OK mot regeltexten.

### B6. Frister för Gridex egna sändningar finns bara som katalogdata (SAKNAS I KODEN)

**Källa**

- Z08H: ”En hävning kan skickas senast det datum som den avser” (H s. 46).
- Z09F/G: ”Varken Z09F eller Z09G får innehålla retroaktiv tidpunkt” (H s. 104–105).

**Kodställe:** fristerna finns i `lib/ediel/rulebook/deadlinePolicy.ts:121` (Z08H), `:124` (Z09D) och `:126–127` (Z09F/G). `evaluateCanonicalEdielActionDeadline` (deadlinePolicy.ts:339) använder dem inte. Ingen spärr hittades i sändkällorna (supply rescission, production contract, metering method), varken i SQL eller TS.

**Berörda rader:** Z08-H-SEND-DATE, Z08-H-AUTHORITY, R-Z08H-X-001, V21-Z08-K05 och -SVAR, R-Z09D-X-002/003, V24-TID-08, V22-TID-25, V25-Z09FG-K02-SVAR.

### B7. Fristkatalogen förenklar Z04A och Z04D (FEL/SAKNAS, KÄLLA)

**Kodställe:** `deadlinePolicy.ts:97` har en gemensam regel −3..+3 för Z04D.

- **Z04D, nyanslutning och inflytt:** källan anger dag +1..+3, ”tidigast dagen efter leveransstart men senast tre dagar efter”. FEL för Z04D-NEW-CONNECTION och Z04D-MOVE-IN.
- **Z04D, tre dagar efter första inmatning:** saknas i katalogen (Z04D-RECEIVE-FIRST-FEED-FORMAL).
- **Z04A:** `deadlinePolicy.ts:93` saknar EIFS 11:12-ankaret ”inom tre kalenderdagar efter att nätföretaget fått kännedom”. FEL för Z04A-SEND-TIME.

### B8. 27.A och datumstyrda 2027-regler (SAKNAS I KODEN)

- **27.A från 2027-04-01:** `lib/ediel/rulebook/guideRegistry.ts:129` har bara PRODAT 26-A med effectiveTo null. `prodatRulebook.ts:61–63` är låst till E2SE6A/26.A. E2SE7A finns inte i lib/ediel. Därför saknas alla 2 253 rader med giltighet från 2027-04-01, inklusive BESLUT-raden Z04A-P27-ACK (F-011: ERC 42/A904 260).
- **Från 2027-07-01:** sistahandsleverantör, ny Z04A-roll och F260-kontroll saknas (inga träffar på sistahand/last resort).
- **24 timmar för Z04L från 2026-12-31/2027-01-01:** saknas. Katalogen har bara tre dagar (`deadlinePolicy.ts:103`).

### Sändning OK (sammanfattning)

Byggda meddelanden stämmer med alla R- och UTELÄMNA-rader i fältmatriserna för Z09B, Z09D start/slut, Z09E (dödsfall), Z09F, Z09G, Z08H och Z08LK, totalt 1 136 rader.

- **Z09B:** BGM+Z09+…+9+AB, CCI++Z13/CAV+Z27, DTM+157/203, NAD+Z02 och RFF+Z05/LI. NAD+UD/IV, 217 och 210/211 saknas som de ska.
- **Z09D:** DTM+92 eller DTM+93 och Z70, utan 216 och UD.
- **Z09F/G:** E64 med Z04, E32 med Z03.
- **Z09E:** NAD+UD och CCI++Z17/CAV+Z41.
- **Z08H:** Z25 och DTM+93, inget CCI++Z25.

Z03H (bilateral Z25): 99 rader OK. Fyra rader (217 och 261) är EJ PRÖVAD.

## (c) Hårdkodning och dubbletter

- **Version.** 26.A/E2SE6A står på flera ställen: `lib/ediel/rulebook/prodatRulebook.ts:41,43,61,63`, `lib/ediel/rulebook/versionSelector.ts:45,61`, `lib/ediel/prodat/registry.ts` (prodatMessageTypeToken) och `lib/ediel/rulebook/guideRegistry.ts:129ff`. Det finns ingen gemensam datumstyrd versionsregel som all kod anropar, vilket är orsaken till B8.
- **Produktkunskap på flera ställen.**
  - Listan finns i `lib/ediel/prodat/prodatMeterChangeFacts.ts:3` (re-exporteras till prodatProductScope).
  - En separat katalog med L654Q ”Ny hösten 2026” finns i `lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue.ts:62`.
  - Kombinationsregeln står inline i `lib/ediel/rulebook/prodatProductScope.ts:57–58` (L917 → Z01/Z04/Z31, övriga → Z04/Z32).
  - 217 och 254 saknar kodlista i `prodat26AFieldMatrix.ts:68,77`.
- **Transaktionsorsaker och subtyper.** Registret `lib/ediel/rulebook/prodatSubtypeRegistry.ts:47–70` är huvudkällan, men mappningar står också inline i:
  - `lib/ediel/rulebook/prodatGasApplicabilityPolicy.ts:92` (`{L:'Z22',…}`)
  - `lib/ediel/prodat/prodatGasReportingIdentity.ts:31`
  - `lib/inbound-mail/assignedSupplyBirthProfile.ts:24` (`'Z26'`, `'Z70'`)
  - `lib/ediel/core/runtimeDecision.ts:560,932,960` (`['A','D','H','Z25','Z26','Z70']`)
  - `lib/ediel/intent/renderers/lifeEvent.ts:20` (`{E:'E34',F:'E64',G:'E32'}` samt mätmetod `'Z04'`/`'Z03'`)
  - `lib/ediel/intent/renderers/supplyRescission.ts` (`reasonForTransaction:'Z25'`).
- **Fältstatus i fyra lager.** Huvudmatrisen `prodat26AFieldMatrix.ts`, undertypsöverlägget `prodatSubtypeRequirement.ts:19–50`, villkorsmotorn `prodatDependentConditionEngine.ts:186–232` och DB-projektionen `supabase/migrations/20260530190000_import_prodat_26a_field_matrix.sql`.
- **Frister på två ställen.** Katalogen `lib/ediel/rulebook/deadlinePolicy.ts:91–135` och BRP-månadsspärren i SQL (`…200545…sql:226`). De är inkonsekventa (B4), och katalogen används inte för sändspärr (B6).
- **BPI som literal.** '23-DDQ-PRODAT' står direkt i flöden, t.ex. `lib/ediel/flows/prodatSupplyRescission.ts:13`, `prodatCustomerLifeEvent.ts`, `prodatRequestedChange.ts` och `core/receivedZ04HAddressAvailability.ts`, trots att `prodatApplicationReference.ts` finns.
- **Latent felmappning i Z08.**
  - `lib/ediel/prodat/builders/profileRenderer.ts:293` skriver `CCI++Z25` (fält 324, streck i Z08) när `contractClosureReason` är satt. Ingen nuvarande renderare sätter värdet.
  - `prodatRuntimeProfileRegistry.ts:68` kräver `contractClosureReason` för Z08 via `validateProdatProfile` (`lib/ediel/prodat/profiles.ts:68`), men funktionen anropas aldrig (död kod).

## (d) EJ PRÖVAD och varför (962)

| Grupp | Antal | Varför |
|---|---|---|
| Krav från kodflikar (233) och GRIDEX-rader (196) | 429 | Gridex interna design- och bevakningskrav (källkedja, scope, ACK-korrelation, timer). Inte Ediel-regler och inte prövade här. |
| PROV-rader | 144 | Provad regel ligger i fältkatalogen (område B1) eller är ett lokalt mutationsprov som inte kördes. Där provad regel finns i C2 har utfallet kopierats. |
| Källbeslut för Z08H/Z09B/Z09D/Z09FG/E | ca 110 | Beskriver nätets mottagningskontroll av meddelanden som Gridex sänder. Gridex byggsida är prövad i fältmatrisraderna; APERAK-hantering hör till område E. |
| Svenska processer, svensk elprocess, marknadsflöden, EIFS, processkartor, flöden | ca 200 | Lag- och processregler (ansvar, information, eSett/BRP-ordning, sistahand 2026) utan en enskild kodpunkt. |
| Z04A/Z25-mottagning (fältkontroller, samband, källbeslut) och Z04D-prov som kräver kapabilitet | ca 75 | Kräver kvalificerad bilateral eller laglig kapabilitet (`runtimeDecision.ts:932`, RPC) som inte kunde återskapas i sond. |
| TGT/AGT-testdata och tryckta exempel | ca 60 | Kräver officiell provkörning. |
| Z10M villkor för 242/254 | 27 | Beror på mätarbytesfakta (meterChange) som inte byggdes i sond. |
| Z06 fältprover | 34 | Flera LIN eller förekomster, eller bara sändfacit för nätet. |

Två BESLUT-rader är EJ PRÖVAD:

- **Z04A-BILAT-CLARIFICATION (F-041).** Koden modellerar laggrund (`immutable-regulated-supply-ground-v1`) skilt från bilateral profil, i enlighet med beslutet. Utan grund går Z04A till manuell granskning (`__tests__/ediel-at-z04a-z04d-supplier-contract.test.ts`), inte till avvisning. Beslutets avvisningsdel hänger ihop med F-011, som gäller från 2027-04-01.
- **Z09F-G-K-UNDO-F-PAST (F-025).** Ingen spärr mot retroaktiv tidpunkt hittades, men SQL-källkedjan för mätmetodsbyte spårades inte fullt.

Sonder och indata ligger i JMF-katalogen under `C2probe/`. Repot och worktreen är oförändrade.
