// Step 1b (L1) of the fullmakt plan: the database keeps an ended fullmakt ended
// for every writer. Runs the captured production definitions of the
// powers_of_attorney table, its revocation stamp and verification triggers, the
// verification RPC and the expiry sweep in PGlite, then applies the forward
// migration 20261224110000 and proves:
//   a. no status change out of revoked, annulled, replaced, superseded, expired
//      or rejected;
//   b. revoked_at is never cleared or moved once set;
//   c. the signing evidence of a signed or ended fullmakt is only filled in,
//      never replaced;
// while the legitimate transitions and writers keep working.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>

const migrationDirectory = path.join(process.cwd(), 'supabase', 'migrations')
const MIGRATION = '20261224110000_poa_ended_state_and_signed_evidence_guard.sql'

function fixtureSql(schema: string): string {
  const statements: string[] = []
  const take = (pattern: RegExp, label: string) => {
    const found = schema.match(pattern)
    assert.ok(found, `Missing captured ${label}`)
    statements.push(found[0])
  }
  for (const name of ['gridex_new_public_resource_reference', 'gridex_normalize_audit_context_v1', 'gridex_poa_validity_end_v1']) {
    take(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n\$\$;`, 's'), `function ${name}`)
  }
  for (const name of ['powers_of_attorney', 'power_of_attorney_events', 'audit_logs']) {
    take(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'), `table ${name}`)
  }
  for (const name of ['gridex_power_of_attorney_revocation_stamp_v1', 'gridex_power_of_attorney_verified_before_signed_v1', 'gridex_verify_power_of_attorney_v1', 'gridex_expire_overdue_powers_of_attorney_v1']) {
    take(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n\$\$;`, 's'), `function ${name}`)
  }
  for (const name of ['powers_of_attorney_revocation_stamp_tg', 'powers_of_attorney_verified_before_signed_tg', 'audit_logs_normalize_context_v1']) {
    take(new RegExp(String.raw`CREATE TRIGGER ${name} .*?;`), `trigger ${name}`)
  }
  return statements.join('\n\n')
}

const COMPANY = '00000000-0000-4000-8000-0000000004a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000004b0'
const CUSTOMER = '00000000-0000-4000-8000-0000000004a1'
const ACTOR = '00000000-0000-4000-8000-0000000004a2'
const LEGAL_TEXT = '00000000-0000-4000-8000-0000000004a3'
const BUNDLE_DOCUMENT = '00000000-0000-4000-8000-0000000004a4'
const REVOKED_AT = '2026-06-01T08:00:00.000Z'
const SIGNED_AT = '2026-01-10T09:00:00.000Z'

let db: PGlite

const signedEvidence: Row = {
  signer_name: 'Synthetic Signer',
  signer_identity_number: '190001010000',
  method: 'bankid',
  signed_at: SIGNED_AT,
  accepted_at: SIGNED_AT,
  legal_text_version_id: LEGAL_TEXT,
  legal_bundle_version_document_id: BUNDLE_DOCUMENT,
  signed_scope_snapshot: ['supplier_switch'],
  evidence_payload: { source: 'website_api', accepted_at: SIGNED_AT, scopes: ['supplier_switch'] },
  fullmakt_snapshot: { snapshot_version: 'website_poa_v1', legal_text: { id: LEGAL_TEXT, body: 'Syntetisk fullmaktstext' } },
}

async function insertPoa(values: Row): Promise<string> {
  const row: Row = { company_id: COMPANY, customer_id: CUSTOMER, scope: 'supplier_switch', status: 'signed', ...signedEvidence, ...values }
  const columns = Object.keys(row)
  const placeholders = columns.map((column, index) =>
    ['signed_scope_snapshot', 'evidence_payload', 'fullmakt_snapshot', 'metadata'].includes(column) ? `$${index + 1}::jsonb` : `$${index + 1}`)
  const params = columns.map((column) =>
    ['signed_scope_snapshot', 'evidence_payload', 'fullmakt_snapshot', 'metadata'].includes(column) && row[column] !== null
      ? JSON.stringify(row[column]) : row[column])
  const result = await db.query<{ id: string }>(
    `INSERT INTO public.powers_of_attorney (${columns.join(',')}) VALUES (${placeholders.join(',')}) RETURNING id`, params)
  return result.rows[0].id
}

