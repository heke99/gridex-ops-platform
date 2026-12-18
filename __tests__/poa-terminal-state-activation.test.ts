// Fynd F1 (granskning 2026-12-16), steg 1a: en fullmakt i slutläge får aldrig
// återaktiveras genom att ett fullmaktsdokument sätts som aktivt. Aktiveringen
// stoppas innan något dokument arkiveras eller aktiveras, och fullmakten lämnas
// orörd. En ny fullmakt krävs. Syntetiska id, inga personuppgifter.
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => { throw new Error('service client is not used by document activation') },
    rpc: () => { throw new Error('service client is not used by document activation') },
  },
}))

import { restorePowerOfAttorneyIfRevoked, setCustomerAuthorizationDocumentAsActive } from '@/lib/operations/db.part-1'

type Row = Record<string, unknown>
type Write = { table: string; op: 'update' | 'insert'; id: unknown; payload: Row }

const DOC = 'doc-target'
const OTHER = 'doc-other-active'
const POA = 'poa-1'

let tables: Record<string, Row[]>
let writes: Write[]

function client(): SupabaseClient {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    let pending: { op: 'update' | 'insert'; payload: Row } | null = null
    const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)))
    const apply = () => {
      if (!pending) return rows()
      const matched = rows()
      for (const row of matched) {
        writes.push({ table, op: pending.op, id: row.id, payload: pending.payload })
        Object.assign(row, pending.payload)
      }
      return matched
    }
    const q: Record<string, unknown> = {}
    Object.assign(q, {
      select: () => q,
      order: async () => ({ data: apply(), error: null }),
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return q },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return q },
      update: (payload: Row) => { pending = { op: 'update', payload }; return q },
      insert: (payload: Row) => {
        writes.push({ table, op: 'insert', id: null, payload })
        return { then: (resolve: (value: unknown) => void) => resolve({ data: null, error: null }) }
      },
      maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
      single: async () => {
        const found = apply()[0]
        return found ? { data: found, error: null } : { data: null, error: { message: 'no row' } }
      },
    })
    return q
  }
  return { auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) }, from } as unknown as SupabaseClient
}

function seed(poa: Row | null) {
  tables = {
    customer_authorization_documents: [
      { id: DOC, customer_id: 'customer-a', site_id: 'site-a', document_type: 'power_of_attorney', status: 'uploaded', power_of_attorney_id: poa ? POA : null, notes: null, uploaded_at: '2026-12-01T10:00:00Z' },
      { id: OTHER, customer_id: 'customer-a', site_id: 'site-a', document_type: 'power_of_attorney', status: 'active', power_of_attorney_id: null, notes: null, uploaded_at: '2026-11-01T10:00:00Z' },
    ],
    powers_of_attorney: poa ? [{ id: POA, company_id: 'company-a', customer_id: 'customer-a', notes: null, ...poa }] : [],
  }
  writes = []
}

const poaRow = () => tables.powers_of_attorney.find((row) => row.id === POA)
const docStatus = (id: string) => tables.customer_authorization_documents.find((row) => row.id === id)?.status

beforeEach(() => seed(null))

