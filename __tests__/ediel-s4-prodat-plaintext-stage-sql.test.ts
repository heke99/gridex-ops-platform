// ediel-rule: TR-09
// Fel-ID: G2-TLS-KLARTEXT (ägarbeslut 2026-12-10; T 24.A r7 Bil. A.3.2.1).
// The actual gridex_transport_exception.stage_v1 from its migrations (20261001000609,
// 20261006205324, 20261208580000) with the forward 20261208830000 on top, in PGlite.
// Host tables are declared rows that isolate the stage's NULL-exception branch.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const historical = readFileSync('supabase/migrations/20261001000609_ediel_source_owned_temporary_transport_exceptions.sql', 'utf8')
const forwards = ['20261006205324_ediel_production_all_family_smime.sql', '20261208580000_ediel_ack_plaintext_tls_stage.sql']
const subject = readFileSync('supabase/migrations/20261208830000_ediel_prodat_plaintext_without_recipient_certificate_stage.sql', 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uid(2), other = uid(22), message = uid(1), route = uid(5), receiver = '22222'
const refusal = 'transport_exception_actual_approved_plaintext_source_required'
const journalTables = ['approvals', 'revocations', 'operations', 'events', 'alarms'] as const
let db: PGlite

function declaration(start: string, end: string) {
  const first = historical.indexOf(start), last = historical.indexOf(end, first)
  if (first < 0 || last < 0) throw Error(`Historical SQL declaration absent: ${start}`)
  return historical.slice(first, last + end.length)
}
const stageSha = async () => (await db.query<{ sha: string }>(
  `SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') sha FROM pg_proc WHERE oid='gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure`)).rows[0].sha
const attributes = async () => (await db.query(`SELECT prosecdef, proconfig, proacl::text acl, pg_get_userbyid(proowner) owner, provolatile, (SELECT lanname FROM pg_language l WHERE l.oid = prolang) lang, prorettype::regtype::text ret
  FROM pg_proc WHERE oid='gridex_transport_exception.stage_v1(jsonb,jsonb)'::regprocedure`)).rows[0]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_transport_exception; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY, company_id uuid NOT NULL, direction text NOT NULL, message_standard text NOT NULL,
      message_family text NOT NULL, environment text NOT NULL, raw_payload text NOT NULL, communication_route_id uuid, receiver_ediel_id text);
    CREATE TABLE public.ediel_route_profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, communication_route_id uuid,
      tls_required boolean DEFAULT true NOT NULL, transport_security_mode text, encryption_mode text DEFAULT 'none'::text,
      receiver_ediel_id text, receiver_certificate_id uuid, certificate_id uuid);
    CREATE TABLE public.ediel_certificates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, scope text, usage text, owner_ediel_id text,
      purpose text, status text, environment text);
    CREATE TABLE gridex_certificate_trust.plaintext_no_certificate_alarms(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
      environment text NOT NULL, message_id uuid NOT NULL, receiver_ediel_id text NOT NULL, message_family text NOT NULL, mandatory_tls boolean NOT NULL, UNIQUE(company_id, message_id));
    INSERT INTO auth.users VALUES ('${uid(3)}'); INSERT INTO public.companies VALUES ('${company}'), ('${other}');`)
  for (const table of journalTables) await db.exec(declaration(`CREATE TABLE gridex_transport_exception.${table}(`, ');'))
  await db.exec(declaration('CREATE FUNCTION gridex_transport_exception.stage_v1(', 'END$$;'))
  for (const name of forwards) await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'))
}, 180_000)
afterAll(async () => { await db?.close() })

type Setup = { family?: string; environment?: string; profile?: Record<string, unknown> | null; messageReceiver?: string | null
  alarm?: { receiver?: string; company?: string; message?: string } | null; certificates?: Array<Record<string, unknown>>; mimeMode?: string; extraProfile?: Record<string, unknown> }
async function stage(setup: Setup = {}) {
  await db.exec(`DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles; DELETE FROM public.ediel_certificates;
    DELETE FROM gridex_certificate_trust.plaintext_no_certificate_alarms`)
  await db.query(`INSERT INTO public.ediel_messages VALUES ($1,$2,'outbound','edifact',$3,$4,'isolated stage original',$5,$6)`,
    [message, company, setup.family ?? 'PRODAT', setup.environment ?? 'production', route, setup.messageReceiver === undefined ? receiver : setup.messageReceiver])
  const profiles: Array<Record<string, unknown> | null> = [setup.profile === null ? null : { tls_required: true, transport_security_mode: 'required_encrypted', encryption_mode: 'smime', receiver_ediel_id: receiver, ...setup.profile },
    setup.extraProfile ? { tls_required: true, transport_security_mode: 'required_encrypted', encryption_mode: 'smime', receiver_ediel_id: receiver, ...setup.extraProfile } : null]
  for (const profile of profiles) if (profile) await db.query(
    `INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,tls_required,transport_security_mode,encryption_mode,receiver_ediel_id,receiver_certificate_id,certificate_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [profile.company_id ?? company, route, profile.tls_required, profile.transport_security_mode, profile.encryption_mode,
      profile.receiver_ediel_id, profile.receiver_certificate_id ?? null, profile.certificate_id ?? null])
  if (setup.alarm !== null) await db.query(`INSERT INTO gridex_certificate_trust.plaintext_no_certificate_alarms(company_id,environment,message_id,receiver_ediel_id,message_family,mandatory_tls)
    VALUES ($1,'production',$2,$3,'PRODAT',true)`, [setup.alarm?.company ?? company, setup.alarm?.message ?? message, setup.alarm?.receiver ?? receiver])
  for (const certificate of setup.certificates ?? []) await db.query(
    `INSERT INTO public.ediel_certificates(company_id,scope,usage,owner_ediel_id,purpose,status,environment) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [certificate.company_id === undefined ? company : certificate.company_id, certificate.scope ?? 'company', certificate.usage ?? 'outbound_recipient',
      certificate.owner_ediel_id ?? receiver, certificate.purpose ?? 'encryption', certificate.status ?? 'active', certificate.environment ?? 'production'])
  const input = { action: 'prepare', companyId: company, messageId: message, actorUserId: uid(3), attemptId: uid(4), environment: setup.environment ?? 'production',
    binding: { mimeMode: setup.mimeMode ?? 'ediel-singlepart-base64' } }
  const journals = async () => (await db.query(`SELECT (SELECT count(*) FROM gridex_transport_exception.operations)::int + (SELECT count(*) FROM gridex_transport_exception.events)::int + (SELECT count(*) FROM gridex_transport_exception.alarms)::int n`)).rows[0]
  const before = await journals()
  let outcome = 'admitted'
  try { await db.query('SELECT gridex_transport_exception.stage_v1($1::jsonb,$2::jsonb)', [JSON.stringify(input), JSON.stringify({ proceed: true })]) }
  catch (error) { outcome = (error as Error).message }
  expect(await journals()).toEqual(before)
  return outcome
}

describe('20261208830000 replaces the protected stage body exactly', () => {
  it('goes from the pinned pre-image to the pinned post-image and keeps every attribute', async () => {
    expect(await stageSha()).toBe('1b9b070b94b37fb1ca1ba2e951a5dda431f4de38f59f69375f562df8f0cba3f7')
    const before = await attributes()
    await db.exec(subject)
    expect(await stageSha()).toBe('0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24')
    expect(await attributes()).toEqual(before)
    expect(before).toMatchObject({ prosecdef: true, proconfig: ['search_path=pg_catalog'], lang: 'plpgsql', ret: 'void' })
    // The migration pins the same two hashes it was written against.
    expect(subject).toContain("'1b9b070b94b37fb1ca1ba2e951a5dda431f4de38f59f69375f562df8f0cba3f7'")
  })
  it('refuses to run on any other pre-image', async () => {
    // Without the helper the replacement itself is reached and stops on the changed pre-image.
    const replacementOnly = subject.slice(subject.indexOf('CREATE FUNCTION pg_temp.replace_stage_fragment'), subject.lastIndexOf('COMMIT;'))
    await expect(db.exec(`BEGIN;${replacementOnly}`)).rejects.toThrow(/prodat_plaintext_stage_unknown_preimage/)
    await db.exec('ROLLBACK')
    expect(await stageSha()).toBe('0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24')
  })
  it('no client or service role can call the predicate directly', async () => {
    const rows = (await db.query<{ role: string; can: boolean }>(`SELECT r role, has_function_privilege(r, 'gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid, public.ediel_messages)', 'EXECUTE') can
      FROM unnest(ARRAY['anon','authenticated','service_role']) r ORDER BY 1`)).rows
    expect(rows).toEqual([{ role: 'anon', can: false }, { role: 'authenticated', can: false }, { role: 'service_role', can: false }])
  })
})

describe('production PRODAT in plaintext only without a recipient certificate, over a verified TLS route, with the alarm written', () => {
  beforeEach(async () => { expect(await stageSha()).toBe('0ec5d9a3e219112c90a8e1c3167398c1a86fd251154f7df8326441ee274e8e24') })

  it.each(['ediel-singlepart-base64', 'ediel-singlepart-lines', 'nodemailer-attachment'])('admits %s when every condition holds', async mimeMode => {
    expect(await stage({ mimeMode })).toBe('admitted')
  })
  it('uses the message receiver when the profile names none', async () => {
    expect(await stage({ profile: { receiver_ediel_id: null } })).toBe('admitted')
  })

  const refused: Array<[string, Setup]> = [
    ['the alarm is not written', { alarm: null }],
    ['the alarm is for another message', { alarm: { message: uid(99) } }],
    ['the alarm is for another company', { alarm: { company: other } }],
    ['the alarm names another receiver', { alarm: { receiver: '33333' } }],
    ['the receiver is unknown', { profile: { receiver_ediel_id: null }, messageReceiver: null }],
    ['the receiver is blank', { profile: { receiver_ediel_id: '  ' }, alarm: { receiver: '  ' } }],
    ['the route has no profile in the company', { profile: null }],
    ['the only profile belongs to another company', { profile: { company_id: other } }],
    ['the route does not require TLS', { profile: { tls_required: false } }],
    ['the route still needs verification', { profile: { transport_security_mode: ' Needs_Verification ' } }],
    ['one of two profiles does not require TLS', { extraProfile: { tls_required: false } }],
    ['the route names a receiver certificate', { profile: { receiver_certificate_id: uid(70) } }],
    ['the route names a certificate', { profile: { certificate_id: uid(71) } }],
    ['the company has a recipient certificate', { certificates: [{}] }],
    ['the certificate exists but is expired', { certificates: [{ status: 'expired' }] }],
    ['the certificate exists but is revoked', { certificates: [{ status: 'revoked' }] }],
    ['the certificate is for another environment', { certificates: [{ environment: 'test' }] }],
    ['the certificate serves both purposes', { certificates: [{ purpose: 'both' }] }],
    ['the platform shares a recipient certificate', { certificates: [{ company_id: null, scope: 'platform_shared' }] }],
    ['the message is a UTILTS business message', { family: 'UTILTS' }],
    ['the message is MSCONS', { family: 'MSCONS' }],
  ]
  it.each(refused)('refuses when %s', async (_name, setup) => {
    expect(await stage(setup)).toBe(refusal)
  })

  const ignoredCertificates: Array<[string, Record<string, unknown>]> = [
    ['an archived certificate', { status: 'archived' }], ['a deleted certificate', { status: 'deleted' }],
    ['another company\'s certificate', { company_id: other }], ['a certificate of another receiver', { owner_ediel_id: '33333' }],
    ['an inbound private certificate', { usage: 'inbound_private' }], ['a signing-only certificate', { purpose: 'signing' }],
    ['an unshared platform row', { company_id: null, scope: 'company' }],
  ]
  it.each(ignoredCertificates)('%s is not a recipient certificate of this receiver', async (_name, certificate) => {
    expect(await stage({ certificates: [certificate] })).toBe('admitted')
  })

  it('leaves receipts, S/MIME and the test environment as before', async () => {
    expect(await stage({ family: 'CONTRL', alarm: null })).toBe(refusal) // required_encrypted route: the receipt rule is unchanged
    expect(await stage({ family: 'CONTRL', alarm: null, profile: { transport_security_mode: 'unencrypted', encryption_mode: 'none' } })).toBe('admitted')
    expect(await stage({ alarm: null, mimeMode: 'ediel-smime-enveloped' })).toBe('admitted')
    expect(await stage({ alarm: null, environment: 'test' })).toBe('admitted')
  })
})
