// ediel-defect: G2-D-TENANT-ACK-OMBUD
// Behaviour of supabase/migrations/20261208520000_ediel_wire_reference_owner_lookup.sql
// on the complete GEN export. Reservations are written by the production
// gridex_ediel_wire_namespace.reserve(). The production ACK resolver
// (resolveAckTenantFromOriginalReferences) derives the lookup keys and calls
// this function and ediel_messages on the same PGlite database, so the TS/SQL
// key contract is proven end to end for X and Y behind the ombud 21660. Only
// the legal-context read is a declared substitute (no first-persistence receipt).
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const pg = vi.hoisted(() => ({ db: null as import('@electric-sql/pglite').PGlite | null,
  lookups: [] as Array<{ args: Record<string, unknown>; rows: unknown[] }> }))
vi.mock('@/lib/supabase/service', () => {
  const awaitable = <T>(promise: Promise<T>) => Object.assign(promise, { abortSignal: () => promise })
  return { supabaseService: {
    rpc: (name: string, args: Record<string, unknown>) => awaitable((async () => {
      if (name === 'ediel_lookup_wire_reference_owner_v1') {
        const rows = (await pg.db!.query(`select source_message_id::text, company_id::text from public.ediel_lookup_wire_reference_owner_v1($1, $2, $3, $4, $5)`,
          [args.p_environment, args.p_sender_namespace, args.p_application_namespace, args.p_reference_kind, args.p_wire_reference])).rows
        pg.lookups.push({ args, rows })
        return { data: rows, error: null }
      }
      if (name === 'ediel_require_inbound_legal_context_v1') {
        const row = (await pg.db!.query<{ raw: string }>(`select raw_payload raw from public.ediel_messages where id = $1 and company_id = $2`,
          [args.p_message_id, args.p_company_id])).rows[0]
        const legal = /NAD\+FR\+(\d+):/.exec(row?.raw ?? '')?.[1]
        return row && legal ? { data: { companyId: args.p_company_id, environment: 'test', direction: 'outbound', legalActorId: 'actor',
          legalEdielId: legal, transportActorId: 'platform-ombud', transportEdielId: '21660', actorRole: 'electricity_supplier',
          applicationReference: '23-DDQ-PRODAT', observedAt: '2026-12-01T09:00:00Z' }, error: null }
          : { data: null, error: { message: 'ediel_inbound_legal_context_required' } }
      }
      throw new Error(`unexpected_rpc_${name}`)
    })()),
    from: (table: string) => {
      if (table !== 'ediel_messages') throw new Error(`unexpected_table_${table}`)
      let ids: unknown[] = []
      const chain: Record<string, unknown> = {
        select: () => chain, limit: () => chain, abortSignal: () => chain,
        in: (_column: string, values: unknown[]) => { ids = values; return chain },
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => pg.db!
          .query(`select * from public.ediel_messages where id = any($1::uuid[])`, [ids])
          .then(result => ({ data: result.rows, count: result.rows.length, error: null })).then(resolve, reject),
      }
      return chain
    },
  } }
})

import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { resolveAckTenantFromOriginalReferences } from '@/lib/ediel/core/tenantResolver'

const MIGRATION = readFileSync('supabase/migrations/20261208520000_ediel_wire_reference_owner_lookup.sql', 'utf8')
const FN = 'public.ediel_lookup_wire_reference_owner_v1(text,text,text,text,text)'
const OMBUD = '21660'
const GRID_OWNER = '99903'
const APP = '23-DDQ-PRODAT'
const X = { id: 'b1000000-0000-4000-8000-000000000001', company: 'b1000000-0000-4000-8000-0000000000c1', legal: '99901', interchange: 'GXI0001', document: 'GXD0001', line: 'GXT0001' }
const Y = { id: 'b1000000-0000-4000-8000-000000000002', company: 'b1000000-0000-4000-8000-0000000000c2', legal: '99902', interchange: 'GXI0002', document: 'GXD0002', line: 'GXT0002' }

const original = (sent: typeof X) => EdifactEnvelopeCodec.encode({ sender: OMBUD, receiver: GRID_OWNER, environment: 'test',
  applicationReference: APP, acknowledgementRequest: true, interchangeReference: sent.interchange, messages: [{ messageReference: '1',
    messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: [`BGM+Z03+${sent.document}+9+AB`, `NAD+FR+${sent.legal}:160:SVK`,
      `NAD+DO+${GRID_OWNER}:160:SVK`, 'LIN+1', `RFF+LI:${sent.line}`] }] })
