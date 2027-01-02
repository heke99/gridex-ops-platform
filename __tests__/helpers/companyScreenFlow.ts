import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'
import { expect } from 'vitest'
import { offlineAdmin, origin } from './adminWorkflowBrowser'

export const companyStartMigrations = ['20270120680646_company_start_defaults', '20270120680651_request_saved_contract_signature',
  '20270120680652_initial_company_contact', '20270120680658_shared_outbound_pause',
  '20270120680661_saved_signature_membership_dates', '20270120680663_company_admin_reception',
  '20270120680665_mail_pause_reason', '20270120680680_metering_overview_requires_binding']

// Samma formulär och serveråtgärd som på bolagslistan. Ersätt bara länken
// till Nexts server med en lokal koppling från Chromium till provprocessen.
export async function creation(key = randomUUID() as string) {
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
            provisionKey={${JSON.stringify(key)}} createAction={form=>window.register([...form])}/>)`
      },
    }],
  })
  try {
    const { output } = await bundle.generate({ format: 'iife' })
    return '<main></main><script>' + output[0].code + '</script>'
  } finally { await bundle.close() }
}

export async function createFromScreen<T extends { ok: boolean; message: string }>(
  defaults: FormData, submit: (data: FormData) => Promise<T>,
): Promise<T> {
  const submitted: T[] = []
  await offlineAdmin(() => creation(String(defaults.get('provision_key'))), async page => {
    await page.exposeFunction('register', async (entries: [string, string][]) => {
      const data = new FormData()
      for (const [k,v] of entries) data.append(k, v)
      const result = await submit(data)
      submitted.push(result)
      return result
    })
    await page.goto(origin + '/admin/companies')
    for (const [key, value] of defaults) {
      if (key !== 'provision_key') await page.locator('input[name="' + key + '"]').fill(String(value))
    }
    await page.getByRole('button', { name: 'Skapa bolag', exact: true }).click({ timeout: 60_000 })
    await page.getByRole('alert').waitFor({ timeout: 60_000 })
  })
  expect(submitted).toHaveLength(1)
  return submitted[0]
}

export async function submitScreen<T>(html: string, pathname: string,
  interact: (page: import('@playwright/test').Page) => Promise<void>,
  submit: (values: Record<string, string>, entries: [string, string][]) => Promise<T>,
): Promise<T> {
  const submitted: T[] = []
  await offlineAdmin(async () => html + `<script>document.addEventListener('submit',async e=>{
    e.preventDefault()
    await window.approve([...new FormData(e.target,e.submitter)])
    document.body.dataset.finished='true'
  })</script>`, async page => {
    await page.exposeFunction('approve', async (entries: [string, string][]) => {
      const values = Object.fromEntries(entries)
      submitted.push(await submit(values, entries))
    })
    await page.goto(origin + pathname)
    await interact(page)
    await page.locator('body[data-finished]').waitFor({ timeout: 60_000 })
  })
  expect(submitted).toHaveLength(1)
  return submitted[0]
}

export async function approvalFromScreen<T>(html: string, choice: {
  company_id: string; capability: string; route_profile_id: string
}, submit: (values: Record<string, string>) => Promise<T>) {
  return submitScreen(html, '/admin/platform/go-live/' + choice.company_id, async page => {
    const button = page.getByRole('button', { name: 'Kontrollera och aktivera', exact: true })
    const form = page.locator('form').filter({ has: button })
    await form.locator('select[name="capability"]').selectOption(choice.capability)
    await form.locator('select[name="route_profile_id"]').selectOption(choice.route_profile_id)
    await button.click()
  }, values => {
    expect(values).toMatchObject(choice)
    return submit(values)
  })
}
