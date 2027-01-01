import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { ProductionAttestationPanel } from '@/components/admin/go-live/ProductionAttestationPanel'
import type { ProductionAttestationView } from '@/lib/ediel/productionAttestation'

vi.mock('@/app/admin/platform/go-live/approval-actions', () => ({
  attestCompanyProductionAction: vi.fn(), withdrawProductionAttestationAction: vi.fn(),
}))
vi.mock('@/lib/ediel/productionActivation', () => ({ ROLE_LABEL: { supplier: 'Elleverantör', esco: 'Energitjänstföretag' } }))
vi.mock('@/components/admin/go-live/ProductionApprovalButton', () => ({ default: () => null }))

const companyId = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
const setting = 'EDIEL_INITIAL_ATTESTATION_SUGGESTION'
const entry = { actorRole: 'supplier', messageFamily: 'PRODAT', identity: { legalEdielId: '91111' }, approved: false, basis: null } as const
const view: ProductionAttestationView = {
  companyId, mayAttest: true, digest: 'example', items: [entry, { ...entry, actorRole: 'esco', messageFamily: 'UTILTS' }],
  platform: [{ type: 'TGT', met: false, basis: null }], attestations: [],
}
const render = (source = view, live = false, id = companyId) => renderToStaticMarkup(createElement(ProductionAttestationPanel, {
  companyId: id, live, view: source, gaps: [], options: null,
}))
afterEach(() => { vi.unstubAllEnvs() })

it('visar en redigerbar hänvisning utan att intyga något eller sätta ett provdatum', () => {
  vi.stubEnv(setting, companyId + '|91111|Juni 2026')
  const html = render()
  expect(html).toMatch(/<details[^>]* open=""/)
  expect(html).toMatch(/<input(?=[^>]*name="reference")(?=[^>]*value="Juni 2026")[^>]*>/)
  for (const name of ['attest', 'platform', 'tested_on']) {
    const field = html.match(new RegExp('<input[^>]*name="' + name + '"[^>]*>'))?.[0]
    expect(field).toBeDefined()
    expect(field).not.toContain('checked')
    if (name === 'tested_on') expect(field).not.toContain('value=')
  }
})

it('visar inget förslag för andra bolag, blandade id, befintligt godkännande eller saknad behörighet', () => {
  vi.stubEnv(setting, companyId + '|91111|Juni 2026')
  for (const html of [
    render({ ...view, companyId: otherId }, false, otherId), render({ ...view, companyId: otherId }),
    render({ ...view, items: [entry, { ...entry, identity: { legalEdielId: '92222', transportAgentEdielId: '91111' } }] }),
    render({ ...view, items: [{ ...entry, approved: true }] }), render(view, true), render({ ...view, mayAttest: false }),
  ]) expect(html).not.toContain('Juni 2026')
})

it('lämnar rutan tom vid ofullständig eller felaktig inställning', () => {
  for (const value of [undefined, '', 'Juni 2026', companyId + '|91111|Juni 2026|extra', companyId + '|91111|Juni 2026\nextra']) {
    vi.stubEnv(setting, value)
    expect(render()).not.toContain('Juni 2026')
  }
})

it('visar vägen till godkännaren innan bolaget sätts i drift', () => {
  expect(render()).toContain('href="#godkannare"')
  expect(render()).toContain('driftkontakt')
  expect(render(view, true)).not.toContain('href="#godkannare"')
})