const contrl = (sent: typeof X) => EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test',
  applicationReference: APP, acknowledgementRequest: false, interchangeReference: 'NOI0001', messages: [{ messageReference: '1',
    messageTypeToken: 'CONTRL:2:2:UN', businessSegments: [`UCI+${sent.interchange}+${OMBUD}:ZZ+${GRID_OWNER}:ZZ+1`] }] })
const aperak = (sent: typeof X) => EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test',
  applicationReference: APP, acknowledgementRequest: false, interchangeReference: 'NOI0002', messages: [{ messageReference: '1',
    messageTypeToken: 'APERAK:D:96A:UN:E2SE6A', businessSegments: ['BGM+++34', `RFF+ACW:${sent.document}`, `NAD+FR+${GRID_OWNER}:160:SVK`,
      `NAD+DO+${sent.legal}:160:SVK`, 'ERC+100', `RFF+LI:${sent.line}`] }] })
const resolveAck = async (raw: string) => {
  pg.lookups = []
  const resolution = await resolveAckTenantFromOriginalReferences({ id: 'ack', direction: 'inbound', environment: 'test', raw_payload: raw })
  return { resolution, lookups: pg.lookups }
}

let counter = 0
const uuid = () => `00000000-0000-4000-8000-${(++counter).toString().padStart(12, '0')}`

async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const [schema, name] = table.split('.')
  const cols = new Map((await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])).rows
    .map(row => [row.attname, row]))
  const row: Record<string, unknown> = {}
  for (const [col, meta] of cols) {
    if (!meta.required) continue
    const t = meta.type
    row[col] = t.endsWith('[]') ? '{}' : t === 'uuid' ? uuid() : /^(integer|bigint|smallint|numeric)/.test(t) ? 0
      : t === 'boolean' ? false : t.startsWith('timestamp') ? '2026-12-01T09:00:00Z' : t === 'date' ? '2026-12-01'
        : t === 'jsonb' ? {} : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const n of names) if (!cols.has(n)) throw new Error(`${table}.${n} missing`)
  await db.query(`insert into ${table} (${names.map(n => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`,
  names.map(n => (row[n] !== null && typeof row[n] === 'object' ? JSON.stringify(row[n]) : row[n])))
}

async function lookup(db: PGlite, key: { senderNamespace: string; applicationNamespace: string; referenceKind: string; wireReference: string }) {
  return (await db.query<{ source_message_id: string; company_id: string }>(
    `select source_message_id::text, company_id::text from ${FN.replace(/\(.*$/, '')}($1, $2, $3, $4, $5)`,
    ['test', key.senderNamespace, key.applicationNamespace, key.referenceKind, key.wireReference])).rows
}

