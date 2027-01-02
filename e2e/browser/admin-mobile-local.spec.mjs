import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const routes = [
  ['SUPPORT', '/admin/operations', 'Operations'],
  ['SUPPORT', '/admin/events', 'Händelser'],
  ['SUPPORT', '/admin/customers', 'Kundregister'],
  ['SUPPORT', '/admin/customers/intake', 'Registrera kund'],
  ['SUPPORT', '/admin/powers-of-attorney', 'Fullmakter'],
  ['SUPPORT', '/admin/website-applications', 'Kundansökningar från hemsida'],
  ['SUPPORT', '/admin/customer-cases', 'Support'],
  ['SUPPORT', '/admin/customer-info-requests', 'Uppgiftsbegäran och fullmakter'],
  ['SUPPORT', '/admin/facility-requests', 'Anläggningsuppgifter'],
  ['SUPPORT', '/admin/messages', 'Meddelanden'],
  ['COMPANY', '/admin/billing', 'Fakturor'],
  ['COMPANY', '/admin/contracts', 'Avtal, juridik och kundavtal'],
  ['COMPANY', '/admin/company-settings', 'Bolagsinställningar'],
  ['COMPANY', '/admin/billing/settings', 'Faktureringsinställningar'],
  ['COMPANY', '/admin/analytics/portfolio', 'Portföljöversikt'],
]

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', trace: 'off', video: 'off', screenshot: 'off' })
test.skip(process.env.GRIDEX_LOCAL_MOBILE !== '1', 'Kräver två lokala provkonton')

test.beforeEach(async ({ baseURL, context }) => {
  const local = new URL(baseURL)
  expect(local.hostname).toMatch(/^(127\.0\.0\.1|localhost)$/)
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === local.origin ? route.continue() : route.abort()
  })
})

async function login(page, role) {
  const email = process.env[`GRIDEX_LOCAL_${role}_EMAIL`]
  const password = process.env[`GRIDEX_LOCAL_${role}_PASSWORD`]
  if (!email || !password) throw Error('Lokalt provkonto saknas för ' + role)
  await page.goto('/login')
  await page.getByLabel('E-post').fill(email)
  await page.getByLabel('Lösenord').fill(password)
  await page.getByRole('button', { name: 'Logga in' }).click()
  await page.waitForURL(url => !url.pathname.startsWith('/login'))
}

for (const [role, path, title] of routes) {
  test('390 px ' + path, async ({ page }) => {
    await login(page, role)
    const start = Date.now()
    const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
    expect(response?.ok()).toBe(true)
    const main = page.locator('#admin-main')
    await expect(main.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(path)
    await expect(main.getByText(/GX-[A-Z0-9-]+/)).toHaveCount(0)
    const ms = Date.now() - start
    console.log(JSON.stringify({ event: 'gridex_mobile_heading', path, ms }))
    await expect(page.getByRole('main')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Hoppa till innehållet' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(main).toBeFocused()
    await page.keyboard.press('Tab')
    const focused = page.locator(':focus')
    await expect(focused).toBeInViewport()
    await expect(focused).toHaveAccessibleName(/\S/)
    expect(await focused.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none')).toBe(true)
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.map(v => [v.id, v.nodes.length])).toEqual([])
  })
}

test('Bolagsansvarig får veta varför plattformskonto krävs', async ({ page }) => {
  await login(page, 'COMPANY')
  await page.goto('/admin/platform/go-live')
  await expect(page).toHaveURL(/\/no-access\?konto=plattform$/)
  await expect(page.getByText(/administratör för hela plattformen/)).toBeVisible()
})
