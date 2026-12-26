# 24.3 – bolagsval och behörigheter i samling 11–14

Bas 656cf9166 till a33d35409. Lokala funktionsprov med syntetiska data.
Tolv provfiler gav 113 gröna fall. Med tillägget för bolagsbyte och avslutat
medlemskap gick anslutningsstatus från sex till åtta gröna fall.
Sidproven använder simulerad användarkontext. Ett streck betyder att
provet inte styrker utfallet. Tabellen omfattar inte försök med ett annat
bolags id; de finns under Försök med ett annat bolags id.

| Sida eller API | Kontrollerat beteende | Två medlemskap | Inaktiv medlem | Avslutat uppdrag |
| --- | --- | --- | --- | --- |
| anslutningsstatus | Bara valt bolag och dess frist | Alfa → Beta → Alfa | Nytt val utan läsning | Avslut visas |
| bi-list | Rätt bolag, roll och period krävs | – | – | – |
| kontaktprofil | Senast godkända kontakt bevaras vid upphörd behörighet | – | – | – |
| metering-archive/access | Ägarbeslut och bolag kontrolleras | – | – | – |
| metering-archive | Läsrätt, anläggning och kvitto kontrolleras | – | – | – |
| prodat-varden | Tre bolag läses parallellt med skilda resultat | – | – | – |
| transportkontroller | Formuläret kräver källunderlag för spärrkontroll | – | – | – |
| cron/gdpr/ai-retention | Behörig körning arbetar separat per bolag | – | – | – |
| ediel/regulated-supply-sources/[artifactId]/link | Servern bestämmer bolag och handläggare | – | – | – |
| Ombudsvy och uppdragsbeslut | Visar antal och nästa åtgärd | – | – | Nya affärer stoppas |

## Jobb och databas

| Jobb | Provnivå |
| --- | --- |
| analytics/daily | Gemensam period- och omstartskontroll |
| analytics/monthly | Gemensam period- och omstartskontroll |
| forecast/run | Gemensam period- och omstartskontroll |
| data-quality/scan | Gemensam period- och omstartskontroll |
| metering/deadline | Även återtag efter avbrott och kontroll av kvitto |

Jobbproven omfattar bland annat bolagsbundna larm och manuell omstart
med global administratör, skäl och period. De ger inget individuellt
rollutfall för varje jobb. Jämförelse av lokala SQL-signaturer gav 367
tillkomna signaturer, 157 i public och 210 i projektets övriga jämförda
scheman. Migreringskedjans bolagskontroller gick igenom lokalt.
Utfall per funktion finns under Försök med ett annat bolags id.

## Reproduktion

Kör Vitest med följande filer i `__tests__` på Node 22.

```bash
node_modules/.bin/vitest run --maxWorkers=1 --hookTimeout=180000 --testTimeout=180000 __tests__/r4456-{onb-2-status,bi-list,contact-authority,metering-archive-access-ui,metering-archive-read,prodat-value-tasks,transport-form,ai-retention-cron,internal-job-periods,agent-departure-view,onb-mandate}.test.ts __tests__/ediel-regulated-supply-ground-api.test.ts
```

## Rollprov för sidhandlingar

Sex fall i `operational-action-access.test.ts` kör sidhandlingarna och den
ordinarie behörighetskontrollen med simulerad inloggning i valt bolag.
Tomma formulär avbryter före läsning av fil eller lagring av resultat.

| Roll | BI-lista | Transportkontroll med standardprofil | Med uttrycklig communication.write |
| --- | --- | --- | --- |
| operations_agent | Fil efterfrågas | Nekad | Referens efterfrågas |
| company_admin | Fil efterfrågas | Nekad | Referens efterfrågas |
| Tidigare company_admin utan aktivt medlemskap | Nekad | Nekad | Nekad |

Medlemskap som upphört representeras av att det saknas i den aktiva listan.
Rollproven gäller det egna bolaget och bara dessa sidhandlingar. Kör med
`node_modules/.bin/vitest run __tests__/operational-action-access.test.ts __tests__/r4456-onb-2-status.test.ts`.

## Försök med ett annat bolags id

