import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const baseUrl = new URL('http://127.0.0.1:3100')
const endpoint = new URL('/api/internal/billing/period-locks?billing_month=2026-11', baseUrl)
const email = 'gridex-billing-e2e-46429089251@example.invalid'
const password = process.env.GRIDEX_SYNTHETIC_OPERATOR_PASSWORD
const stageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!password || stageUrl !== 'https://pqzxwhesganzwyhfmswt.supabase.co') {
  throw new Error('Missing ephemeral staging-only configuration')
}

const require = createRequire(resolve('package.json'))
const { chromium } = require('@playwright/test')
const browserEnv = { ...process.env }
delete browserEnv.GRIDEX_SYNTHETIC_OPERATOR_PASSWORD
delete browserEnv.SUPABASE_SERVICE_ROLE_KEY
const browser = await chromium.launch({ env: browserEnv })
let step = 'anonymous request'
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === baseUrl.origin ? route.continue() : route.abort()
  })
  const anon = await page.request.get(endpoint.href, { maxRedirects: 0 })
  if (anon.status() !== 401) throw new Error('Unexpected response')
  step = 'normal password sign-in'
  const login = new URL('/login', baseUrl)
  login.searchParams.set('next', endpoint.pathname + endpoint.search)
  await page.goto(login.href)
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.locator('button[type=submit]').click()
  await page.waitForURL(endpoint.href, { timeout: 30000 })
  step = 'authorized billing-period read'
  const response = await page.request.get(endpoint.href, { maxRedirects: 0 })
  if (response.status() !== 200) throw new Error('Unexpected response')
  const { data } = await response.json()
  if (data?.billingMonth !== '2026-11' || typeof data.isLocked !== 'boolean') throw new Error('Unexpected response shape')
  console.log('Anonymous access refused; synthetic account signed in and read its billing period.')
} catch {
  console.error('Staging browser probe failed during ' + step)
  process.exitCode = 1
} finally {
  await browser.close()
}
