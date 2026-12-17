# Textgenomgång – det elbolagets personal ser (bolagsvyer i admin)

Underlag: arbetsträdet i `/home/user/gridex-ops-platform`, HEAD `d7934b1c`, 2026-12-15. Inga filer i repot ändrades.

**Viktigt om radnummer.** Andra agenter ändrade samtidigt bland annat `app/admin/page.tsx`, `controltower`, `operations`, `operations/sync`, `work-queue`, `customers/page.part-2`, `customers/intake`, `company-settings/actions.ts`, `billing/ai-parser`, `billing/import`, `contracts/villkorsandring` och `ediel/contract-originals`.
- Radnumren gäller arbetsträdet när genomgången gjordes.
- Fynd som redan har rättats i trädet under arbetet är borttagna. Exempel: "trigga", "partnerhandoff", "AI/OCR-granskning", "Endast testprofil" och "?company=<bolagets id>".

**Avgränsning.**
- Med: sidor och komponenter som elbolagets roller når.
- Utesluten text: den som bara visas när `isPlatformAdmin` / `showTechnicalDetails` är sant, och sidor med `requirePlatformAdminAccess` eller `platform.*`.
- Utesluten text: `components/admin/ediel/*` och de kortkomponenter på kundkortet som bara plattformen ser.
- Sidorna `system-health`, `certificate-trust` och `transport-exception-alarms` går bara att öppna för Gridex.

**Markeringar.**
- **[K]** = redan känt från `quality/customer-intake-ui-20261215/oversyn-enkelhet.md` eller `rollgenomgang.md`.
- **[V]** = visas bara under ett villkor, till exempel en viss behörighet eller ett visst tillstånd.
- **[?]** = trolig, ej verifierad synlighet.
- **[DB]** = texten kommer från databasen eller en rå uppräkning och kan bli teknisk.

---

## 1. Meny och sidtitlar

### lib/admin/navigation.ts (bolagsmenyn `COMPANY_NAVIGATION`)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| lib/admin/navigation.ts:46 | "Översikt" | Sidan heter "Driftöversikt" (app/admin/page.tsx:329). Kontrolltornet heter också "Driftöversikt" (controltower/page.tsx:136), så två sidor har samma namn | Meny och titel "Översikt". Kontrolltornet: "Avvikelser" |
| lib/admin/navigation.ts:62 | "Uppgiftsbegäran" | Sidans titel är "Uppgiftsbegäran och fullmakter" | Använd samma namn: "Uppgifter från nätägare" |
| lib/admin/navigation.ts:71 | "Supportärenden" | Sidans titel är "Support" (customer-cases/page.tsx:103) | "Supportärenden" på båda ställena |
| lib/admin/navigation.ts:73 | "GDPR-rättigheter", beskrivning "art. 17 / art. 18" | Sidans titel är "Radering och begränsning (GDPR)". Lagrumshänvisning i menyn. Hamnar i gruppen "Översikt & arbetskö" | "Radering av kunduppgifter". Beskrivning: "Begäran om radering eller begränsning från kunder". Flytta till gruppen "Kunder" |
| lib/admin/navigation.ts:81 | "Fakturaunderlag" | Leder till sidan "Fakturor" [K] | "Fakturor" |
| lib/admin/navigation.ts:82-83 | "Fakturaintegrationer" / "Faktureringsinställningar" | Sidan för bolagets egna användare heter "Fakturainställningar". Tre nästan likadana namn [K] | "Fakturapartner" (integrationer) och "Fakturainställningar" (inställningar) |
| lib/admin/navigation.ts:91 | "Leverantörsbyten" | Sidans titel är "Leverantörsbyten och flyttar" | "Byten och flyttar" på båda ställena |
| lib/admin/navigation.ts:93 | "Analys", underrubrik "En enkel operationsvy" | Ordet "operations" | "En enkel översikt över kunder och flöden" |
| lib/admin/navigation.ts:97 | "Larm vid överföring", beskrivning "Reservförfarande vid saknat certifikat eller spärrlista" | Teknisk text. Ingen roll hos elbolagen har behörighet till sidan, så den ska inte synas för dem [K] | Dölj för elbolag, eller "Problem med säker överföring" |
| lib/admin/navigation.ts:98 | "Förtroende och CRL", beskrivning "Förtroendeutgåvor med fyra ögon, CRL-larm och klartextlarm" | Kod (CRL) och fackord. Endast Gridex | Dölj för elbolag, eller "Certifikat och spärrlistor" |
| lib/admin/navigation.ts:104 | Gruppen "Avtal & pris" | Hamnar efter "Inställningar" eftersom businessNavigation inte känner till den [K] | Placera före "Fakturering" |
| lib/admin/navigation.ts:107 | "Avtal", beskrivning "…teckningsbarhet" | Ovanligt ord. Sidans titel är "Avtal, juridik och kundavtal" | Beskrivning "Avtalsmallar och vilka avtal som kan tecknas". Titel "Avtal" |
| lib/admin/navigation.ts:108 | "Marknadsdatapolicy" | Fackord | "Marknadspriser" |
| lib/admin/navigation.ts:116 | "Inställningar" | Sidan heter "Bolagsinställningar" | "Bolagsinställningar" i menyn |
| lib/admin/navigation.ts:117 | "Verifiera att era kunder verkligen är inloggade" | Missvisande, eftersom sidan också gäller personalens inloggning | "Inloggning för kunder och personal" |
| lib/admin/navigation.ts:118 | "Revisionslogg" | Kundkortet säger "Ändringshistorik" och felmeddelandet "Ändringshistoriken". Två ord för samma sak | "Ändringshistorik" överallt |

### lib/admin/businessNavigation.ts

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| lib/admin/businessNavigation.ts (gruppen "Leveranser") | Innehåller "Meddelanden" | Meddelandeloggen är ingen leverans | Flytta till "Översikt & arbetskö", eller döp gruppen till "Leveranser och meddelanden" |
| lib/admin/businessNavigation.ts (gruppen "Översikt & arbetskö") | GDPR och Support ligger här | Hör till kundarbetet | Flytta till "Kunder" |

### Layout och sidhuvud

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/layout.tsx:66-71 | Underrubrik "Bolagsyta", reservtext "Bolagsyta saknas" | Internt begrepp | "Ditt bolag" / "Inget bolag valt" |
| app/admin/layout.tsx:98 | Sidfot `${workspaceName} • Bolagsyta` | Internt begrepp | Visa bara bolagsnamnet |
| components/admin/AdminHeader.tsx:21 | Etikett "Bolagsyta" | Internt begrepp | "Ditt bolag" |
| app/admin/layout.tsx (Gridex-läge) | "Platform Control Center" | Engelska. Visas enligt rollgenomgången även i bolagsläge [K] | "Gridex administration", och dölj den i bolagsläge |

