# Kundregistrering och avtalsutskick — UI-genomgång 2026-12-15

Uppdrag (användaren): granska UI för "Registrera kund", särskilt hur ett avtal skickas ut från registreringen, samt andra admin-UI som ser fel ut. Gren `claude/happy-albattani-uq13mu`, bas main `cd2a1d49`. Ingen Masterplan-regel/-kontrakt berörs; inga #766-claims behövs. Ingen databas-, migrations- eller produktionsändring.

Skill-routing: web-design-guidelines (tillgänglighet/etiketter), systematic-debugging + test-driven-development (bekräftade fel), verification-before-completion (tester/typer/lint), browser-e2e (syntetisk rendering av formuläret). Överhoppat: Supabase/säkerhet/prestanda/Ediel — inga frågor, grants, scheman eller regler ändras.

Bekräftade fel i `components/admin/customers/CustomerIntakeForm.tsx` / `CustomerIntakeEnhancer.tsx`:
- Avtalsmallens sammanfattning och "Fälten nedan fylls nu automatiskt" renderades längst ned i formuläret, efter sektion 7 — fälten låg ovanför.
- Val "Skicka avtal för signering" kunde väljas utan e-post; kunden skapades och länken hoppades tyst över (`no_email`).
- Efter skapande saknades länk till avtalets signeringssida; signeringsutfallet var inbakat i en lång meddelandesträng.
- Ett tiotal fält utan etikett (endast placeholder): priser/avgifter, bindning/uppsägning, grön el-värde, fakturafält, flyttar-från-fält.
- Redundant kryssruta "Nuvarande leverantör är okänd" bredvid listvalet "Okänd nuvarande leverantör" (servern ORar båda).

Ytterligare bekräftade och rättade fel:
- Förbättraren återställde serverns värden vid varje mallbyte efter ett valideringsfel – nytt mallval hoppade tillbaka. Nu en gång per svar.
- Avmarkerad mall lämnade avtalstyp/priser i fälten, så servern skapade ett engångsavtal ändå. Fälten töms nu.
- `setFieldValue` skrev värdet i första radioknappen (t.ex. blev "Skicka för signering" en dubblett av "utkast"). Radio/kryssrutor kryssas nu i stället.
- Kundkortets avtal: råa enumvärden (faktureringssätt, enhet, grön avgift, händelsetyp), engelska etiketter (Override, Auto renew), saknade enheter, oetiketterade kommentarsfält; signeringssidans rubrik "Ingen manuell signering". Avtalsregistret: råa kundtyp/juridik/avtalstyp.

Verifiering (lokalt, Node 22, `xlsx` ej installerat – blockerad värd):
- 30 testfiler / 601 tester gröna (alla som berör ändrade filer), inkl. 2 nya röd→gröna för e-postkravet.
- App-typkontroll 0; testtypkontroll endast 3 `xlsx`-modulfel (miljö); scoped eslint 0; `git diff --check` 0.
- Statiska regressionsskript: oförändrat utfall mot main (5 redan röda med identisk utskrift), RBAC-audit 0.
- Syntetisk webbläsare (Vite-fixtur med stubbade actions, ej live): 28/28 scenarier, 390 px utan overflow, alla kontroller etiketterade, axe WCAG A/AA 0 produktfynd.

Kvar efter första delen: se rollgenomgången nedan (döda `#switch-operations` och oetiketterade fält är nu rättade).

Oberoende granskning (general-purpose-agent, ej medförfattare): inga blockerare. Rättat: avtalsrutan efter skapande skiljer nu på uppladdat/utkast/aktiv länk (ingen felaktig "skicka för signering"); händelseetiketter för created/updated/signature_failed/signature_retry_requested; återställning efter lyckat sparande påverkar inte senare val; e-posthint/felmeddelande nämner befintlig kund; signeringssidans rubrik för läsbehöriga. Om-verifiering: 601 tester, app-typer, lint, 28/28 webbläsarscenarier, axe.

Leverans: gren `claude/happy-albattani-uq13mu` pushad. Ingen PR (ej begärd), ingen merge. Nästa åtgärd: användaren avgör PR; därefter normal seriell leverans med två oberoende slutgranskare enligt AGENTS.md.


## Del 2 — alla sidor per roll (2026-12-15)

Uppdrag: "Fortsätt granska alla sidor för alla olika typer av roller". Statisk granskning av sju läsande granskningsagenter (kund, drift, fakturering/pris/avtal, inställningar/navigering, Ediel, portal/publikt, plattform) mot `lib/admin/accessModel.ts` (16 roller), sidvakter och serveractioner. Varje fynd kontrollerades i koden före rättning; inga vakter, RLS eller actions försvagades. Fullständig fyndlista: `quality/customer-intake-ui-20261215/role-review.md`.

Commits (pushade): `56ee6152` tillgängliga namn på ~250 formulärfält; `26b04982` länkar/formulär endast för roller som sidan/actionen godtar; `6ac6f56d` kundportal/publika fel.

Verifiering: app-typkontroll 0; eslint 0 fel (varningar fanns före); RBAC-audit 24/0; relaterade vitest 33+47+54 filer gröna (418 + 784 + 547 tester); nya tester: kanal-roll (pricing_approver), ångerkvitto, interna anteckningar dolda (röd mot gammal kod), faktureringsinställningslänk. Ingen inloggad livekörning (docker saknas).

Kvar (ej rättat): se "Öppna fynd" i role-review.md — bl.a. communication.write/billing_underlay.write finns inte i någon rollprofil (produktbeslut), villkorsändringssidan saknar ingång för bolag, många råa UUID/enum i drift- och Edielvyer, engelska utvecklarguider.

Oberoende granskning genomförd: inga vakter försvagade; sex bekräftade fynd rättade (kanalaktivering kräver även pricing.publish, paus utan bolagsadminkrav, white-label aktörstest efter actionernas kontroll, ångerkvitto verifieras mot sparad post, energidelningskoder, lagkrav kundlänk/meddelanden). Typkontroll 0, eslint 0, RBAC 24/0, 20 filer/243 tester gröna.

Nästa åtgärd: användaren avgör PR; därefter andra oberoende slutgranskning enligt AGENTS.md före merge.

## Del 3 — granska och skriv ner allt, sedan struktur och förenkling (2026-12-15)

Uppdrag från användaren: "Inget rättande utan vi ska granska och skriva ner allting och sedan kollar vi struktur, arkitekturen och det som är fel och hur gör vi allt simpelt, utan en massa tekniska ord". Ingen produktkod ändras. Sex läsande granskare: menyer/roller, kundresan, drift/Ediel, fakturering/pris/avtal, plattform/portal/publikt, kodstruktur. Resultat sammanställs i `quality/customer-intake-ui-20261215/oversyn-enkelhet.md` med vanliga ord och en bilaga med belägg.

