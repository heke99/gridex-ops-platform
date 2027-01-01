// Punkt 66. Bara plattformen, kontona och provregistret finns vid start.
// Alla ändringar av bolaget kommer från skärmens formulär eller dess efterarbete.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { renderToReadableStream } from 'react-dom/server'
import { rolldown } from 'rolldown'
import { expect, it, vi } from 'vitest'
import { localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import { platform, principalRecipient, transportId, users } from './helpers/newPrincipalPlatform'
import { REGISTRAR } from './helpers/newBusinessGateDatabase'
import { BUILD } from './helpers/productionActivationDatabase'

const stack = createNativeRestStack()
const io = vi.hoisted(() => ({ after: [] as (() => Promise<void>)[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/server', async original => ({ ...await original<object>(), after: (fn: () => Promise<void>) => io.after.push(fn) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  redirect: (url: string) => { throw Object.assign(Error('redirect'), { url, digest: 'NEXT_REDIRECT;replace;' + url + ';307;' }) },
  unstable_rethrow: (e: { url?: string }) => { if (e?.url) throw e },
}))

// Samma formulär och serveråtgärd som på bolagslistan. Ersätt bara länken
// till Nexts server med en lokal koppling från Chromium till provprocessen.
async function creation() {
  const entry = resolve('app/admin/companies/offline-create.tsx')
  const bundle = await rolldown({
    input: entry, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': '"production"' } },
    plugins: [{
      name: 'company-form',
      resolveId(source) {
        if (source === entry || source === 'next/link') return source
        if (source === '@/lib/production/receiptTermsDefault') return resolve('lib/production/receiptTermsDefault.ts')
      },
      load(id) {
        if (id === 'next/link') return "import { createElement } from 'react'; export default props => createElement('a', props)"
        if (id === entry) return `import {createRoot} from 'react-dom/client'
          import CompanyCreateForm from './CompanyCreateForm'
          createRoot(document.querySelector('main')).render(<CompanyCreateForm owners={[]}
            provisionKey="${randomUUID()}" createAction={form=>window.register([...form])}/>)`
      },
    }],
  })
  try {
    const { output } = await bundle.generate({ format: 'iife' })
    return '<main></main><script>' + output[0].code + '</script>'
  } finally { await bundle.close() }
}

const guide = '/admin/ediel/ny-elhandlare'
const invite = '/auth/company-invite'
const companyName = 'Nya Elbolaget'
const account = users[0]
const toForm = (fields: [string, string][]) => {
  const form = new FormData()
  for (const [k,v] of fields) form.append(k,v)
  return form
}

async function screen(url: URL) {
  if (url.pathname === '/admin/companies') return creation()
  const searchParams = Promise.resolve(Object.fromEntries(url.searchParams))
  const node = url.pathname === invite ? await (await import('@/app/auth/company-invite/page')).default({ searchParams })
    : url.pathname === guide ? await (await import('@/app/admin/ediel/ny-elhandlare/page')).default({ searchParams }) : null
  if (!node) throw Error('Okänd skärm')
  const html = await new Response(await renderToReadableStream(node)).text()
  return html + `<script>document.addEventListener('submit',async e=>{
    if (e.target.elements.namedItem('company')) return
    e.preventDefault()
    const result=await window.submitScreen(location.pathname,[...new FormData(e.target,e.submitter)])
    if (result.startsWith('/login?message=')) document.body.dataset.accepted='true'
    else if (result.startsWith('${guide}')) location.assign(result)
    else document.body.dataset.failed='true'
  })</script>`
}

it.runIf(localChromium)('skapar ett helt nytt bolag via skärmen, godtar inbjudan och visar vad som återstår', async () => {
  for (const [key, value] of Object.entries({ ...BUILD, NEXT_PUBLIC_APP_URL: origin, VERCEL_ENV: 'production' })) vi.stubEnv(key, value)
  try {
    await stack.start(async db => {
      await platform(db)
      for (const file of ['20270120680646_company_start_defaults', '20270120680651_request_saved_contract_signature',
        '20270120680652_initial_company_contact', '20270120680658_shared_outbound_pause',
        '20270120680661_saved_signature_membership_dates', '20270120680663_company_admin_reception',
        '20270120680665_mail_pause_reason', '20270120680680_metering_overview_requires_binding']) await applyForwardMigration(db, file)
    })
    expect((await stack.db().query('select id from companies')).rows).toEqual([])
    let invitation: URL | undefined
    const local = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init)
      const url = new URL(req.url)
      if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin) throw Error('Endast provdatabasen får anropas')
      if (url.pathname === '/auth/v1/admin/users/' + account.id) {
        return Response.json({ ...account, aud: 'authenticated', user_metadata: {}, email_confirmed_at: '2026-01-01T00:00:00Z' })
      }
      if (url.pathname === '/auth/v1/otp') {
        if ((await req.json()).email !== account.email || invitation) throw Error('Fel mottagare eller ny inbjudan')
        invitation = new URL(new URL(url.searchParams.get('redirect_to')!).searchParams.get('next')!, origin)
        return Response.json({})
      }
      const result = await local(req)
      if (result.ok && url.pathname === '/auth/v1/user') {
        const user = await result.json()
        return Response.json(user.id === account.id ? { ...user, email: account.email, email_confirmed_at: '2026-01-01T00:00:00Z' } : user)
      }
      return result
    }

    const { createCompanyAction } = await import('@/app/admin/companies/actions')
    const { acceptCompanyInvitationAction } = await import('@/app/auth/company-invite/actions')
    const { saveAgentSetting } = await import('@/app/admin/ediel/ny-elhandlare/actions')
    stack.signIn(REGISTRAR)
    await offlineAdmin(screen, async page => {
      page.setDefaultTimeout(60_000)
      await page.exposeFunction('register', async (entries: [string,string][]) =>
        createCompanyAction({ ok: false, message: '' }, toForm(entries)))
      await page.exposeFunction('submitScreen', async (path: string, entries: [string,string][]) => {
        const form = toForm(entries)
        try {
          if (path === invite) await acceptCompanyInvitationAction(form)
          else if (path === guide && form.has('ediel_id')) await saveAgentSetting(form)
        } catch (error) {
          if (error instanceof Error && 'url' in error) return error.url
          throw error
        }
        throw Error('Omdirigeringen saknas')
      })
      const field = (name: string) => page.locator('[name="' + name + '"]')
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      await page.goto(origin + '/admin/companies')
      await field('name').fill(companyName)
      await field('org_number').fill('999993-1232')
      await field('primary_contact_email').fill(users[1].email)
      await field('admin_email').fill(account.email)
      await field('admin_name').fill('Provansvarig')
      expect(await page.getByText('Kundens egen elproduktion').count()).toBe(1)
      await button('Skapa bolag').click()
      expect((await page.getByRole('alert').innerText()).includes('skapades')).toBe(true)
      for (const run of io.after.splice(0)) await run()
      expect(invitation?.pathname).toBe(invite)
      expect((await stack.db().query('select 1 from company_memberships')).rows).toEqual([])
      stack.signIn(account.id)
      await page.goto(invitation!.href)
      await button('Acceptera inbjudan').click()
      await page.locator('body[data-accepted]').waitFor()
      stack.signIn(REGISTRAR)
      await page.goto(origin + guide)
      await field('company').selectOption({ label: companyName })
      const id = await field('company').inputValue()
      expect(id).toMatch(/^[a-f0-9-]{36}$/)
      await field('environment').selectOption('production')
      await button('Visa').click()
      await page.waitForURL(u => u.searchParams.get('company') === id)
      await page.locator('summary').first().click()
      await field('ediel_id').fill(transportId)
      await button('Spara för alla bolag i miljön').click()
      await page.waitForURL(u => u.searchParams.get('agentSaved') === '1')
      expect(await button('Registrera avstängt').isDisabled()).toBe(true)
      expect(await page.locator('section').innerText()).toContain('Registrera bolagets eget Ediel-id')
      const steps = page.getByRole('navigation', { name: 'Steg' })
      await steps.getByRole('link', { name: /Bolagets inställningar/ }).click()
      await page.getByText('Verifiera avsändardomänen.').waitFor()
      await steps.getByRole('link', { name: /Godkännande för drift/ }).click()
      await page.getByRole('link', { name: 'aktivera bolaget i bolagslistan' }).waitFor()

      const rows = async (sql: string) => (await stack.db().query(sql, [id])).rows
      expect(await rows('select user_id,membership_role from company_memberships where company_id=$1'))
        .toEqual([{ user_id: account.id, membership_role: 'company_admin' }])
      expect(await rows('select owner_user_id from gridex_first_z03.owner_bindings where company_id=$1'))
        .toEqual([{ owner_user_id: account.id }])
      expect(await rows("select gridex_company_operations_contact_user_v1($1,'test') who")).toEqual([{ who: account.id }])
      expect(await rows('select 1 from company_onboarding_tasks where company_id=$1')).toHaveLength(11)
      expect(await rows('select 1 from company_email_templates where company_id=$1')).not.toHaveLength(0)
      expect((await stack.db().query(`select sender_email=$2 as correct,verification_status from company_email_settings
        where company_id=$1`, [id, users[1].email])).rows).toEqual([{ correct: true, verification_status: 'not_started' }])
      for (const table of ['ediel_route_profiles','contract_offers','metering_points','ediel_messages','ediel_outbox','gridex_first_z03.decisions']) {
        expect(await rows('select 1 from ' + table + ' where company_id=$1'), table).toEqual([])
      }
    })
    expect(stack.unsupported).toEqual([])
  } finally {
    principalRecipient()?.dispose()
    await stack.stop()
    vi.unstubAllEnvs()
  }
}, 480_000)