### Sidtitlar (H1 / AdminHeader) som elbolagen ser

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/page.tsx:340 | Överrubrik "Gridex Operations" | Engelska, och visas för elbolag | Ta bort, eller visa bolagsnamnet |
| app/admin/operations/page.tsx:710 | Titel "Operations" (nås via länkar från översikten) | Engelska. Kortet på översikten heter "Leveransflöden" | "Leveransflöden" |
| app/admin/operations/sync/page.tsx:128 | "Kundsynk och onboarding" | Engelska och slang | "Nya kunder och uppdatering av kunduppgifter" |
| app/admin/operations/automation/page.tsx:53 | "Automationsmotor" | Tekniskt ord | "Automatiska åtgärder" |
| app/admin/operations/tasks/page.tsx | "Driftuppgifter" | Menyn kallar samma sak "Arbetskö" | "Arbetskö" |
| app/admin/controltower/page.tsx:136 | "Driftöversikt" | Startsidan har samma titel | "Avvikelser att åtgärda" |
| app/admin/billing/page.tsx | "Fakturor" (menyn: "Fakturaunderlag") | Olika namn [K] | Använd samma namn |
| app/admin/billing/settings/page.tsx | "Faktureringsinställningar" | Tre olika namn [K] | "Fakturainställningar" |
| app/admin/partner-exports | "Partnerexporter" | Fackord | "Filer till fakturapartner" |
| app/admin/ediel/ai-list | "AI-/BI-listor" [K] | Koder | "Listor över anläggningar och kunder från nätägaren" |
| app/admin/ediel/bilateral-prodat-sources | "Bilateralt PRODAT-förfarande" | Kod | "Uppgifter som utbytts direkt med nätägaren" |
| app/admin/ediel/brp-bortfall | "BRP-bortfall" | Kod | "Balansansvarig saknas" |
| app/admin/ediel/process-watches | "Ediel processbevakning" | Teknisk text | "Bevakning av väntande svar" |
| app/admin/ediel/prodat-recovery | "PRODAT-rättelse" | Kod | "Rätta skickade uppgifter" |
| app/admin/ediel/rule-log | "Ediel regler i läget logg" | Obegriplig ordföljd | "Logg över kontrollerade regler" |
| app/admin/ediel/signed-brp-declarations | "BRP i undertecknat avtal" | Kod | "Balansansvarig enligt avtalet" |
| app/admin/ediel/ai-purpose-sources | "AI/BI:s ändamålsunderlag" | Koder | "Skäl till begäran av kundlistor" |
| app/admin/ediel/contract-originals/page.tsx:13 | "Avtalsoriginal och källgranskning". Länken "Till Ediel" går till en sida bara Gridex kan öppna | Död länk för elbolag | Ta bort länken för elbolag. Titel "Signerade avtalsoriginal" |
| app/admin/analytics/deviations/page.tsx:38 | "PRODAT, UTILTS, CONTRL eller APERAK" | Koder | "uppgifter, mätvärden eller bekräftelser från nätägaren" |
| app/admin/messages/page.tsx (titel/flikar) | "Mottagningsbekräftelser" (CONTRL) bredvid "Mottagningsbesked" (APERAK), rad 340 | Nästan samma ord för två olika saker | "Tekniskt mottagen" / "Godkänd av mottagaren" |

---

## 2. Knappar, statusetiketter och nyckeltal

### lib/ui/format.ts (STATUS_LABELS, används på många sidor)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| lib/ui/format.ts (prepared/sent/received/parsed/validated/acknowledged) | "Förberett / Skickat / Mottaget / Tolkat / Validerat / Kvitterat" | Blandar neutrum med utrum ("Godkänd", "Misslyckad") | Använd utrum överallt ("Förberedd, Skickad…"), eller neutrum överallt |
| lib/ui/format.ts (parsed) | "Tolkat" | Fackord. messages/page.tsx säger "Inläst" | "Inläst" |
| lib/ui/format.ts (awaiting_contrl / waiting_for_contrl) | "Inväntar leveransbekräftelse" | Säger "Väntar kvittens" i messages/page.tsx:70 och kundlistan (page.part-1.tsx:357) | "Väntar på bekräftelse" överallt |
| lib/ui/format.ts (acknowledged) | "Kvitterat" | Säger "Mottagandet bekräftat" i messages | "Mottagandet bekräftat" |
| lib/ui/format.ts (paused, suspended) | Båda blir "Pausad" | Två olika lägen får samma etikett | "Pausad" / "Avstängd" |
| lib/ui/format.ts (passed, approved) | Båda blir "Godkänd" | Svårt att skilja kontroll från beslut | "Kontroll klar" / "Godkänd" |
| lib/ui/format.ts (process_waiting) | "Väntar enligt processbeslut" | Fackord | "Väntar på svar" |
| lib/ui/format.ts (dead_letter) | "Gav upp efter flera försök" | Talspråk | "Stoppad efter flera misslyckade försök" |
| lib/ui/format.ts (missing_termination_info) | "Uppsägningsinfo saknas" | Talspråk ("info") | "Uppgift om uppsägning saknas" |
| lib/ui/format.ts (info) | "Info" | Förkortning | "Information" |
| lib/ui/format.ts (pending_dns) | "Väntar på DNS" | Teknisk text | "Väntar på att webbadressen kopplas" |
| lib/ui/format.ts:142-143 | Okänd status visas som rått engelskt värde, omskrivet till läsbar form | Visar rå enum-text [K] | "Okänd status" |
| app/admin/customer-info-requests/page.tsx:63 | `waiting_for_contrl`: "Inväntar leveransbekräftelse" | Samma problem som ovan | "Väntar på bekräftelse" |
| app/admin/customer-info-requests/page.tsx:65 | "Saknar bindningsuppgifter" | Fackord | "Uppgift om bindningstid saknas" |