describe('F1: aktivering av fullmaktsdokument återaktiverar aldrig en avslutad fullmakt', () => {
  it.each([
    ['återkallad', { status: 'revoked', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' }],
    ['utgången', { status: 'expired', signed_at: '2025-10-01T10:00:00Z' }],
    ['avvisad', { status: 'rejected', signed_at: null }],
    ['signerad men giltighetstiden passerad', { status: 'signed', signed_at: '2024-01-01T10:00:00Z', valid_from: '2024-01-01', valid_to: '2024-12-31' }],
    ['ersatt', { status: 'signed', signed_at: '2026-10-01T10:00:00Z', replaced_by_id: 'poa-2' }],
  ])('%s fullmakt: aktiveringen stoppas innan något ändras', async (_label, poa) => {
    seed(poa)
    const before = structuredClone(tables)

    await expect(setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC }))
      .rejects.toThrow(/ny fullmakt krävs/i)

    expect(writes).toEqual([])
    expect(tables).toEqual(before)
    expect(docStatus(DOC)).toBe('uploaded')
    expect(docStatus(OTHER)).toBe('active')
  })

  it('signerad och giltig fullmakt: dokumentet aktiveras och fullmakten lämnas orörd', async () => {
    seed({ status: 'signed', signed_at: '2026-10-01T10:00:00Z', valid_from: '2026-10-01', valid_to: '2099-12-31' })

    const result = await setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC })

    expect(docStatus(DOC)).toBe('active')
    expect(docStatus(OTHER)).toBe('archived')
    expect(result.restoredPowerOfAttorney).toBeNull()
    expect(writes.filter((w) => w.table === 'powers_of_attorney')).toEqual([])
    expect(poaRow()?.status).toBe('signed')
  })

  it('en signerad fullmakt med återkallelsetid räknas som avslutad', async () => {
    seed({ status: 'signed', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' })

    await expect(setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC }))
      .rejects.toThrow(/avslutad \(revoked\).*ny fullmakt krävs/i)
    expect(writes).toEqual([])
  })

  it('avslutsläget i felet följer giltighetstiden, inte den lagrade statusen', async () => {
    seed({ status: 'signed', signed_at: '2024-01-01T10:00:00Z', valid_from: '2024-01-01', valid_to: '2024-12-31' })

    await expect(setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC }))
      .rejects.toThrow(/avslutad \(expired\)/i)
  })

  it.each(['pending_verification', 'sent', 'draft'])('fullmakt med status %s stoppar inte aktiveringen och ändras inte', async (status) => {
    seed({ status, signed_at: null })

    await setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC })

    expect(docStatus(DOC)).toBe('active')
    expect(writes.filter((w) => w.table === 'powers_of_attorney')).toEqual([])
    expect(poaRow()?.status).toBe(status)
  })

  it('ett aktivt dokument med samma fullmakt arkiveras utan att den gemensamma fullmakten återkallas', async () => {
    seed({ status: 'signed', signed_at: '2026-10-01T10:00:00Z', valid_from: '2026-10-01', valid_to: '2099-12-31' })
    tables.customer_authorization_documents[1].power_of_attorney_id = POA

    const result = await setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC })

    expect(docStatus(DOC)).toBe('active')
    expect(docStatus(OTHER)).toBe('archived')
    expect(result.revokedPowerOfAttorneyIds).toEqual([])
    expect(writes.filter((w) => w.table === 'powers_of_attorney')).toEqual([])
    expect(poaRow()?.status).toBe('signed')
  })

  it('ett aktivt dokument med en annan fullmakt arkiveras och dess fullmakt återkallas som tidigare', async () => {
    seed({ status: 'signed', signed_at: '2026-10-01T10:00:00Z', valid_from: '2026-10-01', valid_to: '2099-12-31' })
    tables.powers_of_attorney.push({ id: 'poa-other', company_id: 'company-a', customer_id: 'customer-a', status: 'signed', signed_at: '2026-09-01T10:00:00Z', notes: null })
    tables.customer_authorization_documents[1].power_of_attorney_id = 'poa-other'

    const result = await setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC })

    expect(docStatus(DOC)).toBe('active')
    expect(docStatus(OTHER)).toBe('archived')
    expect(result.revokedPowerOfAttorneyIds).toEqual(['poa-other'])
    expect(tables.powers_of_attorney.find((row) => row.id === 'poa-other')?.status).toBe('revoked')
    expect(poaRow()?.status).toBe('signed')
  })

  it('dokument utan kopplad fullmakt aktiveras som tidigare', async () => {
    seed(null)

    const result = await setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC })

    expect(docStatus(DOC)).toBe('active')
    expect(result.restoredPowerOfAttorney).toBeNull()
    expect(writes.filter((w) => w.table === 'powers_of_attorney')).toEqual([])
  })

  it('kopplad fullmakt som inte kan läsas stoppar aktiveringen', async () => {
    seed(null)
    tables.customer_authorization_documents[0].power_of_attorney_id = 'poa-missing'

    await expect(setCustomerAuthorizationDocumentAsActive(client(), { documentId: DOC }))
      .rejects.toThrow(/fullmakten hittades inte/i)
    expect(writes).toEqual([])
  })
})

describe('F1: restorePowerOfAttorneyIfRevoked återställer aldrig', () => {
  it('vägrar för en återkallad fullmakt och skriver ingenting', async () => {
    seed({ status: 'revoked', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' })

    await expect(restorePowerOfAttorneyIfRevoked(client(), { powerOfAttorneyId: POA }))
      .rejects.toThrow(/ny fullmakt krävs/i)
    expect(writes).toEqual([])
    expect(poaRow()?.status).toBe('revoked')
  })

  it('returnerar en giltig fullmakt oförändrad', async () => {
    seed({ status: 'signed', signed_at: '2026-10-01T10:00:00Z', valid_from: '2026-10-01', valid_to: '2099-12-31' })

    const poa = await restorePowerOfAttorneyIfRevoked(client(), { powerOfAttorneyId: POA })

    expect(poa.status).toBe('signed')
    expect(writes).toEqual([])
  })
})
