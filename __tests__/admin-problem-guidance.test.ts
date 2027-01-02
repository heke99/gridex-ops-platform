import { expect, it, vi } from 'vitest'
import { adminProblem } from '@/lib/admin/adminProblem'

it.each([
  ['read','Ladda om sidan en gång'], ['access','valt bolag'], ['repair','hjälper inte'],
  ['verify','Upprepa inte åtgärden'], ['input','Kontrollera uppgifterna'],
] as const)('ger råd för %s och loggar samma fasta kod utan underlaget', (action, expected) => {
  const logger = vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    const message = adminProblem('GX-TEST', 'Historik för Åsa kunde inte läsas. Försök igen.', action)
    expect(message).toContain(expected)
    expect(message).toContain('GX-TEST')
    expect(message).not.toContain('Försök igen.')
    expect(logger.mock.calls).toEqual([['gridex_admin_problem',{code:'GX-TEST',action}]])
    expect(adminProblem('GX-test@example.invalid','Text')).toContain('GX-ADMIN')
    expect(JSON.stringify(logger.mock.calls)).not.toContain('example.invalid')
  } finally {logger.mockRestore()}
})

it('avråder från att upprepa ett osäkert beslut utan motstridiga råd',()=>{
  const result = adminProblem('GX-DECISION','Kontrollera uppgifterna och försök igen.','verify')
  expect(result).toContain('Kontrollera uppgifterna. Läs in statusen')
  expect(result).not.toMatch(/försök igen/i)
  expect(result).toContain('Upprepa inte åtgärden')
})
