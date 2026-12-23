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
vi.mock('@/lib/supabase/publicResourceReference', () => ({ mintPublicResourceReference: async () => 'poa_ref_new' }))

import { restorePowerOfAttorneyIfRevoked, revokePowerOfAttorney, savePowerOfAttorney, setCustomerAuthorizationDocumentAsActive } from '@/lib/operations/db.part-1'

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
        const result = { data: payload, error: null }
        return {
          select: () => ({ single: async () => result }),
          then: (resolve: (value: unknown) => void) => resolve({ data: null, error: null }),
        }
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

// Steg 2: alla vägar som sparar en befintlig fullmakt (formuläret "Spara
// fullmakt", "Verifiera" och uppladdning) går genom savePowerOfAttorney.
type SaveInput = Parameters<typeof savePowerOfAttorney>[1]

const SIGNED = {
  status: 'signed', signed_at: '2026-10-01T10:00:00Z', valid_from: '2026-10-01', valid_to: '2099-12-31',
  scope: 'supplier_switch', document_path: 'customer-a/poa.pdf', reference: 'poa_ref_1', site_id: 'site-a',
  method: 'pdf_upload', signer_name: 'Signerare', signer_identity_number: '191212121212',
  accepted_at: '2026-10-01T10:00:00Z', accepted_source: 'admin_manual',
}

// Så som formuläret i app/admin/customers/[id]/actions.part-1.ts bygger sitt anrop.
const formSave = (overrides: Partial<SaveInput> = {}): SaveInput => ({
  id: POA, customer_id: 'customer-a', site_id: 'site-a', scope: 'supplier_switch', status: 'signed',
  signed_at: '2026-12-18T09:00:00Z', valid_from: null, valid_to: null, document_path: null,
  reference: null, notes: 'Ny anteckning', companyId: 'company-a', ...overrides,
})

const poaWrites = () => writes.filter((w) => w.table === 'powers_of_attorney')

