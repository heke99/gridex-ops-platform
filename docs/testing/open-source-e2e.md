# Gridex open-source E2E layer

Gridex keeps the existing domain/regression certificate as the source of truth for business logic. This layer adds the missing external test engines instead of duplicating that logic.

## Tools

- **Playwright 1.60.0**: real Chromium navigation, form interaction, traces, screenshots and videos on failure.
- **@axe-core/playwright 4.11.3**: automated WCAG A/AA checks inside the real browser flow.
- **Grafana k6 2.1.0**: low-volume staging performance smoke with explicit error-rate and latency thresholds.
- **OWASP ZAP baseline action 0.15.0**: passive staging DAST baseline with blocking failure handling (`fail_action: true`). The staging certificate requires this job to execute and pass.

Versions are pinned by `scripts/install-browser-e2e-tooling.sh` and `.github/workflows/browser-quality-e2e.yml`. `scripts/gridex-open-source-e2e-tooling-regression.cjs` fails if this wiring disappears or drifts.

## CI modes

`browser-public` runs on pull requests and pushes to `main`. It starts the local Next.js application and verifies the public landing/login flow plus serious/critical WCAG violations.

Nightly/manual staging runs target the Vercel `staging` custom environment (`vars.GRIDEX_E2E_STAGING_BASE_URL`, default `https://gridex-ops-platform-env-staging-div3rsa.vercel.app`) and hold no long-lived login or API key. Jobs that need credentials run in the `staging-e2e` GitHub environment and use its secrets (`GRIDEX_E2E_SUPABASE_URL`, `GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY`, `GRIDEX_E2E_STAGING_PROJECT_REF`, `GRIDEX_E2E_REAL_COMPANY_ID`, `GRIDEX_E2E_ACTOR_USER_ID`) with `scripts/gridex-staging-e2e-ephemeral-auth.cjs`:

- `browser-staging` provisions a confirmed random `e2e-<run>-<attempt>-<hex>@example.invalid` user with a random password and the read-only `executive_readonly` role in the configured TEST company, exported masked as `GRIDEX_E2E_BROWSER_EMAIL` / `GRIDEX_E2E_BROWSER_PASSWORD`.
- `k6-staging-load` provisions, in the TEST company named by the non-secret repository variable `vars.GRIDEX_E2E_K6_COMPANY_ID` (defaulting in the workflow to the staging TEST tenant `896941b8-4495-45d2-a743-b50e79490ee5`, which has `api_sales` ready; the script itself falls back to `GRIDEX_E2E_REAL_COMPANY_ID` when the value is empty), a non-primary `tenant_website` API key (`integration_context.read`, `website_contracts.read`) through the canonical receipt → `launch_ready` trigger, exported masked as `GRIDEX_E2E_K6_BEARER_TOKEN`. The trigger requires the company to have `api_sales` ready and at least one published website contract, and fails with its database code otherwise. When no website contract is published yet, provisioning publishes one as a stable fixture (never removed per run) through the admin contract RPCs only: an internally published contract, or else the company's E2E-named draft via `gridex_publish_internal_contract_version`, is published to the website with `gridex_publish_contract_channel`. A refused readiness gate fails the job with its blocker codes. The key expires on its own after six hours.
- An `if: always()` step revokes the key and deletes the user, its membership and role. Cleanup only touches resources carrying this run's `gridex_e2e_ephemeral_run` marker.

The served revision is proven in `served-alias` mode of `scripts/gridex-staging-preview-identity.cjs`: the deployment id stamped on the alias's asset URLs (`?dpl=dpl_...`) is read before and after the release manifest, and the manifest `build_commit` must equal the tested checkout. A staging alias that serves another revision (for example a branch dispatch while staging serves `main`) fails the job with both revisions named.

The staging browser test logs in through the actual UI and traverses dashboard, operations and customers. k6 and ZAP use the same staging base URL. Both scheduled and manually requested staging runs fail their configuration guards when required secrets are unavailable or per-run provisioning fails. The staging certificate is RED if a required browser, k6 or ZAP job does not execute and pass; an absent staging environment is not a passing test.

Provision and qualify the isolated staging application, database and bounded test identities before running the staging matrix. A production deployment or an older preview is not an implicit staging fallback. Normal pull-request/main public-browser checks remain a separate CI mode.

## Local browser run

```bash
npm ci
bash scripts/install-browser-e2e-tooling.sh
npx playwright test e2e/browser/public.spec.mjs --config=playwright.config.mjs
```

For authenticated staging:

```bash
export GRIDEX_E2E_BROWSER_BASE_URL='https://staging.example.com'
export GRIDEX_E2E_BROWSER_EMAIL='e2e-user@example.com'
export GRIDEX_E2E_BROWSER_PASSWORD='...'
npx playwright test --config=playwright.config.mjs
```

Do not use a production account or production URL for mutating E2E. The authenticated browser suite is intended for an isolated staging account only.
