// r4456: NY.32, R5.25
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import BiResult from '@/app/admin/ediel/bi-list/BiResult'

const preview = {
  day: '2026-03-04', effective: '2026-02-01', role: 'DDQ' as const, recipient:'40001', environment:'test',
  rows: Array.from({length:51}, (_,i)=>({ point:'P'+(i+1), area:'TES', network:'41001', agency:'89' })),
  needsReview:true,
}

it('öppnar på första sidan och behåller varning när rader saknas', () => {
  const html = renderToStaticMarkup(createElement(BiResult,{result:preview}))
  expect(html).toContain('1–50 av 51')
  expect(html).toContain('Vissa rader har utelämnats')
  expect(html).toContain('P50')
  expect(html).not.toContain('P51')
  expect(html).toContain('Nästa')
})

it('visar ingen tabell med otillåtna uppgifter', () => {
  const html = renderToStaticMarkup(createElement(BiResult,{result:{...preview,rows:[]}}))
  expect(html).toContain('Inga rader kunde visas')
  expect(html).not.toContain('<table')
})
