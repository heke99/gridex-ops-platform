// MAIN05.02. The export can start empty, or lose some or all invoices to an Article 18 hold.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createInvoiceFile, type InvoiceFileIntentScope } from '@/lib/billing/invoiceFileExport'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), operational: vi.fn(), outbound: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: io.operational }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: io.outbound }))

const id = (n: number) => `38100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const input = { companyId: id(1), actorUserId: id(2), billingMonth: '2026-02', exportIntentId: id(3) }
const sha = 'a'.repeat(64)
const group = { invoiceId: id(4), reviewHash: sha }
const date = '2026-03-01T10:00:00.000Z'
const item = { itemId: id(5), reviewHash: sha, approvedAt: date, approvedBy: id(6) }
const run = (scope: Pick<InvoiceFileIntentScope, 'selection' | 'groups'>) =>
  createInvoiceFile({ ...input, exportIntentScope: { provider: 'file_export', environment: 'test', ...scope } })

const read = 'gridex_read_invoice_file_intent_v2'
const prepare = 'gridex_prepare_mixed_invoice_month_file_v1'
const hold = 'gridex_hold_restricted_invoice_exports_v1'
const active = 'gridex_invoice_export_active_holds_v1'
const receipt = {
  fileId: id(7), provider: 'file_export', environment: 'test', createdAt: date, rowCount: 1, rowsSha256: sha,
  artifacts: [{ format: 'json', fileName: 'invoice.json', contentType: 'application/json',
    byteLength: 2, sha256: sha, rendererVersion: 'test' }],
}

function holds(heldItemIds: string[], heldGroupInvoiceIds: string[], replay = false) {
  const held = { heldItemIds, heldGroupInvoiceIds, restrictedTransferredItemIds: [] }
  io.rpc.mockImplementation(async (name: string) => {
    if (name === active || name === hold) return { data: held, error: null }
    if (name === read) return { data: replay ? { ...receipt, replayed: true } : null, error: null }
    if (name === prepare) return { data: { ...receipt, replayed: false }, error: null }
    throw new Error('Unexpected RPC ' + name)
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  io.from.mockImplementation((table: string) => {
    expect(table).toBe('companies')
    return {
      select() { return this },
      eq(key: string, value: string) {
        expect([key, value]).toEqual(['id', input.companyId])
        return this
      },
      async maybeSingle() {
        return { data: { invoice_export_enabled: true, invoice_export_target_system: 'file_export', billing_provider_environment: 'test' }, error: null }
      },
    }
  })
})

describe('MAIN05.02 invoice file selection', () => {
  it.each([{ selection: [] }, { selection: [], groups: [] }])('reports an empty request without issuing numbers or files %#', async scope => {
    await expect(run(scope)).rejects.toMatchObject({ code: 'invoice_file_empty' })
    expect(io.operational).toHaveBeenCalledWith(input.companyId)
    expect(io.outbound).toHaveBeenCalledWith({ companyId: input.companyId, channel: 'invoice_export' })
    expect(io.from).toHaveBeenCalledWith('companies')
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('keeps the write gate ahead of the empty selection result', async () => {
    io.operational.mockRejectedValueOnce(new Error('company_paused'))
    await expect(run({ selection: [] })).rejects.toThrow('company_paused')
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it.each([
    { selection: [item] },
    { selection: [], groups: [group] },
    { selection: [item], groups: [group] },
  ])('keeps the restriction error when every selection is held %#', async scope => {
    holds(scope.selection.map(i => i.itemId), scope.groups?.map(g => g.invoiceId) ?? [])
    await expect(run(scope)).rejects.toMatchObject({ code: 'invoice_file_all_restricted' })
    expect(io.rpc.mock.calls.map(([name]) => name)).toEqual([active, hold, active])
  })

  it('exports a group on its own', async () => {
    holds([], [])
    const result = await run({ selection: [], groups: [group] })
    expect(result).toMatchObject({ rowCount: 1, replayed: false })
    expect(result).not.toHaveProperty('heldForReview')
    expect(io.rpc).toHaveBeenCalledWith(prepare, expect.objectContaining({ p_selection: [{ kind: 'group', ...group }] }))
  })

  it('keeps a group and its hold count when the individual is held, including on replay', async () => {
    const scope = { selection: [item], groups: [group] }
    holds([item.itemId], [])
    await expect(run(scope)).resolves.toMatchObject({ fileId: receipt.fileId, heldForReview: 1, replayed: false })
    expect(io.rpc).toHaveBeenCalledWith(prepare, expect.objectContaining({ p_selection: [{ kind: 'group', ...group }] }))
    holds([item.itemId], [], true)
    io.rpc.mockClear()
    await expect(run(scope)).resolves.toMatchObject({ fileId: receipt.fileId, heldForReview: 1, replayed: true })
    expect(io.rpc.mock.calls.map(([name]) => name)).toEqual([active, read])
    expect(io.operational).toHaveBeenCalledTimes(1)
  })
})