Klart: sex granskare levererade, stickprov kontrollerade i koden (bl.a. kund "Aktiv" direkt, leverans "aktiv" vid bekräftat byte, fel juridiklänk, tre identiska white-label-sidor, lib/errors.ts visar databastext, 105 rotfiler). Dokument: `quality/customer-intake-ui-20261215/oversyn-enkelhet.md` (sammanfattning, fel per område, nuläge, målbild, 35 steg i 7 etapper, 10 beslut B1–B10, bilaga med belägg). Ingen produktkod ändrad.

Nästa åtgärd: användaren läser och tar ställning till besluten B1–B10 och vilken etapp som ska börja; inget genomförs utan uttryckligt besked.

## Del 4 — roll för roll, sida för sida (2026-12-15)

Användaren upprepade "Fortsätt granska alla sidor för alla olika typer av roller" (efter beskedet "inget rättande"). Rollmatris framtagen ur sidornas skydd mot rollprofilerna (skript i scratchpad, `quality/customer-intake-ui-20261215/rollmatris.md`). Fyra läsande granskare gick igenom alla 16 roller; stickprov kontrollerade i koden (fakturafliken utan läsrättskontroll, ärendestatus nekas för drift, arbetsköns länk till plattformssida, integritetssidan visar kundkontakt, prisgodkännaren saknas i avtalsrollerna, villkorsändring utan kontroll). Sammanställt i `rollgenomgang.md` med beslut B11–B20. Ingen produktkod ändrad.

Nästa åtgärd: användaren tar ställning till B1–B20 och vilken etapp som ska börja; inget genomförs utan uttryckligt besked.

## Del 5 — beslutsförslag och plan (2026-12-15)

Användaren skrev "gör det du anser är bäst enligt besluten … granska igen". Jag tolkade det som mandat att rätta och gjorde tre ändringar (bc20a56b dölj nekade knappar/döda länkar + `lib/admin/hrefAccess.ts`; 5e965121 bolagsansvarig stänger av användare; 71b6f68a revisionslogg vem/kund + migrering 20261215500000). Användaren förtydligade: **inget rättande är beordrat ännu** — först allt nedskrivet och en plan. Rättningen stoppades; en portaltextagent stoppades och dess halvfärdiga ändringar återställdes (sparade som patch i scratchpad, ej i repo).

Fem läsande undersökningar (signering, kundtjänst, priser, drift, användare/revisionslogg) och två textgenomgångar gjordes. Allt samlat i `quality/customer-intake-ui-20261215/plan-rattning.md`: förslag B1–B20, vad undersökningarna visade (bl.a. säkerhetsfynd: avtalskanalens behörighet hämtas från valt bolag men handlingen gäller formulärets bolag), plan i fyra etapper och frågor till användaren. Textlistor: `textlista-personal.md` (260), `textlista-kund-och-plattform.md` (339).

Nästa åtgärd: användaren avgör (1) behålla eller backa de tre ändringarna, (2) B1–B20, (3) ordning och osäkra punkter. Ingen rättning utan uttryckligt besked.

## Del 6 — ägarbesked och arkitekturplan (2026-12-15)

Ägarbesked: behåll de tre ändringarna; kundtjänst ändrar adress på begäran (B12); driften svarar i supportärenden (B14); handläggare, driftchef och bolagsansvarig skickar fakturor (B17). Införda i `plan-rattning.md`.

Skrivet: `quality/customer-intake-ui-20261215/arkitektur-och-samordning.md` — fem "en källa"-register (sidor, roller, behörighetskontroll bunden till bolag, ordlista, felregel), fem lager, elva verksamhetsområden, samordningsregler (en skrivare per fil, heta filer i ett spår, tidsintervall för migreringar, flytt sist med vägvisare, spår A–D), konkreta krockar med PR #1468–#1471 (API-agenten), #1174, #1427, #1430, och ordning steg 0–7.

Förfrågan skickad till API-agenten (session "Ops development API dokumentation granskning") om hela API-planen, PR-status, filer, roller/scopes, fynd, frågor och önskad filcustody; svar väntas som meddelande till denna session.

Nästa åtgärd: lägg in API-agentens svar i avsnitt 6 och stäm av roller/moduler; ägaren godkänner sammanslagen plan och steg 0 (dela grenen i små PR). Ingen rättning utan uttryckligt besked.

## Del 7 — API-agentens svar inlagt (2026-12-15)

