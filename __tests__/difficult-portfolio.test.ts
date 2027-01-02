import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { readListRows } from '@/lib/db/readListRows'
import { planGridOwnerReconciliation } from '@/lib/actor-registry/gridOwnerReconciliation'
import { difficultPortfolio } from './helpers/difficultPortfolio'

it('behåller felrader i rådata och isolerar dem först i visningen', () => {
  const {gridOwners, customers} = difficultPortfolio()
  expect(gridOwners).toHaveLength(350)
  expect(customers).toHaveLength(5000)
  expect(new Set(customers.map(c => c.number)).size).toBe(4999)
  expect(new Set(gridOwners.map(g => g.ediel_id)).size).toBe(349)
  expect(customers.some(c => !c.name)).toBe(true)
  expect(customers.some(c => c.name.length > 4000)).toBe(true)
  expect(customers.some(c => c.name.includes('Åsa Äng Öberg'))).toBe(true)
  expect(customers.some(c => c.created === '1970-01-01')).toBe(true)
  const log = vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    expect(readListRows('owners',gridOwners,z.object({ediel_id:z.string().regex(/^\d{5}$/)}))).toHaveLength(347)
    expect(readListRows('customers',customers,z.object({facilityId:z.string().regex(/^\d{18}$/)}))).toHaveLength(4997)
    expect(log).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(log.mock.calls)).not.toContain('Åsa')
  } finally { log.mockRestore() }
})

it('avstämningsjobbet når sista nätägaren efter trasiga och dubbla id utan att skriva', () => {
  const {gridOwners} = difficultPortfolio()
  const last = gridOwners[349]
  const run = () => planGridOwnerReconciliation({
    gridOwners, sourceKind:'companies_xml',
    actors:[{name:last.name,edielId:last.ediel_id,market:'EL',countryCode:'SE',
      roles:['grid_owner'],routes:[],certificates:[],raw:{}}],
  })
  const plan = run()
  expect(plan.counts.gridOwnersSeen).toBe(350)
  expect(plan.counts.flagged).toBeGreaterThanOrEqual(349)
  expect(plan.creates).toEqual([])
  expect([...plan.unchanged,...plan.updates].map(r=>r.gridOwnerId)).toEqual([last.id])
  expect(run()).toEqual(plan)
})
