// r4456: NY.12, NY.54, NY.63
import { minimalPdf } from './minimalPdf'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'
import { expect } from 'vitest'
import type { Shot } from './ownerScreenshots'
import type { Page } from '@playwright/test'

// Retain the browser's real File bytes and defaults across the local action boundary.
export type Fields = [string, string | { bytes: number[], name: string, type: string }][]
export function postedForm(entries: Fields) {
  const data = new FormData()
  for (const [key, value] of entries) {
    if (typeof value === 'string') data.append(key, value)
    else if (value.name) data.append(key, new File([new Uint8Array(value.bytes)], value.name, {type:value.type}))
  }
  return data
}

export async function intakeScript() {
  const entry = resolve('components/admin/customers/offline-intake-entry.tsx')
  const sources: Record<string, string> = {
    [entry]: `import {createRoot} from 'react-dom/client'
      import Form from './CustomerIntakeForm'
      import {IntakeCompanyBinding} from './IntakeCompanyBinding'
      createRoot(document.querySelector('main')).render(<IntakeCompanyBinding companyId={window.props.companyId}>
        <Form {...window.props}/></IntakeCompanyBinding>)`,
    'next/link': "import { createElement } from 'react'; export default function Link({prefetch,...props}){return createElement('a',props)}",
    '@/app/admin/customers/actions': `export async function createCustomerAction(prev, form) {
      const pairs = []
      for (const [key,v] of form) pairs.push([key,typeof v === 'string' ? v :
        {bytes:Array.from(new Uint8Array(await v.arrayBuffer())),name:v.name,type:v.type}])
      return window.createCustomer(pairs)
    }`,
    '@/app/admin/customers/[id]/actions': 'export const createCustomerDataRequestPackageAction=()=>{throw Error("unexpected_request")}',
  }
  return bundleLocalForm(entry, sources)
}

export async function bundleLocalForm(entry: string, sources: Record<string, string>) {
  const build = await rolldown({
    input: entry, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': '"production"' } },
    plugins: [{
      name: 'local-action-bindings',
      resolveId(source) {
        if (Object.hasOwn(sources, source)) return source
        if (source.startsWith('@/')) {
          const base = resolve(source.slice(2))
          return ['.tsx', '.ts', '/index.ts'].map(ext => base + ext).find(f => existsSync(f))
        }
      },
      load(id) { return sources[id] },
    }],
  })
  try {
    const { output } = await build.generate({ format: 'iife' })
    return output[0].code
  } finally { await build.close() }
}

export async function register(page: Page, grid: string, point: string, price: number, chosen: boolean, shot?: Shot) {
  const section = (title: string) => page.locator('details.group').filter({
    has: page.locator('summary').filter({ hasText: title }),
  })
  const field = (name: string) => page.locator('[name="' + name + '"]')
  const fill = async (values: Record<string, string>) => {
    for (const [key, value] of Object.entries(values)) await field(key).fill(value)
  }
  await fill({firstName:'Syntetisk', lastName:'Kund', personalNumber:'199001011239', email:point+'@example.invalid'})
  await shot?.('01-kund', section('1. Kund'))
  await page.locator('summary').filter({ hasText: '2. Anläggning' }).click()
  await fill({street:'Street', postalCode:'12345', city:'Town', facilityId:point, meterPointId:point, gridAreaCode:'TES'})
  await field('gridOwnerId').selectOption(grid)
  await field('priceAreaCode').selectOption('SE3')
  await shot?.('02-anlaggning', section('2. Anläggning'))
  await page.locator('[data-contract-overrides] summary').click()
  await field('contractTypeOverride').selectOption('fixed')
  await fill({fixedPriceOrePerKwh:String(price), overrideReason:'Provavtal'})
  if (chosen) {
    await field('requestedStartMode').selectOption('specific_date')
    expect(await field('contractStartDate').evaluate(e => (e as HTMLInputElement).validity.valueMissing)).toBe(true)
    await field('contractStartDate').fill('2026-11-30')
  } else {
    expect(await field('requestedStartMode').inputValue()).toBe('earliest_possible')
    expect(await field('contractStartDate').count()).toBe(0)
  }
  expect(await page.locator('body').innerText()).toContain('Nätägaren bekräftar startdatumet')
  await page.locator('[name=contractSigningMethod][value=draft]').check()
  await shot?.('03-avtal', section('3. Avtal'))
  await page.locator('summary').filter({ hasText: '5. Dokument' }).click()
  expect(await page.locator('body').innerText()).toContain('Fullmakten ersätter inte kundens underskrift på avtalet.')
  await field('signedPowerOfAttorneyFile').setInputFiles({name:'fullmakt.pdf', mimeType:'application/pdf', buffer:minimalPdf()})
  await field('authorizationStatus').selectOption('signed')
  await fill({authorizationValidFrom:'2026-10-01',authorizationValidTo:'2027-01-31'})
  expect(await page.locator('form :invalid').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('name')))).toEqual([])
  await shot?.('04-fullmakt', section('5. Dokument'))
  await page.getByRole('button',{name:'Skapa kund',exact:true}).click()
}