### app/admin/page.tsx (översikten i bolagsläge)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/page.tsx:372 | Nyckeltal "Tekniska kvittenser" | Teknisk text | "Bekräftelser som väntar" |
| app/admin/page.tsx:391 | "Negativa kvittenser" / "Avvisat - åtgärd krävs" | Fackord | "Avvisat av nätägaren" / "Behöver åtgärdas" |
| app/admin/page.tsx:393 | "Kunder med åtgärd krävs" | Grammatikfel | "Kunder som behöver åtgärdas" |
| app/admin/page.tsx:370-371 | "Kopplade uttagspunkter", "Fakturagrundande mätpunkter" | Fackord | "Anläggningar kopplade till kunder", "Mätpunkter som faktureras" |
| app/admin/page.tsx:373 | "Nya/ofullständiga från hemsida" | Snedstreck. "Hemsida" i stället för webbplats | "Nya eller ofullständiga ansökningar från webbplatsen" |
| app/admin/page.tsx:441 | Kortet "Fullmakter & onboarding" | Engelska | "Fullmakter och nya kunder" |
| app/admin/page.tsx:507 | "Ediel-profil saknas" (i rubriken när aktörsnamn saknas) | Teknisk text | "Uppgifter för elmarknaden saknas" |
| app/admin/page.tsx:534 | Menyn "Fler verktyg", med länken "Öppna driftöversikten" på en sida som själv heter Driftöversikt | Förvirrande | "Visa avvikelser" |

### app/admin/controltower/page.tsx

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/controltower/page.tsx:141 | "Öppna avvikelsesignaler" | Fackord | "Öppna avvikelser" |
| app/admin/controltower/page.tsx:150 | "Öppna Ediel-ärenden" | Teknisk text | "Ärenden med nätägare" |
| app/admin/controltower/page.tsx:175 | "Driftkö" | Menyn kallar det "Arbetskö" | "Arbetskö" |
| app/admin/controltower/page.tsx:176 | "Info" | Förkortning | "Information" |
| app/admin/controltower/page.tsx:210 | "Snabbåtgärder" [K] | Oklart vad det gäller | "Vanliga åtgärder" |
| app/admin/controltower/page.tsx:211 | "Kör periodmotor" | Teknisk text | "Räkna om perioder" |
| app/admin/controltower/page.tsx:167 | "Ärendedetaljer kräver ärendeläsbehörighet" | Behörighetsjargong | "Du har inte behörighet att se ärendedetaljer" |

### app/admin/operations/page.tsx ("Operations")

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/operations/page.tsx:747/758 | "Felade utskick" / "Felade nätägarbegäran" | Anglicism ("felade") och grammatikfel | "Misslyckade utskick" / "Misslyckade begäranden till nätägare" |
| app/admin/operations/page.tsx:770 | "Ediel-meddelanden" | Teknisk text | "Meddelanden med nätägare" |
| app/admin/operations/page.tsx:784 | "Kör automatisk genomgång" | Oklart vad som körs | "Kontrollera alla ärenden nu" |
| app/admin/operations/page.tsx:633 | "Granska blockerare" | Anglicism | "Granska hinder" |
| app/admin/operations/page.tsx:641 | "rutt" | Teknisk text | "anslutning" |
| app/admin/operations/page.tsx:643 | "Lös matchning" | Oklart | "Koppla meddelandet till rätt kund" |
| app/admin/operations/page.tsx:1005 | "exportpartnern" | Fackord | "fakturapartnern" |
| app/admin/operations/page.tsx:1052/1059/1070 | "Senaste switchhändelser" / "Inga switchhändelser" | Engelska | "Senaste händelser i leverantörsbyten" / "Inga händelser" |

### app/admin/work-queue/page.tsx

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/work-queue/page.tsx:800 | "Synliga kunder" | Oklart | "Kunder i listan" |
| app/admin/work-queue/page.tsx:748 | "${n} synliga kunder används som grund för manuella åtgärder" | Oklart | "${n} kunder har åtgärder som ska göras manuellt" |
| app/admin/work-queue/page.tsx:816 | "Inga aktiva driftuppgifter hittades" | Säger "driftuppgifter", sidan heter "Arbetskö" | "Arbetskön är tom" |
| app/admin/work-queue/page.tsx:582 | "Begäran är skickad eller köad via Ediel" | Teknisk text | "Begäran är skickad eller väntar på att skickas till nätägaren" |
| app/admin/work-queue/page.tsx:785 | "Pågående mätvärdesimport" | Fackord | "Mätvärden läses in" |
| app/admin/work-queue/page.tsx (källa "Ärende", händelser) | `row.description`, `event.title`, `event.message` visas som de är [DB] | Kan innehålla teknisk text | Mappa till fasta svenska texter |

### Kundlistan

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/customers/page.part-2.tsx:337-338 | Filter "Operations på sidan" / "Alla operations" [K] | Engelska | "Ärendeläge" / "Alla ärendelägen" |
| app/admin/customers/page.part-2.tsx:397 | Länken "Rätt arbetsyta" | Oklart vart den leder | "Öppna ärendet" |
| app/admin/customers/page.part-1.tsx:357 | "Väntar kvittens" | Olika ord för samma status (se format.ts) | "Väntar på bekräftelse" |
| app/admin/customers/page.part-1.tsx:430 | "driftuppgifter som brutit flödet" | Jargong | "uppgifter som stoppat ärendet" |
| app/admin/customers/page.part-1.tsx:448/459 | "Ingen aktiv signal för leverantörsbyte" / "Ingen signal" [K] | Jargong | "Inget pågående leverantörsbyte" / "Inga ärenden" |
| app/admin/customers/page.part-1.tsx (kundstatus) | "Förbereds" här, "Utkast" på kundkortet [K] | Två ord för samma status | Ett ord, till exempel "Under registrering" |

