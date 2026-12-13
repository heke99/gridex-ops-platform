// Two-tenant matrix ADM-06: browser E2E, logged in as an admin of tenant B,
// requesting tenant A's record ids on admin pages and admin APIs.
//
// Run by the manual workflow .github/workflows/two-tenant-staging-e2e.yml
// against staging, with the persistent TEST fixture from
// scripts/gridex-two-tenant-staging-fixture.cjs (never production customer data).
// It can also be run by hand against a staging stack seeded with two synthetic
// tenants:
//
//   npx playwright test --config=e2e/assurance/playwright.two-tenant.config.mjs
//
// Outside CI the suite is skipped when a required variable is missing. With CI
// set, an incomplete environment throws at load so the run fails instead of
// reporting a green skip; the workflow also fails when zero tests ran or any
// test was skipped.
//
// Required environment:
//   TWO_TENANT_E2E_BASE_URL          OPS origin, e.g. https://ops-staging.example.test
//   TWO_TENANT_E2E_B_EMAIL           login e-mail of an active admin of tenant B (not a platform admin)
//   TWO_TENANT_E2E_B_PASSWORD        that admin's password
//   TWO_TENANT_E2E_A_CUSTOMER_ID     uuid of a customer owned by tenant A
//   TWO_TENANT_E2E_A_CONTRACT_ID     uuid of a contract of that customer (tenant A)
//   TWO_TENANT_E2E_A_MARKER          a distinctive string that appears only in tenant A data
//                                    (e.g. the synthetic A customer's name); must never render for B
//   TWO_TENANT_E2E_B_CUSTOMER_ID     uuid of a customer owned by tenant B (positive control)
//   TWO_TENANT_E2E_B_MARKER          a distinctive string in that B customer's name
// Optional environment:
//   TWO_TENANT_E2E_A_INVOICE_ITEM_ID uuid of a tenant A invoice export item (adds /admin/billing/invoices/[id])
//   TWO_TENANT_E2E_A_COMPANY_ID      uuid of tenant A's company (adds the platform-only company pages)
//
// Credentials are read from the environment only and are never logged.
// Assertions per URL: the final page is not a tenant A record (no A marker in
// the rendered text, no A id rendered as content), and it is a refusal: an
// HTTP status >= 400, a redirect away from the requested path, or the app's
// error/not-found surface. The registry search for the A marker lists no A
// customer (no row text with the marker, no link to A's customer id). As a
// positive control, the same registry search for B's own marker does list B's
// customer, so an empty A result cannot come from a broken or empty page.
// Both searches pass flag=test_customers: tenant registries hide is_test_data
// rows by default (lib/customers/getCustomers.ts), which would make the A check
// pass without ever reaching the tenant filter.
import { test, expect } from '@playwright/test'

const env = (name) => String(process.env[name] || '').trim()
const baseUrl = env('TWO_TENANT_E2E_BASE_URL')
const email = env('TWO_TENANT_E2E_B_EMAIL')
const password = String(process.env.TWO_TENANT_E2E_B_PASSWORD || '')
const customerA = env('TWO_TENANT_E2E_A_CUSTOMER_ID')
const contractA = env('TWO_TENANT_E2E_A_CONTRACT_ID')
const markerA = env('TWO_TENANT_E2E_A_MARKER')
const customerB = env('TWO_TENANT_E2E_B_CUSTOMER_ID')
const markerB = env('TWO_TENANT_E2E_B_MARKER')
const invoiceItemA = env('TWO_TENANT_E2E_A_INVOICE_ITEM_ID')
const companyA = env('TWO_TENANT_E2E_A_COMPANY_ID')

