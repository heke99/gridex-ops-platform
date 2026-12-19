// Owner decision A (2026-12-19): staff with company settings rights set "Godkänd för F-skatt" on
// their own company only. Two companies; the service client is a recording fake.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  admin: { userId: 'user-a', companyId: 'company-a', isPlatformAdmin: false } as Row,
  guardError: null as Error | null,
  guardCalls: [] as unknown[][],
  companies: {} as Record<string, Row>,
  writes: [] as { id: unknown; values: Row }[],
  audits: [] as Row[],
}))

vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: (admin: Row) => admin.isPlatformAdmin === true,
  requireCompanyScopedActionAccess: async (...args: unknown[]) => {
    io.guardCalls.push(args)
    if (io.guardError) throw io.guardError
    return io.admin
  },
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async (input: Row) => { io.audits.push(input) } }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      if (table !== 'companies') throw new Error(`unexpected table ${table}`)
      const filters: Record<string, unknown> = {}
      let update: Row | null = null
      const query = {
        select: () => query,
        update: (values: Row) => { update = values; return query },
        eq: (column: string, value: unknown) => { filters[column] = value; return query },
        is: (column: string, value: unknown) => { filters[column] = value; return query },
        maybeSingle: async () => {
          const row = io.companies[String(filters.id)]
          if (!row || ('legal_company_id' in filters && row.legal_company_id !== null)) return { data: null, error: null }
          if (update) { io.writes.push({ id: filters.id, values: update }); Object.assign(row, update) }
          return { data: { ...row }, error: null }
        },
      }
      return query
    },
  },
}))

function company(id: string, extra: Row = {}): Row {
  return { id, legal_company_id: null, f_tax_approved: null, f_tax_approved_on: null, f_tax_verification_note: null, ...extra }
}

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

async function save(values: Record<string, string>) {
  const { saveCompanyFTaxAction } = await import('@/app/admin/company-settings/avsandare-och-f-skatt/actions')
  return saveCompanyFTaxAction({ ok: false, message: '' }, form(values))
}

beforeEach(() => {
  io.admin = { userId: 'user-a', companyId: 'company-a', isPlatformAdmin: false }
  io.guardError = null
  io.guardCalls = []
  io.companies = { 'company-a': company('company-a'), 'company-b': company('company-b', { f_tax_approved: false }) }
  io.writes = []
  io.audits = []
})

describe('F-skatt i bolagsinställningarna', () => {
  it('bolagets administratör sätter Godkänd för F-skatt med datum och anteckning, med revisionsspår', async () => {
    const result = await save({ company_id: 'company-a', f_tax_approved: 'yes', f_tax_approved_on: '2026-12-01', f_tax_verification_note: 'Kontrollerad mot Skatteverket' })
    expect(result.ok).toBe(true)
    expect(io.guardCalls[0]).toEqual(['company-a', { anyOf: ['tenants.invite', 'users.write'] }])
    expect(io.writes).toEqual([{ id: 'company-a', values: { f_tax_approved: true, f_tax_approved_on: '2026-12-01', f_tax_verification_note: 'Kontrollerad mot Skatteverket' } }])
    expect(io.audits[0]).toMatchObject({ companyId: 'company-a', action: 'company_f_tax_updated',
      oldValues: { f_tax_approved: null }, newValues: { f_tax_approved: true, f_tax_approved_on: '2026-12-01' } })
    expect(io.companies['company-b'].f_tax_approved).toBe(false)
  })

  it('ett bolags användare kan aldrig ändra ett annat bolags uppgift', async () => {
    const result = await save({ company_id: 'company-b', f_tax_approved: 'yes' })
    expect(result).toEqual({ ok: false, message: 'Du saknar behörighet att ändra bolagets inställningar.' })
    expect(io.writes).toEqual([])
    expect(io.companies['company-b'].f_tax_approved).toBe(false)
  })

  it('utan bolagsinställningsbehörighet sparas inget', async () => {
    io.guardError = new Error('Forbidden')
    expect((await save({ company_id: 'company-a', f_tax_approved: 'yes' })).ok).toBe(false)
    expect(io.writes).toEqual([])
  })

  it('plattformsadmin kan ange uppgiften för valt bolag', async () => {
    io.admin = { userId: 'platform', companyId: null, isPlatformAdmin: true }
    expect((await save({ company_id: 'company-b', f_tax_approved: '' })).ok).toBe(true)
    expect(io.writes).toEqual([{ id: 'company-b', values: { f_tax_approved: null, f_tax_approved_on: null, f_tax_verification_note: null } }])
  })

  it('en arbetsyta ändrar inte uppgiften: den hör till det juridiska bolaget', async () => {
    io.companies['company-a'] = company('company-a', { legal_company_id: 'owner' })
    const result = await save({ company_id: 'company-a', f_tax_approved: 'yes' })
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/juridiska bolaget/)
    expect(io.writes).toEqual([])
  })

  it.each([
    [{ f_tax_approved: 'kanske' }, /Ja, Nej eller Inte angivet/],
    [{ f_tax_approved: 'no', f_tax_approved_on: '2026-12-01' }, /bara anges när bolaget är godkänt/],
    [{ f_tax_approved: 'yes', f_tax_approved_on: '2026-02-30' }, /ogiltigt/],
  ])('ogiltig inmatning %j stoppas innan något sparas', async (values, message) => {
    const result = await save({ company_id: 'company-a', ...values })
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(message)
    expect(io.writes).toEqual([])
  })
})
