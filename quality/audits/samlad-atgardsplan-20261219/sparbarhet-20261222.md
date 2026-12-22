# Spårbarhet: varje krav till faktisk status

Gren b4ecd55b7d. "Kod läst" = öppnad i denna granskning. Tom kontroll = status från plan/PR, inte omprövad.

| Källa | Klar | Kvar, i planen | Kvar, SAKNAS i planen | Ersatt/avfärdad | Codex/Ediel | Summa |
|---|---|---|---|---|---|---|
| AVT | 62 | 18 | 11 | 5 | 6 | 102 |
| Fullmaktsplanen | 20 | 3 | 11 | 1 | 13 | 48 |
| Fakturaplanen | 8 | 6 | 1 | 0 | 0 | 15 |
| Fakturafynd | 15 | 10 | 0 | 0 | 1 | 26 |
| Avtalsplanen | 8 | 5 | 5 | 2 | 0 | 20 |
| Huvudplanen | 34 | 54 | 67 | 1 | 3 | 159 |
| Fyndregister | 12 | 8 | 7 | 0 | 1 | 28 |
| §9 dataefterhantering | 1 | 0 | 2 | 3 | 1 | 7 |
| §13 och mallplanen | 17 | 11 | 11 | 2 | 1 | 42 |
| Ägarens meddelanden | 33 | 8 | 0 | 1 | 0 | 42 |
| **Summa** | 210 | 123 | 115 | 15 | 26 | 489 |

