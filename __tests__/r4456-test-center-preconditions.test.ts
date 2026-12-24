// r4456: NY.33
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { checkTestStart, requiresTestSetup } from '@/lib/ediel/testing/testStart'
import TestStartFields from '@/app/admin/ediel/system-tests/TestStartFields'

const history: Record<string, string>[] = []
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect(company: string, table: string) {
    expect(table).toBe('ediel_test_runs')
    let rows = history.filter(r => r.company_id === company)
    return {
      eq(k: string, v: string) { rows = rows.filter(r => r[k] === v); return this },
      in(k: string, v: string[]) { rows = rows.filter(r => v.includes(r[k])); return this },
      order() { return this }, limit() { return this },
      maybeSingle() { return { data: rows[0] ?? null } },
    }
  },
}))

const fields = (code: string) => renderToStaticMarkup(createElement(TestStartFields, { code }))
it.each(['9.1.1', '9.2.1', '2.1.1', '2.1.3'])('%s kräver verifierat utgångsläge och sparar referensen', async code => {
  const form = new FormData()
  expect(requiresTestSetup(code)).toBe(true)
  expect(fields(code)).toContain('required')
  expect(await checkTestStart(code, 'kund-a', form)).toBeNull()
  form.set('testEvidence', 'PROV-42')
  expect(await checkTestStart(code, 'kund-a', form)).toBeNull()
  form.set('testSetup', code)
  expect(await checkTestStart(code, 'kund-a', form)).toContain('PROV-42')
  form.set('testSetup', 'fel')
  expect(await checkTestStart(code, 'kund-a', form)).toBeNull()
})
it('kräver avslutat 2.1.1 i rätt bolag och miljö före 2.4.1', async () => {
  const row = { id: 'prov-1', company_id: 'kund-a', role_code: 'supplier', test_suite: 'PRODAT', environment: 'test',
    environment_type: 'tgt_test', test_case_code: '2.1.1', status: 'passed' }
  history.push(row)
  const start = (company: string) => checkTestStart('2.4.1', company, new FormData())
  expect(await start('kund-b')).toBeNull()
  expect(await start('eget')).toBeNull()
  expect(await start('kund-a')).toContain('prov-1')
  row.environment_type = 'agt_test'
  expect(await start('kund-a')).toBeNull()
  row.environment_type = 'tgt_test'
  row.status = 'running'
  expect(await start('kund-a')).toBeNull()
})
it('rekommendationer är inte hinder och L7 visar båda alternativen', async () => {
  expect(fields('2.3.1')).toContain('2.4.2')
  expect(await checkTestStart('2.3.1', 'kund-a', new FormData())).toBe('')
  expect(fields('L7')).toMatch(/Z09F.*Z09G/)
  expect(fields('9.1.1')).toMatch(/aktivt tillstånd/)
  expect(fields('2.1.1')).toMatch(/profil.*M.*månad/)
})
