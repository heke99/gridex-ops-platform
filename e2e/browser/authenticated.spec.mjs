import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { assertAuthenticatedPage } from '../helpers/authenticated-page-contract.mjs'
import { ignoredRequestEvidence, isAbortedRscPrefetch, isLoginActionRequest, isLoginActionResponse } from '../helpers/browser-failure-signals.mjs'

const baseUrl = String(process.env.GRIDEX_E2E_BROWSER_BASE_URL || '').trim()
const email = String(process.env.GRIDEX_E2E_BROWSER_EMAIL || '').trim()
const password = String(process.env.GRIDEX_E2E_BROWSER_PASSWORD || '')

async function attachAccessibilityEvidence(page, testInfo, label) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()

  await testInfo.attach(`${label}-axe.json`, {
    body: Buffer.from(JSON.stringify(results, null, 2)),
    contentType: 'application/json',
  })

  const blocking = results.violations.filter((violation) =>
    violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(blocking, `${label} has serious/critical automated accessibility violations`).toEqual([])
}

async function expectApplicationPage(page, route) {
  await assertAuthenticatedPage(page, { baseUrl, route })
}

test('staging user logs in and traverses dashboard, operations and customers', async ({ page }, testInfo) => {
  test.skip(
    !baseUrl || !email || !password,
    'Authenticated browser E2E requires GRIDEX_E2E_BROWSER_BASE_URL, GRIDEX_E2E_BROWSER_EMAIL and GRIDEX_E2E_BROWSER_PASSWORD.'
  )

  const browserFailures = []
  // RSC router prefetches aborted by the next navigation are not failures
  // (e2e/helpers/browser-failure-signals.mjs); they are kept as evidence.
  const ignoredRequests = []
  page.on('pageerror', () => browserFailures.push('pageerror'))
  page.on('console', (message) => { if (message.type() === 'error') browserFailures.push('console_error') })
  page.on('requestfailed', (request) => {
    if (isAbortedRscPrefetch(request, baseUrl)) ignoredRequests.push(ignoredRequestEvidence(request))
    else browserFailures.push('request_failed')
  })

  await page.goto('/login')
  await page.getByLabel('E-post').fill(email)
  await page.getByLabel('Lösenord').fill(password)
  // The login server action streams the redirect target's RSC payload after
  // its redirect header. Navigating on before that body is complete aborts the
  // action fetch, so the traversal waits for the action response to finish.
  const loginAction = page.waitForResponse((response) => isLoginActionResponse(response, baseUrl), { timeout: 30_000 })
    .catch((error) => new Error(`login server action response missing: ${error instanceof Error ? error.message : String(error)}`))
  // finished() resolves null on success and never settles on failure, so the
  // failure wait is registered before the click and ends the race explicitly.
  const loginFailure = page.waitForEvent('requestfailed', { predicate: (request) => isLoginActionRequest(request, baseUrl), timeout: 60_000 })
    .then((request) => new Error(`login server action request failed: ${request.failure()?.errorText ?? 'unknown'}`))
    .catch((error) => new Error(`login server action did not complete: ${error instanceof Error ? error.message : String(error)}`))
  await page.getByRole('button', { name: 'Logga in' }).click()
  const loginResponse = await Promise.race([loginAction, loginFailure])
  if (loginResponse instanceof Error) throw loginResponse
  expect(loginResponse.status(), 'login server action status').toBe(200)
  const loginBody = await Promise.race([loginResponse.finished(), loginFailure])
  expect(loginBody, 'login server action response did not complete').toBeNull()

  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
  await expectApplicationPage(page, '/dashboard')

  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    /Gridex Platform Operations|Välkommen till/
  )
  await attachAccessibilityEvidence(page, testInfo, 'authenticated-dashboard')

  await expectApplicationPage(page, '/admin/operations')

  await expectApplicationPage(page, '/admin/customers')

  await testInfo.attach('ignored-aborted-rsc-prefetches.json', {
    body: Buffer.from(JSON.stringify(ignoredRequests, null, 2)),
    contentType: 'application/json',
  })
  expect(browserFailures, 'Browser errors or failed requests occurred during authenticated traversal').toEqual([])
})
