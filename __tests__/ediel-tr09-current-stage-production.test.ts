// masterplan: TR-09, AT-TR-09
// ediel-rule: TR-09
// Owner decision 2026-12-07 (T 24.A r7 §3.1 s. 20): receipts (CONTRL, APERAK,
// UTILTS-ERR) are sent without S/MIME but always over TLS. PRODAT stays
// encrypted and UTILTS business messages keep S/MIME.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const historicalPath = 'supabase/migrations/20261001000609_ediel_source_owned_temporary_transport_exceptions.sql'
const forwardPaths = ['supabase/migrations/20261006205324_ediel_production_all_family_smime.sql',
  'supabase/migrations/20261208580000_ediel_ack_plaintext_tls_stage.sql']
const historical = readFileSync(historicalPath, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const refusal = 'transport_exception_actual_approved_plaintext_source_required'
const plaintextModes = [undefined, 'ediel-singlepart-base64', 'ediel-singlepart-lines',
  'ediel-singlepart-compact', 'ediel-multipart-validation-base64', 'nodemailer-attachment'] as const
const business = ['PRODAT', 'UTILTS', 'MSCONS', 'AI_LIST'] as const
const receipts = ['CONTRL', 'APERAK', 'UTILTS_ERR'] as const
const families = [...business, ...receipts] as const
const journalTables = ['approvals', 'revocations', 'operations', 'events', 'alarms'] as const
const route = uid(5)
type Profile = { companyId?: string; routeId?: string; tls: boolean; mode?: string | null; encryption?: string | null }
type Message = { family?: string; standard?: string; environment?: string; direction?: string; routeId?: string | null }
type Stage = { mimeMode?: string | null; explicitNullException?: boolean; action?: string;
  response?: Record<string, unknown>; companyId?: string; messageId?: string }
let db: PGlite

function declaration(start: string, end: string) {
  const first = historical.indexOf(start)
  const last = historical.indexOf(end, first)
  if (first < 0 || last < 0) throw Error(`Historical SQL declaration absent: ${start}`)
  return historical.slice(first, last + end.length)
}

beforeAll(async () => {
  db = new PGlite()
  // Declared host rows isolate stage's NULL-exception branch. These are not
  // public message-birth, syntax, authorization or production-admission proofs.
  await db.exec(`CREATE SCHEMA auth; CREATE SCHEMA gridex_transport_exception;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY, company_id uuid NOT NULL,
      direction text NOT NULL, message_standard text NOT NULL, message_family text NOT NULL,
      environment text NOT NULL, raw_payload text NOT NULL, communication_route_id uuid);
    CREATE TABLE public.ediel_route_profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid,
      communication_route_id uuid, tls_required boolean DEFAULT true NOT NULL,
      transport_security_mode text, encryption_mode text DEFAULT 'none'::text);
    INSERT INTO auth.users VALUES ('${uid(3)}'); INSERT INTO public.companies VALUES ('${uid(2)}');`)
  // Actual rowtypes/relations and actual PL/pgSQL, with no read_v1 stub and no
  // incident, approval, opaque capability or accepted exception fabricated.
  for (const table of journalTables) {
    await db.exec(declaration(`CREATE TABLE gridex_transport_exception.${table}(`, ');'))
  }
  await db.exec(declaration('CREATE FUNCTION gridex_transport_exception.stage_v1(', 'END$$;'))
  for (const path of forwardPaths) await db.exec(readFileSync(path, 'utf8'))
}, 180_000)

beforeEach(async () => { await db.exec('DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles') })
afterAll(async () => { await db?.close() })

async function snapshot() {
  const tables = ['ediel_messages', 'ediel_route_profiles', ...journalTables.map(table => `gridex_transport_exception.${table}`)]
  const fields = tables.map(table => `'${table}',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb) FROM ${table} t)`)
  return (await db.query<{ state: unknown }>(`SELECT jsonb_build_object(${fields.join(',')}) state`)).rows[0].state
}

async function exercise(message: Message = {}, stage: Stage = {}, profiles: Profile[] = [{ tls: true }]) {
  for (const profile of profiles) {
    await db.query(`INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,tls_required,transport_security_mode,encryption_mode)
      VALUES ($1,$2,$3,$4,$5)`, [profile.companyId ?? uid(2), profile.routeId ?? route, profile.tls,
      profile.mode === undefined ? 'unencrypted' : profile.mode, profile.encryption === undefined ? 'none' : profile.encryption])
  }
  await db.query(`INSERT INTO public.ediel_messages(id,company_id,direction,message_standard,message_family,environment,raw_payload,communication_route_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [uid(1), uid(2), message.direction ?? 'outbound', message.standard ?? 'edifact',
      message.family ?? 'PRODAT', message.environment ?? 'production', 'isolated unchanged stage original',
      message.routeId === undefined ? route : message.routeId])
  const binding: Record<string, unknown> = {}
  if (stage.mimeMode !== undefined) binding.mimeMode = stage.mimeMode
  if (stage.explicitNullException) binding.transportException = null
  const input = { action: stage.action ?? 'prepare', companyId: stage.companyId ?? uid(2),
    messageId: stage.messageId ?? uid(1), actorUserId: uid(3), attemptId: uid(4),
    environment: message.environment ?? 'production', binding }
  const before = await snapshot()
  let failure: unknown = null
  try {
    await db.query('SELECT gridex_transport_exception.stage_v1($1::jsonb,$2::jsonb)',
      [JSON.stringify(input), JSON.stringify(stage.response ?? { proceed: true })])
  } catch (error) { failure = error }
  // Check durable effects even when the refusal assertion will fail on old SQL.
  expect(await snapshot()).toEqual(before)
  return failure
}

describe('actual stage_v1: production plaintext business messages without an exception source', () => {
  const cases = business.flatMap(family => plaintextModes.map(mimeMode => ({ family, mimeMode,
    standard: family === 'AI_LIST' ? 'ai_list' : 'edifact', mode: mimeMode ?? 'omitted' })))
  it.each(cases)('refuses $family/$standard/$mode over a TLS route without changing originals or journals', async ({ family, standard, mimeMode }) => {
    expect(await exercise({ family, standard }, { mimeMode })).toMatchObject({ message: refusal })
  })

  it.each(plaintextModes)('refuses non-EDIFACT PRODAT with plaintext marker %s', async mimeMode => {
    expect(await exercise({ standard: 'ai_list' }, { mimeMode })).toMatchObject({ message: refusal })
  })

  it('JSON null is not an approved exception for outbound production UTILTS', async () => {
    expect(await exercise({ family: 'UTILTS' }, { explicitNullException: true })).toMatchObject({ message: refusal })
  })

  it('a JSON null MIME marker is not S/MIME for UTILTS business messages', async () => {
    expect(await exercise({ family: 'UTILTS' }, { mimeMode: null })).toMatchObject({ message: refusal })
  })
})

describe('actual stage_v1: production receipts are plaintext only over TLS (TR-09)', () => {
  const cases = receipts.flatMap(family => plaintextModes.map(mimeMode => ({ family, mimeMode, mode: mimeMode ?? 'omitted' })))
  it.each(cases)('admits $family/$mode on a route that requires TLS without journal effects', async ({ family, mimeMode }) => {
    expect(await exercise({ family }, { mimeMode })).toBeNull()
  })

  it.each(receipts)('admits %s with a JSON null MIME marker on a TLS route', async family => {
    expect(await exercise({ family }, { mimeMode: null })).toBeNull()
  })

  it.each(receipts)('refuses %s plaintext when the route does not require TLS', async family => {
    expect(await exercise({ family }, { mimeMode: 'ediel-singlepart-base64' }, [{ tls: false }])).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext when any profile of the route lacks TLS', async family => {
    expect(await exercise({ family }, {}, [{ tls: true }, { tls: false }])).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext without a stored message route', async family => {
    expect(await exercise({ family, routeId: null }, {})).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext when the route has no profile', async family => {
    expect(await exercise({ family }, {}, [])).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext when only another company has a TLS profile for the route', async family => {
    expect(await exercise({ family }, {}, [{ companyId: uid(8), tls: true }])).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext when the TLS profile belongs to another route', async family => {
    expect(await exercise({ family }, {}, [{ routeId: uid(6), tls: true }])).toMatchObject({ message: refusal })
  })

  it.each(['contrl', ' Aperak ', 'utilts_err'])('matches the receipt family case-insensitively like TS (%j)', async family => {
    expect(await exercise({ family }, {})).toBeNull()
  })

  // Mirrors resolveRouteTransportSecurityMode: a non-empty mode wins, otherwise encryption_mode.
  const refusedProfiles: Array<{ mode: string | null; encryption: string | null }> = [
    { mode: 'required_encrypted', encryption: 'none' }, { mode: 'required-encrypted', encryption: 'none' },
    { mode: 'encrypted', encryption: 'none' }, { mode: 'smime', encryption: 'none' },
    { mode: 'needs_verification', encryption: 'none' }, { mode: 'unknown', encryption: 'none' },
    { mode: null, encryption: 'smime' }, { mode: null, encryption: 'encrypted' }, { mode: null, encryption: null },
    { mode: null, encryption: 'pgp' }, { mode: '  ', encryption: 'smime' },
  ]
  it.each(receipts.flatMap(family => refusedProfiles.map(profile => ({ family, ...profile }))))(
    'refuses $family plaintext on a TLS profile with mode $mode / encryption $encryption', async ({ family, mode, encryption }) => {
      expect(await exercise({ family }, {}, [{ tls: true, mode, encryption }])).toMatchObject({ message: refusal })
    })

  const admittedProfiles: Array<{ mode: string | null; encryption: string | null }> = [
    { mode: 'unencrypted', encryption: 'smime' }, { mode: ' UNENCRYPTED ', encryption: null }, { mode: 'none', encryption: null },
    { mode: 'plain', encryption: null }, { mode: null, encryption: 'none' }, { mode: null, encryption: 'unencrypted' },
    { mode: '', encryption: 'plain' },
  ]
  it.each(receipts.flatMap(family => admittedProfiles.map(profile => ({ family, ...profile }))))(
    'admits $family plaintext on a TLS profile with mode $mode / encryption $encryption', async ({ family, mode, encryption }) => {
      expect(await exercise({ family }, {}, [{ tls: true, mode, encryption }])).toBeNull()
    })

  // ASCII whitespace (tab, CR, LF, VT, FF) is trimmed like JS trim().
  it.each([
    { family: '\tCONTRL\n', mode: '\tunencrypted\r\n', encryption: 'smime' },
    { family: 'APERAK\r\n', mode: '\t\n', encryption: '\n none\t' },
    { family: '\vUTILTS_ERR\f', mode: '\f plain\v', encryption: null },
  ])('admits receipt $family over a TLS profile with whitespace-padded mode $mode / encryption $encryption', async ({ family, mode, encryption }) => {
    expect(await exercise({ family }, {}, [{ tls: true, mode, encryption }])).toBeNull()
  })

  it.each([
    { family: '\tCONTRL\n', mode: '\trequired_encrypted\n', encryption: 'none' },
    { family: 'APERAK\r\n', mode: '\t\n', encryption: '\nsmime\t' },
  ])('refuses receipt $family over a TLS profile with whitespace-padded mode $mode / encryption $encryption', async ({ family, mode, encryption }) => {
    expect(await exercise({ family }, {}, [{ tls: true, mode, encryption }])).toMatchObject({ message: refusal })
  })

  // JS trim() also strips Unicode whitespace; SQL then fails closed, never more permissive than TS.
  it('fails closed on a Unicode-whitespace-padded profile mode', async () => {
    expect(await exercise({ family: 'CONTRL' }, {}, [{ tls: true, mode: 'unencrypted\u00a0', encryption: 'none' }])).toMatchObject({ message: refusal })
  })
  it('fails closed on a Unicode-whitespace-padded receipt family', async () => {
    expect(await exercise({ family: '\u00a0CONTRL' }, {}, [{ tls: true }])).toMatchObject({ message: refusal })
  })

  it.each(receipts)('refuses %s plaintext when a second TLS profile of the route requires S/MIME', async family => {
    expect(await exercise({ family }, {}, [{ tls: true }, { tls: true, mode: 'required_encrypted' }])).toMatchObject({ message: refusal })
  })
})

describe('actual stage_v1: bounded controls without fabricated exception authority', () => {
  it.each(families)('leaves encrypted production %s untouched', async family => {
    expect(await exercise({ family }, { mimeMode: 'ediel-smime-enveloped' })).toBeNull()
  })
  it.each(families)('leaves test-environment plaintext %s untouched', async family => {
    expect(await exercise({ family, environment: 'test' })).toBeNull()
  })
  it.each(families)('leaves inbound production plaintext %s untouched', async family => {
    expect(await exercise({ family, direction: 'inbound' })).toBeNull()
  })
  it.each([{ proceed: false }, {}, { proceed: null }])('does not prepare when upstream response is %j', async response => {
    expect(await exercise({ family: 'UTILTS' }, { response })).toBeNull()
  })
  it.each(['enter', 'observe', 'result', 'release'])('does not invent an operation or journal for unprepared %s', async action => {
    expect(await exercise({ family: 'UTILTS' }, { action })).toBeNull()
  })
  it('requires the stored message to belong to the selected company', async () => {
    expect(await exercise({}, { companyId: uid(9), mimeMode: 'ediel-smime-enveloped' })).toMatchObject({ message: 'query returned no rows' })
  })
  it('requires an actual stored message even for an encrypted marker', async () => {
    expect(await exercise({}, { messageId: uid(9), mimeMode: 'ediel-smime-enveloped' })).toMatchObject({ message: 'query returned no rows' })
  })
})