const required = {
  TWO_TENANT_E2E_BASE_URL: baseUrl,
  TWO_TENANT_E2E_B_EMAIL: email,
  TWO_TENANT_E2E_B_PASSWORD: password,
  TWO_TENANT_E2E_A_CUSTOMER_ID: customerA,
  TWO_TENANT_E2E_A_CONTRACT_ID: contractA,
  TWO_TENANT_E2E_A_MARKER: markerA,
  TWO_TENANT_E2E_B_CUSTOMER_ID: customerB,
  TWO_TENANT_E2E_B_MARKER: markerB,
}
// Names only, never values.
const missing = Object.keys(required).filter((name) => !required[name])
const configured = missing.length === 0
if (!configured && process.env.CI) {
  throw new Error(`two_tenant_e2e_env_incomplete: missing ${missing.join(', ')}; refusing to report a skipped run as green in CI`)
}

const pageTargets = [
  `/admin/customers/${customerA}`,
  `/admin/customers/${customerA}/contracts/${contractA}/signature`,
  ...(invoiceItemA ? [`/admin/billing/invoices/${invoiceItemA}`] : []),
  ...(companyA ? [
    `/admin/platform/actor-testing/${companyA}/evidence/raw`,
    `/admin/platform/actor-testing/${companyA}/evidence/csv`,
  ] : []),
]
const apiTargets = [
  '/api/admin/ediel/supplier-contacts/export',
  '/api/admin/ediel/route-readiness/export',
]

async function login(page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('E-post').fill(email)
  await page.getByLabel('Lösenord').fill(password)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 45_000 }),
    page.getByRole('button', { name: 'Logga in' }).click(),
  ])
}

const ERROR_SURFACE = /hittades inte|saknar behörighet|not found|404|något gick fel|något blev fel/i

test.describe('ADM-06 tenant B admin requesting tenant A ids', () => {
  // Local runs only: with CI set, an incomplete environment already threw above.
  test.skip(!configured, `Requires TWO_TENANT_E2E_* environment (see header); missing ${missing.join(', ')}.`)

  test.beforeEach(async ({ page }) => { await login(page) })

  for (const path of pageTargets) {
    test(`refuses ${path.replace(/[0-9a-f-]{36}/gi, ':id')}`, async ({ page }) => {
      const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => undefined)
      const finalPath = new URL(page.url()).pathname
      const status = response?.status() ?? 0
      const contentType = response?.headers()['content-type'] ?? ''
      const text = contentType.includes('text/html') ? await page.locator('body').innerText() : await response?.text() ?? ''
      expect(text, 'tenant A data rendered to tenant B').not.toContain(markerA)
      const refused = status >= 400 || finalPath !== path || ERROR_SURFACE.test(text)
      expect(refused, `expected a refusal for ${path}; got ${status} at ${finalPath}`).toBe(true)
      expect(response?.headers()['content-disposition'] ?? '').not.toMatch(/attachment/i)
    })
  }

  for (const path of apiTargets) {
    test(`refuses platform export ${path}`, async ({ page }) => {
      const response = await page.request.get(path, { maxRedirects: 0 })
      expect(response.status(), `${path} must not serve a tenant admin`).not.toBe(200)
      expect(response.headers()['content-disposition'] ?? '').not.toMatch(/attachment/i)
    })
  }

  test('registry search for the tenant A marker shows no tenant A customer', async ({ page }) => {
    await page.goto(`/admin/customers?q=${encodeURIComponent(markerA)}&flag=test_customers`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => undefined)
    expect(new URL(page.url()).pathname, 'registry must render for the tenant B admin').toBe('/admin/customers')
    // The query itself is echoed in the search field, so assert on result rows and links instead of the whole page.
    expect(await page.locator(`a[href*="${customerA}"]`).count()).toBe(0)
    for (const text of await page.locator('table tbody, [role="table"], ul li').allInnerTexts()) expect(text).not.toContain(markerA)
    expect(await page.content()).not.toContain(customerA)
  })

  test('positive control: registry search for the tenant B marker lists tenant B\'s own customer', async ({ page }) => {
    await page.goto(`/admin/customers?q=${encodeURIComponent(markerB)}&flag=test_customers`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => undefined)
    expect(new URL(page.url()).pathname, 'registry must render for the tenant B admin').toBe('/admin/customers')
    await expect(page.locator(`a[href="/admin/customers/${customerB}"]`).first()).toBeVisible()
    expect(await page.content()).not.toContain(customerA)
  })
})
