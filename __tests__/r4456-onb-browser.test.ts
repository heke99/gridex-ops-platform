// r4456: 17.1, 20.2, NY.53, NY.58, NY.68, PB.03
// RUN_ONB_BROWSER=1 npx vitest run __tests__/r4456-onb-browser.test.ts
import { expect, it, vi } from 'vitest'
import type { Locator, Page } from '@playwright/test'
import { io, own, setup, settings, prerequisites, activateTenant, environment } from './helpers/onboardingJourney'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyActorTestMigrations } from './helpers/pendingMigrations'
import { APPROVER, REGISTRAR, approve, register, saveSystem } from './helpers/newBusinessGateDatabase'
import { A, BRP, GRID, OTHER_BRP } from './helpers/registeredSupplyBasisFixture'
import { guidePath, serveGuide } from './helpers/onboardingBrowser'

vi.mock('@/lib/tenant/scope', async original=>({
  ...await original<object>(), requireOperationalCompanyId:async()=>io.companyId,
}))

async function keyboard(page:Page, control:Locator, key='Enter') {
  await control.waitFor({state:'visible'})
  for (let n=0;n<100;n++) {
    if (await control.evaluate(el=>el===document.activeElement)) {
      await page.keyboard.press(key)
      return
    }
    await page.keyboard.press('Tab')
  }
  throw Error('Kan inte nå '+await control.textContent()+' med tabbtangenten')
}
const desktop={width:1366,height:850}, mobile={width:360,height:800}
async function layout(page:Page) {
  const size=page.viewportSize()!
  for (const viewport of [mobile,desktop]) {
    await page.setViewportSize(viewport)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),page.url()).toBeLessThanOrEqual(viewport.width)
  }
  await page.setViewportSize(size)
}

