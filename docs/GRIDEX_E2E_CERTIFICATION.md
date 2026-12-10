# Gridex E2E production certificate

The Gridex E2E suite is a release certificate for the complete OPS platform. It must validate code, database migrations, tenant isolation, public/internal API boundaries and the end-to-end electricity business chain instead of treating HTTP success alone as proof.

## Runner modes

- `smoke`: fast release guard on pull requests. Includes whole-project surface inventory, migrations, tenancy, intake, EDIEL, metering, billing, portal/API, RBAC and typecheck.
- `full` runs the smoke checks and adds static database runtime-readiness and local migration checksum integrity (native schema and applied-ledger parity are not checked here), contracts, legal and power of attorney, facility workflows, EDIEL ACK and message guards, automation, communications, OpenAPI compatibility and runtime parity, lint, unit and integration tests, dependency audit and a production build.
- `runtime`: mutating fresh-tenant staging journey. Requires explicit staging opt-ins and uses lifecycle tombstones instead of hard deleting operational history.
- `real`: read-only persistent real-test-customer graph check using protected GitHub staging secrets. It refuses production and refuses outbound traffic.
- `all` on the local CLI combines the checks from `full`, `runtime` and `real`. The staging checks require their environment and fixture configuration.

## GitHub Actions jobs and evidence

The **Gridex full E2E** workflow chooses jobs by event and, for manual runs, by the selected mode. [Workflow definition](../.github/workflows/full-e2e.yml)

| Trigger | Selected mode | Eligible jobs |
| --- | --- | --- |
| Manual | `smoke` | `smoke` |
| Manual | `full` | `full` |
| Manual | `runtime` | `runtime-staging` |
| Manual | `real` | `real-customer-staging` |
| Manual | `all` | `full`, `runtime-staging`, `real-customer-staging`, `manual-all-evidence` |
| Pull request | — | `smoke`, `coverage`, `pr-certificate` |
| Push to `main` | — | `coverage`, `full` |
| Schedule | — | `full`, `runtime-staging`, `real-customer-staging`, `nightly-release-certificate` |

The `smoke` and `full` jobs both run the executable PROJECT_E2E P0 contract before the runner. V8 coverage runs only on pull requests and pushes to `main`. It runs Vitest V8 coverage, records the Ediel document integrity separately and enforces the coverage ratchet against `config/coverage-baseline.json`. Manual and scheduled runs have no coverage job.

The `manual-all-evidence` job checks the three job outcomes and the current-attempt execution receipts against the producer and consumer repository and ID, event commit, checkout tree, attempt and file hashes. `MANUAL_GATES_PASSED` applies to those three jobs only. The receipt's `separateEvidenceRequired` list names `smoke`, `coverage`, `pr-certificate`, `nightly-release-certificate` and `staging-quality-certificate`, whose evidence must be collected separately on the release candidate. Its `full` runner includes the smoke checks. The standalone smoke job, V8 coverage and each release certificate have their own job results and artifacts under the conditions above. `staging-quality-certificate` belongs to the separate **Gridex browser and quality E2E** workflow, described below.

### Release certificate conditions

- `pr-certificate` runs after `smoke` and `coverage`, also when either failed. It first waits for the latest `ops-hardening.yml` run on the exact PR head and requires that run to succeed. If that wait fails, the certificate is not produced and `gridex-pr-native-gate-failure-<run-id>` records the reason. Otherwise the verdict is `GREEN` only when `smoke` and `coverage` both concluded `success`.
- `nightly-release-certificate` runs on the schedule after `full`, `runtime-staging` and `real-customer-staging`, also when one failed. The verdict is `GREEN` only when all three concluded `success`. It reuses the latest PR or push coverage on the same commit and never starts its own coverage run.
- Push to `main` runs `coverage` and `full` but produces no release certificate.
- Both certificates embed `edielReleaseEvidence`. Its `fullCardVerification` is separate code evidence and does not change the certificate verdict. It never claims formal Ediel approval, live transport or formal TGT.

| Job | Uploaded artifact |
| --- | --- |
| `smoke` | `gridex-e2e-smoke-<run-id>` |
| `coverage` | `gridex-coverage-<run-id>` |
| `pr-certificate` | `gridex-pr-release-certificate-<run-id>` |
| `full` | `gridex-e2e-full-<run-id>` |
| `runtime-staging` | `gridex-e2e-runtime-<run-id>` |
| `real-customer-staging` | `gridex-e2e-real-customer-<run-id>` |
| `pr-certificate` (only when the native gate fails) | `gridex-pr-native-gate-failure-<run-id>` |
| `nightly-release-certificate` | `gridex-nightly-release-certificate-<run-id>-<run-attempt>` |
| `manual-all-evidence` | `gridex-manual-all-run-evidence-<run-id>-<run-attempt>` |

`gridex-pr-release-certificate-<run-id>` is uploaded only when the certificate step succeeded or failed after writing its JSON file.