### Kundkortet (flikar och grupper som elbolagen ser)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/customers/[id]/page.part-1.tsx (flik) | "Avtal & fullmakt", men avsnittet heter "Juridik och godkännanden" [K] | Två namn | "Avtal och fullmakt" på båda ställena |
| app/admin/customers/[id]/page.part-1.tsx (flik) | "Ånger / avvisning" mot avsnittet "Ånger och avvisning" | Olika form | "Ånger och avvisning" |
| app/admin/customers/[id]/page.part-1.tsx / workspaceGroups.ts | Gruppen "Fakturor", men fliken och avsnittet heter "Fakturering" | Två namn | "Fakturering" |
| app/admin/customers/[id]/workspaceGroups.ts | Gruppen "Ärenden & historik" innehåller inga ärenden | Missvisande | "Historik och kommunikation" |
| app/admin/customers/[id]/page.part-4.tsx:799 | "Historik, avtal, audit, kommunikation…" | Engelska ("audit") | "Historik, avtal, ändringshistorik, kommunikation…" |
| app/admin/customers/[id]/page.part-4.tsx:929 | "Avancerade livscykelverktyg ligger separat" | Utvecklarformulering | Ta bort, eller "Fler åtgärder finns under Ärenden" |
| app/admin/customers/[id]/page.part-4.tsx:1359 | "…utan tekniska leverantörs-id:n" | Utvecklarformulering | Ta bort förklaringen |
| components/admin/customers/CustomerBusinessActionsCard.tsx:209 | "Kräver behörighet att ändra kunddata…" [K] | Behörighetsjargong | "Du kan inte ändra kunduppgifter. Be en administratör om behörighet." |
| components/admin/customers/contracts/helpers.ts:124/379/411; ContractForms.tsx:379/411 | "Manuell override / felregistrering", "override" | Engelska | "Manuell ändring" / "Rättning av felregistrering" |
| components/admin/customers/contracts/helpers.ts:388/666 | "Gå till operations" / "Öppna operations" | Engelska | "Öppna leveransflöden" |
| components/admin/customers/contracts/helpers.ts:565-650 | "Switch", "Ingen outbound hittad", "Outbound finns (${status} • ${channel_type})", "Switch outbound har fallerat" [K] | Engelska och rå status [DB] | "Leverantörsbyte", "Inget utskick hittades", "Utskick finns (status)", "Utskicket för leverantörsbytet misslyckades" |
| components/admin/customers/contracts/helpers.ts:664 | "move out" | Engelska | "utflytt" |
| components/admin/customers/CustomerContractsCard.tsx:491 | "PDF-hash:" [K] | Teknisk text | Ta bort, eller "Kontrollkod för avtalsfilen" |
| components/admin/customers/CustomerContractsCard.tsx:123 | "API" (som kanal) | Teknisk text | "Systemkoppling" |
| components/admin/customers/CustomerContractsCard.tsx:202 | "Mätpunkt utan ID" | Rått begrepp | "Mätpunkt utan nummer" |

### lib/ediel/businessLabels.ts (etiketter för elbolagens vy)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| lib/ediel/businessLabels.ts ('UTILTS_ERR:ERROR') | "Funktionsfel i UTILTS-meddelande" | Kod i en etikett för elbolagen | "Fel i mätvärdesmeddelande" |
| lib/ediel/businessLabels.ts (bilateral-etiketter) | "Bilateral … – granskning krävs" | Fackord | "Uppgift från nätägaren behöver granskas" |

### app/admin/messages/page.tsx

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/messages/page.tsx:70-71 | "Väntar kvittens" / "Väntar på mottagningsbesked" | Avviker från format.ts | Samma ord som i format.ts |
| app/admin/messages/page.tsx:340 | "Mottagningsbekräftelser" / "Mottagningsbesked" | Nästan samma ord | Se avsnitt 1 |

### app/admin/billing/page.tsx ("Fakturor")

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/billing/page.tsx:380 | "Batch klar:" | Engelska | "Körningen är klar:" |
| app/admin/billing/page.tsx:535 | Knappen "Skapa neutral månadsfil" | Fackord | "Skapa månadsfil för fakturering" |
| app/admin/billing/page.tsx:573 | "Nordfin XML" | Filformat i en knapptext | "Fil till Nordfin" |
| app/admin/billing/page.tsx:616 | "Uppdatera fakturaunderlag" [K] | Säger "Fakturor" i menyn | Använd samma ord |
| app/admin/billing/page.tsx:642 | "Filskapade" | Ord som inte finns | "Skapade filer" |
| app/admin/billing/page.tsx:667 | Länken "Teknisk integration" | Teknisk text | "Inställningar för fakturapartner" |
| app/admin/billing/page.tsx:726 | "Stäm av reservation" | Fackord | "Kontrollera reserverade fakturor" |
| app/admin/billing/page.tsx:452 | "Fil-ID {uuid}" | Rått id | Visa filnamn och datum |
| app/admin/billing/page.tsx:455 | "Kontrollsumma för fakturaraderna" + rå sha256 | Teknisk text | Ta bort |
| app/admin/billing/page.tsx:453/454 | "Överlämning ej styrkt" / "Fryst mottagarkonto" | Fackord | "Inte bekräftat av fakturapartnern" / "Mottagarkontot är låst" |
| app/admin/billing/page.tsx:450 | "· test" | Rå miljömarkering | "· testfil" |
| app/admin/billing/page.tsx:699-703 | "Utkast från annan fakturaväg", "Granska utkast via {provider} ({environment})", reservtext "okänd leverantör / okänd miljö" | Råa värden för leverantör och miljö [DB] | "Utkast från en annan fakturapartner. Granska dem i {partnernamn}" |
| app/admin/billing/page.tsx:711 | "Mätvärdenas Ediel-källa behöver granskas" | Teknisk text | "Mätvärdenas ursprung behöver kontrolleras" |

### app/admin/billing/invoices/[id]/page.tsx

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/billing/invoices/[id]/page.tsx:144-155 | "Reserverad exportpost", "Sparad körning", "Körnings-ID" (rått id), "Partnerkvitto" | Fackord och rått id | "Reserverad för fakturafil", "Fakturakörning (datum)", ta bort id:t, "Bekräftelse från fakturapartner" |
| app/admin/billing/invoices/[id]/page.tsx:262 | "Avtalstyp" visar rå `contract_type` | Rå enum [DB] | Mappa till "Fast pris / Rörligt pris …" |
| app/admin/billing/invoices/[id]/page.tsx:291-294 | "Godkänd" / "Förfallodatum" visas som rå ISO-tid | Rått datumformat | Formatera med sv-SE, till exempel "15 dec 2026" |
| app/admin/billing/invoices/[id]/page.tsx | "Låst fakturagrund" | Fackord | "Underlaget är låst" |

---

## 3. Hjälptexter, formulär och felmeddelanden

