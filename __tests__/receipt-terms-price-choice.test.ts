import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import PriceModelFields from '@/components/admin/production/company/PriceModelFields'
import { saveProductionTerms } from '@/lib/production/settingsCommands'

const port = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/production/companySettings', () => ({ MANDATE_STEPS: [], readProductionSettings: port.read,
  productionSettingsErrorText: (x: {message:string}) => x.message }))
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

const actor = { companyId: 'company-a', actorUserId: 'authorised-user' }
function save(kind: string, previous: string, next?: string) {
  const prior = { price_model: { negativePrice: previous } }
  port.read.mockResolvedValue({ terms: { [kind]: prior } })
  port.rpc.mockResolvedValue({ error: null })
  const form = new FormData()
  form.set('kind', kind)
  if (next) {
    for (const [key, value] of Object.entries({ kind: 'quarter_hour', name: 'Testmodell', adjustment: '2',
      adjustment_direction: 'deduction', monthly_fee: '0', negative: next, approval: 'Ekonomi' })) {
      form.set('price_' + key, value)
    }
  }
  return saveProductionTerms(actor, form, false)
}

it('kräver ett aktivt nytt val för äldre mottagningsvillkor utan att byta modell i tysthet', () => {
  vi.stubGlobal('React', React)
  const render = (receiptTerms: boolean) => renderToStaticMarkup(React.createElement(PriceModelFields, {
    receiptTerms, current: { negativePrice: 'pay_negative' },
  }))
  const receipt = render(true)
  expect(receipt).not.toContain('value="pay_negative"')
  expect(receipt).toContain('value="pay_negative_spot_only"')
  expect(receipt).toMatch(/<option[^>]*value=""[^>]*selected=""[^>]*>Välj nytt/)
  expect(render(false)).toContain('value="pay_negative"')
})

it.each([['floor_zero', 'pay_negative'], ['pay_negative', undefined]])(
  'stoppar ny eller återanvänd äldre modell på servern (%s, %s)', async (before, next) => {
    expect(await save('receipt_terms', before!, next)).toMatch(/negativt pris/)
    expect(port.rpc).not.toHaveBeenCalled()
  })

it.each([['receipt_terms', 'floor_zero'], ['receipt_terms', 'pay_negative_spot_only'], ['production_contract', 'pay_negative']])(
  'sparar ett tillåtet val för %s, %s', async (kind, next) => {
    expect(await save(kind, 'pay_negative', next)).toBeNull()
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('ediel_save_production_terms_v1', expect.objectContaining({
      p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId, p_kind: kind,
      p_terms: expect.objectContaining({ priceModel: expect.objectContaining({ negativePrice: next }) }),
    }))
  })
