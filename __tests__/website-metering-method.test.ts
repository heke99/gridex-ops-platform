import { expect, it } from 'vitest'
import { websiteMeteringOffer, websiteMeteringEvidence } from '@/lib/website/meteringMethod'

const offer = { energy_direction: 'consumption', contract_type: 'fixed', pricing_snapshot: { interval_resolution: 'fixed' } } as const
const posted = (method: {code: string, text: string}) => ({ requested_metering_method: method.code, metering_method_text: method.text })

it.each([
  ['fixed', 'fixed', 'Z03'], ['variable_monthly', 'monthly', 'Z03'],
  ['variable_hourly', 'hourly', 'Z04'], ['variable_quarterly', 'quarterly', 'Z04'],
] as const)('uses the displayed %s terms only when both method and exact text agree', (contract_type, interval_resolution, code) => {
  const price = { ...offer, contract_type, pricing_snapshot: { interval_resolution } }
  const displayed = websiteMeteringOffer(price)?.metering_method
  expect(displayed?.code).toBe(code)
  const payload = posted(displayed!)
  expect(websiteMeteringEvidence(price, payload)).toEqual(payload)
  for (const bad of [null, {}, { requested_metering_method: code }, { ...payload, metering_method_text: displayed!.text + ' ' },
    { ...payload, requested_metering_method: code === 'Z03' ? 'Z04' : 'Z03' }]) {
    expect(websiteMeteringEvidence(price, bad)).toBeNull()
  }
})
it('requires an explicit answer with the text of that choice for an undecided price', () => {
  const price = { ...offer, contract_type: 'mixed', pricing_snapshot: {} }
  const display = websiteMeteringOffer(price)
  expect(display?.metering_method).toBeUndefined()
  const choices = display!.metering_method_options!
  expect(choices.map(c => c.code)).toEqual(['Z03','Z04'])
  for (const choice of choices) expect(websiteMeteringEvidence(price, posted(choice))).toEqual(posted(choice))
  expect(websiteMeteringEvidence(price, { ...posted(choices[0]), requested_metering_method: choices[1].code })).toBeNull()
  expect(websiteMeteringEvidence(price, {})).toBeNull()
})
it('never accepts a consumption method on a production contract', () => {
  for (const price of [{ ...offer, energy_direction: 'production' }, { ...offer, pricing_snapshot: { pricing: { energy_direction: 'production' } } }]) {
    expect(websiteMeteringOffer(price)).toBeNull()
    expect(websiteMeteringEvidence(price, posted(websiteMeteringOffer(offer)!.metering_method!))).toBeNull()
  }
})
