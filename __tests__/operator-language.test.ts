import { expect, it } from 'vitest'
import { edielMessageTypeLabel, gridexBusinessMessageLabel } from '@/lib/ediel/businessLabels'
it.each([
  ['PRODAT','Z03','Avtalsärenden Z03'],
  ['UTILTS','E66','Mätvärden E66'],
  ['UTILTS_ERR','ERROR','Felsvar för mätvärden ERROR'],
  ['CONTRL','CONTRL','CONTRL'],
])('behåller koden och visar användbar text för %s', (family,code,label) => {
  expect(edielMessageTypeLabel(family,code)).toBe(label)
})
it('skiljer på leverantörsbyte och inflyttning i samma meddelandefamilj', () => {
  expect(gridexBusinessMessageLabel({family:'PRODAT',code:'Z03',subtype:'L'})).toBe('Leverantörsbyte')
  expect(gridexBusinessMessageLabel({family:'PRODAT',code:'Z03',subtype:'LK'})).toContain('Inflytt')
})