describe('20261208520000 ediel_lookup_wire_reference_owner_v1', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    pg.db = db
    // Once the migration is in the adopted schema capture, the canonical database already holds it.
    const captured = (await db.query<{ present: boolean }>("select to_regprocedure('public.ediel_lookup_wire_reference_owner_v1(text, text, text, text, text)') is not null present")).rows[0].present
    if (!captured) await db.exec(MIGRATION)
    // A schema-only capture carries no ledger row; 20261208530000 ends with this inspection.
    else await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
    // Seed only the two sent originals; their reservations come from reserve().
    await db.exec('set session_replication_role = replica')
    for (const sent of [X, Y]) {
      await seed(db, 'public.ediel_messages', { id: sent.id, company_id: sent.company, direction: 'outbound', environment: 'test',
        message_family: 'PRODAT', message_code: 'Z03', raw_payload: original(sent), message_sent_at: '2026-12-01T09:00:00Z' })
    }
    await db.exec('set session_replication_role = origin')
    for (const sent of [X, Y]) {
      await db.query(`select gridex_ediel_wire_namespace.reserve(e) from public.ediel_messages e where e.id = $1`, [sent.id])
    }
  }, 120_000)

  it('is a SECURITY DEFINER read with a locked search_path, executable only by service_role', async () => {
    const security = (await db.query<Record<string, unknown>>(`select p.prosecdef, p.provolatile, p.proconfig,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service_role
      from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0]
    expect(security).toEqual({ prosecdef: true, provolatile: 's', proconfig: ['search_path=pg_catalog'], anon: false, authenticated: false, service_role: true })
    await db.exec('set role authenticated')
    await expect(db.query(`select * from public.ediel_lookup_wire_reference_owner_v1('test', $1, '', 'UNB', $2)`, [OMBUD, X.interchange]))
      .rejects.toThrow(/permission denied/)
    await db.exec('reset role')
  })

  it('the resolver binds a CONTRL on X\'s original to X through X\'s UNB reservation', async () => {
    const { resolution, lookups } = await resolveAck(contrl(X))
    expect(lookups).toEqual([{ args: { p_environment: 'test', p_sender_namespace: OMBUD, p_application_namespace: '',
      p_reference_kind: 'UNB', p_wire_reference: X.interchange }, rows: [{ source_message_id: X.id, company_id: X.company }] }])
    expect(resolution).toMatchObject({ status: 'tenant_resolved', companyId: X.company, qualification: 'unique' })
  })

  it('the resolver binds an APERAK on Y\'s original to Y through the BGM reservation under its NAD+DO', async () => {
    const { resolution, lookups } = await resolveAck(aperak(Y))
    expect(lookups).toEqual([{ args: { p_environment: 'test', p_sender_namespace: Y.legal, p_application_namespace: APP,
      p_reference_kind: 'BGM', p_wire_reference: Y.document }, rows: [{ source_message_id: Y.id, company_id: Y.company }] }])
    expect(resolution).toMatchObject({ status: 'tenant_resolved', companyId: Y.company, qualification: 'unique' })
  })

  it('the resolver finds no owner for an ACK on an unknown original', async () => {
    const { resolution, lookups } = await resolveAck(contrl({ ...X, interchange: 'GXI9999' }))
    expect(lookups.map(lookup => lookup.rows)).toEqual([[]])
    expect(resolution).toMatchObject({ status: 'tenant_not_found', companyId: null, reason: 'ack_original_not_found' })
  })

  it('returns no owner for an unknown reference or another legal namespace', async () => {
    expect(await lookup(db, { senderNamespace: OMBUD, applicationNamespace: '', referenceKind: 'UNB', wireReference: 'GXI9999' })).toEqual([])
    // Y's document under X's legal namespace is not Y's reservation.
    expect(await lookup(db, { senderNamespace: X.legal, applicationNamespace: APP, referenceKind: 'BGM', wireReference: Y.document })).toEqual([])
    // The ombud is never the BGM namespace of a represented supplier.
    expect(await lookup(db, { senderNamespace: OMBUD, applicationNamespace: APP, referenceKind: 'BGM', wireReference: X.document })).toEqual([])
  })

  it('returns no owner when the reserved message no longer carries the reserving company', async () => {
    await db.exec('set session_replication_role = replica')
    await db.query(`update public.ediel_messages set company_id = $1 where id = $2`, [Y.company, X.id])
    await db.exec('set session_replication_role = origin')
    const key = { senderNamespace: OMBUD, applicationNamespace: '', referenceKind: 'UNB', wireReference: X.interchange }
    expect(await lookup(db, key)).toEqual([])
    await db.exec('set session_replication_role = replica')
    await db.query(`update public.ediel_messages set company_id = $1 where id = $2`, [X.company, X.id])
    await db.exec('set session_replication_role = origin')
    expect(await lookup(db, key)).toEqual([{ source_message_id: X.id, company_id: X.company }])
  })

  it('refuses a partial or unsupported key instead of listing reservations', async () => {
    for (const args of [['test', '', '', 'UNB', X.interchange], ['test', OMBUD, null, 'UNB', X.interchange], ['test', OMBUD, '', 'UNH', '1'],
      ['test', OMBUD, '', 'UNB', ''], ['staging', OMBUD, '', 'UNB', X.interchange]]) {
      await expect(db.query(`select * from public.ediel_lookup_wire_reference_owner_v1($1, $2, $3, $4, $5)`, args))
        .rejects.toThrow(/ediel_wire_reference_owner_lookup_invalid/)
    }
  })
})
