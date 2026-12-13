// Config for the two-tenant cross-access assurance spec (ADM-06), used by the
// manual workflow .github/workflows/two-tenant-staging-e2e.yml and by hand runs.
// See the header of two-tenant-cross-access.spec.mjs. The JSON report is read by
// the workflow to fail a run with zero executed or any skipped tests.
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const baseURL = String(process.env.TWO_TENANT_E2E_BASE_URL || '').trim().replace(/\/$/, '') || undefined
const jsonReport = fileURLToPath(new URL('../../e2e-artifacts/two-tenant-assurance-report.json', import.meta.url))

export default defineConfig({
  testDir: '.',
  testMatch: /two-tenant-cross-access\.spec\.mjs$/,
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['line'], ['json', { outputFile: jsonReport }]],
  outputDir: '../../e2e-artifacts/two-tenant-assurance-results',
  use: { baseURL, trace: 'retain-on-failure', navigationTimeout: 30_000, actionTimeout: 10_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
