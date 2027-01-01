// r4456: 22.6, NY.12, NY.54, NY.63, PM.10
import { installJourneyMigrations } from './helpers/collection13Journey'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { initialIntakeActionState, type IntakeActionState } from '@/app/admin/customers/actionState'
import { createCustomerAction } from '@/app/admin/customers/actions'
import { supabaseService } from '@/lib/supabase/service'
import { offlineAdmin, origin, clientPage, localChromium } from './helpers/adminWorkflowBrowser'
import { ownerScreenshots } from './helpers/ownerScreenshots'
import { intakeScript, postedForm, register, type Fields } from './helpers/intakeBrowser'
import { invoiceScreens } from './helpers/customerInvoiceBrowser'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({
  requireAdminCustomerIntakeContext: async () => ({
    companyId: company.id,
    actor: { roles: [], userId: company.actor, companyId: company.id, permissions: ['customers.write', 'contracts.write'] },
  }),
}))

const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
let company = principals[0]

async function checkIntake(v: IntakeActionState, chosen: boolean, point: string, price: number) {
  const lookup = async (sql: string) =>
    (await stack.db().query<Record<string, unknown>>(sql, [company.id, v.createdCustomerId])).rows
  expect(await lookup(`select id, requested_start_mode, requested_start_date::text as start,
    calculated_earliest_start_date::text as earliest, fixed_price_ore_per_kwh::int price, site_id, metering_point_id
    from customer_contracts where company_id=$1 and customer_id=$2`)).toEqual([{
    id: v.createdContractId, requested_start_mode: chosen ? 'specific_date' : 'earliest_possible',
    start: '2026-11-30', earliest: chosen ? null : '2026-11-30',
    price, site_id: v.createdSiteId, metering_point_id: v.createdMeteringPointId,
  }])
  const poa = await lookup('select id,status,reference from powers_of_attorney where company_id=$1 and customer_id=$2')
  expect(poa).toEqual([{ id: v.createdPowerOfAttorneyId, status: 'signed', reference: expect.any(String) }])
  return {
    customer: v.createdCustomerId!, site: v.createdSiteId!, pointId: v.createdMeteringPointId!, contract: v.createdContractId!,
    point, identity: '199001011239', reference: String(poa[0].reference),
  }
}

describe.runIf(localChromium).each([false, true])('kundintag till fakturautkast, valt datum %s', chosen => {
  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    await chain.start({ journey: true })
    await installJourneyMigrations(stack.db())
    // Den exporterade databasen saknar denna privata funktion som används när priset sparas.
    const migration = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
    await stack.db().exec(migration.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  }, 300000)

  afterAll(async () => {
    await stack.stop()
    vi.unstubAllEnvs()
    expect(delivery).not.toHaveBeenCalled()
    expect(stack.unsupported).toEqual([])
  })

  it.each(principals.slice(0, 3))('visar rätt första faktura i $key', async c => {
    company = c
    const point = ['735999888000000017', '735999888000000024', '735999888000000031'][company.n - 1]
    const price = 100 + company.n * 20
    const grid = company.grid
    stack.signIn(company.actor, company.id)
    const html = clientPage({
      companyId: company.id, gridOwners: [{ id: grid, name: 'Provnät' }], priceAreas: [{ code: 'SE3', name: 'SE3' }],
      electricitySuppliers: [], contractOffers: [], nextStepAccess: { canReadCustomer: true, canReadContracts: true },
    }, await intakeScript())
    const files = new Map<string, Blob>()
    const storage = vi.spyOn(supabaseService.storage, 'from').mockImplementation(() => ({
      upload: async (path: string, file: Blob) => {
        files.set(path, file)
        return { data: { path }, error: null }
      },
      download: async (path: string) => ({ data: files.get(path), error: null }),
    }) as unknown as ReturnType<typeof supabaseService.storage.from>)

    let screens: ReturnType<typeof invoiceScreens> | undefined
    const render = async (url: URL) => url.pathname === '/admin/customers/intake' ? html : screens!.render(url)
    try {
      await offlineAdmin(render, async page => {
        await page.addInitScript(() => document.addEventListener('click', event => {
          if (event.isTrusted) sessionStorage.clicks = String(Number(sessionStorage.clicks ?? '0') + 1)
        }, true))
        let result: IntakeActionState | undefined
        await page.exposeFunction('createCustomer', async (entries: Fields) => {
          vi.useFakeTimers({ toFake: ['Date'], now: new Date(chosen ? '2026-11-01T11:00:00Z' : '2026-11-16T11:00:00Z') })
          try {
            result = await createCustomerAction(initialIntakeActionState, postedForm(entries))
            return result
          } finally {
            vi.useRealTimers()
          }
        })
        await page.goto(origin + '/admin/customers/intake')
        const shot = chosen && c.n === 1 ? await ownerScreenshots(page) : undefined
        await register(page, grid, point, price, chosen, shot)
        await expect.poll(() => result?.status, { timeout: 15000 }).toBeDefined()
        expect(result?.status, result?.message ?? undefined).toBe('success')
        await page.locator('a[href*="' + result!.createdCustomerId + '"]').first().waitFor()
        const message = await page.getByRole('status').first().innerText()
        expect(message).not.toContain('Möjlig dubblett behöver granskas')
        expect(message).toContain('sändväg')
        expect(message).toContain('Anmälan till nätägaren får vänta')
        expect(result?.gridOwnerMissing).toBe(true)
        expect(message).toContain('En verifierad nätägare saknas')
        expect(message).toContain('Om det här är bolagets första leverantörsbyte behöver ägaren godkänna')
        expect(message).not.toContain('Klart.')
        expect(await page.locator('a[href$="/signature"]').count()).toBe(0)
        expect(message).toContain('Avtalet sparat som utkast')
        expect(await page.evaluate(() => Number(sessionStorage.clicks))).toBe(5)
        expect(files.size).toBe(2)
        await shot?.('05-utkast', page.getByRole('status').first())

        const intake = await checkIntake(result!, chosen, point, price)
        const account = await chain.switchIn(company, 'regular', intake)
        const period = await chain.activate(account)
        await chain.readings(account, '2026-11-30')
        await chain.invoice(account, '2026-11', period, 24)
        screens = invoiceScreens(stack, company, account.customer)
        await page.getByRole('link', { name: 'Öppna kundkort', exact: true }).click()
        await screens.check(page, shot)
        expect(await page.evaluate(() => Number(sessionStorage.clicks))).toBe(9)
      })
    } finally {
      storage.mockRestore()
    }
  }, 180000)
})
