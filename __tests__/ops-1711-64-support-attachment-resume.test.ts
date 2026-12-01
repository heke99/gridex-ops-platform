// ops-finding: OPS-1711-64
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const rows: Row[] = []
const objects = new Map<string, Buffer>()
let uploadFails = false
let updateFails = false
let deleteFails = false
const uploads: Array<{ path: string; upsert: boolean }> = []

function query(op: 'select' | 'insert' | 'update', values?: Row) {
  const filters: Array<(row: Row) => boolean> = []
  let head = false
  let inserted: Row | null = null
  const api: Record<string, unknown> = {
    eq: (field: string, value: unknown) => { filters.push((row) => row[field] === value); return api },
    gte: (field: string, value: string) => { filters.push((row) => String(row[field]) >= value); return api },
    order: () => api,
    limit: () => api,
    select: () => api,
    matched: () => rows.filter((row) => filters.every((f) => f(row))),
    single: async () => {
      if (op === 'insert') return { data: inserted, error: null }
      if (op === 'update' && updateFails) return { data: null, error: { message: 'status write lost' } }
      const hit = (api.matched as () => Row[])()
      if (op === 'update') hit.forEach((row) => Object.assign(row, values))
      return { data: hit[0] ?? null, error: null }
    },
    maybeSingle: async () => ({ data: (api.matched as () => Row[])()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => {
      const hit = (api.matched as () => Row[])()
      return resolve({ data: head ? null : hit, count: hit.length, error: null })
    },
  }
  if (op === 'insert') {
    inserted = { id: `att-${rows.length + 1}`, created_at: new Date().toISOString(), ...values }
    rows.push(inserted)
  }
  return Object.assign(api, { setHead: (h: boolean) => { head = h } })
}

vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, _t: string, _c: string, options?: { head?: boolean }) => {
    const q = query('select') as Record<string, unknown> & { setHead: (h: boolean) => void }
    q.setHead(Boolean(options?.head))
    return (q.eq as (f: string, v: unknown) => unknown)('company_id', companyId)
  },
  tenantInsert: (companyId: string, _t: string, values: Row) => query('insert', { company_id: companyId, ...values }),
  tenantUpdate: (companyId: string, _t: string, values: Row) => (query('update', values).eq as (f: string, v: unknown) => unknown)('company_id', companyId),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: () => ({ delete: () => { const r = { eq: () => r, then: (resolve: (v: unknown) => unknown) => resolve(deleteFails ? { error: { message: 'down' }, count: null } : { error: null, count: 1 }) }; return r } }),
    // API-70 stand-in for the atomic reservation (native proof: migration 20261201160100).
    rpc: async (name: string, args: Row) => {
      expect(name).toBe('gridex_reserve_customer_support_attachment_v1')
      const row = { id: `att-${rows.length + 1}`, created_at: new Date().toISOString(), company_id: args.p_company_id,
        customer_id: args.p_customer_id, customer_case_id: args.p_case_id, public_reference: args.p_public_reference,
        file_name: args.p_file_name, declared_mime_type: args.p_declared_mime_type, byte_size: args.p_byte_size,
        sha256: args.p_sha256, storage_path: args.p_storage_path, visibility: 'customer', uploaded_by_kind: 'customer',
        api_client_id: args.p_api_client_id, scan_status: 'quarantined' }
      rows.push(row)
      return { data: row, error: null }
    },
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Buffer, options?: { upsert?: boolean }) => {
          if (uploadFails) return { error: { message: 'down' } }
          if (objects.has(path) && !options?.upsert) return { error: { message: 'exists' } }
          uploads.push({ path, upsert: Boolean(options?.upsert) })
          objects.set(path, Buffer.from(bytes)); return { error: null }
        },
        remove: async (paths: string[]) => { paths.forEach((p) => objects.delete(p)); return { error: null } },
        download: async (path: string) => {
          const bytes = objects.get(path)
          return bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: { message: 'missing' } }
        },
      }),
    },
  },
}))

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const scope = { companyId: COMPANY, customerId: 'cust-1', caseId: 'case-1' }
const pdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'latin1')
const staff = (userId = 'u1') => ({ ...scope, bytes: pdf, fileName: 'avtal.pdf', declaredMime: 'application/pdf', visibility: 'internal' as const, uploadedBy: { kind: 'staff' as const, userId } })

beforeEach(() => { rows.length = 0; objects.clear(); uploads.length = 0; uploadFails = false; updateFails = false; deleteFails = false })

describe('OPS-1711-64 interrupted staff attachment check', () => {
  it('a retry of the same file resumes the stuck quarantined attachment instead of creating a second one', async () => {
    const { addSupportAttachment } = await import('@/lib/customer-service/supportAttachments')
    updateFails = true; deleteFails = true
    await expect(addSupportAttachment(staff())).rejects.toBeTruthy()
    expect(rows).toHaveLength(1)
    expect(rows[0].scan_status).toBe('quarantined')
    updateFails = false; deleteFails = false
    const resumed = await addSupportAttachment(staff())
    expect(rows).toHaveLength(1)
    expect(resumed).toMatchObject({ id: rows[0].id, scan_status: 'released' })
    expect(objects.size).toBe(1)
  })

  it('a different staff user or a different file still creates its own attachment', async () => {
    const { addSupportAttachment } = await import('@/lib/customer-service/supportAttachments')
    updateFails = true; deleteFails = true
    await expect(addSupportAttachment(staff())).rejects.toBeTruthy()
    updateFails = false; deleteFails = false
    await addSupportAttachment(staff('u2'))
    expect(rows).toHaveLength(2)
    expect(rows[0].scan_status).toBe('quarantined')
  })

  it('a released copy of the same file is not reused; a new upload stays a new row', async () => {
    const { addSupportAttachment } = await import('@/lib/customer-service/supportAttachments')
    await addSupportAttachment(staff())
    await addSupportAttachment(staff())
    expect(rows).toHaveLength(2)
  })

  it('labels a stale quarantine as an interrupted check with a next step', async () => {
    const { supportAttachmentScanState } = await import('@/lib/customer-service/supportAttachments')
    const now = Date.parse('2026-12-01T12:00:00Z')
    expect(supportAttachmentScanState({ scan_status: 'quarantined', created_at: '2026-12-01T11:59:00Z' }, now)).toBe('checking')
    expect(supportAttachmentScanState({ scan_status: 'quarantined', created_at: '2026-12-01T11:00:00Z' }, now)).toBe('interrupted')
    expect(supportAttachmentScanState({ scan_status: 'released', created_at: '2026-12-01T11:00:00Z' }, now)).toBe('released')
    expect(supportAttachmentScanState({ scan_status: 'rejected', created_at: '2026-12-01T11:00:00Z' }, now)).toBe('rejected')
  })
})