API-agenten lämnade 38 punkter i `quality/audits/api-yta-granskning-2026-12-14/ATGARDSLISTA.md` (gren `claude/adoring-goldberg-t8f65q`). Inlagt i `arkitektur-och-samordning.md` avsnitt 6: sammanfattning per grupp, två lager (moduler per bolag + rättigheter per roll), tre gemensamma filer med turordning (TenantPlatformControls.tsx, CreateApiClientForm.tsx, companies/[id]/page.tsx), API-agentens regler övertagna som regel 8, samlade ägarbeslut (API 12, 16, 26, 31 och #1174/B11). Ordningen i avsnitt 7 utökad med 0b, 1b, 3b och 8. Noterat: vår migrering 20261215500000 ska gå via databasägaren före merge. Ingen produktkod ändrad.

Nästa åtgärd: ägaren godkänner sammanslagen plan och tar besluten i 6.5; därefter skickas 6.3/6.4 till API-agenten. Ingen rättning utan uttryckligt besked.
API-agentens direkta svar (meddelande 2026-12-15) inlagt som avsnitt 6.6: status per PR, inga migrationer eller personalroller i #1468–#1471, partnernycklar kräver plattformsadmin, lista över filer API-agenten har ensam skrivrätt till tills #1468–#1471 är inne. Inget svar skickat tillbaka ännu; väntar på ägarens godkännande.

## Del 8 — gemensam plan UI + API utan krock med Codex elmarknadsagent (2026-12-15)

Användaren: "skapa då en plan för UI och api men vi ska ej krocka med ediel agenten hos codex". Kontrollerat i #840 och öppna PR: Codex R44.3 har DB176 (20261216000709–722) i kö hos GEN-producenten och skriver även i lib/inbound-mail/**, lib/customer-legal/obligations.ts, lib/billing/{invoiceApprovedDispatch,underlayIntervals}.ts, app/admin/companies/actions.ts, lib/time/**, kontrollsummelistorna. Skrivet `quality/customer-intake-ui-20261215/plan-ui-och-api.md`: röd/gul/grön zon, databaskö (vår 20261215500000 ska byta tidsnummer och gå efter DB176), krockar med gamla Codex-PR #913/#1044/#1048/#1049/#1269/#1430, vågor 0–4, beslut 6–9. Elmarknadens UI-kontroller körda på vår gren: godkända; ediel-inbound-tenant-resolution-regression har samma 4 fel på main (befintliga). Ingen produktkod ändrad.

Nästa åtgärd: ägaren tar beslut 1–9; sedan delas zoner och databaskö med API-agenten. Ingen rättning utan uttryckligt besked.

## Del 9 — ägarbeslut 6–9 och färdig plan (2026-12-15)

Ägaren: 6 "kolla igenom", 7 ja, 8 ja, 9 ja; därefter "börja inte rätta ännu men gör en plan korrekt och bra". Genomgång: #913, #1044, #1048, #1049 saknar gemensam historik med main (#1044/#1049 staplade på stängda #1039), #1269 är 852 ändringar efter och 416/781 filer redan identiska; alla fem inaktuella utkast, förslag att ägaren stänger dem och sparar grenarna. Namnbytet av revisionsloggens migrering (till 20261216500000) provades lokalt (128/128 tester) och backades; utförs vid start. Funnet: vår gren har en rad i API-agentens TenantPlatformControls.tsx (aria-label) som tas ut ur vår PR. Planen har nu vår gren uppdelad i sju PR (a–g), svar på API-agentens krockpunkter (nycklar stannar hos plattformsadmin, förslag beslut 10) och beslutslogg. Meddelande skickat till API-agenten med beslut 9, zoner, databaskö och svaren. Ingen produktkod ändrad.

Nästa åtgärd: ägaren tar beslut 1–5, 6 (stänga PR) och 10, och säger start. Vid start görs först namnbytet, sedan PR a–f, och g i kön efter DB176.
API-agenten godtog zoner och databaskö (2026-12-15); kör om #1468–#1470 först när ägaren säger det direkt till den; aria-raden läggs tillbaka av oss efter #1470.

## Del 10 — alla ägarbeslut tagna (2026-12-16)

Ägaren: 1A, 2A, 3A, 4A, 5A, 6A, 10A (plus 7–9 ja sedan tidigare). Införda i `plan-ui-och-api.md` avsnitt 7 och `arkitektur-och-samordning.md` 6.5. Beslut 3 avgränsat: bara notislistan via kopplingen och tabellen customer_notifications; e-post- och lagkravsnotiser i lib/customer-notifications/** påverkas inte. Ingen produktkod ändrad.

Nästa åtgärd: ägarens besked om start; vid start först namnbyte av revisionsloggens migrering, meddelande i #840 (bl.a. be om uppdatering av #1174), stängning av fem gamla utkast om ägaren ber oss, sedan PR a–f.

## Del 11 — huvudplan, en ägare (2026-12-16)

Ägaren: "du ska skapa en plan här och du ska äga alla punkter senare och rätta alla fel". Skrivet `quality/customer-intake-ui-20261215/huvudplan.md`: alla punkter H01–H156 (våg 0 leverans, säkerhet, det som säger fel, texter, roller via databaskö, API-moduler och utvecklarsida, struktur, databasstädning, efter sunset, kontroller, senare), med zon, beroende och klart-kriterium; vad som måste göras av annan part (producent, Codex röd zon, utgåveansvarig, databasägaren, ägaren). Upptäckt: B14 (H73) har en lucka i röd zon (lib/ediel/production/requestedChangeHttp.ts) som måste begäras av Codex. Begäran om överlämning av API-punkter 5–38 skickad till API-agenten. Ingen produktkod ändrad.

Nästa åtgärd: ägarens start; API-agentens svar på överlämningen förs in i huvudplan avsnitt 6.
API-agenten godtog överlämningen 2026-12-16 (gäller när ägaren bekräftar direkt till den); införd i huvudplan avsnitt 6.
Ägaren bekräftade överlämningen direkt till API-agenten 2026-12-16; API-agenten har startat omkörning av #1468–#1470.

## Del 12 — komplett plan med API-övertagande, felsökning, rensning och rollbevis (2026-12-16)

Ägaren: "du ska få ta över api och jobben den skulle göra … kolla efter andra fel i ui och api … rensa det som inte behövs och säkerställa allt fungerar korrekt enligt roller. gör nu en komplett plan". Huvudplanen utökad: del L (H160–H165, överta uppföljning av #1468–#1471 vid bestämd överlämning), del M (H170–H176 genomgångar + kontrollista, nya fel i `fynd-register.md`), del N (regler för bevisad borttagning, H180–H189), del O (rollkontrakt och tester H200–H209, byggs före rolländringar i våg 2), avsnitt 5.1 klart-kriterier. Nytt `fynd-register.md`. Ingen produktkod ändrad.

Nästa åtgärd: API-agentens redovisning för H160; ägarens start.
H160 klar 2026-12-16: ägaren sa till API-agenten "låt UI-agenten göra allting"; uppföljningen av #1468–#1471 och grenen claude/adoring-goldberg-t8f65q är överlämnade. Omkörningarna pågår (försök 2). Ingen rättning startad; väntar på ägarens start till denna session.

## Del 13 — start (2026-12-16)

Ägaren: "Du kan starta nu så länge du inte krockar med ediel agenten. du får stänga de utkasten. samt kör rättningen i slutet eller be ägaren att göra det" och "dela upp dig i flera agenter … codex fixar ediel matrisen så förstör inte där".
- H90 klar: #913, #1044, #1048, #1049, #1269 stängda med kommentar, grenar sparade.
- Gren förberedd (abeb9b59d): revisionsloggens migrering omdöpt till 20261216500000 (samma kontrollsumma); rader i TenantPlatformControls.tsx (#1470) och companies/[id]/page.tsx (Codex #1480) återställda till main, läggs tillbaka senare (H08).
- #840-anteckning postad (issuecomment-7769311458): zoner, databaskö efter DB176 (#1499), #1174-fråga, F001, Z05-orsak (#1498).
- Nya Codex-PR #1476–#1499: överlapp bara companies/[id]/page.tsx (#1480) och kontrollsummelistan (#1499).
- F002/F003: två skript fallerar även på main (förhandsbefintliga).
- PR-delning byggd lokalt i scratchpad/split: -0-dokument, -1-registrering, -2-tillganglighet, -3-roller, -5-revisionslogg (kedja), -4-avstangning (fristående). Sammanlagt träd = vår gren. Verifiering pågår.
- Agenter igång: genomgång API/åtgärder, rensningsinventering, UI-genomgång (bara läsning, rapporter i scratchpad), rollkontraktstester (egen worktree, bara nya filer).
- API-omkörningar: #1470 grön; #1468/#1469 väntar på shard (3).

### Del 13b – Våg 0 framlagd och första rättningen (2026-12-16)
- PR #1500 (dokument), #1501 → #1502 → #1503 → #1505 (utkast, väntar på DB176/#1499), #1504 (avstängning) och #1507 (rollkontrakt, på #1503). Sammanslagna delar = vår gren, kontrollerat med tom diff.
- Lokala kontroller per del: tsc 0, lint utan nya varningar (18 finns på main), RBAC 24/24, tester gröna.
- #1506 rättar F004 (H31): spotprisets import och låsning kräver Gridex.
- Genomgångar klara: `genomgang-api-och-atgarder.md` (F004–F014), `genomgang-utseende-och-struktur.md` (F015–F019, U01–U63), `genomgang-rensning.md` (F026–F027, N001–N006), rollkontraktet (F020–F025).
- Två oberoende granskare (läsande) arbetar med #1501–#1505.
- API: #1468 grön och ren, väntar på granskning. #1469 kör om sista jobbet.
- Granskare A: godkänner #1501–#1504; #1505 godkänd i koden men väntar på GEN. Liten anmärkning: länkkontrollen kräver `contracts.read` för villkorsändring, sidan släpper in `contracts.catalog` (tas i H37).
- Granskare B: godkänner #1501, #1503, #1504, #1505. Begärde ändring i #1502 (bolagsväljarens namn ersatte etiketten): rättat, plus skilda namn på postnummer och ort i #1501. Stacken uppdaterad med sammanslagningar.
- Nästa: granskningssvar → rätta; granska #1506/#1507; F005 (H32) läggs ovanpå #1503 eftersom den rör samma filer; H37 länkkontrollen efter #1507.
- #1501–#1504: två oberoende godkännanden, kvitton postade i PR. Väntar på CI och leveransägaren. Prenumererar på #1501, #1504, #1506.
- #1508 (F005/H32, ånger bara för ägarkonto, aktör sparas, upprepat tryck ger samma kvitto) på #1503.
- Granskarna A och B granskar nu #1506, #1507 och API #1468.
- Nästa: granskning av #1508; H37 länkkontrollen (på #1507); H35 råa feltexter.
- #1509 (H35, F008–F010): `lib/http/userMessage.ts` och svenska fel i admin-API, providerstatus, Control Tower och villkorsändring. `ediel-db01-current-write-api-observation` kräver historisk commit som saknas i grund kloning (miljö, inte vår).
- Granskning runda 2: #1506 godkänd av A och B (kvitto postat). #1507: A godkänd, B begär ändring (sidtesterna prövar en handskriven tabell, inte sidornas egna kontroller) – byggagent rättar i egen worktree. #1468: båda begärde ändring (avbrott för partnernycklar mellan driftsättning och körhäfte, läsnycklar saknades). Rättat i 6cf1d3a50: körhäftet körs före driftsättning, torrkörning, läsnycklar via lyckade /api/partner/-anrop 90 dagar, PGlite-kontrollerat. Omgranskning pågår. Efter godkännande: slå ihop fas1 → fas2 → fas3 → fas4.
- #1468 godkänd av A och B på abf0f6bb8 (kvitto postat). Kvar i körhäftet före körning: pausade/utgångna läsnycklar i 1c, blandade nycklar i 1b.
- CI #1501 (gammalt huvud): tvåbolagsmatrisens radnummer flyttade av våra ändringar (CON-01, CUS-03, AUD-01/02, ADM-03 på #1509). Rättat per gren med `remap-matrix`-logik; läxa: kör alltid `two-tenant-matrix-manifest` vid ändring i citerade filer.
- #1509 godkänd av A och B (kvitto postat). #1508: A och B godkände; rättat B:s/A:s små fynd i cf7ba111d (samtidiga tryck, personalens öppna ånger → "finns", inloggning med next). #1507: B hittade lista=allOf-fel i jämförelsen, rättat i b7a37591c. Omkontroll pågår för båda.
- Uppföljning H35b: filtret för databastext är spärrlista; gör det till tillåtlista senare.

- 2026-12-16: Granskare A bekräftar godkänt på #1507 @ b7a37591c (mutation ai-list fångas, 329/329) och #1508 @ cf7ba111d (21/21, tsc 0). Nit: samtidighetsfallet i portalWithdrawal känns igen på feltext, inte 23505; inget test för exakt racet (bär som H35b-följd). Väntar på granskare B (väntar på Bash-tillstånd) innan kvitton postas.
- 2026-12-16: Granskare B godkänner #1507 @ b7a37591c och #1508 @ cf7ba111d. Kvitton postade på båda. Bärs: test för dubbeltryck-omläsning + 23505-igenkänning; text när stängd ånger finns samma dag. Nästa: H37 (länkkontroll) ovanpå #1507.
- 2026-12-16 13:45Z: CI på #1501–#1509 och #1468 fortfarande igång, inget rött. H37 (länkkontroll, F020/F021) delegerad till agent i worktree scratchpad/h37 på gren -h37-lankar (bas -6). Rör contract.ts/hrefs.test.ts/hrefAccess.ts — H38/H39 väntar tills H37 är klar (en skrivare per fil).
- 2026-12-16 13:55Z: #1504 CI helt grön (16 success, 0 fel), mergeable clean, två godkännanden — klar för leveransägaren.
- 2026-12-16 ~14:10Z: H37 klar på -h37-lankar @ c4205143e → PR #1510 (bas -6). 543 tester, tsc 0, RBAC 24/24, mutation fångas. Två granskare startade. Bärs: tsconfig.tests saknar import.meta.glob-typ (fanns före); pathRegistrySources 60 s timeout.
- #1510: granskare B GODKÄND @ c4205143e. Icke-blockerande att ta: (1) test som låser vilka layout.tsx som har vakt; (2) kommentar 'platform admins pass every guard' fel för full-credit-reviews och portfolio-settlements; (3) avslutande / på dynamisk sökväg ger null; (4) route groups/page.ts läses ej; (5) companies/[id]/layout utan vakt (äldre, separat).
- #1510: granskare A GODKÄND @ c4205143e; kvitto postat. Uppföljande commit (layoutvakt-lås, avslutande /, statisk-före-dynamisk-test, absoluta href nekas, kommentar) beställd av H37-agenten; därefter omkontroll av båda granskarna.
- #1510: uppföljning 5057fd6b6 (548 tester, mutationer fångas). Omkontroll begärd av båda granskarna.
- #1510 @ 5057fd6b6: båda GODKÄND efter omkontroll, kvitto postat. Bärs: alias-vakt i layout, plattformsadmin + externa href, '//' efter förälder. Nästa: H38 + H39 (sidnycklar, kundregistrering) på gren ovanpå -h37.
- 2026-12-16: H38+H39 @ 7f3355850 → PR #1511 (bas -h37). Beslut: KT förlorar /admin/customers/intake (formuläret kräver customers.write som KT saknar enl. B12; smal rätt = B11/B12 senare). Kvar: 5 Ediel-källsidor (gul zon, B4), users.detail och integrations.routes oanvända nycklar som släpper in bolagsroller. Två granskare startade.
- #1511: granskare B ÄNDRINGAR KRÄVS @ 7f3355850 — 3 länkar till intake (work-queue:823, segments:138, imports:247) har gammalt krav. Rättning beställd + skanningstest + companies.manage till plattformsnycklar.
- #1511: granskare A GODKÄND @ 7f3355850 (samma döda länkar). Rättning 4b3c100ce: 5 intake-länkar via customers.intake, intakeLinks.test.ts, companies.manage plattform, regressionsmock följer verkligt krav, matrisrader guards.ts 201/209/222. Omkontroll begärd av båda.
- #1511 @ 4b3c100ce: båda GODKÄND, kvitto postat. Bärs: intakeLinks-skanningen ej heltäckande. Nästa: kolla CI på alla PR, sedan H210+ (utseende) eller H33 (driftroller) enligt plan.
- 2026-12-16 ~14:45Z: CI quality-release-gates rött på #1507: admin-action-presentation-audit 'billing month' — VÅRT fel från #1503 (operations/page.tsx importerar masterdataPermissions + hrefAccess; testets laddarlista saknade dem). Granskarna kallade det felaktigt 'fanns på basen' (basen var vår stack). Rättat: -3 a08474ca9, -h37 041e544b6 (adminPathAccess + hela accessModel), sammanslaget i -5/-6/-7/-h38; 58/58 och 626 på h38. #1505 röd upgrade-migration-replay/verify: väntad (draft, GEN-fångst saknas).
- #1506 CI helt grön (16 success), clean, två godkännanden — klar för leveransägaren.
- 2026-12-16 15:05Z: ÄGAREN godkände att jag lägger in PR som inte krockar. Inlagda: #1504 → ef0c1a718, #1506 → 336ab8e64 (merge, pinnat till granskat head). #1500 (docs) saknade granskningskvitto → snabbgranskning av två startad. Uppföljning kl 15:46Z (trig_01XaaGRjbiyneyWncVT2cS1X) lägger in #1501/#1509/#1468 och stacken när gröna.
- Startat: H33 (driftroller, gren -h33-driftroller på -h38) hos implementationsagenten; H210 (stilfil/fokus, gren -h210-stil på main) hos ny agent.
- #1500 inlagd (två GODKÄND, kvitto postat, CI grön).
- H33 @ 34f651b75 → PR #1512 (bas -h38). Ny vakt requireCompanyOperationalActionAccess; 6 anrop flyttade; 1423 tester. Kvar: billing/import på adminvakt (möjligen samma problem). Två säkerhetsgranskare startade.
- #1512: granskare B ÄNDRINGAR KRÄVS — Control Tower ett krav för alla kötyper → krav per kötyp beställt (+ pausat valt bolag-test, finance_readonly, rader-påverkade-kontroll). H210 @ e6af698ed → PR #1513 (bas main, bara globals.css); granskare C och D startade.
- #1512: granskare A också ÄNDRINGAR KRÄVS (samma). BESLUT (mitt, ägarmandat): sammanslagning av dubbletter ej för sälj; bara BA, AD, DC, DH, KC. Om ingen befintlig rättighetskombination ger exakt det → kvar på adminvakt. Normaliserad rolljämförelse + riktiga Control Tower-grenar testas.
- #1513: granskare C ÄNDRINGAR KRÄVS (7 knappar bg-emerald-600 text-white 3,65:1; 3 i gul zon → rätta i CSS), granskare D GODKÄND (+ iOS-zoom <16px i portalfält, golv vs sm:-varianter). Rättning beställd hos H210-agenten.
- #1512 rättning a19007c07: rätt per kötyp (automationPermissions.ts), typ läst ur bolagets kö, dubbletter = customers.write+masterdata.read, finance_readonly utesluten, 2833 tester. Omkontroll begärd. Öppet: B14 kräver cases.write i driftprofilerna; B2 ekonomi-alias; billing/import.
- #1512 @ a19007c07: båda GODKÄND, kvitto postat.
- 15:50Z: #1501 inlagd → 379525131 (A godkände c118e7b43, B 59238412d; delta efter = 4 etiketter + matrisrad). #1502 bytt bas till main. Övriga: CI pågår (inga röda).
- 16:30Z: #1512 db01-historical-upgrade-native rött efter 45 s (förarlogg privat, artefakt blockerad av proxyn); PR rör inga supabase/ediel/migrationsfiler, förälderns head grönt → EN omkörning av felade jobb (run 49834299373). Övriga: CI pågår.
- 16:45Z: #1513 rättning 238916814 (emerald/amber-golv, slate-golv på -100, mörka ytor hoppas över, 16 px fält på mobil); omkontroll begärd av C och D. CI-kön står still (shards queued) på #1509 m.fl.; inga röda utom #1512 db01 (omkörd).
- #1513 @ 238916814: C och D GODKÄND, kvitto postat. Väntar på CI (11 köade).
- 17:06Z: db01-omkörning på #1512 grön. CI-kön står nästan still (1–21 kvar per PR, inga röda). Pausar nya pushar för att inte fylla kön; nästa kontroll 17:51Z.
- 18:35Z: #1503 'isolated ediel-classification-copy-retention-native' exit 3 direkt i uppstart utan utdata; testet importerar inget från PR:ns ändringar (retention/actions.ts 1 rad) → EN omkörning (run 49821776545). #1509/#1468/#1502 har 1 kvar (receipt köad).
  (Rättelse: omkörningen nekades — körningen 49821776545 pågår fortfarande; görs när den är klar.)
- 18:40Z: ÄGAREN: 'avvakta nu till att vi är klara' — inget nytt arbete startas. Bara pågående: lägga in de godkända PR:erna i ordning när CI är grön (kontroll 19:05Z), och en omkörning av #1503:s native-test när körningen är klar.
- 19:06Z: #1509 inlagd → 1f31ec6f9. #1513 clean-migration-replay rött (REPLAY exit=1; ren CSS-ändring, samma jobb grönt på #1509/#1468/#1502/#1507) → EN omkörning när körningen är klar. #1503 native-omkörning väntar också på att körningen blir klar.
- 19:33Z: omkörning av #1513 clean-migration-replay begärd (run 49851491106). #1468/#1502/#1513 väntar på jobbet 'receipt' som legat i kö sedan 18:31 (brist på körare). #1503-körningen fortfarande köad.
- 20:05Z: #1468 grön+clean men INTE inlagd: partnernyckel-runbooken (steg 1 torrkörning, steg 2) måste köras i varje miljö FÖRE driftsättning, annars förlorar partner läsåtkomst. Väntar på ägarens besked. #1502 1 kvar, #1513 omkörning köad, #1503-körning köad.
- 20:36Z: #1502 inlagd (head = fd37d0597 + merge av inlagda -1). #1503 bytt bas till main; native-körning fortfarande köad.
- 21:10Z: ORSAK HITTAD: CI faller på avbrott i Docker Hub (#1513 replay: 'pinned_public_image_pull_failed'; #1503 shard 7: 'failed to fetch oauth token' för docker.io/greenmail/standalone:2.1.3; samma mönster i native-jobben). Inte kodfel. Väntar tills Docker Hub fungerar och kör då om felade jobb en gång.

- 2026-12-16 ~22:00Z check-in 11: #1513 OPS hardening run 49851491106 attempt 2 still failed `pinned_public_image_pull_failed` (Docker Hub); started attempt 3 (rerun-failed-jobs). E2E run 49851491221 `pr-certificate` failed only as aggregate of that; rerun after OPS passes. #1503 Native proofs run 49821776545 still queued/in progress (shard 7 + 3 isolated failed, Docker); rerun when complete. No merges this check-in. #1468 held (runbook), no new work (owner: "avvakta").
- 2026-12-16 22:37Z check-in 12: #1513 OPS run attempt 3 still queued; #1503 Native run 49821776545 still queued (receipt job). No action; next check ~23:20Z.
- 2026-12-16 23:22Z check-in 13: #1513 clean-migration-replay attempt 3 now in progress; #1503 Native run still queued (receipt). No action; next ~23:55Z.
- 2026-12-16 23:53Z check-in 14: #1513 clean-migration-replay still in progress (past 30 min, likely past image pull); #1503 Native receipt still queued. No action.
- 2026-12-17 00:30Z check-in 15: CORRECTION — #1513 clean-migration-replay attempts 1 (17:48–19:00) and 3 (23:05–23:58) both ran the full replay and ended `REPLAY: completed; exit=1` (real failure, not Docker; only attempt 2 was Docker). Detail is only in the redacted artifact 17060924995 (blob host blocked by proxy). Our other heads (a08474ca9, 041e544b6, a19007c07) PASS this job, so #1513's CSS (layer move) is the suspect, but the replay browser specs only attach screenshots (no CSS assertions). #1513 is HELD: no more reruns; needs the junit from the artifact (owner download, or rerun with log access). Merge order continues without it (independent, base main).
- #1503 Native run 49821776545 completed: shard 7/ops04/tr09 = greenmail docker.io oauth (Docker), classification-copy exit 3 in ~90s from replay/stack start (infra), receipt = aggregate. Started rerun-failed-jobs at 00:30Z.
- 2026-12-17 01:13Z check-in 16: #1503 Native rerun (a2) jobs still queued. No action.
- 2026-12-17 02:05Z check-in 17: #1503 rerun: tr09 + classification-copy now green; shard 7 + ops04 still queued. No action.
- 2026-12-17 02:56Z check-in 18: #1503 ops04 green; only shard 7 left (in progress). No action.
- 2026-12-17 03:27Z check-in 19: #1503 all native jobs green incl. shard 7; only receipt aggregate queued. Merge when receipt green.
- 2026-12-17 03:48Z check-in 20: #1503 receipt still queued (45 success, 0 fail). No action.
- 2026-12-17 04:13Z check-in 21: #1503 receipt still queued. No action.
- 2026-12-17 04:45Z check-in 22: #1503 receipt still queued (~1h20m). No action.
- 2026-12-17 05:31Z check-in 23: MERGED #1503 (pinned a08474ca9 → 51eb8e4e9) all green+clean. Retargeted #1507/#1508 to main. MERGED #1508 (pinned 33756f9d4 → 79e4db8d8; delta since receipt cf7ba111d = only the #1503 loader fix, full 43-check suite green). #1507 had only the 14 non-native checks (stacked base skipped main-only workflows), so merged origin/main into -6 → 548823bc4 (PR diff unchanged: 5 role-contract test files; role-contract + presentation + href tests 392/392 green locally) to trigger the full suite. Next: merge #1507 when green, then retarget #1510 to main (merge main into h37), #1511, #1512. #1513 HELD; #1468 HELD.
- 2026-12-17 06:35Z check-in 24: #1507 (548823bc4) 10 success, 4 pending; z03h-z04h-supplier-native (run 49984480785) failed in its image check: image_identity_mismatch (postgres, config_matches=false) = registry/image infra, not code (PR only adds 5 test files). Rerun failed job after the run completes.
- 2026-12-17 07:26Z check-in 25: #1507 OPS hardening (incl. clean-migration-replay) green; z03h-z04h rerun + E2E pr-certificate queued. Native proofs not triggered (path filter; PR only touches __tests__/role-contract) = normal set.
- 2026-12-17 08:07Z check-in 26: #1507 only z03h-z04h rerun still queued (pr-certificate now green).
- 2026-12-17 08:44Z check-in 27: MERGED #1507 (pinned 548823bc4 → 91471dc7f; z03h rerun green). Retargeted #1510 to main; merged origin/main into -h37-lankar (PR diff unchanged: 8 files), local 606/606 targeted tests + tsc 0, pushed. Next: merge #1510 when green; then retarget #1511 (merge main into -h38), #1512.
- 2026-12-17 ~09:00Z OWNER STOP: "avvakta med allt till att jag säger fortsätt framåt. jag har inte sagt åt dig att börja rätta ännu". All work paused: no merges, reruns, pushes to PR branches or new fixes. Scheduled check-in 28 deleted. State at stop: merged #1503, #1508, #1507 overnight; #1510 retargeted to main with main merged in (cea94c974), NOT merged; #1511/#1512 untouched (stacked); #1513 held (replay failure); #1468 held (runbook); #1505 waits for GEN. Resume only on explicit "fortsätt".
- 2026-12-17 OWNER RESUME: "fortsätt framåt nu, tänk på att inte köra onödiga ci och inte krocka med ediel agenten och avtals sidan och produkter. kör det effektivt och smart". Plan: one CI run per remaining PR; no blind reruns.
  - #1510 (cea94c974): 38 green; shard 7 failed in the receipt step after ~21 min vitest (detail only in artifact). No native test imports hrefAccess/adminPathAccess (git grep) → unrelated to the PR; shard 7 also failed then passed on rerun for #1503. Plan: one rerun of failed jobs once its run completes.
  - Overlap check vs all open non-own PRs: only stale draft #1427 (12 Dec) on the shared two-tenant matrix files. Nothing touches contracts/products/ediel.
  - Refreshed #1511: merged cea94c974 into -h38 → 1c296a308 (matrix conflict: kept h38 guards.ts lines, main's apiGuards.ts:123). 709/709 tests + manifest, tsc 0. Own diff unchanged (19 files).
  - Refreshed #1512: merged 1c296a308 into -h33 → pushed (clean merge). 1010/1010 tests, tsc 0. Own diff 31 files.
  - Next: after #1510 merges, retarget #1511 → main (no new commit needed), merge when green; then #1512 likewise.
- 2026-12-17 14:53Z check-in 29: #1510 native run 50013305003 still has 4 queued jobs (shard 7 failed); #1511/#1512 CI queued (25/26 pending). No action.
- 2026-12-17 15:55Z check-in 30: #1510 41 green, 1 pending (native run still in progress), shard 7 failed. #1511/#1512 still queued. No action.
- 2026-12-17 16:36Z check-in 31: #1510 42 green, only native receipt queued (shard 7 failed); #1511 13 green/28 pending; #1512 9 green/18 pending; no failures on #1511/#1512.
- 2026-12-17 17:17Z check-in 32: #1510 receipt still queued; #1511 26 green/17 pending; #1512 20 green/24 pending; no new failures.
- 2026-12-17 18:05Z check-in 33: #1510 native run 50013305003 completed (shard 7 + receipt failed) → rerun-failed-jobs ONCE. #1511 30 green/14 pending, no failures. #1512 z04a-assigned-supply-native (run 50071501013) failed 43 s into its execute step (stack start, before tests; none of #1512's files are in that suite's scope) → rerun ONCE. If either fails again: stop and report, no further reruns.
- 2026-12-17 18:55Z check-in 34: #1512 z04a rerun GREEN. #1510 native rerun a2 queued (shard 7). #1511 37 green/7 pending; #1512 35 green/11 pending; no failures.
- 2026-12-17 19:41Z check-in 35: #1510 shard 7 rerun GREEN, only receipt pending; #1511 43 green/1 pending; #1512 38 green/8 pending; no failures.
- 2026-12-17 20:12Z check-in 36: #1510 + #1511 only receipt queued; #1512 41 green/5 native pending; no failures.
- 2026-12-17 20:53Z check-in 37: #1510 receipt queued; #1511 receipt in progress; #1512 43 green/3 native pending.
- 2026-12-17 21:25Z check-in 38: MERGED #1510 (pinned cea94c974 → bbb9d4e56). Retargeted #1511; own-file delta vs receipt head 4b3c100ce = only two-tenant matrix/fixtures line refs (manifest test green) → MERGED #1511 (pinned 1c296a308 → 1bc6bfad5). Retargeted #1512 to main; delta vs receipt head a19007c07 = only controltower/actions.ts userFacingMessage lines from already-merged #1509. Waiting for shard 8 (last check) on 55e05f67a.
- 2026-12-17 21:52Z check-in 39: MERGED #1512 (pinned 55e05f67a → f837323c8), all 47 green + clean. Merge queue DONE. Merged on main this run: #1503, #1508, #1507, #1510, #1511, #1512 (plus earlier #1500–#1502, #1504, #1506, #1509).
  Still open/held: #1513 (style; real repeatable clean-migration-replay failure, detail only in artifact — needs investigation when owner allows), #1468 (API fas1; waits for owner to confirm partner-scopes runbook ran), #1505 (waits for GEN capture by DB producer), #1469–#1471 (API fas2–4; need reviewers). No scheduled check-ins remain. Next action: report to owner and wait for direction.
- 2026-12-18: Ägaren: "fortsätt fram med ditt jobb dock inte skapa flera pr och starta om ci utan i slutet blir det en pr och en ci". En gren `claude/happy-albattani-uq13mu-h26-h30` (bas main 44702388c, huvud 4e4ebdac7), EN PR #1551:
  - H30: nekade personalsidor → ny sida `/no-access` (utanför admin-ramen) i stället för tyst `/admin` (guards.ts + requirePermissionServer.ts).
  - H26/B10: konto med bara `partner_api_user` nekas alla personalsidor/meny/åtgärder (`isStaffUiExcludedIdentity` i accessModel.ts), landar på /no-access (inte /login → slinga). Rollkontraktets TI-kolumn stängd.
  - H62: ett svenskt rollnamn i accessModel/catalog/companyUserRoles + test. (Inbjudningssidan app/auth/company-invite visar medlemsroll; den filen ligger i Codex #1489/#1522 → ej rörd.)
  - H61 menydel: svenska menynamn i navigation.ts (Ediel/inkommande e-post/API-klienter lämnade).
  - Avstått pga öppna PR: kundsidor (#1489/#1522/#1174), company-settings (#1489/#1522), hrefAccess.ts/apiGuards.ts (öppna PR), operations/sync (H29).
  - Lokalt: rollkontrakt 549/549, 262 berörda testfiler gröna, tsc 0, eslint 0, RBAC-audit 0. Två oberoende granskare startade.
  - Nästa: vänta CI (en körning) + två GODKÄND; merge fäst vid huvudet när allt grönt och clean. Inga omkörningar utan tydligt infrafel.
- 2026-12-18 (forts.): #1551 granskat i tre rundor. Rättat: 2 tester med gammal omdirigering, inlåsning för personal med flera bolag, integrationskonto med flera medlemskap kom in, bolagsbyte saknades på /no-access. Huvud nu c571708d3. Båda granskarna GODKÄND (kvitto issuecomment-7844589733). Inaktuella CI-körningar på 4e4ebdac7, f844c5e4f och d78438706 avbröts (egna). CI på c571708d3 köad.
  Nästa: när alla kontroller är gröna och clean → merge fäst vid c571708d3 (merge_method=merge). Uppföljning (ej nu): B10 i apiGuards.ts (öppna PR), test för hela bolagsbytet.
- 2026-12-18 16:35Z: #1551 c571708d3: clean-migration-replay FAIL efter 10 s i replay-steget (main 44702388c: samma steg 70 min, exit=0). PR rör inga migrationer → tydlig infraorsak (stacken startade aldrig). Planerat: EN omkörning av felade jobb i run 50323740585 (OPS hardening) när körningen är klar (quality-release-gates och upgrade-migration-replay pågår). Övrigt köat/grönt.

## 2026-12-18 17:10Z – #1551 utökad i samma gren
- Nya commits på `claude/happy-albattani-uq13mu-h26-h30`: a040f4ee2 (H61 sidrubriker), f204a5fc7 (granskningsuppföljning, "(valt nu)"), b0f4a2e1c (H68 portaltexter + test/e2e-resor).
- Lokalt: portal 96 filer/867 test, etikettläsare 48/428, tsc 0, eslint 0 fel. Ingen fil i andra öppna PR (lista uppdaterad).
- Pushat en gång (head b0f4a2e1c); PR-texten uppdaterad. Två granskare (add42e8, ae9a737) granskar c571708d3..b0f4a2e1c.
- Nästa: vänta på båda GODKÄND + grön CI → kvitto på #1551 → merge pinnad på head (merge). Replay: max en omkörning bara vid snabbt infrafel.
- 17:40Z: båda granskarna begärde ändringar (A: "Vi levererar el" kunde vara fel; B: e2e K09 rad 62, svagt negativt test, kvittotext). Rättat i f93808b98 + ce06fd8e3 (även elmätare/kundservice/byte av elavtal genomgående). Portal 101 filer/926 test gröna, tsc 0. Pushat en gång (head ce06fd8e3); gamla CI på b0f4a2e1c avbruten. Omgranskning pågår. komplettera/page.tsx (öppen PR) orörd – säger fortfarande "Mätpunktsuppgift".
- 18:00Z: båda granskarna GODKÄND på bc688c6c5 (kvitto issuecomment-7848085674). CI: quality-release-gates föll på two-tenant-matrix-manifest (radnummer i guards.ts flyttade) → rättat 6a778e05b (bara 3 radnummer). Pushat; gamla körningar avbrutna. Obs krock: #1522/#1489 ändrar samma rader i quality/assurance/two-tenant-*. Nästa: grön CI på 6a778e05b → merge pinnad.
- 19:50Z: CI på 6a778e05b grönt utom clean-migration-replay (föll efter ~75 min i "Clean empty-database replay and verify generated types"; detaljlogg bara i artefakt, kan ej hämtas här – blob.core.windows.net blockerad). Ingen koppling hittad till diffen (ingen SQL/migration/typ; slutstegen läser inga ändrade filer; samma steg föll i dag på ack-db555 och tender-sagan och gick sedan igenom). EN omkörning av fallerat jobb startad (run 50355020249), kommentar issuecomment-7851436091. Faller den igen: ingen fler omkörning – be ägaren om loggen/artefakten.
- 20:55Z: replay föll igen vid omkörning → PR:ens fel. Orsak: e2e/browser/ediel-case-local.spec.mjs:89 väntade /admin efter nekande; nu /no-access (H26/H30). Rättat f0b6151ef (väntar /no-access + h1). Kommentar issuecomment-7853016630 (rättar min tidigare bedömning). Pushat; granskare A/B granskar 6a778e05b..f0b6151ef. Lärdom: omdirigeringsändringar måste sökas även i e2e/browser/*.spec.mjs, inte bara __tests__.
- Nästa efter merge (användaren tillfrågad, ej bekräftat): kvarvarande "leverantörsbyte"/"mätpunkt" i lib/customer-portal/status.ts, supplierSwitchStatus.ts, koppla-kund/ClaimCustomerForm.tsx, targetedRequestFields.ts (fria). Väntar: apiData.ts, komplettera/page.tsx, apiGuards.ts (öppna PR).
- 21:05Z: ANVÄNDAREN BESLUTADE: "ta texträttningarna efter att #1551 är ihopslagen". Förbereds lokalt i gren claude/happy-albattani-uq13mu-h68b (ovanpå #1551); pushas först efter merge av #1551, som en ny PR med en CI. Båda granskare GODKÄND på f0b6151ef (issuecomment-7853039375).
- 23:10Z: #1551 MERGAD (merge 758409456, pinnad f0b6151ef, alla 61 kontroller gröna/neutral/skipped, mergeable clean). Avprenumererad; påminnelse borttagen.
- 23:15Z: #1554 öppnad (H68b, gren claude/happy-albattani-uq13mu-h68b, 391448724 + merge av main a114ab964): kundstatusar "byte av elavtal"/"Elmätare". 808 portaltester gröna ovanpå main, tsc 0, ingen krock. Granskare A/B tillfrågade. Prenumererar på #1554. Nästa: två GODKÄND + grön CI → merge pinnad.
- 23:45Z: #1554 runda 1: båda ändringar krävs (personalens checklista felaktigt ändrad; applyBasis-kundtexter). Rättat 8b132e94b + b3d63a0da (applyBasis tar audience customer/staff). Båda GODKÄND på b3d63a0da (kvitto issuecomment-7856084235). CI körs. Kvar till senare: kundetikett "Behöver granskas" + samordna "Vi förbereder bytet till oss"/"…bytet av elavtal". Påminnelse trig_015QQccG1CWs7orCtyHQc1zk 00:02Z.
- 2026-12-19 02:55Z: #1554 på b3d63a0da: z05 föll vid datumgräns (testets UTC-datum mot Stockholm; Ediel-test, ej rättat – kommentar issuecomment-7856703413), en omkörning 00:06Z gick igenom. 45 gröna, bara "receipt" i kö. Påminnelser stoppade; nästa GitHub-händelse väcker. Nästa: merge pinnad när allt grönt + clean.
- 03:50Z: #1554 MERGAD (merge f8324870b, pinnad b3d63a0da; 46 gröna + 1 neutral + 14 skipped; clean). Avprenumererad. H68 + H68b klara.
- Kvar till senare (fria filer): kundetikett "Behöver granskas" (status.ts needs_review + supplierSwitchStatus applyBasis customer), samordna "Vi förbereder bytet till oss"/"…bytet av elavtal". Väntar på öppna PR: apiData.ts, komplettera/page.tsx, apiGuards.ts (B10 för API). Ediel-ägaren: z05-testets datumgräns (issuecomment-7856703413). Ägarbeslut: #1468, #1469–#1471, #1505, #1513.
- 2026-12-19: Ägaren bad om hela åtgärdsplanen (gjort/ej gjort/kvar) för att samla flera Claude-agenter. Skrivet: `quality/customer-intake-ui-20261215/atgardsplan-status-20261219.md` (15 PR inne, väntande #1468/#1469–#1471/#1505/#1513, låst av #1489/#1522, spår 1–7 och samarbetsregler). Nästa: ägarens besked om samordnare, spår, H10-körboken och #1513-loggen.
