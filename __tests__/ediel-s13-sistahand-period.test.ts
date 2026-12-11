// ediel-rule: SISTAHAND-Z04A-FONSTER
// Steg 13: sistahandsleverantören som period från 2027-07-01 (v56-raden
// Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01, Ä4).
import { describe, expect, it } from 'vitest'
import { evaluateRule, getRule, periodAt } from '@/lib/ediel/rules/registry'

describe('sistahandsperioden från 2027-07-01', () => {
  it('har ingen period före 2027-07-01', () => {
    expect(() => periodAt('SISTAHAND-Z04A-FONSTER', '2027-06-30T12:00:00Z')).toThrow()
  })
  it('gäller från 2027-07-01 och citerar v56-raden (Ä4)', () => {
    const period = periodAt('SISTAHAND-Z04A-FONSTER', '2027-07-01T12:00:00Z')
    expect(period.giltigFran).toBe('2027-07-01')
    expect(period.matrisId).toEqual(['Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01'])
    expect(getRule('SISTAHAND-Z04A-FONSTER').scope.varianter).toEqual(['Z04A'])
  })
  it('Z04A får skickas tidigast dagen efter inflyttsdagen', () => {
    const at = '2027-08-01T12:00:00Z'
    expect(evaluateRule('SISTAHAND-Z04A-FONSTER', { sanddag: '2027-07-11', inflyttsdag: '2027-07-10' }, at).utfall.status).toBe('pass')
    expect(evaluateRule('SISTAHAND-Z04A-FONSTER', { sanddag: '2027-07-10', inflyttsdag: '2027-07-10' }, at).utfall.status).toBe('fail')
  })
})
