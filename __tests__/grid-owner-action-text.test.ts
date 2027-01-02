import { expect, it } from 'vitest'
import { gridOwnerActionText, gridOwnerActions } from '@/lib/ediel/gridOwnerActionText'

it.each([
  ['weak_key', 'För svag nyckel', 'nätägaren', 'nya certifikatet'],
  ['route_unclear', 'Oklar sändningsväg', 'registeransvariga', 'kontrollera vägen'],
  ['address_ambiguous', 'Oklar sändningsväg', 'registeransvariga', 'kontrollera vägen'],
  ['certificate_revoked', 'Spärrat certifikat', 'nätägaren', 'spärrlista'],
  ['details_conflict', 'Uppgifterna stämmer inte', 'registeransvariga', 'granskar'],
  ['inventory', 'Uppgifterna stämmer inte', 'registeransvariga', 'granskar'],
  ['route_mismatch', 'Uppgifterna stämmer inte', 'registeransvariga', 'granskar'],
])('förklarar stoppet %s utan att skriva ut orsaksnyckeln', (reason, title, who, next) => {
  const item = gridOwnerActionText(reason)!
  expect(item.title).toBe(title)
  expect(item.action).toContain(who)
  expect(item.next).toContain(next)
  expect([item.title, item.problem, item.action, item.next].join(' ')).not.toContain(reason)
})

it('ger högst en förklaring och gissar inte vid en okänd orsak', () => {
  const codes = gridOwnerActions.flatMap(item => [...item.reasons])
  expect(new Set(codes).size).toBe(codes.length)
  for (const reason of [null, '', 'not_finished', 'constructor', 'okänd']) expect(gridOwnerActionText(reason)).toBeUndefined()
})