async function poa(id: string): Promise<Row> {
  return (await db.query<{ row: Row }>('SELECT to_jsonb(p) row FROM public.powers_of_attorney p WHERE id = $1', [id])).rows[0].row
}

async function update(id: string, set: string, params: unknown[] = []): Promise<void> {
  await db.query(`UPDATE public.powers_of_attorney SET ${set} WHERE id = $${params.length + 1}`, [...params, id])
}

async function refused(id: string, set: string, params: unknown[], message: string, detail?: string) {
  const before = await poa(id)
  const failure = await update(id, set, params).then(() => null, (error: { message?: string; detail?: string }) => error)
  expect(failure, `expected "${set}" to be refused`).not.toBeNull()
  expect(failure?.message).toBe(message)
  if (detail) expect(failure?.detail).toContain(detail)
  expect(await poa(id)).toEqual(before)
}

const asUser = (company: string | null) => db.query(
  "SELECT set_config('test.uid', $1, false), set_config('test.role', 'authenticated', false), set_config('test.writable_company', $2, false)",
  [ACTOR, company ?? ''])
const asServiceRole = () => db.query(
  "SELECT set_config('test.uid', '', false), set_config('test.role', 'service_role', false), set_config('test.writable_company', '', false)")

beforeAll(async () => {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  db = new PGlite()
  await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;')
  // Test-only stand-ins for the auth helpers and the company write check. The
  // write check allows exactly the company set for the session.
  await db.exec(`CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.role', true), ''), 'anon') $$;
CREATE FUNCTION public.gridex_can_write_company(p_company_id uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT p_company_id IS NOT NULL AND p_company_id::text = current_setting('test.writable_company', true) $$;`)
  // Who may handle a protected customer is proven in the r443 protected suites.
  await db.exec(`CREATE SCHEMA gridex_protected_customers;
CREATE FUNCTION gridex_protected_customers.assert_caller_v1(uuid, uuid) RETURNS void LANGUAGE sql AS 'SELECT'`)
  await db.exec(fixtureSql(schema))
  await db.exec(fs.readFileSync(path.join(migrationDirectory, MIGRATION), 'utf8'))
}, 30000)

afterAll(async () => { await db?.close() })

beforeEach(async () => { await asServiceRole() })

// The table accepts these two ended statuses; the guard also names the older ones, which no row can hold.
const ENDED = ['revoked', 'expired'] as const
const NOT_STORED = ['annulled', 'replaced', 'superseded', 'rejected', 'active'] as const

describe('a. an ended fullmakt keeps its status', () => {
  it.each(ENDED)('%s: refuses signed, draft, pending_verification and another ended status', async (status) => {
    const id = await insertPoa({ status, revoked_at: status === 'revoked' ? REVOKED_AT : null })
    for (const target of ['signed', 'draft', 'sent', 'pending_verification', status === 'revoked' ? 'expired' : 'revoked']) {
      await refused(id, 'status = $1', [target], 'power_of_attorney_ended', `status ${status}`)
    }
  })

  it.each(NOT_STORED)('%s is not a status the table accepts', async (status) => {
    await expect(insertPoa({ status })).rejects.toThrow('powers_of_attorney_status_check')
  })

  it('a revoked fullmakt keeps status and revocation time when a writer tries to put it back in force', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT })
    await refused(id, "status = 'signed', notes = 'återaktiverad'", [], 'power_of_attorney_ended')
    expect(await poa(id)).toMatchObject({ status: 'revoked', revoked_at: '2026-06-01T08:00:00+00:00' })
  })

  it.each(ENDED)('%s: notes, metadata, document and validity may still be updated', async (status) => {
    const id = await insertPoa({ status, revoked_at: status === 'revoked' ? REVOKED_AT : null })
    await update(id, "notes = 'Anteckning', metadata = metadata || '{\"note\":1}'::jsonb, document_path = 'archive/poa.pdf', valid_to = '2026-12-31', updated_at = now()")
    expect(await poa(id)).toMatchObject({ status, notes: 'Anteckning', metadata: { note: 1 }, document_path: 'archive/poa.pdf', valid_to: '2026-12-31' })
  })
})

