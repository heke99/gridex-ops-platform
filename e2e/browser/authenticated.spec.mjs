import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { assertAuthenticatedPage } from '../helpers/authenticated-page-contract.mjs'
import { ABORTED_ERROR_TEXT, ignoredRequestEvidence, isAbortedRscPrefetch, isLoginActionRequest, isLoginActionResponse } from '../helpers/browser-failure-signals.mjs'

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
  // An aborted login server action is decided after login: it is accepted only
  // when its response carried a redirect that the page then followed.
  const abortedLoginActions = []
  let loginActionsSettled = false
  // The aborted stream is reported when the request ends, which can be well after
  // the page reached the redirect target; settle only once the login request ended.
  let markLoginRequestDone
  const loginRequestDone = new Promise((resolve) => { markLoginRequestDone = resolve })
  page.on('requestfinished', (request) => { if (isLoginActionRequest(request, baseUrl)) markLoginRequestDone() })
  page.on('requestfailed', (request) => {
    if (isAbortedRscPrefetch(request, baseUrl)) ignoredRequests.push(ignoredRequestEvidence(request))
    else if (!loginActionsSettled && isLoginActionRequest(request, baseUrl) && request.failure()?.errorText === ABORTED_ERROR_TEXT) abortedLoginActions.push(ignoredRequestEvidence(request))
    else browserFailures.push('request_failed')
    if (isLoginActionRequest(request, baseUrl)) markLoginRequestDone()
  })

  await page.goto('/login')
  await page.getByLabel('E-post').fill(email)
  await page.getByLabel('Lösenord').fill(password)
  // The login server action answers 200 with an x-action-redirect header and
  // then streams the target's RSC payload; the App Router may navigate to the
  // target and abort that remaining stream (net::ERR_ABORTED). The contract is
  // therefore: status 200, a same-origin redirect header, and the page reaching
  // that redirect target.
  const loginAction = page.waitForResponse((response) => isLoginActionResponse(response, baseUrl), { timeout: 30_000 })
    .catch((error) => new Error(`login server action response missing: ${error instanceof Error ? error.message : String(error)}`))
  await page.getByRole('button', { name: 'Logga in' }).click()
  const loginResponse = await loginAction
  if (loginResponse instanceof Error) throw loginResponse
  expect(loginResponse.status(), 'login server action status').toBe(200)
  const loginRedirect = (await loginResponse.allHeaders())['x-action-redirect'] ?? ''
  expect(loginRedirect, 'login server action redirect header').toMatch(/^\/(?!\/)[^;\s]*(;(push|replace))?$/)
  const loginTarget = new URL(loginRedirect.split(';')[0], baseUrl)
  expect(loginTarget.pathname.startsWith('/login'), 'login server action redirected back to /login').toBe(false)
  await page.waitForURL((url) => url.pathname === loginTarget.pathname, { timeout: 30_000 })
  let loginRequestTimer
  await Promise.race([
    loginRequestDone,
    new Promise((_, reject) => { loginRequestTimer = setTimeout(() => reject(new Error('login server action request did not end within 30s')), 30_000) }),
  ]).finally(() => clearTimeout(loginRequestTimer))
  expect(abortedLoginActions.length, 'at most one aborted login server action').toBeLessThanOrEqual(1)
  ignoredRequests.push(...abortedLoginActions.map((evidence) => ({ ...evidence, accepted_because: 'redirect_followed' })))
  // A login action abort reported after this point is an ordinary failure.
  loginActionsSettled = true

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