### app/admin/company-settings/page.tsx och actions.ts

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/company-settings/page.tsx:88 | "Tvistlösning: OPS-standard" | Intern kod | "Tvistlösning: Gridex standardvillkor" |
| app/admin/company-settings/page.tsx:87 | "Senast synkroniserad" | Teknisk text | "Senast uppdaterad" |
| app/admin/company-settings/page.tsx:99 | "adminytan, onboarding" | Engelska | "administrationen och för nya kunder" |
| app/admin/company-settings/page.tsx:198-199 | "plattformsadministration… framtida faktureringsunderlag" | Utvecklarformulering | "Gridex sköter detta." |
| app/admin/company-settings/page.tsx:288 | "fallback" | Engelska | "reservvärde" |
| app/admin/company-settings/page.tsx:318-320 | "Systemet ska inte förifylla testnamn, färger eller kundportalnamn." | Utvecklarrest | Ta bort |
| app/admin/company-settings/page.tsx:398-400 | "Inga testvärden sparas automatiskt." | Utvecklarrest | Ta bort |
| app/admin/company-settings/page.tsx:~422-446 | Etiketterna "Ediel-id", "Ediel-mailbox", "Aktörsroll"; platshållare "Ex. DDQ / ESP / BRP", "T.ex. PRODAT…" | Koder och engelska | "Id på elmarknaden", "E-postlåda för elmarknaden", "Roll på elmarknaden". Ta bort kodexemplen |
| app/admin/company-settings/page.tsx:478-479 | "Produktion visas först när superadmin har godkänt go-live." | Ordet "superadmin" i en bolagsvy, plus engelska | "Skarp drift aktiveras av Gridex när testerna är godkända." |
| app/admin/company-settings/page.tsx:~541 | "Login e-post" | Engelska | "E-post för inloggning" |
| app/admin/company-settings/page.tsx:~553 | "Systemroll" | Fackord | "Roll" |
| app/admin/company-settings/page.tsx | "Logotyp URL" | Engelska | "Webbadress till logotyp" |
| app/admin/company-settings/actions.ts:119 | "Produktion kan bara aktiveras via superadmin go-live efter godkända tester, production route och live-godkännande." | Superadmin, engelska, "route" | "Skarp drift kan bara aktiveras av Gridex när testerna är godkända." |
| app/admin/company-settings/actions.ts:244 | "juridikprofilen synkroniserades" | Teknisk text | "De juridiska uppgifterna uppdaterades" |

### Kundkortets meddelanden (lib/customer-operations)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| lib/customer-operations/customerCardWorkflow.ts:128-150 | "Plattformsadministratören behöver konfigurera Ediel-route" | Visas för elbolag. Ordet "route", och mer tekniskt än lib/ediel/businessLabels.ts:78-96, som har enklare texter för samma koder | "Anslutningen till nätägaren är inte klar. Kontakta Gridex support." |
| lib/customer-operations/customerCardWorkflow.ts:128-150 | "Route profile finns men är inte produktionsklar… fortsätt finalisering" / "Route profile … avstängd" | Engelska | "Anslutningen till nätägaren är inte klar för skarp drift" / "Anslutningen är avstängd" |
| lib/customer-operations/customerCardWorkflow.ts:128-150 | "Vald route saknar Ediel route profile. Skapa eller materialisera profilen." | Engelska, och en åtgärd elbolaget inte kan göra | "Anslutning saknas. Kontakta Gridex support." |
| lib/customer-operations/customerCardWorkflow.ts:128-150 | "Mottagarcertifikat saknas för krypterad Ediel-kommunikation" | Teknisk text | "Säker anslutning till mottagaren saknas. Kontakta Gridex support." |
| lib/customer-operations/customerCardWorkflow.ts:790 | "Granska blockeraren och försök igen." | Anglicism | "Åtgärda hindret och försök igen." |
| lib/customer-operations/customerCardWorkflow.ts:799 | "köad för Ediel-sändning" | Teknisk text | "väntar på att skickas till nätägaren" |
| lib/customer-operations/customerCardWorkflow.ts:836 | "Starta om för att försöka med uppdaterad route." | Engelska | "Försök igen nu när anslutningen är uppdaterad." |
| lib/customer-operations/customerCardTenantView.ts:165 | "Köad för Ediel-sändning" | Teknisk text | "Väntar på att skickas" |
| lib/customer-operations/customerCardTenantView.ts:193 | "…när route och fullmakt är klara" | Engelska | "…när anslutning och fullmakt är klara" |

### app/admin/grid-owner-requests och mätvärden

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/operations/grid-owner-requests/[id]/page.tsx:420 | aria-label "Pågående E66-import" | Kod | "Mätvärden läses in" |
| app/admin/operations/grid-owner-requests/[id]/page.tsx:359 | "Källbundna E66-svar N" | Kod och fackord | "Svar med mätvärden: N" |
| app/admin/operations/grid-owner-requests/[id]/page.tsx (aria-label) | "E66-svar per källa" | Kod | "Mätvärdessvar per avsändare" |
| app/admin/operations/grid-owner-requests/[id]/page.tsx:368 | "E66-svar att utreda" | Kod | "Mätvärdessvar som behöver kontrolleras" |
| app/admin/operations/grid-owner-requests/[id]/page.tsx | `review.sourceId` visas som reserv | Rått id | "Okänd avsändare" |
| app/admin/operations/grid-owner-requests/[id]/page.tsx | "Glapp", "Utsänd period", "Endast historik" | Fackord | "Saknade perioder", "Begärd period", "Bara tidigare värden" |
| lib/ediel/operations/e66ImportProgress.ts:34 | Ändelserna "(TEST)" / "(PRODUKTION)" | Rå miljömarkering med versaler | "(test)", och ingen ändelse i skarp drift |
| app/admin/metering/page.tsx:61 [V] | "Ompröva ett E66-mätvärde" | Kod. Kräver både metering.write och billing_underlay.write | "Ompröva ett mätvärde" |
| components/admin/metering/MeteringRequalificationForm.tsx [V] | "Edielmiljö", "TEST", "UTC-offset", "Faktureringsgrinden omprövades", "Ompröva faktureringsgrinden" | Teknisk text | "Miljö", "Test", "Tidszon", "Faktureringskontrollen gjordes om", "Gör om faktureringskontrollen" |

### app/admin/customer-info-requests/page.tsx (+ actions.ts)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/customer-info-requests/page.tsx:500 | "Anläggning/site-id, om känd" | Engelska och id | "Anläggning (om känd)", som en väljare |
| app/admin/customer-info-requests/page.tsx:501 | "Mätpunkt-id" | Id-begrepp | "Mätpunktsnummer" |
| app/admin/customer-info-requests/page.tsx:502 | Platshållare "Ärendereferens/RFF+LI, om känd" | Kod | "Nätägarens ärendenummer, om du har det" |
| app/admin/customer-info-requests/page.tsx:444 | "Nätområde/områdes-id" | Id-begrepp | "Nätområde" |
| app/admin/customer-info-requests/page.tsx:534 | "Källkvalificerat processbeslut saknas" / "Läsbehörighet till kommunikation krävs för aktuellt processbeslut" | Jargong | "Nästa steg kan inte visas än" / "Du har inte behörighet att se kommunikationen" |
| app/admin/customer-info-requests/page.tsx:623-631 | "Kopplat tjänsteuppdrag", "entydigt kopplat uppdrag", "källbelagt uppdrag" | Jargong | "Kopplat uppdrag", "Uppdraget är kopplat", "Uppdrag med underlag" |
| app/admin/customer-info-requests/page.tsx:611-613 | "Effektiv giltighet", "Senare återkallelse" | Anglicism och oklart | "Gäller från–till", "Återkallad" |
| app/admin/customer-info-requests/page.tsx:488 | "Bevisnotering" | Fackord | "Anteckning om underlag" |
| app/admin/customer-info-requests/page.tsx:511/617 | "Skapa tillståndsutkast" / "Tillståndsutkast" | Oklart | "Skapa fullmaktsutkast" / "Fullmaktsutkast" |
| app/admin/customer-info-requests/actions.ts:143 | "Fullmakt/avtal måste kontrolleras innan Z13 kan skickas." | Kod | "Kontrollera fullmakt och avtal innan begäran skickas." |

