// scenario: K02, K03, K09, K10, K14, K15, P01, P10, 1, 2, 11
// Real Chromium against local `next dev` with Supabase Auth/REST replaced by
// scen-e2e/backend.cjs (synthetic data, no external traffic). Usage:
//   node portal-journeys.cjs [ID,ID...]   -> exit 1 on the first failed assertion
// PLAYWRIGHT_MODULE selects a Playwright install whose browsers are present (e.g. /opt/node-tools/node_modules/playwright).
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:18782'
const invoice = '/portal/fakturor/40000000-0000-4000-8000-000000000004'
const paid = '/portal/fakturor/40000000-0000-4000-8000-000000000044'
const site = '50000000-0000-4000-8000-000000000005'
const only = new Set((process.argv[2] || 'K02,K03,K09,K10,P01,K14,K15,P10,1,2,11').split(','))
const pathOf = page => new URL(page.url()).pathname
const main = page => page.locator('main').last()
const results = []
async function step(id, fn) {
  if (!only.has(id)) return
  try { await fn(); results.push({ id, ok: true }) } catch (error) { results.push({ id, ok: false, error: String(error.message).slice(0, 300) }) }
}
async function newPage(browser, viewport) {
  const page = await browser.newPage({ viewport })
  await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort())
  return page
}
async function login(page, who = 'linked') {
  await page.getByLabel('E-post', { exact: true }).fill(who + '@example.invalid')
  await page.getByLabel('Lösenord', { exact: true }).fill('synthetic-fixture-password')
  await page.getByRole('button', { name: 'Logga in', exact: true }).click()
}
;(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  try {
    const page = await newPage(browser, { width: 390, height: 844 })
    await page.goto(base + invoice, { timeout: 240000 })
    await step('K02', async () => {
      assert.equal(pathOf(page), '/login')
      assert.equal(new URL(page.url()).searchParams.get('next'), invoice)
      assert.ok(await page.getByRole('heading', { name: 'Logga in på Mina sidor' }).isVisible())
      await login(page)
      await page.waitForURL(base + invoice, { timeout: 240000 })
      assert.ok(await page.getByRole('heading', { name: /TEST-2026-12/ }).isVisible())
      assert.ok((await main(page).innerText()).replace(/\s/g, ' ').includes('1 809,51 kr'))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390 + 1), 'no horizontal overflow at 390 px')
    })
    const needsMainSession = [...only].some(id => !['P10', 'K15', '1', '2', '11'].includes(id))
    if (needsMainSession && pathOf(page) === '/login') { await login(page); await page.waitForURL(u => u.pathname !== '/login', { timeout: 240000 }) }
    await step('K03', async () => {
      await page.goto(base + '/portal/fakturor', { timeout: 240000 })
      const link = main(page).getByRole('link', { name: /TEST-2026-12/ })
      assert.equal(await link.getAttribute('href'), invoice)
      const listText = await main(page).innerText()
      assert.ok(/TEST-BETALD[\s\S]*Betald/.test(listText), 'list shows paid status')
      await page.goto(base + paid, { timeout: 240000 })
      const detail = await main(page).innerText()
      assert.ok(detail.includes('Betald'))
      assert.ok(!/Att betala/i.test(detail), 'paid invoice must not say Att betala')
      assert.ok(detail.replace(/\s/g, ' ').includes('712,00 kr'))
    })
    await step('K09', async () => {
      await page.goto(base + '/portal/forbrukning', { timeout: 240000 })
      const text = await main(page).innerText()
      assert.ok(text.includes('Saknas en period har vi inte fått värdena eller inte kopplat dem till ditt konto ännu'))
      assert.ok(/2026-11[\s\S]*månaden är inte komplett ännu[\s\S]*Mätvärden saknas för delar av månaden[\s\S]*2026-10/.test(text), 'incomplete month is labelled')
    })
    await step('K10', async () => {
      await page.goto(base + '/portal/anlaggningar', { timeout: 240000 })
      const text = await main(page).innerText()
      assert.ok(text.includes('Testgatan 1') && text.includes('735999999999999999'))
      const action = main(page).getByRole('link', { name: 'Visa anläggningens avtal' })
      assert.equal(await action.getAttribute('href'), `/portal/avtal?site_id=${site}`)
      await action.click()
      await page.waitForURL(u => u.pathname === '/portal/avtal', { timeout: 240000 })
      await main(page).getByText('Rörligt elavtal').first().waitFor({ timeout: 60000 })
    })
    await step('P01', async () => {
      await page.goto(base + '/portal/fakturor', { timeout: 240000 })
      const text = await main(page).innerText()
      assert.ok(text.includes('TEST-2026-12') && text.includes('TEST-BETALD'), 'own published invoices listed')
      assert.ok(!text.includes('UTKAST-1'), 'draft is not listed')
      assert.ok(!text.includes('BETA-2026-11'), 'other company invoice is not listed')
    })
    await step('K14', async () => {
      await page.goto(base + invoice, { timeout: 240000 })
      await page.getByRole('button', { name: 'Logga ut', exact: true }).click()
      await page.waitForURL(u => u.pathname === '/login', { timeout: 240000 })
      await page.goBack({ timeout: 240000 }).catch(() => null)
      await page.waitForTimeout(1500)
      await page.reload({ timeout: 240000 }).catch(() => null)
      assert.equal(pathOf(page), '/login', 'back + reload after logout must not show the invoice')
      assert.equal(await page.getByText('TEST-2026-12').count(), 0)
      await page.goto(base + invoice, { timeout: 240000 })
      assert.equal(pathOf(page), '/login')
      const pdf = await page.request.get(base + invoice + '/pdf', { maxRedirects: 0 })
      assert.ok([302, 303, 307, 401, 403, 404].includes(pdf.status()), 'document fetch after logout status ' + pdf.status())
      assert.ok(!(pdf.headers()['content-type'] ?? '').includes('pdf'))
    })
    await step('K15', async () => {
      const other = await newPage(browser, { width: 1280, height: 900 })
      await other.goto(base + '/login?next=%2Fportal', { timeout: 240000 })
      await login(other, 'unlinked')
      await other.waitForURL(base + '/portal', { timeout: 240000 })
      assert.ok(await other.getByText('Ditt konto är inte kopplat till ett elavtal ännu').isVisible())
      await other.getByRole('main').getByRole('link', { name: 'Koppla mitt kundkonto' }).click()
      await other.waitForURL(base + '/portal/koppla-kund', { timeout: 240000 })
      await other.getByLabel('Personnummer', { exact: true }).fill('199001010000')
      await other.getByLabel('Förnamn', { exact: true }).fill('Fel')
      await other.getByLabel('Efternamn', { exact: true }).fill('Namn')
      await other.getByLabel(/Anläggnings-ID/).fill('735999999999999998')
      await other.getByRole('button', { name: /Koppla/ }).last().click()
      await other.getByText('Kundkopplingen kunde inte verifieras. Kontrollera uppgifterna eller kontakta kundservice.').waitFor({ timeout: 120000 })
      assert.equal(pathOf(other), '/portal/koppla-kund')
      await other.close()
    })
    await step('P10', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const p = await ctx.newPage()
      await p.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort())
      const listFor = async who => {
        await p.goto(base + '/login?next=%2Fportal%2Ffakturor', { timeout: 240000 })
        await login(p, who)
        await p.waitForURL(base + '/portal/fakturor', { timeout: 240000 })
        const text = await main(p).innerText()
        await p.getByRole('button', { name: 'Logga ut', exact: true }).click()
        await p.waitForURL(u => u.pathname === '/login', { timeout: 240000 })
        return text
      }
      const first = await listFor('linked')
      const second = await listFor('beta')
      const back = await listFor('linked')
      assert.ok(second.includes('BETA-2026-11') && !second.includes('TEST-2026-12'), 'beta sees only its own invoice')
      assert.ok(back.includes('TEST-2026-12') && !back.includes('BETA-2026-11'), 'first account sees only its own invoice again')
      assert.equal(back.includes('TEST-2026-12'), first.includes('TEST-2026-12'))
      await ctx.close()
    })
    // Effektivisering 1 and 2: staff customer card, counted at the synthetic Supabase boundary.
    const backend = 'http://127.0.0.1:18783'
    let staff
    async function cardCalls(tab) {
      if (!staff) {
        staff = await newPage(browser, { width: 1280, height: 900 })
        await staff.goto(base + '/login?next=%2Fdashboard', { timeout: 240000 })
        await login(staff, 'staff')
        await staff.waitForURL(u => u.pathname !== '/login', { timeout: 240000 })
      }
      const url = base + '/admin/customers/20000000-0000-4000-8000-000000000002?tab=' + tab
      await staff.goto(url, { timeout: 240000 })
      await fetch(backend + '/fixture/reset-calls')
      await staff.goto(url, { timeout: 240000 })
      const calls = await (await fetch(backend + '/fixture/calls')).json()
      assert.equal(pathOf(staff), '/admin/customers/20000000-0000-4000-8000-000000000002')
      assert.ok((await staff.locator('main').first().innerText()).includes('Kundkort'))
      const total = Object.entries(calls).filter(([k]) => !k.includes('/fixture/')).reduce((a, [, v]) => a + v, 0)
      return { calls, total }
    }
    await step('1', async () => {
      for (const [tab, budget] of [['overview', 36], ['billing-metering', 32]]) {
        const { calls, total } = await cardCalls(tab)
        assert.equal(calls['GET /rest/v1/partner_exports'] ?? 0, 0, tab + ': unused partner exports are not read')
        assert.ok(total <= budget, `${tab}: ${total} reads > budget ${budget}`)
      }
    })
    await step('2', async () => {
      const { calls } = await cardCalls('overview')
      // 3 sources stored in test: one owner read per source and owner, none for production.
      assert.equal(calls['POST /rest/v1/rpc/gridex_ediel_business_expectations_v1'], 3)
      assert.equal(calls['POST /rest/v1/rpc/gridex_ediel_metering_method_expectations_v1'], 3)
      assert.equal(calls['GET /rest/v1/ediel_messages'], 1)
    })
    // Effektivisering 11: every action link on the card is allowed for the signed-in role.
    await step('11', async () => {
      for (const [who, expectsCaseLink] of [['staff', true], ['reader', false]]) {
        const ctx = await browser.newContext()
        const p = await ctx.newPage()
        await p.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort())
        await p.goto(base + '/login?next=%2Fdashboard', { timeout: 240000 })
        await login(p, who)
        await p.waitForURL(u => u.pathname !== '/login', { timeout: 240000 })
        await p.goto(base + '/admin/customers/20000000-0000-4000-8000-000000000002?tab=overview', { timeout: 240000 })
        const hrefs = [...new Set(await p.locator('main a[href^="/admin"]').evaluateAll(as => as.map(a => a.getAttribute('href'))))]
        assert.ok(hrefs.length > 0)
        assert.equal(hrefs.some(h => h.startsWith('/admin/customer-cases')), expectsCaseLink, who + ' case link')
        for (const href of hrefs) {
          const r = await p.request.get(base + href, { maxRedirects: 0, timeout: 240000 })
          assert.equal(r.status(), 200, `${who}: ${href} -> ${r.status()} ${r.headers().location ?? ''}`)
        }
        await ctx.close()
      }
    })
  } finally {
    await browser.close()
  }
  for (const r of results) console.log(JSON.stringify(r))
  process.exitCode = results.every(r => r.ok) ? 0 : 1
})().catch(e => { console.error(e); process.exitCode = 1 })
