import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

const env = process.env
const enabled = env.GRIDEX_MOVE_LOCAL_E2E === '1'
test.skip(!enabled, 'Kräver en isolerad lokal databas med syntetiska kunder.')
test.describe.configure({ retries: 0, timeout: 90_000 })
test.use({ timezoneId: 'Europe/Stockholm', trace: 'off', video: 'off', screenshot: 'off' })

let fixture
test.beforeAll(() => {
  expect(env.GRIDEX_E2E_BROWSER_BASE_URL || '').toBe('')
  expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321')
  expect(env.GRIDEX_MOVE_LOCAL_PASSWORD).toBeTruthy()
  fixture = JSON.parse(readFileSync(env.GRIDEX_MOVE_FIXTURE_PATH, 'utf8'))
  expect(fixture.isolatedNoDelivery).toBe(true)
  expect(fixture.email).toMatch(/@example\.invalid$/)
  const ids = ['moveIn', 'moveOut', 'estate', 'cancel'].map(key => fixture[key])
  expect(new Set(ids).size).toBe(4)
  for (const id of ids) expect(id).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
})

const panel = page => page.getByRole('region', { name: 'Kundflytt' })
const customerUrl = id => `/admin/customers/${id}?tab=profile#profile`
const button = (page, name) => panel(page).getByRole('button', { name, exact: true })
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())

test.beforeEach(async ({ page, baseURL }) => {
  expect(baseURL).toBe('http://127.0.0.1:3000')
  await page.context().route('**/*', route => {
    const { origin } = new URL(route.request().url())
    return [baseURL, env.NEXT_PUBLIC_SUPABASE_URL].includes(origin) ? route.continue() : route.abort()
  })
  await page.goto('/login')
  await page.getByLabel('E-post').fill(fixture.email)
  await page.getByLabel('Lösenord').fill(env.GRIDEX_MOVE_LOCAL_PASSWORD)
  await page.getByRole('button', { name: 'Logga in' }).click()
  await page.waitForURL(url => !url.pathname.startsWith('/login'))
})

test('Inflytt visas på rätt kund efter omladdning', async ({ page }) => {
  const name = 'Syntetiska testgatan 131'
  await page.goto(customerUrl(fixture.moveIn))
  await button(page, 'Ny inflytt').click()
  await panel(page).getByLabel('Inflyttningsdatum').fill(today())
  await panel(page).getByLabel('Gatuadress').fill(name)
  await panel(page).getByLabel('Postnummer').fill('123 45')
  await panel(page).getByLabel('Ort').fill('Örebro')
  await button(page, 'Registrera inflytt').click()
  await expect(panel(page).getByRole('status')).toContainText('Inflytten är registrerad')
  await page.goto(`/admin/customers/${fixture.moveIn}?tab=sites`)
  await page.reload()
  const site = page.getByRole('region', { name: 'Kundens anläggningar', exact: true })
    .getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await expect(site).toHaveCount(1)
  await expect(site).toContainText('Inflytt planerad')
  await expect(site).toContainText(today())
})

test('Fel datum avslutar inte kunden. Giltigt datum ger bara ett avslut', async ({ page }) => {
  await page.goto(customerUrl(fixture.moveOut))
  await button(page, 'Ny utflytt').click()
  const date = panel(page).getByLabel('Utflyttningsdatum')
  await date.fill('2999-01-01')
  await panel(page).getByLabel('Skriv AVSLUTA').fill('AVSLUTA')
  await button(page, 'Registrera utflytt').click()
  await expect(panel(page).getByRole('alert')).toContainText('Kunden har inte avslutats')
  await page.reload()
  await button(page, 'Ny utflytt').click()
  await date.fill(today())
  await panel(page).getByLabel('Skriv AVSLUTA').fill('AVSLUTA')
  await button(page, 'Registrera utflytt').click()
  await expect(panel(page).getByRole('status')).toContainText('Utflytten är registrerad')
  await page.reload()
  await expect(panel(page)).toContainText('har redan avslutats')
  await expect(button(page, 'Ny utflytt')).toHaveCount(0)
})

for (const [key, title] of [['estate', 'Dödsbo'], ['cancel', 'Ångrad flytt']]) {
  test(title + ' går till kundens eget ärende utan automatiskt avslut', async ({ page }) => {
    const customer = fixture[key]
    await page.goto(customerUrl(customer))
    await expect(panel(page)).toContainText(title)
    if (key === 'cancel') {
      await button(page, 'Ny utflytt').click()
      await panel(page).getByLabel('Utflyttningsdatum').fill(today())
      await panel(page).getByLabel('Skriv AVSLUTA').fill('AVSLUTA')
      await button(page, 'Avbryt flytten').click()
      await expect(panel(page).getByRole('status')).toContainText('Utkastet är stängt')
    }
    await panel(page).getByRole('link', { name: 'Registrera flyttärende' }).click()
    await expect(page.getByRole('combobox', { name: 'Kund', exact: true })).toHaveValue(customer)
    const subject = title + ' – syntetiskt prov 131'
    await page.getByLabel('Rubrik', { exact: true }).fill(subject)
    await page.getByLabel('Beskrivning', { exact: true }).fill('Handläggning krävs före beslut.')
    await page.getByRole('button', { name: 'Skapa supportärende' }).click()
    await page.waitForURL(/\/admin\/customer-cases\/[a-f0-9-]{36}$/)
    await page.reload()
    await expect(page.getByRole('heading', { name: subject, exact: true })).toBeVisible()
    await page.goto(customerUrl(customer))
    await expect(button(page, 'Ny utflytt')).toBeVisible()
  })
}
