// ediel-defect: D-MATVARDE-PERIOD (steg 9, E2E-fall 5; ägarbeslut 2026-12-10, punkt 4)
// En ny kund på en mätpunkt som bolaget redan har: punkten flyttas med
// gridex_transfer_metering_point_customer_v1 inom bolaget, och avslag (tidigare
// leverans pågår) blir ett utfall i stället för ett fel.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, filters: [] as string[], rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from() {
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.limit = () => builder
      builder.eq = (column: string, value: unknown) => { io.filters.push(`${column}=${String(value)}`); return builder }
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: io.rows, error: null }).then(resolve)
      return builder
    },
    rpc: io.rpc,
  },
}))

import { transferMeteringPointToNewCustomer } from '@/lib/metering/meteringPointTransfer'

const input = { companyId: 'c1', externalMeteringPointId: '735999000000000042', newCustomerId: 'k2', newCustomerSiteId: 's2', effectiveDate: '2027-04-01' }

describe('flytt av mätpunkt till ny kund', () => {
  beforeEach(() => { io.rows = []; io.filters = []; io.rpc.mockReset() })

  it('flyttar inom bolaget med bytesdagen', async () => {
    io.rows = [{ id: 'mp1', customer_id: 'k1' }]
    io.rpc.mockResolvedValue({ data: { transferred: true, previousCustomerId: 'k1' }, error: null })
    expect(await transferMeteringPointToNewCustomer(input)).toEqual({ transferred: true, meteringPointId: 'mp1', previousCustomerId: 'k1' })
    expect(io.filters).toEqual(['company_id=c1', 'normalized_metering_point_id=735999000000000042'])
    expect(io.rpc).toHaveBeenCalledWith('gridex_transfer_metering_point_customer_v1', {
      p_company_id: 'c1', p_metering_point_id: 'mp1', p_new_customer_id: 'k2', p_new_customer_site_id: 's2', p_effective_date: '2027-04-01',
    })
  })

  it('avslag när den tidigare leveransen pågår blir ett utfall', async () => {
    io.rows = [{ id: 'mp1', customer_id: 'k1' }]
    io.rpc.mockResolvedValue({ data: null, error: { message: 'previous_supply_period_not_ended' } })
    expect(await transferMeteringPointToNewCustomer(input)).toEqual({ transferred: false, reason: 'previous_supply_period_not_ended', meteringPointId: 'mp1' })
  })

  it('flyttar inte vid tvetydig eller saknad punkt och inte för ett ogiltigt id', async () => {
    io.rows = [{ id: 'a' }, { id: 'b' }]
    expect(await transferMeteringPointToNewCustomer(input)).toMatchObject({ transferred: false, reason: 'metering_point_ambiguous' })
    io.rows = []
    expect(await transferMeteringPointToNewCustomer(input)).toMatchObject({ transferred: false, reason: 'metering_point_not_found' })
    expect(await transferMeteringPointToNewCustomer({ ...input, externalMeteringPointId: 'x,company_id.neq.c1' }))
      .toMatchObject({ transferred: false, reason: 'metering_point_id_invalid' })
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('kastar oväntade fel', async () => {
    io.rows = [{ id: 'mp1', customer_id: 'k1' }]
    io.rpc.mockResolvedValue({ data: null, error: { message: 'boom', code: 'XX000' } })
    await expect(transferMeteringPointToNewCustomer(input)).rejects.toMatchObject({ code: 'XX000' })
  })
})
