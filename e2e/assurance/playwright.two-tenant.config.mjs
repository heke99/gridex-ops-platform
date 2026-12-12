// Manual-run config for the two-tenant cross-access assurance spec (ADM-06).
// Not wired into any workflow. See the header of two-tenant-cross-access.spec.mjs.
import { defineConfig, devices } from '@playwright/test'

const baseURL = String(process.env.TWO_TENANT_E2E_BASE_URL || '').trim().replace(/\/$/, '') || undefined

export default defineConfig({
  testDir: '.',
  testMatch: /two-tenant-cross-access\.spec\.mjs$/,
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['line']],
  outputDir: '../../e2e-artifacts/two-tenant-assurance-results',
  use: { baseURL, trace: 'retain-on-failure', navigationTimeout: 30_000, actionTimeout: 10_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
