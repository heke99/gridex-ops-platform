# Prov med förberedd åtkomst eller förberedda utgångslägen i enhetsprov

Denna söklista hör till [provet av hela kedjan](HELA-KEDJAN.sv.md). Den omfattar 4 910 källfiler i `__tests__`, `e2e` och `scripts`, inklusive den nya provfilen. Utgångspunkt är `bf582092e`. Filerna i scripts omfattar också verktyg och installationskod.

**Läs en rad så här.** Bokstaven står för vad som förbereds och vad det kan innebära om det saknas. Numret är källraden där satsen börjar. Den sista kolumnen anger importens rad och nästa fil när en gemensam hjälpare kan stå för förberedelsen. Följ filnamnet vidare i listan.

| Kod | Träff | Möjlig följd utan förberedelsen |
| --- | --- | --- |
| K | Katalog | Kontrollen kan neka om rättigheten saknas i den aktiva katalogen. En katalograd ger ingen användare åtkomst. |
| P | Plattformsadministratör | Registrering och beslut på plattformsnivå kräver en verklig behörig administratör. Personen får aldrig ersätta bolagets handläggare. |
| M | Medlemskap eller roll | Invänta godkänd inbjudan och verkligt medlemskap. Utan dem saknas tillträde till bolagets uppgifter. |
| B | Direkt behörighet eller undantag | Åtkomsten beror på standardrollen. Personliga tillägg kan dölja ett avslag. Ett uttryckligt nekande i ett negativt prov har omvänd verkan. |
| V | Aktör, mandat eller aktiverad funktion | Kontrollera aktör, mandat, aktiv funktion och miljö för rätt bolag. Utan giltig koppling kan anmälan stoppas. |
| G | Godkännande eller provunderlag | Ordinarie prövning återstår. En verksamhet eller väg som saknar ett giltigt beslut kan inte betraktas som godkänd. |
| A | Avtal, utgåva eller säljkanal | Utan ett publicerat val för bolagets kanal kan kundintaget sakna avtal att välja. |
| S | Signering eller godtagna villkor | En giltig signering, fullmakt eller ett mottaget samtycke måste komma från den riktiga kedjan före nästa steg. |
| I | Ersatt behörighetskontroll | Den verkliga inloggningen och behörighetskontrollen kan neka. Sidan eller tjänsten kan inte ensam bevisa att användaren får utföra steget. |
| F | Förberett positivt besked | Ett verkligt besked från ansvarig, nätägare eller system måste prövas. Ett positivt provsvar kan dölja väntan eller avslag. |
| L | Färdig leverans eller faktura | Utan bekräftad leverans och rätt fakturaunderlag kan den fortsatta kedjan stanna. Redan inlagda rader prövar bara senare steg. |
| T | Åtkomst för integration | Kunden behöver en verklig auktoriserad integration med aktuellt bolag och rätt omfattning. Utan den kan anropet nekas. |

## Omfattning och begränsningar

Efter att fyra rena resultatloggar i `e2e/production` räknats bort återstår 1 724 filer med direkta träffar och 268 ytterligare filer via statiska importer. Sökningen letar efter namn på tabeller i SQL-skrivningar, anrop till provhjälpare och objekt med provrader. Den letar även efter fasta rättighetslistor, provsvar från behörighetskontroller, positiva beslut och ifyllda datum för beslut eller signering. Filtyperna är TS, TSX, MTS, JS, JSX, CJS, MJS, SQL, Python och skalprogram.

En träff är en kontrollpunkt. Negativa prov, enskilda exempelsvar och kontroller av väntade utfall kan också träffa. En import visar var ett beroende kommer in och bevisar inte att varje delprov använder det. Dynamiska tabellnamn, text som byggs i flera steg och åtkomst som kommer utifrån kan saknas. Vi har inte kört om varje prov med varje inställning borttagen.

## Filer och rader i `__tests__`

Se även [webbläsarprov och provverktyg](PROVLISTA-VERKTYG.sv.md).