### app/admin/customers/intake (kundintag)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/customers/intake/page.tsx | "Automatiska utskick: Blockerade / inställningar saknas" | Snedstreck och tvetydigt | "Automatiska utskick är avstängda eftersom inställningar saknas" |
| components/admin/customers/CustomerIntakeForm.tsx:624-625 | "tekniskt eller formatmässigt fel" [K] | Oklart | "Uppgifterna har fel format" |
| components/admin/customers/CustomerIntakeForm.tsx:1476 | "Befintligt kund-ID" [K] | Id-begrepp | "Befintlig kund (sök på namn eller kundnummer)" |
| components/admin/customers/CustomerIntakeForm.tsx:1386/1403 | "Fullmaktsstatus" / "Kundbekräftelse" [K] | Oklart | "Har kunden lämnat fullmakt?" / "Har kunden bekräftat?" |
| components/admin/customers/CustomerIntakeForm.tsx:1530 | "Standardval för uppgiftsbegäran" [K] | Oklart | "Vilka uppgifter ska hämtas från nätägaren?" |
| components/admin/customers/CustomerIntakeForm.tsx:1564 | "Skapa och markera som blockerad" [K] | Oklart | "Spara kunden men vänta med utskick" |

### Fakturainställningar

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/billing/settings/DueDayDeviationForms.tsx:76 | Fältet "Kund-ID" kräver ett rått UUID | Rått id | Kundsökning på namn eller kundnummer |
| app/admin/billing/settings/DueDayDeviationForms.tsx:61 | Listan visar customerId när namn saknas | Rått id | "Okänd kund" |
| app/admin/billing/import/page.tsx:26 | (kolumnen company_id finns i select; själva texterna är nu rättade) | Ingen synlig text | Inget |

### Övriga sidor som elbolagen når

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/operations/sync/page.tsx:129 | "Operations Core" | Engelska | Ta bort |
| app/admin/operations/sync/page.tsx:139 | Länken "Till operations" | Engelska | "Till leveransflöden" |
| app/admin/operations/sync/page.tsx:163-164 | "SaaS-scope", "company/tenant-scope", "Superadmin får överblick, men ett elbolag ska bara se…" | Utvecklartext, engelska och ordet "superadmin" | Ta bort hela rutan |
| app/admin/operations/sync/page.tsx:168 | "När switchen är aktiv ska mätvärden och billing-underlag kopplas…" | Engelska och utvecklarplan | Ta bort, eller "Efter bytet kopplas mätvärden och fakturaunderlag till kundkortet." |
| components/admin/operations/CustomerSyncBoard.tsx:153 | "route" | Engelska | "anslutning" |
| app/admin/operations/automation/page.tsx:54 | "blocker-…" | Anglicism | "hinder" |
| app/admin/operations/automation/page.tsx:95 | "Batch 2B" [K] | Utvecklarrest | Ta bort |
| app/admin/operations/integrity/page.tsx:231/1089 | "Köa redo switchar" | Engelska | "Starta klara leverantörsbyten" |
| app/admin/operations/integrity/page.tsx:290 | "Öppna operations" | Engelska | "Öppna leveransflöden" |
| app/admin/operations/integrity/page.tsx:933 | "handoff" | Engelska | "överlämning" |
| app/admin/operations/integrity/page.tsx:1053/1169 | "failed requests, failed billing underlays…" | Engelska | "misslyckade begäranden, misslyckade fakturaunderlag…" |
| app/admin/operations/integrity/page.tsx:1081 | "site/mätpunkt" | Engelska | "anläggning eller mätpunkt" |
| app/admin/operations/integrity/page.tsx:1099/1110 | "pending_signature eller signed", "move_in eller move_out_takeover" | Råa enum-värden | "väntar på underskrift eller signerat", "inflytt eller övertagande vid utflytt" |
| app/admin/operations/integrity/page.tsx:1180/1203 | "Billing-underlag" | Engelska | "Fakturaunderlag" |
| app/admin/operations/ready-to-execute/page.tsx:291 | "Bytesärende ${request.id}" | Rått id | "Leverantörsbyte för {kundnamn}" |
| app/admin/outbound/missing-billing-underlays/page.tsx:121-122 | "Bulk: saknade billing-underlag … köa outbound" | Engelska | "Saknade fakturaunderlag – skicka alla" |
| app/admin/outbound/missing-meter-values/page.tsx:56 | "Bulk: saknade mätvärden" | Engelska | "Saknade mätvärden – begär alla" |
| app/admin/outbound/ready-switches/page.tsx:78-79 | "Bulk: redo för byte … leverantörsbytesrequests … switchärenden" | Engelska | "Klara leverantörsbyten – starta alla" |
| app/admin/outbound/ready-switches/page.tsx:97 | "Redan outbound-köade" | Engelska | "Väntar redan på att skickas" |
| app/admin/ediel/operational-cases/page.tsx:161 [?] | "· Bolag ${row.company_id}" | Rått id | Bolagsnamnet, eller ta bort i bolagsvyn |
| app/admin/billing/underlays/[id] | "priskälla: ${source_type}", "komponent", "beräkning" | Råa metadata [DB] | Mappa till "Pris från avtal / spotpris" osv. |
| app/admin/billing/underlays/GenerateUnderlayForm.tsx:39 [?] | "Idempotency-Key" | Engelska och teknisk text (kan vara dold) | Ta bort ur gränssnittet |
| app/admin/billing/quality/page.tsx | "Kundredo-score" | Engelska | "Andel kunder klara för fakturering" |
| app/admin/contracts/page.tsx:327 | "låsta av superadmin" | Ordet "superadmin" i en bolagsvy | "låsta av Gridex" |
| app/admin/contracts/page.tsx:367 | "${n} blockerare" | Anglicism | "${n} hinder" |
| app/admin/contracts/villkorsandring/page.tsx:27 | "Avtalets id" (fritext) | Rått id | Väljare för avtal per kund |
| app/admin/website-applications/page.tsx:484 | "klistra in verifierat UUID" | Teknisk text | Kundsökning |
| app/admin/website-applications/page.tsx:801 | "Avtal: {contract_id}" | Rått id | "Avtal kopplat" eller avtalsnamn |
| app/admin/website-applications/actions.ts:372 | "verifieras innan automation" | Jargong | "kontrolleras innan något skickas automatiskt" |
| app/admin/customer-login/actions.ts:159 [V] | "Personal-API:t" | Teknisk text | "inloggningen för personal" |
| components/admin/customers/CustomerProfileCard.tsx:377 [?] | "Z05LK/UTILTS E66" | Koder | "mätvärden från nätägaren" |
| components/admin/customers/CustomerProfileCard.tsx:476 [?] | "retention/GD…" | Engelska | "lagringstid" |
| components/admin/analytics/CustomerPortfolioViews.tsx:180 | "UNKNOWN" | Engelska och rått värde | "Okänt" |
| app/admin/analytics/forecast | "SE-område" | Kod | "Elområde (SE1–SE4)" |
| app/admin/analytics/reports | "CSV-exporter" | Filformat | "Exportera till Excel (CSV)" |
| components/admin/customers/CustomerBulkImportPanel.tsx | CSV-texter | Filformat utan förklaring | "fil från Excel (CSV)" |
| app/admin/audit/page.tsx | Reservtexterna "Händelse registrerad" [K] och "Verksamhetsuppgift" | Vaga | "Ändring sparad" / beskriv vad som ändrades |