For scheduled runs and manual `all`, the three producer artifact names shown above append `-<run-attempt>`. Both consumers request those exact names for the current attempt. GitHub’s **Re-run failed jobs** can leave a previously successful producer in an earlier attempt. Its receipt remains unqualified in the new attempt, even if the producer still shows a successful job conclusion. Use **Re-run all jobs** to obtain three current receipts.

### Staging E2E

The **Gridex browser and quality E2E** workflow runs `browser-staging`, `k6-staging-load` and `zap-staging-baseline` against the staging preview. It runs them on the nightly schedule `47 3 * * *`, on manual runs with mode `staging` or `all`, and on a same-repository pull request when the `staging-e2e-approved` label is added. It does not run them on a push to `main`. Its `staging-quality-certificate` job is `GREEN` only when all three jobs concluded `success` and reported the same serving commit, preview deployment, run and attempt as the checkout. It uploads `gridex-staging-quality-certificate-<run-id>`. [Workflow definition](../.github/workflows/browser-quality-e2e.yml)

The `k6-staging-soak` job in the same `browser-quality-e2e.yml` file is a separate, longer public-route soak (`e2e/k6/platform-soak.js`, default 15 minutes, timeout 30 minutes). It runs on the weekly schedule `17 4 * * 0` (Sunday 04:17 UTC), on manual runs with mode `soak` or `all`, and on a same-repository pull request when the `staging-e2e-approved` label is added. It uses no staging credential and no protected environment, and it is not one of the jobs `staging-quality-certificate` depends on, so a soak result does not change that certificate. It uploads `gridex-k6-soak-<run-id>`.

Collect the job conclusions and artifacts required for the release on the same candidate commit. For each runner artifact, match the checked-out commit and tree in `gridex-executed-evidence.json` and verify its report. Check the applicable release certificate alongside the runner evidence. Record each skipped job or missing artifact as an open evidence item.

## Whole-project coverage gate

`scripts/gridex-whole-project-e2e-coverage.cjs` inventories the repository on every smoke run. It fails closed when:

- an API route appears under an unclassified top-level `app/api` namespace;
- database migrations disappear or duplicate filenames are introduced;
- the E2E orchestrator loses a required domain gate;
- the orchestrator references a missing package script or node test file when detected;
- a critical changed API namespace is not classified.

The gate emits `e2e-artifacts/gridex-whole-project-coverage.json` with route, migration and critical-diff inventory. New critical surfaces must therefore be classified before a release can become green.

## Persistent real test customer

`scripts/gridex-real-customer-e2e.mjs` uses a real authorized staging test customer without storing PII or fixture identifiers in Git. Required GitHub secrets:

- `GRIDEX_E2E_SUPABASE_URL`
- `GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY`
- `GRIDEX_E2E_REAL_COMPANY_ID`
- `GRIDEX_E2E_REAL_CUSTOMER_ID`

Optional protected fixture secrets strengthen reverse-link verification:

- `GRIDEX_E2E_REAL_SITE_ID`
- `GRIDEX_E2E_REAL_CONTRACT_ID`
- `GRIDEX_E2E_REAL_CUSTOMER_NUMBER`

Repository variables:

- `GRIDEX_E2E_STAGING_PROJECT_REF`: the approved isolated project ref. The Supabase URL must match its hosted HTTPS origin. The production project is refused before any database request.

- `GRIDEX_E2E_REAL_REQUIRE_LEGAL`: set `NO` only while the fixture is intentionally before legal completion. Default behavior requires legal acceptances and a power of attorney.
- `GRIDEX_E2E_REAL_REQUIRE_BILLING`: set `YES` once the persistent fixture is expected to have billing underlays and invoices.

The real-customer certificate is deliberately read-only. It checks customer -> site/contract/legal/billing links and their tenant/customer back-references. Artifacts store only counts and SHA-256 fingerprints of protected IDs. Raw rows are never serialized.

## Outbound safety

Real-customer E2E sets `GRIDEX_E2E_ALLOW_OUTBOUND=NO` and the script refuses to start if outbound is enabled. Real EDIEL/email dispatch must be tested only through a separately authorized controlled integration exercise; it is never implicit in routine CI.

## Failure classification

The main runner classifies failed gates as:

- `stale_regression_or_uncovered_surface`
- `database_or_migration_drift`
- `environment_or_external_dependency`
- `code_or_workflow_defect`

The classification is evidence for triage; it never converts a failed gate into a pass.

## Release rule

Gridex is not considered production-certified because one request returned `200`. A release from `main` is green only when the relevant static/full gates pass, tenant/database boundaries remain correct, and staging E2E passes on the same candidate commit: `runtime-staging`, `real-customer-staging` and `staging-quality-certificate`. Staging E2E is a release gate alongside full E2E, not an optional extra. `runtime-staging` and `real-customer-staging` (both in `full-e2e.yml`) run in the protected `staging-e2e` environment, as do `browser-staging` and `k6-staging-load` in `browser-quality-e2e.yml`. Missing staging configuration or fixture secrets fail the job.