describe('b. the revocation time is never cleared or moved', () => {
  it('stamps revoked_at when a signed fullmakt is revoked and keeps it through later updates', async () => {
    const id = await insertPoa({})
    await update(id, "status = 'revoked'")
    const revoked = await poa(id)
    expect(revoked.status).toBe('revoked')
    expect(revoked.revoked_at).toEqual(expect.any(String))
    await update(id, "notes = 'Kunden ringde'")
    expect((await poa(id)).revoked_at).toBe(revoked.revoked_at)
  })

  it('stamps revoked_at on a fullmakt inserted as revoked', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: null })
    expect((await poa(id)).revoked_at).toEqual(expect.any(String))
  })

  it('refuses clearing or moving revoked_at on a revoked fullmakt', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT })
    await refused(id, 'revoked_at = NULL', [], 'power_of_attorney_revocation_immutable')
    await refused(id, "revoked_at = '2026-07-01T00:00:00Z'", [], 'power_of_attorney_revocation_immutable')
  })

  it('refuses clearing revoked_at on a fullmakt revoked by time only', async () => {
    const id = await insertPoa({ status: 'signed', revoked_at: REVOKED_AT })
    await refused(id, 'revoked_at = NULL', [], 'power_of_attorney_revocation_immutable')
  })

  it('accepts writing back the same revocation time', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT })
    await update(id, "status = 'revoked', revoked_at = $1, notes = 'samma'", [REVOKED_AT])
    expect(await poa(id)).toMatchObject({ status: 'revoked', revoked_at: '2026-06-01T08:00:00+00:00', notes: 'samma' })
  })
})

describe('c. the signing evidence of a signed or ended fullmakt is only filled in', () => {
  it.each([
    ['signer_name', "signer_name = 'Someone Else'"],
    ['signer_identity_number', "signer_identity_number = '190002020000'"],
    ['signer_identity_number', 'signer_identity_number = NULL'],
    ['method', "method = 'manual'"],
    ['signed_at', "signed_at = '2026-02-01T00:00:00Z'"],
    ['signed_at', 'signed_at = NULL'],
    ['accepted_at', "accepted_at = '2026-02-01T00:00:00Z'"],
    ['legal_text_version_id', "legal_text_version_id = '00000000-0000-4000-8000-0000000004ff'"],
    ['legal_bundle_version_document_id', 'legal_bundle_version_document_id = NULL'],
    ['signed_scope_snapshot', `signed_scope_snapshot = '["supplier_switch","facility_information_lookup"]'::jsonb`],
    ['evidence_payload', `evidence_payload = evidence_payload || '{"accepted_at":"2026-02-01T00:00:00Z"}'::jsonb`],
    ['evidence_payload', "evidence_payload = evidence_payload - 'source'"],
    ['fullmakt_snapshot', `fullmakt_snapshot = '{"snapshot_version":"other"}'::jsonb`],
  ])('a signed fullmakt refuses replacing %s (%s)', async (field, set) => {
    const id = await insertPoa({})
    await refused(id, set, [], 'power_of_attorney_signed_evidence_immutable', field)
  })

  it('an ended fullmakt refuses replacing its signer as well', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT })
    await refused(id, "signer_name = 'Someone Else'", [], 'power_of_attorney_signed_evidence_immutable', 'signer_name')
  })

  it('refuses revoking a signed fullmakt while clearing its signing time (Ediel portal test pattern)', async () => {
    const id = await insertPoa({})
    await refused(id, "status = 'revoked', signed_at = NULL", [], 'power_of_attorney_signed_evidence_immutable', 'signed_at')
  })

  it('fills in evidence that is still missing on a signed fullmakt', async () => {
    const id = await insertPoa({ signer_name: null, method: null, accepted_at: null, signed_scope_snapshot: [], fullmakt_snapshot: {} })
    await update(id, `signer_name = 'Synthetic Signer', method = 'bankid', accepted_at = $1,
      signed_scope_snapshot = '["supplier_switch"]'::jsonb, fullmakt_snapshot = '{"snapshot_version":"website_poa_v1"}'::jsonb`, [SIGNED_AT])
    expect(await poa(id)).toMatchObject({ signer_name: 'Synthetic Signer', method: 'bankid', signed_scope_snapshot: ['supplier_switch'] })
  })

  it('adds keys to evidence_payload (evidence completion and archive references)', async () => {
    const id = await insertPoa({})
    await update(id, `evidence_payload = evidence_payload || '{"verification_reference":"poa_verification_x","ip_address":"192.0.2.10","ip_address_source":"signer_reported"}'::jsonb,
      accepted_ip = '192.0.2.10'`)
    expect((await poa(id)).evidence_payload).toMatchObject({ source: 'website_api', verification_reference: 'poa_verification_x' })
  })

  it('accepts a save that writes the stored evidence back unchanged', async () => {
    const id = await insertPoa({})
    const stored = await poa(id)
    await update(id, `signer_name = $1, signer_identity_number = $2, method = $3, signed_at = $4, accepted_at = $5,
      evidence_payload = $6::jsonb, fullmakt_snapshot = $7::jsonb, notes = 'Sparad igen'`,
    [stored.signer_name, stored.signer_identity_number, stored.method, stored.signed_at, stored.accepted_at,
      JSON.stringify(stored.evidence_payload), JSON.stringify(stored.fullmakt_snapshot)])
    expect((await poa(id)).notes).toBe('Sparad igen')
  })

  it('leaves a draft open: its evidence may still change before it is signed', async () => {
    const id = await insertPoa({ status: 'draft', signed_at: null })
    await update(id, "signer_name = 'Corrected Signer', evidence_payload = '{\"source\":\"customer_portal\"}'::jsonb")
    await update(id, "status = 'signed', signed_at = $1", [SIGNED_AT])
    expect(await poa(id)).toMatchObject({ status: 'signed', signer_name: 'Corrected Signer' })
  })
})

