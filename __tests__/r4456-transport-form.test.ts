// r4456: TR.05, TR.06, TR.07, TR.19, TR.23, TR.24, TR.26, C08
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import TransportReviewForm from '@/components/admin/operations/TransportReviewForm'

const checks = {
  'TR.05': ['spfPassed'],
  'TR.06': ['noticeDate', 'changeDate', 'bothAccepted'],
  'TR.07': ['prodatSingle', 'utiltsSingle', 'portalMatched'],
  'TR.19': ['newestFirst', 'newestPassed', 'olderPassed'],
  'TR.23': ['logDays', 'reconstructed', 'timestampLogged', 'partiesLogged', 'interchangeLogged', 'typeLogged', 'receiptLogged'],
  'TR.24': ['offsetSeconds', 'atomicSource'],
  'TR.26': ['certContact', 'techContact', 'addressesCurrent'],
  C08: ['certRef', 'listRef', 'sourceRef', 'trustVersion', 'party', 'listChecksum', 'checkedAt', 'fetchedAt', 'thisUpdate', 'nextUpdate', 'outcome'],
}

function renderForms() {
  const html = renderToStaticMarkup(createElement(TransportReviewForm, { action: async () => {} }))
  return html.match(/<form\b[\s\S]*?<\/form>/g) ?? []
}

describe('Transportkontroller', () => {
  it.each(Object.entries(checks))('%s skickar endast den egna kontrollen utan bolagsval', (rule, fields) => {
    const forms = renderForms()
    expect(forms).toHaveLength(8)
    const form = forms.find(f => f.includes('value="' + rule + '"'))!
    expect([...form.matchAll(/\bname="([^"]+)"/g)].map(m => m[1]).sort()).toEqual(['environment', 'rule', 'reference', ...fields].sort())
    const environment = form.match(/<select[^>]*name="environment".*?<\/select>/)?.[0]
    expect(environment).toContain('required')
    expect(environment).toMatch(/value="".*value="test".*value="production"/)
    expect(environment).not.toMatch(/selected="" value="(test|production)"|value="(test|production)" selected/)
    const reference = form.match(/<input[^>]*name="reference"[^>]*>/)?.[0]
    expect(reference).toContain('required')
    expect(reference).toMatch(/minlength="3"/i)
    expect(reference).toMatch(/maxlength="200"/i)
    for (const control of form.match(/<(input|select)\b[^>]*>/g) ?? []) {
      if (control.includes('type="hidden"')) continue
      if (control.includes('type="checkbox"')) expect(control).not.toMatch(/required|checked/)
      else expect(control).toContain('required')
    }
  })

  it('tillåter avvikelser och kräver källunderlag för spärrkontroll', () => {
    const forms = renderForms()
    expect(forms.find(f => f.includes('name="offsetSeconds"'))).toMatch(/<input(?=[^>]*name="offsetSeconds")(?=[^>]*step="any")[^>]*>/)
    const evidence = forms.find(f => f.includes('name="listChecksum"'))!
    expect(evidence.match(/type="datetime-local"/g)).toHaveLength(4)
    expect(evidence.match(/type="datetime-local"[^>]*step="60"/g)).toHaveLength(4)
    for (const outcome of ['good', 'revoked', 'unknown', 'error']) expect(evidence).toContain('value="' + outcome + '"')
    expect(evidence).toContain('{64}')
    expect(evidence).toContain('X01')
  })
})