### Ediel-sidor som elbolagen når (formulär)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/ediel/ai-list/page.tsx:315-351 | "Receiver Ediel ID", "Receiver email", "Supplier Ediel ID", "BRP Ediel ID", "Communication route ID", "Valfri override", "Valfri route override" | Engelska, koder och id | "Mottagarens id på elmarknaden", "Mottagarens e-post", "Elhandlarens id", "Balansansvarigs id", ta bort route/override |
| app/admin/ediel/brp-bortfall:60 | "Anläggningens ID (UUID)" | Rått id | Anläggningsväljare |
| app/admin/ediel/business-incidents/workspace.tsx | "Incidentens ID", fält för meddelande-ID | Råa id | Väljare eller länk från ärendet |
| app/admin/ediel/contract-originals/page.tsx:14/16 | "Avtals-ID", "Utgivarens källoriginal (JSON, högst 10 MiB)", "MiB", "Registrerad utgivarnyckel", "Registrerat representationsmandat" | Id, filformat och fackord | Avtalsväljare, "Signerad fil från utfärdaren (högst 10 MB)", "Utfärdarens nyckel", "Fullmakt att företräda" |
| app/admin/ediel/customer-source-agreements | "Utfärdarkvitto (JSON)", "Arkiverat underlags-ID"; råa id i listval (page:17) | Filformat och id | "Kvitto från utfärdaren", väljare med namn |
| app/admin/ediel/customer-record-retention/workspace.tsx:11 | Rått targetId i listval | Rått id | Kundnamn |
| app/admin/ediel/message-content-retention | "Storage-rensning", "MIME", "payload-ID", "Källhash/Målhash/Beslutshash", "bytes" | Teknisk text och engelska | Visa bara "Rensning av gamla meddelanden" och resultatet. Ta bort hash/MIME |
| app/admin/ediel/process-watches | "Källmeddelandets ID" | Rått id | Väljare |
| app/admin/ediel/prodat-recovery | "ACK", "EDIFACT", "scope", "fält 226" | Koder och engelska | "bekräftelse", "meddelande", "omfattning", ta bort fältnummer |
| app/admin/ediel/regulated-supply / requested-changes | "avtals-ID", "Underlaget måste vara PDF, text eller JSON" | Id och filformat | Avtalsväljare, "Underlaget måste vara en PDF eller textfil" |
| app/admin/ediel/requested-customer-changes:13 | Rått `p.id` | Rått id | Kundnamn och datum |
| app/admin/ediel/signed-brp-declarations | "BRP-källoriginal", "Utfärdarkvitto (JSON)", "underlags-ID", "MiB" | Koder, id och filformat | "Avtal om balansansvar", "Kvitto från utfärdaren" |
| app/admin/ediel/supply-rescission-sources:21 | Rått id i listval | Rått id | Namn och datum |
| app/admin/ediel/energy-sharing | "Anläggnings-id (18 siffror)", "Kund-id (valfritt)", "Mätpunkts-id" | Id-begrepp | "Anläggnings-id (18 siffror)" kan stå kvar. "Kund (valfritt)" som väljare, "Mätpunktsnummer" |

### GDPR

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/gdpr/[caseId], app/admin/gdpr/restrictions/[restrictionId] | Underrubriken faller tillbaka på rått `customer_id` | Rått id | "Kund utan namn" |
| app/admin/gdpr/page.tsx:131 | "Kundnummer eller kund-id" | Id-begrepp | "Kundnummer" |
| app/admin/gdpr/page.tsx:311 | "Loggen innehåller bara id…" | Teknisk text | "Loggen innehåller inga personuppgifter." |
| app/admin/gdpr/page.tsx | "Importera raderingslogg (JSON)" [K] | Filformat | "Läs in raderingslogg" |
| app/admin/gdpr/restrictions/ediel-queue/page.tsx:94 | "Mottagare (Ediel-id)" | Teknisk text | "Mottagare (id på elmarknaden)" |
| app/admin/gdpr/restrictions/ediel-queue/page.tsx:42 | "Ange id:t" | Id-begrepp | "Välj mottagare" |

### Felmeddelanden från server actions (visas i rutor eller toast för elbolagen)