| Fil | Kod och källrad | Import av provhjälpare |
| --- | --- | --- |
| `__tests__/ack-negative-latest-send-guard-sql.test.ts` | F 60 | — |
| `__tests__/admin-action-presentation-audit.test.ts` | I 405,460,791 | — |
| `__tests__/admin-api-current-context-projection-forward.test.ts` | K 136,138,223 · P 226,231,238 · M 135,137 · B 62,68,139,207,209 | — |
| `__tests__/admin-api-current-permission-context.test.ts` | I 20,57 | — |
| `__tests__/admin-api-guard-platform-admin-flag.test.ts` | I 56,63,70,77 | — |
| `__tests__/admin-billing-command-company-scope.test.ts` | I 45 | — |
| `__tests__/admin-business-settings-visibility.test.ts` | I 10 | — |
| `__tests__/admin-cis-action-customer-binding.test.ts` | I 202,251 | — |
| `__tests__/admin-company-selection-cookie-contract.test.ts` | I 76,96 | — |
| `__tests__/admin-context-current-permission-deny-forward.test.ts` | K 149,206,208,261 · P 307 · M 205,207 · B 150–151,184,209,262 · I 300 | — |
| `__tests__/admin-contract-catalog-feedback-swedish.test.ts` | I 28–30 | — |
| `__tests__/admin-controltower-billing-copy.test.ts` | I 18–19,23 | — |
| `__tests__/admin-customer-ai-list-shortcut.test.ts` | I 21,28,33,173 | — |
| `__tests__/admin-customer-document-storage-scope.test.ts` | I 75 | — |
| `__tests__/admin-customer-import-review-scope.test.ts` | I 97,179 | — |
| `__tests__/admin-customer-lifecycle-explicit-scope.test.ts` | I 79 | — |
| `__tests__/admin-dashboard-canonical-scope.test.ts` | I 7,18 | — |
| `__tests__/admin-ediel-mailbox-health-presentation.test.ts` | I 8 | — |
| `__tests__/admin-ediel-message-primary-pagination.test.ts` | I 48,50,52 | — |
| `__tests__/admin-group-invoice-file-read.test.ts` | I 43 | — |
| `__tests__/admin-guard-platform-admin-flag.test.ts` | I 50,60,83 | — |
| `__tests__/admin-href-access.test.ts` | I 33 | — |
| `__tests__/admin-inbound-mail-provider-error-display.test.ts` | I 8 | — |
| `__tests__/admin-invoice-file-download-id-validation.test.ts` | I 21 | — |
| `__tests__/admin-legal-readiness-access.test.ts` | I 3,26 | — |
| `__tests__/admin-menu-swedish-labels.test.ts` | I 11 | — |
| `__tests__/admin-message-detail-business-view.test.ts` | I 13 | — |
| `__tests__/admin-navigation-match.test.ts` | I 5,26,32,40 | — |
| `__tests__/admin-navigation-tenant-visibility.test.ts` | I 8,25,27,32,35 | — |
| `__tests__/admin-operational-candidate-pages.test.ts` | I 12,104 · F 137,363 | — |
| `__tests__/admin-operational-pages-canonical-scope.test.ts` | I 24–25 | — |
| `__tests__/admin-operations-customer-sync-readiness.test.ts` | F 71,112 | — |
| `__tests__/admin-period-customer-link.test.ts` | I 17,87–88 | — |
| `__tests__/admin-remaining-pages-canonical-scope.test.ts` | I 26,57,60,62 | — |
| `__tests__/admin-selected-company-and-layout-scope.test.ts` | I 15,20–21 | — |
| `__tests__/admin-support-business-view.test.ts` | I 21,340 | — |
| `__tests__/admin-svk-import-runs-access.test.ts` | I 3 | — |
| `__tests__/admin-system-health-api-errors.test.ts` | I 24–25 | — |
| `__tests__/admin-system-health-dashboard.test.ts` | I 25–26 | — |
| `__tests__/admin-tenant-contracts-register.test.ts` | I 14,27–28 · F 89 | — |
| `__tests__/admin-user-effective-tenant-permissions.test.ts` | K 44 · I 41 | — |
| `__tests__/admin-website-application-copy.test.ts` | I 10 | — |
| `__tests__/admin-work-queue-action-visibility.test.ts` | I 16 | — |
| `__tests__/analytics-activity-export-chain.test.ts` | K 64,67 · P 63 · M 59,62,72,270,272 · B 68 · F 86 · L 84,86,89 | — |
| `__tests__/analytics-activity-metrics.test.ts` | F 289,369,394 | — |
| `__tests__/analytics-activity-scope.test.ts` | I 33,36–37,107–109 | — |
| `__tests__/analytics-export-month.test.ts` | I 27–28 | — |
| `__tests__/analytics-final-audit-regression.test.ts` | I 8,68,206–208 | — |
| `__tests__/analytics-pages-canonical-scope.test.ts` | I 15 | — |
| `__tests__/analytics-report-export-context.test.tsx` | I 8 | — |
| `__tests__/analytics-stockholm-metering-sql.test.ts` | L 194,276 | — |
| `__tests__/anonymize-user-profile-compatibility-sql.test.ts` | M 124–125,219–220,229,236,238 · B 126 | — |
| `__tests__/api-104-current-market-price-reuse.test.ts` | F 37 | — |
| `__tests__/api-canonical-release.test.ts` | F 142 | — |
| `__tests__/api-credential-response-profile.test.ts` | I 14 | — |
| `__tests__/api-targeted-read-indexes-plan.test.ts` | L 224 | — |
| `__tests__/ark05-approval-export-segments.test.ts` | I 7–8 · F 60 · L 62,64,66 | — |
| `__tests__/ark07-p08-forecast-followup.test.ts` | I 9 | — |
| `__tests__/auth0104-staff-company-selector.test.ts` | I 20 | — |
| `__tests__/authorization-document-save-scope.test.ts` | L 48 | — |
| `__tests__/auto-send-signing-link.test.ts` | F 72 | — |
| `__tests__/avt-015-offer-notice-days.test.ts` | A 32,34,37,39,69,76 | 3 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/avtalslank-preparation-sql.test.ts` | L 37,93,102 | — |
| `__tests__/billing-due-day-deviation-pagination.test.ts` | I 33,35,41 | — |
| `__tests__/billing-export-download-authority.test.ts` | I 14,23 | — |
| `__tests__/billing-export-download-complete-items.test.ts` | I 14 | — |
| `__tests__/billing-gate-one-case-per-point-period.test.ts` | F 8 | — |
| `__tests__/billing-gate-unqualified-supply-source.test.ts` | F 12 | — |
| `__tests__/billing-history-request.test.ts` | I 71 | — |
| `__tests__/billing-integration-actions-canonical-scope.test.ts` | I 88 | — |
| `__tests__/billing-invoice-file-provider-format.test.ts` | I 69 | — |
| `__tests__/billing-invoice-file-scope-and-read-errors.test.ts` | I 32,34,38 · F 97 | — |
| `__tests__/billing-locked-estimate-reconciliation.test.ts` | F 15 | — |
| `__tests__/billing-provider-event-transitions.test.ts` | F 133 | — |
| `__tests__/billing-provider-form-default.test.ts` | I 14 | — |
| `__tests__/billing-provider-webhook-routing-oracle.test.ts` | F 47 | — |
| `__tests__/billing-provider-webhook-status-mapping.test.ts` | F 32 | — |
| `__tests__/billing-readiness.test.ts` | F 277 | — |
| `__tests__/billing-ready-underlay-stores-contract-snapshot-json.test.ts` | A 277 · I 135 · F 140,551 · L 270–271 | — |
| `__tests__/billing-requalify-single-e66-route.test.ts` | I 43,108 | — |
| `__tests__/billing-settings-action.test.ts` | I 30,37 | — |
| `__tests__/billing-settings-command-sql.test.ts` | K 36–37 | — |
| `__tests__/billing-settings-pages.test.ts` | I 18,36,38,40–41,46,124 | — |
| `__tests__/billing-single-e66-staff-entry.test.ts` | I 37,115,282 | — |
| `__tests__/billing-term0203-zero-consumption-readiness.test.ts` | A 176 · F 54 · L 160,173–174 | — |
| `__tests__/billing-underlay-event-company-binding-sql.test.ts` | L 92,134 | — |
| `__tests__/billing-underlay-operation-observation.test.ts` | F 64 · L 124–125 | — |
| `__tests__/billing-unsigned-current-receipt.test.ts` | F 8,43 | — |
| `__tests__/billneg0104-single-invoice-credit-sql.test.ts` | L 105,298,301,303,319 | — |
| `__tests__/bulk-ready-candidate-selection.test.ts` | I 48,56 · F 19 | — |
| `__tests__/business-final-audit-regression.test.ts` | I 7,19,132 · F 34 | — |
| `__tests__/business-navigation-audit-regression.test.ts` | I 10,21,36 | — |
| `__tests__/bygg-svar-pa-mejl.test.ts` | P 66 · M 67,91,157 · V 73 · G 70 · F 21 · L 77–78 | 7 → `__tests__/helpers/companyIsolationDatabase.ts` |
| `__tests__/canonical-inbound-ack-replay-idempotency.test.ts` | F 335,412 | — |
| `__tests__/capway-workspace-issuer.test.ts` | I 106 · F 127 | — |
| `__tests__/case-overview-live.test.ts` | K 75 · P 72 · M 73 · B 76 · I 19 · L 83 | — |
| `__tests__/case-overview-page.test.ts` | I 15 | — |
| `__tests__/case-overview-read-policies-sql.test.ts` | K 62 · P 59 · M 38,45,60 · B 63 | — |
| `__tests__/case-overview-sql.test.ts` | P 62 · M 63 · L 328,356 | — |
| `__tests__/channel-publish-reused-graph-validation-sql.test.ts` | A 169,194,196–197,237–238,267–268 · L 91,270 | — |
| `__tests__/channel-publish-reuses-internal-version-sql.test.ts` | A 83,85,171,195,197–198,275,290,299,320 · L 92 | — |
| `__tests__/ci-suite-parts.test.ts` | F 196–197 | — |
| `__tests__/cis-control-actions-canonical-scope.test.ts` | I 100 | — |
| `__tests__/cis-metering-contract-date.test.ts` | I 8 · F 76 | — |
| `__tests__/classify-live-public-tables-migration.test.ts` | P 122 · B 121,133,149,158 | — |
| `__tests__/company-brp-national-sql.test.ts` | — | 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/company-detail-disabled-email-readiness.test.ts` | F 68 | — |
| `__tests__/company-invitation-password-continuation.test.ts` | F 59,102,121 | — |
| `__tests__/company-production-status.test.ts` | F 36,75 | — |
| `__tests__/company-rls-using-true-ratchet.test.ts` | I 63,74,77,86,151,177 | — |
| `__tests__/company-settings-feedback.test.ts` | I 7,23 | — |
| `__tests__/company-settings-final-audit-regression.test.ts` | I 6 · F 49 | — |
| `__tests__/company-settings-user-deactivation.test.ts` | I 18,30–31,34,41 | — |
| `__tests__/company-start-defaults.test.ts` | — | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/company-user-access-postconditions.test.ts` | K 63 · M 61–62 | — |
| `__tests__/complete-lists.test.ts` | I 199 | — |
| `__tests__/consolidated-invoice-first-attest-feedback.test.ts` | I 20,122,204 · F 126,195 | — |
| `__tests__/consolidated-invoice-payment-terms-minimum-sql.test.ts` | L 93,99 | — |
| `__tests__/consolidated-invoice-price-area.test.ts` | I 269 | — |
| `__tests__/consolidated-invoice-required-payment-period-admin.test.ts` | I 22,102 | — |
| `__tests__/contract-auto-renew-guard-live-capture-sql.test.ts` | L 92,98,100,102,104,106 | — |
| `__tests__/contract-edit-feedback.test.ts` | I 9 · F 47,60,76,101,113 | — |
| `__tests__/contract-lifecycle-partial-write-feedback.test.ts` | I 20 · F 93 | — |
| `__tests__/contract-notice-calendar-days.test.ts` | L 71,83,91–94,101–102,112 | — |
| `__tests__/contract-operational-dates.test.ts` | F 95 | — |
| `__tests__/contract-signature-delivery-date-sql.test.ts` | F 84,86,123,138,162–163,190 | — |
| `__tests__/contract-signed-edit-controlled-refusal.test.ts` | I 20 · F 99,111,191,209 | — |
| `__tests__/contract-signing-site-readiness.test.ts` | I 26 · L 51 | — |
| `__tests__/contract-termination-first-notice-wins-sql.test.ts` | F 226,228,363 · L 86,186,226–228,337,344,366,372,377–378,384–385,391,394 | — |
| `__tests__/controltower-support-link-policy.test.ts` | I 66 | — |
| `__tests__/converge-prod-divergent-functions-sql.test.ts` | L 82 | — |
| `__tests__/credit-original-link-sql.test.ts` | G 85 · I 157 · L 79,237,281 | — |
| `__tests__/crl-source-actions-superadmin.test.ts` | I 29 | — |
| `__tests__/current-market-price-source-priority.test.ts` | F 29 | — |
| `__tests__/current-supplier-unknown-readiness.test.ts` | F 38–39,93–94 | — |
| `__tests__/customer-api-operation-contracts.test.ts` | S 148 · F 149 · L 140,143,149 | — |
| `__tests__/customer-card-contract-read-order.test.ts` | I 12,23,30 | — |
| `__tests__/customer-card-lookup-not-found.test.ts` | I 6,45 | — |
| `__tests__/customer-card-regression-behaviour.test.ts` | I 26–27,39 | — |
| `__tests__/customer-card-signature-presentation.test.ts` | I 11,22,29 | — |
| `__tests__/customer-cases-outbound-action-canonical-scope.test.ts` | I 21,25,27,29 | — |
| `__tests__/customer-contract-document-storage-scope.test.ts` | F 62 | — |
| `__tests__/customer-contract-unsigned-edit-sql.test.ts` | A 59,61–64,94,96–98,100,223 · F 243 · L 101,103,105,202,223,243,246 | — |
| `__tests__/customer-contracts-card-archive-link.test.ts` | F 49 | — |
| `__tests__/customer-data-purge-system-actor.test.ts` | M 125,143,148,155–156,179,190 | — |
| `__tests__/customer-derived-data-purge.test.ts` | M 162,401 · I 517 · L 170,295 | — |
| `__tests__/customer-document-contract-company-bindings-sql.test.ts` | L 106,152 | — |
| `__tests__/customer-document-entity-company-bindings-sql.test.ts` | L 134 | — |
| `__tests__/customer-document-upload-site-scope.test.ts` | I 7 · F 68 · L 74 | — |
| `__tests__/customer-duplicates-business-view.test.ts` | I 6,8 | — |
| `__tests__/customer-import-queue-legacy-review.test.ts` | I 78,136,146 | — |
| `__tests__/customer-info-business-visibility.test.ts` | I 118–119,121,135–138,154–156 | — |
| `__tests__/customer-intake-committed-recovery.test.ts` | I 14,33 | — |
| `__tests__/customer-legal-communication-business-view.test.ts` | I 71 · F 13 | — |
| `__tests__/customer-legal-flow-wiring.test.ts` | F 339,345,348,364,374 · L 162,164,166,235,248,260,268,275,287,300,310,320,328,339–340,345,348,355,364,374,385,412,417,456,458,467,499,510 | — |
| `__tests__/customer-lifecycle-decision-contract-scope.test.ts` | I 28,112,233 | — |
| `__tests__/customer-merge-portal-lifecycle-convergence-sql.test.ts` | L 1298 | — |
| `__tests__/customer-onboarding-final-audit-regression.test.ts` | I 221 | — |
| `__tests__/customer-operations-summary-completeness.test.ts` | I 74 · F 281 | — |
| `__tests__/customer-poa-archive-api.test.ts` | F 95–96,156 · L 95 | — |
| `__tests__/customer-poa-site-readiness.test.ts` | I 156,313–314 · F 62 | — |
| `__tests__/customer-portal-invoice-detail-api.test.ts` | L 169 | — |
| `__tests__/customer-portfolio-consistency-sql.test.ts` | M 29 · F 46 · L 46,63,105,119,122,136 | — |
| `__tests__/customer-portfolio-page-scope.test.ts` | I 9 | — |
| `__tests__/customer-profile-contacts-business-view.test.ts` | I 10,43,53,63,94,101,165 | — |
| `__tests__/customer-registry-hydration-performance.test.ts` | F 42 | — |
| `__tests__/customer-segment-cardinality.test.ts` | I 7 | — |
| `__tests__/customer-support-public-reference-create.test.ts` | I 19 | — |
| `__tests__/customer-sync-legal-preflight.test.ts` | S 393,401,457 | — |
| `__tests__/customer-sync-poa-terminal-reference.test.ts` | F 188,211,270,273,309,337,369,385,438–441,446,481,498,563,570,605 · L 232 | — |
| `__tests__/customer-sync-profile-patch.test.ts` | L 125 | — |
| `__tests__/customer-withdrawal-stored-distance-agreement.test.ts` | I 23,86 | — |
| `__tests__/data-attribution-poa-company-point-sql.test.ts` | F 157,179 · L 81,89,94,113,118,125,143,157,165,178–179 | — |
| `__tests__/data-quality-customer-card-targets.test.ts` | I 20 | — |
| `__tests__/db-05-closed-tenant-retention-admission.test.ts` | K 133,211,216 · P 135 · M 132,184,186,211,230 · B 134,204,209,211 | — |
| `__tests__/db-05-completed-witness-field-disposition.test.ts` | K 146,307,380 · M 145,335 · B 147,307,335,381 · F 177,269,351 | — |
| `__tests__/db-05-retention-clock-after-lock.test.ts` | M 122 · L 167–169 | — |
| `__tests__/db-05-tenant-end-access-revoke.test.ts` | P 183 · M 181,210,244 | — |
| `__tests__/document-ai-extraction-tenant.test.ts` | I 13 | — |
| `__tests__/e01-k15-no-platform-contact.test.ts` | F 56 | — |
| `__tests__/ediel-ack-tenant-ombud-mail-path.test.ts` | V 177 · F 176,178 | — |
| `__tests__/ediel-actor-certificate-date-refresh.test.ts` | G 27,47,89,97,108,127,141,145,164 | — |
| `__tests__/ediel-actor-registry-customer-masterdata-link.test.ts` | V 41 · G 39,42 · I 10 · F 42 | — |
| `__tests__/ediel-actor-settings-existing-profile-company-context.test.ts` | I 41 | — |
| `__tests__/ediel-admin-outbox-action-company-scope.test.ts` | I 8 | — |
| `__tests__/ediel-agt-run-lock-sql.test.ts` | G 45,52,62,76,109,130,244,259,261,263 · F 130 | 5 → `__tests__/helpers/edielTestRunDatabase.ts` |
| `__tests__/ediel-ai-bi-processing-decision.test.ts` | F 36 | — |
| `__tests__/ediel-ai-list-stable-request-reference.test.ts` | I 39 | — |
| `__tests__/ediel-ai-page-company-scope.test.ts` | I 51,53 | — |
| `__tests__/ediel-ai-registry-route-context.test.ts` | I 23 · F 22 | — |
| `__tests__/ediel-approval-pages.test.ts` | I 13–14,166–169,173 | — |
| `__tests__/ediel-at-z01l-z01lk-supplier-profile.test.ts` | I 121 · F 91,97,145,147 | — |
| `__tests__/ediel-at-z02l-z02lk-supplier-profile.test.ts` | V 109 | — |
| `__tests__/ediel-at-z03c-supplier-queue.test.ts` | L 62 | — |
| `__tests__/ediel-at-z03c-z05c-supplier-profile.test.ts` | — | 9 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-at-z03l-z03lk-supplier-profile.test.ts` | I 122 · F 97,163,169 | — |
| `__tests__/ediel-at-z04c-supplier-profile.test.ts` | — | 9 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/ediel-at-z05l-z05lk-supplier-profile.test.ts` | L 71 | — |
| `__tests__/ediel-at-z06f-supplier-component.test.ts` | — | 16 → `__tests__/helpers/structuralOwnerFixtures.ts` · 17 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-at-z06g-supplier-component.test.ts` | — | 11 → `__tests__/helpers/structuralOwnerFixtures.ts` · 12 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-at-z14n-esco-profile.test.ts` | — | 10 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-at-z15c-z18v-esco-profile.test.ts` | — | 11 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-at-z15v-esco-profile.test.ts` | — | 10 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-at-z15vh-esco-profile.test.ts` | — | 10 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-atomic-ack-persistence.test.ts` | — | 4 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-attestation-before-register-sql.test.ts` | — | 6 → `__tests__/helpers/edielTestRunDatabase.ts` |
| `__tests__/ediel-automation-active-sla-counts.test.ts` | I 17–18 | — |
| `__tests__/ediel-bilateral-customer-source-http.test.ts` | F 22 | — |
| `__tests__/ediel-bilateral-switch-birth-profile.test.ts` | — | 6 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-bilateral-switch-resource-intake.test.ts` | — | 7 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-brp-bortfall.test.ts` | M 91 · L 300,310 | — |
| `__tests__/ediel-brp-settings-company-select-migration.test.ts` | V 47 | — |
| `__tests__/ediel-business-incident-workspace.test.ts` | I 9,12 | — |
| `__tests__/ediel-ca-recipient-review.test.ts` | P 43 · V 90,152 · G 89,93,111,135,139,151,154–159,188,190 | — |
| `__tests__/ediel-ca-root-decision-rpc.test.ts` | P 52,126 | — |
| `__tests__/ediel-ca-root-decisions.test.ts` | P 54,163 | — |
| `__tests__/ediel-cancellation-prospective-source-2ea.test.ts` | — | 3 → `__tests__/helpers/sourceOwnerFixtures.ts` · 4 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/ediel-certificate-cdp-view.test.ts` | G 140,150,252 · I 9,166,183,192,215,270 | — |
| `__tests__/ediel-certificate-ombud-owner.test.ts` | I 17 | — |
| `__tests__/ediel-certificate-route-move.test.ts` | P 32 · V 36 · G 34,39,43,94–99,101–103,133 · I 61,118 | 8 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-certification-stockholm.test.ts` | I 10 | — |
| `__tests__/ediel-closure-readset.test.ts` | — | 4 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-closure-review-action.test.ts` | — | 9 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-closure-selection.test.ts` | — | 3 → `__tests__/helpers/closureOwnerFixtures.ts` |
| `__tests__/ediel-closure-source-continuity.test.ts` | — | 14 → `__tests__/helpers/closureOwnerFixtures.ts` · 15 → `__tests__/helpers/structuralOwnerFixtures.ts` · 16 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-company-readiness-repairs-sql.test.ts` | V 97,105,144 · G 22 · F 44 | 5 → `__tests__/helpers/edielTestRunDatabase.ts` |
| `__tests__/ediel-completed-reading-clock.test.ts` | — | 12 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` |
| `__tests__/ediel-correction-context-hold.test.ts` | — | 4 → `__tests__/helpers/closureOwnerFixtures.ts` |
| `__tests__/ediel-crl-source-platform-admin-only-sql.test.ts` | P 75,128 · M 73,76 · I 96 | — |
| `__tests__/ediel-crl-source-system-proposals-sql.test.ts` | M 50 | — |
| `__tests__/ediel-crl-sources-ldap-check-sql.test.ts` | M 25 · I 22,71 | — |
| `__tests__/ediel-dated-source-measurements.test.ts` | — | 2 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` · 3 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-db-01-current-authority-parity.test.ts` | M 170 · V 180,183,185,187 · G 202 · I 172 · F 172,368 | — |
| `__tests__/ediel-db-01-party-registry-no-parallel-route.test.ts` | I 5 · F 30 | — |
| `__tests__/ediel-db02-profile-periods.test.ts` | V 23,64,69,76,80,84,88,97,100,113 | — |
| `__tests__/ediel-db05-audit19-cleanup-sql.test.ts` | K 159,279 · P 238 · M 155,240,279 · B 160,238–239,279 · F 225,229,235–237,240–241,246,248,255,257–260,262–263,267–271,277–280,283,285–286 | — |
| `__tests__/ediel-db05-completed-parent-purpose-sql.test.ts` | K 155,261 · M 154,448,472 · B 156,262 · F 277 | — |
| `__tests__/ediel-decision-evidence-retention-http.test.ts` | F 93,160,168,181,197 | — |
| `__tests__/ediel-decision-evidence-retention-workspace.test.ts` | F 68,154 | — |
| `__tests__/ediel-delivery-recovery-sql.test.ts` | — | 9 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/ediel-dgi-e66-held-assignment-decision.test.ts` | F 182,191,257,270,284,293,302,308 | — |
| `__tests__/ediel-dgi-e66-held-sweep-cron.test.ts` | F 30,47 | — |
| `__tests__/ediel-durable-source-business-outcomes.test.ts` | — | 12 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` · 28 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-durable-source-inventory.test.ts` | F 24,191 | — |
| `__tests__/ediel-e2e-04-05-period-attribution.test.ts` | L 104,141,154,161,167,189,196,204,214,220,236,261 | — |
| `__tests__/ediel-e2e-08-fullmakt-identitet.test.ts` | F 149 · L 143–144,149,152 | — |
| `__tests__/ediel-e66-receipt-cohort.test.ts` | M 64 | — |
| `__tests__/ediel-energy-sharing-complete-pairs.test.ts` | I 6 | — |
| `__tests__/ediel-energy-sharing-manual-cases-sql.test.ts` | K 52 | — |
| `__tests__/ediel-energy-sharing-manual-cases.test.ts` | I 20 | — |
| `__tests__/ediel-finance-retention-http.test.ts` | I 3 | — |
| `__tests__/ediel-fresh-business-incident.test.ts` | F 16 | — |
| `__tests__/ediel-fulfilled-business-response-with-negative-aperak.test.ts` | I 23–24 | — |
| `__tests__/ediel-grid-owner-manual-stop.test.ts` | I 14,19 | — |
| `__tests__/ediel-grid-owner-send-approval.test.ts` | P 191 · V 37 · G 35,38,40,153–154,171,178,195,267 · I 15–16 · F 145,195 | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-grid-owner-send-review.test.ts` | V 22 · G 19,27,31,70 | 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-grid-owner-transport-stage.test.ts` | V 129–130,203,207,209,211,213,244 · G 126,194,196,246–249 · F 205–206 | — |
| `__tests__/ediel-grid-owner-utilts-agreement.test.ts` | M 65 · V 43–44 · G 99 | 5 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/quarantinedUtiltsRoutes.ts` |
| `__tests__/ediel-grid-owner-utilts-profile.test.ts` | I 82,350 · F 99 | — |
| `__tests__/ediel-h-native-sql-output-buffer-completeness-c-final.test.ts` | — | 25 → `scripts/helpers/ediel-h05h08-normal-switch-native-fixture.ts` |
| `__tests__/ediel-h-original-identity-forward.test.ts` | F 85 · L 156 | — |
| `__tests__/ediel-imap-tls-required.test.ts` | I 95 · F 78,143 | — |
| `__tests__/ediel-imp-05-unattributed-mailbox-route.test.ts` | M 254,434,436 · V 255,321,437 | 11 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-inbound-actor-refusal-boundary.test.ts` | — | 10 → `__tests__/helpers/sourceOwnerFixtures.ts` · 11 → `__tests__/helpers/sourceOwnerTestDatabase.ts` · 12 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-inbound-attachment-una-single-interchange.test.ts` | I 257,310,312 · F 259 | — |
| `__tests__/ediel-inbound-case-concurrent-insert.test.ts` | F 115–116,121 | 36 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-inbound-own-source-coordinator.test.ts` | M 238 · F 238 | 89 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` · 87 → `__tests__/helpers/sourceOwnerFixtures.ts` · 88 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/ediel-inbound-reception-persistence.test.ts` | I 10 | — |
| `__tests__/ediel-inbound-verified-tenant-context.test.ts` | V 20 | — |
| `__tests__/ediel-issuer-held-copies.test.ts` | I 35 | — |
| `__tests__/ediel-issuer-inventory-proof.test.ts` | F 289 | — |
| `__tests__/ediel-issuer-p12-evidence.test.ts` | I 96 | — |
| `__tests__/ediel-issuer-platform-boundary.test.ts` | I 102–103 | — |
| `__tests__/ediel-issuer-review-server.test.ts` | I 38,77,122,146,172,180,185 | — |
| `__tests__/ediel-m08-report-options.test.ts` | I 33,51 | — |
| `__tests__/ediel-m08-report-scope.test.ts` | K 23,28 · P 22 · M 26,32,86,88 · B 29 · V 36–37,39,43,48 · G 42 | — |
| `__tests__/ediel-mailbox-claim-representation.test.ts` | I 343 | — |
| `__tests__/ediel-mailbox-runtime-columns-replay.test.ts` | I 15–16 | — |
| `__tests__/ediel-masterplan-coverage-runner-integrity.test.ts` | F 21–22,45–46,149,164,166 | — |
| `__tests__/ediel-message-retention-http.test.ts` | I 47 | — |
| `__tests__/ediel-message-session-metadata.test.ts` | — | 4 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/ediel-message-timeline-company.test.ts` | I 15 | — |
| `__tests__/ediel-national-supply-rescission-intake-http.test.ts` | F 31 | — |
| `__tests__/ediel-negative-fixture-authority.test.ts` | I 6 | — |
| `__tests__/ediel-network-registry-content.test.ts` | K 60 · M 63 · B 64 · V 41,57,65–67,86,106–107 · G 43,56,87,107 · F 91 | — |
| `__tests__/ediel-normal-switch-intent-insert-only.test.ts` | F 104 | — |
| `__tests__/ediel-onboarding-application-receipt.test.ts` | I 17 | — |
| `__tests__/ediel-operational-case-action.test.ts` | I 4,9,25 | — |
| `__tests__/ediel-operational-case-route.test.ts` | I 6,17 | — |
| `__tests__/ediel-operational-cases-view.test.ts` | I 6,13 | — |
| `__tests__/ediel-ops-03-code-release-evidence.test.ts` | B 678 · G 518 · F 538,890,1135 | — |
| `__tests__/ediel-ops-03-release-evidence.test.ts` | F 158 | — |
| `__tests__/ediel-ops-04-controlled-live-evidence-sql.test.ts` | M 164 · G 172,229,231–232,234 | — |
| `__tests__/ediel-ops-04-controlled-send-boundary.test.ts` | V 83–86 · G 64 · I 165 | — |
| `__tests__/ediel-ops-05-caller-effects.test.ts` | M 205 · F 205 | 183 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-ops-05-tenant-refusal-disposition.test.ts` | F 52 | — |
| `__tests__/ediel-outbound-legal-party-ombud.test.ts` | I 16 | — |
| `__tests__/ediel-outbox-operator-environment.test.ts` | I 10 | — |
| `__tests__/ediel-p-06-z13-birth-date.test.ts` | F 53–54 · L 53 | — |
| `__tests__/ediel-p12-env-certificate-action.test.ts` | G 134,140 · I 27 | — |
| `__tests__/ediel-p12-registration-scope.test.ts` | I 14–15 | — |
| `__tests__/ediel-permission-market-consumers.test.ts` | F 40 | — |
| `__tests__/ediel-platform-certificate.test.ts` | K 536 · P 533 · M 534,578 · V 54–55,57,59,160,515,518,593,602 · G 168,193,260,264,275,281,300,312,317,582,589,591,599,603 · I 22–23 · F 243,425 | 8 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-platform-recipient-trust.test.ts` | P 123,235 · V 127,237,370 · G 125,131,134,136,239–241,287,292,306,311,325,333,356,359,361,371–372,433,443 | 12 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-platform-recipient-view.test.ts` | I 8 | — |
| `__tests__/ediel-poll-mailbox-action-company.test.ts` | I 7–9 | — |
| `__tests__/ediel-poll-routing-outcome.test.ts` | I 65 | — |
| `__tests__/ediel-private-supply-scope-prerequisites-sql.test.ts` | M 1077 · V 1078–1080 · F 1054 | — |
| `__tests__/ediel-process-next-action-view.test.ts` | I 4,6 | — |
| `__tests__/ediel-process-retention-http.test.ts` | I 3 | — |
| `__tests__/ediel-process-review-view.test.ts` | I 7,9 | — |
| `__tests__/ediel-process-watches-view.test.ts` | I 4–5 | — |
| `__tests__/ediel-prodat-aperak-text-inbound.test.ts` | — | 35 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-c-source-register-reading-component.test.ts` | — | 23 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/ediel-prodat-date-event-actions.test.ts` | F 32 | — |
| `__tests__/ediel-prodat-date-event-smtp.test.ts` | — | 47 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-energy-product-consumers.test.ts` | — | 1 → `__tests__/fixtures/prodat-prior-flow-adapter.ts` |
| `__tests__/ediel-prodat-energy-product-inbound.test.ts` | — | 33 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-field-identity-inbound.test.ts` | — | 48 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-gas-disposition.test.ts` | — | 9 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-prodat-identity-omission-ack-scope.test.ts` | F 24 | — |
| `__tests__/ediel-prodat-ignored-source-binding.test.ts` | — | 8 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-prodat-installation-status-national.test.ts` | — | 8 → `__tests__/helpers/sourceOwnerFixtures.ts` · 11 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 12 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-prodat-message-date-version.test.ts` | — | 5 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-prodat-mixed-object-outcome.test.ts` | — | 12 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 13 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-prodat-own-application-validation.test.ts` | — | 16 → `__tests__/helpers/sourceOwnerFixtures.ts` · 17 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 18 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-prodat-own-source-register-reading-component.test.ts` | — | 22 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/ediel-prodat-own-source-runtime-integration.test.ts` | — | 20 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/ediel-prodat-permission-ack-consumers.test.ts` | — | 1 → `__tests__/fixtures/prodat-prior-flow-adapter.ts` |
| `__tests__/ediel-prodat-permission-ack-inbound.test.ts` | — | 45 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-prior-flow.test.ts` | I 63 | 5 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-prodat-prior-permission-rule-log.test.ts` | — | 11 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-prodat-register-admin-panel.test.ts` | F 19 | — |
| `__tests__/ediel-prodat-register-autopilot-flow.test.ts` | F 170,200,334–335,346 | 2 → `__tests__/fixtures/ediel-tgt-orchestration-source-port.ts` · 3 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-prodat-register-batch-application.test.ts` | I 17 · F 191,307 | 8 → `__tests__/helpers/sourceOwnerFixtures.ts` · 9 → `__tests__/helpers/prodatInboundSourceFixture.ts` · 10 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 11 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-prodat-register-compat-outbound.test.ts` | I 13 | — |
| `__tests__/ediel-prodat-register-tgt-actions.test.ts` | — | 1 → `__tests__/fixtures/ediel-tgt-orchestration-source-port.ts` |
| `__tests__/ediel-prodat-register-tgt-tenant-and-variant.test.ts` | — | 2 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-prodat-register-validation-evidence.test.ts` | — | 15 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 16 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-prodat-remaining-d-consumers.test.ts` | I 105,116 | 6 → `__tests__/fixtures/prodat-prior-flow-adapter.ts` |
| `__tests__/ediel-prodat-remaining-d-inbound.test.ts` | I 15 | 30 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-reporting-chain.test.ts` | M 94 · G 94 · I 13–14 · F 94 | 6 → `__tests__/fixtures/ediel-pinned-prodat-read-boundary.ts` |
| `__tests__/ediel-prodat-sender-transport-sql.test.ts` | M 54 · V 68 · G 16 · F 14 | — |
| `__tests__/ediel-prodat-z04-persisted-ack.test.ts` | F 216 | 6 → `__tests__/fixtures/prodat-prior-flow.ts` · 16 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-prodat-z10-own-source-register-reading-declarations.test.ts` | M 97 | — |
| `__tests__/ediel-prodat-z10-own-source-runtime-integration.test.ts` | — | 18 → `__tests__/helpers/prodatZ10OwnSourceReadingRuntimeFixture.ts` |
| `__tests__/ediel-production-actor-role-coexistence.test.ts` | V 14,63,67 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/ediel-production-route-role-binding.test.ts` | V 24,63,70,93,103,158,168,171 · G 28,33,43,99,102 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-public-pem-import.test.ts` | G 99 · I 16 | — |
| `__tests__/ediel-published-recipient-pkix.test.ts` | I 332,356 | — |
| `__tests__/ediel-r443-a09-replay.test.ts` | I 18 | — |
| `__tests__/ediel-r443-a10-customer-switch.test.ts` | L 94,111,113 | — |
| `__tests__/ediel-r443-a29-report-time.test.ts` | I 100,102 | — |
| `__tests__/ediel-r443-ack-follow-up.test.ts` | I 385 · F 255 | — |
| `__tests__/ediel-r443-actor-evidence.test.ts` | F 500–501 | — |
| `__tests__/ediel-r443-agreements-166.test.ts` | F 41 | — |
| `__tests__/ediel-r443-agt-admin-history.test.ts` | I 13–14 · F 83,105 | — |
| `__tests__/ediel-r443-agt-cancellation.test.ts` | F 49 | — |
| `__tests__/ediel-r443-agt-change-boundary.test.ts` | P 129 · V 100–103,113,115,120,248,256,264,266,276,291 · G 34,94,112,216,313,319,330 | — |
| `__tests__/ediel-r443-agt-import-profile.test.ts` | I 7,10 | — |
| `__tests__/ediel-r443-agt-legacy-actions.test.ts` | F 69 | — |
| `__tests__/ediel-r443-agt-mailbox-access.test.ts` | I 10 · F 56 | — |
| `__tests__/ediel-r443-agt-maintenance.test.ts` | F 57 | — |
| `__tests__/ediel-r443-agt-utilts-inbound.test.ts` | — | 7 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-r443-aktorsregister-roll-omfattning.test.ts` | V 196,213 · G 188,208 · I 79,156,297–301 | — |
| `__tests__/ediel-r443-alarm-mail.test.ts` | P 77 · M 75,311–312,323 · V 76 · G 218,228,232 · I 25 | — |
| `__tests__/ediel-r443-approval-sql.test.ts` | V 31,33,38,42,93,104,108,126 · G 47,86,112 · F 86,112 | — |
| `__tests__/ediel-r443-av07-smtp.test.ts` | V 11–14 | — |
| `__tests__/ediel-r443-bilateral-scope.test.ts` | F 12 | — |
| `__tests__/ediel-r443-case-guide.test.ts` | I 46 | — |
| `__tests__/ediel-r443-certificate-renewal.test.ts` | P 68 · M 70 · G 71 · I 15,21,78,138,149 | — |
| `__tests__/ediel-r443-certification-evidence.test.ts` | F 11–12,15,28,42 | — |
| `__tests__/ediel-r443-ddq-mandate-smtp.test.ts` | V 101–102 · F 102,110,113,160,164 · L 113 | — |
| `__tests__/ediel-r443-disconnect-assessment.test.ts` | L 542,572,596,600 | 9 → `__tests__/helpers/disconnectionReviewScope.ts` |
| `__tests__/ediel-r443-disconnect-form-page.test.ts` | I 25 · L 10 | — |
| `__tests__/ediel-r443-disconnect-review-gate.test.ts` | — | 5 → `__tests__/helpers/disconnectionReviewScope.ts` |
| `__tests__/ediel-r443-disconnect-review-send.test.ts` | — | 6 → `__tests__/helpers/disconnectionReviewScope.ts` |
| `__tests__/ediel-r443-disconnect-review-year-end.test.ts` | — | 6 → `__tests__/helpers/disconnectionReviewScope.ts` |
| `__tests__/ediel-r443-e33-settlement-guard.test.ts` | B 230 | 6 → `__tests__/helpers/r443ResponseActor.ts` |
| `__tests__/ediel-r443-e66-peak-decision.test.ts` | K 96 · M 94 · B 97 · V 100–101,103 | 16 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/ediel-r443-e73-dgi-authority.test.ts` | V 193,196–197,326,497,506,515,527,536,551,628–630,633,708–716,718,727,745,764,767,937–939,943,946,955,959 · G 183–184,198,200,375,425,427,444,458–459,596 · F 507,509,536,945–946 | — |
| `__tests__/ediel-r443-e73-fixture-role.test.ts` | — | 4 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-r443-e73-location.test.ts` | V 413–414 · I 238 · F 414,422,425,512,517,928,936,1064 · L 425 | — |
| `__tests__/ediel-r443-e73-reply.test.ts` | K 726–727 · M 725,728,762,764 · B 729 · V 425–428,466–467,474,821–822,830–832 · F 85,582 | 2 → `__tests__/helpers/e66MixedEvidenceFixture.ts` · 3 → `__tests__/helpers/e66RequestSyncFixture.ts` |
| `__tests__/ediel-r443-g03-beneficiary.test.ts` | M 119 · F 41,159 · L 41 | — |
| `__tests__/ediel-r443-g03-own-dgi.test.ts` | M 103 · F 324–325 | — |
| `__tests__/ediel-r443-g05-revocation.test.ts` | F 39,124,171 · L 39 | — |
| `__tests__/ediel-r443-grid-owner-route.test.ts` | — | 2 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-r443-held-packaging-contrl.test.ts` | K 92 · P 91 · M 94 · V 95,194 · G 204,213 · I 23 | — |
| `__tests__/ediel-r443-import-preview.test.ts` | I 29 | — |
| `__tests__/ediel-r443-j01-t24-record.test.ts` | I 74,76 | — |
| `__tests__/ediel-r443-last-flow.test.ts` | — | 1 → `__tests__/helpers/structuralOwnerFixtures.ts` |
| `__tests__/ediel-r443-mail-part-custody.test.ts` | G 126 · I 244 · F 30,121–122,141–142,204,210 | — |
| `__tests__/ediel-r443-materializer.test.ts` | F 17 | — |
| `__tests__/ediel-r443-metering-deadline-reviews.test.ts` | L 89 | — |
| `__tests__/ediel-r443-mime-attempt.test.ts` | F 40 | — |
| `__tests__/ediel-r443-network-flow.test.ts` | L 69 | — |
| `__tests__/ediel-r443-notice-registration.test.ts` | F 48 | — |
| `__tests__/ediel-r443-portal-quantity.test.ts` | F 93 | — |
| `__tests__/ediel-r443-producer-mandates.test.ts` | V 221 · G 221 · I 17 | — |
| `__tests__/ediel-r443-protected-billing-partner.test.ts` | K 75 · M 73 · B 76 · I 22–23 · F 82 · L 88,90,98 | 12 → `__tests__/helpers/twoTenantNativeSql.ts` · 109 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/ediel-r443-protected-catalogue.test.ts` | M 260,291–292,360 · V 97 · G 97 | — |
| `__tests__/ediel-r443-protected-cleanup.test.ts` | I 7,9 | — |
| `__tests__/ediel-r443-protected-message-guards.test.ts` | K 167 · M 62 · B 64,168 · L 76 | 11 → `__tests__/helpers/twoTenantNativeSql.ts` · 103 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/ediel-r443-protected-read-mask.test.ts` | K 101 · M 99 · B 102 · I 50 · F 114 · L 114,121,169,245–246 | 13 → `__tests__/helpers/twoTenantNativeSql.ts` · 127 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/ediel-r443-protected-registration.test.ts` | K 110 · M 108 · B 111 | 17 → `__tests__/helpers/committedServiceBridge.ts` · 12 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/ediel-r443-protected-review-followup.test.ts` | K 72,75 · P 71 · M 69,77 · B 76 · V 115,277 · G 115,277 · L 92,94 | — |
| `__tests__/ediel-r443-r13-overview.test.ts` | F 59 | 5 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-r443-r13-z14n.test.ts` | — | 6 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-r443-r15-permission-start-sql.test.ts` | F 61 | — |
| `__tests__/ediel-r443-r15-report-start-review.test.ts` | I 220,222 | — |
| `__tests__/ediel-r443-r18-report-time.test.ts` | I 53,55 | 7 → `__tests__/helpers/r443ResponseActor.ts` |
| `__tests__/ediel-r443-r18-spring.test.ts` | — | 1 → `__tests__/helpers/r443ResponseActor.ts` |
| `__tests__/ediel-r443-recovery-privacy.test.ts` | I 14 | — |
| `__tests__/ediel-r443-regulation-source.test.ts` | I 14 | — |
| `__tests__/ediel-r443-response-risk-notice.test.ts` | M 69,76,151 · V 218–220,222–223,228,230,233 · F 53 | — |
| `__tests__/ediel-r443-rule-profile-activation.test.ts` | P 65 · I 17 | — |
| `__tests__/ediel-r443-rule-reviews.test.ts` | I 40 | — |
| `__tests__/ediel-r443-s02-switch-dates.test.ts` | — | 4 → `__tests__/helpers/structuralOwnerFixtures.ts` · 5 → `__tests__/helpers/sourceOwnerFixtures.ts` · 6 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-r443-scenarios-166.test.ts` | I 37 | — |
| `__tests__/ediel-r443-sharing-start-reviews.test.ts` | I 16,36,42 | — |
| `__tests__/ediel-r443-smode-a209.test.ts` | F 24 | — |
| `__tests__/ediel-r443-smode-actions.test.ts` | I 18–19 | — |
| `__tests__/ediel-r443-smode-chain.test.ts` | I 19 | — |
| `__tests__/ediel-r443-smode-inbound-routing.test.ts` | — | 10 → `__tests__/helpers/sourceOwnerFixtures.ts` · 11 → `__tests__/helpers/sourceOwnerTestDatabase.ts` · 12 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-r443-smode-inbound.test.ts` | I 19–20 | — |
| `__tests__/ediel-r443-smode-repeat-scope.test.ts` | F 30 | — |
| `__tests__/ediel-r443-smode-repeat.test.ts` | F 27 | — |
| `__tests__/ediel-r443-smode-retroactive.test.ts` | F 28,39 | — |
| `__tests__/ediel-r443-smode-s07-single-decision.test.ts` | F 15 | — |
| `__tests__/ediel-r443-supply-period-billing.test.ts` | I 104 · F 109 | — |
| `__tests__/ediel-r443-system-certificate-reviews.test.ts` | G 60,92 · I 22 | — |
| `__tests__/ediel-r443-transport-calendar.test.ts` | F 27–28,62–63 | — |
| `__tests__/ediel-r443-withdrawal-watch.test.ts` | P 72 · M 74 · I 18 | — |
| `__tests__/ediel-r443-xml-org-identity.test.ts` | I 68 | — |
| `__tests__/ediel-r4456-certificate-affected-companies.test.ts` | M 60 · V 61,82–85 · G 36 · I 56 | — |
| `__tests__/ediel-r4456-certificate-alarms.test.ts` | V 50 · G 40,69,81,87,99,101,215 | 28 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-r4456-certificate-search-and-plaintext.test.ts` | M 128 · G 164,515,539,615,619,632,645,650 | — |
| `__tests__/ediel-r4456-closed-routes-page.test.ts` | I 13 | — |
| `__tests__/ediel-r4456-crl-overdue-alarm.test.ts` | — | 27 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-r4456-crl-refresh-times.test.ts` | M 66 · I 63 | — |
| `__tests__/ediel-r4456-held-permission-answer-sql.test.ts` | K 151 · M 150 · B 152 · F 61,657 · L 555,596 | — |
| `__tests__/ediel-r4456-metering-retention-page.test.ts` | K 30,34 · M 33,36 · B 35 | — |
| `__tests__/ediel-r4456-metering-retention-sql.test.ts` | K 126 · M 124 · B 127 · L 74,308,312 | — |
| `__tests__/ediel-r4456-numeric-zeros-and-syntax-points.test.ts` | I 9 | — |
| `__tests__/ediel-r4456-okanda-serier.test.ts` | V 105 · I 52 · F 105 | 12 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-r4456-omradesserier-sql.test.ts` | K 126 · M 130 · B 131 · V 97,128 · G 127,290 | — |
| `__tests__/ediel-r4456-recipient-presence.test.ts` | V 68,70,116,140,148 · G 43,57,77,83,85 | — |
| `__tests__/ediel-r4456-resend-proof-of-loss.test.ts` | K 132–133 · P 129 · M 131,135–136,668 · B 134 | — |
| `__tests__/ediel-r4456-s08-mottagning.test.ts` | I 17 | 9 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-r4456-saved-syntax-decision.test.ts` | I 15 | — |
| `__tests__/ediel-r4456-saved-utilts-route-encrypted.test.ts` | I 12,14,172,313 · F 174 | — |
| `__tests__/ediel-r4456-serier-visning.test.ts` | I 56 | — |
| `__tests__/ediel-r4456-stang-historiktillstand-sida.test.ts` | F 42 | — |
| `__tests__/ediel-r4456-switch-t24-watch.test.ts` | M 131 · V 132 · G 829 · I 30 · F 70,588 | — |
| `__tests__/ediel-r4456-t24-rule-review-page.test.ts` | K 25,29 · M 28,31 · B 30 | — |
| `__tests__/ediel-r4456-unreadable-mail-case.test.ts` | K 129–130 · P 133 · M 128,132 · B 131 | — |
| `__tests__/ediel-r4456-utilts-routes-encrypted-sql.test.ts` | V 73 · G 72 | — |
| `__tests__/ediel-r4456-z03h-agreement-sql.test.ts` | K 91 · P 88,193 · M 90 · B 92,223 · V 94,115–117,306 · F 104,397 · L 104,106 | — |
| `__tests__/ediel-r4456-z03h-agreement-ui.test.ts` | I 58 · F 112 | — |
| `__tests__/ediel-r4456-z03h-agreement.test.ts` | F 80,218 | — |
| `__tests__/ediel-r4456-z15-ending-review-page.test.ts` | K 28,30 · M 27,32 · B 31 | — |
| `__tests__/ediel-r4456-z15-ending-review-sql.test.ts` | K 165 · M 164 · B 166 · F 57 | — |
| `__tests__/ediel-r4456-z15c-permission-reopen-sql.test.ts` | K 168 · M 166 · B 169 · F 995,1099 | — |
| `__tests__/ediel-r4456-z15c-rule-review-page.test.ts` | K 30,32 · P 29 · M 28,34 · B 33 | — |
| `__tests__/ediel-r4456-z18v-datum-z13-undertyp-sql.test.ts` | K 179 · M 184 · B 185,848 · V 187–189,191 · I 16 · F 140 | — |
| `__tests__/ediel-r4456-z18v-rattelse-datum.test.ts` | I 10 | — |
| `__tests__/ediel-received-context-outcomes.test.ts` | — | 1 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-received-context-reader.test.ts` | — | 12 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-received-prodat-response-validation.test.ts` | — | 17 → `__tests__/helpers/sourceOwnerFixtures.ts` · 18 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 19 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-received-structural-qualification.test.ts` | F 29,331 | 4 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-received-structure-reader-boundaries.test.ts` | — | 16 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-received-structure-reader-deadline.test.ts` | — | 10 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-received-structure-reader.test.ts` | — | 13 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-received-z02-end-user-address-runtime.test.ts` | — | 13 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-received-z04h-address-availability.test.ts` | M 122 · F 122 | 9 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-received-z04h-register-rejection.test.ts` | — | 12 → `__tests__/helpers/sourceOwnerFixtures.ts` · 13 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-received-z04h-required-field-rejection.test.ts` | — | 11 → `__tests__/helpers/sourceOwnerFixtures.ts` · 12 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-received-z04h-structural-field-rejection.test.ts` | — | 11 → `__tests__/helpers/sourceOwnerFixtures.ts` · 12 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-received-z10-first-effect-predecessor.test.ts` | — | 5 → `__tests__/helpers/structuralOwnerFixtures.ts` · 6 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` · 7 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-recipient-preparation.test.ts` | F 241 | — |
| `__tests__/ediel-record-retention-http.test.ts` | I 33 | — |
| `__tests__/ediel-recovery-operator-actions.test.ts` | I 10,15–17,19 | — |
| `__tests__/ediel-registered-original-trigger-priority-forward.test.ts` | F 209 | — |
| `__tests__/ediel-registered-recipient-trust.test.ts` | P 105 · V 109 · G 107,112,115,117,186–190,206,209,223,244,246,264 · I 152,406 · F 365 | 10 → `__tests__/helpers/signingChainDatabase.ts` · 12 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/ediel-registry-approved-source.test.ts` | P 37 · V 146 · G 143,150,221,292 | — |
| `__tests__/ediel-registry-archive-upgrade.test.ts` | F 97 | — |
| `__tests__/ediel-registry-auto-hold.test.ts` | V 69,124 · G 68,73,76,78,120,130,142,167,175 | — |
| `__tests__/ediel-registry-ca-evidence.test.ts` | G 144–145,206,208–211,337–347 · F 188 | — |
| `__tests__/ediel-registry-ca-guard.test.ts` | G 72–73,97,116–119 | — |
| `__tests__/ediel-registry-file-decision.test.ts` | P 40,137 · F 114 | — |
| `__tests__/ediel-registry-file-review.test.ts` | I 34,42,92,236,293 | — |
| `__tests__/ediel-registry-market-source.test.ts` | I 12 | — |
| `__tests__/ediel-registry-preview-screen.test.ts` | I 42,83–84 | — |
| `__tests__/ediel-registry-previous-recipients.test.ts` | G 46,107,122,183 · F 122 | — |
| `__tests__/ediel-registry-publication-binding.test.ts` | I 36,56 · F 35 | — |
| `__tests__/ediel-registry-publication-commit.test.ts` | G 35,37,98–99,102 | — |
| `__tests__/ediel-registry-publication-dispatch.test.ts` | V 87 · G 85,89,94,156,259,280,307,312–317,319–321,461 · I 45 · F 47 | — |
| `__tests__/ediel-registry-publication-effects.test.ts` | V 34,73,85 · G 33,36,57,61,69–71,78,80 | — |
| `__tests__/ediel-registry-publication-import-effects.test.ts` | G 84 | — |
| `__tests__/ediel-registry-publication-owner-state.test.ts` | V 57,92,117 · G 58,118,124 · I 7 | — |
| `__tests__/ediel-registry-publication-owners.test.ts` | G 35 · I 10–11 | — |
| `__tests__/ediel-registry-publication-plan.test.ts` | I 14,89 | — |
| `__tests__/ediel-registry-publication-preview.test.ts` | I 19 · F 16 | — |
| `__tests__/ediel-registry-publication-screen.test.ts` | F 92 | — |
| `__tests__/ediel-registry-publication-simulation.test.ts` | G 42 | — |
| `__tests__/ediel-registry-publication.test.ts` | P 46,148 | — |
| `__tests__/ediel-registry-published-route.test.ts` | V 70,144,148 · G 68,72,77,136–142,145–146,155 · I 24 · F 26 | — |
| `__tests__/ediel-registry-recipient-actions.test.ts` | I 22,50 · F 69,75 | — |
| `__tests__/ediel-registry-recipient-candidates.test.ts` | G 88,92,143,158,177 | — |
| `__tests__/ediel-registry-recipient-comparison.test.ts` | F 23,38 | — |
| `__tests__/ediel-registry-recipient-execution.test.ts` | I 23 · F 118 | — |
| `__tests__/ediel-registry-recipient-history.test.ts` | I 129 | — |
| `__tests__/ediel-registry-recipient-lookup.test.ts` | I 21 | — |
| `__tests__/ediel-registry-recipient-observer.test.ts` | I 59 | — |
| `__tests__/ediel-registry-recipient-panel.test.ts` | F 118,313 | — |
| `__tests__/ediel-registry-recipient-preview-sql.test.ts` | V 124 · G 111,122,131,159,225,233–235,239–243,256,272,282,284,346 · I 166,190 | — |
| `__tests__/ediel-registry-recipient-preview.test.ts` | I 12 | — |
| `__tests__/ediel-registry-recipient-reader.test.ts` | I 13 | — |
| `__tests__/ediel-registry-recipient-registration.test.ts` | G 238,274,344–347,392,397–398,400,458,480,537,584,614,646,662,672,693,807,853,875,937,940,950,960–966 · I 261,373,684–685 | — |
| `__tests__/ediel-registry-recipient-steps.test.ts` | I 24 | — |
| `__tests__/ediel-registry-recipient-view.test.ts` | I 17,60 · F 32–33 | — |
| `__tests__/ediel-registry-review-archive.test.ts` | P 61,151,156 · V 69 · G 68,149,155 | — |
| `__tests__/ediel-registry-review-entrypoints.test.ts` | I 12,22–23 | — |
| `__tests__/ediel-registry-reviewed-application.test.ts` | I 48 | — |
| `__tests__/ediel-registry-route-sources-sql.test.ts` | V 24,96 · G 22,26,95 | — |
| `__tests__/ediel-registry-send-chain.test.ts` | V 114,191 · G 111–112,116,118 · I 18,22 | 11 → `__tests__/helpers/productionActivationDatabase.ts` · 12 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-registry-snapshot-diff.test.ts` | I 6,16 | — |
| `__tests__/ediel-regulated-supply-contract-selection.test.ts` | F 29 | — |
| `__tests__/ediel-rejected-bilateral-switch-birth-profile.test.ts` | — | 11 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-rejected-bilateral-switch-intake.test.ts` | — | 12 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-rejected-h-required-field-birth.test.ts` | — | 10 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-rejected-z04h-identity-scope.test.ts` | — | 5 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-reporting-obligation-context.test.ts` | I 4,7 | — |
| `__tests__/ediel-requested-change-owned-site-origin.test.ts` | M 137 | — |
| `__tests__/ediel-requested-customer-change-facts.test.ts` | K 124 · M 123 · B 125 | — |
| `__tests__/ediel-requested-customer-change-http.test.ts` | F 30 | — |
| `__tests__/ediel-retention-held-inspection-realign-rebase-sql.test.ts` | K 198 · M 196–197 · B 191 | — |
| `__tests__/ediel-retention-read-scope-basis-source-sql.test.ts` | K 156 · M 154–155,247 · B 149,216 | — |
| `__tests__/ediel-retention-workspace-selection.test.ts` | I 34,39–40 | — |
| `__tests__/ediel-reviewed-closure-source.test.ts` | — | 3 → `__tests__/helpers/closureOwnerFixtures.ts` |
| `__tests__/ediel-route-registry-action-context.test.ts` | I 25,28 | — |
| `__tests__/ediel-route-wizard-mailbox-scope.test.ts` | I 7 | — |
| `__tests__/ediel-rule-log-measurements.test.ts` | I 85 | — |
| `__tests__/ediel-s10-energy-product-operator-ack.test.ts` | — | 4 → `__tests__/fixtures/prodat-prior-flow-adapter.ts` |
| `__tests__/ediel-s10-korrelation-z15c-693.test.ts` | — | 6 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-s10-prodat-kvittensvagar.test.ts` | — | 12 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-s10-utilts-s02-e87.test.ts` | V 77,85 | — |
| `__tests__/ediel-s11-z09d-slut-z03.test.ts` | F 29 · L 29 | — |
| `__tests__/ediel-s11-z13-21d.test.ts` | F 62,138 | — |
| `__tests__/ediel-s11-z18-utlosare.test.ts` | I 14 | — |
| `__tests__/ediel-s12-supplier-onboarding.test.ts` | V 92 · I 40,101,143,177 · F 178 | — |
| `__tests__/ediel-s1e-identity-sql-twin-sql.test.ts` | F 150,327,431,457,470 · L 431,470 | — |
| `__tests__/ediel-s1e-z03-poa-readiness.test.ts` | F 22–23 | — |
| `__tests__/ediel-s1e-z03-poa-send-gate-sql.test.ts` | F 57–58,67,145,255 · L 215 | — |
| `__tests__/ediel-s3-ombud-avtal.test.ts` | V 67–68,100,134 · G 74 | — |
| `__tests__/ediel-s3-uppsagning-anmalan.test.ts` | F 779 · L 172,501,534,546 | — |
| `__tests__/ediel-s4-fingerprint-gates-sql.test.ts` | M 165,175,283,287 · V 98–101,372,374 · G 92,123,193,195–196 · F 182 | — |
| `__tests__/ediel-s4-grindar.test.ts` | V 181–184 · F 107,188 | — |
| `__tests__/ediel-s4-prodat-plaintext-stage-sql.test.ts` | G 67 | — |
| `__tests__/ediel-s8-blandade-split-child-sql.test.ts` | M 46 | — |
| `__tests__/ediel-s8-test-environment-gate.test.ts` | I 90 · F 101 | — |
| `__tests__/ediel-s8-utilts-operator-final-decision.test.ts` | F 197 | 9 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-s8-utilts-runtime-budget.test.ts` | — | 9 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-sc-001-002-own-market-identity.test.ts` | F 61 | — |
| `__tests__/ediel-sc-012-dual-role-state-isolation.test.ts` | F 189,200,208,211,224 | 70 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` · 84 → `__tests__/helpers/sourceOwnerFixtures.ts` · 85 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 86 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-sc-014-unattributed-reception.test.ts` | M 192,428 · V 429 | 116 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-sc-021-denial-state-ack-effects.test.ts` | M 217 · F 233,252 | 106 → `__tests__/helpers/sourceOwnerFixtures.ts` · 107 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-sc-022-overdue-contact-effects.test.ts` | M 177 · F 195 | — |
| `__tests__/ediel-sc-031-ignored-base-fields-business-projection-20261018.test.ts` | — | 9 → `__tests__/helpers/structuralOwnerFixtures.ts` · 12 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-sc-031-ignored-ud-business-staging-root-20261013.test.ts` | — | 9 → `__tests__/fixtures/prodat-prior-flow.ts` · 13 → `__tests__/helpers/structuralOwnerFixtures.ts` |
| `__tests__/ediel-sc-031-source-owned-business-projection-root-20261014.test.ts` | — | 10 → `__tests__/fixtures/prodat-prior-flow.ts` · 13 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 14 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` |
| `__tests__/ediel-sc-036-late-ack-after-z04.test.ts` | F 42 | — |
| `__tests__/ediel-sc-036-legacy-late-ack.test.ts` | I 27 · F 53 | — |
| `__tests__/ediel-sc-037-future-start.test.ts` | F 10 | — |
| `__tests__/ediel-sc-044-047-utilts-scenarios.test.ts` | V 63–65 | — |
| `__tests__/ediel-sc-051-revision-treatment.test.ts` | — | 16 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-sc-054-storage-failure-no-positive-aperak.test.ts` | F 98 | 93 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-sc-055-wrong-legal-ack-isolation.test.ts` | L 167 | — |
| `__tests__/ediel-sc-057-registry-import-lifecycle.test.ts` | G 86 · F 105 | — |
| `__tests__/ediel-sc-059-registered-subaddress.test.ts` | F 113 | — |
| `__tests__/ediel-sc-068-reference-authority-boundary.test.ts` | V 252–256 · F 294 | 17 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-sc-069-scope-inbound.test.ts` | V 209–212 · G 205–206,225 | 119 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` · 129 → `__tests__/helpers/sourceOwnerFixtures.ts` · 130 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/ediel-service-administration.test.ts` | F 25 | — |
| `__tests__/ediel-service-evidence-review.test.ts` | F 39 | — |
| `__tests__/ediel-signed-brp-contract-selection.test.ts` | F 27 | — |
| `__tests__/ediel-signed-contract-check.test.ts` | B 128 · F 34–35 · L 34–35,38,40,47,106–113,213 | 1 → `__tests__/helpers/signableContractFixture.ts` · 2 → `__tests__/helpers/newBusinessGateDatabase.ts` · 7 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/ediel-smime-payload-reattribution-action.test.ts` | I 21 | — |
| `__tests__/ediel-smtp-post-acceptance.test.ts` | F 100 | — |
| `__tests__/ediel-snapshot-capture-rpc-deadline.test.ts` | I 16 | — |
| `__tests__/ediel-source-decision-timeline.test.ts` | F 63,126 | 6 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` · 7 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-source-owner-explicit-codes.test.ts` | — | 2 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-source-owner-processor.test.ts` | — | 4 → `__tests__/helpers/sourceOwnerFixtures.ts` · 5 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 12 → `__tests__/helpers/sourceOwnerTestDatabase.ts` |
| `__tests__/ediel-source-owner-reading-fixture.test.ts` | — | 2 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-source-owner-runtime.test.ts` | F 75 | 2 → `__tests__/helpers/sourceOwnerFixtures.ts` · 3 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 7 → `__tests__/helpers/sourceOwnerTestDatabase.ts` · 17 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-source-producer-reference.test.ts` | I 20 | — |
| `__tests__/ediel-source-qualified-technical-contrl-admission.test.ts` | M 106,145–146 | — |
| `__tests__/ediel-structural-owner-fixtures.test.ts` | — | 2 → `__tests__/helpers/structuralOwnerFixtures.ts` |
| `__tests__/ediel-structural-readset-received-ack.test.ts` | — | 8 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-structural-review-own-source-reading.test.ts` | — | 20 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 9 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-structural-source-wire.test.ts` | — | 3 → `__tests__/helpers/sourceDecisionTimelineFixtures.ts` |
| `__tests__/ediel-supply-end-field-omissions.test.ts` | — | 5 → `scripts/helpers/ediel-h05h08-normal-switch-native-fixture.ts` |
| `__tests__/ediel-supply-source-runtime-prerequisites-sql.test.ts` | F 21 · L 21 | — |
| `__tests__/ediel-switch-cancellation-customer-source.test.ts` | L 61 | — |
| `__tests__/ediel-t26-supplier-termination-action.test.ts` | I 23–24 · F 70,236 | — |
| `__tests__/ediel-technical-ack-long-reference-prefix.test.ts` | F 206 | — |
| `__tests__/ediel-ten-01-02-identity-gate.test.ts` | V 29–31,33 · F 88 | — |
| `__tests__/ediel-tenant-diagnostic-custody.test.ts` | — | 4 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/ediel-tenant-read-authority.test.ts` | F 45,96–99 | — |
| `__tests__/ediel-tenant-send-authority.test.ts` | F 12 | — |
| `__tests__/ediel-test-ack-override-gate.test.ts` | F 65 | — |
| `__tests__/ediel-test-case-register-sql.test.ts` | G 205 | 9 → `__tests__/helpers/edielTestRunDatabase.ts` |
| `__tests__/ediel-test-center-company-choice.test.ts` | I 8 | — |
| `__tests__/ediel-test-configuration-route-source.test.ts` | K 108–109 · M 107,111 · B 110,199 · V 112 · G 118,216 | — |
| `__tests__/ediel-test-run-link-replace.test.ts` | G 37 | — |
| `__tests__/ediel-tgt-missing-profile-feedback.test.ts` | I 5 | — |
| `__tests__/ediel-tr09-administrator-alarms.test.ts` | I 19,40,125 | — |
| `__tests__/ediel-tr09-production-family-consumers.test.ts` | V 158–161 | — |
| `__tests__/ediel-trust-four-eyes-crl-snapshots-sql.test.ts` | M 39 | — |
| `__tests__/ediel-trust-read-crl-per-ca-sql.test.ts` | M 42 · I 39 | — |
| `__tests__/ediel-unresolved-notice-columns.test.ts` | M 35 | — |
| `__tests__/ediel-unresolved-page.test.ts` | I 24 | — |
| `__tests__/ediel-utilts-bound-ownership.test.ts` | I 6 | — |
| `__tests__/ediel-utilts-current-execution-actor.test.ts` | F 12 | — |
| `__tests__/ediel-utilts-decision-reuse.test.ts` | — | 3 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-utilts-err-boundary-mismatch.test.ts` | — | 5 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-utilts-err-gateway.test.ts` | M 281 · V 283–286 | — |
| `__tests__/ediel-utilts-mail-no-legacy-meter-writer.test.ts` | I 41 | — |
| `__tests__/ediel-utilts-monthly-consumption-offset.test.ts` | — | 7 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` |
| `__tests__/ediel-utilts-observation-processor-handoff.test.ts` | — | 11 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-utilts-persistence-processor.test.ts` | — | 4 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-utilts-positive-ack-authority.test.ts` | F 20 | — |
| `__tests__/ediel-utilts-processor-decision-reuse.test.ts` | — | 13 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/ediel-utilts-s01-area-aggregate-sql.test.ts` | B 288 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/ediel-verified-grid-owner-flow.test.ts` | V 39 · I 19 · F 85 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-verified-grid-owner-link.test.ts` | P 110 · V 171,393,621–622,652,678,716,839 · G 152,156–157,169–170,199,341,394–400,525,553,598,608,618–619,648,651,667,675,682,684,713,720,722,747,774,776,791,793,820,835,837 · I 29 · F 311,351,602,613 | 11 → `__tests__/helpers/verifiedGridOwnerRecovery.ts` · 13 → `__tests__/helpers/newBusinessGateDatabase.ts` · 14 → `__tests__/helpers/productionActivationDatabase.ts` |
| `__tests__/ediel-verified-grid-owner-routes.test.ts` | V 53,504,510,548,671,725–726,1080,1146,1186–1189,1347–1348,1587,1745,1756–1757,1759,1763–1764,1853–1854,1866,1895,1909,1919 · G 51,57,59,61,197–198,269,283,299,319,353–357,364,381,384,391,393–396,398,418,431,442,587,761,763,770,861–871,900,931,935,938,941,1078,1157,1307,1324,1340–1346,1371,1474,1567,1702,1772,1855,1867,1869,1902–1905,1934,1971,1978 · I 14,1114 · F 1523,1525,1549,1703 · L 1523,1525,1535,1552,1557 | 6 → `__tests__/helpers/productionActivationDatabase.ts` · 1096 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-verified-grid-owner-source.test.ts` | P 80 · V 82,174–175 · G 81,86,94,152,166–172,181,190 · I 109 | — |
| `__tests__/ediel-verified-grid-owner-switch.test.ts` | F 45,47,57,63,65–66,72,186,256,274,312 · L 63,65 | 5 → `__tests__/helpers/productionActivationDatabase.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-verify-imported-grid-owners.test.ts` | P 82,100,102 · G 60,153,190 · I 20 | 10 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ediel-z01-current-authorization.test.ts` | F 124 | — |
| `__tests__/ediel-z01-godr-supersession-scope.test.ts` | F 123 | — |
| `__tests__/ediel-z01-test-grid-owner.test.ts` | P 65 · V 46,48,50,117–118,120 · G 45,55,57,160,162 | — |
| `__tests__/ediel-z01-worker-authorization-order.test.ts` | F 135,162,256 | — |
| `__tests__/ediel-z02-held-history-producer.test.ts` | M 192 · F 192 | 78 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-z02-original-grid-refusal.test.ts` | M 77 | — |
| `__tests__/ediel-z02-terminal-protocol-replay.test.ts` | M 167 · F 167,170 | — |
| `__tests__/ediel-z02-worker-result-preservation.test.ts` | F 61 | — |
| `__tests__/ediel-z03-dispatch-window.test.ts` | F 108 | — |
| `__tests__/ediel-z04-legacy-activation-canonical-guard.test.ts` | M 177,325 · V 227–229 · F 181,221 · L 154,156,223,225,378 | — |
| `__tests__/ediel-z04-required-start-rejection.test.ts` | — | 12 → `__tests__/helpers/sourceOwnerFixtures.ts` · 13 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-z05-rejected-identity-authority.test.ts` | — | 7 → `__tests__/helpers/sourceOwnerFixtures.ts` · 8 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-z05-rejected-identity-runtime.test.ts` | — | 8 → `__tests__/helpers/sourceOwnerFixtures.ts` · 9 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-z06f-native-wire-grammar.test.ts` | — | 4 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` |
| `__tests__/ediel-z06fg-source-reading-declarations.test.ts` | — | 12 → `__tests__/helpers/structuralOwnerFixtures.ts` · 13 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/ediel-z13-ack-customer-waiting-sql.test.ts` | F 113 | — |
| `__tests__/ediel-z14-original-purpose-sql.test.ts` | F 52 | — |
| `__tests__/ediel-z14-received-reporting-context.test.ts` | — | 32 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/ediel-z14-received-reporting-source-basis.test.ts` | M 110,270–272 · F 111,221 | — |
| `__tests__/ediel-z14-reminder-close-on-arrival.test.ts` | I 35 | — |
| `__tests__/email-outbox-late-result.test.ts` | I 18 · L 90–91 | — |
| `__tests__/energy-lookup-cache-purge-cron.test.ts` | F 26 | — |
| `__tests__/energy-resolution-rebinding.test.ts` | F 40,218,230 | — |
| `__tests__/external-staff-enrollment-admin.test.ts` | I 144–145,206,384 | — |
| `__tests__/facility-admin-read-relations.test.ts` | I 16 | — |
| `__tests__/facility-reply-address.test.ts` | G 43 · F 265 · L 265 | 8 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/first-mail-approval-sql.test.ts` | M 70–71,330,353–354 | — |
| `__tests__/first-mail-gate.test.ts` | M 81,271 · F 536 | — |
| `__tests__/first-mail-owner-ui.test.ts` | I 29 | — |
| `__tests__/first-z03-owner-consent.test.ts` | K 44 · P 46,141 · M 48,138 · B 369,409 · F 10,150 · L 10,58,129,132,142,150,415,417 | — |
| `__tests__/first-z03-owner-ui.test.ts` | I 36 | — |
| `__tests__/first-z03-platform-selection.test.ts` | I 23 | — |
| `__tests__/fixtures/audit19-onboard-core-pre-cas-3d08d112-parent.sql` | L 521 | — |
| `__tests__/fixtures/brp-days-1000.sql` | L 22,24 | — |
| `__tests__/fixtures/contract-event-command-4871ff7a.sql` | L 93,114,153,192 | — |
| `__tests__/fixtures/ediel-pinned-prodat-read-boundary.ts` | — | 4 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/fixtures/ediel-tgt-orchestration-source-port.ts` | F 28 | — |
| `__tests__/fixtures/prodat-prior-flow-adapter.ts` | — | 4 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/fixtures/prodat-prior-flow.ts` | K 13 · F 13 | — |
| `__tests__/fixtures/protected-customer-sweep.sql` | K 190,194,197 · M 188,201 · B 199 · F 216 · L 216 | — |
| `__tests__/fixtures/staff-captured-identity-authority.ts` | K 33 | — |
| `__tests__/forecast-point-inventory-sql.test.ts` | L 185 | — |
| `__tests__/forecast-run-production-source.test.ts` | I 25 | — |
| `__tests__/gdpr-erasure-actions.test.ts` | I 27,34 · F 245 | — |
| `__tests__/gdpr-erasure-case-sql.test.ts` | F 166 · L 62 | — |
| `__tests__/gdpr-erasure-four-eyes-sql.test.ts` | F 140,160 · L 53 | — |
| `__tests__/gdpr-erasure-permission.test.ts` | K 28 | — |
| `__tests__/gdpr-invoice-export-capway.test.ts` | I 35–36 · F 75 · L 86,89 | — |
| `__tests__/gdpr-invoice-export-handoff-routes.test.ts` | I 21 | — |
| `__tests__/gdpr-invoice-export-release-action.test.ts` | I 21,27 | — |
| `__tests__/gdpr-invoice-export-restriction-sql.test.ts` | K 114 · L 193 | — |
| `__tests__/gdpr-invoice-file-restriction.test.ts` | I 224 · F 297 · L 325,340,380 | — |
| `__tests__/gdpr-restriction-actions.test.ts` | I 28,35 | — |
| `__tests__/gdpr-restriction-ediel-message-exceptions-sql.test.ts` | K 134 · G 147,234,237 | — |
| `__tests__/gdpr-restriction-ediel-queue-action.test.ts` | I 26,33 | — |
| `__tests__/gdpr-restriction-ediel-sender-consent-contacts-sql.test.ts` | K 153 · G 166 | — |
| `__tests__/gdpr-restriction-ediel-sender-identity-linkage-sql.test.ts` | K 130 · V 149,151,166–171,186 · G 146 | — |
| `__tests__/gdpr-restriction-export.test.ts` | I 23 | — |
| `__tests__/gdpr-restriction-outbound-holds-sql.test.ts` | K 119 | — |
| `__tests__/gdpr-restriction-outbound-send-paths.test.ts` | F 23,291,296 | — |
| `__tests__/gdpr-restriction-permission-split.test.ts` | K 35 | — |
| `__tests__/global-permission-override-deny-only.test.ts` | K 60 | — |
| `__tests__/go-live-reference-suggestion.test.ts` | F 44 | — |
| `__tests__/grid-owner-agreements-page.test.ts` | F 79 | — |
| `__tests__/grid-owner-answer-close.test.ts` | I 8,10 | — |
| `__tests__/grid-owner-legal-payload-attribution.test.ts` | S 36 · F 29 | — |
| `__tests__/grid-owner-request-business-visibility.test.ts` | I 9,12 | — |
| `__tests__/grid-owner-route-budget.test.ts` | I 11,21 | — |
| `__tests__/gridex-can-canonical-permission-sql.test.ts` | B 70 | — |
| `__tests__/gridex-get-user-roles-self-scoped-sql.test.ts` | P 43 · M 40,42 | — |
| `__tests__/gui057-customer-destinations.test.ts` | I 94 | — |
| `__tests__/helpers/agentMeterDay.ts` | — | 6 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/helpers/agentSupplyChain.ts` | K 43 · M 42 · B 44 · V 46–50,89,98,105 · A 206–208,210–211,213,215,227 · F 182,191,196,238–243 · L 36,182,191,196,217,225 | 2 → `__tests__/helpers/agentMeterDay.ts` · 14 → `__tests__/helpers/supplyReceptionStack.ts` · 18 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/helpers/alarmMailDatabase.ts` | P 26 · M 24 · V 25 | — |
| `__tests__/helpers/billingUnderlayFixture.ts` | M 164 · A 177 · L 123–124,138,173–174 | — |
| `__tests__/helpers/closureOwnerFixtures.ts` | — | 3 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/helpers/committedServiceBridge.ts` | — | 6 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/helpers/companyIsolationDatabase.ts` | K 53 · P 58 · M 61 · B 63 · F 32 | 7 → `__tests__/helpers/registryRpcIsolation.ts` |
| `__tests__/helpers/companyPeople.ts` | K 15 · M 21 · B 22 · V 17 | — |
| `__tests__/helpers/controlTowerCounts.sql` | V 34 | — |
| `__tests__/helpers/cronHarness.ts` | K 127 · P 128 · M 139 · B 136 · V 138,140 · F 14 · L 135 | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 11 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/helpers/disconnectionReviewScope.ts` | L 12 | — |
| `__tests__/helpers/e66MixedEvidenceFixture.ts` | V 62 | 3 → `__tests__/helpers/e66RequestSyncFixture.ts` |
| `__tests__/helpers/e66RequestSyncFixture.ts` | V 143–146 | — |
| `__tests__/helpers/edielTestRunDatabase.ts` | V 26 · G 43 · F 64 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/firstMailCompanyCases.ts` | — | 4 → `__tests__/helpers/firstZ03CompanyCases.ts` |
| `__tests__/helpers/firstZ03CompanyCases.ts` | M 16 · F 15,39 · L 27,39 | — |
| `__tests__/helpers/firstZ03PrincipalFixture.ts` | M 9 · L 18 | 2 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/groupedInvoiceMonth.ts` | A 32 · L 36,41,73 | 2 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/helpers/invoiceMeterExchange.ts` | V 35 | 7 → `__tests__/helpers/supplyReceptionStack.ts` · 8 → `__tests__/helpers/structuralOwnerFixtures.ts` · 9 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/helpers/invoiceYear.ts` | K 51 · M 54 · B 52 · A 66 · L 56,62,64 | 2 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/helpers/lateValueScope.ts` | K 168 · M 166,173 · B 169,174 · V 203,205 | — |
| `__tests__/helpers/manualVerifiedMail.ts` | F 10,16 | — |
| `__tests__/helpers/newBusinessCompanyKinds.ts` | V 6,8–9,27 · G 11,40 | 2 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/newBusinessGateDatabase.ts` | K 27 · P 26 · V 29,32–33,35 | — |
| `__tests__/helpers/newPrincipalMockNetwork.ts` | — | 2 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 3 → `__tests__/helpers/sourceOwnerFixtures.ts` · 97 → `__tests__/helpers/agentMeterDay.ts` |
| `__tests__/helpers/newPrincipalPlatform.ts` | K 143,214,216 · P 212 · M 219 · B 221 · V 226 · G 225,230,232–233,236,239,242,248,252 | 12 → `__tests__/helpers/productionActivationDatabase.ts` · 13 → `__tests__/helpers/newBusinessGateDatabase.ts` · 14 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 270 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/helpers/onboardingBrowser.ts` | I 47 | 9 → `__tests__/helpers/onboardingJourney.ts` |
| `__tests__/helpers/onboardingJourney.ts` | K 89 · P 70 · M 111 · B 113 · V 95,170,174 · G 74,76,84,87,94,131,192 · A 148,195,197,199–201,204,207 · I 21 · L 146 · T 188 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 11 → `__tests__/helpers/newBusinessGateDatabase.ts` · 12 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/helpers/prodatInboundSourceFixture.ts` | F 133 | — |
| `__tests__/helpers/prodatMailStack.ts` | V 21,25–26 | 10 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` | — | 3 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` · 4 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/helpers/prodatOwnSourceReadingFixture.ts` | M 39 | — |
| `__tests__/helpers/prodatZ10OwnSourceReadingRuntimeFixture.ts` | M 79 | — |
| `__tests__/helpers/productionActivationDatabase.ts` | K 132,150 · M 149,151 · B 152 · V 76,81,85–87,136–137,139–141 · G 95,97 · F 107 | 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/productionDraftDatabase.ts` | L 40 | — |
| `__tests__/helpers/productionInvoice.ts` | L 36,43,106,110 | 3 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/helpers/productionReceiptStack.ts` | K 29 · M 32 · B 33 · V 19 · G 18 · L 69 | 6 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/helpers/productionReference.ts` | — | 2 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/helpers/productionRequestCoverage.ts` | I 66 | 2 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/helpers/provenGridOwner.ts` | F 21 · L 21 | — |
| `__tests__/helpers/quarantinedUtiltsRoutes.ts` | V 45,78,81 · G 44,46,51,86,88 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/r443ResponseActor.ts` | K 41 · M 40 · B 42 | — |
| `__tests__/helpers/registeredSupplyBasisFixture.ts` | M 99 · B 100 · V 52,54,56,106 · G 105 · F 69 · L 69,239 | 12 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/helpers/registryRpcIsolation.ts` | P 159 · G 63 | — |
| `__tests__/helpers/responseStatusDatabase.ts` | K 23 · P 22 · M 24 · B 26,28 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/helpers/rpcCompanyCases.ts` | K 303–304 · P 229 · M 306 · B 230,305 · V 770–771,773,967 · G 313,486,513–514 · A 340,343–347,397–398,563 · F 180,247,343,567,579,658,663,950,967,1062 · L 106,197–198,208,212,219,243,246,254,324,363,450,468,566–567,573,579,581–582,962,980,1047–1048 | 7 → `__tests__/helpers/firstZ03CompanyCases.ts` · 8 → `__tests__/helpers/firstMailCompanyCases.ts` · 12 → `__tests__/helpers/signedSourceCompanyCases.ts` |
| `__tests__/helpers/selfBillingDocuments.ts` | P 32 · V 49 · L 42 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/helpers/sharedAddressStack.ts` | K 94–95 · P 100 · M 98–99 · B 96 · V 63–67,92,105 | — |
| `__tests__/helpers/signableContractFixture.ts` | A 39–42,46–47,52–53 · L 55,65 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 7 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/helpers/signedSourceCompanyCases.ts` | L 16,25,50 | — |
| `__tests__/helpers/signingChainDatabase.ts` | — | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/helpers/sourceDecisionTimelineFixtures.ts` | — | 1 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/helpers/sourceOwnerFixtures.ts` | M 77 · V 79–81 · F 77 · L 87 | — |
| `__tests__/helpers/sourceOwnerTestDatabase.ts` | — | 1 → `__tests__/helpers/sourceOwnerFixtures.ts` · 3 → `__tests__/helpers/prodatOwnSourceReadingAdapter.ts` · 4 → `__tests__/helpers/prodatOwnSourceReadingFixture.ts` |
| `__tests__/helpers/structuralOwnerFixtures.ts` | — | 3 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `__tests__/helpers/supplyReceptionStack.ts` | K 39 · M 38 · B 40 · V 42–46,72 | — |
| `__tests__/helpers/twoTenantNativeSql.ts` | K 33 · M 29 · B 35 | — |
| `__tests__/helpers/utiltsCurrentOwnerFixture.ts` | F 241 | — |
| `__tests__/helpers/utiltsReceivedIssuer.sql` | K 12 · P 13 · M 14 · V 18 · G 16,22,26 | — |
| `__tests__/helpers/verifiedGridOwnerRecovery.ts` | G 50,53,86 | 5 → `__tests__/helpers/productionActivationDatabase.ts` |
| `__tests__/helpers/vhHistory.ts` | K 163 · M 161,168 · B 164,169 | — |
| `__tests__/helpers/websiteDraftApplication.ts` | A 51,53,55,57–58,62,64,66 | 12 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/helpers/weekMailbox.ts` | — | 2 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/helpers/z05lkMoveOut.ts` | V 52–53,55 · L 112 | 7 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/history-cases-v.test.ts` | I 16 | — |
| `__tests__/i-post-bilagor.test.ts` | F 35 | — |
| `__tests__/i-post-hamtning-och-kopplingar.test.ts` | F 31,34–35,71,285 | — |
| `__tests__/i-post-kvitton-sql.test.ts` | F 19 | — |
| `__tests__/i-post-modellkorningar.test.ts` | F 43 | — |
| `__tests__/i-post-olasta-brev-sidan.test.ts` | I 11 · F 19 | — |
| `__tests__/identity-swedish.test.ts` | I 7 | — |
| `__tests__/inbound-api-identifier-filter.test.ts` | L 69 | — |
| `__tests__/inbound-mail-page-read-availability.test.ts` | I 9–10 | — |
| `__tests__/inbound-mail-reprocess-job-sync-feedback.test.ts` | I 9 | — |
| `__tests__/inbound-review-and-prefix-sql.test.ts` | K 50–51 · P 49 · M 53–54 · B 52,56 | — |
| `__tests__/inbound-review-manual-correlation.test.ts` | F 56 | — |
| `__tests__/inbound-review-manual-inbound-retry.test.ts` | F 79,271 | 9 → `__tests__/helpers/manualVerifiedMail.ts` |
| `__tests__/inbound-technical-contrl-view.test.ts` | I 20 | — |
| `__tests__/integration-api-auth-telemetry.test.ts` | F 16 | — |
| `__tests__/integration-api-rate-limit-cleanup-bound-sql.test.ts` | T 30 | — |
| `__tests__/integration-auth-client-request-id.test.ts` | F 18 | — |
| `__tests__/integration-rate-limit-metadata-preserved.test.ts` | F 6 | — |
| `__tests__/internal-api-authorized-company.test.ts` | I 6,11,44 | — |
| `__tests__/internal-publication-reuse-published-sql.test.ts` | A 73,76,80,135,166,212,219 | — |
| `__tests__/invoice-approval-competing-draft-db-guard-sql.test.ts` | I 68 · L 83,88 | — |
| `__tests__/invoice-approved-month-reconciliation.test.ts` | I 33–34 · F 72 · L 83,86 | — |
| `__tests__/invoice-approved-purchase-receipt.test.ts` | I 41–42 · F 79,118,582,865 · L 90,93,96 | — |
| `__tests__/invoice-approved-retry-selection.test.ts` | I 16 · F 104,153 | — |
| `__tests__/invoice-consumer-due-day-deviation-sql.test.ts` | L 105 | — |
| `__tests__/invoice-correction-group-staff.test.ts` | I 36 | — |
| `__tests__/invoice-correction-staff-detail.test.ts` | I 37,105 · F 48 | — |
| `__tests__/invoice-credit-totals-sql.test.ts` | I 48 · F 59 · L 59 | — |
| `__tests__/invoice-dispute-provider-clock.test.ts` | I 4 | — |
| `__tests__/invoice-draft-required-payment-period-sql.test.ts` | K 148 · G 247 · L 152,155,307,310,312 | — |
| `__tests__/invoice-due-day-deviation-action.test.ts` | I 29,36 | — |
| `__tests__/invoice-file-delivery-snapshot.test.ts` | I 196 · F 272,370,433,657 · L 300,315,355 | — |
| `__tests__/invoice-file-distribution-feedback.test.ts` | I 33,35,39 | — |
| `__tests__/invoice-file-parts.test.ts` | L 64 | — |
| `__tests__/invoice-full-credit-finance-staff.test.ts` | I 12,59,66 | — |
| `__tests__/invoice-payment-period-from-send-date-sql.test.ts` | G 145 · I 66 · L 87,101 | — |
| `__tests__/invoice-readiness-ended-supply-freeze.test.ts` | F 22 · L 89,109–110,121 | — |
| `__tests__/invoice-review-prepare-delivery.test.ts` | I 348 · L 442,459 | — |
| `__tests__/invoice-review-underlay-pagination.test.ts` | F 81,96,145 | — |
| `__tests__/invoice-test-missing-values-action.test.ts` | I 18 | — |
| `__tests__/k23-ops-move-out-handler-permission.test.ts` | K 104–105 · I 13 | — |
| `__tests__/k23-portal-move-out-sql.test.ts` | K 64 · L 85,190 | — |
| `__tests__/k27-handler-case-to-customer-card.test.ts` | I 26–27 | — |
| `__tests__/ko10-kundresa.test.ts` | F 16,70 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` · 9 → `__tests__/helpers/prodatMailStack.ts` |
| `__tests__/ko2-configuration.test.ts` | V 34 · G 27,29 · F 30 | — |
| `__tests__/ko2-readiness.test.ts` | I 7 | — |
| `__tests__/ko3-actor-testing.test.ts` | V 22 · F 24,48 | — |
| `__tests__/ko3-readiness.test.ts` | I 11 | — |
| `__tests__/ko3-tgt-sql.test.ts` | G 9,21 | — |
| `__tests__/ko5-public-agreement-contract.test.ts` | F 28 · L 39 | — |
| `__tests__/late-ack-business-response.test.ts` | F 56,58,294,343,450,541 | — |
| `__tests__/legacy-api-key-cutoff.test.ts` | F 27 | — |
| `__tests__/lifecycle-notification-site-scope.test.ts` | L 79,85 | — |
| `__tests__/mail-reply-point-search.test.ts` | I 7,11 | — |
| `__tests__/main-align-prod-not-null-canonical.test.ts` | M 44,81 · L 49 | — |
| `__tests__/main-align-prod-not-null.test.ts` | M 107,143 · L 109,152 | — |
| `__tests__/main-baseline-pr204-manual-inbound.test.ts` | G 170,173 · F 147,265,395 | 5 → `__tests__/helpers/manualVerifiedMail.ts` |
| `__tests__/manual-email-site-address-version.test.ts` | F 16,65,81,133 · L 65 | — |
| `__tests__/manual-facility-poa-selection.test.ts` | F 24–25 | — |
| `__tests__/manual-inbound-request-identity.test.ts` | G 33 · F 36 | — |
| `__tests__/manual-inbound-retired-source-retry.test.ts` | F 63,187,208 | — |
| `__tests__/manual-invoice-purchase-idempotency.test.ts` | I 22 | — |
| `__tests__/manual-mail-ai-connection.test.ts` | I 4 | — |
| `__tests__/manual-mail-ai-reading-ui.test.ts` | — | 5 → `__tests__/helpers/manualVerifiedMail.ts` |
| `__tests__/manual-mail-atomic-application.test.ts` | G 117,483–484,925–926 · F 113,150,815,876 · L 113,512,682–688,693,696,876 | — |
| `__tests__/manual-mail-automatic-ingestion.test.ts` | F 25,53–54 | — |
| `__tests__/manual-mail-continuation.test.ts` | F 48 | — |
| `__tests__/manual-mail-counterparty-hold-sql.test.ts` | G 100 · F 36,106 · L 107 | — |
| `__tests__/manual-mail-document-reading.test.ts` | F 25 | — |
| `__tests__/manual-mail-document-routing.test.ts` | G 48 · F 21–22,46,51 | — |
| `__tests__/manual-mail-multi-site-application.test.ts` | G 155 · F 15,36,157,161–162 · L 161 | — |
| `__tests__/manual-mail-multi-site-sql.test.ts` | G 109,295–296 · F 105,246 · L 105,143,184 | — |
| `__tests__/manual-mail-pending-partial-sql.test.ts` | F 14 | — |
| `__tests__/manual-mail-relative-start-flow.test.ts` | F 29 | — |
| `__tests__/manual-mail-review-attachment-access.test.ts` | I 14,61 | — |
| `__tests__/manual-mailbox-imap-protocol.test.ts` | F 69,102 | — |
| `__tests__/manual-mailbox-poll-scheduling.test.ts` | F 62,125 | — |
| `__tests__/manual-mailbox-receipt.test.ts` | F 17,82 | — |
| `__tests__/manual-supplier-information-request.test.ts` | G 42 · F 13,44,48–49,130,597 · L 48 | — |
| `__tests__/manual-supplier-readiness.test.ts` | F 68 | — |
| `__tests__/manual319-old-schema.test.ts` | I 11 | — |
| `__tests__/message-content-retention-target.test.ts` | I 33 | — |
| `__tests__/metering-daily-control-series-watch.test.ts` | L 51,199,263,265,304–313,323,340,356,394,417,442,446,455,460 | — |
| `__tests__/metering-mail-first-owner-approval-sql.test.ts` | K 92 · P 91 · M 93 · B 94 · V 81 · G 82 · F 17 · L 57–58 | — |
| `__tests__/metering-mail-tenant-invariants.test.ts` | — | 5 → `__tests__/helpers/companyIsolationDatabase.ts` |
| `__tests__/metering-request-sending-sql.test.ts` | K 21 · P 20 · M 22 | — |
| `__tests__/metering-request-settings-action.test.ts` | I 6 | — |
| `__tests__/monthly-draft-settings.test.ts` | F 24 | — |
| `__tests__/monthly-internal-drafts.test.ts` | F 12 · L 100,102 | 6 → `__tests__/helpers/selfBillingDocuments.ts` · 7 → `__tests__/helpers/groupedInvoiceMonth.ts` |
| `__tests__/monthly-metering-windows.test.ts` | F 46,243 | — |
| `__tests__/native-prodat-reception.test.ts` | — | 3 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/native-requested-method.test.ts` | — | 3 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/new-company-first-contract-chain.test.ts` | P 44 för registreraren | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` enbart för gallringsregistret |
| `__tests__/normal-switch-atomic-consumer.test.ts` | F 51 | — |
| `__tests__/normal-switch-atomic-enqueue-sql.test.ts` | M 104 · F 105 · L 105,193,207,222,255 | — |
| `__tests__/normal-switch-explicit-start.test.ts` | F 24,66,206 | — |
| `__tests__/offer-switch-start.test.ts` | I 9 | — |
| `__tests__/one-off-manual-publication-gate-convergence-sql.test.ts` | A 528,546–547,549,664,666,671 | — |
| `__tests__/one-off-offer-contract-binding.test.ts` | A 73–74,88,90–91,93,100,102,173,181 · F 90,140 · L 27,138,140–141,201 | — |
| `__tests__/online-signature-confirmation-recovery.test.ts` | F 47,52 · L 51 | — |
| `__tests__/online-signature-poa-capture-sql.test.ts` | A 77–81,85,115,122,127,162,321 · F 51 · L 88,91,178,183,193,215,279,286,290,292,297,303,312,317 | — |
| `__tests__/openapi-2026-12-10-1-release.test.ts` | F 23 | — |
| `__tests__/operational-action-access.test.ts` | I 90 | — |
| `__tests__/operations-action-audit-company.test.ts` | I 31 · F 127 | — |
| `__tests__/operations-automation-actions-canonical-scope.test.ts` | I 14,16 | — |
| `__tests__/operations-control-tower-readiness.test.ts` | F 69 | — |
| `__tests__/ops-1711-09-10-tenant-contracts-links-legal-status.test.ts` | I 12 | — |
| `__tests__/ops-1711-48-bulk-activation-partial-failure.test.ts` | I 27 · F 72 | — |
| `__tests__/ops-1711-66-67-work-queue-representative.test.ts` | I 17 | — |
| `__tests__/ops-1711-70-invoice-file-reserved-until-handoff-sql.test.ts` | F 25 · L 119 | — |
| `__tests__/ops-1711-80-company-users-read-failures.test.ts` | I 19 | — |
| `__tests__/ops-1711-81-scoped-underlay-source-discovery.test.ts` | F 12 | — |
| `__tests__/ops-1811b-01-contact-email-reaches-invoice.test.ts` | I 49 | — |
| `__tests__/ops-1811b-12-price-version-change-in-segment-sql.test.ts` | A 235,285 · I 113 · F 118 · L 228–229 | — |
| `__tests__/ops-1811c-11-prepared-invoice-correction-gate-sql.test.ts` | I 74 · L 127,133 | — |
| `__tests__/ops-1811c-11-test-approval-correction-gate-sql.test.ts` | I 57 · F 35–36 · L 92–93,95 | — |
| `__tests__/ops-api-contract-retention-guard-forward.test.ts` | L 144 | — |
| `__tests__/outbox-test-environment-route.test.ts` | F 17 | — |
| `__tests__/owner-first-customer-browser.test.ts` | I 13,15,51 · F 19 | — |
| `__tests__/owner-role-company-admin-permissions-sql.test.ts` | K 19–20 · B 21,23 | — |
| `__tests__/partner-api-channel-quote.test.ts` | A 100,103,106–107 · F 66–67 | — |
| `__tests__/partner-contract-auto-renew-term-sql.test.ts` | A 75,163 · T 64 | — |
| `__tests__/partner-contract-version-terms-pglite.test.ts` | A 71 · T 66 | — |
| `__tests__/partner-default-offer-selection.test.ts` | F 42 | — |
| `__tests__/partner-invoice-pdf-availability.test.ts` | L 91 | — |
| `__tests__/partner-invoice-pdf-tenant-scope.test.ts` | L 93 | — |
| `__tests__/partner-invoice-visibility-and-stockholm-dates.test.ts` | L 96 | — |
| `__tests__/partner-measurements-supply-windows.test.ts` | L 89 | — |
| `__tests__/partner-poa-status-without-document.test.ts` | L 68 | — |
| `__tests__/partner-rate-limit-response.test.ts` | F 65 | — |
| `__tests__/partner-simple-poa-validity.test.ts` | F 45 | — |
| `__tests__/partner-single-auth-budget.test.ts` | F 65 | — |
| `__tests__/partner-webhook-public-event-contract.test.ts` | T 100 | — |
| `__tests__/platform-analytics-receipt.test.ts` | I 34 | — |
| `__tests__/platform-company-counts-sql.test.ts` | M 24 · V 27 · F 23 · L 22,26 | — |
| `__tests__/platform-company-legal-profile-review.test.ts` | F 233 | — |
| `__tests__/platform-mail-freeze.test.ts` | I 22 | — |
| `__tests__/poa-archive-customer-merge.test.ts` | F 24–25 · L 24 | — |
| `__tests__/poa-confirmation-runtime-fence.test.ts` | F 22 · L 22–23,62 | — |
| `__tests__/poa-ended-state-sql.test.ts` | F 9,20,29,52,54,69,94,99,106,112,150,162,184,218 · L 9,20,37,42–43,47,52,54,57,60,69,78,99,105,112,119,138,150,178,184,187,218,242 | 2 → `scripts/helpers/poa-ended-state-fixture.ts` |
| `__tests__/poa-lifecycle-status.test.ts` | F 12–13 | — |
| `__tests__/poa-mail-review-contact-gateway.test.ts` | V 159 · G 41,90,191 | 6 → `__tests__/helpers/companyPeople.ts` |
| `__tests__/poa-mail-review-follow-ups.test.ts` | F 31–32,86 · L 31 | — |
| `__tests__/poa-mail-review-migration.test.ts` | F 49,58,78 · L 49 | — |
| `__tests__/poa-mail-review-outbox-worker.test.ts` | F 21,60,63,66,133 · L 59 | — |
| `__tests__/poa-mail-review-request-core.test.ts` | F 12,39–40,52,59,232–234,416,562 | — |
| `__tests__/poa-native-original-source.test.ts` | — | 8 → `scripts/helpers/ediel-poa-contract-trigger-profile.native.ts` |
| `__tests__/poa-native-profile-delta.test.ts` | — | 7 → `scripts/helpers/ediel-poa-contract-trigger-profile.native.ts` |
| `__tests__/poa-portal-public-status-boundary.test.ts` | F 10–11 | — |
| `__tests__/poa-register-audit-regression.test.ts` | I 10 · F 82,97,100,105–107,122 | — |
| `__tests__/poa-status-form-guard.test.ts` | I 20 | — |
| `__tests__/poa-storage-and-access.test.ts` | I 9,18,21 · F 61,65 · L 60 | — |
| `__tests__/poa-terminal-state-activation.test.ts` | F 87–88,90–91,106,118,126,143,156–157,191,200,214,217,222–223,231–232,246,314,319,375,377,409,414,419,439 | — |
| `__tests__/poa-valid-through-last-day.test.ts` | F 5 | — |
| `__tests__/poa-validity-boundary-migration.test.ts` | F 57,63,67,78,85 · L 57,63,65,67,78,85 | — |
| `__tests__/poa-validity-boundary.test.ts` | F 71 | — |
| `__tests__/poa-verification-action.test.ts` | I 101 · F 33,161,197,220,241 | — |
| `__tests__/portal-application-retention.test.ts` | M 225,576 · F 400 · L 233,238,240,280,317,370,400,403–404,415,529 | — |
| `__tests__/portal-document-reference-grant-authenticated-sql.test.ts` | F 61 · L 61,76,88 | — |
| `__tests__/portal-invoice-scalar-retired-copy.test.ts` | L 236 | — |
| `__tests__/portal-overview-query-budget.test.ts` | F 170–171 · L 166,170–171 | — |
| `__tests__/portal-power-of-attorney-validity.test.ts` | F 7,18 | — |
| `__tests__/portal-site-supply-status.test.ts` | F 84,100,184 | — |
| `__tests__/portal-supplier-switch-readiness.test.ts` | F 13,17 | — |
| `__tests__/portal-supplier-switch-status.test.ts` | F 5,28 | — |
| `__tests__/portal-switch-status-binding.test.ts` | F 11,15,42,61 | — |
| `__tests__/portal-withdrawal-hold-sql.test.ts` | L 77,179,209 | — |
| `__tests__/portal-withdrawal-no-deadline.test.ts` | F 3 | — |
| `__tests__/portal-withdrawal-task-guide.test.ts` | I 28,75,83,86,89,101 | — |
| `__tests__/portfolio-settlements-independent-loads.test.ts` | A 56 · I 19 | — |
| `__tests__/prod-not-null-task-writers-canonical.test.ts` | F 39 | — |
| `__tests__/prod-not-null-truthful-state-checks.test.ts` | L 197,201,206 | — |
| `__tests__/prod139-signed-pdf-archive.probe.test.ts` | F 39 | — |
| `__tests__/prod205-export-blocker-follow-up.test.ts` | I 6,15 | — |
| `__tests__/prod332-membership-counts.test.ts` | M 117 | — |
| `__tests__/prodat-26a-semantic-hardening.test.ts` | F 286 | — |
| `__tests__/production-negative-spot-only.test.ts` | F 107 · L 107,109,126,148–153 | — |
| `__tests__/production-price-model-admin.test.ts` | G 286 · A 279–280 · F 326,339 · L 281 | 217 → `__tests__/helpers/newBusinessGateDatabase.ts` · 218 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/production-price-model-lock.test.ts` | G 134 · A 108–109 · L 110 | 92 → `__tests__/helpers/newBusinessGateDatabase.ts` · 93 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/production-receipt-terms-evidence.test.ts` | — | 1 → `__tests__/helpers/signableContractFixture.ts` · 2 → `__tests__/helpers/newBusinessGateDatabase.ts` · 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/production-release-evidence.test.ts` | F 42,44 | — |
| `__tests__/proof-ops-billing-file-receipt-and-download.test.ts` | I 10,35 | — |
| `__tests__/proof-ops-customer-email-resend-outcome.test.ts` | I 11 | — |
| `__tests__/proof-ops-ediel-automation-outbox-counts.test.ts` | I 16–17 | — |
| `__tests__/proof-ops-ediel-outbox-send-button.test.ts` | I 14 | — |
| `__tests__/proof-ops-invoice-prepare-scoped-read.test.ts` | I 12 | — |
| `__tests__/proof-ops-monthly-automation-review-count.test.ts` | F 9 | — |
| `__tests__/proof-ops-signature-history-delivery.test.ts` | I 17 · F 49 · L 49–50 | — |
| `__tests__/provider-mirror-preserves-credited-sql.test.ts` | L 92 | — |
| `__tests__/public-application-response.test.ts` | F 17 | — |
| `__tests__/public-checkout-result.test.ts` | F 21,23,25 | — |
| `__tests__/public-contract-publication-graph-repair.test.ts` | A 23 | — |
| `__tests__/quote-preflight-evidence.test.ts` | F 133–134 | — |
| `__tests__/r18-render.test.ts` | I 4 · F 7 | — |
| `__tests__/r443-aterkallelsens-juridiska-tid.test.ts` | K 41–42 · M 39,44 · B 43 | — |
| `__tests__/r443-bilagor-beslut-per-handling.test.ts` | K 58–59 · P 57 · M 55,62 · B 60 | 13 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r443-billing-month-held-points.test.ts` | F 30 · L 97–98,113,230,345,349,373,392–395,411 | 9 → `__tests__/helpers/billingUnderlayFixture.ts` · 17 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/r443-billing-replaced-underlay-readers.test.ts` | I 30 · F 29 | — |
| `__tests__/r443-billing-underlay-changed-values-sql.test.ts` | K 19 · M 23 · B 24 · L 30,139,171,209,242,248,260,303,312,326,346 | 115 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r443-billing-underlay-corrections-sql.test.ts` | L 81,85,118,156,162,313 | 10 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r443-billing-underlay-overlap.test.ts` | F 48 · L 60,115,160 | — |
| `__tests__/r443-corrected-underlay-exits-sql.test.ts` | K 83,1718 · M 81,722 · B 84,721,1717 · I 45,51 · F 43,878,1677,1795 · L 120,888,946,966,1014–1015,1021–1022,1113,1123,1170,1199,1216,1237,1266,1271,1285,1293,1334,1361,1364–1365,1618,1621,1632,1642–1643,1652,1668,1675–1677,1681–1683,1694,1699–1700,1725,1795,1798,1854 | 12 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r443-nekad-atkomst-och-okand-agare.test.ts` | K 42–43 · P 41 · M 39,46 · B 44 | — |
| `__tests__/r443-prod-only-conflicts.test.ts` | F 92 · L 92 | — |
| `__tests__/r443-prod-write-paths.test.ts` | I 13 · F 218 · L 218–219,230 | — |
| `__tests__/r443-prodobj-customer-user-contract.test.ts` | K 140 · P 141 | — |
| `__tests__/r443-prodobj-group32.test.ts` | M 181 · B 187–189 | — |
| `__tests__/r443-sistahandsleverans-arende.test.ts` | M 197 · B 198 · I 93 · F 216 · L 216 | 14 → `__tests__/helpers/twoTenantNativeSql.ts` · 109 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r443-sistahandsleverans-genvagar.test.ts` | I 12,14 | — |
| `__tests__/r443-statistik-uppsagning-arkiverad.test.ts` | F 267 · L 81,147,150,152,156,194 | — |
| `__tests__/r443-switch-incoming-supplier-required.test.ts` | I 20 | — |
| `__tests__/r443-underlay-correction-decision-action.test.ts` | I 12–13 | — |
| `__tests__/r4456-25-23-fullmakt-svensk-dag.test.ts` | F 33,56 · L 56 | 7 → `__tests__/helpers/signableContractFixture.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-25-23b-engangsavgift-sql.test.ts` | — | 4 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-ack-previous-grant.test.ts` | K 24 · B 26 | 9 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-activate-blocked-company.test.ts` | V 54,62 · G 53,55,57 | 9 → `__tests__/helpers/productionActivationDatabase.ts` · 10 → `__tests__/helpers/newBusinessGateDatabase.ts` · 11 → `__tests__/helpers/quarantinedUtiltsRoutes.ts` |
| `__tests__/r4456-active-evidence.test.ts` | V 18 · G 15 · F 23,54 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-actor-test-watch-sql.test.ts` | K 54 · M 45 · B 46 · G 469 | 10 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-actor-test-watch.test.ts` | I 30,33–34,43–44 | — |
| `__tests__/r4456-admin-action-roles.test.ts` | K 100,102 · P 113 · M 109,111,114 · B 103 · V 115,119 · G 119 · L 123 | 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 8 → `__tests__/helpers/twoTenantNativeSql.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-admin-browser-approval.test.ts` | I 19 · F 47 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-admin-browser-proposal.test.ts` | I 10,14–15 | — |
| `__tests__/r4456-admin-ediel-sender.test.ts` | G 123 | 12 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-admin-page-workload.test.ts` | K 47–48 · P 39 · M 43,45,52,54 · B 49 · F 71 · L 71,75,77,81 | — |
| `__tests__/r4456-admin-queue-feedback.test.ts` | I 18–19 | — |
| `__tests__/r4456-admin-source-feedback.test.ts` | I 16 | — |
| `__tests__/r4456-agent-departure.test.ts` | V 61 · F 31,52 · L 44,96,123,126 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-agent-end-answers.test.ts` | V 39,42,89–90,99 | 8 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-agent-full-month.test.ts` | F 12 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-agent-handover-task.test.ts` | V 26 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-agent-supply-chain.test.ts` | F 12 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-agent-supply-clock.test.ts` | F 11 | 3 → `__tests__/helpers/supplyReceptionStack.ts` · 5 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-agent-transfer.test.ts` | V 22–23 · G 21 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-agent-withdrawal-binding.test.ts` | F 32 | — |
| `__tests__/r4456-ai-retention.test.ts` | — | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-alarm-recipients.test.ts` | K 32 · M 19,115 · B 21,69 | 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-app-company-isolation.test.ts` | M 163 | — |
| `__tests__/r4456-april-guides.test.ts` | — | 29 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-area-hold.test.ts` | — | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-assigned-supply-e66.test.ts` | K 52 · B 53 · V 64 · F 16 | 5 → `__tests__/helpers/productionReference.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 7 → `__tests__/helpers/agentMeterDay.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` · 12 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-automation-account-access.test.ts` | P 133,142,205 · M 39,89 · F 17 | 7 → `__tests__/helpers/companyIsolationDatabase.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-batch-database.test.ts` | L 53 | — |
| `__tests__/r4456-batch-invoice-retry.test.ts` | M 94 · I 13 · L 96,98 | — |
| `__tests__/r4456-batch-nightly.test.ts` | I 14 · F 86 | — |
| `__tests__/r4456-batch-underlays.test.ts` | I 19 | — |
| `__tests__/r4456-bi-list.test.ts` | I 11,35,57,59,83,99,111 | — |
| `__tests__/r4456-bi-network.test.ts` | K 28 · M 32 · B 34 · V 37–38,40,97,151–152 · G 96 | — |
| `__tests__/r4456-bi-points.test.ts` | V 27,29,74 | — |
| `__tests__/r4456-bi-roles.test.ts` | K 38 · M 37 · B 39,90 · V 41–42,44,77,79,107,121,137 · L 127 | — |
| `__tests__/r4456-billing-month-clock-sql.test.ts` | L 33,44,125 | — |
| `__tests__/r4456-browser-journey.test.ts` | I 25 · F 19 | 12 → `__tests__/helpers/supplyReceptionStack.ts` · 14 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-brp-expired-area-review.test.ts` | M 72 · B 74 · V 32,34 · F 84 · L 37,40,84,89,147 | 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-brp-loss-obstacles.test.ts` | M 113 · B 115 | 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-brp-loss-ui.test.ts` | I 75 | — |
| `__tests__/r4456-brp-monthly.test.ts` | F 6 | — |
| `__tests__/r4456-brp-underlay-days.test.ts` | M 88 · B 90 · V 50,52 · L 55,58,181–184 | 10 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-cancel-after-correction.test.ts` | M 96 · F 45 | 7 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-certificate-in-service.test.ts` | V 62,164,167–168,171,174 · G 91,109,111,128 | 8 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/r4456-company-new-business-gate-sql.test.ts` | P 68 · M 57,70,725 · B 59 · V 163,168,173,195,197,217,239–240,319,327–328,330,337,390,401–402,415,417,424,436–437,479,484,652 · G 42,81,96,238,384,505,521–522,526,910 · F 723,740 · L 733,740 | 11 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-company-new-business-gate.test.ts` | V 360,367,377,392,401,405,414,435,438–440 · G 197,204,233,309,335 · I 14 | 36 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-compensation-daily-coverage.test.ts` | V 39,76–77,79,95 · L 30 | 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-compensation-month.test.ts` | G 17 | — |
| `__tests__/r4456-compensation-store.test.ts` | V 51,169,221–222,232,247 · L 44,98,146,160,191,200,220,272,341,359,372,391,397,404,412,424 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-consumption-day-review.test.ts` | I 18–19 · L 38–39,82,84,118,121 | — |
| `__tests__/r4456-contact-authority.test.ts` | K 29–30 · M 36,38 · B 31,40,89 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-contact-channels.test.ts` | V 16 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-contract-early-start.test.ts` | F 76,334 | — |
| `__tests__/r4456-contract-original-event-links.test.ts` | M 57 · I 31,147 · F 58 · L 59 | — |
| `__tests__/r4456-contrl-original-lookup.test.ts` | V 60,62–63 | — |
| `__tests__/r4456-contrl-without-application-reference-sql.test.ts` | V 63 | 9 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-control-tower-warning-pages.test.ts` | I 23–24 | 8 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-corrected-customer-sources.test.ts` | B 232 · L 70 | 9 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-cron-restart.test.ts` | — | 4 → `__tests__/helpers/cronHarness.ts` · 5 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/r4456-current-handover.test.ts` | V 28 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-customer-preview.test.ts` | F 30 | — |
| `__tests__/r4456-customer-tab-loading.test.ts` | I 56 | — |
| `__tests__/r4456-decided-contrl-recovery.test.ts` | K 40 · P 39 · M 42 | — |
| `__tests__/r4456-departing-company-page.test.ts` | I 13 | — |
| `__tests__/r4456-departing-company-values.test.ts` | K 45 · P 42 · M 51,71 · B 53,73 · V 43,56,58,60,76 · F 17 | 6 → `__tests__/helpers/supplyReceptionStack.ts` · 8 → `__tests__/helpers/agentMeterDay.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` · 10 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-departing-company.test.ts` | K 60 · M 65,179 · V 67 · F 148 · L 137 · T 68 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-dependency-outages-contracts.test.ts` | I 49,54,56 · L 101 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` · 5 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/r4456-dependency-outages-database.test.ts` | I 21 · F 44 | 6 → `__tests__/helpers/alarmMailDatabase.ts` |
| `__tests__/r4456-dependency-outages-mailbox.test.ts` | — | 6 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-e66-energitjanst.test.ts` | P 186 · V 175–177 · F 21,227,394 | 7 → `__tests__/helpers/agentMeterDay.ts` · 11 → `__tests__/helpers/supplyReceptionStack.ts` · 13 → `__tests__/helpers/agentSupplyChain.ts` · 128 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/r4456-e66-serier.test.ts` | P 244 · M 411 · B 413 · V 644,648 · F 22,346 · L 507,582,661,663,903 | 7 → `__tests__/helpers/agentMeterDay.ts` · 8 → `__tests__/helpers/provenGridOwner.ts` · 12 → `__tests__/helpers/supplyReceptionStack.ts` · 14 → `__tests__/helpers/agentSupplyChain.ts` · 182 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/r4456-e66-steg.test.ts` | P 238,638 · M 639 · B 641 · F 20,785,2356 · L 1168–1169,1174,1176–1177,1534,1668,1775,1778,1877,2356,2358,2364,2366,2385–2386 | 5 → `__tests__/helpers/agentMeterDay.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` · 7 → `__tests__/helpers/provenGridOwner.ts` · 12 → `__tests__/helpers/agentSupplyChain.ts` · 183 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/r4456-early-start-merge-sql.test.ts` | L 23,25 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-early-start-request.test.ts` | F 21 | — |
| `__tests__/r4456-early-start-sql.test.ts` | K 20 · M 19 · B 21 · I 71 · F 25 · L 25,29 | — |
| `__tests__/r4456-ediel-mobile.test.ts` | I 42–43 | — |
| `__tests__/r4456-ediel-swedish-message.test.ts` | I 18 | — |
| `__tests__/r4456-ediel-swedish-screens.test.ts` | I 17 | — |
| `__tests__/r4456-ediel-test-clock.test.ts` | — | 3 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 4 → `__tests__/helpers/newPrincipalMockNetwork.ts` |
| `__tests__/r4456-emergency-pause.test.ts` | I 19–20 | 9 → `__tests__/helpers/productionActivationDatabase.ts` · 10 → `__tests__/helpers/newBusinessGateDatabase.ts` · 39 → `__tests__/helpers/responseStatusDatabase.ts` |
| `__tests__/r4456-ending-after-z05.test.ts` | K 29 · B 30 · F 14 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-energidelning-bevakning-sql.test.ts` | F 93,109,111,122,124 | — |
| `__tests__/r4456-energidelning-egen-begaran-april.test.ts` | K 170 · M 174 · B 175 · V 181–182,186,299 | — |
| `__tests__/r4456-energidelning-januari-mars.test.ts` | K 162 · M 166 · B 167 · V 174–176,179 | — |
| `__tests__/r4456-energidelning-svar-utan-bevis.test.ts` | — | 8 → `__tests__/helpers/prodatMailStack.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-energy-sharing-pair.test.ts` | — | 9 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-f1b-monthly-batch.test.ts` | M 32 · F 14 | 8 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-f1b-monthly-lease.test.ts` | L 33,72,75–76 | — |
| `__tests__/r4456-f1b-monthly-schema.test.ts` | M 20 | 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-f1b-monthly-worker.test.ts` | L 54,59 | — |
| `__tests__/r4456-fel-mottagare-svar.test.ts` | K 138 · P 137 · M 140 · V 100,105–106,357 · G 104,337,362 · I 24 | — |
| `__tests__/r4456-fel-mottagare-testmiljo.test.ts` | I 11 | — |
| `__tests__/r4456-file-contrl-every-family.test.ts` | V 69–70,86 | 11 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-final-billing-both-modes.test.ts` | K 31 · B 32 · F 15,86 · L 86,91 | 5 → `__tests__/helpers/supplyReceptionStack.ts` · 7 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-former-customer-invoice.test.ts` | F 14,59 · L 59,61,111,155,157,219,226–227,247,251 | 8 → `__tests__/helpers/supplyReceptionStack.ts` · 10 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-future-masterdata-start.test.ts` | I 17 | 15 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-grouped-invoice-month.test.ts` | I 13 · F 17 · L 253,269,437,474 | 5 → `__tests__/helpers/selfBillingDocuments.ts` · 6 → `__tests__/helpers/productionInvoice.ts` · 7 → `__tests__/helpers/groupedInvoiceMonth.ts` |
| `__tests__/r4456-history-need-one-customer.test.ts` | K 77 · M 231 · B 79 · F 17,56 · L 112,217 | 5 → `__tests__/helpers/supplyReceptionStack.ts` · 7 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-imported-contract-archive.test.ts` | M 62 · B 64 · F 83,213 · L 83,213 | 6 → `__tests__/helpers/twoTenantNativeSql.ts` · 7 → `__tests__/helpers/newBusinessGateDatabase.ts` · 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-inbound-signature.test.ts` | F 38 | — |
| `__tests__/r4456-inbox-volume.test.ts` | V 38,44–45,47,49 | 6 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-intake-care-of.test.ts` | — | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-interchange-file-check.test.ts` | K 170–171 · P 175 · M 167,173 · B 172 · V 148–151,164 | 11 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-internal-customer-to-draft.test.ts` | P 178 · I 22 · F 16 | 8 → `__tests__/helpers/supplyReceptionStack.ts` · 10 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-internal-job-periods.test.ts` | P 65 | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-internal-job-recovery.test.ts` | — | 3 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-internal-monthly-brp-review.test.ts` | L 24,26 | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-invoice-correction-chain.test.ts` | K 43 · B 46 · F 14 · L 54,70–71,80,136 | 6 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-invoice-credit-replacement.test.ts` | K 20,24 · M 26,28 · B 27,29 · G 107 · L 57–58,103 | 7 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-invoice-file-handoff.test.ts` | L 22–23,36,85,178,216,234,240,247,390 | 7 → `__tests__/helpers/selfBillingDocuments.ts` · 8 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-invoice-meter-boundaries.test.ts` | F 18 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` · 7 → `__tests__/helpers/agentMeterDay.ts` · 154 → `__tests__/helpers/invoiceMeterExchange.ts` |
| `__tests__/r4456-invoice-workers.test.ts` | P 208 · F 19 · L 582 | 5 → `__tests__/helpers/agentMeterDay.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` · 11 → `__tests__/helpers/agentSupplyChain.ts` · 151 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/r4456-invoice-year.test.ts` | F 8 | 4 → `__tests__/helpers/billingUnderlayFixture.ts` · 5 → `__tests__/helpers/invoiceYear.ts` |
| `__tests__/r4456-july-assigned-supply.test.ts` | K 95 · M 89 · B 96 · V 76 · G 75 | 6 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 21 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-konsument-fakturaavgift-sql.test.ts` | K 85 · L 94,114,157,163,180,199–200 | 15 → `__tests__/helpers/newBusinessGateDatabase.ts` · 16 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/r4456-kundavslut-arenden-sql.test.ts` | K 20 · F 157 | 10 → `__tests__/helpers/newBusinessGateDatabase.ts` · 12 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/r4456-kundbeslut-bolag-sql.test.ts` | K 30 · P 27,77,128 · M 28,76,123–124 · B 31 | 9 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-last-resort-day.test.ts` | — | 32 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-last-resort-request-db.test.ts` | K 23 · B 24 · F 44 · L 44 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-last-resort-request-ui.test.ts` | I 34 | — |
| `__tests__/r4456-last-resort-role.test.ts` | K 26 · B 27 · V 85,92 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-last-resort-takeover-ui.test.ts` | I 35 | — |
| `__tests__/r4456-last-resort-takeover.test.ts` | K 31 · B 32 | 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-late-grant-set.test.ts` | — | 8 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-late-ground.test.ts` | K 44 · B 45 · V 56 | 5 → `__tests__/helpers/productionReference.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-late-periodic-reason.test.ts` | V 25 · G 26 | 6 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-late-value-scope.test.ts` | — | 6 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-locked-fee-admin.test.ts` | I 18 | — |
| `__tests__/r4456-locked-fee-stops-issue.test.ts` | L 66,81,83,85,116,219 | 3 → `__tests__/helpers/selfBillingDocuments.ts` · 4 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-manual-flow-history.test.ts` | L 49 | — |
| `__tests__/r4456-manual-response-tasks.test.ts` | I 33 | — |
| `__tests__/r4456-manual-underlay-generation.test.ts` | — | 6 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-manual-underlay-receipts.test.ts` | K 63 · M 59 · B 66 · L 73 | 16 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-manual-underlay-transfer.test.ts` | K 38 · M 36 · B 39 · F 13,61 · L 42,55,61,93 | 10 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/r4456-matvarden-inmatning.test.ts` | — | 7 → `__tests__/helpers/billingUnderlayFixture.ts` · 8 → `__tests__/helpers/productionRequestCoverage.ts` |
| `__tests__/r4456-merge-pending-ui.test.ts` | I 12–13 | — |
| `__tests__/r4456-merge-pending.test.ts` | L 28,35,40,46 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-merge-signed.test.ts` | K 21 · B 22 · F 134 · L 20,40,97,107,134,145 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-merged-card-contracts.test.ts` | F 18,20–21 | — |
| `__tests__/r4456-metering-archive-access-ui.test.ts` | I 29 | — |
| `__tests__/r4456-metering-archive-access.test.ts` | K 105,134 · P 45 · M 41,86,108,111,119,123–125,135 · B 71,76,80,106 · F 111 | — |
| `__tests__/r4456-metering-archive-read.test.ts` | M 63 | — |
| `__tests__/r4456-metering-permission-locks-vh.test.ts` | — | 3 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-metering-permission-locks.test.ts` | M 281 | — |
| `__tests__/r4456-momsstatus.test.ts` | P 48 · I 17–18 | 8 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-mottagningsplikt.test.ts` | I 27 · L 300 | 6 → `__tests__/helpers/productionReference.ts` · 9 → `__tests__/helpers/productionReceiptStack.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-national-midnight.test.ts` | — | 4 → `scripts/helpers/nationalRescissionNative.ts` |
| `__tests__/r4456-native-mail-clock.test.ts` | — | 2 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 3 → `scripts/helpers/invoice-chain-native-fixture.ts` |
| `__tests__/r4456-new-business-gate-list-sql.test.ts` | — | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/newBusinessCompanyKinds.ts` |
| `__tests__/r4456-new-business-waiting-channels.test.ts` | I 21 · L 94 | 41 → `__tests__/helpers/newBusinessGateDatabase.ts` · 43 → `__tests__/helpers/signableContractFixture.ts` · 44 → `__tests__/helpers/newBusinessCompanyKinds.ts` |
| `__tests__/r4456-new-business-waiting-sql.test.ts` | M 52 · F 17,24,50,119 · L 24,102,119,270,282,306,384,489 | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/signableContractFixture.ts` · 10 → `__tests__/helpers/newBusinessCompanyKinds.ts` |
| `__tests__/r4456-new-principal-lifecycle.test.ts` | F 58,253 | 5 → `__tests__/helpers/firstZ03PrincipalFixture.ts` · 8 → `__tests__/helpers/newPrincipalPlatform.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` · 10 → `__tests__/helpers/productionActivationDatabase.ts` · 11 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 1433 → `__tests__/helpers/newPrincipalMockNetwork.ts` |
| `__tests__/r4456-new-principal.test.ts` | M 56 · B 58 · V 54 · G 53 · F 97 | 7 → `__tests__/helpers/newBusinessGateDatabase.ts` · 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 9 → `__tests__/helpers/onboardingJourney.ts` |
| `__tests__/r4456-new-year-night.test.ts` | F 20,313 | 8 → `__tests__/helpers/supplyReceptionStack.ts` · 10 → `__tests__/helpers/agentSupplyChain.ts` · 75 → `__tests__/helpers/billingUnderlayFixture.ts` · 76 → `__tests__/helpers/invoiceYear.ts` |
| `__tests__/r4456-new-year-schedule.test.ts` | — | 3 → `__tests__/helpers/cronHarness.ts` |
| `__tests__/r4456-ny-z01-efter-avvisning.test.ts` | I 27,36 · F 46,82 · L 82 | — |
| `__tests__/r4456-ny12-switch-withdrawal.test.ts` | F 7 | — |
| `__tests__/r4456-ny16-watch.test.ts` | F 22 | — |
| `__tests__/r4456-ny17.test.ts` | K 17 · B 18 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-1-ombud-actions.test.ts` | F 32,157 | — |
| `__tests__/r4456-onb-2-close.test.ts` | V 77 | 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-2-status.test.ts` | I 53,78,84 | — |
| `__tests__/r4456-onb-3-reply.test.ts` | G 37 · F 12,35 | 5 → `__tests__/helpers/manualVerifiedMail.ts` |
| `__tests__/r4456-onb-activated-agents.test.ts` | K 43 · B 45 · V 39,50 · G 42,49 · F 78 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-onb-areas-ui.test.ts` | I 8 | — |
| `__tests__/r4456-onb-areas.test.ts` | P 26 · M 34 · B 36 · V 29,32,72 · G 28 · L 65 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-browser.test.ts` | — | 5 → `__tests__/helpers/onboardingJourney.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 10 → `__tests__/helpers/onboardingBrowser.ts` |
| `__tests__/r4456-onb-brp-register.test.ts` | — | 5 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-onb-brp.test.ts` | I 9 | — |
| `__tests__/r4456-onb-evidence.test.ts` | P 25 · V 29,73,81 · G 27 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-guide.test.ts` | V 19 · I 26 | 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-joint-brp.test.ts` | I 10,74 | — |
| `__tests__/r4456-onb-lifecycle.test.ts` | P 26 · M 31 · B 33 · V 29,38 · G 28,37 · I 49 | 3 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-mandate.test.ts` | K 56 · M 57 · B 59 · V 62,70,80,115,117 · G 55,61 · F 72 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-notice.test.ts` | V 50,54 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-platform-agent.test.ts` | V 21,65 · I 34 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-onb-platform-setting.test.ts` | I 13,16 | — |
| `__tests__/r4456-onb-production-journey.test.ts` | F 40 | 5 → `__tests__/helpers/responseStatusDatabase.ts` · 6 → `__tests__/helpers/productionActivationDatabase.ts` · 10 → `__tests__/helpers/newBusinessGateDatabase.ts` · 11 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 12 → `__tests__/helpers/onboardingJourney.ts` |
| `__tests__/r4456-operations-contact.test.ts` | K 63 · P 59 · M 61 · B 64 · V 66,74 · I 87 | 8 → `__tests__/helpers/twoTenantNativeSql.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-outbox-restore.test.ts` | F 95 | — |
| `__tests__/r4456-outbox-review-name.test.ts` | I 28 | — |
| `__tests__/r4456-outbox-unsent-retry.test.ts` | V 254,319 | 10 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-own-changes-block-production.test.ts` | V 82–83 · G 25,35,69,117,123,130,158,168,196,224,237,251,262–263 · F 42,196,224,237 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-own-point-id.test.ts` | I 27 | — |
| `__tests__/r4456-permission-rejected-replay.test.ts` | — | 4 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-planned-move-out-history-need.test.ts` | K 57 · B 59 · F 13 · L 132,137 | 4 → `__tests__/helpers/supplyReceptionStack.ts` · 6 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-poa-recipient.test.ts` | I 6 · F 55,83 | — |
| `__tests__/r4456-poa-ui.test.ts` | I 9 | — |
| `__tests__/r4456-portal-ended-supply-month.test.ts` | L 23,30,81 | — |
| `__tests__/r4456-portal-journey-states.test.ts` | F 36 | — |
| `__tests__/r4456-portal-journey.test.ts` | F 92 · L 92,99,106,127,129,131 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-portal-merged-contracts.test.ts` | F 40 · L 32,40 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-portal-planned-move-billing.test.ts` | K 33 · B 35 · F 11 | 3 → `__tests__/helpers/supplyReceptionStack.ts` · 5 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-portal-planned-move-out.test.ts` | L 56,97,126,139,148,155,160,165,209,215,222,249 | — |
| `__tests__/r4456-principal-journey.test.ts` | K 52,61–62 · P 49 · M 57,69,71 · B 53,63 · V 77 · G 76 · F 24 | 7 → `__tests__/helpers/agentSupplyChain.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-27a-edition-locks-sql.test.ts` | F 367 | 12 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-prodat-27b-registry.test.ts` | V 80 | — |
| `__tests__/r4456-prodat-27b-sql.test.ts` | V 122,124,126,128 | — |
| `__tests__/r4456-prodat-27c-reply.test.ts` | V 45–47 · I 18 | — |
| `__tests__/r4456-prodat-antal.test.ts` | — | 4 → `__tests__/helpers/productionReference.ts` · 8 → `__tests__/helpers/prodatMailStack.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-approval-by-point.test.ts` | — | 7 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/r4456-prodat-blandat.test.ts` | — | 7 → `__tests__/helpers/productionReference.ts` · 8 → `__tests__/helpers/prodatMailStack.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-blank-endings.test.ts` | — | 6 → `__tests__/helpers/supplyReceptionStack.ts` · 8 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/r4456-prodat-blank-inbox.test.ts` | V 36,43 | 7 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-prodat-cancellation-text.test.ts` | P 24 · M 27 | — |
| `__tests__/r4456-prodat-installation-midnight.test.ts` | — | 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-mejl-till-svar.test.ts` | F 53 | 6 → `__tests__/helpers/prodatMailStack.ts` · 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-missing-installation-evidence.test.ts` | — | 11 → `__tests__/helpers/prodatInboundSourceFixture.ts` |
| `__tests__/r4456-prodat-original-spacing.test.ts` | K 46 · B 47 · V 58 | 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-receipt-second.test.ts` | — | 4 → `__tests__/fixtures/prodat-prior-flow.ts` |
| `__tests__/r4456-prodat-received-values.test.ts` | K 20 · M 19 · B 21,83 · F 34 | — |
| `__tests__/r4456-prodat-samtidigt.test.ts` | — | 6 → `__tests__/helpers/prodatMailStack.ts` · 7 → `__tests__/helpers/supplyReceptionStack.ts` · 14 → `scripts/helpers/newPrincipalNativeDatabase.ts` |
| `__tests__/r4456-prodat-undertyp.test.ts` | — | 6 → `__tests__/helpers/prodatMailStack.ts` · 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-prodat-value-tasks.test.ts` | I 24,65 | — |
| `__tests__/r4456-prodat27-dispatch-probes.test.ts` | I 49 | — |
| `__tests__/r4456-producer-handler-view.test.ts` | I 6 | — |
| `__tests__/r4456-producer-handlers.test.ts` | M 38 · B 40 · V 44 · G 44 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 5 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-production-activation.test.ts` | V 184,319,327,341,511 · G 72,148,150,157,185,311–313,316–318,325,365,428,439,509,514 · I 23–24 · F 264 · L 264 | 8 → `__tests__/helpers/productionActivationDatabase.ts` · 9 → `__tests__/helpers/newBusinessGateDatabase.ts` · 11 → `__tests__/helpers/firstZ03PrincipalFixture.ts` |
| `__tests__/r4456-production-agent-companies.test.ts` | V 59,129,144–154,324 · G 181,191 · I 17–18 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-production-attestation.test.ts` | V 67,315,319,330,332–334,413 · G 352 · I 19 · F 104,448 | 7 → `__tests__/helpers/productionActivationDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-production-brp-gaps.test.ts` | V 72,126 · F 20,53 · L 20,53 | 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-production-company-money.test.ts` | F 119,247 · L 207 | 4 → `__tests__/helpers/selfBillingDocuments.ts` · 5 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-company-tab.test.ts` | I 22,26–27 · F 58,231 | — |
| `__tests__/r4456-production-credit-decision.test.ts` | I 12–13 | — |
| `__tests__/r4456-production-daily-watch.test.ts` | L 78,224 | — |
| `__tests__/r4456-production-direction-plan-sql.test.ts` | V 71–74 · F 68 · L 68 | — |
| `__tests__/r4456-production-draft-release.test.ts` | — | 10 → `__tests__/helpers/productionDraftDatabase.ts` |
| `__tests__/r4456-production-evidence.test.ts` | G 66,123–124,148–151,160 · I 19 · L 170 | 6 → `__tests__/helpers/productionActivationDatabase.ts` · 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-production-final-payout.test.ts` | L 21,77 | 4 → `__tests__/helpers/selfBillingDocuments.ts` · 5 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-market-day.test.ts` | L 30,40,56 | 7 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/r4456-production-month-report.test.ts` | — | 4 → `__tests__/helpers/selfBillingDocuments.ts` · 5 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-offset-chain.test.ts` | G 61 · F 21 · L 58,77,174–176 | 8 → `__tests__/helpers/selfBillingDocuments.ts` · 9 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-offset-contract.test.ts` | F 182–183,187 · L 14,50,52–55,58 | 3 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/r4456-production-offset-dispatch.test.ts` | G 113 · L 51 | 5 → `__tests__/helpers/selfBillingDocuments.ts` · 6 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-offset-settlement.test.ts` | F 564 · L 146,156,185,190,220,232,249,298,301,570 | 6 → `__tests__/helpers/selfBillingDocuments.ts` · 7 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-partial-review.test.ts` | — | 4 → `__tests__/helpers/billingUnderlayFixture.ts` · 6 → `__tests__/helpers/productionRequestCoverage.ts` |
| `__tests__/r4456-production-payout-list.test.ts` | F 25,33,55,62 | 4 → `__tests__/helpers/selfBillingDocuments.ts` · 5 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-route-opening.test.ts` | V 30,61,63,139,221,235 · G 99,107,174,203 | 18 → `__tests__/helpers/newBusinessGateDatabase.ts` · 20 → `__tests__/helpers/quarantinedUtiltsRoutes.ts` |
| `__tests__/r4456-production-routes-page.test.ts` | I 10 | — |
| `__tests__/r4456-production-specification.test.ts` | F 154,177 · L 49,78 | 4 → `__tests__/helpers/selfBillingDocuments.ts` · 5 → `__tests__/helpers/productionInvoice.ts` |
| `__tests__/r4456-production-tenant-tables.test.ts` | V 151–153,157,172,198 · G 205 · I 19 | 6 → `__tests__/helpers/productionActivationDatabase.ts` · 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-production-term-notice.test.ts` | P 28 · I 18 | 11 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-produktion-avtalsvagar-sql.test.ts` | A 72,115–117,119,147 · F 115 · L 101,121 | 48 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-produktion-installningar-sql.test.ts` | P 63 · A 123–125 · F 135,156,267 · L 44,47,113,135,156,158,206,258 | 8 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-produktion-installningar.test.ts` | I 10 | — |
| `__tests__/r4456-protected-classes.test.ts` | K 91 · M 89 · B 92 · I 24 | 15 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/r4456-protected-merged-cards.test.ts` | K 104 · M 102 · B 105 · I 22–24 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` · 128 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/r4456-protected-supplier-switch.test.ts` | K 41 · M 39 · B 42 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-publication-company-writes.test.ts` | G 50 · A 51,79,82 | — |
| `__tests__/r4456-publication-correction.test.ts` | — | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-publication-deadline.test.ts` | — | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-quarter-after-monthly-z14.test.ts` | — | 6 → `__tests__/helpers/lateValueScope.ts` |
| `__tests__/r4456-r5-23.test.ts` | — | 11 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-r5-23b.test.ts` | — | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-readiness-feedback.test.ts` | I 7 | — |
| `__tests__/r4456-recipient-directory-address.test.ts` | G 30,101 | — |
| `__tests__/r4456-register-code-form.test.ts` | I 17,21 · F 125 | — |
| `__tests__/r4456-registered-address-parts.test.ts` | — | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 10 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-registered-supply-basis-ui.test.ts` | I 20–21,67 · F 73,117 | — |
| `__tests__/r4456-registered-supply-basis.test.ts` | B 126 · V 138,140 · G 137 · I 17 · F 258,588 · L 183,256–261 | 15 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-reply-routes-production.test.ts` | V 35,37,39,61 · G 30,113,115,122,143,170 | 19 → `__tests__/helpers/newBusinessGateDatabase.ts` · 21 → `__tests__/helpers/quarantinedUtiltsRoutes.ts` |
| `__tests__/r4456-requeue-bound-message.test.ts` | M 93 | — |
| `__tests__/r4456-resend-domain-records.test.ts` | F 18 | — |
| `__tests__/r4456-responses-any-company-status-sql.test.ts` | B 172 · V 300–301,334 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 7 → `__tests__/helpers/responseStatusDatabase.ts` |
| `__tests__/r4456-responses-any-company-status.test.ts` | V 124 | 29 → `__tests__/helpers/newBusinessGateDatabase.ts` · 30 → `__tests__/helpers/responseStatusDatabase.ts` |
| `__tests__/r4456-review-resolution-sql.test.ts` | P 30 | — |
| `__tests__/r4456-rpc-company-isolation.test.ts` | M 289,695 · F 100 · L 100 | 11 → `__tests__/helpers/companyIsolationDatabase.ts` · 14 → `__tests__/helpers/registryRpcIsolation.ts` · 15 → `__tests__/helpers/rpcCompanyCases.ts` |
| `__tests__/r4456-rpc-read-only-locks.test.ts` | K 35 · M 36 · B 37 | 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-self-billing-agreement.test.ts` | P 18 | 6 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-self-billing-correction-card.test.ts` | — | 3 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/r4456-self-billing-corrections.test.ts` | — | 5 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/r4456-self-billing-documents.test.ts` | L 88,97,159,176 | 3 → `__tests__/helpers/selfBillingDocuments.ts` |
| `__tests__/r4456-self-billing-response.test.ts` | — | 6 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-self-billing-ui.test.ts` | I 15,124,141 | — |
| `__tests__/r4456-sender-profile-approval.test.ts` | V 107,126,211–213,239,268,324,343,345,347–348 · G 168,217,293 · I 17 · F 133,299 | 6 → `__tests__/helpers/productionActivationDatabase.ts` · 7 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-shared-address-answers.test.ts` | — | 7 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-shared-address-contrl.test.ts` | V 182–183 | 9 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-shared-address-utilts-err.test.ts` | V 23 | 7 → `__tests__/helpers/newBusinessGateDatabase.ts` · 8 → `__tests__/helpers/responseStatusDatabase.ts` |
| `__tests__/r4456-shared-grid-ack.test.ts` | — | 6 → `__tests__/helpers/productionReference.ts` · 15 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-shared-grid-owner-scope.test.ts` | I 163 | 6 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-shared-production-store.test.ts` | V 53,293 · L 46,91,93,141,184,216,289,328 | 10 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-sharing-end-external.test.ts` | K 115 · B 116 | 7 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-sharing-metering-values-sql.test.ts` | V 233 · G 232 | — |
| `__tests__/r4456-sharing-repeats.test.ts` | V 50 · F 26,116,127 | — |
| `__tests__/r4456-sharing-session.test.ts` | — | 6 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-sharing-write-session.test.ts` | K 42 · M 50 · B 52 | — |
| `__tests__/r4456-slutgenomgang.test.ts` | F 91 | — |
| `__tests__/r4456-smode-window.test.ts` | V 22 · F 99 | — |
| `__tests__/r4456-staff-protected-denials.test.ts` | K 58 · M 64 · B 67 · I 23 | 10 → `__tests__/helpers/committedServiceBridge.ts` |
| `__tests__/r4456-stora-mangder.test.ts` | I 30 | — |
| `__tests__/r4456-supplier-termination-migration-order.test.ts` | L 53 | 10 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-supplier-termination-same-day.test.ts` | K 627 · M 633 · B 619 · V 947 · G 341,564–565,1062 · I 29 · L 76,738–739,781 | 16 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-supplier-termination-written-notice.test.ts` | I 31–32,95 · L 102,172 | 11 → `__tests__/helpers/companyPeople.ts` · 15 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-supplier-termination-z08h-ui.test.ts` | I 22 | — |
| `__tests__/r4456-sv02-application-reference-sql.test.ts` | V 50–51,56,185–186,188,198,207,209 | 10 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-sv02-matched-request.test.ts` | I 13 | 24 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-swedish-feedback.test.ts` | I 20 | — |
| `__tests__/r4456-switch-operational-pages.test.ts` | I 10,14 · F 79,104 · L 101–102 | — |
| `__tests__/r4456-switch-preparation-job.test.ts` | F 95–96,102,597 · L 94,101 | — |
| `__tests__/r4456-switch-request-views.test.ts` | F 52,66–67,195 | — |
| `__tests__/r4456-switch-start-confirmation-action.test.ts` | I 6 | — |
| `__tests__/r4456-switch-start-retry.test.ts` | F 28 · L 28 | 7 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/r4456-switch-warning.test.ts` | F 19–20 | — |
| `__tests__/r4456-test-center-preconditions.test.ts` | F 37 | — |
| `__tests__/r4456-test-center-start.test.ts` | I 7–8 | — |
| `__tests__/r4456-test-system-traffic.test.ts` | V 56 · G 60–61 · F 135 | 7 → `__tests__/helpers/sharedAddressStack.ts` |
| `__tests__/r4456-transport-cases.test.ts` | M 18 · B 20 | 7 → `__tests__/helpers/twoTenantNativeSql.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-two-company-chain.test.ts` | K 116,300 · P 111 · M 112 · B 114,117,301 · V 127,311 · G 313 · F 17 · L 283–284,286,312,421 | 8 → `__tests__/helpers/agentSupplyChain.ts` · 9 → `__tests__/helpers/agentMeterDay.ts` · 10 → `__tests__/helpers/supplyReceptionStack.ts` · 52 → `__tests__/helpers/productionReceiptStack.ts` · 54 → `scripts/helpers/utiltsConsumptionParties.ts` · 55 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/r4456-utilts-received-issuer.test.ts` | G 178 | 261 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `__tests__/r4456-utilts-review-page.test.ts` | K 27–28 · P 26 · M 33–34 · B 29 | — |
| `__tests__/r4456-utilts-route-release-sql.test.ts` | V 64,139,147,289,296,331,353,384,386,388,399,401–402 · G 24,73,83,91–92,266,370,403,413,545 | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 7 → `__tests__/helpers/quarantinedUtiltsRoutes.ts` |
| `__tests__/r4456-vh-history-read.test.ts` | V 40,43 | 7 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-vh-history-usable.test.ts` | — | 3 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-vh-history-views.test.ts` | — | 4 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-vh-publish-grant.test.ts` | V 23,25 | 7 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-website-early-start.test.ts` | F 30,84 | — |
| `__tests__/r4456-website-response-status.test.ts` | F 7 | — |
| `__tests__/r4456-week-in-service.test.ts` | P 138 · M 139 · B 141 · F 35 | 6 → `__tests__/helpers/agentSupplyChain.ts` · 7 → `__tests__/helpers/supplyReceptionStack.ts` · 32 → `__tests__/helpers/weekMailbox.ts` · 11 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/r4456-z01-negativt-svar.test.ts` | M 121 · I 42 | — |
| `__tests__/r4456-z01-production.test.ts` | — | 3 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 4 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/r4456-z03-invoicee-choice.test.ts` | I 9,14 · F 137 | 7 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-z03-production-environment.test.ts` | K 81 · M 80 · B 82 · V 92–95,213 · F 86,140 · L 86,223 | 9 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-z03-replace-queued.test.ts` | M 432 · I 21–22 · F 401 | 7 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/r4456-z03-stop-reason.test.ts` | I 21–22 | — |
| `__tests__/r4456-z04-after-replaced-z03.test.ts` | M 242,330 · V 56,69,350 · F 103 · L 103 | 6 → `__tests__/helpers/productionReceiptStack.ts` · 13 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 14 → `__tests__/helpers/prodatMailStack.ts` · 17 → `__tests__/helpers/supplyReceptionStack.ts` · 18 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `__tests__/r4456-z04-future-sweep.test.ts` | M 66 · V 67–69,103,105 · F 73–74,116 · L 47,73,76 | — |
| `__tests__/r4456-z04a-z04d-svar.test.ts` | V 348 | 7 → `__tests__/helpers/productionReference.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 11 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-z04c-aterta-z04d.test.ts` | V 45 · L 183 | 7 → `__tests__/helpers/productionReceiptStack.ts` · 8 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-z04d-319-koppling.test.ts` | F 272 | 9 → `__tests__/helpers/productionReceiptStack.ts` · 10 → `__tests__/helpers/productionReference.ts` · 12 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-z04d-319-lookup.test.ts` | F 127 | 8 → `__tests__/helpers/productionReceiptStack.ts` · 9 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-z05lk-authority.test.ts` | — | 10 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/r4456-z05lk-billing.test.ts` | — | 4 → `__tests__/helpers/z05lkMoveOut.ts` |
| `__tests__/r4456-z05lk-mixed.test.ts` | A 195 · F 56 · L 183,185,200 | 5 → `__tests__/helpers/z05lkMoveOut.ts` |
| `__tests__/r4456-z05lk-owner.test.ts` | F 35 · L 30 | — |
| `__tests__/r4456-z05lk-period.test.ts` | F 11 | 3 → `__tests__/helpers/supplyReceptionStack.ts` · 5 → `__tests__/helpers/agentSupplyChain.ts` |
| `__tests__/r4456-z05lk-utflytt-sql.test.ts` | — | 3 → `__tests__/helpers/z05lkMoveOut.ts` |
| `__tests__/r4456-z09b-supply-start.test.ts` | L 26 | — |
| `__tests__/r4456-z13-covering-purpose.test.ts` | F 36 | — |
| `__tests__/r4456-z13-prior-purpose.test.ts` | I 25 · F 93 | — |
| `__tests__/r4456-z13-receipt-scope.test.ts` | — | 4 → `__tests__/helpers/vhHistory.ts` |
| `__tests__/r4456-z13v-sharing-network.test.ts` | K 23 · M 57 · B 58 | — |
| `__tests__/rad51-current-task-review.test.ts` | I 166,171 | — |
| `__tests__/ratta-e-matvarden-mejl-fil.test.ts` | I 26 | — |
| `__tests__/ratta-e-matvarden-mejl-sql.test.ts` | K 137–138 · P 142 · M 140–141 · B 139,143 · G 127 · A 422 · F 17,440 · L 132–133,156,245,247,420,670–671,763 | — |
| `__tests__/ratta-e-matvarden-mejl-vy.test.ts` | I 13–14 | — |
| `__tests__/ratta-f-correction-task-sql.test.ts` | L 17 | 4 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/ratta-f-default-price-option-sql.test.ts` | A 24–26 | — |
| `__tests__/ratta-f-feed-fingerprint-sql.test.ts` | A 14–16 | — |
| `__tests__/ratta-svara-ediel.test.ts` | P 71 · M 70 · I 42 · F 144 | 10 → `__tests__/helpers/prodatMailStack.ts` · 11 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/ratta-svarslarm.test.ts` | K 86 · P 87 · M 90,102,121,139,150,202,312 · B 92 · V 85 · F 158 | — |
| `__tests__/ratta-t-drift.test.ts` | P 39 · M 55,84,134 · V 167 · A 59–60 · T 57,166 | 9 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ratta-t-logik.test.ts` | I 62 · F 112,144,148–149 | — |
| `__tests__/ratta-t-siffror.test.ts` | K 54 · P 51 · V 103,176 · L 62,76 · T 171 | 9 → `__tests__/helpers/newBusinessGateDatabase.ts` |
| `__tests__/ratta-t-testforberedelse.test.ts` | I 11 | — |
| `__tests__/ratta-u-estimate-group.test.ts` | I 13 · F 17 · L 73 | 5 → `__tests__/helpers/selfBillingDocuments.ts` · 6 → `__tests__/helpers/productionInvoice.ts` · 7 → `__tests__/helpers/groupedInvoiceMonth.ts` |
| `__tests__/ratta-u-estimate-sql.test.ts` | K 164,346 · M 405,411–412 · B 166,347 · G 137 · L 52,194,206,209,273,280,286–287,316,337,345,352,356,363 | 4 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `__tests__/ratta-u-notice-days.test.ts` | G 62 · F 19 · L 19,28–29,33,43,67 | 3 → `__tests__/helpers/billingUnderlayFixture.ts` · 56 → `__tests__/helpers/newBusinessGateDatabase.ts` · 57 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/ratta-w-mejlkoer.test.ts` | F 17 | — |
| `__tests__/ratta-w-portal-sql.test.ts` | M 48 · A 95 · T 49,147 | — |
| `__tests__/ratta-w-portal.test.ts` | I 22 | — |
| `__tests__/ready-queue-authenticated-read-boundary.test.ts` | I 84,87,97,190–193 · F 22 | — |
| `__tests__/reality-f107-utilts-reply-after-store-processor.test.ts` | — | 9 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/reality-f8b1-ready-underlay-exact-price-snapshot.test.ts` | F 41 | — |
| `__tests__/rejected-switch-correction.test.ts` | I 8 | — |
| `__tests__/rejected-switch-resend-start-path.test.ts` | I 25 · F 57–58,68–69 | — |
| `__tests__/remaining-register-audit-regression.test.ts` | I 65,67 · F 104,114,128,255 | — |
| `__tests__/render-s02-662.test.ts` | I 4 · F 7 | — |
| `__tests__/retention-purge-post-lock-authority-sql.test.ts` | M 223 | — |
| `__tests__/retention-storage-admission-prerequisites.test.ts` | K 621 · M 879 · B 626 · F 628 | — |
| `__tests__/retention-storage-delete-post-lock-authority-sql.test.ts` | M 203 | — |
| `__tests__/role-contract/hrefs.test.ts` | I 22 | — |
| `__tests__/role-contract/navigation.test.ts` | I 42 | — |
| `__tests__/role-contract/pages.test.ts` | I 197 | — |
| `__tests__/role-contract/pathRegistry.test.ts` | I 55 | — |
| `__tests__/s-case-site-scope-and-retry.test.ts` | L 28 | — |
| `__tests__/s-company-signer-panel.test.ts` | F 41,43,81 | — |
| `__tests__/s-company-signer-sql.test.ts` | A 49–51,53–54,57 · F 123 · L 27,30,98,123 | 5 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-customer-agreement-behaviour.test.ts` | I 12 · F 91,99,168 · L 130 | — |
| `__tests__/s-intake-mixed-signing-sql.test.ts` | P 38 · L 61,118 | 6 → `__tests__/helpers/signingChainDatabase.ts` · 8 → `__tests__/helpers/newBusinessGateDatabase.ts` · 9 → `__tests__/helpers/signableContractFixture.ts` |
| `__tests__/s-legal-override-actor-sql.test.ts` | P 33 | 5 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-legal-versions-and-website-terms-sql.test.ts` | A 106,108,111,113 | 4 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-mixed-price-consent-sql.test.ts` | F 22 · L 18,22 | 5 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-poa-document-action.test.ts` | I 9,12 | — |
| `__tests__/s-retry-and-review-sql.test.ts` | K 52 · P 57 · F 21,33 · L 33–34,64 | 5 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-sign-page-behaviour.test.ts` | F 58 | — |
| `__tests__/s-signing-evidence-sql.test.ts` | A 42–44,46–47,50,85,88 · L 24,27,100,102,114,116,118–120,132,144 | 5 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-supply-start-updates-card-sql.test.ts` | — | 4 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/s-withdrawal-verified-scope-sql.test.ts` | F 23 · L 23 | 6 → `__tests__/helpers/signingChainDatabase.ts` |
| `__tests__/samling-tio-fakturor.test.ts` | I 108 | — |
| `__tests__/scenario-invoice-file-frozen-delivery.test.ts` | F 14 | — |
| `__tests__/scenario-invoice-file-shared-context.test.ts` | I 197 · F 273 · L 301,316,356 | — |
| `__tests__/scenario-invoice-review-customer-scope.test.ts` | I 57 | — |
| `__tests__/scenario-portal-switch-hold-move-states.test.ts` | F 15–16 | — |
| `__tests__/sidor-prognossakerhet-och-klara-begaranden.test.ts` | I 12–13 | — |
| `__tests__/sign-contract-page-E06.test.ts` | F 36 | — |
| `__tests__/signature-email-dispatch.test.ts` | F 217 · L 100,107 | — |
| `__tests__/signature-poa-archive-recovery.test.ts` | A 50 · F 53,108 · L 48,53 | — |
| `__tests__/signed-agreement-import-reconciliation.test.ts` | I 13 · F 48–49 | — |
| `__tests__/signed-agreement-ledger-import.test.ts` | M 303 · A 84–89,312,315,400,402–403,407,424,436 · F 335,350 · L 93,139,223,231,247,258,267,286,316,338,345,362,447 | — |
| `__tests__/signed-contract-receipt-continuation.test.ts` | F 75,322,347 · L 233,236–237,239 | — |
| `__tests__/signed-switch-completion.test.ts` | F 114 · L 54,58 | — |
| `__tests__/signed-switch-dispatch.test.ts` | L 28 | 4 → `__tests__/helpers/registeredSupplyBasisFixture.ts` |
| `__tests__/simulation-t1-underlay-source-grouping.test.ts` | F 17 | — |
| `__tests__/simulation-track4-8-utilts-reply-timeout-after-store.test.ts` | — | 12 → `__tests__/helpers/utiltsCurrentOwnerFixture.ts` |
| `__tests__/spot-month-alias.test.ts` | I 13,27 | — |
| `__tests__/spot-price-cron-alarm.test.ts` | F 32 | — |
| `__tests__/spot-price-import-refresh-safety.test.ts` | F 90,156 | — |
| `__tests__/spot-price-monthly-summary-pagination.test.ts` | F 119,142,154 | — |
| `__tests__/spot-settlement-separation.test.ts` | F 25 | — |
| `__tests__/staff-api-cases.test.ts` | M 157 · I 7 | — |
| `__tests__/staff-api-developer-guide-identity.test.ts` | I 20 | — |
| `__tests__/staff-api-synthetic-cleanup-sql.test.ts` | M 53–54,63,66 · T 59 | 8 → `scripts/staff-api-synthetic-e2e.cjs` |
| `__tests__/staff-api-synthetic-e2e-runner.test.ts` | — | 9 → `scripts/staff-api-synthetic-e2e.cjs` |
| `__tests__/staff-attachment-aborted-upload-key-release.test.ts` | I 75 | — |
| `__tests__/staff-case-assignee-eligibility.test.ts` | M 48,71–77,109,116 · B 95 · T 51 | — |
| `__tests__/staff-case-status-compatibility.test.ts` | M 60,118 · T 61,119–121,174 | — |
| `__tests__/staff-commands.test.ts` | I 12,33,75 | — |
| `__tests__/staff-contact-permission-authority.test.ts` | K 171,255 · P 256 · M 82,224,243–245,257,295 · B 172,225,229,233 · T 83,240–242,265,295 | — |
| `__tests__/staff-customer-detail-retention-prerequisite.test.ts` | I 97 | — |
| `__tests__/staff-download-request-id.test.ts` | I 8 | — |
| `__tests__/staff-external-identity-classification-sql.test.ts` | T 107 | — |
| `__tests__/staff-identity-provider-actions.test.ts` | I 10 | — |
| `__tests__/staff-identity-resolution-machine-auth.test.ts` | T 24 | — |
| `__tests__/staff-identity-version-conflict-sql.test.ts` | M 76,200 · B 203 · T 77,136,201 | 4 → `__tests__/fixtures/staff-captured-identity-authority.ts` |
| `__tests__/staff-invitation-domain-columns.test.ts` | K 103 · M 111,113 · T 115,144,268 | 5 → `__tests__/fixtures/staff-captured-identity-authority.ts` |
| `__tests__/staff-native-policy.test.ts` | K 40 · M 44,47–48,127,130 · B 102,107,112,125 · I 35 · T 45,120,122 | — |
| `__tests__/staff-native-role-catalog-fixture.test.ts` | K 95,103 | — |
| `__tests__/staff-onboarding-contract.test.ts` | F 71 | — |
| `__tests__/staff-onboarding-machine-auth.test.ts` | T 20 | — |
| `__tests__/staff-ops-settings-adapter.test.ts` | I 4,6 | — |
| `__tests__/staff-owner-role-permissions-sql.test.ts` | K 40,84,87 · M 42,60,62,65 · B 58,76 · F 65 | — |
| `__tests__/staff-request-id-correlation.test.ts` | I 13 | — |
| `__tests__/staff-session-auth-revocation.test.ts` | M 39 | — |
| `__tests__/staff-support-case-history-pagination.test.ts` | I 21 | — |
| `__tests__/staff-switch-activation-hold-presentation.test.ts` | I 30–31,33 · F 17,149 | — |
| `__tests__/staff-test-price-addendum-activation.test.ts` | I 61 | — |
| `__tests__/staff-test-price-addendum-intake.test.ts` | I 61 | — |
| `__tests__/staff-test-price-addendum-review.test.ts` | I 73 | — |
| `__tests__/staff-user-actor-guard.test.ts` | K 55 · M 68,70,90–93 · B 136 · T 72 | — |
| `__tests__/staff-user-client-guard.test.ts` | K 55 · M 67,69 · T 71,97,114,119 | — |
| `__tests__/staff-user-handlers.test.ts` | I 3 | — |
| `__tests__/staff-user-lock-order.test.ts` | K 55 · M 68,70 · T 72,104 | — |
| `__tests__/staff-user-replay-header.test.ts` | I 5 | — |
| `__tests__/staff-user-role-id-nullability.test.ts` | M 97,99–100,102,198,204,207,209 · B 218 · T 103,134,192,215,217 | 4 → `__tests__/fixtures/staff-captured-identity-authority.ts` |
| `__tests__/staff-users-page-beyond-end.test.ts` | I 53 | — |
| `__tests__/staff-write-actor-guard.test.ts` | K 129 · M 40,63–64,95,105,122,128 · B 106,110,113,119,130,133,135,137 · I 27–28 · T 41,70–74,81,86,144 | — |
| `__tests__/staff-write-native-fixture-prefix.test.ts` | T 26 | 4 → `scripts/helpers/staff-write-native-fixture.ts` |
| `__tests__/staging-c1-proof-contract.test.ts` | F 30,43 | — |
| `__tests__/staging-customer-to-draft-contract.test.ts` | — | 2 → `scripts/lib/staging-customer-to-draft.mjs` |
| `__tests__/stopped-mail-full-schema.test.ts` | — | 4 → `__tests__/helpers/companyIsolationDatabase.ts` |
| `__tests__/summer-bulk.test.ts` | L 15,23,27,32,37 | 4 → `__tests__/helpers/companyIsolationDatabase.ts` |
| `__tests__/supplier-switch-activation-sweep.test.ts` | F 11,18,25 | — |
| `__tests__/supplier-switch-business-visibility.test.ts` | I 11,174–177 · F 86,126 | — |
| `__tests__/supplier-switch-notification-continuity.test.ts` | F 32 · L 34 | — |
| `__tests__/supplier-switch-worker-bound-company.test.ts` | M 63 · F 63–64,71,73 · L 71 | — |
| `__tests__/supply-deadline-readiness.test.ts` | — | 2 → `scripts/supply-deadline-runtime-repair-regression.mjs` |
| `__tests__/supply-reception-answer-alarm.test.ts` | M 145 | — |
| `__tests__/supply-reception-answer-clock.test.ts` | M 42 · V 44 | 7 → `__tests__/helpers/supplyReceptionStack.ts` |
| `__tests__/support-case-page-access.test.ts` | I 15–16 | — |
| `__tests__/svk-import-run-status-view.test.ts` | I 12 | — |
| `__tests__/switch-account-check.test.ts` | I 35 | — |
| `__tests__/switch-poa-right-agreement.test.ts` | F 7 | — |
| `__tests__/switch-readiness.test.ts` | F 143–144,601 | — |
| `__tests__/system-account-membership-guard.test.ts` | I 9 | — |
| `__tests__/system-account-mutation-guards.test.ts` | I 52–54,70,161 | — |
| `__tests__/system-accounts-hidden.test.ts` | I 82,87,105 | — |
| `__tests__/system-health-email-review.test.ts` | P 95 · I 57,59–60 · F 896 · L 896,901 | — |
| `__tests__/takeover-period-page-stockholm.test.ts` | I 20,31 | — |
| `__tests__/takeover-stockholm-calendar-defaults.test.ts` | I 15 | — |
| `__tests__/tenant-action-isolation.test.ts` | I 7,15 | — |
| `__tests__/tenant-ediel-identity-completeness.test.ts` | V 13 · F 30 | — |
| `__tests__/tenant-ediel-identity-evidence.test.ts` | V 17–19 · F 57,68,86,90,103,124,126,138,141,145 | — |
| `__tests__/tenant-isolation-remediation.test.ts` | K 441 · M 442 · I 165,173,175,193–194 | — |
| `__tests__/tenant-website-go-live-selection.test.ts` | I 72 | — |
| `__tests__/tenantservice-identity-change.test.ts` | F 180 | — |
| `__tests__/tenantservice-support-attachment-api.test.ts` | I 144 | — |
| `__tests__/tenantservice-ui-workspace.test.ts` | I 12 | — |
| `__tests__/term0105-price-basis-batch-isolation.test.ts` | A 213 · F 58 · L 192,203–204 | — |
| `__tests__/terms-change-action-messages.test.ts` | I 7 | — |
| `__tests__/test-price-series-billing-configuration.test.ts` | F 11 · L 83–84,94 | — |
| `__tests__/two-tenant-admin-customer-list.test.ts` | I 69–70,74 · L 96 | 41 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-admin-detail-pages.test.ts` | I 59–60,65 · L 109,112,115 | 47 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-admin-document-downloads.test.ts` | I 69 | — |
| `__tests__/two-tenant-admin-messages-list.test.ts` | I 25 | — |
| `__tests__/two-tenant-contract-originals.test.ts` | I 19 | — |
| `__tests__/two-tenant-customer-me.test.ts` | — | 35 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-customer-portal-lists.test.ts` | L 83,86 | 32 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-ediel-retention-document.test.ts` | I 34 | — |
| `__tests__/two-tenant-ediel-source-downloads.test.ts` | I 78–79 | — |
| `__tests__/two-tenant-ediel-source-native-sql.test.ts` | I 100–101 | 16 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-group-invoice-file.test.ts` | I 24,31,58 | — |
| `__tests__/two-tenant-internal-invoice-credit.test.ts` | I 29,112 · L 101 | — |
| `__tests__/two-tenant-native-rls-canary.test.ts` | — | 8 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-native-sql-admin-exports.test.ts` | M 70 · I 39–40,43–45,49 · L 82 | 17 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-native-sql-reads.test.ts` | I 37–38,48–49,53 · L 73 | 18 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-p3-admin-companies-page.test.ts` | K 68 · I 68 | — |
| `__tests__/two-tenant-p3-admin-detail-downloads.test.ts` | I 53–54,58 · L 113 | — |
| `__tests__/two-tenant-p3-admin-exports.test.ts` | I 61–62 | — |
| `__tests__/two-tenant-p3-admin-lists.test.ts` | G 79 · A 73 · I 49,53–54 · L 72 | — |
| `__tests__/two-tenant-p3-admin-portfolio-export.test.ts` | I 32–33 · F 49 · L 49 | 17 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-p3-billing-internal.test.ts` | M 127 · F 119 · L 131 | — |
| `__tests__/two-tenant-p3-billing-invoice-file.test.ts` | I 35 | — |
| `__tests__/two-tenant-p3-ediel-beneficiary-export.test.ts` | I 75–76 | — |
| `__tests__/two-tenant-p3-ediel-original-downloads.test.ts` | I 80–81 | — |
| `__tests__/two-tenant-p3-ediel-transport-copy.test.ts` | I 88–89 | — |
| `__tests__/two-tenant-p3-membership-rls.test.ts` | M 27,68–69 | 12 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-p3-staff-customer-cases-users.test.ts` | I 59 · F 95 | — |
| `__tests__/two-tenant-p3-staff-customer-invoice-files.test.ts` | L 83 | 39 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-p3-staff-customer-records.test.ts` | I 53 | 40 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-partner-anon.test.ts` | F 26 | — |
| `__tests__/two-tenant-platform-admin-exports.test.ts` | K 102 · P 100 · M 105 · B 103 · G 107 | 45 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-rls-communication-audit.test.ts` | P 52 · M 50 | — |
| `__tests__/two-tenant-rls-delete-guards.test.ts` | L 64 | 19 → `__tests__/helpers/twoTenantNativeSql.ts` |
| `__tests__/two-tenant-s2-admin-handlers-batch3.test.ts` | I 32–33,35,40,75 | — |
| `__tests__/two-tenant-s2-admin-portal-handlers.test.ts` | I 27 | — |
| `__tests__/two-tenant-s2-ediel-artifact-reads.test.ts` | I 69–70 | — |
| `__tests__/two-tenant-s2-ediel-artifact-writes-batch3.test.ts` | I 54–55 | — |
| `__tests__/two-tenant-s2-ediel-artifact-writes.test.ts` | I 62–63 | — |
| `__tests__/two-tenant-s2-internal-batch3.test.ts` | I 51–52 | — |
| `__tests__/two-tenant-s2-internal-billing.test.ts` | I 71–72 | — |
| `__tests__/two-tenant-s2-internal-body-keyed.test.ts` | I 26,58–59 | — |
| `__tests__/two-tenant-s2-price-addenda.test.ts` | I 66–67 | — |
| `__tests__/two-tenant-s2-staff-routes.test.ts` | I 70 | — |
| `__tests__/two-tenant-s2-staff-users.test.ts` | I 32 | — |
| `__tests__/two-tenant-whitelabel-actor-testing-evidence.test.ts` | M 68 · I 17 | — |
| `__tests__/two-tenant-whitelabel-portfolio-export.test.ts` | I 22 | — |
| `__tests__/ui0105-company-view-customer-registry.test.ts` | I 22,27 | — |
| `__tests__/upsert-targets-full-unique-indexes.test.ts` | L 26,73 | — |
| `__tests__/user-permission-overrides-select-guard-drift-migration.test.ts` | B 48 | — |
| `__tests__/webhook-admin-command-receipt-feedback.test.ts` | I 18 | — |
| `__tests__/webhook-subscriptions-tenant-api-client-fkey-sql.test.ts` | T 24 | — |
| `__tests__/website-api-operation-contracts.test.ts` | F 314,319,335–336,342,685,830 | — |
| `__tests__/website-application-lifecycle-reference.test.ts` | F 93,221,241 | — |
| `__tests__/website-application-list-navigation.test.ts` | I 9 | — |
| `__tests__/website-application-request-id.test.ts` | F 57 | — |
| `__tests__/website-application-status-next-step.test.ts` | F 104,136 · L 103 | — |
| `__tests__/website-customer-to-draft.test.ts` | P 90 · V 62 · F 18 | 5 → `__tests__/helpers/supplyReceptionStack.ts` · 7 → `__tests__/helpers/agentSupplyChain.ts` · 9 → `__tests__/helpers/websiteDraftApplication.ts` · 11 → `__tests__/helpers/productionReceiptStack.ts` |
| `__tests__/website-fixed-quote-source-requirements.test.ts` | F 68 | — |
| `__tests__/website-poa-exact-accepted-document.test.ts` | A 45 · F 66,68 · L 33 | — |
| `__tests__/website-poa-signer-verification.test.ts` | F 266,270 | — |
| `__tests__/website-portfolio-price-history.test.ts` | A 105 | — |
| `__tests__/website-quote-input-contract.test.ts` | F 171 | — |
| `__tests__/website-quote-spot-fallback-source.test.ts` | F 66,107 | — |
| `__tests__/website-signed-switch-recovery.test.ts` | F 32 | — |
| `__tests__/white-label-tables-capture-sql.test.ts` | M 47,163,183 | — |
| `__tests__/wipe-flagged-test-customers-sql.test.ts` | L 409,876 | — |
| `__tests__/withdrawal-stops-switch-sql.test.ts` | F 27 · L 27,158 | — |
| `__tests__/work-queue-operation-scope.test.ts` | I 10 | — |
| `__tests__/work-queue-read-state.test.ts` | I 18,27,108 | — |
