import { isValidElement, type ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import ContractFields from '@/components/admin/customers/contracts/ContractSiteFields'
import RequestFields from '@/app/admin/customer-info-requests/CustomerResourceSelects'
import { confirmedPointSite, siteFromSelectedPoint } from '@/lib/customers/siteFromSelectedPoint'

const sites = [{ id: 'a' }, { id: 'b' }]
const point = { id: 'm', siteId: 'b', confirmedSiteId: 'b' }

it('requires a single matching point and site in the current selection', () => {
  expect(siteFromSelectedPoint('m', [point], sites)).toBe('b')
  expect(siteFromSelectedPoint('', [point], sites)).toBe('')
  expect(siteFromSelectedPoint('m', [], sites)).toBe('')
  expect(siteFromSelectedPoint('m', [point, point], sites)).toBe('')
  expect(siteFromSelectedPoint('m', [point], [sites[0]])).toBe('')
  expect(siteFromSelectedPoint('m', [point], [...sites, sites[1]])).toBe('')
  expect(siteFromSelectedPoint('m', [{...point, confirmedSiteId: null}], sites)).toBe('')
})

it('does not infer from a missing or contradictory customer or site', () => {
  const meter = { site_id: 'a', customer_id: 'own', customer_site_id: 'a' }
  expect(confirmedPointSite(meter, 'own')).toBe('a')
  expect(confirmedPointSite(meter, 'other')).toBeNull()
  expect(confirmedPointSite(meter, null)).toBeNull()
  expect(confirmedPointSite({...meter, customer_id: null}, 'own')).toBeNull()
  expect(confirmedPointSite({...meter, customer_site_id: 'b'}, 'own')).toBeNull()
  expect(confirmedPointSite({...meter, site_id: null}, 'own')).toBeNull()
})

// Exercise the actual select handlers, retaining state across renders without a DOM.
const hooks = vi.hoisted(() => ({ index: 0, values: [] as string[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: string | (() => string)) {
    const index = hooks.index++
    hooks.values[index] ??= typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: string) => { hooks.values[index] = next }]
  },
}))

type Select = { name: string; value: string; onChange: (event: { target: { value: string } }) => void }

function selects(node: ReactNode): Select[] {
  if (Array.isArray(node)) return node.flatMap(selects)
  if (!isValidElement<Select & { children?: ReactNode }>(node)) return []
  return node.type === 'select' ? [node.props] : selects(node.props.children)
}

it.each(['contract', 'request'])('fills the visible site in %s, never picks a point and clears stale choices', kind => {
  const customers = ['own','other'].map(id => ({ id, label: id, sublabel: null }))
  const options = sites.map(({ id }) => ({ id, label: id, sublabel: null, customerId: 'own' }))
  const points = options.map(({ id }) => ({ id: 'm'+id, label: 'm'+id, sublabel: null, customerId: 'own', siteId: id, confirmedSiteId: id }))
  hooks.values = []
  function fields() {
    hooks.index = 0
    const tree = kind === 'contract'
      ? ContractFields({ sites: options, meteringPoints: points, className: '' })
      : RequestFields({ customers, initialCustomerId: 'own', sites: options, meteringPoints: points })
    return Object.fromEntries(selects(tree).map(field => [field.name, field]))
  }
  function change(name: string, value: string) {
    fields()[name].onChange({ target: { value } })
  }
  expect(fields().site_id.value).toBe('')
  change('metering_point_id', 'mb')
  expect(fields().site_id.value).toBe('b')
  change('metering_point_id', '')
  expect(fields().site_id.value).toBe('')
  change('site_id', 'a')
  expect(fields().metering_point_id.value).toBe('')
  change('metering_point_id', 'ma')
  change('metering_point_id', '')
  expect(fields().site_id.value).toBe('a')
  change('metering_point_id', 'ma')
  change('site_id', 'b')
  expect(fields().metering_point_id.value).toBe('')
  if (kind === 'request') {
    change('metering_point_id', 'mb')
    change('customer_id', 'other')
    expect(fields().site_id.value).toBe('')
    expect(fields().metering_point_id.value).toBe('')
  }
})