| file:line | nuvarande text | problem | förslag |
|---|---|---|---|
| app/admin/customers/[id]/actions.part-1..4.ts | "Customer ID saknas", "Customer ID eller site ID saknas" | Engelska och id | "Kunden kunde inte hittas. Ladda om sidan." |
| app/admin/customers/[id]/actions.part-2.ts:575 | "Kör den senaste OPS-migrationen. Referens: ${traceId}" | Utvecklarinstruktion | "Något gick fel. Kontakta support och ange referens ${traceId}." |
| app/admin/customers/[id]/switch-actions.ts:85 | "message_type/step måste vara Z03, Z05 eller Z09" | Fältnamn och koder | "Ogiltigt steg i leverantörsbytet." |
| app/admin/customers/[id]/switch-actions.ts:53 | "Z03 kan inte skickas ännu: sändfönster eller readiness blockerar" | Kod och engelska | "Bytet kan inte skickas än. Det är för tidigt, eller så saknas uppgifter." |
| app/admin/customers/[id]/switch-create-actions.ts:262-280 | Texter om outbound/route | Engelska | "utskick" / "anslutning" |
| app/admin/customers/actions.part-1.ts:501/547/591 | "superadmin/importflödet", "Superadmin måste verifiera aktör, Ediel-ID och route" | Ordet "superadmin" och engelska | "Gridex behöver kontrollera nätägarens uppgifter. Kontakta support." |
| app/admin/customers/actions.part-2.ts:292 | "kör ny readiness-check" | Engelska | "kontrollera igen" |
| app/admin/customers/actions.part-2.ts:1072/1117/1120 | "correlation_id", "efter commit" | Teknisk text | "Ändringen sparades men uppföljningen misslyckades. Kontakta support." |
| app/admin/customers/actions.part-3.ts:98 | "masterdata" | Engelska | "grunduppgifter" |
| app/admin/customers/actions.part-3.ts:833 | "normaliserad payload" | Teknisk text | "uppgifterna" |
| app/admin/customers/duplicates/actions.ts:68 | "Merge mellan olika bolag/tenants" | Engelska | "Kunder i olika bolag kan inte slås ihop." |
| app/admin/cis/actions.ts | "Outbound … uppdaterad till ${status}", "customer_id krävs", "Route kan inte sparas utan tenant-scope", "Switch request hittades inte" | Engelska, fältnamn och rå status | "Utskicket uppdaterades", "Välj en kund", "Välj bolag först", "Leverantörsbytet hittades inte" |
| app/admin/outbound/unresolved/actions.ts | "company_id … tenant-användare", "outbound request" | Engelska och fältnamn | "Utskicket tillhör inte ditt bolag", "utskick" |
| app/admin/operations/actions.ts:172+ | "Task ID saknas", "Switch request ID saknas" | Engelska | "Uppgiften hittades inte. Ladda om sidan." |
| app/admin/operations/actions.ts:361 | "från draft till queued … processing" | Råa statusvärden | "Ärendet kunde inte startas i sitt nuvarande läge." |
| app/admin/operations/actions.ts:505/572 | "PRODAT Z04", "ready-to-execute-kön" | Koder och engelska | "kunduppgifter till nätägaren", "listan över klara åtgärder" |
| app/admin/customers/[id]/profile-actions.part-1.ts:54 | "Endast platform admin…" | Ordet "platform admin" | "Bara Gridex kan ändra detta." |
| app/admin/contracts/actions.ts:1050 | "Dry-run klar" | Engelska | "Provkörningen är klar" |
| app/admin/webhooks/policy.ts | "Webhook delivery köades om" | Engelska | "Notisen skickas igen" |
| app/admin/billing/actions.ts:61 | "Tenant saknas." | Engelska | "Välj bolag först." |
| app/admin/billing/ai-parser/actions.ts | "extraction_id saknas" | Fältnamn | "Dokumentet hittades inte. Ladda om sidan." |
| app/admin/billing/import/actions.ts:123 | "blockerade/felaktiga rader" | Snedstreck | "rader med fel" |
| app/admin/customers/[id]/grid-owner-import-actions.ts:92 | "JSON-filen måste innehålla en array av objekt" | Teknisk text | "Filen har fel format." |
| components/admin/customers/CustomerContactsAddressesCard.tsx:86/200 | "customer_id saknas" | Fältnamn | "Kunden kunde inte hittas. Ladda om sidan." |
| app/admin/customer-login/actions.ts:159 [V] | "Personal-API:t" | Teknisk text | Se ovan |

---

## Kontrollerat och rent, eller bara för Gridex (ingen åtgärd)

- `app/admin/outbound/unresolved`: elbolagen ser bara den förenklade listan (`showTechnicalDetails` är falskt), och den är ren. Texterna om route och scope visas bara för Gridex.
- `app/admin/events/page.tsx:225`: "jobb: {customerOperationJobId}" visas bara för Gridex.
- `app/admin/customer-login/page.tsx:49`: "Teknisk inloggningskonfiguration · superadmin" och `CustomerLoginSetup` (Client-ID, aud, sub) visas bara för Gridex. Elbolagen ser `CustomerLoginStatus`.
- `components/admin/customers/InfoRequestProcessDetails.tsx`: koder som "Z02 eller negativ APERAK", "Teknisk CONTRL" och "SMTP-acceptans" visas bara när `showTechnicalDetails` är sant. Elbolagen ser enkla texter.
- `app/admin/customers/page.part-2.tsx:375`: "Kund-ID" och filtret "Testkunder" visas bara för Gridex.
- `app/admin/page.tsx`: "Ediel Center", "PRODAT, UTILTS…", "Hantera tenantprofil", "Kontrollera routes" och "superadmin-yta" visas bara för Gridex.
- `app/admin/operations/switches/[id]` (SupplierSwitchBusinessView), `app/admin/metering` (MeteringBusinessView), `app/admin/billing/integrations` (BusinessView) och `CustomerSitesBusinessView` är rena.
- `app/admin/customers/intake/page.tsx:33` "Customer registration options failed" skrivs bara till konsolen (`console.error`) och syns inte.
- Rättade under arbetet: översiktens "trigga", "partnerhandoff", "operations- eller Ediel-flöden" och "Endast testprofil"; `billing/ai-parser` ("AI/OCR-granskning", "Kund-id"); `billing/import` ("normalisera rader"); villkorsändringens "?company=<bolagets id>"; arbetskön "inga uppgiftsbegäran ännu".

## Sammanställning

| kategori | antal rader |
|---|---|
| Meny och sidtitlar (avsnitt 1) | 42 |
| Knappar, statusetiketter och nyckeltal (avsnitt 2) | 85 |
| Hjälptexter, formulär och felmeddelanden (avsnitt 3) | 133 |
| **Totalt** | **260** |

- Redan kända [K]: 26.
- Villkorad synlighet [V]: 4.
- Ej verifierad synlighet [?]: 4.
- Text från databasen [DB]: 5.
- Typer (ungefärligt, en rad kan räknas i flera typer):
  - engelska ord och anglicismer: cirka 100;
  - koder (Z03, E66, PRODAT, UTILTS, APERAK, CONTRL, CRL, MIME, RFF+LI, BRP, AI/BI): cirka 35;
  - råa id/UUID eller råa enum- och statusvärden: cirka 45;
  - "superadmin" / "platform admin" i bolagsvyer: 7;
  - utvecklarrester (Batch 2B, migration, testvärden, SaaS-scope och liknande): cirka 10;
  - olika ord för samma sak: cirka 20 par.
