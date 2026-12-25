// r4456: 19.4b. Läsfel och kompletteringar i administrationen.
import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ComponentType } from 'react'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, mount: false }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const index = hooks.index++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = value }]
  },
  useEffect(effect: () => void) { if (hooks.mount) effect() },
}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({}) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/inbound-mail/manualMailReviewQueue', () => ({
  getManualMailReviewQueue: async () => { throw Error('SQL_failed PRIVATE') },
}))

import Mail from '@/app/admin/mail-review/page'
import Brp from '@/app/admin/ediel/signed-brp-declarations/workspace'
import Customer from '@/app/admin/ediel/customer-source-agreements/workspace'
import Ai from '@/app/admin/ediel/ai-purpose-sources/workspace'
import Bilateral from '@/app/admin/ediel/bilateral-prodat-sources/workspace'
import Network from '@/app/admin/ediel/network-registry-sources/workspace'
import Supply from '@/app/admin/ediel/regulated-supply/workspace'
import Changes from '@/app/admin/ediel/requested-changes/workspace'
import Rescission from '@/app/admin/ediel/supply-rescission-sources/workspace'

afterEach(() => vi.unstubAllGlobals())

async function renderAfterLoad(view: ComponentType<never>, data: object, status: number) {
  const request = vi.fn(async () => Response.json(data, { status }))
  vi.stubGlobal('fetch', request)
  const props = {
    initialArtifactId: 'original', choices: [], agreements: [], gridAreas: [], contracts: [], messages: [],
    environments: [], periods: [], waiting: [], canArchive: false, canReview: false, canQueue: false
  }
  const render = () => {
    hooks.index = 0
    return renderToStaticMarkup(createElement(view as ComponentType<typeof props>, props))
  }
  hooks.slots.length = 0
  hooks.mount = true
  render()
  await new Promise(resolve => setTimeout(resolve, 0))
  hooks.mount = false
  expect(request).toHaveBeenCalledOnce()
  return render()
}

for (const view of [Brp, Customer, Ai, Bilateral, Network, Supply, Changes, Rescission]) {
  it(view.name + ' visar råd när behörighet saknas', async () => {
    const html = await renderAfterLoad(view, { error: 'ACCESS_DENIED PRIVATE' }, 403)
    expect(html).not.toContain('PRIVATE')
    expect(html).toMatch(/behörighet/i)
  })
}
for (const view of [Brp, Customer]) {
  it(view.name + ' förklarar även en okänd lucka', async () => {
    const html = await renderAfterLoad(view, { artifactId: 'original', status: 'held', missing: ['authentic_current_brp_purpose_issuer_representation_receipt', 'new_code'] }, 200)
    expect(html).not.toMatch(/>held<|issuer_required|new_code/)
    expect(html).toMatch(/kompletter/i)
    expect(html).toMatch(/utfärdar/i)
    expect(html).toMatch(/kontrollera/i)
  })
}
it('visar nästa steg vid läsfel i mejlkön', async () => {
  const html = renderToStaticMarkup(await Mail({ searchParams: Promise.resolve({}) }))
  expect(html).not.toContain('PRIVATE')
  expect(html).toContain('Försök igen')
})

it('behåller beskedet om väntande anvisning när koppling nekas', async () => {
  const error = 'Kopplingen kunde inte göras. Kontrollera att underlaget är godkänt och hör till en väntande anvisning i bolaget.'
  expect(await renderAfterLoad(Supply, { error }, 409)).toContain(error)
})

it('bevarar delgivningsfristen och förklarar avtalskontrollen även vid 409', async () => {
  const { sourceFailure } = await import('@/lib/admin/sourceFeedback')
  const error = 'Kontrollera delgivningen, sista svarsdag och tidigare åtaganden. Uteblivet svar får registreras först när fristen har gått ut.'
  expect(sourceFailure(409, { error }).message).toBe(error)
  const html = await renderAfterLoad(Brp, { status: 'held', missing: ['same_current_signed_contract_document_registry_scope'] }, 409)
  expect(html).toContain('nätregistret')
  expect(html).not.toContain('same_current_signed_contract_document_registry_scope')
})
