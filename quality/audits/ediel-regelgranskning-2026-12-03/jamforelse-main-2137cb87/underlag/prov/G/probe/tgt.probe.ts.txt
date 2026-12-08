import fs from 'node:fs'
import { it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import { getEdielTgtTestCases } from '@/lib/ediel/testing/tgtRegistry'
import { EDIEL_AGT_SUPPLIER_2026A_CASES } from '@/lib/ediel/testing/agtRegistry'
it('dump', () => {
  const t = getEdielTgtTestCases().map(c => ({ code: c.testCaseCode, role: c.roleCode, suite: c.suite, src: c.source, steps: c.expectedSteps.map(s => [s.stepNo, s.direction, s.actor, s.family, s.code, s.outcome ?? null, s.required]) }))
  const a = EDIEL_AGT_SUPPLIER_2026A_CASES.map(c => ({ code: c.testCaseCode, steps: c.expectedSteps.map(s => [s.stepNo, s.direction, s.actor, s.family, s.code]) }))
  fs.writeFileSync(__dirname + '/tgt.out.json', JSON.stringify({ t, a }, null, 0))
})
