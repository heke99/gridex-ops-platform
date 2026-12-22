/**
 * In-memory database/storage for the mounted customer support routes (tests only). Supports the
 * keyset `.or()` filters and multi-column ordering so that real cursor pagination is exercised.
 */
import { postgrestOr, sortRows } from './postgrestOrFilter'

type Row = Record<string, unknown>
export const db: Record<string, Row[]> = {}
export const objects = new Map<string, Buffer>()
let idCounter = 0
export const nextId = () => `00000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`

function readPath(row: Row, field: string): unknown {
  const json = /^(\w+)->>(\w+)$/.exec(field)
  if (json) {
    const value = (row[json[1]] as Row | null)?.[json[2]]
    return value === undefined || value === null ? null : String(value)
  }
  return row[field]
}

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  const orders: Array<{ column: string; ascending: boolean }> = []
  let mode: 'select' | 'insert' | 'update' = 'select'
  let pending: Row[] = []
  let patch: Row = {}
  let limit: number | null = null
  let head = false
  let conflict = false
  const api: Record<string, unknown> = {
    select: (_columns?: string, options?: { head?: boolean }) => { head = Boolean(options?.head); return api },
    gte: (field: string, value: string) => { filters.push((row) => String(readPath(row, field)) >= value); return api },
    eq: (field: string, value: unknown) => { filters.push((row) => readPath(row, field) === value); return api },
    in: (field: string, values: unknown[]) => { filters.push((row) => values.includes(readPath(row, field))); return api },
    contains: (field: string, value: Row) => {
      filters.push((row) => Object.entries(value).every(([key, v]) => (row[field] as Row | null)?.[key] === v))
      return api
    },
    is: (field: string, value: unknown) => { filters.push((row) => (row[field] ?? null) === value); return api },
    or: (expression: string) => { filters.push(postgrestOr(expression)); return api },
    order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending ?? true }); return api },
    limit: (value: number) => { limit = value; return api },
    insert: (value: Row | Row[]) => {
      mode = 'insert'
      const key = (row: Row) => [row.company_id, row.api_client_id, row.route, row.idempotency_key].join('|')
      if (table === 'customer_portal_write_idempotency' && !Array.isArray(value)
        && (db[table] ?? []).some((row) => key(row) === key(value))) {
        conflict = true
        pending = []
        return api
      }
      pending = (Array.isArray(value) ? value : [value]).map((row) => ({
        id: nextId(), ...(table === 'customer_cases' ? { status: 'open', resolved_at: null } : {}), created_at: new Date(Date.now() + idCounter).toISOString(), updated_at: new Date().toISOString(), metadata: {}, ...row,
      }))
      db[table] = [...(db[table] ?? []), ...pending]
      return api
    },
    update: (value: Row) => { mode = 'update'; patch = value; return api },
    rows(): Row[] {
      if (mode === 'insert') return pending
      const matched = (db[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
      if (mode === 'update') { matched.forEach((row) => Object.assign(row, patch)); return matched }
      const sorted = sortRows(matched, orders.length ? orders : [{ column: 'created_at', ascending: true }])
      return limit === null ? sorted : sorted.slice(0, limit)
    },
    single: async () => (conflict ? { data: null, error: { code: '23505' } } : { data: (api.rows as () => Row[])()[0] ?? null, error: null }),
    maybeSingle: async () => (conflict ? { data: null, error: { code: '23505' } } : { data: (api.rows as () => Row[])()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => {
      const rows = (api.rows as () => Row[])()
      return resolve({ data: head ? null : rows, count: rows.length, error: null })
    },
  }
  return api
}

/**
 * Synthetic transaction boundary for route/visibility/replay tests. Ordinary
 * defaults still come from the unchanged shared case command. This port does
 * not implement quota admission, locking or rollback: the actual migration is
 * exercised separately in customer-support-quota-sql.test.ts.
 */
export function makeSupportTransactionPort(tables: Record<string, Row[]>, from: (table: string) => Record<string, unknown>) {
  async function appendMessage(args: Row, caseId: unknown, message: unknown) {
    const query = from('customer_case_events')
    const insert = query.insert as (row: Row) => unknown
    insert({ company_id: args.p_company_id, customer_id: args.p_customer_id,
      customer_case_id: caseId, event_type: 'support_customer_message', event_status: 'info', message,
      created_by: null, payload: { visibility: 'customer', author_type: 'customer', channel: 'customer_portal',
        api_client_id: args.p_api_client_id, portal_identity_id: args.p_portal_identity_id } })
    return (query.single as () => Promise<{ data: Row; error: null }>)()
  }

  return async (name: string, args: Row) => {
    if (name === 'gridex_create_customer_support_case_v1') {
      const { createTenantSupportCase } = await import('@/lib/customer-cases/support')
      const { publicReference } = await import('@/lib/integrations/publicReferences')
      const created = await createTenantSupportCase({
        companyId: String(args.p_company_id), customerId: String(args.p_customer_id),
        title: String(args.p_title), description: String(args.p_message), category: String(args.p_category),
        channel: 'customer_portal', idempotencyKey: String(args.p_idempotency_key), actorUserId: null,
        metadata: { description_visibility: 'customer', opened_by: 'customer',
          api_client_id: args.p_api_client_id, portal_identity_id: args.p_portal_identity_id },
      })
      const row = tables.customer_cases.find(value => value.id === created.case.id)
      if (!row) throw new Error('Synthetic support case result missing')
      row.metadata = { ...(row.metadata as Row), support_public_reference: publicReference('support_case', String(args.p_company_id), row.id) }
      if (!tables.customer_case_events.some(value => value.customer_case_id === row.id && value.event_type === 'support_customer_message')) {
        await appendMessage(args, row.id, row.description)
      }
      return { data: { case: row, reused: created.reused }, error: null }
    }
    if (name === 'gridex_add_customer_support_message_v1') {
      return appendMessage(args, args.p_case_id, args.p_message)
    }
    if (name === 'gridex_reserve_customer_support_attachment_v1') {
      // API-70 stand-in: inserts the quarantined customer row. Guard locking and
      // the atomic 24 h count are proven natively against the actual migration.
      const used = (tables.customer_case_attachments ?? []).filter(row => row.company_id === args.p_company_id &&
        row.customer_id === args.p_customer_id && row.uploaded_by_kind === 'customer').length
      if (used >= 20) return { data: null, error: { code: 'P0001', message: 'support_attachment_quota_exceeded' } }
      const query = from('customer_case_attachments')
      const insert = query.insert as (row: Row) => unknown
      insert({ company_id: args.p_company_id, customer_id: args.p_customer_id, customer_case_id: args.p_case_id,
        public_reference: args.p_public_reference, file_name: args.p_file_name, declared_mime_type: args.p_declared_mime_type,
        byte_size: args.p_byte_size, sha256: args.p_sha256, storage_path: args.p_storage_path, visibility: 'customer',
        uploaded_by_kind: 'customer', uploaded_by_user_id: null, api_client_id: args.p_api_client_id, scan_status: 'quarantined' })
      return (query.single as () => Promise<{ data: Row; error: null }>)()
    }
    throw new Error('Unexpected synthetic support transaction port')
  }
}

export const serviceMock = {
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: makeSupportTransactionPort(db, builder),
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Buffer) => { objects.set(path, Buffer.from(bytes)); return { error: null } },
        remove: async (paths: string[]) => { paths.forEach((path) => objects.delete(path)); return { error: null } },
        download: async (path: string) => {
          const bytes = objects.get(path)
          return bytes ? { data: new Blob([new Uint8Array(bytes)]), error: null } : { data: null, error: { message: 'missing' } }
        },
      }),
    },
  },
}

export const TENANT_A = '0000000a-0000-4000-8000-000000000000'
export const TENANT_B = '0000000b-0000-4000-8000-000000000000'
export const CUSTOMER_A1 = '000000a1-0000-4000-8000-000000000000'
export const CUSTOMER_A2 = '000000a2-0000-4000-8000-000000000000'

export function resetSupportDb() {
  objects.clear()
  for (const key of Object.keys(db)) delete db[key]
  db.customers = [{ id: CUSTOMER_A1, company_id: TENANT_A }, { id: CUSTOMER_A2, company_id: TENANT_A }]
  db.customer_cases = []
  db.customer_case_events = []
  db.customer_case_attachments = []
  db.customer_portal_write_idempotency = []
  db.audit_logs = []
}
