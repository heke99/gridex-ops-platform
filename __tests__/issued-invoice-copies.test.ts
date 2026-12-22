// FK-06: the copy is saved right after the issuing command, and can never fail it
import { beforeEach, describe, expect, it, vi } from 'vitest'

const callbacks = vi.hoisted(() => [] as (() => Promise<void>)[])
const after = vi.hoisted(() => vi.fn())
const save = vi.hoisted(() => vi.fn())
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after }))
vi.mock('@/lib/customer-portal/invoicePdfCopyResponse', () => ({ saveMissingInvoiceCopies: save }))
import { saveInvoiceCopiesAfterIssue } from '@/lib/billing/issuedInvoiceCopies'

const company = '00000000-0000-4000-8000-00000000000a'
beforeEach(() => {
  callbacks.length = 0
  after.mockReset().mockImplementation((run: () => Promise<void>) => { callbacks.push(run) })
  save.mockReset().mockResolvedValue({ saved: 1, failed: 0 })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('saveInvoiceCopiesAfterIssue', () => {
  it('saves this company\'s copies once the response is finished, not before', async () => {
    saveInvoiceCopiesAfterIssue(company)
    expect(save).not.toHaveBeenCalled()
    await callbacks[0]()
    expect(save).toHaveBeenCalledExactlyOnceWith(company, expect.any(Date))
  })
  it('swallows a failed save and a missing request, so the issue is unaffected', async () => {
    save.mockRejectedValue(new Error('storage down'))
    saveInvoiceCopiesAfterIssue(company)
    await expect(callbacks[0]()).resolves.toBeUndefined()
    after.mockImplementation(() => { throw new Error('outside a request scope') })
    expect(() => saveInvoiceCopiesAfterIssue(company)).not.toThrow()
  })
})
