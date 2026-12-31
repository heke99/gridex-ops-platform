// Beslutsformuläret visar vad som stoppas innan det sparas, och mixavtalets prisintervall går att välja.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { decisionScopeText, DecisionScopeField, WithdrawalDecisionForm } from '@/app/admin/customers/[id]/withdrawal-decision-form'
import { MixedIntervalField } from '@/components/admin/customers/contracts/MixedIntervalField'

const names = { 'site:a': 'Storgatan 1', 'metering_point:m': 'mätpunkt 735 på Storgatan 1', 'contract:k': 'avtalet Fast pris' }
const options = React.createElement('option', { value: 'site:a' }, 'Storgatan 1')
const render = (defaultTarget: string) => renderToStaticMarkup(React.createElement(WithdrawalDecisionForm, {
  customerId: 'kund', intentId: 'val', defaultTarget, options, scopeNames: names, fields: null,
  previewAction: vi.fn(), saveAction: vi.fn(), fallbackAction: vi.fn(),
}))

describe('vad beslutet gäller', () => {
  it.each([['customer:', 'Gäller hela kunden.'], ['site:a', 'Gäller bara Storgatan 1.'], ['metering_point:m', 'Gäller bara mätpunkt 735 på Storgatan 1.'], ['contract:k', 'Gäller bara avtalet Fast pris.']])('%s visas före sparandet', (target, text) => {
    expect(render(target)).toContain(text)
    expect(renderToStaticMarkup(React.createElement(DecisionScopeField, { defaultTarget: target, options, names }))).toContain(text)
  })
  it('säger aldrig att ett okänt val är begränsat', () => {
    expect(decisionScopeText('site:okänd', names)).toBe('Välj vad beslutet gäller.')
  })
})

it('prisintervallet visas och är obligatoriskt bara för mix', () => {
  const mixed = renderToStaticMarkup(React.createElement(MixedIntervalField, { contractType: 'mixed', value: 'hourly' }))
  expect(mixed).toMatch(/<select name="mixed_interval_resolution" required/)
  expect(mixed).toContain('<option value="hourly" selected="">Per timme</option>')
  expect(renderToStaticMarkup(React.createElement(MixedIntervalField, { contractType: 'fixed' }))).not.toContain('<select')
})
