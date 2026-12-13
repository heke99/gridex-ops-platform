// Rättningsplanen steg 8 (uppföljning #1361: sekundprecision i kausalitetsjämförelser för Z02, Z14 och E66)
// Behaviour of supabase/migrations/20261212000100_ediel_send_second_causality_z02_z14_e66.sql on
// the complete GEN export: only the causal comparison changes, the pinned bodies are required, and
// ACL, owner, language, return type, security and configuration stay unchanged.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261212000100_ediel_send_second_causality_z02_z14_e66.sql', 'utf8')
const TARGETS = {
  'gridex_received_sources.received_z14_reporting_source_basis_v1(uuid,uuid)': {
    before: 'z.message_sent_at>s.source_received_at', after: "date_trunc('second',z.message_sent_at)>s.source_received_at" },
  'gridex_e66_intake.offset_rejection_request_v1(uuid,text,uuid,uuid)': {
    before: 'received.message_received_at<outgoing.message_sent_at', after: "received.message_received_at<pg_catalog.date_trunc('second',outgoing.message_sent_at)" },
  'gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid)': {
    before: 'AND a.observed_at<=v_source.source_received_at', after: "date_trunc('second',a.observed_at)<=v_source.source_received_at" },
  'gridex_received_sources.z02_address_source_basis_v1(uuid,uuid)': {
    before: 'AND a.observed_at<=s.source_received_at', after: "date_trunc('second',a.observed_at)<=s.source_received_at" },
} as const

type ProcRow = { signature: string; src: string; attributes: Record<string, unknown> }
async function procs(db: PGlite): Promise<Map<string, ProcRow>> {
  const rows = (await db.query<ProcRow>(`select s.signature, p.prosrc src,
      to_jsonb(p) - 'prosrc' || jsonb_build_object('acl', p.proacl::text) attributes
    from unnest($1::text[]) s(signature) join pg_catalog.pg_proc p on p.oid = to_regprocedure(s.signature)`, [Object.keys(TARGETS)])).rows
  return new Map(rows.map(row => [row.signature, row]))
}

describe('send-second causality migration on the complete schema', () => {
  let db: PGlite
  let before: Map<string, ProcRow>
  beforeAll(async () => {
    // The state before 20261212000100: the last GEN capture without it (d80a441ac, schema 4e30d381).
    db = await createFullCanonicalDatabase('d80a441ac')
    before = await procs(db)
    await db.exec(MIGRATION)
  }, 240_000)

  it('rewrites exactly the causal comparison of each function and nothing else', async () => {
    expect([...before.keys()].sort()).toEqual(Object.keys(TARGETS).sort())
    const after = await procs(db)
    for (const [signature, { before: oldPredicate, after: newPredicate }] of Object.entries(TARGETS)) {
      const old = before.get(signature)!, current = after.get(signature)!
      expect(old.src).toContain(oldPredicate)
      expect(current.src).toContain(newPredicate)
      expect(current.attributes).toEqual(old.attributes)
      // The only textual change is the truncation of the send instant.
      expect(current.src.replace(/pg_catalog\.date_trunc\('second',([a-z_.]+)\)/g, '$1')).toBe(old.src)
    }
  })

  it('accepts a receipt in the same IMAP second as the send and still refuses one from the previous second', async () => {
    const rows = (await db.query<{ same: boolean; earlier: boolean }>(`select
      pg_catalog.date_trunc('second', '2026-12-10 10:00:00.734+00'::timestamptz) <= '2026-12-10 10:00:00+00'::timestamptz same,
      pg_catalog.date_trunc('second', '2026-12-10 10:00:00.734+00'::timestamptz) <= '2026-12-10 09:59:59+00'::timestamptz earlier`)).rows
    expect(rows[0]).toEqual({ same: true, earlier: false })
  })

  it('refuses to run on a changed body (the pinned prosrc no longer matches)', async () => {
    await expect(db.exec(MIGRATION)).rejects.toThrow(/ediel_send_second_causality_prerequisite_changed/)
  })

  it('the GEN capture before 20261213410000 holds the migrated bodies', async () => {
    // 20261213410000 later rewrites received_z14_reporting_source_basis_v1 under its own prosrc pin, so the
    // migrated bodies are checked against the last capture before it (bf2ad0b88, schema 89d6e0ea).
    const after = await procs(db)
    const schema = execFileSync('git', ['show', 'bf2ad0b88:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    for (const signature of Object.keys(TARGETS)) expect(schema).toContain(after.get(signature)!.src)
  })
})
