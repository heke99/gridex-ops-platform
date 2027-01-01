# Webbläsarprov och provverktyg

[Se kodernas betydelse och möjliga följder utan förberedelsen](PROVLISTA.sv.md). Raderna nedan gäller `e2e` och `scripts`. En import hänvisar till en annan rad här eller i den första listan.

| Fil | Kod och källrad | Import av provhjälpare |
| --- | --- | --- |
| `scripts/.sc057-owned-330fb7e9-6bbe-41e5-bc70-ca04b56e5807.mjs` | P 13 · V 75,79,88 · G 87,90–91 · I 66,80 | — |
| `scripts/auth0101-staff-site-save-native.test.ts` | K 33,36 · M 34–35 · B 38 | — |
| `scripts/auth0106-signature-output-service-key-native.test.ts` | B 31 · G 35 · F 38 · L 43 | 13 → `scripts/helpers/billing-normal-switch-native-fixture.ts` |
| `scripts/backfill-spot-price-coverage.ts` | F 282 | — |
| `scripts/billing-consolidated-invoice-native.test.ts` | L 82 | 18 → `scripts/helpers/invoice-chain-native-fixture.ts` · 19 → `scripts/helpers/billing-normal-switch-native-fixture.ts` · 28 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 33 → `scripts/helpers/billing-settings-native.ts` |
| `scripts/billing-gate-unqualified-supply-source-native.test.ts` | — | 17 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 18 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 20 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/billing-import-atomic-regression.sql` | P 86 · L 88 | — |
| `scripts/billing-locked-estimate-reconciliation-native.test.ts` | — | 11 → `scripts/helpers/invoice-chain-native-fixture.ts` · 12 → `scripts/helpers/billing-normal-switch-native-fixture.ts` |
| `scripts/billing-single-invoice-credit-concurrency-native.test.ts` | L 55 | 18 → `scripts/helpers/billing-normal-switch-native-fixture.ts` · 19 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/billing-supplier-switch-native.test.ts` | L 91 | 9 → `scripts/helpers/invoice-chain-native-fixture.ts` · 10 → `scripts/helpers/billing-normal-switch-native-fixture.ts` · 18 → `scripts/helpers/billing-settings-native.ts` |
| `scripts/canonical-production-hardening-db-regression.sql` | F 104 | — |
| `scripts/catalog-draft-local.mjs` | F 159 | — |
| `scripts/check-company-rls-using-true.cjs` | I 436 | — |
| `scripts/contract-signature-command-native.test.ts` | B 25 · G 30 · F 33 · L 39 | 11 → `scripts/helpers/billing-normal-switch-native-fixture.ts` |
| `scripts/custody-backup-seed-native.test.ts` | — | 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/custody-backup-verify-native.test.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/customer-archive-atomic-regression.sql` | M 27 | — |
| `scripts/customer-gdpr-erasure-regression.sql` | M 36 · B 39 | — |
| `scripts/customer-gdpr-invoice-export-regression.sql` | K 28 · M 35 · B 37 | — |
| `scripts/customer-gdpr-restriction-regression.sql` | M 31 · B 33 | — |
| `scripts/customer-lifecycle-close-regression.sql` | M 26 · L 36 | — |
| `scripts/customer-lifecycle-decision-regression.sql` | M 23 | — |
| `scripts/customer-merge-portal-lifecycle-regression.sql` | F 95 · L 95,101,112 · T 143 | — |
| `scripts/db-05-customer-close-due-purge-native.test.ts` | K 61 · M 57,62,211,216 · B 64,201,206,217,394,485 · L 87 | — |
| `scripts/db-session-and-ack-response-hardening-native.test.ts` | P 38 | — |
| `scripts/e20-send-timeout-uncertain-native.test.ts` | — | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/e2e/scenario-portal/backend.cjs` | K 160,165 · M 33 · I 161,166 · F 29 · L 26,29 | — |
| `scripts/e2e/scenario-portal/k09-site-months-native.sql` | L 25 | — |
| `scripts/ediel-accepted-projection-sql-regression.mjs` | M 15,35 · I 12 | — |
| `scripts/ediel-ack-committed-replay-sql-regression.mjs` | M 23 · I 16 | — |
| `scripts/ediel-ack-common-reader-flow-closure-sql-regression.mjs` | B 27–28,57,59–60,75,78 | — |
| `scripts/ediel-ack-deadline-audit-native.test.ts` | — | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-ack-first-reception-native.test.ts` | — | 11 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-ack-qualified-tenant-read-sql-regression.mjs` | M 25,102–103,105 · F 102 | — |
| `scripts/ediel-ack-source-sql-regression.mjs` | M 22 · I 16 | — |
| `scripts/ediel-additional-decision-original-sql-regression.mjs` | B 50 | — |
| `scripts/ediel-ai-mail-storage-embedded-check.mjs` | M 16 | — |
| `scripts/ediel-ai-message-storage-embedded-check.mjs` | M 18 · V 20–22 | — |
| `scripts/ediel-ai-network-original-native.test.ts` | P 30 · I 31,34 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 10 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 11 → `scripts/helpers/ediel-ai-purpose-native-fixture.ts` · 12 → `scripts/helpers/ediel-network-registry-native-fixture.ts` |
| `scripts/ediel-ai-origination-embedded-check.mjs` | M 59,305,307 · V 63–65,260–261 · L 78 | — |
| `scripts/ediel-ai-outbound-source-embedded-check.mjs` | M 18,48 · V 20–22 | — |
| `scripts/ediel-ai-phase-current-actor-sql-regression.mjs` | K 33,35,81 · M 33,72–74,84 · B 57,80,83–84,89–90,97,111 · F 74 | — |
| `scripts/ediel-ai-processing-embedded-check.mjs` | M 20 · I 12 | — |
| `scripts/ediel-ai-purpose-source-native.test.ts` | B 53–54 | 10 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 12 → `scripts/helpers/ediel-ai-purpose-native-fixture.ts` · 13 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 16 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-ai-purpose-sql-regression.mjs` | K 33 · M 31 · B 34,53 · V 32,35 · F 39 | — |
| `scripts/ediel-ai-reconciliation-embedded-check.mjs` | M 107,194 · V 112–114 · I 14 | — |
| `scripts/ediel-ai-transport-journal-sql-regression.mjs` | M 43 | — |
| `scripts/ediel-artifact-retention-native.test.ts` | M 25 · B 25,42 | 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 10 → `scripts/helpers/ediel-requested-change-native-fixture.ts` |
| `scripts/ediel-at-z01-supplier-native.test.ts` | V 1103 · L 1171 | 39 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 41 → `scripts/helpers/renewNativeRequestedMethod.ts` · 42 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` · 43 → `scripts/helpers/ediel-z01-info-request-native-fixture.ts` · 45 → `scripts/helpers/ediel-z01-proof-observations-native.ts` · 46 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/ediel-at-z02-supplier-native.test.ts` | V 1365 · F 918,1009 | 38 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 39 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 43 → `scripts/helpers/ediel-z02-supplier-native-diagnostics.ts` · 44 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` · 45 → `scripts/helpers/ediel-z01-info-request-native-fixture.ts` |
| `scripts/ediel-at-z03c-supplier-boundary-native.test.ts` | F 295,329,344,373 | 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-network-registry-native-fixture.ts` |
| `scripts/ediel-at-z03h-z04h-supplier-native.test.ts` | B 1575,1666 · V 1304,1646 · F 1276 | 11 → `scripts/helpers/nationalRescissionNative.ts` · 12 → `scripts/helpers/ediel-h-invalid306-native-assertions.ts` · 13 → `scripts/helpers/ediel-h-native-source-inspection.ts` · 15 → `scripts/helpers/ediel-h-ack-send-diagnostic-native.ts` · 17 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 20 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` |
| `scripts/ediel-at-z03l-z03lk-supplier-native.test.ts` | P 709 · F 1314,1472 | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 13 → `scripts/helpers/renewNativeRequestedMethod.ts` · 14 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 20 → `__tests__/helpers/sourceOwnerFixtures.ts` · 42 → `scripts/helpers/ediel-z03-native-supply-observation.ts` |
| `scripts/ediel-at-z04a-assigned-supply-native.test.ts` | M 45 · B 47–48,532 | 15 → `scripts/helpers/ediel-regulated-supply-ground-native-fixture.ts` · 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z04c-supplier-prohibited-native.test.ts` | — | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `scripts/ediel-at-z04d-production-native.test.ts` | B 384 · V 353 | 10 → `scripts/helpers/ediel-z04d-production-native-fixture.ts` · 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z05-supplier-native.test.ts` | V 480 | 18 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 19 → `scripts/helpers/nationalRescissionNative.ts` · 20 → `scripts/helpers/ediel-national-end-native-fixture.ts` · 21 → `scripts/helpers/ediel-z05-independent-end-native-fixture.ts` · 22 → `scripts/helpers/ediel-bilateral-lk-native-fixture.ts` · 221 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` |
| `scripts/ediel-at-z05h-z08h-supplier-native.test.ts` | B 77,527,544,573,829,969,1067 · L 1087 | 23 → `scripts/helpers/ediel-h05h08-normal-switch-native-fixture.ts` · 24 → `scripts/helpers/nationalRescissionNative.ts` · 25 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` |
| `scripts/ediel-at-z06e-physical-intake-native.test.ts` | — | 11 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z06e-primary-effect-native.test.ts` | B 114,118,157 | 13 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z06f-supplier-acceptance-native.test.ts` | B 230 | 9 → `scripts/helpers/ediel-completed-reading-clock-native.ts` · 10 → `scripts/helpers/ediel-z06f-reading-followup-native-fixture.ts` · 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z06g-supplier-acceptance-native.test.ts` | B 233 | 9 → `scripts/helpers/ediel-z06f-reading-followup-native-fixture.ts` · 10 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z08lk-supplier-native.test.ts` | — | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 17 → `scripts/helpers/nationalRescissionNative.ts` · 18 → `scripts/helpers/ediel-bilateral-lk-native-fixture.ts` |
| `scripts/ediel-at-z09b-brp-ack-confirmation-sql-regression.mjs` | M 23 · V 23,35 · G 23 · I 11 · L 23 | — |
| `scripts/ediel-at-z09b-brp-dated-history-sql-regression.mjs` | M 48 · V 47,49–51 · G 45 · I 24 · L 62 | — |
| `scripts/ediel-at-z09b-supplier-boundary-native.test.ts` | V 214 · G 212 | 15 → `scripts/helpers/ediel-z04d-production-native-fixture.ts` · 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z09e-received-ack-native.test.ts` | — | 10 → `scripts/helpers/ediel-requested-customer-change-native-fixture.ts` · 11 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 18 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-at-z09fg-supplier-composition-native.test.ts` | — | 51 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 53 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` · 54 → `__tests__/helpers/structuralOwnerFixtures.ts` |
| `scripts/ediel-at-z10m-supplier-acceptance-native.test.ts` | — | 32 → `scripts/helpers/ediel-completed-reading-clock-native.ts` · 33 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 34 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 36 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 38 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-at-z13v-z13vh-esco-native.test.ts` | V 347,355,408,415 | 9 → `scripts/fixtures/ediel-service-evidence-native.ts` · 11 → `scripts/helpers/ediel-z14v-current-native-fixture.ts` |
| `scripts/ediel-at-z14n-esco-native.test.ts` | — | 7 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-at-z14v-current-effects-native.test.ts` | M 541 · B 541 · V 458,469 | 8 → `scripts/fixtures/ediel-service-evidence-native.ts` · 9 → `scripts/helpers/ediel-z14v-current-native-fixture.ts` |
| `scripts/ediel-at-z14vh-z15v-esco-native.test.ts` | K 727,1293 · M 315,475,485 · B 315,475,485,728,1294 | 33 → `scripts/fixtures/ediel-service-evidence-native.ts` · 13 → `scripts/helpers/ediel-z14v-current-native-fixture.ts` · 34 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 48 → `scripts/helpers/nationalRescissionNative.ts` · 49 → `scripts/helpers/ediel-z05-independent-end-native-fixture.ts` |
| `scripts/ediel-at-z15c-z18v-esco-native.test.ts` | V 477,642 | 10 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-atomic-accepted-source-sql-regression.mjs` | M 32,88 · F 88 | — |
| `scripts/ediel-atomic-ack-sql-regression.mjs` | M 67 · B 55 · V 68 | — |
| `scripts/ediel-atomic-registry-sql-regression.mjs` | P 16 · G 38,45,51 · I 14 · F 38,45,51 | — |
| `scripts/ediel-audit19-archived-permission-sql-regression.mjs` | K 83,109–110 · P 85 · M 82,105,109,112 · B 84,108–109 | — |
| `scripts/ediel-beneficiary-projection-provenance-sql-regression.mjs` | M 27 · V 29 | — |
| `scripts/ediel-beneficiary-projection-replay-sql-regression.mjs` | M 26 | — |
| `scripts/ediel-bilateral-customer-browser-native.test.ts` | — | 11 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 14 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-bilateral-prodat-closure-sql-regression.mjs` | B 46,84 · L 38 | — |
| `scripts/ediel-bilateral-prodat-h-original-native.test.ts` | B 68,111,127,178,195,203,216,236,238 | 17 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 18 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` · 33 → `scripts/helpers/nationalRescissionNative.ts` · 34 → `scripts/helpers/ediel-bilateral-lk-native-fixture.ts` · 35 → `scripts/helpers/ediel-national-end-native-fixture.ts` |
| `scripts/ediel-bilateral-prodat-outbound-sql-regression.mjs` | B 86–87,103 · F 64 | — |
| `scripts/ediel-bilateral-prodat-own-supply-sql-regression.mjs` | M 54 · B 54,116 · V 54 · F 59,61,63,66 · L 47,59 | — |
| `scripts/ediel-bilateral-prodat-owned-end-sql-regression.mjs` | B 39 | — |
| `scripts/ediel-bilateral-prodat-profile-browser-native.test.ts` | — | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 7 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` · 8 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-bilateral-prodat-profile-native.test.ts` | B 24,50 | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 13 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` |
| `scripts/ediel-bilateral-prodat-profile-sql-regression.mjs` | K 48 · M 46 · B 48,67,93–94 · V 56–59 · F 54 · L 54,114,140 | — |
| `scripts/ediel-billing-source-sql-regression.mjs` | A 52,118,120 · L 52,109,111,159–160 | — |
| `scripts/ediel-blob-retention-browser-native.test.ts` | M 17 · B 17 | 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 12 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 13 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-blob-retention-native.test.ts` | M 21 · B 21,48 | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 13 → `scripts/helpers/ediel-requested-change-native-fixture.ts` |
| `scripts/ediel-brp-certification-copy-retention-native.test.ts` | — | 3 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-brp-certification-copy-retention-sql-regression.mjs` | B 49 · G 28 · L 28 | — |
| `scripts/ediel-brp-change-sql-regression.mjs` | M 21,57 · V 21,33 · G 21 · I 9 · F 57 · L 21 | — |
| `scripts/ediel-brp-field-source-embedded-check.mjs` | M 75 · V 77,79 · G 77,79 · F 76 · L 75–76,88 | — |
| `scripts/ediel-business-ack-status-current-reader-sql-regression.mjs` | K 54,123,127 · P 125 · M 53 · B 119 | — |
| `scripts/ediel-business-expectations-sql-regression.mjs` | M 33 · I 26 | — |
| `scripts/ediel-cancellation-public-acceptance-native.test.ts` | V 1159 · F 268 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 17 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `scripts/ediel-cancellation-public-birth-native.test.ts` | — | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-cancellation-public-birth-wire.ts` |
| `scripts/ediel-canonical-signature-billing-projection-native.test.ts` | B 75 · F 164 · L 128,260,278,302,304,372 | 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/ediel-case-view-native.test.ts` | K 51,54 · P 256 · M 52–53,199,265 · B 57 | — |
| `scripts/ediel-certificate-trust-sql-regression.mjs` | M 20 · I 20 | — |
| `scripts/ediel-classification-copy-retention-native.test.ts` | — | 3 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-classification-copy-retention-sql-regression.mjs` | B 62,65,87 | — |
| `scripts/ediel-classified-customer-wallclock-native.test.ts` | — | 10 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-classified-customer-wallclock-sql-regression.mjs` | K 18 · M 22,33 · B 18,21,34,69,71,74 · L 43 | 7 → `scripts/helpers/ediel-recreated-customer-owners-sql-fixture.mjs` |
| `scripts/ediel-closure-continuity-sql-regression.mjs` | I 24 · L 42,46–47 | — |
| `scripts/ediel-closure-wire-native.test.ts` | F 107 | — |
| `scripts/ediel-company-readiness-sql-regression.mjs` | V 98,158,164 | — |
| `scripts/ediel-confirmed-customer-bilateral-native.test.ts` | B 70,73 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 12 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/ediel-contract-intake-sql-regression.mjs` | M 40 · V 43 · F 43 · L 39,43 | — |
| `scripts/ediel-contract-original-copy-native.test.ts` | — | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 7 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/ediel-contract-original-copy-sql-regression.mjs` | — | 2 → `scripts/helpers/ediel-contract-original-copy-sql-fixture.mjs` |
| `scripts/ediel-contrl-retained-source-scaling-native.test.ts` | F 50 | — |
| `scripts/ediel-corrected-customer-sources-native.test.ts` | I 33,35 · L 131,134 | 12 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 21 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `scripts/ediel-correction-context-native.test.ts` | K 66,70,274,345,355 · P 366 · M 187,250,277,326,346–348,357,973,975,978 · B 67–69,189,255,275,356,664,825,879,895,942,977,987,1102,1130,1182,1227,1374,1428,1477,1612,1766 · G 791 · L 1564,1566,1635,1656,1728 | 14 → `scripts/helpers/correctionContextNative.ts` · 16 → `scripts/helpers/nationalRescissionNative.ts` · 17 → `scripts/helpers/syntheticCertificateTrust.ts` |
| `scripts/ediel-correction-process-native.test.ts` | P 38 · V 54,56 · G 61,68 · A 89 · L 126 | 3 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/correctionContextNative.ts` |
| `scripts/ediel-current-company-deny-sql-regression.mjs` | K 29 · P 53 · M 29,51–52 · B 29,32,37,45–50,54 | — |
| `scripts/ediel-customer-event-certification-sql-regression.mjs` | G 9 | — |
| `scripts/ediel-customer-life-event-sql-regression.mjs` | M 39 · L 41 | — |
| `scripts/ediel-customer-masterdata-sql-regression.mjs` | M 39,110 · F 79,83 · L 41,79,83 | — |
| `scripts/ediel-customer-record-retention-browser-native.test.ts` | — | 10 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 11 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 12 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-customer-record-retention-native.test.ts` | B 46 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 17 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/ediel-customer-retention-native.test.ts` | M 12 · B 12 | 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-db01-authority-parity-sql-regression.mjs` | P 155 · G 159 | — |
| `scripts/ediel-db01-legacy-address-containment-native.test.ts` | B 173 · V 187 · G 133 | 27 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 28 → `scripts/helpers/nationalRescissionNative.ts` · 609 → `scripts/helpers/ediel-bilateral-lk-native-fixture.ts` |
| `scripts/ediel-db02-profile-periods-native.test.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-db05-install-owner-contract-sql-regression.mjs` | L 9 | — |
| `scripts/ediel-decision-evidence-sql-regression.mjs` | K 76 · M 75,87–88 · B 77,84–85,105,108,132 · F 88 | — |
| `scripts/ediel-decision-original-browser-native.test.ts` | — | 3 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 4 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-decision-original-retention-native.test.ts` | B 21,81,95,97,143,180 | 3 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-document-reference-dispatch-native.test.ts` | B 38 | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 13 → `scripts/helpers/nationalRescissionNative.ts` |
| `scripts/ediel-document-reference-native.test.ts` | M 29,31,212,362 · B 33,86,213,363 · V 93–95,227 · L 91–92,227 | — |
| `scripts/ediel-draft-preparation-sql-regression.mjs` | M 38,112 · V 37 · F 112 | — |
| `scripts/ediel-dsn-source-observation-sql-regression.mjs` | M 37 · I 23 | — |
| `scripts/ediel-duplicate-103-owner-sql-regression.mjs` | K 112 · M 111 · B 112,133,140,143,146–148,152,176–177,181,184,199–200,234,242 · V 115–116,138,180 | — |
| `scripts/ediel-esco-08-09-shared-permission-sql-regression.mjs` | F 47 | — |
| `scripts/ediel-esco-10-11-projection-native.test.ts` | M 23,46 · B 23,46 | 9 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-esco-pre-storage-sql-regression.mjs` | M 46 · B 47 · V 51 | — |
| `scripts/ediel-finance-copy-retention-browser-native.test.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 9 → `scripts/helpers/ediel-finance-copy-retention-native-fixture.ts` · 10 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-finance-copy-retention-native.test.ts` | B 44 | 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 12 → `scripts/helpers/ediel-finance-copy-retention-native-fixture.ts` |
| `scripts/ediel-finance-copy-retention-sql-regression.mjs` | M 40 · L 49,57 | — |
| `scripts/ediel-fresh-business-incident-native.test.ts` | M 48 · B 39,48,60,62 · V 80 | 11 → `scripts/fixtures/ediel-service-evidence-native.ts` · 12 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-fresh-business-incident-sql-regression.mjs` | M 35 · F 30 | — |
| `scripts/ediel-inbound-missing-bgm-native.test.ts` | V 48 | 12 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-inbound-prodat-physical-outcome-sql-regression.mjs` | M 59 · F 65 | — |
| `scripts/ediel-inbound-reception-actual-columns-native.test.ts` | M 52 | 5 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-inbound-reception-actual-columns-sql-regression.mjs` | K 84 · M 27,68,86 · F 28 | — |
| `scripts/ediel-inbound-reception-sql-regression.mjs` | M 25,42 · F 26 | — |
| `scripts/ediel-invoice-file-retention-browser-native.test.ts` | — | 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 15 → `scripts/helpers/ediel-invoice-file-retention-native-fixture.ts` · 16 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-invoice-file-retention-native.test.ts` | B 34 · L 64,76 | 4 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 17 → `scripts/helpers/ediel-invoice-file-retention-native-fixture.ts` |
| `scripts/ediel-invoice-file-retention-sql-regression.mjs` | — | 2 → `scripts/helpers/ediel-invoice-file-retention-sql-fixture.mjs` |
| `scripts/ediel-mail-ack-order-native.test.ts` | — | 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-mail-sender-native.test.ts` | — | 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-mail-smtp-semantics-native.test.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-metering-method-change-embedded-check.mjs` | M 42 · I 82 · F 43 · L 42–43,59,83,85 | — |
| `scripts/ediel-metering-method-expectations-sql-regression.mjs` | M 56 | — |
| `scripts/ediel-metering-method-recovery-source-sql-regression.mjs` | M 37 · L 75 | — |
| `scripts/ediel-national-supply-rescission-atomic-sql-regression.mjs` | K 25 · M 24,45 · B 25,39,45,50,60,62,65 | 4 → `scripts/ediel-national-supply-rescission-source-sql-regression.mjs` |
| `scripts/ediel-national-supply-rescission-source-sql-regression.mjs` | B 28,49,55 · G 51 | 6 → `scripts/ediel-bilateral-prodat-closure-sql-regression.mjs` |
| `scripts/ediel-negative-fixture-sql-regression.mjs` | M 20 · G 20 · I 18 | — |
| `scripts/ediel-network-registry-source-native.test.ts` | B 36–37 · V 43,50–51 · G 53–56 · F 49 | 8 → `scripts/helpers/ediel-legal-source-stage-native-fixture.ts` · 9 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 10 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-network-registry-sql-regression.mjs` | K 33 · M 31 · B 34,53,62,71 · V 32,35,62 · G 62 · F 39,64 | — |
| `scripts/ediel-normal-switch-source-sql-regression.mjs` | M 50 · V 50 · I 38 · F 54,56,58,61,80,88 · L 43,54,78,80,83,88,99,102 | — |
| `scripts/ediel-online-poa-capture-native.test.ts` | B 47 · F 179 · L 62,126,363,418,424,442,500 | 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 16 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 18 → `scripts/helpers/ediel-poa-contract-trigger-profile.native.ts` |
| `scripts/ediel-ops04-controlled-send-native.test.ts` | B 561,810 · G 513,893 | 59 → `scripts/fixtures/ediel-service-evidence-native.ts` · 60 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 61 → `scripts/helpers/syntheticCertificateTrust.ts` |
| `scripts/ediel-original-rule-witness-sql-regression.mjs` | V 22 | — |
| `scripts/ediel-original-source-intake-native.test.ts` | M 164,168,251,257 · B 61,172 · F 118 | 4 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 6 → `scripts/helpers/ediel-network-registry-native-fixture.ts` |
| `scripts/ediel-outbound-ack-replay-native.test.ts` | M 136,162,176,265,298,302 · B 137,161,177,213,226,234–235,263 · V 138,163,178,235,243,266 | 17 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-outbound-ack-replay-sql-regression.mjs` | K 19 · M 37 · B 20,36 · V 39–40 | — |
| `scripts/ediel-outbound-owner-witness-sql-regression.mjs` | M 35 · V 34 · I 30 | — |
| `scripts/ediel-outbound-requeue-native.test.ts` | — | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-p-08-production-contract-native.test.ts` | — | 11 → `scripts/helpers/ediel-z04d-production-native-fixture.ts` · 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 13 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/ediel-p-12-z04ad-scope-sql-regression.mjs` | V 16 · L 17 | — |
| `scripts/ediel-partial-customer-life-event-sql-regression.mjs` | M 39 · L 41,174,185 | — |
| `scripts/ediel-partial-permission-source-sql-regression.mjs` | M 60 · L 115 | — |
| `scripts/ediel-partial-structural-apply-embedded-check.mjs` | M 29,132,134 · I 20 | — |
| `scripts/ediel-partial-supply-source-sql-regression.mjs` | M 70 · V 70,126 · I 38 · F 75,78,144 · L 43,75,158 | — |
| `scripts/ediel-periodic-dgi-reason-sql-regression.mjs` | B 46 | — |
| `scripts/ediel-positive-ack-service-scope-sql-regression.mjs` | M 37 · V 40–42 | — |
| `scripts/ediel-positive-fixture-sql-regression.mjs` | M 23 · G 23,62–63,68,73 | — |
| `scripts/ediel-preparation-permission-catalog-regression.mjs` | K 43 · M 25 · B 40 | — |
| `scripts/ediel-price-series-invoice-inspection-regression.sql` | K 32 · M 29 · B 36 · G 71 · L 45,65 | — |
| `scripts/ediel-process-journal-retention-browser-native.test.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 11 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-process-journal-retention-native.test.ts` | B 90 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 14 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/ediel-process-journal-retention-sql-regression.mjs` | B 40 · F 17,58 · L 17,58 | — |
| `scripts/ediel-prodat-ack-raw-scope-native.test.ts` | M 101,103 · B 115 · V 103 | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-prodat-common-header-sql-regression.mjs` | M 32 · V 31,76 · I 27 · F 54 | — |
| `scripts/ediel-prodat-customer-final-response-embedded-check.mjs` | M 29 · I 20 | — |
| `scripts/ediel-prodat-customer-masterdata-original-read-sql-regression.mjs` | M 248,279,427,460 · F 410,479 · L 250 | — |
| `scripts/ediel-prodat-domain-final-response-embedded-check.mjs` | M 30 · I 21 | — |
| `scripts/ediel-prodat-final-response-embedded-check.mjs` | M 29 · I 20 | — |
| `scripts/ediel-prodat-ignored-facet-embedded-check.mjs` | M 28 · I 13 | — |
| `scripts/ediel-prodat-mixed-native.test.ts` | B 124,141 | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-prodat-mixed-own-object-sql-regression.mjs` | M 54,122 · B 54,103 · V 54 · F 58,60,62,65 · L 47,58 | — |
| `scripts/ediel-prodat-object-batch-current-source-native.test.ts` | K 40,79 · M 85–86 · B 41,74,79,97 · V 88 | 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-prodat-object-batch-first-effect-sql-regression.mjs` | K 74 · M 73,94 · B 74,126 · V 77,94 · F 102–103,109–110 | — |
| `scripts/ediel-prodat-plaintext-no-certificate-native.test.ts` | — | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-prodat-protected-raw-scope-sql-regression.mjs` | B 50 | — |
| `scripts/ediel-prodat-recovery-cursor-sql-regression.mjs` | M 32 · I 18 | — |
| `scripts/ediel-prodat-recovery-phase-regression.mjs` | M 61,78 · F 78 | — |
| `scripts/ediel-prodat-response-hold-native.test.ts` | — | 17 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 18 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 20 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-production-contract-sql-regression.mjs` | M 46 · V 50–52,54,63 · G 53 · I 20 · L 47,67–68 | — |
| `scripts/ediel-production-readiness-regression.cjs` | G 276 | — |
| `scripts/ediel-received-err-response-sql-regression.mjs` | M 39 | — |
| `scripts/ediel-record-retention-sql-regression.mjs` | K 41,77,79,93,262 · M 41,94,260,262,264,271 · B 95,104,109,111,137,157,194,239,257,259–260,262,337 · V 45 · S 297,304 · F 42,271,295 · L 42,97,191,295–296 | 8 → `scripts/ediel-process-journal-retention-sql-regression.mjs` · 365 → `scripts/helpers/ediel-process-retention-sql-fixture.mjs` |
| `scripts/ediel-recovery-current-catalog-sql-regression.mjs` | K 34,48 · M 38,46 | — |
| `scripts/ediel-recovery-operator-read-sql-regression.mjs` | K 38,64 · M 38,61–62 · F 42 | — |
| `scripts/ediel-recovery-owned-li-allocation-sql-regression.mjs` | M 51 · F 51 | — |
| `scripts/ediel-recreated-customer-owners-sql-regression.mjs` | K 18 · M 22,33 · B 18,21,34,63,65 · L 43 | 7 → `scripts/helpers/ediel-recreated-customer-owners-sql-fixture.mjs` |
| `scripts/ediel-registered-rescission-native.test.ts` | B 54 | 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 16 → `scripts/helpers/nationalRescissionNative.ts` |
| `scripts/ediel-registry-ai-source-composition.mjs` | G 21 | — |
| `scripts/ediel-registry-current-actor-source-sql-regression.mjs` | P 13 · V 75,79,88 · G 87,90–91 · I 66,80 | — |
| `scripts/ediel-registry-import-native.test.ts` | P 16,33 · G 31 | 3 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-registry-market-sql-regression.mjs` | P 16 · G 38,45,51,141,153,155 · I 14,130 · F 38,45,51,143 | — |
| `scripts/ediel-registry-owner-baseline-native.test.ts` | — | 3 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-registry-route-certificate-native.test.ts` | P 19,48 · G 44 | 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-registry-txt-parity-sql-regression.mjs` | P 16 · I 14 | — |
| `scripts/ediel-registry-txt-preview-sql-regression.mjs` | P 11 · G 27 | — |
| `scripts/ediel-regulated-source-site-projection-regression.mjs` | L 19,38 | — |
| `scripts/ediel-regulated-supply-ground-browser-native.test.ts` | — | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 7 → `scripts/helpers/ediel-regulated-supply-ground-native-fixture.ts` · 8 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-regulated-supply-ground-native.test.ts` | B 22 | 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 11 → `scripts/helpers/ediel-regulated-supply-ground-native-fixture.ts` |
| `scripts/ediel-regulated-supply-ground-sql-regression.mjs` | K 48 · M 46 · B 48,95–96 · V 56–59 · F 54,69 · L 54 | — |
| `scripts/ediel-requested-change-browser-native.test.ts` | K 25 · M 26–27 · B 28 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 14 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 18 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-requested-change-method-watch-sql-regression.mjs` | M 40 · I 16 | — |
| `scripts/ediel-requested-change-native.test.ts` | F 41 | — |
| `scripts/ediel-requested-change-sql-regression.mjs` | K 39,75,77,91 · M 39,92 · B 93,102,107,109,177,180,216,226,228 · V 43,190 · F 40 · L 40,95,152 | — |
| `scripts/ediel-requested-customer-change-browser-native.test.ts` | — | 12 → `scripts/helpers/ediel-requested-customer-change-native-fixture.ts` · 13 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 15 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 16 → `scripts/helpers/browserFixture.ts` |
| `scripts/ediel-requested-customer-change-source-native.test.ts` | B 145,151,206 | 8 → `scripts/helpers/ediel-requested-customer-change-native-fixture.ts` · 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 24 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/ediel-requested-customer-change-source-sql-regression.mjs` | K 23 · M 21 · B 23,71,77–78 · V 27–28 · F 25,81 · L 25–26 | 8 → `scripts/helpers/ediel-recreated-customer-owners-sql-fixture.mjs` |
| `scripts/ediel-resend-proof-of-loss-native.test.ts` | — | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-retained-contrl-source-prefilter-sql-regression.mjs` | V 97 | — |
| `scripts/ediel-retention-auth-owner-bridge-regression.mjs` | K 21 · M 21,45 · B 21,46 · F 45 | — |
| `scripts/ediel-retention-grant-native-clock-native.test.ts` | B 57,60–64,72,79,81,92 | 7 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-retention-grant-native-clock-sql-regression.mjs` | K 59–60,105 · M 59,93,101–103,111 · B 35,37,93,111,114 · F 101 | — |
| `scripts/ediel-retention-sql-regression.mjs` | K 40,76,78,92,262,294 · M 40,93,260,262,264,267 · B 94,103,108,110,136,156,193,239,257,259–260,262,278,308 · V 44 · F 41,267 · L 41,96,190 | — |
| `scripts/ediel-routing-security-regression.cjs` | F 68–69 | — |
| `scripts/ediel-sc-003-005-service-native.test.ts` | M 32 · B 32 | 10 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-sc-010-071-current-grant-sql-regression.mjs` | M 50 | — |
| `scripts/ediel-sc-010-beneficiary-export-native.test.ts` | M 31 · B 32 | 14 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-sc-010-beneficiary-export-sql-regression.mjs` | M 115,131 · V 165 | — |
| `scripts/ediel-sc-015-pending-request-sql-regression.mjs` | F 69 | — |
| `scripts/ediel-sc-016-approved-object-sql-regression.mjs` | V 207–209 · G 206 | — |
| `scripts/ediel-sc-018-manual-service-context-sql-regression.mjs` | M 98 | — |
| `scripts/ediel-sc-023-vh-history-sql-regression.mjs` | F 279 · L 88 | — |
| `scripts/ediel-sc-053-null-zero-native.test.ts` | M 97 · B 98 | 21 → `scripts/helpers/utiltsConsumptionParties.ts` · 27 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-sc-054-storage-failure-native.test.ts` | M 72 · B 73 · V 74–77 | 29 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 30 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-sc-064-presend-requalification-native.test.ts` | V 97 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-sc-071-projection-revocation-native.test.ts` | M 25 · B 25 | 13 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-sc014-technical-intake-native.test.ts` | M 549 · B 61 · V 71,73,262,264,266,271 · G 270 | 21 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 22 → `scripts/helpers/ediel-transport-agent-native-fixture.ts` · 23 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `scripts/ediel-sc031-source-owned-business-projection-sql-regression-root-20261014.mjs` | K 205 · M 204 · B 205 · V 206–207,218 | — |
| `scripts/ediel-scoped-readiness-sql-regression.mjs` | P 210 · V 58–61,63,92,128–131 · G 52,78,100,103,105,107,127,138,157,260,273,313 · I 248 · F 260,313 | — |
| `scripts/ediel-service-administration-sql-regression.mjs` | M 36,70 · V 36,58 · G 36 · I 23 · F 53,55,127 | — |
| `scripts/ediel-service-evidence-native.test.ts` | M 53,396 · B 54,230,348,370–376,396,440,506 · V 54–56,58 · G 54 | 2 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-service-evidence-sql-regression.mjs` | M 20,51 · B 33,50,57 | — |
| `scripts/ediel-service-grant-set-sql-regression.mjs` | M 30 · V 59,68,84 · F 40 | — |
| `scripts/ediel-service-grant-sql-regression.mjs` | M 43 · V 40–42 · G 39 · I 27 | — |
| `scripts/ediel-service-manual-sql-regression.mjs` | M 49 · V 51 | — |
| `scripts/ediel-service-origin-phase-sql-regression.mjs` | M 32,50,52 · F 52 | — |
| `scripts/ediel-service-origin-source-composition.mjs` | M 34 · V 44 | — |
| `scripts/ediel-service-permission-origin-sql-regression.mjs` | M 34 · V 35,37,44,65–67 · I 15 | — |
| `scripts/ediel-signed-brp-intake-current-sql-regression.mjs` | K 25 · B 25,47,51 · V 29 · F 29,92 · L 29 | — |
| `scripts/ediel-source-consumer-bridges-sql-regression.mjs` | L 43,51 | — |
| `scripts/ediel-source-ledger-regression.sql` | M 178 | — |
| `scripts/ediel-source-legal-context-sql-regression.mjs` | V 21–23,45,48,50,54,56 | — |
| `scripts/ediel-source-object-decisions-regression.sql` | V 31,33,35,178,190,192 · F 44 · L 46,196,198 | — |
| `scripts/ediel-source-owner-native.test.ts` | M 172 · B 174,546 · V 178,1632 · G 177 · F 1606 · L 1117 | 1 → `scripts/helpers/ediel-transport-agent-native-fixture.ts` · 4 → `scripts/helpers/utiltsConsumptionParties.ts` · 9 → `__tests__/helpers/structuralOwnerFixtures.ts` · 16 → `__tests__/helpers/sourceOwnerFixtures.ts` · 70 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-source-read-send-permission-sql-regression.mjs` | M 16,38 | — |
| `scripts/ediel-stable-finance-guard-sql-regression.mjs` | L 11 | — |
| `scripts/ediel-structural-apply-embedded-check.mjs` | M 29,73 · I 20 | — |
| `scripts/ediel-supply-end-followup-composition.mjs` | M 22,24 | — |
| `scripts/ediel-supply-rescission-intake-session-sql-regression.mjs` | M 33 · B 44,49,56 | 5 → `scripts/ediel-national-supply-rescission-source-sql-regression.mjs` |
| `scripts/ediel-switch-cancellation-customer-masterdata-sql-regression.mjs` | M 135,168,290 · F 233,235 · L 137,233,293 | — |
| `scripts/ediel-switch-cancellation-sql-regression.mjs` | M 36,45 · F 36,38,45 · L 36,50 | — |
| `scripts/ediel-switch-original-guard-owner-sql-regression.mjs` | F 25 | — |
| `scripts/ediel-switch-original-sql-regression.mjs` | M 43,49 · F 43,49,57 · L 43,55,57 | — |
| `scripts/ediel-technical-syntax-basis-sql-regression.mjs` | M 35 · V 34,71,75,79 · I 30 | — |
| `scripts/ediel-technical-syntax-route-sql-regression.mjs` | M 21 | — |
| `scripts/ediel-ten-07-scoped-projection-sql-regression.mjs` | M 81 · F 175,185 | — |
| `scripts/ediel-ten-08-10-grant-sql-regression.mjs` | M 23 · F 60 | — |
| `scripts/ediel-ten-09-service-coordination-native.test.ts` | — | 8 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel-test-original-outcome-native.test.ts` | G 101 | 5 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-tr-04-encoded-dsn-sql-regression.mjs` | — | 12 → `scripts/ediel-dsn-source-observation-sql-regression.mjs` |
| `scripts/ediel-tr-05-recovery-native.test.ts` | M 191,605 · I 282 · L 316 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 14 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-tr-09-reserve-source-native.test.ts` | M 76 · B 78 · G 170 · F 88 | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-tr-10-reconciliation-native.test.ts` | M 124 | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 17 → `scripts/helpers/nationalRescissionNative.ts` |
| `scripts/ediel-tr-10-reconciliation-sql-regression.mjs` | M 23 | — |
| `scripts/ediel-tr09-production-family-native.test.ts` | K 521 · B 523 · V 82 · G 192 | 27 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 29 → `scripts/helpers/syntheticCertificateTrust.ts` |
| `scripts/ediel-transport-copy-sql-regression.mjs` | M 23,34,43 · I 13 | — |
| `scripts/ediel-transport-exception-native.test.ts` | M 26 · B 28,83 · F 38 | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-transport-exception-sql-regression.mjs` | K 59 · M 58 · B 60,89,91 · V 61–63 · G 95 · F 75 | — |
| `scripts/ediel-transport-journal-sql-regression.mjs` | M 32 · I 18 | — |
| `scripts/ediel-utilts-25a5-registry-projection-sql-regression.mjs` | V 112 | — |
| `scripts/ediel-utilts-committed-retry-regression.sql` | K 73 · M 71 · B 75 · V 79–81 | — |
| `scripts/ediel-utilts-consumption-native.test.ts` | M 72,1615 · B 74 · V 77–79,93–94,578 · L 779,812,1026 | 25 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-utilts-current-actor-sql-regression.mjs` | K 46,80 · P 75 · M 45,61–63,81 · B 47,70,72,76–77,82,90,109 · F 63 | — |
| `scripts/ediel-utilts-err-ack-dispatcher-sql-regression.mjs` | M 40 | — |
| `scripts/ediel-utilts-err-gateway-native.test.ts` | M 75 · B 76,606 · V 77,79,81,83,543,622 · L 865 | 11 → `scripts/helpers/ediel-decision-original-native-fixture.ts` · 26 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-utilts-issuer-authority-sql-regression.mjs` | F 21,29 | — |
| `scripts/ediel-utilts-leading-reference-sql-regression.mjs` | F 39 | — |
| `scripts/ediel-utilts-precision-sql-regression.mjs` | F 29 | — |
| `scripts/ediel-utilts-reading-followup-persist-sql-regression.mjs` | F 34 | — |
| `scripts/ediel-utilts-s02-required-native.test.ts` | M 52 · B 54 · V 57,59,61,63 | 3 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-utilts-series-current-readers-native.test.ts` | M 54 · B 56 · V 58–60 | 28 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-wire-namespace-index-lookup-native.test.ts` | F 71,443 | — |
| `scripts/ediel-wrong-recipient-erasure-native.test.ts` | P 30 · V 40 | 15 → `scripts/helpers/ediel-decision-original-native-fixture.ts` |
| `scripts/ediel-z02-core-embedded-check.mjs` | M 61,94–95 · F 95 | — |
| `scripts/ediel-z04-ack-durable-regression.sql` | M 27 · B 28 · V 43–45,175 | — |
| `scripts/ediel-z04-ack-native.test.ts` | M 100 · B 102 · V 104,106,108,110 | 9 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/ediel-z04c-correlation-sql-regression.mjs` | K 243 · M 238 · B 245,370 · V 239,360,364 · F 247,251,323 · L 253,334,340,346,354 | — |
| `scripts/ediel-z04l-z04lk-future-start-native.test.ts` | F 70,1120 | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 18 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 22 → `scripts/helpers/ediel-prospective-market-clock-native.ts` |
| `scripts/ediel-z05-public-birth-native.test.ts` | — | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-z05-rejected-sequence-mail-native.test.ts` | — | 14 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-z05c-current-sender-sql-regression.mjs` | K 107 · M 104 · B 108,133,138 · V 105–106,132,137 · G 106 · L 122 | — |
| `scripts/ediel-z06f-reading-followup-native.test.ts` | B 108 | 3 → `scripts/helpers/ediel-z06f-reading-followup-native-fixture.ts` · 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 6 → `scripts/helpers/ediel-completed-reading-clock-native.ts` · 7 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` |
| `scripts/ediel-z06f-reading-followup-sql-regression.mjs` | M 10 · I 10 | — |
| `scripts/ediel-z08-stockholm-guide-clock-sql-regression.mjs` | M 22 · I 21 | — |
| `scripts/ediel-z09b-brp-change-native.test.ts` | — | 12 → `scripts/helpers/ediel-z04d-production-native-fixture.ts` · 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/ediel-z15-mail-intake-native.test.ts` | — | 10 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/ediel0202-reference-conflict-native.test.ts` | — | 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/event-webhook-local-delivery-native.test.ts` | V 76 | — |
| `scripts/fixtures/catalog-draft-local/server.ts` | — | 1 → `scripts/fixtures/catalog-draft-local/service.ts` |
| `scripts/fixtures/catalog-draft-local/service.ts` | I 75–76 | — |
| `scripts/fixtures/ediel-ai-source-embedded-schema.sql` | I 6 | — |
| `scripts/fixtures/ediel-service-evidence-native.ts` | M 50 · B 51 · V 51–53,55 · G 51 | 16 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/generate-ediel-readiness-source-projection.cjs` | V 129 | — |
| `scripts/gridex-canonical-provision-request-hash-regression.sql` | P 53 | — |
| `scripts/gridex-communication-source-of-truth-regression.cjs` | F 57 | — |
| `scripts/gridex-contract-db-lifecycle-test.sql` | A 386,412 | — |
| `scripts/gridex-hardening-static-audit.cjs` | F 127 | — |
| `scripts/gridex-manual-grid-owner-live-fixes-regression.cjs` | F 240,242–243 | — |
| `scripts/gridex-ops-bl-001-write-permission-hardening-regression.sql` | M 67 | — |
| `scripts/gridex-ops-bl-002-global-read-isolation-regression.sql` | M 63 | — |
| `scripts/gridex-ops-bl-006-contacts-and-lookup-cache-read-isolation-regression.sql` | M 64 · G 87 | — |
| `scripts/gridex-ops-o008-actor-readiness-conflict-count-visibility-regression.sql` | M 32 | — |
| `scripts/gridex-ops-points-1-to-8-regression.cjs` | G 94,98 · F 102 | — |
| `scripts/gridex-real-customer-e2e.mjs` | F 106,185 | — |
| `scripts/gridex-tenant-legal-profile-structured-sync-regression.cjs` | A 75 · L 75 | — |
| `scripts/gridex-tenant-runtime-e2e.mjs` | F 319,383 | — |
| `scripts/helpers/billing-normal-switch-native-fixture.ts` | K 61 · P 109 · M 62,101,107 · V 110,112–113,115–118,148,150,317 · G 113,123–124,155,162,316 · A 183 · F 371 · L 251,297,370 | 325 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 303 → `scripts/helpers/ediel-network-registry-native-fixture.ts` |
| `scripts/helpers/billing-settings-native.ts` | — | 7 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/helpers/browserFixture.ts` | K 29 · M 30 · B 32 | — |
| `scripts/helpers/correctionContextNative.ts` | M 40,50 · B 52 | 1 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-ai-purpose-native-fixture.ts` | — | 4 → `scripts/helpers/ediel-legal-source-stage-native-fixture.ts` · 5 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` | K 29 · M 30–31 · B 32 | 8 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-bilateral-lk-native-fixture.ts` | — | 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 6 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` · 12 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 17 → `scripts/helpers/nationalRescissionNative.ts` · 18 → `scripts/helpers/ediel-national-end-native-fixture.ts` |
| `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` | M 10 · B 12–13 | 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` | — | 3 → `__tests__/helpers/sourceOwnerFixtures.ts` |
| `scripts/helpers/ediel-cancellation-public-birth-wire.ts` | — | 4 → `__tests__/helpers/sourceOwnerFixtures.ts` · 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-completed-reading-clock-native.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/ediel-prospective-market-clock-native.ts` |
| `scripts/helpers/ediel-contract-original-copy-sql-fixture.mjs` | B 41–42,49 · F 24–25 · L 24 | — |
| `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` | M 19 · B 19 · I 28 · F 28 | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-decision-original-native-fixture.ts` | M 21 · B 21,64 · F 132 | — |
| `scripts/helpers/ediel-finance-copy-retention-native-fixture.ts` | P 11 · A 11 | 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 6 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/helpers/ediel-h-ack-send-diagnostic-native.ts` | — | 1 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-h-invalid306-native-assertions.ts` | — | 16 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-h-native-source-inspection.ts` | — | 2 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-h05h08-normal-switch-native-fixture.ts` | K 102 · P 146 · M 103,138,144 · B 383 · V 147,149–150,152–155,183,185,318 · G 150,160–161,190,197,317 · A 218 · F 364 · L 255,276,302,363 | 306 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 326 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/helpers/ediel-invoice-file-retention-native-fixture.ts` | L 17 | 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 5 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` |
| `scripts/helpers/ediel-invoice-file-retention-sql-fixture.mjs` | L 19 | — |
| `scripts/helpers/ediel-legal-source-stage-native-fixture.ts` | — | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-national-end-native-fixture.ts` | — | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 14 → `scripts/helpers/nationalRescissionNative.ts` |
| `scripts/helpers/ediel-native-permission-catalog.setup.ts` | K 13 | — |
| `scripts/helpers/ediel-network-registry-native-fixture.ts` | — | 4 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 6 → `scripts/helpers/ediel-legal-source-stage-native-fixture.ts` |
| `scripts/helpers/ediel-normal-switch-native-fixture.ts` | K 54 · P 141 · M 55,133,139 · B 416 · V 142,144–145,157–160,188,190,323 · G 145,165–166,195,202,322 · A 223 · F 381 · L 260,307,380 | 311 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 331 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/helpers/ediel-poa-contract-trigger-profile.native.ts` | F 26 | 7 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-process-retention-sql-fixture.mjs` | B 64 · F 29 · L 29,57 | — |
| `scripts/helpers/ediel-prospective-market-clock-native.ts` | F 28 | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-recreated-customer-owners-sql-fixture.mjs` | M 37 · L 39 | — |
| `scripts/helpers/ediel-regulated-supply-ground-native-fixture.ts` | M 12 · B 14–15 | 4 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-requested-change-native-fixture.ts` | — | 5 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 7 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `scripts/helpers/ediel-requested-customer-change-native-fixture.ts` | — | 5 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 6 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-transport-agent-native-fixture.ts` | V 15 | — |
| `scripts/helpers/ediel-z01-info-request-native-fixture.ts` | P 86 · I 124 | 36 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 39 → `scripts/helpers/ediel-z01-proof-observations-native.ts` · 41 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` |
| `scripts/helpers/ediel-z01-proof-observations-native.ts` | — | 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 10 → `scripts/helpers/ediel-z01-info-request-native-fixture.ts` |
| `scripts/helpers/ediel-z02-supplier-native-diagnostics.ts` | — | 3 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` |
| `scripts/helpers/ediel-z02-supplier-native-fixture.ts` | P 79 · I 96 | 34 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 35 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 40 → `scripts/helpers/ediel-z02-supplier-native-observations.ts` |
| `scripts/helpers/ediel-z02-supplier-native-observations.ts` | — | 8 → `scripts/helpers/ediel-network-registry-native-fixture.ts` · 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 10 → `scripts/helpers/ediel-z02-supplier-native-fixture.ts` |
| `scripts/helpers/ediel-z03-native-supply-observation.ts` | I 167 | 12 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/ediel-z04d-production-native-fixture.ts` | K 270 · M 425 · B 280,428 · A 334 · F 162,231,376 · L 185,230,382,409 | 7 → `__tests__/helpers/sourceOwnerFixtures.ts` · 13 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 193 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/helpers/ediel-z05-independent-end-native-fixture.ts` | F 226,298 · L 250,297 | 8 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 9 → `scripts/helpers/ediel-national-end-native-fixture.ts` · 10 → `__tests__/helpers/sourceOwnerFixtures.ts` · 203 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` |
| `scripts/helpers/ediel-z06f-reading-followup-native-fixture.ts` | — | 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 7 → `scripts/helpers/ediel-requested-change-native-fixture.ts` · 8 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 9 → `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` · 11 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/helpers/ediel-z06f-reading-followup-native-wire.ts` | — | 4 → `__tests__/helpers/structuralOwnerFixtures.ts` |
| `scripts/helpers/ediel-z09fg-composition-inputs-native-producer.ts` | K 82 · M 119 · B 123 · V 180,182–183,185–188,216,218,331 · G 183,193–194,223,230,330 · A 251 · F 141,364 · L 290,324,363 | 39 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 43 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 44 → `scripts/ediel-at-z09fg-supplier-composition-native.test.ts` |
| `scripts/helpers/ediel-z14v-current-native-fixture.ts` | — | 3 → `scripts/fixtures/ediel-service-evidence-native.ts` |
| `scripts/helpers/invoice-chain-native-fixture.ts` | — | 7 → `scripts/helpers/billing-normal-switch-native-fixture.ts` · 8 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 10 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/helpers/nationalRescissionNative.ts` | M 368 · B 174,356,368 | 8 → `scripts/helpers/ediel-z05-independent-end-native-fixture.ts` · 9 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 10 → `scripts/helpers/ediel-bilateral-prodat-profile-native-fixture.ts` |
| `scripts/helpers/newPrincipalNativeDatabase.ts` | — | 132 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/helpers/poa-ended-state-fixture.ts` | F 74,87 · L 74,87 | — |
| `scripts/helpers/renewNativeRequestedMethod.ts` | — | 5 → `scripts/helpers/ediel-bilateral-customer-native-fixture.ts` · 6 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/helpers/staff-write-native-fixture.ts` | M 12 · B 15 · T 17 | — |
| `scripts/helpers/syntheticCertificateTrust.ts` | — | 6 → `scripts/helpers/correctionContextNative.ts` |
| `scripts/helpers/utiltsConsumptionParties.ts` | V 52,167–168 | — |
| `scripts/import-companies-xml.mjs` | V 125 · G 111,150 · F 127,146 | — |
| `scripts/invoice-chain-native.test.ts` | K 489 · M 491 · B 490 · L 77,462 | 17 → `scripts/helpers/invoice-chain-native-fixture.ts` · 18 → `scripts/helpers/billing-normal-switch-native-fixture.ts` · 19 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 28 → `scripts/helpers/billing-settings-native.ts` |
| `scripts/lib/staff-external-identity-sql-fixture.cjs` | K 87,90 | — |
| `scripts/lib/staff-onboarding-sql-fixture.cjs` | K 33 | — |
| `scripts/lib/staging-customer-to-draft.mjs` | F 210 | 10 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` |
| `scripts/mobile-ops-fixtures.mjs` | V 61 · L 82–83 · T 57 | — |
| `scripts/one-off-offer-binding-native.test.ts` | K 48 · B 51 · L 80,98,144,179 | 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/operations-foundation-contract-lifecycle-v1-postflight.sql` | F 56 | — |
| `scripts/ops-api-native-reconciliation-assemble.py` | K 889 | — |
| `scripts/platform-mail-freeze-regression.sql` | P 18 | — |
| `scripts/poa-ended-state-native.test.ts` | F 89,92,132,178 · L 89,92,105,132,144,178 | 9 → `scripts/helpers/poa-ended-state-fixture.ts` |
| `scripts/portal-api-proofs-native.test.ts` | L 29,59,65,71,103 | — |
| `scripts/portal-claim-atomic-regression.sql` | F 36 | — |
| `scripts/post-apply-runtime-readiness-v4.sql` | F 87 | — |
| `scripts/power-of-attorney-expiry-regression.sql` | L 15 | — |
| `scripts/production-price-save-concurrency.test.ts` | — | 6 → `__tests__/helpers/newBusinessGateDatabase.ts` · 8 → `__tests__/helpers/signableContractFixture.ts` |
| `scripts/qualified-underlay-pricing-snapshot-sql-regression.mjs` | M 179 · V 179 · A 90 · I 167 · F 183,185,187,190,229,237 · L 91,121,133,172,183,227,229,232,237 | — |
| `scripts/r4456-concurrency.test.ts` | L 67,151,153,197 | 8 → `__tests__/helpers/registeredSupplyBasisFixture.ts` · 20 → `__tests__/helpers/productionActivationDatabase.ts` · 21 → `__tests__/helpers/newBusinessGateDatabase.ts` · 22 → `__tests__/helpers/responseStatusDatabase.ts` |
| `scripts/r4456-invoice-month-performance.sql` | M 28 · A 40 · L 34,36,55–56 | — |
| `scripts/r4456-invoice-month-performance.test.ts` | F 16 | 13 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `scripts/r4456-lock-order.cjs` | M 39 · F 41 · L 41,47 | — |
| `scripts/r4456-manual-underlay-volume.test.ts` | K 147 · M 145 · B 148 · F 17 · L 278 | 14 → `__tests__/helpers/billingUnderlayFixture.ts` |
| `scripts/r4456-new-principal-native.test.ts` | — | 64 → `scripts/helpers/newPrincipalNativeDatabase.ts` · 44 → `__tests__/helpers/newPrincipalPlatform.ts` |
| `scripts/r4456-ordinary-z03-native.test.ts` | I 11,15 · L 42,67 | 17 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/r4456-responses-any-company-status-native.test.ts` | P 42 · M 158 · B 159 · V 160–163 | 24 → `scripts/helpers/ediel-cancellation-prospective-source-2ea.ts` · 26 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 28 → `scripts/helpers/utiltsConsumptionParties.ts` |
| `scripts/reconcile-live-platform-schema-2026-08-03.sql` | F 91,132 | — |
| `scripts/spot-month-boundary-native.test.ts` | — | 9 → `scripts/helpers/invoice-chain-native-fixture.ts` · 10 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` |
| `scripts/sql/customer-portfolio/10_behaviour.sql` | P 7 · M 5–6 · F 14 · L 8,14 | — |
| `scripts/sql/customer-portfolio/20_phase2.sql` | F 7 · L 6–7 | — |
| `scripts/sql/customer-portfolio/30_perf_seed.sql` | F 20 · L 12,20 | — |
| `scripts/sql/ediel-contrl-lookup-fixture.sql` | V 5 | — |
| `scripts/sql/r4456-installation-fixture.sql` | L 25,27,36,39 | — |
| `scripts/sql/staff-native-role-catalog-fixture.sql` | K 4 | — |
| `scripts/staff-api-active-membership-regression.sql` | M 15,20,22,24 · F 22 | — |
| `scripts/staff-api-integration-auth-regression.sql` | V 22,126 · T 20,64,67,94,97,100,109,114,119,130,133,137,142 | — |
| `scripts/staff-api-synthetic-e2e.cjs` | M 63,65,128,130 · B 67,131 · T 71,118 | — |
| `scripts/staff-case-assignee-eligibility-regression.sql` | M 37,51,53,82 · B 70 · F 53 · T 40 | — |
| `scripts/staff-case-create-native.test.ts` | — | 2 → `scripts/helpers/staff-write-native-fixture.ts` |
| `scripts/staff-case-events-api-auth-regression.sql` | T 15,29 | — |
| `scripts/staff-case-write-native.test.ts` | M 125,132 · T 117,124 | 3 → `scripts/helpers/staff-write-native-fixture.ts` |
| `scripts/staff-customer-write-native.test.ts` | — | 2 → `scripts/helpers/staff-write-native-fixture.ts` |
| `scripts/staff-external-identity-binding-regression.sql` | P 137 · M 81–82,89–90 · T 32,112,115,124,127 | — |
| `scripts/staff-identity-provider-native.test.ts` | K 64 · B 65,67 | — |
| `scripts/staff-onboarding-acceptance-regression.sql` | M 94–95 · T 28,58,60,102 | — |
| `scripts/staff-user-actor-guard-regression.sql` | M 41,47,65–68,80 · F 80 · T 49 | — |
| `scripts/staff-user-client-concurrency-native.test.ts` | M 107,114 · T 118,137 | — |
| `scripts/staff-user-client-guard-regression.sql` | M 39,44 · T 46,64,70,78 | — |
| `scripts/staff-user-commands-regression.sql` | M 44,48,68 · B 144,157 · F 141 · T 52 | — |
| `scripts/staff-user-concurrency-native.test.ts` | M 108,116 · B 121 · T 123 | — |
| `scripts/staff-write-actor-guard-regression.sql` | M 28,39,41,70,75 · B 71,76,79,82 · F 41 · T 30,55,57,59,61,65,67 | — |
| `scripts/staging-c1-proof.scenario.test.ts` | F 44,66 | — |
| `scripts/staging-customer-to-draft.scenario.test.ts` | F 147–148 | 8 → `scripts/lib/staging-customer-to-draft.mjs` |
| `scripts/supply-deadline-runtime-repair-regression.mjs` | M 141 · V 184–185 · L 50,152,166,178,193,195 | — |
| `scripts/supply-end-source-followup-regression.sql` | L 36,53,66,76 | — |
| `scripts/supply-end-switch-away-regression.sql` | L 28 | — |
| `scripts/t4-approval-fixture-native.test.ts` | L 52 | 10 → `scripts/helpers/invoice-chain-native-fixture.ts` · 11 → `scripts/helpers/ediel-normal-switch-native-fixture.ts` · 12 → `scripts/helpers/ediel-customer-record-retention-native-fixture.ts` · 20 → `scripts/helpers/billing-settings-native.ts` |
| `scripts/tenantservice-identity-billing-regression.sql` | L 254 | — |
| `scripts/term-pricing-native.test.ts` | — | 8 → `scripts/helpers/invoice-chain-native-fixture.ts` · 9 → `scripts/helpers/billing-normal-switch-native-fixture.ts` |
| `scripts/verify-ediel-source-bound-ack-projection.mjs` | M 181,360–361,368 · F 368 | — |
| `scripts/verify-restore-archive-manifest.cjs` | F 148 | — |
