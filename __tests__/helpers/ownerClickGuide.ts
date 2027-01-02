import { resolve } from 'node:path'
import { isValidElement, type ReactNode } from 'react'
import { expect } from 'vitest'
import type { Page } from '@playwright/test'
import { clientPage, offlineAdmin, origin } from './adminWorkflowBrowser'
import { submitScreen } from './companyScreenFlow'
import { bundleLocalForm, postedForm, intakeScript, type Fields } from './intakeBrowser'

// Page components supply the data just as in the Next client boundary. Do not
// seed a picker with an id that wasn't present on the real server page.
function findProps(node: ReactNode, component: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const match = findProps(item, component)
      if (match) return match
    }
  } else if (isValidElement<{ children?: ReactNode; manual?: ReactNode }>(node)) {
    if (node.type === component) return node.props
    return findProps(node.props.children, component) ?? findProps(node.props.manual, component)
  }
}
async function redirect(action: (data: FormData) => Promise<unknown>, data: FormData) {
  try {
    const result = await action(data)
    throw Error('Sidan saknar omdirigering: ' + JSON.stringify(result))
  } catch (error) {
    const url = (error as { url?: string }).url
    if (!url) throw error
    return Object.fromEntries(new URL(url, origin).searchParams)
  }
}
export async function attest(html: string, company: string) {
  const { attestCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
  return submitScreen(html, '/admin/platform/go-live/' + company, async browser => {
    for (const checkbox of await browser.locator('input[name=platform]').all()) await checkbox.check()
    await browser.locator('[name=attest]').check()
    await browser.getByRole('button', { name: 'Godkänn för produktion', exact: true }).click({ timeout: 60_000 })
  }, (_, entries) => redirect(attestCompanyProductionAction, postedForm(entries)))
}
async function visibleButton(page: Page, name: string) {
  const button = page.getByText(name, { exact: true })
  while (!await button.isVisible() && await button.locator('xpath=ancestor::details[not(@open)]').count()) {
    await button.locator('xpath=ancestor::details[not(@open)]').first().locator(':scope > summary').click()
  }
  await page.getByRole('button', { name, exact: true }).click({ timeout: 60_000 })
}
export async function publishPrice(company: string, render: (node: Promise<ReactNode>) => Promise<string>) {
  const contracts = (await import('@/app/admin/contracts/page')).default
  const screen = () => contracts({ searchParams: Promise.resolve({ company_id: company, view: 'all' }) })
  const component = (await import('@/components/admin/contracts/ContractOfferAdminForm')).default
  const props = findProps(await screen(), component)
  expect(props).toMatchObject({ companyId: company })
  const entry = resolve('components/admin/contracts/offline-offer.tsx')
  const script = await bundleLocalForm(entry, {
    [entry]: `import {createRoot} from 'react-dom/client'
      import Form from './ContractOfferAdminForm'
      createRoot(document.querySelector('main')).render(<Form {...window.props}/>)`,
    '@/app/admin/contracts/actions': `
      export const previewProductionPriceAction=()=>{throw Error("unexpected_preview")}
      export const saveContractOfferAction=async(prev,form)=>{
        await window.save([...form])
        document.body.dataset.saved='yes'
        return prev
      }`,
  })
  const { saveContractOfferAction, publishContractVersionAction, publishContractChannelAction } = await import('@/app/admin/contracts/actions')
  let id = ''
  await offlineAdmin(async () => clientPage(props, script), async browser => {
    await browser.exposeFunction('save', async (entries: Fields) => {
      const offer = await redirect(values => saveContractOfferAction({ status: 'idle', message: null }, values), postedForm(entries))
      expect(offer.edit_offer, offer.error).toBeTruthy()
      id = offer.edit_offer
    })
    await browser.goto(origin + '/admin/contracts')
    await browser.locator('[name=name]').fill('Fast el SE3')
    await browser.locator('[name=contract_type]').selectOption('fixed')
    await browser.locator('[name=customer_type]').selectOption('private')
    for (const name of ['SE1', 'SE2', 'SE3', 'SE4']) {
      await browser.getByRole('checkbox', { name, exact: true }).setChecked(name === 'SE3')
    }
    await browser.locator('[name=invoice_fee_sek]').fill('0')
    await browser.locator('[name=monthly_fee_sek]').fill('0')
    await browser.getByLabel(/SE3, öre/).fill('100')
    await browser.getByRole('button', { name: 'Skapa avtalsutkast' }).click()
    await browser.locator('body[data-saved]').waitFor({ timeout: 20_000 })
  })
  for (const [label, action] of [
    ['Kontrollera och aktivera för kundregistrering', publishContractVersionAction],
    ['Publicera på hemsidan', publishContractChannelAction],
  ] as const) {
    const result = await submitScreen(await render(screen()), '/admin/contracts',
      browser => visibleButton(browser, label), (fields, entries) => {
        expect(fields).toMatchObject({ company_id: company, id })
        return redirect(action, postedForm(entries))
      })
    if (action === publishContractChannelAction) expect(result.error).toContain('Hemsidans avtalskanal är sparad.')
    else expect(result.success, result.error).toBeTruthy()
  }
  return id
}

type Render = (node: Promise<ReactNode>) => Promise<string>
export async function openMail(render: Render) {
  const { platformMailState } = await import('@/app/admin/platform/go-live/mail-freeze')
  const { platformMailPanel } = await import('@/app/admin/platform/go-live/PlatformMailPanel')
  const { changeMailFreeze } = await import('@/app/admin/platform/go-live/mail-freeze-actions')
  const state = await platformMailState()
  expect(state.globallyFrozen).toBe(true)
  const result = await submitScreen(await render(platformMailPanel()), '/admin/platform/go-live', async page => {
    await page.locator('[name=reason]').fill('Provutskick i sluten miljö')
    await page.locator('[name=confirmation]').check()
    await page.getByRole('button', { name: 'Öppna för mejl' }).click()
  }, (_, entries) => changeMailFreeze(false, state.updatedAt, '', postedForm(entries)))
  expect(result).toBe('')
  expect(await render(platformMailPanel())).toContain('Det gemensamma mejlstoppet är avstängt')
}

type Customer = { id: string, contractId: string, point: string }
export async function createDraft(company: string, point: string, grid: string, email: string, offer: string) {
  const intake = (await import('@/app/admin/customers/intake/page')).default
  const component = (await import('@/components/admin/customers/CustomerIntakeForm')).default
  const props = findProps(await intake({ searchParams: Promise.resolve({ new: '1' }) }), component)
  expect(props).toBeDefined()
  const script = await intakeScript()
  const { createCustomerAction } = await import('@/app/admin/customers/actions')
  const { initialIntakeActionState } = await import('@/app/admin/customers/actionState')
  const created: Customer[] = []
  await offlineAdmin(async () => clientPage({ ...props, companyId: company }, script), async browser => {
    await browser.exposeFunction('createCustomer', async (entries: Fields) => {
      const result = await createCustomerAction(initialIntakeActionState, postedForm(entries))
      expect(result.status, result.message ?? undefined).toBe('success')
      created.push({ id: result.createdCustomerId!, contractId: result.createdContractId!, point: result.createdMeteringPointId! })
      return result
    })
    await browser.goto(origin + '/admin/customers/intake?new=1')
    const field = (name: string) => browser.locator('[name="' + name + '"]')
    const fill = async (values: Record<string, string>) => {
      for (const [key, value] of Object.entries(values)) await field(key).fill(value)
    }
    await fill({ firstName: 'Digital', lastName: 'Provkund', personalNumber: '199001021238', email })
    await browser.locator('summary').filter({ hasText: '2. Anläggning' }).click()
    await fill({ street: 'Digitalgatan 8', postalCode: '12345', city: 'Stockholm', facilityId: point, meterPointId: point, gridAreaCode: grid })
    await field('gridOwnerId').selectOption({ label: 'Provnät' })
    await field('currentSupplierId').selectOption('__unknown__')
    await field('priceAreaCode').selectOption('SE3')
    await field('contractOfferId').selectOption({ label: 'Fast el SE3' })
    expect(await field('contractOfferId').inputValue()).toBe(offer)
    expect(await field('requestedStartMode').inputValue()).toBe('earliest_possible')
    await browser.locator('[name=contractSigningMethod][value=draft]').check()
    expect(await browser.locator('form :invalid').evaluateAll(nodes => nodes.map(el => el.getAttribute('name')))).toEqual([])
    await browser.getByRole('button', { name: 'Skapa kund', exact: true }).click({ timeout: 60_000 })
    await expect.poll(() => created.length, { timeout: 15_000 }).toBe(1)
  })
  expect(Object.values(created[0]).every(Boolean)).toBe(true)
  return created[0]
}
const switchesPath = '/admin/operations/switches'
async function switches(render: Render) {
  const view = (await import('@/app/admin/operations/switches/page')).default
  return render(view({ searchParams: Promise.resolve({}) }))
}
export async function approveSwitch(company: string, customer: Customer, render: Render) {
  const { readFirstZ03Status } = await import('@/lib/ediel/production/firstZ03Consent')
  const { approveFirstZ03Action } = await import('@/app/admin/platform/go-live/first-z03-actions')
  const { bindingId } = await readFirstZ03Status(company)
  expect(bindingId).toBeTruthy()
  const result = await submitScreen(await switches(render), switchesPath, async page => {
    await page.locator('[name=contract_choice]').selectOption(customer.id + '/' + customer.contractId)
    await page.locator('[name=first_z03]').check()
    await page.getByRole('button', { name: 'Godkänn första anmälan om leverantörsbyte' }).click()
  }, (_, entries) => redirect(approveFirstZ03Action.bind(null, company, bindingId!), postedForm(entries)))
  expect(result.beslut).toBe('anmalan-godkand')
}
export async function requestSignature({ id, contractId }: Customer, render: Render) {
  const signature = (await import('@/app/admin/customers/[id]/contracts/[contractId]/signature/page')).default
  const { sendContractSignatureLinkAction } = await import('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions')
  const html = await render(signature({ params: Promise.resolve({ id, contractId }), searchParams: Promise.resolve({}) }))
  const result = await submitScreen(html, '/admin/customers/' + id + '/contracts/' + contractId + '/signature',
    browser => browser.getByRole('button', { name: 'Skicka signeringslänk' }).click({ timeout: 60_000 }),
    (_, entries) => redirect(sendContractSignatureLinkAction, postedForm(entries)))
  expect(result.sent, result.error).toBe('1')
  expect(result.delivery).toBe('blocked_tenant_state')
}
export async function approveMail(company: string, user: string, render: Render) {
  const { readFirstMailView } = await import('@/lib/email/firstMailApproval')
  const { approveFirstMailAction } = await import('@/app/admin/platform/go-live/first-mail-actions')
  const { items, waiting, isOwner } = await readFirstMailView(company, user)
  expect(isOwner).toBe(true)
  expect(waiting).toBe(1)
  expect(items).toHaveLength(1)
  const { channel, id, approval } = items[0]
  expect(approval).toBeTruthy()
  const result = await submitScreen(await switches(render), switchesPath, async page => {
    await page.locator('[name=first_mail]').check()
    await page.getByRole('button', { name: 'Godkänn första mejlet till kund' }).click()
  }, (_, entries) => redirect(approveFirstMailAction.bind(null, company, channel, id, approval!.binding, approval!.basis), postedForm(entries)))
  expect(result.beslut).toBe('mejl-godkant')
  const delivery = await (await import('@/lib/email/emailOutbox')).sendTenantEmailNow(id)
  expect(delivery.ok, delivery.error ?? undefined).toBe(true)
}
export async function sign(mail: string, point: string, render: Render) {
  const token = mail.match(/\/sign\/contract\/([a-f0-9]{64})/)?.[1]
  expect(Boolean(token)).toBe(true)
  const agreement = (await import('@/app/sign/contract/[token]/page')).default
  const { signContractAction } = await import('@/app/sign/contract/[token]/actions')
  const screen = () => render(agreement({ params: Promise.resolve({ token: token! }) }))
  const terms = await screen()
  expect(terms.includes(point)).toBe(true)
  const result = await submitScreen(terms, '/sign/contract/' + token, async page => {
    await page.locator('[name=power_of_attorney_accepted]').check()
    await page.locator('[name=payment_obligation]').check()
    await page.getByRole('button', { name: 'Beställ el med betalningsskyldighet' }).click({ timeout: 60_000 })
  }, (_, entries) => redirect(signContractAction, postedForm(entries)))
  expect(result.signed, result.error).toBe('1')
  expect((await screen()).includes('Avtalet är signerat')).toBe(true)
}

export async function publishChannel(company: string, id: string, render: Render, channel: 'internal' | 'website') {
  const contracts = (await import('@/app/admin/contracts/page')).default
  const { publishContractChannelAction } = await import('@/app/admin/contracts/actions')
  const html = await render(contracts({ searchParams: Promise.resolve({ company_id: company }) }))
  return submitScreen(html, '/admin/contracts',
    browser => visibleButton(browser, channel === 'internal' ? 'Publicera för kundregistrering' : 'Publicera på hemsidan'), (fields, entries) => {
      expect(fields).toMatchObject({ company_id: company, id, channel })
      return redirect(publishContractChannelAction, postedForm(entries))
    })
}