it.runIf(process.env.RUN_ONB_BROWSER==='1').each([
  { self: false, shared: false }, { self: true, shared: false }, { self: false, shared: true },
])('ansluter i Chromium, egen elhandel $self, gemensamt underlag $shared', async ({self,shared}) => {
  const t = self ? {...A,...own} : A
  const company=t.company
  io.companyId=company
  io.user=REGISTRAR
  const db=io.db=await createFullCanonicalDatabase()
  await applyActorTestMigrations(db)
  const { chromium }=await import('@playwright/test')
  const browser=await chromium.launch({executablePath:process.env.ONB_CHROMIUM})
  const app=await serveGuide(company)
  const page=await browser.newPage({viewport:self?mobile:desktop,locale:'sv-SE',javaScriptEnabled:false})
  page.setDefaultTimeout(5000)
  page.setDefaultNavigationTimeout(20000)
  const home=app.origin+guidePath+'?company='+company+'&environment=production'
  const field=(name:string)=>page.locator('[name="'+name+'"]:visible')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const step=(title:string)=>page.getByRole('navigation',{name:'Steg'}).getByRole('link',{name:new RegExp(title)})
  const screens = new Set<string>()
  let steps = 0
  const follow=async(control:Locator)=>{
    await page.waitForLoadState('load')
    const done=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame())
    await keyboard(page,control)
    await done
    await page.waitForLoadState('load')
    steps++
    screens.add(new URL(page.url()).pathname)
    expect(page.url()).not.toMatch(/status=(error|blocked|failed)|error=/)
  }
  const submit=(name:string)=>follow(button(name))
  try {
    await page.route('**/*',route=>route.request().url().startsWith(app.origin+'/')?route.continue():route.abort())
    await setup(db)
    await page.goto(app.origin+guidePath)
    await field('company').selectOption(company)
    await field('environment').selectOption(environment)
    await submit('Visa')
    await keyboard(page,page.locator('summary').first())
    await field('ediel_id').fill(own.supplier)
    await submit('Spara för alla bolag i miljön')
    expect(new URL(page.url()).searchParams.get('company')).toBe(company)
    expect(await field('environment').inputValue()).toBe('production')
    await layout(page)
    await field('valid_from').fill('2026-01-19')
    await keyboard(page,field('roles').first(),'Space')
    await submit('Spara utkast')
    await page.reload()
    expect(await field('valid_from').inputValue()).toBe('2026-01-19')
    expect(await field('roles').first().isChecked()).toBe(true)
    await submit('Registrera avstängt')
    expect(await step('Uppdrag och bevis').count()).toBe(self?0:1)
    if (!self) {
      await follow(page.getByRole('link',{name:/Kontrollera avtal och bevis/}))
      await layout(page)
      await field('edi_agreement_reference').fill('Avtal A')
      await field('edi_agreement_signed_on').fill('2026-01-02')
      await keyboard(page,field('mandate_roles'),'Space')
      await field('mandate_scope').fill('Elhandel')
      await submit('Spara avtal')
      await field('processing_reference').fill('Biträde A')
      await field('mandate_functions').fill('Registrera byten')
      await submit('Spara uppdrag')
      await field('notice_on').fill('2026-01-05')
      await submit('Spara startanmälan')
      await keyboard(page,page.locator('summary').filter({hasText:'Gemensamma bevis'}))
      await field('agent_edi_reference').fill('Ombud')
      await field('agent_edi_signed_on').fill('2026-01-02')
      await field('svk_approval_reference').fill('Beslut')
      await field('svk_approved_on').fill('2026-01-02')
      await submit('Spara för alla ombudets uppdrag')
      await keyboard(page,page.locator('summary').filter({hasText:'Bolagets egna bevis'}))
      await field('notice_reference').fill('Anmälan A')
      await field('assignment_reference').fill('Uppdrag A')
      await field('assignment_signed_on').fill('2026-01-02')
      await field('processing_signed_on').fill('2026-01-02')
      await submit('Spara för bolaget')
      await follow(page.getByRole('link',{name:'Tillbaka till anslutningsguiden'}))
    }
    await follow(step('Balansansvar'))
    await field('codes').fill(GRID.area)
    await submit('Spara nätområden')
    expect(await page.getByRole('status').innerText()).toContain('Nätområdena är sparade')
    if (!self) expect(await step('Uppdrag och bevis').innerText()).not.toContain('✓')
    io.user=t.registrar
    const entry = shared ? 'Kontrollera balansansvarig och undantag för ' + GRID.area : 'Öppna registret för balansansvariga'
    await follow(page.getByRole('link',{name:entry}))
    const registrations = shared ? [['both', BRP.ediel]] : [['consumption',BRP.ediel],['production',OTHER_BRP.ediel]]
    for (const [direction,brpEdielId] of registrations) {
      await layout(page)
      const area = page.locator('textarea[name="gridAreaCode"]')
      if (!await area.isVisible()) await keyboard(page,page.locator('summary').filter({hasText:'Undantag för nätområde'}))
      if (shared) {
        expect(await field('environment').inputValue()).toBe(environment)
        expect(await area.inputValue()).toBe(GRID.area)
        expect(await field('direction').inputValue()).toBe('')
      } else {
        await field('environment').selectOption(environment)
        await area.fill(GRID.area)
      }
      await field('direction').selectOption(direction)
      await field('dsoEdielId').fill(GRID.ediel)
      await field('brpEdielId').fill(brpEdielId)
      await field('validFrom').fill('2026-01-19')
      await field('sourceReference').fill('BRP '+direction)
      await field('sourceVersion').fill('1')
      await field('source').setInputFiles({name:'prov.txt',mimeType:'text/plain',buffer:Buffer.from('Avtal '+direction)})
      await submit('Registrera för godkännande')
      // Ägarbeslutet i company-brp-national tillåter godkännande av egen registrering.
      expect(await button('Godkänn').count()).toBe(shared || direction === 'production' ? 2 : 1)
    }
    io.user=t.reviewer
    await page.reload()
    for (const count of [2,1]) {
      expect(await button('Godkänn').count()).toBe(count)
      await field('reason').first().fill('Kontrollerat mot underlaget')
      await follow(button('Godkänn').first())
    }
    io.user=REGISTRAR
    await page.goto(home)
    expect(await step('Balansansvar').textContent()).toContain('✓')
    if (!self) {
      await follow(step('Uppdrag och bevis'))
      await follow(page.getByRole('link',{name:/Kontrollera avtal och bevis/}))
      await field('reason').fill('Giltigt uppdrag')
      await submit('Aktivera ombudet (kräver ny AGT)')
    }
    await settings(db,company)
    await prerequisites(db,t)
    await page.goto(home)
    await follow(step('Förbered sändningsvägar'))
    await submit('Förbered sändningsvägar')
    expect(await page.locator('section').innerText()).toContain(t.supplier)
    for (const family of ['PRODAT','UTILTS']) {
      await saveSystem(db,family)
      await register(db,company,{family,change:{legalEdielId:t.supplier,unbEdielId:own.supplier,
        transportAgentEdielId:self?null:own.supplier,evidenceReference:'prov/'+company+'/'+family}})
      await approve(db,company,{family})
    }
    await activateTenant(db,company)
    io.user=APPROVER
    await page.goto(home)
    await layout(page)
    await follow(page.getByRole('link',{name:'Öppna driftprövningen'}))
    await layout(page)
    await field('capability').selectOption('supplier|PRODAT|Z03')
    const route=(await db.query<{id:string}>("select id from ediel_route_profiles where company_id=$1 and environment='production' and message_family='PRODAT'",[company])).rows[0]
    await field('route_profile_id').selectOption(route.id)
    await submit('Kontrollera och aktivera')
    expect(page.url()).toContain('status=live')
    if (!self) {
      expect([...screens]).toEqual([guidePath, '/admin/ediel/ombud', '/admin/ediel/signed-brp-declarations', '/admin/platform/go-live/' + company])
      expect(steps).toBe(shared ? 24 : 25)
    }
    await page.goto(home)
    expect(await step('Godkännande för drift').textContent()).toContain('✓')
    expect((await db.query("select company_id from ediel_production_state where state='live'")).rows).toEqual([{company_id:company}])
    for (const table of ['ediel_messages','ediel_outbox','outbound_requests','company_invitations'])
      expect((await db.query('select id from '+table)).rows).toEqual([])
  } catch (error) {
    console.error(page.url(),(await page.locator('body').innerText()).slice(0,1200))
    throw error
  } finally {app.close(); await browser.close(); await db.close(); vi.unstubAllEnvs()}
},300000)