describe('legitimate transitions keep working', () => {
  it.each(['revoked', 'expired'])('signed to %s', async (target) => {
    const id = await insertPoa({})
    await update(id, 'status = $1', [target])
    expect((await poa(id)).status).toBe(target)
  })

  it.each(['revoked', 'expired'])('pending_verification to %s', async (target) => {
    const id = await insertPoa({ status: 'pending_verification', signed_at: null, metadata: { poa_verification: { status: 'pending', reasons: [] } } })
    await update(id, 'status = $1', [target])
    expect((await poa(id)).status).toBe(target)
  })

  it('the verification RPC signs a fullmakt awaiting verification in the caller company only', async () => {
    const id = await insertPoa({ status: 'pending_verification', signed_at: null, metadata: { poa_verification: { status: 'pending', reasons: [] } } })

    await asUser(OTHER_COMPANY)
    await expect(db.query('SELECT public.gridex_verify_power_of_attorney_v1($1, null)', [id]))
      .rejects.toThrow('power_of_attorney_not_found_or_forbidden')
    expect((await poa(id)).status).toBe('pending_verification')

    await asUser(COMPANY)
    await db.query('SELECT public.gridex_verify_power_of_attorney_v1($1, null)', [id])
    const verified = await poa(id)
    expect(verified).toMatchObject({ status: 'signed', metadata: { poa_verification: { status: 'verified' } } })
    expect(verified.signed_at).toEqual(expect.any(String))
  })

  it('the verification RPC still refuses a revoked fullmakt and leaves it revoked', async () => {
    const id = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT })
    await asUser(COMPANY)
    await expect(db.query('SELECT public.gridex_verify_power_of_attorney_v1($1, null)', [id]))
      .rejects.toThrow('power_of_attorney_not_pending_verification')
    expect(await poa(id)).toMatchObject({ status: 'revoked', revoked_at: '2026-06-01T08:00:00+00:00' })
  })

  it('the expiry sweep expires an overdue signed fullmakt and leaves a revoked one alone', async () => {
    await db.exec('DELETE FROM public.powers_of_attorney')
    const overdue = await insertPoa({ valid_to: '2026-01-31' })
    const revoked = await insertPoa({ status: 'revoked', revoked_at: REVOKED_AT, valid_to: '2026-01-31' })
    const result = await db.query<{ result: Row }>('SELECT public.gridex_expire_overdue_powers_of_attorney_v1(100) result')
    expect(result.rows[0].result).toEqual({ expired: 1 })
    expect((await poa(overdue)).status).toBe('expired')
    expect(await poa(revoked)).toMatchObject({ status: 'revoked', revoked_at: '2026-06-01T08:00:00+00:00' })
  })
})