describe('steg 2: en avslutad fullmakt kan inte sparas tillbaka i kraft', () => {
  it.each([
    ['återkallad', { status: 'revoked', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' }, {}],
    ['utgången', { status: 'expired', signed_at: '2025-10-01T10:00:00Z' }, {}],
    ['avvisad', { status: 'rejected', signed_at: null }, { status: 'sent' as const, signed_at: null }],
    ['passerad giltighetstid som förlängs', { ...SIGNED, valid_from: '2024-01-01', valid_to: '2024-12-31' }, { valid_to: '2099-12-31' }],
  ])('%s fullmakt: sparandet stoppas och ingenting skrivs', async (_label, poa, overrides) => {
    seed(poa)
    const before = structuredClone(tables)

    await expect(savePowerOfAttorney(client(), formSave(overrides))).rejects.toThrow(/ny fullmakt krävs/i)

    expect(writes).toEqual([])
    expect(tables).toEqual(before)
  })

  it('en återkallad fullmakt kan få en anteckning men förblir återkallad', async () => {
    seed({ status: 'revoked', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' })

    const saved = await savePowerOfAttorney(client(), formSave({ status: 'revoked', signed_at: null }))

    expect(saved.status).toBe('revoked')
    expect(poaRow()?.notes).toBe('Ny anteckning')
    expect(poaRow()?.signed_at).toBe('2026-10-01T10:00:00Z')
  })

  it('en signerad fullmakt kan återkallas från formuläret', async () => {
    seed(SIGNED)

    const saved = await savePowerOfAttorney(client(), formSave({ status: 'revoked', signed_at: null }))

    expect(saved.status).toBe('revoked')
  })

  it('en fullmakt i ett annat bolag hittas inte och ändras inte', async () => {
    seed({ ...SIGNED, company_id: 'company-b' })

    await expect(savePowerOfAttorney(client(), formSave())).rejects.toThrow(/fullmakten hittades inte/i)
    expect(writes).toEqual([])
  })
})

function concurrentSave(change: Row) {
  const base = client()
  let reads = 0
  const racing = {
    ...base,
    from: (table: string) => {
      const q = base.from(table) as unknown as Record<string, unknown>
      if (table !== 'powers_of_attorney') return q
      const maybeSingle = q.maybeSingle as () => Promise<{ data: Row | null }>
      q.maybeSingle = async () => {
        // A real read returns a copy of the row as it was at that moment.
        const result = { ...(await maybeSingle()) }
        result.data = result.data ? structuredClone(result.data) : null
        // The first read is the pre-read; another writer commits right after it.
        if (++reads === 1) Object.assign(poaRow()!, change)
        return result
      }
      return q
    },
  } as unknown as SupabaseClient
  return racing
}

describe('slutgranskning: samtidiga ändringar mellan läsning och sparande', () => {
  it.each([
    ['återkallelse', {}, { status: 'revoked', revoked_at: '2026-12-18T12:00:00Z' }],
    ['senare startdatum', {}, { valid_from: '2026-11-01' }],
    ['tidigare slutdatum', {}, { valid_to: '2098-12-31' }],
    ['nytt startdatum', { valid_from: null }, { valid_from: '2026-11-01' }],
    ['nytt slutdatum', { valid_to: null }, { valid_to: '2098-12-31' }],
    ['ändrad kund i samma bolag', {}, { customer_id: 'customer-b' }],
  ] as const)('sparandet stoppas efter %s och bevarar ändringen', async (_label, initial, change) => {
    seed({ ...SIGNED, revoked_at: null, ...initial })
    const racing = concurrentSave(change)
    await expect(savePowerOfAttorney(racing, formSave({ notes: 'Uppdaterad anteckning' }))).rejects.toThrow(/ändrades samtidigt/)

    expect(writes).toEqual([])
    expect(poaRow()).toMatchObject(change)
  })
})

describe('samtidig komplettering av signeringsbevis', () => {
  const values = {
    signed_at: '2026-10-10T10:00:00Z', accepted_at: '2026-10-10T10:00:00Z',
    document_path: 'customer-a/verified.pdf', reference: 'verified', method: 'website_acceptance',
    signer_name: 'Verifierad', signer_identity_number: 'test-id', accepted_source: 'website',
    scope: 'billing_handoff', site_id: 'site-b',
  }
  const supplied = formSave({ ...SIGNED, status: 'signed', scope: 'supplier_switch' })

  it.each(Object.entries(values))('en ny uppgift i %s vinner över ett äldre formulär', async (field, value) => {
    seed({ ...SIGNED, [field]: null })
    await expect(savePowerOfAttorney(concurrentSave({ [field]: value }), supplied)).rejects.toThrow(/ändrades samtidigt/)
    expect(writes).toEqual([])
    expect(poaRow()?.[field]).toBe(value)
  })

  it.each(['document_path', 'reference'])('en tom sträng i %s får bara fyllas i en gång', async field => {
    seed({ ...SIGNED, [field]: '' })
    await expect(savePowerOfAttorney(concurrentSave({ [field]: 'other' }), supplied)).rejects.toThrow(/ändrades samtidigt/)
    expect(writes).toEqual([])
    expect(poaRow()?.[field]).toBe('other')
  })

  it('tomma bevis kan kompletteras när ingen annan hann före', async () => {
    seed({ ...SIGNED, document_path: '', reference: '', accepted_at: null, method: null })
    const saved = await savePowerOfAttorney(client(), supplied)
    expect(saved).toMatchObject(SIGNED)
  })

  it('en anteckning skriver inte över signerad omfattning eller anläggning', async () => {
    const scope = { scopes: ['supplier_switch'] }
    seed({ ...SIGNED, scope_summary: scope, signed_scope_snapshot: scope.scopes })
    const saved = await savePowerOfAttorney(client(), formSave({
      site_id: null, scopeSummary: { scopes: ['billing_handoff'] }, signedScopes: ['billing_handoff'],
    }))
    expect(saved).toMatchObject({ site_id: SIGNED.site_id, scope_summary: scope, signed_scope_snapshot: scope.scopes })
  })

  it('lagrade bevis läggs inte tillbaka från ett äldre formulär', async () => {
    const summary = { scopes: ['meter_data'] }
    const change = { ...values, scope_summary: summary, signed_scope_snapshot: summary.scopes }
    seed({ ...SIGNED, scope_summary: { scopes: ['supplier_switch'] }, signed_scope_snapshot: ['supplier_switch'] })
    const saved = await savePowerOfAttorney(concurrentSave(change), {
      ...supplied, scopeSummary: { scopes: ['supplier_switch'] }, signedScopes: ['supplier_switch'],
    })
    expect(saved).toMatchObject(change)
    for (const field of Object.keys(change)) expect(poaWrites()[0].payload).not.toHaveProperty(field)
  })

  it('signering utan byte av status skyddar även uppgifter som redan finns på en skickad fullmakt', async () => {
    seed({ ...SIGNED, status: 'sent', signed_at: null, accepted_at: null })
    await expect(savePowerOfAttorney(concurrentSave({ accepted_at: values.accepted_at }), formSave())).rejects.toThrow(/ändrades samtidigt/)
    expect(writes).toEqual([])
  })
})

describe('steg 2: signeringsbevisen i en signerad fullmakt skrivs inte över', () => {
  it('formuläret behåller signeringstid, dokument, omfattning, referens och undertecknare', async () => {
    seed(SIGNED)

    await savePowerOfAttorney(client(), formSave({ scope: 'meter_data', valid_to: '2027-09-30' }))

    expect(poaRow()).toMatchObject({
      status: 'signed', signed_at: '2026-10-01T10:00:00Z', document_path: 'customer-a/poa.pdf',
      scope: 'supplier_switch', reference: 'poa_ref_1', method: 'pdf_upload', signer_name: 'Signerare',
      signer_identity_number: '191212121212', accepted_at: '2026-10-01T10:00:00Z', accepted_source: 'admin_manual',
      notes: 'Ny anteckning', valid_to: '2027-09-30',
    })
    const payload = poaWrites()[0]?.payload ?? {}
    for (const field of ['signed_at', 'document_path', 'scope', 'reference']) {
      expect(payload).not.toHaveProperty(field)
    }
  })

  it('en uppgift som saknas i den signerade fullmakten får fyllas i', async () => {
    seed({ ...SIGNED, document_path: null, reference: null })

    await savePowerOfAttorney(client(), formSave({ document_path: 'customer-a/arkiv.pdf', reference: 'poa_ref_2' }))

    expect(poaRow()).toMatchObject({ document_path: 'customer-a/arkiv.pdf', reference: 'poa_ref_2', signed_at: '2026-10-01T10:00:00Z' })
  })

  it('en skickad fullmakt som verifieras får sin första signeringstid', async () => {
    seed({ status: 'sent', signed_at: null, scope: 'supplier_switch', site_id: 'site-a', document_path: null, reference: 'poa_ref_1' })

    const saved = await savePowerOfAttorney(client(), formSave({ document_path: 'customer-a/poa.pdf', reference: 'poa_ref_1' }))

    expect(saved).toMatchObject({ status: 'signed', signed_at: '2026-12-18T09:00:00Z', document_path: 'customer-a/poa.pdf' })
  })
})

describe('steg 2: granskningens tillägg', () => {
  it('alla undertecknaruppgifter behålls även när andra värden skickas', async () => {
    seed(SIGNED)

    await savePowerOfAttorney(client(), formSave({
      method: 'bankid', signer_name: 'Annan', signer_identity_number: '190101010101',
      accepted_at: '2026-12-18T09:00:00Z', accepted_source: 'portal',
    }))

    expect(poaRow()).toMatchObject({
      method: 'pdf_upload', signer_name: 'Signerare', signer_identity_number: '191212121212',
      accepted_at: '2026-10-01T10:00:00Z', accepted_source: 'admin_manual',
    })
  })

  it.each([
    ['status accepted', { ...SIGNED, status: 'accepted' }],
    ['status active', { ...SIGNED, status: 'active' }],
    ['skickad men med signeringstid', { ...SIGNED, status: 'sent' }],
    ['skickad men med acceptanstid', { ...SIGNED, status: 'sent', signed_at: null }],
  ])('bevisen skyddas för %s', async (_label, poa) => {
    seed(poa)

    await savePowerOfAttorney(client(), formSave({ scope: 'meter_data', document_path: 'customer-a/annan.pdf', signer_name: 'Annan' }))

    expect(poaRow()).toMatchObject({ scope: 'supplier_switch', document_path: 'customer-a/poa.pdf', signer_name: 'Signerare' })
  })

  it('en ersatt fullmakt kan inte sparas tillbaka i kraft', async () => {
    seed({ ...SIGNED, replaced_by_id: 'poa-2' })

    await expect(savePowerOfAttorney(client(), formSave())).rejects.toThrow(/ny fullmakt krävs/i)
    expect(writes).toEqual([])
  })

  it('en återkallad fullmakt kan inte bytas till utgången', async () => {
    seed({ status: 'revoked', signed_at: '2026-10-01T10:00:00Z', revoked_at: '2026-11-15T10:00:00Z' })

    await expect(savePowerOfAttorney(client(), formSave({ status: 'expired', signed_at: null }))).rejects.toThrow(/ny fullmakt krävs/i)
    expect(writes).toEqual([])
  })

  it('en fullmakt för en annan kund hittas inte och ändras inte', async () => {
    seed({ ...SIGNED, customer_id: 'customer-b' })

    await expect(savePowerOfAttorney(client(), formSave())).rejects.toThrow(/fullmakten hittades inte/i)
    expect(writes).toEqual([])
  })

  it('ett tomt slutdatum gör inte en signerad fullmakt tillsvidare', async () => {
    seed(SIGNED)

    await savePowerOfAttorney(client(), formSave({ valid_from: null, valid_to: null }))

    expect(poaRow()).toMatchObject({ valid_from: '2026-10-01', valid_to: '2099-12-31' })
  })

  it('giltighetstiden får krympas men inte förlängas eller flyttas bakåt', async () => {
    seed({ ...SIGNED, valid_to: '2027-12-31' })

    await savePowerOfAttorney(client(), formSave({ valid_from: '2025-01-01', valid_to: '2030-12-31' }))
    expect(poaRow()).toMatchObject({ valid_from: '2026-10-01', valid_to: '2027-12-31' })

    await savePowerOfAttorney(client(), formSave({ valid_from: '2026-11-01', valid_to: '2027-06-30' }))
    expect(poaRow()).toMatchObject({ valid_from: '2026-11-01', valid_to: '2027-06-30' })
  })

  it('en signerad fullmakt utan slutdatum får ett slutdatum', async () => {
    seed({ ...SIGNED, valid_to: null })

    await savePowerOfAttorney(client(), formSave({ valid_to: '2028-12-31' }))

    expect(poaRow()?.valid_to).toBe('2028-12-31')
  })

  it('en utkastfullmakt får fritt ändrad giltighetstid', async () => {
    seed({ status: 'draft', signed_at: null, valid_from: '2026-10-01', valid_to: '2027-12-31', scope: 'supplier_switch' })

    await savePowerOfAttorney(client(), formSave({ status: 'draft', signed_at: null, valid_from: '2026-01-01', valid_to: null }))

    expect(poaRow()).toMatchObject({ valid_from: '2026-01-01', valid_to: null })
  })

  it('en ny fullmakt sparas utan något extra uppslag', async () => {
    seed(null)
    tables.customers = [{ id: 'customer-a', company_id: 'company-a' }]
    const reads: string[] = []
    const base = client()
    const tracking = { ...base, from: (table: string) => { reads.push(table); return base.from(table) } } as unknown as SupabaseClient

    await savePowerOfAttorney(tracking, formSave({ id: undefined }))

    // Endast själva insättningen; ingen läsning av en befintlig fullmakt.
    expect(reads.filter((t) => t === 'powers_of_attorney')).toHaveLength(1)
    expect(writes.some((w) => w.op === 'insert' && w.table === 'powers_of_attorney')).toBe(true)
  })
})

// Databasspärren 20261231110000 vägrar varje statusbyte ut ur ett slutläge.
// Formuläret kan bara skicka draft, sent, signed, expired eller revoked, så en
// anteckning på en ersatt eller avvisad fullmakt behåller sin lagrade status i
// stället för att byta till en annan slutstatus.
describe('slutläge som formuläret inte kan välja behålls vid en anteckning', () => {
  it.each([
    ['ersatt', 'replaced', { ...SIGNED, status: 'replaced' }],
    ['ersatt (superseded)', 'superseded', { ...SIGNED, status: 'superseded' }],
    ['annullerad', 'annulled', { ...SIGNED, status: 'annulled' }],
    ['avvisad', 'rejected', { status: 'rejected', signed_at: null }],
  ])('en %s fullmakt får en anteckning och behåller sin status', async (_label, status, poa) => {
    seed(poa)

    const saved = await savePowerOfAttorney(client(), formSave({ status: 'revoked', signed_at: null }))

    expect(saved.status).toBe(status)
    expect(poaRow()).toMatchObject({ status, notes: 'Ny anteckning' })
    expect(poaWrites().map((w) => w.payload.status)).toEqual([status])
  })

  it.each([
    ['ersatt', { ...SIGNED, status: 'replaced' }, 'signed' as const],
    ['avvisad', { status: 'rejected', signed_at: null }, 'draft' as const],
  ])('en %s fullmakt kan fortfarande inte sparas tillbaka i kraft', async (_label, poa, status) => {
    seed(poa)

    await expect(savePowerOfAttorney(client(), formSave({ status }))).rejects.toThrow(/ny fullmakt krävs/i)
    expect(writes).toEqual([])
  })
})

describe('återkallelse av en fullmakt', () => {
  it('en signerad fullmakt återkallas med tidpunkt', async () => {
    seed(SIGNED)

    const revoked = await revokePowerOfAttorney(client(), { powerOfAttorneyId: POA, reason: 'Kunden återkallade' })

    expect(revoked.status).toBe('revoked')
    expect(revoked.revoked_at).toEqual(expect.any(String))
  })

  it('en redan återkallad fullmakt behåller sin återkallelsetid', async () => {
    seed({ ...SIGNED, status: 'revoked', revoked_at: '2026-11-15T10:00:00Z' })

    const revoked = await revokePowerOfAttorney(client(), { powerOfAttorneyId: POA, reason: 'Ny anteckning' })

    expect(revoked).toMatchObject({ status: 'revoked', revoked_at: '2026-11-15T10:00:00Z' })
  })

  it.each([
    ['utgången', { ...SIGNED, status: 'expired' }, 'expired'],
    ['ersatt', { ...SIGNED, status: 'replaced' }, 'replaced'],
    ['avvisad', { status: 'rejected', signed_at: null }, 'rejected'],
  ])('en %s fullmakt är redan avslutad: inget skrivs och felet säger varför', async (_label, poa, state) => {
    seed(poa)

    await expect(revokePowerOfAttorney(client(), { powerOfAttorneyId: POA }))
      .rejects.toThrow(new RegExp(`redan avslutad \\(${state}\\)`))
    expect(writes).toEqual([])
  })
})

it.each([null,'site-a'])('respekterar ny kundanläggning när den tidigare var %s och site_id saknas', async customer_site_id => {
  seed({...SIGNED,customer_site_id,site_id:null})
  await expect(savePowerOfAttorney(concurrentSave({customer_site_id:'site-b'}),formSave())).rejects.toThrow(/ändrades samtidigt/)
  expect(poaWrites()).toEqual([])
  expect(poaRow()).toMatchObject({site_id:null,customer_site_id:'site-b'})
})

it('bevarar tom signerad omfattning vid redigering utan att härleda nya rättigheter',async()=>{
  seed({...SIGNED,scope_summary:{},signed_scope_snapshot:[]})
  const saved = await savePowerOfAttorney(client(),formSave({scopeSummary:{scopes:['supplier_switch']},signedScopes:['supplier_switch']}))
  expect(saved).toMatchObject({scope_summary:{},signed_scope_snapshot:[]})
})

it.each([
  { current: 'site-b', requested: null },
  { current: null, requested: 'site-a' },
])('skyddar osignerad fullmakt när site_id ändras till $current trots oförändrat customer_site_id', async ({ current, requested }) => {
  seed({ status: 'sent', signed_at: null, accepted_at: null, site_id: 'site-a', customer_site_id: 'site-a', scope: 'supplier_switch' })
  const input = formSave({ status: 'sent', signed_at: null, accepted_at: null, site_id: requested })
  await expect(savePowerOfAttorney(concurrentSave({ site_id: current }), input)).rejects.toThrow(/ändrades samtidigt/)
  expect(poaWrites()).toEqual([])
  expect(poaRow()).toMatchObject({ site_id: current, customer_site_id: 'site-a' })
})

describe('Z03 efter redigering av en signerad fullmakt', () => {
  it.each([
    { siteId: null, customerSiteId: null, requested: 'site-a', ready: false },
    { siteId: null, customerSiteId: 'site-a', requested: 'site-b', ready: true },
    { siteId: 'site-a', customerSiteId: null, requested: null, ready: true },
  ])('bevarar site_id=$siteId och customer_site_id=$customerSiteId när formuläret anger $requested',
    async ({ siteId, customerSiteId, requested, ready }) => {
      const { evaluateSiteSwitchReadiness } = await import('@/lib/operations/readiness')
      type Check = Parameters<typeof evaluateSiteSwitchReadiness>[0]
      const common = { company_id: 'company-a', customer_id: 'customer-a', status: 'active',
        grid_owner_id: 'owner-a', grid_area_code: 'ABC', price_area_code: 'SE3' }
      const site = { ...common, id: 'site-a', site_name: 'A', move_in_date: '2026-12-01',
        current_supplier_name: 'Leverantör' } as Check['site']
      const point = { ...common, id: 'point-a', site_id: site.id,
        meter_point_id: '735999000000000001' } as Check['meteringPoints'][number]
      seed({ ...SIGNED, site_id: siteId, customer_site_id: customerSiteId, metering_point_id: null,
        signed_scope_snapshot: ['supplier_switch'], contract_id: 'contract-a', created_at: SIGNED.signed_at })
      const check = () => evaluateSiteSwitchReadiness({
        site, meteringPoints: [point], contractId: 'contract-a', meteringPointId: point.id,
        powersOfAttorney: [poaRow() as unknown as Check['powersOfAttorney'][number]],
        now: new Date('2026-12-19T10:00:00Z'),
      })
      const expected = { isReady: ready, latestPowerOfAttorneyId: ready ? POA : null }
      expect(check()).toMatchObject(expected)
      await savePowerOfAttorney(client(), formSave({ site_id: requested, notes: 'Oförändrat mandat' }))
      expect(check()).toMatchObject(expected)
      if (!ready) expect(check().issues.map(issue => issue.code)).toContain('power_of_attorney_missing')
      expect(poaRow()).toMatchObject({ site_id: siteId, customer_site_id: customerSiteId, notes: 'Oförändrat mandat' })
    })
})