`r4456-rpc-company-isolation.test.ts` anropar de funktioner i `public` som
samling 11–14 lade till eller ändrade. Bolag A skickar ett id i taget från
bolag B och ett id som inte finns. Svaret ska vara detsamma och inga rader
hos B får ändras. Egna id prövas som positiv kontroll. En ny funktion utan
fall eller skrivet undantag gör provet rött. Undantagen och skälen finns i
`__tests__/helpers/rpcCompanyExceptions.ts`.

Provet fann ingen läsning av B:s data och ingen skrivning hos B när A var
angivet som bolag. För 53 funktioner är den positiva kontrollen svag:
anropet stannar före det steg som beror på id:t, oftast för att ett tolkat
Ediel-original saknas i provdatan. De är alltså inte fullt styrkta.

`r4456-app-company-isolation.test.ts` kör sidhandlingar med den ordinarie
behörighetskontrollen och en databas i minnet. API-vägarna är genomgångna
genom läsning och befintliga prov, inte av det nya provet.

### Bolagsprövning i tjänstens egna funktioner

Elva funktioner som bara nås av `service_role` prövar sedan 20270120650001
bolaget själva. Provet har inga kända avvikelser kvar.

Ett annat bolags id ger samma felkod som ett id som inte finns:

| Funktion | Svar i båda fallen |
| --- | --- |
| `ediel_read_business_ack_status_v1` | `ediel_business_ack_status_source_required` |
| `gridex_read_outbound_acks_for_source_v2` | `ediel_ack_replay_actor_not_authorized` |
| `ediel_capture_technical_syntax_ack_basis_v2` | `ediel_technical_ack_current_actor_required` |
| `ediel_record_technical_syntax_facet_v2` | `ediel_technical_ack_current_actor_required` |
| `ediel_require_technical_syntax_ack_basis_v2` | `ediel_technical_ack_current_actor_required` |
| `gridex_ediel_split_interchange_child_v1` | `ediel_split_parent_missing` |
| `gridex_release_held_packaging_contrl_v1` | `packaging_release_plan_changed` |

Handläggaren prövas i databasen:

| Funktion | Krav | Felkod |
| --- | --- | --- |
| `gridex_admin_set_ediel_transport_agent_agreement_v1` | Plattformens administratör | `agent_evidence_forbidden` |
| `gridex_admin_set_ediel_transport_agent_status_v1` | Plattformens administratör, och superadmin för att slå på | `agent_evidence_forbidden`, `agent_activation_forbidden` |
| `gridex_begin_monthly_billing_run_v1` | Aktivt medlemskap i bolaget eller plattformens administratör | `monthly_billing_actor_forbidden` |
| `gridex_ediel_rule_review_record_v1` | Samma krav när en handläggare anges | `ediel_rule_review_forbidden` |

Automationskontot i `GRIDEX_AUTOMATION_USER_ID` måste uppfylla samma krav
för varje bolag som månadskörningen omfattar.

Undantag: regelprövningen får sparas utan handläggare. Då är det ett larm
eller en tidsstyrd körning som tar bolaget ur den egna raden. De
sidhandlingar som sparar en prövning anger alltid handläggare.

Databasen prövar att handläggaren hör till bolaget. Vilken rättighet som
krävs för månadskörning och regelprövning avgörs som förut av sidhandlingen.

### Kön för inkommande post

`claim_inbound_processing_jobs` får sedan 20270120649001 bara köras av
`service_role`. Den enda anroparen är brevlådans jobb.

### Sidhandlingar

`verifyCustomerSiteGridOwnerManually` prövar nu handläggarens bolag före
första läsning. Detsamma gäller nu dessa äldre sidhandlingar, som tidigare
tog bolaget ur formuläret utan den prövningen:

- `importPortalValidationFeedbackAction`, som även prövar att meddelandet
  och testkörningen hör till bolaget
- `createEdielAgtOutboundCommandAction` och
  `createEdielAgtOutboundDraftAction`, som även prövar testkörningen
- `createEdielAgtRunAction`
- `createEdielTestRunAction`

```bash
node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-rpc-company-isolation.test.ts __tests__/r4456-app-company-isolation.test.ts
```
