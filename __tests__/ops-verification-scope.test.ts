import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'

function report(script: string) {
  return execFileSync(process.execPath, ['scripts/' + script], { encoding: 'utf8' })
}

it('checks canonical onboarding through the split customer action module', () => {
  expect(report('gridex-canonical-onboarding-regression.cjs')).toContain('Canonical onboarding regression passed.')
})

it('states the limit of static checks and leaves runtime acceptance to staging', () => {
  const output = report('gridex-tenant-platform-e2e-contract-regression.cjs')
  expect(output).toMatch(/static source checks passed/i)
  expect(output).toMatch(/separate database-backed staging result/i)
})
