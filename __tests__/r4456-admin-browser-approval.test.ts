// r4456: NY.68, NY.41 (17.4)
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProductionApprovalPanel } from '@/components/admin/go-live/ProductionApprovalPanel'
import { clientPage, clientScript, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'
import { ACTOR_SETTING, BUILD, PRODAT_ROUTE, UTILTS_ROUTE, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, approve, register, saveSystem } from './helpers/newBusinessGateDatabase'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => db) }
})
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: APPROVER }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))

it('leaves approval disabled when the role lookup fails', () => {
  const html = renderToStaticMarkup(ProductionApprovalPanel({ companyId: GRIDEX, readiness: null, options: null, block: null }))
  expect(html).toContain('Rollerna kunde inte läsas.')
  expect(html).toMatch(/<button disabled=""[^>]*>Kontrollera och aktivera/)
})

// Check the offline action bindings even when the browser test cannot run.
it('bundles the current approval panel with its offline actions', async () => {
  await expect(clientScript('approval')).resolves.toBeTruthy()
}, 60000)

// No actual tenant or transport. Only the isolated PGlite test company can change state.
it.skipIf(!localChromium)('checks a wrong route, double-click and Back against the real final approval action', async () => {
  for (const [k,v] of Object.entries(BUILD)) vi.stubEnv(k,v)
  try {
    const script = await clientScript('approval')
    db = await createProductionActivationDatabase()
    for (const family of ['PRODAT', 'UTILTS'] as const) {
      await saveSystem(db, family)
      await register(db, GRIDEX, { family, change: { evidenceReference: family } })
      await approve(db, GRIDEX, { family })
    }
    const { readProductionActivationOptions, readProductionBlock } = await import('@/lib/ediel/productionActivation')
    const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
    const approvals = async () => (await db.query(`select company_id, actor_setting_id, approved_by
      from ediel_production_send_approvals where environment='production' and status='approved'`)).rows
    const path = '/admin/platform/go-live/' + GRIDEX
    await offlineAdmin(async url => {
      expect(url.pathname).toBe(path)
      const message = url.searchParams.get('message') ?? ''
      return '<p role="status">' + message.replaceAll('&','&amp;').replaceAll('<','&lt;') + '</p>' +
        clientPage({ companyId: GRIDEX, readiness: { blockingIssues: [] },
          options: await readProductionActivationOptions(GRIDEX, APPROVER), block: await readProductionBlock(GRIDEX) }, script)
    }, async page => {
      let submissions = 0
      let release!: () => void
      const wait = new Promise<void>(resolve => { release = resolve })
      await page.exposeFunction('approve', async (entries: [string,string][]) => {
        submissions++
        if (submissions === 2) await wait
        const form = new FormData()
        for (const [key,value] of entries) form.append(key,value)
        try { await approveCompanyProductionAction(form) } catch (e) {
          if ((e as {url?: string}).url) return (e as {url: string}).url
          throw e
        }
        throw Error('missing_redirect')
      })
      const select = async (route: string) => {
        await page.locator('[name=capability]').selectOption('supplier|PRODAT|Z03')
        await page.locator('[name=route_profile_id]').selectOption(route)
      }
      const button = page.getByRole('button')
      await page.goto(origin + path)
      await select(UTILTS_ROUTE)
      await button.click()
      await page.waitForURL(/status=blocked/)
      expect(await page.getByRole('status').textContent()).toContain('den valda sändningsvägen är inte aktiv i drift')
      expect(await approvals()).toEqual([])
      expect(await button.isEnabled()).toBe(true)
      await select(PRODAT_ROUTE)
      const refused = page.url()
      await button.dblclick()
      try {
        expect(await page.getByRole('button', { name: 'Kontrollerar bolaget…' }).isDisabled()).toBe(true)
        expect(await button.getAttribute('aria-busy')).toBe('true')
      } finally { release() }
      await page.waitForURL(url => url.href !== refused && url.pathname === path && url.searchParams.has('status'))
      const completed = new URL(page.url())
      expect(completed.searchParams.get('status'), completed.searchParams.get('message') ?? 'approval').toBe('live')
      expect(submissions).toBe(2)
      expect(await page.getByRole('status').textContent()).toContain('Inget skickades.')
      await page.goBack()
      expect(await button.isDisabled()).toBe(true)
      expect(await approvals()).toEqual([{ company_id: GRIDEX, actor_setting_id: ACTOR_SETTING, approved_by: APPROVER }])
      expect((await db.query("select actor_user_id from canonical_audit_events where event_type='EDIEL_PRODUCTION_ACTIVATED'")).rows)
        .toEqual([{ actor_user_id: APPROVER }])
      expect((await db.query("select id from ediel_go_live_events where event_type='production_dry_run'")).rows).toHaveLength(1)
      expect((await db.query('select id from ediel_messages union all select id from ediel_outbox')).rows).toEqual([])
    })
  } finally { await db?.close(); vi.unstubAllEnvs() }
}, 240000)
