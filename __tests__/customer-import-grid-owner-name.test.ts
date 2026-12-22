import { beforeEach, describe, expect, it, vi } from 'vitest'

// Kundresan F24: en nätägare i en importfil räknas som bolagets val. Ett delnamn som passar flera får inte välja den första.
const owners = vi.hoisted(() => ({ rows: [] as Array<{ id: string; name: string }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  let rows = owners.rows
  const query = {
    select: () => query,
    ilike: (_column: string, pattern: string) => { rows = rows.filter((row) => row.name.toLowerCase().includes(pattern.replaceAll('%', '').toLowerCase())); return query },
    limit: (count: number) => { rows = rows.slice(0, count); return query },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
  }
  return query
} } }))

import { resolveGridOwnerIdForImport } from '@/app/admin/customers/actions.part-3'

const resolve = (gridOwnerName: string) => resolveGridOwnerIdForImport({ row: { nätägare: gridOwnerName, grid_owner_name: gridOwnerName, gridOwnerName }, gridOwnerName } as never)
describe('nätägarens namn i kundimporten', () => {
  beforeEach(() => { owners.rows = [{ id: 'nord', name: 'Mellansjö Elnät Nord AB' }, { id: 'hel', name: 'Mellansjö Elnät' }, { id: 'annan', name: 'Annan Elnät AB' }] })
  it('ett delnamn som passar flera nätägare väljer ingen', async () => { expect(await resolve('Mellansjö')).toBeNull() })
  it('ett exakt namn väljer just den nätägaren', async () => { expect(await resolve('mellansjö elnät')).toBe('hel') })
  it('ett delnamn som bara passar en nätägare godtas', async () => { expect(await resolve('Annan')).toBe('annan') })
})
