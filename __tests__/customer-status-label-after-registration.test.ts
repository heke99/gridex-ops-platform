// H40: databasens kundstatus 'active' sätts redan vid registreringen och får inte visas som "Aktiv".
import { expect, it } from 'vitest'
import { customerStatusLabel } from '@/lib/customers/statusLabels'
import { customerStatusLabel as listLabel } from '@/app/admin/customers/page.part-1'

it('en nyss registrerad kund utan aktivt avtal kallas Registrerad', () => {
  expect(customerStatusLabel('active')).toBe('Registrerad')
  expect(listLabel('active')).toBe('Registrerad')
  expect(customerStatusLabel('active', { hasActiveContract: false })).toBe('Registrerad')
})
it('en kund med aktivt avtal är aktiv', () => {
  expect(customerStatusLabel('active', { hasActiveContract: true })).toBe('Aktiv kund')
  expect(listLabel('active', { hasActiveContract: true })).toBe('Aktiv')
})
it('kundlista och kundkort visar aldrig databasens kod', () => {
  for (const code of ['draft', 'pending_verification', 'active', 'inactive', 'moved', 'terminated', 'blocked', 'archived', 'okand_kod']) {
    for (const label of [customerStatusLabel(code), listLabel(code)]) {
      expect(label).not.toContain(code)
      expect(label).not.toContain('_')
    }
  }
  expect(customerStatusLabel('blocked')).toBe('Blockerad')
})