## AVT

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| AVT-001 P0 | Bolagets publicering kan återanvända fel version | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-002 P0 | Standardmallar har ett eget versionsfel | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-003 P1 | Välj exakt vilka produkter en ny bolagstext gäller | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-004 P1 | Bevara elbolagets original och godkännande | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-005 P1 | Ersättning är förvald i redigeraren | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-006 P1 | Tillägg utan bas gäller en äldre kodväg | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-007 P0 | Administratören kan få fel besked om publicering | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-008 P1 | Loggfel kan passera efter ändring | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 (#1537) |  |
| AVT-009 P0 | Baspris kan dölja avgifter i både visning och beräkning | Kvar, SAKNAS i planen | lib/pricing/priceSourceResolver.ts:900-908,1162 (basrader räcker, 0 avgiftsrader ger ingen varning); visningen döljer 5 öre och 32 kr (körprov) | kod läst |
| AVT-010 P1 | Fem öre behöver en angiven momsgrund | Kvar, SAKNAS i planen | Visning "exkl. moms" klar (frozenPriceDisplay.ts:92). Inmatning anger inte moms: components/admin/customers/contracts/ContractForms.tsx:724,742; CustomerIntakeForm.tsx:1223-1225; ContractOfferAdminForm.tsx:572,687 | kod läst |
| AVT-011 P1 | Enkla prisfält återges ofullständigt | Klar | Startavgift i prissnapshot och resolver: priceSourceResolver.ts:1098-1121 | kod läst |
| AVT-012 P1 | Prisavvikelse upptäcks bara för vissa fält | Kvar, SAKNAS i planen | lib/customer-contracts/pricingValidation.ts:36-46 jämför bara fyra priser | kod läst |
| AVT-013 P1 | Mixpris kräver ett uttalat underlag för påslaget | Kvar, SAKNAS i planen | Ingen beräkningsbas för påslaget per produkt hittad; §4 nämner den inte | inte uttömmande sökt |
| AVT-014 P0 | Rabatten kan leva kvar en trettonde månad | Klar | campaignCoversPeriod, priceSourceResolver.ts:275-298 (kalendermånader) | kod läst |
| AVT-015 P1 | Fjorton dagars uppsägning kan inte uttryckas i månadsfält | Klar | lib/customer-contracts/contractTerm.ts, 20261222620000 (rest R9/R10 klar) | kod läst |
| AVT-016 P1 | Slutdatum kan få Mix att kallas bundet | Klar | contractTerm.ts, 20261222620000 | kod läst |
| AVT-017 P1 | 20 dagar stöds men är inte garanterat per avtal | Kvar, i planen | §4 Pris och faktura |  |
| AVT-018 P1 | Hel månadsavgift måste räknas en gång | Kvar, i planen | §4 Pris och faktura |  |
| AVT-019 P1 | En totalsumma per kWh behöver kunna härledas | Kvar, SAKNAS i planen | Slutpris per kWh med redovisad uppdelning; i §13 11v som kö men inte i §4 |  |
| AVT-020 P0 | Registrerat ändringsbesked måste styra när priset får användas | Kvar, i planen | §4 Pris och faktura |  |
| AVT-021 P1 | Bekräftelse och fullständigt avtal är två leveranser | Klar | Tre utskick finns (lib/email/emailEvents.ts:62). MEN sammanfattningen skickas efter signering; se beslut mot lag | kod läst |
| AVT-022 P1 | Fyll kunddata en gång och skilj offentlig text från kunddokument | Klar | lib/customer-contracts/agreementPdf.ts:341 | plan/test-hänvisning, inte omprövad |
| AVT-023 P2 | Interna nummer syns i kundens PDF | Klar | __tests__/signing-receipt-legal-choices.test.ts; rest: internt id utan avtalsnummer (§4) | plan/test-hänvisning, inte omprövad |
| AVT-024 P1 | Kundnamn kan förvanskas i PDF | Klar | __tests__/poa-document-unicode.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-025 P1 | Äldre PDF-filer har andra betalningsvillkor | Ersatt/avfärdad | Mallarna i lib/contract-documents ersätter de gamla PDF:erna; 0 avtal i produktion |  |
| AVT-026 P1 | En kryssruta ger två befogenheter | Klar | lib/customers/poaConfirmationTemplate.ts:45 | plan/test-hänvisning, inte omprövad |
| AVT-027 P1 | Webbens olika bevisnivåer är avsiktliga | Ersatt/avfärdad | "Behåll" (historik §4): avsiktliga nivåer |  |
| AVT-028 P1 | Länkens giltighet är låst till tolv månader | Klar | 20261222180000 + valbar giltighet; rest valet på två ställen (§4) | kod läst |
| AVT-029 P0 | Återkallelse måste nå operativa uppdrag | Codex/Ediel | §4 Fullmakt: gemensam spärr före varje användning; ingen gridex_assert_message_power_of_attorney i migrationerna | kod läst |
| AVT-030 P1 | Originalkontroller finns och måste överleva mallbytet | Ersatt/avfärdad | "Behåll" (historik §4) |  |
| AVT-031 P0 | Samma ånger bedöms olika i olika kanaler | Klar | lib/customer-legal/portalWithdrawal.ts:348-370, 20261222100000 | kod läst |
| AVT-032 P0 | Tidigare samtycke kan ligga kvar som bevis för ny risktext | Klar | lib/customer-legal/dynamicPriceConsent.ts:8, 20261222700000 | plan/test-hänvisning, inte omprövad |
| AVT-033 P1 | Samtycke före signering behöver knytas till rätt försök | Klar | lib/customer-legal/dynamicPriceConsent.ts:8, 20261222700000 | plan/test-hänvisning, inte omprövad |
| AVT-034 P1 | Äldre signeringslänkar återkallas redan i ett flöde | Klar | Signeringssidan visar pris och dokument; plan §4 | plan/test-hänvisning, inte omprövad |
| AVT-035 P1 | Portalens ångerfunktion finns redan | Klar | plan §4 Ånger | plan/test-hänvisning, inte omprövad |
| AVT-036 P2 | Webbens ordinarie erbjudande väljer rätt paket | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 |  |
| AVT-037 P1 | Webbintag och bekräftelse läser tid från olika håll | Klar | contractTerm.ts, 20261222620000 | kod läst |
| AVT-038 P1 | Kundportalen visar bara ett av två pristillägg | Kvar, SAKNAS i planen | app/portal/avtal/page.tsx:401-405: `spot_markup ?? variable_fee` visar bara den ena; 5+3 öre visas som 5, 0+3 som 0 | kod läst |
| AVT-039 P1 | Elhandelsföretag och varumärke behöver hållas isär | Klar | lib/tenant/customerFacingSupport.ts:34 | kod läst |
| AVT-040 P1 | Obligatoriska egna villkor måste kunna blockera standardval | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 |  |
| AVT-041 P1 | Gridex kan vara den som lägger in villkoren | Klar | plan §4 | plan/test-hänvisning, inte omprövad |
| AVT-042 P1 | Det behövs en tydlig väg tillbaka till standard | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 |  |
| AVT-043 P0 | Obligatorisk företagsfullmakt blockerar signeringslänken | Klar | __tests__/poa-signing-link-service.test.ts, 20261222190000 | kod läst |
| AVT-044 P0 | Avböjd fullmakt kan listas som accepterad | Klar | __tests__/signing-receipt-legal-choices.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-045 P0 | Faktisk leveransstart loggas som uttrycklig begäran | Klar | lib/customer-legal/portalWithdrawal.ts:7-9,363-370 | kod läst |
| AVT-046 P0 | Det granskade portalflödet visar inte ett fullständigt mottagningsbevis | Klar | lib/customer-legal/portalWithdrawal.ts:7-9,363-370 | kod läst |
| AVT-047 P0 | Ånger i portalen behöver ett spårbart operativt ärende | Klar | lib/customer-legal/portalWithdrawal.ts:7-9,363-370 | kod läst |
| AVT-048 P1 | Blanksteg tolkas som noll kronor | Kvar, SAKNAS i planen | lib/pricing/snapshotComponents.ts:8-15: "  " blir 0; körprov gav amount: 0 | kod läst |
| AVT-049 P1 | En tom lista återinför katalogens tillval | Kvar, SAKNAS i planen | lib/customers/intakePriceSnapshot.ts:57 och app/admin/customers/actions.part-2.ts:1018 | kod läst |
| AVT-050 P2 | Genvägen till villkor pekar på fel avsnitt | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 |  |
| AVT-051 P1 | Dubblettskyddet har en dygnsgräns | Klar | 20261222100000_portal_withdrawal_case.sql | kod läst |
| AVT-052 P1 | En delad länk kan visa endast bolagets tillägg | Kvar, i planen | §4 Villkor och bolag; väntar Ä9 |  |
| AVT-053 P0 | Uteblivet slutbesked registreras som skickat | Codex/Ediel | §4 Utskick |  |
| AVT-054 P1 | Nytt slutdatum kan döljas av en äldre registrering | Codex/Ediel | §4 Utskick |  |
| AVT-055 P1 | Slutbeskedet behöver beskriva den verkliga följden | Codex/Ediel | §4 Utskick |  |
| AVT-056 P1 | Utan startdag flyttas en begränsad rabatt framåt | Kvar, SAKNAS i planen | priceSourceResolver.ts:287: utan activeFrom används perioden som start; körprov gav true för oktober 2030 | kod läst |
| AVT-057 P1 | Kundens egen adress kan föreslås som supportadress | Klar | lib/tenant/customerFacingSupport.ts:1 | kod läst |
| AVT-058 P1 | Fakturaköp och byte av avtalspart kräver olika beslut | Kvar, SAKNAS i planen | Fakturaköp skilt från byte av avtalspart; bara §13 11v som kö |  |
| AVT-059 P0 | Prismotorn accepterar en separat fakturaavgift för el | Klar | lib/pricing/electricityInvoiceFee.ts | kod läst |
| AVT-060 P1 | Rabattens slut saknas i den testade pristexten | Klar | lib/customer-contracts/frozenPriceDisplay.ts:96-118 | kod läst |
| AVT-061 P0 | Första PDF kan få uppgifter från en senare bolagsprofil | Klar | 20261222130000_freeze_poa_acceptance_parties.sql; lib/customers/poaDocuments.ts:295 | kod läst |
| AVT-062 P1 | Fullmaktsbeviset saknar egna fält för giltighet och uttagspunkt | Klar | 20261222130000; __tests__/poa-document-frozen-parties.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-063 P0 | Tom lista kan räcka för leverantörsbyte | Klar | 20261222110000_poa_ended_state_and_signed_evidence_guard.sql:20,90-92 | kod läst |
| AVT-064 P1 | Kontrollsumman för bevisuppgifterna täcker bara vissa fält | Klar | __tests__/poa-document-evidence-fingerprint.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-065 P1 | Vissa kundnamn stoppar fullmaktsfilen | Klar | __tests__/poa-document-unicode.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-066 P1 | Återläsning bevarar originalet och upptäcker ändrade filbytes | Ersatt/avfärdad | "Behåll" (historik §4) |  |
| AVT-067 P0 | Ett signerat byte kan ge bredare operativa rättigheter | Klar | lib/customer-operations/manualGridOwnerSendGuards.ts:73-130; poaConfirmationTemplate.ts:45 | kod läst |
| AVT-068 P1 | Arkivläsning fungerar olika i administration och portal | Klar | __tests__/poa-document-read-only.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-069 P1 | Uppladdat original och senare komplettering kan bedömas olika | Klar | lib/customers/poaDocuments.ts:245 | plan/test-hänvisning, inte omprövad |
| AVT-070 P1 | Olika mottagare behöver olika informationsmängd | Klar | lib/customers/poaRecipientExtract.ts:3 | plan/test-hänvisning, inte omprövad |
| AVT-071 P0 | Signerat, arkiverat och användbart är olika tillstånd | Codex/Ediel | §4 Fullmakt: gemensam spärr före varje användning; ingen gridex_assert_message_power_of_attorney i migrationerna | kod läst |
| AVT-072 P1 | En nyare post kan påverka ett tidigare giltigt mandat | Ersatt/avfärdad | Ägarbeslut 2026-12-19: nyare väntande blockerar äldre |  |
| AVT-073 P0 | Ett sammanhållet avtal med fullmakten först | Klar | Mallflödet kopplat till signering: lib/customer-contracts/contractTemplateSigning.ts. Rest: webbansökan/partner (§4) | kod läst |
| AVT-074 P0 | Ett separat utdrag måste kunna styrkas mot originalet | Klar | lib/customer-portal/poaArchiveRead.ts:183 | plan/test-hänvisning, inte omprövad |
| AVT-075 P0 | Nätägarens slutkontroll jämför inte fullmaktens anläggning | Klar | manualGridOwnerSendGuards.ts:434 | kod läst |
| AVT-076 P0 | Ett avbrutet nätärende kan nå sändningssteget | Klar | manualGridOwnerSendGuards.ts:402 | kod läst |
| AVT-077 P0 | Första mejlet kan passera med noll eller två filer | Klar | manualEmailOutbox.ts:421-440 exakt en bilaga, samma bytes | kod läst |
| AVT-078 P0 | Den sista kontrollen binder inte bilagans bytes till arkivets filhash | Klar | manualEmailOutbox.ts:428-440 sha256 | kod läst |
| AVT-079 P0 | Ändamålet för inhämtning av nätuppgifter kan härledas för brett | Klar | manualGridOwnerSendGuards.ts:70-130 | kod läst |
| AVT-080 P1 | Verifierad elhandlare är inte samma sak som särskild fullmaktsadress | Klar | manualGridOwnerSendGuards.ts:257; 20261222200000 | kod läst |
| AVT-081 P1 | Avsändare och svarsadress kan ändras efter köläggning | Klar | manualGridOwnerFollowUps.ts:389 | plan/test-hänvisning, inte omprövad |
| AVT-082 P1 | Köposten läses innan arbetaren reserverar den | Klar | manualEmailOutbox.ts:402 | plan/test-hänvisning, inte omprövad |
| AVT-083 P1 | Fullmaktens händelselogg kan sakna ett köat utskick | Klar | __tests__/manual-mail-guard-purpose-selection.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-084 P1 | Återköning av osäker leverans behöver bättre beslutsunderlag | Klar | manualEmailOutbox.ts:183 | plan/test-hänvisning, inte omprövad |
| AVT-085 P1 | Kundkortets tidslinje saknar en direkt kedja för manuella mejl | Klar | components/admin/customers/document-card/helpers.ts:675 | plan/test-hänvisning, inte omprövad |
| AVT-086 P1 | Öppna original och lämna ut kopia behöver särskild spårbarhet | Klar | app/api/admin/customer-documents/[documentId]/route.ts:126 | plan/test-hänvisning, inte omprövad |
| AVT-087 P0 | Dokumentet tappar avtalsreferensen mellan Ops och webben | Klar | lib/customer-portal/publicDto.ts:102,470,544 | kod läst |
| AVT-088 P1 | Fullmaktslistan använder samma rubrik för olika uppdrag | Klar | lib/customer-contracts/onlineSigning.ts, 20261222710000 | plan/test-hänvisning, inte omprövad |
| AVT-089 P1 | Översikten väljer en fullmakt för hela kundprofilen | Klar | publicDto.ts, lib/customers/poaPurposes.ts | plan/test-hänvisning, inte omprövad |
| AVT-090 P1 | Hela historiken och kundens kopia måste gå att återfinna | Klar | publicDto.ts, apiData.ts | plan/test-hänvisning, inte omprövad |
| AVT-091 P0 | Nätavtalets innehavare behöver styrkas före det bindande steget | Kvar, i planen | §4 Signering. Endast observation: 20261212530000 skapar uppgift; gridAgreementGap saknar anropare | kod läst |
| AVT-092 P0 | Kryssen kunde ligga kvar när bolag, person eller anläggning ändrades | Kvar, i planen | Webb; §4 "webbens del" (inte uttryckligen AVT-092) |  |
| AVT-093 P0 | Webbflödet skiljer inte ut ett rent informationsuppdrag | Klar | publicDto.ts:399 | plan/test-hänvisning, inte omprövad |
| AVT-094 P0 | Kvartspris behöver ett spårbart eget samtycke även vid webbköp | Klar | lib/website/customerApplicationSchemas.ts:321 | plan/test-hänvisning, inte omprövad |
| AVT-095 P0 | Konsumentens slutknapp behöver en tydlig betalningsskyldighet | Klar | onlineSigning.ts:276 | plan/test-hänvisning, inte omprövad |
| AVT-096 P0 | Samma anläggningsuppgifter gav både byte och inflyttning | Kvar, SAKNAS i planen | customerSiteProcessContext.ts:841-850 (leverantör okänd => byte) mot supplierSwitchOrchestration.ts:795 och automation.part-3.ts:150 (inflyttningsdatum => move_in). Kommentar rad 946 säger att det lämnats | kod läst |
| AVT-097 P0 | Två kontroller ger olika besked om vilket avtal fullmakten gäller | Klar | __tests__/site-process-contract-authorization.test.ts | plan/test-hänvisning, inte omprövad |
| AVT-098 P1 | En äldre relevant fullmakt faller bort bakom 20 andra poster | Klar | samma test | plan/test-hänvisning, inte omprövad |
| AVT-099 P1 | Skapandedag kan visas som godkännande och återkallelsedag falla bort | Klar | publicDto.ts | plan/test-hänvisning, inte omprövad |
| AVT-100 P1 | Vyn Godkännanden hämtade 50 av 51 fullmakter utan varning | Klar | publicDto.ts:145 | plan/test-hänvisning, inte omprövad |
| AVT-101 P0 | Avtalspartens Ediel-id måste följa varje faktiskt leverantörsbyte | Codex/Ediel | historik §4: Codex; står inte i §4 i nuvarande plan |  |
| AVT-102 P0 | Ett annat ärende på samma anläggning kan styra datum, process och nätägare | Klar | customerSiteProcessContext.ts:725,819,341: flera ärenden/mätpunkter/avtal ger granskning | kod läst |

## Fullmaktsplanen

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| L1 | Slutlägen i databasen | Klar | 20261222110000 |  |
| L2 | Integrationssynken återupplivar inte | Klar | 20261222110000; plan §4 |  |
| L3 | Granskningsärenden | Klar | 20261222120000, 20261222832000 |  |
| L4 | Kö för insamling av fullmakt | Ersatt/avfärdad | Ägarbeslut: egen länk. lib/customers/poaSigningLink.ts, sitePoaReadiness. Koden collect_power_of_attorney_manually (lib/website/poaCompletionRequest.ts:28) har fortfarande ingen läsare |  |
| L5 | E3: unik träff, egna referenser | Codex/Ediel | Inte i nuvarande §4 |  |
| L6 | OCR-fält till granskning, AI per bolag | Kvar, SAKNAS i planen | Ingen bolagsinställning hittad |  |
| L7 | Gemensam identitetsmodul | Kvar, SAKNAS i planen | lib/identity/swedish.ts har två anropare: lib/customers/documentAiExtraction.ts, lib/external-contracts/intake.ts |  |
| L8 | Kvitto när bekräftelsen kastar fel | Klar | plan §4 Ånger |  |
| L9 | Småanmärkningar | Kvar, SAKNAS i planen | Inte uppräknade i nuvarande plan |  |
| Steg 0 | Baslinje | Klar | fm §2.1 |  |
| Steg 1a | Ingen återaktivering | Klar | main (#1546) |  |
| Steg 1b | Databasspärr | Klar | 20261222110000 |  |
| Steg 2 | Verifiera | Klar | main |  |
| Steg 3 | Gemensam fullmaktsgrind i SQL | Codex/Ediel | §4 Fullmakt |  |
| Steg 4 | Webbansökans fullmaktsbegäran | Klar | main + fullmaktslänk |  |
| Steg 5 | Z01 kräver fullmakt | Codex/Ediel | §4 "gemensam spärr" (inte uttryckligen Z01) |  |
| Steg 6 | Köade meddelanden ersätts | Codex/Ediel | §4 Ånger |  |
| Steg 7/J2 | Ånger i portalen | Klar | portalWithdrawal.ts |  |
| Steg 8 | Publik intake kopplar inte | Klar | main |  |
| Steg 9 | Bekräftelse utan startdatum | Klar | main |  |
| Steg 10 | Matchningsfilter | Klar | main |  |
| Steg 11 | Flera UNH | Codex/Ediel | Inte i nuvarande §4 |  |
| Steg 12 | AI-extraktion | Klar | main; rest L6 |  |
| Steg 13 | Identitetsmodul | Kvar, SAKNAS i planen | Se L7 |  |
| Steg 14/E1 | Ediel-inkommande | Codex/Ediel | Inte i nuvarande §4 |  |
| Steg 15 | Go-live-grind (#1481) | Codex/Ediel | Inte i nuvarande §4 |  |
| Steg 16 | Ediel | Codex/Ediel | Inte i nuvarande §4 |  |
| Steg 17 | Mejltolkning 5.1–5.6 | Kvar, SAKNAS i planen | Se 5.1–5.6 |  |
| Steg 18/6A,6B | Livscykel, signeringsbevis | Klar | 20261222180000; 6B kort sikt |  |
| Steg 19 | 3.1–3.5 utgående Ediel | Codex/Ediel | Inte i nuvarande §4 |  |
| J1 | Avtalsslut registreras som skickat | Codex/Ediel | AVT-053; #1529/#1567 |  |
| J3 | Dynamisk samtyckesbevisning | Klar | 20261222160000, 700000 |  |
| J5 | Villkorsändring från plattformen | Klar | app/admin/contracts/villkorsandring, lib/customer-legal/termsChange.ts registrerar. Utskicket görs utanför systemet |  |
| J6 | Dödsbo och socialnämnd registreras | Kvar, SAKNAS i planen | Läsare lib/customer-legal/gates.ts:26,45, ingen skrivare i lib/app; final_invoice_watch stängs inte vid avbrutet |  |
| 4.2 | legal_identity_key | Klar | §4 |  |
| 4.4 | GSRN vid all inmatning och före PRODAT | Kvar, SAKNAS i planen | isValidGsrn används bara i två filer |  |
| 4.5 | Unikt kundnummer | Klar | 20261222452000 |  |
| 5.1–5.4 | Mejlsvar: nätområde, årsförbrukning, bindning, ordgränser | Kvar, SAKNAS i planen | lib/inbound-mail/** (Codex zon); nämns inte i nuvarande plan |  |
| 5.5 | OCR och personnummer till granskning | Kvar, SAKNAS i planen | Se L6 |  |
| 5.6 | Storleksgräns och egen process | Klar | lib/inbound-mail/manualMailDocumentParser.ts:59, manualMailDocumentParserWorker.cjs |  |
| 2.3/B2 | S/MIME-krav | Codex/Ediel | Beslut B2; inte i nuvarande §4 |  |
| Spår A | Fullmaktsspärrar | Kvar, i planen | Rest hos Codex |  |
| Spår B | Ånger | Kvar, i planen | Rest §4 |  |
| Spår C | Inkommande Ediel | Codex/Ediel | Inte i §4 |  |
| Spår D | Utgående Ediel | Codex/Ediel | Inte i §4 |  |
| Spår E | Identitet | Kvar, SAKNAS i planen | 4.1, 4.4 |  |
| Spår F | Livscykel och signering | Kvar, i planen | BankID uppskjutet |  |
| Spår G | Mejltolkning | Kvar, SAKNAS i planen | Våg 5 |  |

## Fakturaplanen

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| FK-01 | Kanalkoder | Kvar, i planen | §4; väntar Capway |  |
| FK-02 |  | Klar | §4 |  |
| FK-03 |  | Klar | §4 |  |
| FK-04 | Datum i svensk tid | Klar | lib/billing/invoiceApprovedDispatch.ts:507-524 |  |
| FK-05 | En rättelse stoppar inte körningen | Klar | §4, R11 |  |
| FK-06 | Sparad kopia | Kvar, i planen | §4 |  |
| FK-07 | Lagstadgad fakturainformation | Kvar, i planen | lib/customer-legal/obligations.ts:145 utan anropare. Ligger sist i §6 |  |
| FK-08 | Fakturor på kundkortet | Kvar, i planen | §4 |  |
| FK-09 | Gränstimmen | Klar | §4 |  |
| FK-10 | Fil, OCR | Kvar, i planen | §4 |  |
| FK-11 |  | Klar | §4 |  |
| FK-12 |  | Klar | §4 |  |
| FK-13 | U3 Codex, U4 klar | Kvar, i planen | underlayEngine.ts:1662 |  |
| FK-14 | Momskoder | Klar | lib/integrations/billing/capway/payloadBuilder.ts:65-73 |  |
| FK-15 | Uppföljning av #1470 (händelser), #1299, #1513 | Kvar, SAKNAS i planen | Ingen rad i §4 |  |

## Fakturafynd

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| U1 | Följer paketet; status som paketet i §4 | Klar | FK-05 |  |
| U2 | Följer paketet; status som paketet i §4 | Klar | FK-09 |  |
| U3 | Följer paketet; status som paketet i §4 | Codex/Ediel | FK-13 |  |
| U4 | Följer paketet; status som paketet i §4 | Klar | FK-13 |  |
| P1 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P2 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P3 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P4 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P5 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P6 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| P7 | Följer paketet; status som paketet i §4 | Klar | FK-12 |  |
| C1 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-01 |  |
| C2 | Följer paketet; status som paketet i §4 | Klar | FK-04 |  |
| C3 | Följer paketet; status som paketet i §4 | Klar | FK-02 |  |
| C4 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-07 |  |
| C5 | Följer paketet; status som paketet i §4 | Klar | FK-11 |  |
| C6 | Följer paketet; status som paketet i §4 | Klar | FK-14 |  |
| N1 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-10 |  |
| N2 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-10 |  |
| N3 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-10 |  |
| N4 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-10 |  |
| N5 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-01 |  |
| N6 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-10 |  |
| K1 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-06 |  |
| K2 | Följer paketet; status som paketet i §4 | Klar | FK-03 |  |
| K3 | Följer paketet; status som paketet i §4 | Kvar, i planen | FK-08 |  |

## Avtalsplanen

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| Rad 1 | #1544 | Klar | main |  |
| Rad 2 | Spårbara fakturarader | Klar | §4 FK-06-kedjan; customer_invoice_lines |  |
| Rad 3 | Manuella rader | Kvar, i planen | §4 |  |
| Rad 4 | Enhetsspärr | Kvar, i planen | §4 |  |
| Rad 5 | Brytavgift | Kvar, i planen | §4 |  |
| Rad 6 | Högsta fakturaavgift | Ersatt/avfärdad | Fakturaavgiften borttagen |  |
| Rad 7 | Avstämning efter kapad rabatt | Klar | Samma som fynd P7, FK-12 (§4); inte prövad i kod |  |
| Rad 8 | Radera oanvänt avtal | Klar | 20261219360000/400000 körda i ops-dev |  |
| Rad 9 | Radera/Arkivera i UI | Klar | components/admin/contracts/ContractDeleteControl.tsx:119,193,218 |  |
| Rad 10 | Ta bort Prismotorns "Lägg till avgift" | Kvar, SAKNAS i planen | app/admin/pricing/page.tsx:96 finns kvar |  |
| Rad 11 | Frysta rader på kundkortet | Kvar, SAKNAS i planen | frozenPriceLines används inte i components/admin/customers |  |
| Rad 12 | Partner-API saknar prisunderlag | Kvar, i planen | #1468–#1469 |  |
| Rad 13 | Extra avgifter försvinner i registrering | Kvar, SAKNAS i planen | Hänger ihop med AVT-049; ingen rad |  |
| Rad 14 | Rabatt per kund | Klar | ContractForms.tsx:302 |  |
| Rad 15 | Kampanjfält | Klar | campaignCoversPeriod |  |
| Rad 16 | Offert räknar anläggningar, faktura per avtal | Kvar, SAKNAS i planen | lib/pricing/websiteQuotes.ts:613 mot engine.ts:428 (siteCount: 1) |  |
| Rad 17 | Exempel med 0 % | Kvar, SAKNAS i planen | Nit |  |
| Rad 18 | Meny | Kvar, i planen | #1174 |  |
| Raderingslista | 12 avtal, prisböcker, prisplaner | Klar | Loggen 2026-12-19 |  |
| Raderingslista | Staging: Ediel- och E2E-bolag | Ersatt/avfärdad | Undantagna |  |

## Huvudplanen

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| H01 | PR a: granskningsdokument och planer | Klar | #1500 | status |
| H02 | PR b: kundregistrering och avtalsutskick (`c0df6a4a`, `5d639184`) | Klar | #1501 | status |
| H03 | PR c: rollstyrda länkar och formulär (`26b04982`, `6b63e641`, `bc20a56b`) | Klar | #1503 | status |
| H04 | PR d: kundportal och publika fel (`6ac6f56d`) | Klar | #1501 | status |
| H05 | PR e: tillgängliga namn på formulär (`56ee6152`), utan raden i `TenantPlatformControls.tsx` | Klar | #1502 | status |
| H06 | PR f: bolagsansvarig stänger av och återaktiverar användare (`5e965121`) | Klar | #1504 | status |
| H07 | PR g: revisionsloggen visar vem och vilken kund (`71b6f68a`). Byter tidsnummer till efter DB176 (4.4 i `plan-u | Kvar, SAKNAS i planen | #1505 utkast (revisionsloggen visar vem). Bara §13 | status |
| H08 | Lägg tillbaka raden i `TenantPlatformControls.tsx` | Kvar, SAKNAS i planen | Rad i TenantPlatformControls.tsx efter #1470 | status |
| H09 | Följ #1468 → #1471 tills de är inne. Ta över granskningsrättningar efter överlämning | Kvar, i planen | §4 Gränssnitt | status |
| H10 | API 4: engångsrättningen för partnernycklar i alla miljöer | Kvar, i planen | §6.4 körbok | status |
| H11 | #1174 (signeringsgenvägen): be Codex-ägaren i #840 att uppdatera den | Kvar, i planen | #1174 (patch 05) | status |
| H20 | **Prisfyndet:** kontrollen av avtalskanaler ska gälla samma bolag som handlingen, inte det valda bolaget | Klar | §2.2(4) | status |
| H21 | API 5: alla inloggade kan läsa alla bolags inställningar. Läsningen begränsas till eget bolag och Gridex | Ersatt/avfärdad | Avfärdad §2.2(8) | status |
| H22 | API 6: nya bolag kräver som standard att kundportalen styrker vem kunden är, och bolagskortet visar det | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H23 | API 7: regel som hindrar att nya kopplingar går förbi bolagsspärren. Ska bara kunna krympa | Kvar, i planen | §4 Gränssnitt | status |
| H24 | API 8: kundportalens åtkomstlogg är tom. Hitta orsaken och rätta den | Kvar, i planen | §4 Gränssnitt | status |
| H25 | API 9: kontrollera att en kundreferens i händelser inte kan användas för att slå upp fel kund | Klar | §4 | status |
| H26 | B10: teknisk integration stängs ute från personalens sidor. I dag ser den kunders namn, e-post och telefon | Klar | #1551 | status |
| H27 | B16: fliken Fakturor och sidan med kundkontaktuppgifter följer rollens läsrätt. Sälj ser inte fakturor | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H28 | B4: ungefär 15 tekniska elmarknadssidor går att öppna med direktlänk för bolagens roller. De stängs så att bar | Kvar, i planen | §4 Gränssnitt | status |
| H29 | Kontrollera om prisgodkännaren ser kunders e-post på sidan Kundsynk (troligt fynd). Rätta om det stämmer | Klar | §4 | status |
| H30 | Två hopp utan förklaring när en bolagsroll följer en länk till en plattformssida (`lib/admin/guards.ts:224-226 | Klar | #1551 | status |
| H31 | (#1506) F004: spotprisets import och låsning får bara göras av Gridex | Klar | #1506 | status |
| H32 | (#1508) F005: ånger i Mina sidor kräver ägarkonto, sparar vem som gjorde det och tål dubbla tryck. Knappen döl | Klar | #1508 | status |
| H33 | F006: åtgärder för handläggare och kundtjänst kräver rätten plus skrivbart medlemskap, inte adminmedlemskap | Klar | #1512 | status |
| H34 | F007: partnervägarna får rätt kostnad, och varje anrop räknas en gång | Kvar, SAKNAS i planen | F007: lib/api/publicRouteRegistry.ts saknar partnervägar, kostnad 10 | status |
| H35 | (#1509) F008–F010: inga databas- eller leverantörstexter i svar och meddelanden | Klar | #1509 | status |
| H36 | F011–F014: utred personnummer, fullmaktsrätten, kompletteringen och öppning av låst period | Klar | F011 och F014 i kod; F012/F013 latent | status |
| H37 | F020–F021: länkkontrollen nekar okända sökvägar och tål `#` och `?`. Sidregistret blir enda källan | Klar | #1510 | status |
| H38 | F022: kundregistreringen använder sin sidnyckel, och menyn och sidan kräver samma rätt | Klar | #1511 | status |
| H39 | F025: sidnycklar för Gridex-sidor kräver Gridex, inte bara menyflaggan | Klar | #1511 | status |
| H40 | En nyss registrerad kund kallas inte "Aktiv" | Kvar, i planen | lib/customers/statusLabels.ts:5 | status |
| H41 | "Avtal och fullmakt är klara" kräver signerat avtal | Kvar, i planen | §4 Gränssnitt | status |
| H42 | "Elleveransen är aktiv" följer faktiskt startdatum. Startdatum visas överst | Klar | lib/customer-operations/customerCardTenantView.ts:131 | status |
| H43 | Fälten "Fullmaktsstatus" och "Kundbekräftelse" sparas aldrig. De tas bort eller sparas | Kvar, i planen | CustomerIntakeForm.tsx:1396,1413 | status |
| H44 | Fältet "Standardval för uppgiftsbegäran" styr i hemlighet vad en uppladdad fullmakt gäller. Det görs synligt e | Kvar, i planen | components/admin/customers/CustomerIntakeForm.tsx:1540 finns kvar | status |
| H45 | Koppla till befintlig kund genom sökning i stället för att klistra in ett internt kundnummer | Kvar, i planen | CustomerIntakeForm.tsx:1488 | status |
| H46 | Formulärets felruta säger vad som faktiskt gick fel | Kvar, i planen | §4 Gränssnitt | status |
| H47 | Knappar med fel namn: "Signera avtal" blir "Skicka signeringslänk", "Skicka ny länk" när ingen länk har skicka | Kvar, i planen | §4 Gränssnitt | status |
| H48 | Länkar som tyst hamnar på Översikt, till exempel "Följ upp leverantörsbyte" | Kvar, i planen | §4 Gränssnitt | status |
| H49 | "Skapa och markera som blockerad" ger ett läge som inget filter hittar | Kvar, i planen | §4 Gränssnitt | status |
| H50 | B6: personal kan inte kryssa i "Villkor accepterade" och "Fullmakt finns" åt kunden i webbansökan. Bara upplad | Kvar, i planen | §4 Gränssnitt | status |
| H51 | B7: "Teckna avtal" blir "Ansök om avtal", och kvittot lovar inte ett avtal | Kvar, i planen | §2.2(7) rättar bara synsättet; rubriken "Teckna avtal" kvar: app/teckna-avtal/page.tsx:16 | status |
| H52 | Varje hinder för att publicera ett avtal får en länk "Åtgärda här" | Kvar, i planen | §4 Gränssnitt | status |
| H53 | Länken till juridikavsnittet på bolagskortet pekar fel (`#tenant-legal-master` mot `legal-master`) | Kvar, i planen | app/admin/companies/[id]/page.tsx:488 mot :776, fortfarande trasig | status |
| H54 | Ärendestatus för nätbolagsärenden visas för drift men nekas. Dölj tills H73 ger rätten | Kvar, i planen | §4 Gränssnitt | status |
| H55 | Döda länkar på elmarknadens listor och rättelse av anläggningsdata (`ai-list`, `prodat-recovery`) | Kvar, i planen | §4 Gränssnitt | status |
| H56 | Läsroller (ledning, ekonomi, efterlevnad) möts inte av arbetsspråk på startsidan. Admin erbjuds inte "Hantera  | Kvar, i planen | §4 Gränssnitt | status |
| H57 | Partneransvarig får texten "en behörig anslutningsansvarig behöver utföra tester". Rollen får testa enligt B18 | Kvar, i planen | §4 Gränssnitt | status |
| H58 | Felregeln: databasens egen text visas aldrig för användaren, bara kända svenska texter. Gäller 13 ställen plus | Kvar, i planen | §4 Gränssnitt | status |
| H60 | Ordlistan: en gemensam lista för kundlägen och fakturasteg, med en del för kunder och en för personal. `lib/ui | Kvar, i planen | §4 Gränssnitt | status |
| H61 | Menyn och sidtitlarna. Menynamnet ska vara samma som sidans rubrik, svenska överallt, inga byggrester ("Batch  | Kvar, i planen | §4 Gränssnitt | status |
| H62 | Rollnamn: ett svenskt namn per roll, och rätt namn i inbjudan | Klar | #1551 (rest: inbjudan) | status |
| H63 | Fakturaorden: "Fakturaunderlag" blir "Fakturor", "Uppdatera fakturaunderlag" blir "Räkna om fakturorna", och f | Kvar, i planen | §4 Gränssnitt | status |
| H64 | Kundkortet, kundlistan, kundintag och kundkortets meddelanden | Kvar, i planen | §4 Gränssnitt | status |
| H65 | Felmeddelanden från personalens åtgärder | Kvar, i planen | §4 Gränssnitt | status |
| H66 | Startsida, driftöversikt, Operations, arbetskö, bolagsinställningar, GDPR, nätbolag och mätvärden, övriga sido | Kvar, i planen | §4 Gränssnitt | status |
| H67 | Elmarknadssidor som bolagen når (formulär) | Kvar, i planen | §4 Gränssnitt | status |
| H68 | Mina sidor: inloggning, "Glömt lösenord" tillbaka till kundens inloggning, meny, översikt, avtal, fakturor, an | Klar | #1551, rest #1554 | status |
| H69 | Publika sidor: startsida, signering, legala sidor, bekräftelse av identitet, "Ansök om avtal" | Kvar, i planen | §4 Gränssnitt | status |
| H70 | Plattformens texter: bolagskortet, alla bolag, användare, startfasen, säkerhet, användning, partnerplattform,  | Kvar, i planen | §4 Gränssnitt | status |
| H71 | B11: en ny smal rätt "skicka för signering" för kundtjänst, kundtjänstchef, sälj och drift. Databasens låsta k | Kvar, i planen | §4 Gränssnitt | status |
| H72 | B12: ny smal rätt för kontaktuppgifter (e-post, telefon, adress på kundens begäran), anteckningar och ånger. K | Kvar, i planen | §4 Gränssnitt | status |
| H73 | B14 + B2: driften får sätta status på nätbolagsärenden, registrera bortfall av balansansvar (lagkrav 2027-01-0 | Kvar, i planen | §4 Gränssnitt | status |
| H74 | B1 + B13: prisgodkännaren och bolagsansvarig publicerar avtal i säljkanal, och prisansvarig får pausa. Systeme | Kvar, i planen | §4 Gränssnitt | status |
| H75 | B17 + B18: driftchefen godkänner GDPR-radering, byte av fakturaleverantör och att alla fakturautskick stängs a | Kvar, i planen | §4 Gränssnitt | status |
| H76 | Bolagsansvarig och admin får samma nya rättigheter, så att de kan tilldela rollerna (tilldelningstaket) | Kvar, i planen | §4 Gränssnitt | status |
| H80 | API 10: varje rad i registret över kopplingar anger sin modul | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H81 | API 11: formuläret för nycklar och bolagskortet visar moduler som är avstängda för bolaget | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H82 | API 12, beslut 1A: nya bolag får tre moduler påslagna och fyra avstängda | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H83 | API 13: märke per modul på bolagskortet | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H84 | API 14: felsidan "modulen är avstängd" på utvecklarsidan och i personalens gränssnitt, med samma ord | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H85 | API 16, beslut 2A: utvecklarsidan på svenska | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H86 | API 17–19: en sida per modul, länkar till alla beskrivningar, lista över det som avvecklas | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H90 | Stäng de fem gamla Codex-utkasten (beslut 6A). Grenarna sparas | Klar | #stängda utkast | status |
| H91 | Sidregistret: en tabell för sidornas krav, som menyn, länkkontrollen och RBAC-granskningen läser. Inklusive kr | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H92 | Rollregistret: databasens rollprofil skapas från appens register, och ett test jämför alla roller | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H93 | Behörighetskontrollen: en ingång där bolaget måste anges, plus tabellen "vilken kontroll när". Ingen kontroll  | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H94 | Skydd mot att menyn växer igen: varje sida finns i menyn, är en flik, eller står på listan över sidor som bara | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H95 | Inloggningen leder direkt till Översikt, och mellansidan tas bort | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H96 | Driftöversikt och Operations blir en sida | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H97 | Arbetskön kompletteras, en källa i taget: stoppade utskick, nätbolagsärenden, lagkravsfrister, larm. Driftuppg | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H98 | Ny meny per rolltyp, en grupp i taget. Läsroller får en egen startsida | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H99 | Kundformuläret i tre steg, och resten under "Mer" | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H100 | Efter signering frågar systemet självt nätbolaget och startar bytet. Avvikelser går till arbetskön | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H101 | Import, webbansökan och "Ansök om avtal" går samma väg som formuläret | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H102 | Kundkortet med fyra flikar, utan dubbletter | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H103 | En inställningssida per bolag med flikar. Den dubbla redigeringen av bolagsuppgifter tas bort | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H104 | Meddelandelistorna blir en, larmlistorna en flik, och "redo"- och massåtgärdssidorna flikar | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H105 | Fakturering på tre sidor. Lagring och gallring flyttas in under Dataskydd | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H106 | Partnerplattformens tre likadana sidor blir en | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H107 | B20: plattformsägarens bolagsvy styr alla 33 sidor | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H108 | B8: arkivera de gamla filerna i projektets entré | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H109 | Kartor: hur systemet är byggt, en automatisk databasöversikt och tabellen "vilken kontroll när" | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H110 | Filer delade i "del 1–4" får namn efter innehåll, en mapp i taget | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H111 | Slå ihop små lådor (kundanläggningar, systemhälsa, juridiska "driftmaster", dubbla bolagsprofiler) med vägvisa | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H112 | Flytt till elva områden. **Aldrig elmarknadens område** | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H113 | API 27: en gemensam väg för varje koppling, en per PR, med webbplatsens 12 först | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H114 | API 30: en hjälpfunktion för skydd mot upprepade anrop | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H115 | API 35 (valfritt): slå ihop personalens ärendeanrop | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H116 | Tester som läser koden som text skrivs om till tester som prövar beteendet | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H120 | API 28: en enda källa för rättigheterna på kopplingar, plus en kontroll som jämför registret, beskrivningarna, | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H121 | API 29: en gemensam tabell mot dubbla skrivningar | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H122 | API 15: modulbrytaren i en egen tabell, eller kontrollerad i databasen, om det behövs | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H123 | API 31, beslut 5A: ta bort oanvända databasdelar. Kontrollera först alla miljöer (H140) och spara undan datan | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H130 | API 23: kontakta de få som fortfarande använder gamla vägar | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H131 | API 24 + beslut 3A: ta bort de gamla vägarna, inklusive notislistan, och tabellen `customer_notifications` i d | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H132 | API 32: ett partnerlager i stället för fyra | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H133 | API 20–22: ny utgåva av gränssnittsbeskrivningarna | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H134 | API 21, 25, 33 och 34: bundna till elmarknadens kontroller eller delade filer | Codex/Ediel | Elmarknadens område; inte i §4 | status |
| H140 | API 36: användningssiffrorna kommer bara från en testmiljö. Läs förproduktion och pilot | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H141 | API 37: hur många personalnycklar som finns i dag | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H142 | API 38: elmarknadens och de interna vägarna är bara listade, inte granskade. Granska de interna. Elmarknadens  | Codex/Ediel | Elmarknadens område; inte i §4 | status |
| H143 | Elmarknadens kontroll av inkommande post har 4 fel som finns på huvudgrenen. Meddela Codex-agenten i #840. Int | Klar | #anmält i #840 | status |
| H150 | B5: hålla tillbaka en enskild faktura | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H151 | Mina sidor: "Ny fråga" och "Mina uppgifter", och menyn får fem val | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H152 | Startguide för nya bolag | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H153 | Skapa en partnerplattform utan att gå via databasen | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H154 | Ekonomiska nyckeltal i analysen | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H155 | B9: flytta bevisarkivet (447 MB) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H156 | B3: 16 roller blir 8 | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H160 | **Klar 2026-12-16.** Ägaren sa direkt till API-agenten: "låt UI-agenten göra allting". API-agenten har lämnat  | Klar | #överlämnat | status |
| H161 | Följ omkörningarna 49402223972, 49402257341 och 49402608284. Röda jobb utreds. Ingen blind omkörning | Kvar, i planen | §4 Gränssnitt | status |
| H162 | Uppdatera grenarna från huvudgrenen, en i taget i ordningen #1468 → #1469 → #1470 → #1471 | Kvar, i planen | §4 Gränssnitt | status |
| H163 | Två oberoende granskare per PR. Rätta det de hittar med test först | Kvar, i planen | §4 Gränssnitt | status |
| H164 | Efter #1468: databasägaren kör körboken (H10). Jag kontrollerar partnerläsningen i varje miljö | Kvar, i planen | §6.4 körbok | status |
| H165 | Läs hela API-agentens underlag (`README.md` och `ATGARDSLISTA.md` på `claude/adoring-goldberg-t8f65q`) och för | Klar | #läst | status |
| H170 | Kopplingarna (`app/api/v1/**`) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H171 | Interna, admin-, plattforms- och webhookvägar, och schemalagda jobb utanför elmarknaden | Klar | #första varvet | status |
| H172 | Personalens sidor | Klar | #första varvet | status |
| H173 | Personalens åtgärder (server actions) | Klar | #första varvet | status |
| H174 | Mina sidor och publika sidor | Klar | #första varvet | status |
| H175 | Bakgrundsjobb och utgående webhooks | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H176 | Elmarknadens vägar och sidor | Codex/Ediel | Elmarknadens område; inte i §4 | status |
| H210 | Gemensamma stilfilen slutar skriva över sidorna. Tydlig fokusram och läsbar text (steg 1–3) | Kvar, i planen | §4 Gränssnitt | status |
| H211 | Svensk tid överallt (steg 4) | Kvar, i planen | §4 Gränssnitt | status |
| H212 | Mobilt sidhuvud och en h1 per sida (steg 6 och 3b), ihop med H151 | Kvar, i planen | §4 Gränssnitt | status |
| H213 | Gemensamma byggstenar och utfällbara delar (steg 5 och 7) | Kvar, i planen | §4 Gränssnitt | status |
| H214 | Ett sätt att visa besked efter knapptryck (steg 8) | Kvar, i planen | §4 Gränssnitt | status |
| H180 | Inventera oanvänd kod: filer, funktioner och beroenden. Med typkontrollen och ett analysverktyg som körs tillf | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H181 | 66 av 159 fasta personalsidor saknas i menyn. Var och en klassas som flik, länkmål eller död. Döda tas bort oc | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H182 | Tre menyval som ingen roll kan se (larm vid överföring och två certifikatsidor) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H183 | Två tomma vidarekopplingssidor under fakturering | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H184 | Dubbla sidor och namn. Partnerplattformens tre likadana sidor (H106). Två "Osäkra matchningar", två "Portföljö | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H185 | Rättigheter som ingen roll har och som inget använder, och rättigheter som används men som ingen roll har | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H186 | Oanvända beroenden i projektet. Kontrolleras för risk innan något tas bort eller uppdateras | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H187 | Kod för borttagna funktioner: notislistan och gamla vägar (H131) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H188 | Tester som bara läser koden som text där ett beteendetest redan finns (H116) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H189 | Gamla filer i entrén (H108), filer delade i "del 1–4" (H110) och oanvända databasdelar (H123) | Kvar, SAKNAS i planen | Finns bara i huvudplan.md, inte i §4 | status |
| H200 | **Rollkontrakt:** en tabell över vad varje roll (16) får göra, sida för sida, åtgärd för åtgärd och modul för  | Klar | #1507 | status |
| H201 | Test: varje sida släpper in och nekar exakt enligt kontraktet, för varje roll | Klar | #1507 | status |
| H202 | Test: varje personalåtgärd kräver det kontraktet säger, och en åtgärd utan kontroll får testet att fallera | Klar | #1507 | status |
| H203 | Test: menyn och länkarna visar bara det rollen får öppna | Klar | #1507 | status |
| H204 | Test: rollerna i databasen är desamma som i appen, för alla roller | Kvar, i planen | §4 Gränssnitt | status |
| H205 | Test: ett annat bolag nekas, för varje ny eller ändrad rättighet, tabell och vy | Kvar, i planen | §4 Gränssnitt | status |
| H206 | Test: varje koppling kräver rätt rättighet och modul, och en avstängd modul ger "modulen är avstängd" | Kvar, i planen | §4 Gränssnitt | status |
| H207 | **I webbläsaren, roll för roll**, i en lokal testmiljö med testanvändare per roll och syntetiska data, aldrig  | Kvar, i planen | §4 Gränssnitt | status |
| H208 | **Takt:** H201–H206 körs i varje PR. H207 körs efter varje våg | Kvar, i planen | §4 Gränssnitt | status |
| H209 | **Slutkontroll:** alla tester och alla resor en sista gång, granskad av två oberoende granskare, med en rappor | Kvar, i planen | §4 Gränssnitt | status |

## Fyndregister

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| F001 |  | Codex/Ediel | H143 | status |
| F002 |  | Kvar, SAKNAS i planen | Batch 8-skript röda | status |
| F003 |  | Kvar, SAKNAS i planen | Skript rött | status |
| F004 |  | Klar | #1506 | status |
| F005 |  | Klar | #1508 | status |
| F006 |  | Klar | #1512 | status |
| F007 |  | Kvar, SAKNAS i planen | = H34 | status |
| F008 |  | Klar | #1509 | status |
| F009 |  | Klar | #1509 | status |
| F010 |  | Klar | #1509 | status |
| F011 |  | Klar | app/api/admin/customer-switch-form-options/route.ts:92-96 | status |
| F012 |  | Kvar, i planen | §13 3v, latent | status |
| F013 |  | Kvar, i planen | §13 3v | status |
| F014 |  | Klar | app/api/internal/billing/period-locks/route.ts:76 | status |
| F015 |  | Kvar, i planen | H210/#1513 | status |
| F016 |  | Kvar, i planen | H211 | status |
| F017 |  | Kvar, i planen | H212 | status |
| F018 |  | Kvar, i planen | H213 | status |
| F019 |  | Kvar, i planen | H214 | status |
| F020 |  | Klar | #1510 | status |
| F021 |  | Klar | #1510 | status |
| F022 |  | Klar | #1511 | status |
| F023 |  | Kvar, SAKNAS i planen | = H182 | status |
| F024 |  | Kvar, i planen | H28 | status |
| F025 |  | Klar | #1511 | status |
| F026 |  | Kvar, SAKNAS i planen | = H185 | status |
| F027 |  | Kvar, SAKNAS i planen | = H180 | status |
| F028 |  | Kvar, SAKNAS i planen | Tre textskript | status |

## §9 dataefterhantering

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| – | Lista och rensa fullmakter/kunder i ops-dev | Klar | Raderat; 0 kunder |  |
| – | 1b återaktiverade fullmakter | Ersatt/avfärdad | 0 fullmakter |  |
| – | 3/5/6 Z01/Z03 utan fullmakt | Codex/Ediel | 0 kunder; gäller historiska testmeddelanden |  |
| – | 8 link_selected-kundkort | Ersatt/avfärdad | 0 kunder, saknas i §9 |  |
| – | 9/J1 kör om bekräftelser | Ersatt/avfärdad | 0 kunder |  |
| – | 4 fastnade webbansökningar | Kvar, SAKNAS i planen | Kräver fråga mot ops-dev |  |
| – | 15 kör om go-live för bolag som är live | Kvar, SAKNAS i planen | Relevant: 5 bolag finns |  |

## §13 och mallplanen

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| 2 | Avböjd fullmakt listas bland villkoren | Klar | app/sign/contract/[token]/page.tsx:192 |  |
| 2 | "Juridiska versioner:" | Klar | Ingen träff i kod; 20261222170000 |  |
| 3 | OpenAPI-koder för fullmakt | Klar | docs/openapi/customer-portal-v1.json |  |
| 1 | Dubbla ångerärenden (personal + portal) | Klar | 20261222100000/170000 (inte körprovad) |  |
| 4 | Oanvänd omslagsfunktion | Klar | resolveCustomerMatchReviewCase finns inte kvar |  |
| 4 | Länk till "Kontrollera kund" | Klar | app/admin/website-applications/[id]/page.tsx:353 |  |
| 5 | Arkivknapp för fullmakter | Kvar, SAKNAS i planen | Ingen träff i app/admin/powers-of-attorney/page.tsx |  |
| 6 | general-kontakter | Klar | 20261222200000 |  |
| 8 | Signeringsförsökets id i samtycket | Klar | onlineSigning.ts:1394,1469 |  |
| 10v | Stavfel "Platformens" | Klar | Borta |  |
| 10v | "kr/faktura" på prissidan | Klar | Borta |  |
| 2v | Webbens ruta för tidig start | Kvar, i planen | §4 Ånger |  |
| 3v | Slutdatum passerat | Kvar, i planen | §4 Signering |  |
| 4v | Fältet för rabattmånader i personalens avtalsformulär | Klar | components/admin/customers/contracts/ContractForms.tsx:302 |  |
| 4v | Mätvärde i två underlag | Codex/Ediel | #1607: "ingen dag i två levande underlag" |  |
| 4v | Brutto och netto | Kvar, i planen | §4 |  |
| 4v | Portföljavgift per anläggning | Kvar, i planen | §4 |  |
| 3v | H20 rest: databasens gridex_contract_actor_has_permission | Kvar, SAKNAS i planen | Bara §13 |  |
| 3v | F013 läsarkonton kan komplettera | Kvar, SAKNAS i planen | Bara §13 |  |
| 5v/domäner | Alla bolags avsändardomän verifierad | Kvar, i planen | §6.7 |  |
| avsnitt 10 | Send Email Hook för inloggningsmejl | Ersatt/avfärdad | Ägarbeslut 11.2(6): plattformens adress |  |
| 11v | Behörighet contracts.close | Klar | app/admin/contracts/actions.ts:661 |  |
| 19v | UTC-datum i GDPR m.fl. | Kvar, SAKNAS i planen | Bara §13; H211 delvis |  |
| 21v | Flytt: manuella svar, portal, partner | Kvar, SAKNAS i planen | Bara §13 |  |
| 22v | Sammanfattning efter signering | Ersatt/avfärdad | Ägarbeslut; krock med 12 kap. 15 §, se rapporten |  |
| Mall D | Kunden intygar att avtalssammanfattningen är mottagen, men ingen finns | Kvar, SAKNAS i planen | starter-templates/fastpris.private.md:374 (samma i övriga mallar) |  |
| – | 36 migreringar i ops-dev som saknas på varje gren | Kvar, SAKNAS i planen | handover.md:64 på claude/affectionate-bohr-yyga34 |  |
| 24v | Kopian visar nuvarande säljaruppgifter | Kvar, i planen | FK-06 |  |
| 25v | Riskinformation i publika erbjudandet | Kvar, SAKNAS i planen | Bara i intygssteget; prisvisningen inte kontrollerad |  |
| 26v | Capway: köpbar faktura med kredit | Kvar, i planen | "Senare" i §8 |  |
| 27v | IP till nätägare i text | Kvar, i planen | Ä8 |  |
| 29v | Slutdatum | Kvar, i planen | Ä10 |  |
| 32v | Nyare arkivversion i påminnelse | Kvar, SAKNAS i planen | Fråga utan rad i §8 |  |
| 34v(1) | Produkt efter tidsbestämd period | Kvar, i planen | Ä5 |  |
| 34v(2) | Avisering till företag: två månader? | Kvar, SAKNAS i planen | Inte i §8 |  |
| 34v(3) | Publicera portföljpris | Kvar, SAKNAS i planen | Inte i §8 |  |
| 34v(4) | Telefonnummer | Kvar, i planen | Ä7 |  |
| Mall C | Koppling till signering | Klar | contractTemplateSigning.ts; §4 nämner inte C |  |
| Mall §10 | Alla kundmejl från bolagets domän, hålls annars | Klar | lib/email/sendCompanyEmail.ts:45-135 |  |
| Mall §11 | Uppgifter följer med | Klar | contractSendFacility.ts, contractFacilityWriteBack.ts |  |
| Mall 11.1 | Id frivilliga | Klar | lib/contract-documents/fields.ts:140-142 |  |
| Mall 11.2(4) | Bolagets personal laddar upp | Klar | signed-upload-actions.ts, uploadedPoaUnblock.ts |  |

## Ägarens meddelanden

| Id | Krav | Status | Bevis eller planrad | Kontroll |
|---|---|---|---|---|
| 3 | Relaterade fel rättas | Klar | §7.1 |  |
| 4 | Släpp lås, #1546 in | Klar | main |  |
| 5,78 | Stör inte Ediel | Klar | §5 |  |
| 7,16 | Radera fullmakter och testdata | Klar | §8.1 |  |
| 11 | Bara ops-dev är produktion | Klar | logg |  |
| 15.2 | Egen länk för fullmakt | Klar | poaSigningLink.ts |  |
| 15.4 | Till behörig företrädare direkt | Klar | 20261222190000 |  |
| 15.5,17,18 | "Teckna elavtal" med liten text | Klar | page.tsx:366,400 |  |
| 15.9,19 | 14 dagars ånger; sen ånger nekas; mejl | Klar | portalWithdrawal.ts:344-352. Krock med lag, se rapporten |  |
| 16 | En fullmakt per bolag och kund gäller alla | Kvar, i planen | Bytesspärren kräver koppling. Ä1 frågar igen |  |
| 20 | Länk 7 dagar | Klar | poaSigningLink.ts |  |
| 20,36 | Val av giltighet vid utskick | Kvar, i planen | Finns manuellt (signature/page.tsx:306); saknas automatiskt och i registreringen |  |
| 26B4,33 | Kredit syns på nästa faktura och kundkortet | Klar | CustomerPendingCreditCard.tsx |  |
| 26 | PDF-kopia på kundkortet | Kvar, i planen | FK-06/FK-08 |  |
| 27,36 | Fält för hur länge rabatten gäller, även per kund | Klar | ContractForms.tsx:302, ContractOfferAdminForm.tsx:850 |  |
| 27,30 | Fakturaavgift | Ersatt/avfärdad | Borttagen helt |  |
| 30.9 | Kundens produktion på fakturan | Klar | Produktion är radtyp: underlayEngine.ts:1624, invoiceCopyPdf.ts:140. Nordfin/Capway-text inte prövad |  |
| 31,33 | Radera prisböcker och prisplaner | Klar | logg |  |
| 32 | Enkelt att verifiera domän | Kvar, i planen | §6.7; UI inte prövat |  |
| 33,34 | Faktura till slutdag / uppsägningstid | Klar | 20261222390000 |  |
| 38 | "Stämmer inte" ger misslyckad signering | Klar | 20261222500000 |  |
| 38–41 | Fullmakten täcker uppgifter; flytt också | Kvar, i planen | Ä16 frågar igen |  |
| 43 | Alla krediter dras | Klar | 20261222690000 m.fl.; Capway sale väntar |  |
| 45 | Bindning från leveransstart | Klar | 20261222670000 |  |
| 45 | Hela fullmakten till nätägaren | Klar | manualEmailOutbox.ts:421 |  |
| 45 | Manuellt avdrag i UI | Klar | CreditDeductionApprovalForm.tsx |  |
| 45 | Sammanfattning efter signering | Klar | onlineSigning.ts:946. Krock med lag |  |
| 45,49 | Kvartsprissamtycke | Klar | 20261222700000 |  |
| 46 | IP till nätägare om lagligt | Kvar, i planen | Ä8 |  |
| 54 | Mallar, alla fält ändringsbara vid utskick | Klar | contractTemplateStaff.ts; fältvis täckning inte prövad |  |
| 55 | Fastpris och timpris | Klar | registry.ts |  |
| 59 | 100 % portfölj | Klar | portfoljpris |  |
| 58 | Signerat avtal på kundkort och kopia | Klar | signedContractArchive.ts, signedContractCopy.ts |  |
| 60,61 | Förlängningsnotis | Klar | vercel.json:149 |  |
| 65,66 | Uppgifter följer med; uppladdning | Klar | se Mall §11 |  |
| 70.3 | Full information startar bytet | Klar | uploadedPoaUnblock.ts |  |
| 70.4 | Personal laddar upp | Klar | signed-upload-actions.ts |  |
| 70.5 | Pris efter bindning, notis till bolaget | Klar | app/admin/contracts/forlangningar/priser; Ä2/Ä4/Ä11 kvar |  |
| 72 | Nätägaren bekräftar nytt värde | Klar | contractFacilityReverification.ts |  |
| 70,73 | #1468 granskas och rättas | Kvar, i planen | §6.4; Ä6 redan besvarad |  |
| 45,64 | Granska Codex/Ediel | Klar | logg; fynd i §4 Ediel |  |
| 82 | Granska allt igen | Kvar, i planen | pågår |  |
