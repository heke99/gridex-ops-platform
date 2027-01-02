import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { readMeteringFile } from '@/lib/metering/mailRequest/readFile'
import { resolveCustomerSiteGridOwner } from '@/lib/customer-operations/automation.part-1'

const { mode, verification, fallback } = vi.hoisted(() => ({ mode: { current: '' }, verification: vi.fn(), fallback: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({
  select(){ return this }, eq(){ return this }, maybeSingle: async () => ({ data:{ id:'site', grid_owner_id:'owner', facility_id:'facility' } }),
}) } }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerFacilityVerification: verification }))
vi.mock('@/lib/energy/resolver', () => ({ resolveEnergyContext: fallback }))
vi.mock('node:worker_threads', async importOriginal => ({
  ...await importOriginal<typeof import('node:worker_threads')>(),
  Worker: class extends EventEmitter {
    constructor() {
      super()
      queueMicrotask(() => {
        if (mode.current === 'error') this.emit('error', new Error('interna uppgifter'))
        else if (mode.current === 'exit') this.emit('exit', 1)
        else if (mode.current === 'exception') this.emit('message', { status: 'needs_review', reasons: ['document_parse_failed'] })
        else this.emit('message', mode.current === 'broken' ? {} : {status:'completed',tables:[{name:'ok',rows:[['12']]}]})
      })
    }
    async terminate() { return 0 }
  },
}))
it.each(['error','exit','broken','exception'])('tekniskt läsfel %s ska gå att försöka igen utan filavslag', async key => {
  const b = Buffer.from('504b0304000000000000','hex')
  const file = { mimePart: 1, filename:'svar.xlsx', contentType:'', contentBase64:b.toString('base64'), sha256:createHash('sha256').update(b).digest('hex') }
  mode.current = key
  await expect(readMeteringFile(file)).rejects.toMatchObject({code:'metering_reader_unavailable'})
  mode.current = 'ok'
  expect((await readMeteringFile(file)).kind).toBe('table')
})
it('avbruten registerkontroll får inte byta till en annan nätägare eller adressmatchning',async () => {
  verification.mockRejectedValueOnce(new Error('intern databastext'))
  await expect(resolveCustomerSiteGridOwner({companyId:'company',customerId:'customer',siteId:'site'}))
    .rejects.toMatchObject({code:'grid_owner_lookup_unavailable'})
  expect(fallback).not.toHaveBeenCalled()
})
it('avbruten adressmatchning skickas tillbaka till kön utan kundåtgärd', async () => {
  verification.mockResolvedValueOnce(null)
  fallback.mockResolvedValueOnce({resolutionStatus:'failed',automationAllowed:false,warnings:[]})
  await expect(resolveCustomerSiteGridOwner({companyId:'company',customerId:'customer',siteId:'site'}))
    .rejects.toMatchObject({code:'grid_owner_lookup_unavailable'})
})
