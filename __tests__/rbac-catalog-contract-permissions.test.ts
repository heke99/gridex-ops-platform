// Plan 20261219 row 11v: every contract permission the database checks
// (gridex_assert_contract_permission) has a catalog entry, so the role editor
// shows the database's own name and risk instead of a generated "Contracts Close".
import { describe, expect, it } from 'vitest'
import { getPermissionMeta, sortPermissions } from '@/lib/rbac/catalog'

describe('rbac catalog: contract permissions used by the database', () => {
  it('contracts.close is "Stäng avtal", high risk, in the Avtal area', () => {
    expect(getPermissionMeta('contracts.close')).toEqual({
      key: 'contracts.close',
      label: 'Stäng avtal',
      description: 'Kan terminalt stänga en avtalsprodukt för all nyförsäljning.',
      area: 'Avtal',
      risk: 'high',
    })
  })

  it.each([
    ['contracts.permissions.manage', 'Hantera avtalskanalbehörigheter', 'high'],
    ['contracts.publish.internal', 'Publicera avtal internt', 'high'],
    ['contracts.publish.website', 'Publicera avtal på hemsida', 'high'],
    ['contracts.publish.api', 'Publicera avtal i API', 'high'],
  ] as const)('%s has the database label and is grouped with Avtal', (key, label, risk) => {
    const meta = getPermissionMeta(key)
    expect(meta).toMatchObject({ key, label, area: 'Avtal', risk })
    expect(meta.description).not.toContain('Ingen manuell beskrivning')
  })

  it('sorts contracts.close among the other contract permissions', () => {
    const sorted = sortPermissions([{ key: 'customers.read' }, { key: 'contracts.close' }, { key: 'contracts.read' }])
    expect(sorted.map(p => getPermissionMeta(p.key).area)).toEqual(['Avtal', 'Avtal', 'Kunder'])
  })
})
