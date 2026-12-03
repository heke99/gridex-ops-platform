// OPS-1711-42 (rest of #1171): legacy lifecycle decisions without a scope ID
// stay customer-wide holds and are selected by the database before the row limit.
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'

const companyId = '21000000-0000-4000-8000-000000000001'
const customerId = '21000000-0000-4000-8000-000000000002'
const siteId = '21000000-0000-4000-8000-000000000003'
const otherSiteId = '21000000-0000-4000-8000-000000000004'
const contractId = '21000000-0000-4000-8000-000000000005'

type Row = { id: string; company_id: string; customer_id: string; created_at: string; decision_type: string; scope_type: string; scope_id: string | null }

// Evaluates the PostgREST `or` terms the reader sends, so only database-side scope counts.
function term(row: Row, expression: string): boolean {
  const and = /^and\((.*)\)$/.exec(expression)
  if (and) return and[1].split(',').every((part) => term(row, part))
  const [column, operator, ...rest] = expression.split('.')
  const value = rest.join('.')
  const actual = row[column as keyof Row]
  if (operator === 'is' && value === 'null') return actual === null
  if (operator === 'eq') return actual === value
  if (operator === 'in') return value.slice(1, -1).split(',').includes(String(actual))
  throw new Error(`unsupported filter ${expression}`)
}

function reader(rows: Row[]) {
  return createClient('https://lifecycle-legacy.example.invalid', 'synthetic-key', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        const table = url.pathname.split('/').at(-1)
        if (table === 'customer_operation_tasks') return Response.json([])
        expect(table).toBe('customer_lifecycle_decisions')
        const filters = url.searchParams
        const or = filters.get('or')
        expect(or).not.toBeNull()
        const terms = or!.slice(1, -1).match(/and\([^)]*\)|[^,]+/g) ?? []
        const types = filters.get('decision_type')!.slice(4, -1).split(',')
        const result = rows
          .filter((row) => `eq.${row.company_id}` === filters.get('company_id') && `eq.${row.customer_id}` === filters.get('customer_id'))
          .filter((row) => types.includes(row.decision_type) && terms.some((t) => term(row, t)))
          .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        return Response.json(result.slice(0, Number(filters.get('limit'))))
      },
    },
  })
}

const decision = (id: string, day: number, fields: Partial<Row>): Row => ({
  id, company_id: companyId, customer_id: customerId, created_at: new Date(Date.UTC(2026, 10, day)).toISOString(),
  decision_type: 'withdrawal', scope_type: 'site', scope_id: siteId, ...fields,
})

describe('legacy lifecycle decisions without a scope ID', () => {
  it.each(['site', 'metering_point', 'contract'])('blocks on an unscoped legacy %s decision behind twenty newer wrong-object rows', async (scopeType) => {
    const legacy = decision('legacy', 1, { scope_type: scopeType, scope_id: null })
    const newer = Array.from({ length: 20 }, (_, i) => decision(`wrong-${String(i).padStart(2, '0')}`, 2 + i, { scope_id: otherSiteId }))
    const block = await findActiveSwitchLifecycleBlock(reader([legacy, ...newer]), { companyId, customerId, siteId, contractId })
    expect(block).toMatchObject({ id: 'legacy', source: 'customer_lifecycle_decision', siteId: null, meteringPointId: null, contractId: null })
  })

  it('still ignores scoped decisions for another object and other tenants', async () => {
    const rows = [
      decision('other-site', 2, { scope_id: otherSiteId }),
      decision('foreign', 3, { company_id: '21000000-0000-4000-8000-000000000009', scope_type: 'customer', scope_id: null }),
    ]
    await expect(findActiveSwitchLifecycleBlock(reader(rows), { companyId, customerId, siteId, contractId })).resolves.toBeNull()
  })
})
