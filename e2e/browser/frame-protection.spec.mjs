import { createServer } from 'node:http'
import { test, expect } from '@playwright/test'

// Clickjacking: every page (OPS, portal, login and the public landing page) must
// refuse to render inside a frame of another origin (CSP frame-ancestors 'none' +
// X-Frame-Options: DENY), while a normal top-level visit to /login keeps working. The attacker page is a local
// HTTP server on another port (another origin, same loopback host), so the check
// runs offline and Chromium's local network rules do not interfere.

let attacker
let attackerOrigin

test.beforeAll(async () => {
  attacker = createServer((request, response) => {
    const target = new URL(request.url, 'http://attacker').searchParams.get('target') ?? ''
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html><html><body><p id="attacker">attacker</p><iframe id="victim" src="${encodeURI(target)}" width="800" height="600"></iframe></body></html>`)
  })
  await new Promise((resolve) => attacker.listen(0, '127.0.0.1', resolve))
  attackerOrigin = `http://127.0.0.1:${attacker.address().port}`
})

test.afterAll(async () => {
  await new Promise((resolve) => attacker.close(resolve))
})

// 'blocked' when Chromium replaced the child frame with its error document,
// 'rendered' when the framed page's markup is present.
async function childFrameState(page) {
  const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
  if (!frame) return 'missing'
  const url = frame.url()
  if (url.startsWith('chrome-error://')) return 'blocked'
  if (!url.startsWith('http')) return `pending:${url}`
  const headings = await frame.locator('h1, h2').count().catch(() => 0)
  return headings > 0 ? 'rendered' : `empty:${url}`
}

async function embed(page, baseURL, target) {
  expect(attackerOrigin).not.toBe(new URL(baseURL).origin)
  const framed = new URL(target, baseURL).toString()
  await page.goto(`${attackerOrigin}/?target=${encodeURIComponent(framed)}`)
  await expect(page.locator('#attacker')).toBeVisible()
}

test('login page loads normally and sends the frame protection headers', async ({ page }) => {
  const response = await page.goto('/login')
  expect(response, 'login did not return a navigation response').not.toBeNull()
  expect(response.status()).toBeLessThan(500)
  const headers = response.headers()
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(headers['x-frame-options']).toBe('DENY')
  expect(headers['x-content-type-options']).toBe('nosniff')
  await expect(page.getByLabel('E-post')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Logga in' })).toBeEnabled()
})

// Control: a public OpenAPI document (intentionally frameable: no
// X-Frame-Options and frame-ancestors *, lib/security/securityHeaders.ts) does
// render in the same cross-origin frame, so 'blocked' below is caused by the
// page headers, not by the network.
test('control: a public API document can be framed from the attacker origin', async ({ page, baseURL }) => {
  await embed(page, baseURL, '/api/v1/openapi/website-integration-v1.json')
  await expect.poll(async () => {
    const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
    if (!frame || !frame.url().startsWith('http')) return 'not-loaded'
    const text = await frame.locator('body').innerText().catch(() => '')
    return text.includes('"openapi"') ? 'rendered' : 'empty'
  }, { timeout: 30_000 }).toBe('rendered')
})

for (const target of ['/', '/login', '/portal', '/admin']) {
  test(`${target} is not rendered inside an iframe of another origin`, async ({ page, baseURL }) => {
    await embed(page, baseURL, target)
    await expect.poll(() => childFrameState(page), { timeout: 30_000 }).toBe('blocked')
  })
}
