// r4456: TR.12, TR.15
// Klartext när mottagaren bara har utgångna certifikat, och en katalogsökning per adress och timme.
// Migreringarna körs i PGlite. Koden läser och skriver samma databas; bara LDAP-svaret är låtsat.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), search: vi.fn(), clients: 0, otherField: null as string | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/productionSendApproval', () => ({ getProductionSendApprovalBlocker: async () => null }))
vi.mock('ldapts', () => ({ Client: class { constructor() { io.clients += 1 } search = io.search; async unbind() {} } }))

import { checkedLookup } from '@/lib/ediel/certificates/inventoryStatus'
import { refreshExpiringRecipientCertificates, selectExpiringRecipients, supabaseProactiveRefreshPorts } from '@/lib/ediel/certificates/proactiveRecipientRefresh'
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { fetchReceiverCertificatesFromExpisoft } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { resolveOutboundRecipientCertificate } from '@/lib/ediel/security/outboundRecipientCertificate'
import { recipientCertificatePresent, recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'
import type { EdielMessageRow } from '@/lib/ediel/types'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const SUBJECT = '20270102201000_ediel_recipient_certificate_expired_and_directory_searches.sql'
const uid = (n: number) => `52000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), actor = uid(3), outsider = uid(4), message = uid(5), route = uid(6), RECEIVER = '22222', EMAIL = 'receiver@example.invalid'
const TRUST = ['20260930163734_ediel_versioned_certificate_trust_authority_v1.sql', '20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql',
  '20261208810100_ediel_plaintext_alarm_and_trust_admin_reads.sql']
const refusal = 'transport_exception_actual_approved_plaintext_source_required'
const past = new Date(Date.now() - 86_400_000).toISOString(), future = new Date(Date.now() + 90 * 86_400_000).toISOString()
let db: PGlite, dir: string, authority: Row | null = null
let trust: { anchors: string[]; crls: string[]; empty: string }, staleCrl: string
const certs = {} as Record<'long' | 'short' | 'other' | 'old' | 'withdrawn', { pem: string; der: Buffer }>

const schema = readFileSync('supabase/schema.sql', 'utf8')
const table = (name: string) => new RegExp(`CREATE TABLE public\\.${name} \\([\\s\\S]*?\\n\\);`).exec(schema)![0]
const q = async <T = Row>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const asService = <T = Row>(sql: string, values: unknown[] = []) => db.transaction(async tx => {
  await tx.exec('SET LOCAL ROLE service_role')
  return (await tx.query<T>(sql, values)).rows
})

const json = (rows: Row[]) => JSON.parse(JSON.stringify(rows)) as Row[] // dates as text, like PostgREST

/** The few PostgREST calls this code makes, run as real SQL. */
function from(name: string) {
  const where: string[] = [], values: unknown[] = []
  let limit = '', write: { kind: 'update' | 'upsert'; row: Row } | null = null
  const bind = (value: unknown) => `$${values.push(typeof value === 'string' && value.startsWith('\\x') ? Buffer.from(value.slice(2), 'hex')
    : value !== null && typeof value === 'object' ? JSON.stringify(value) : value)}`
  const run = async () => {
    const filter = where.length ? ` WHERE ${where.join(' AND ')}` : ''
    try {
      if (!write) {
        const data = json(await q(`SELECT * FROM public.${name}${filter}${limit}`, values))
        return { data, count: data.length, error: null }
      }
      const keys = Object.keys(write.row).filter(key => write!.row[key] !== undefined)
      const slots = keys.map(key => bind(write!.row[key]))
      return { error: null, data: await q(write.kind === 'update'
        ? `UPDATE public.${name} SET ${keys.map((key, i) => `${key}=${slots[i]}`).join(',')}${filter} RETURNING *`
        : `INSERT INTO public.${name}(${keys.join(',')}) VALUES(${slots.join(',')}) ON CONFLICT DO NOTHING RETURNING *`, values) }
    } catch (error) { return { data: null, error } }
  }
  const query = {
    select: () => query, order: () => query,
    limit: (n: number) => { limit = ` LIMIT ${n}`; return query },
    // Pages of two rows, so that a reader that stops at the first page is seen.
    range: (first: number) => { limit = ` ORDER BY id LIMIT 2 OFFSET ${first}`; return query },
    ilike: (key: string, value: string) => { where.push(`${key} ILIKE ${bind(value)}`); return query },
    eq: (key: string, value: unknown) => { where.push(`${key}=${bind(value)}`); return query },
    is: (key: string, value: null) => { where.push(`${key} IS ${value}`); return query },
    in: (key: string, list: unknown[]) => { where.push(`${key} IN (${list.map(bind).join(',')})`); return query },
    not: (key: string, _in: string, list: string) => { where.push(`${key} NOT IN (${list.slice(1, -1).split(',').map(bind).join(',')})`); return query },
    or: (expression: string) => {
      const company = /^company_id\.eq\.([0-9a-f-]+),and\(company_id\.is\.null,scope\.eq\.platform_shared\)$/.exec(expression)
      if (!company) throw Error(`undeclared filter ${expression}`)
      where.push(`(company_id=${bind(company[1])} OR (company_id IS NULL AND scope='platform_shared'))`); return query
    },
    update: (row: Row) => { write = { kind: 'update', row }; return query },
    upsert: (row: Row) => { write = { kind: 'upsert', row }; return query },
    maybeSingle: async () => { const { data, error } = await run(); return { data: data?.[0] ?? null, error } },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return query
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-search-'))
  const p = (name: string) => join(dir, name), stamp = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '900', '-subj', '/CN=Synthetic search CA'], { stdio: 'ignore' })
  execFileSync('bash', ['-c', `cd ${dir} && touch index.txt && echo 1000 > serial && printf '[ca]\\ndefault_ca=m\\n[m]\\ndatabase=index.txt\\nnew_certs_dir=.\\ncertificate=ca.pem\\nprivate_key=ca.key\\nserial=serial\\ndefault_md=sha256\\npolicy=y\\ncopy_extensions=copy\\nunique_subject=no\\n[y]\\ncommonName=supplied\\n' > ca.cnf`])
  for (const [name, start, end, email] of [['long', -5, 200, EMAIL], ['short', -5, 20, EMAIL], ['other', -5, 200, 'someone@example.invalid'], ['old', -9, -1, EMAIL], ['withdrawn', -5, 200, EMAIL]] as const) {
    execFileSync('openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', p(`${name}.key`), '-out', p(`${name}.csr`), '-subj', `/CN=${name}`, '-addext', `subjectAltName=email:${email}`, '-addext', 'certificatePolicies=1.2.752.54.9.2.16.1'], { stdio: 'ignore' })
    execFileSync('openssl', ['ca', '-config', 'ca.cnf', '-batch', '-startdate', stamp(start), '-enddate', stamp(end), '-in', p(`${name}.csr`), '-out', p(`${name}.pem`), '-notext'], { stdio: 'ignore', cwd: dir })
    certs[name] = { pem: readFileSync(p(`${name}.pem`), 'utf8'), der: execFileSync('openssl', ['x509', '-in', p(`${name}.pem`), '-outform', 'DER']) }
  }
  execFileSync('openssl', ['ca', '-config', 'ca.cnf', '-gencrl', '-crldays', '3', '-out', 'empty.pem'], { stdio: 'ignore', cwd: dir })
  execFileSync('openssl', ['ca', '-config', 'ca.cnf', '-revoke', 'withdrawn.pem'], { stdio: 'ignore', cwd: dir })
  execFileSync('openssl', ['ca', '-config', 'ca.cnf', '-gencrl', '-crldays', '3', '-out', 'crl.pem'], { stdio: 'ignore', cwd: dir })
  // The newest list there is has run out: one day old, its next was due an hour ago.
  execFileSync('openssl', ['ca', '-config', 'ca.cnf', '-gencrl', '-crl_lastupdate', stamp(-1), '-crl_nextupdate', stamp(-1 / 24), '-out', 'stale.pem'], { stdio: 'ignore', cwd: dir })
  staleCrl = readFileSync(p('stale.pem'), 'utf8')
  trust = { anchors: [readFileSync(p('ca.pem'), 'utf8')], crls: [readFileSync(p('crl.pem'), 'utf8')], empty: readFileSync(p('empty.pem'), 'utf8') }
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE SCHEMA gridex_transport_exception;
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,user_status text);
    CREATE FUNCTION public.gridex_actor_has_company_permission(a uuid,c uuid,p text) RETURNS boolean LANGUAGE sql AS $$ SELECT a<>'${outsider}'::uuid $$;
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid NOT NULL,direction text NOT NULL,message_standard text NOT NULL,
      message_family text NOT NULL,environment text NOT NULL,raw_payload text NOT NULL,communication_route_id uuid,receiver_ediel_id text,receiver_email text);
    CREATE TABLE public.ediel_route_profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,communication_route_id uuid,environment text NOT NULL DEFAULT 'test',tls_required boolean DEFAULT true NOT NULL,
      transport_security_mode text,encryption_mode text DEFAULT 'none',receiver_ediel_id text,receiver_certificate_id uuid,certificate_id uuid);
    CREATE TABLE public.ediel_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,ediel_message_id uuid,status text,locked_at timestamptz,current_send_attempt_id uuid);
    ${table('ediel_certificates')} ALTER TABLE public.ediel_certificates ADD PRIMARY KEY(id);
    ${table('platform_actor_certificates')}
    ${table('platform_actor_identifiers')}
    ${table('ediel_certificate_directory_cache')}
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
    INSERT INTO auth.users VALUES('${actor}'),('${outsider}'); INSERT INTO public.companies VALUES('${A}'),('${B}'); INSERT INTO public.user_profiles VALUES('${actor}','active'),('${outsider}','active');
    INSERT INTO public.company_memberships VALUES('${A}','${actor}','active',true,now()),('${A}','${outsider}','active',true,now());`)
  const historical = migration('20261001000609_ediel_source_owned_temporary_transport_exceptions.sql')
  const declaration = (start: string, end: string) => { const first = historical.indexOf(start); return historical.slice(first, historical.indexOf(end, first) + end.length) }
  for (const name of ['approvals', 'revocations', 'operations', 'events', 'alarms']) await db.exec(declaration(`CREATE TABLE gridex_transport_exception.${name}(`, ');'))
  await db.exec(declaration('CREATE FUNCTION gridex_transport_exception.stage_v1(', 'END$$;'))
  for (const name of TRUST) await db.exec(migration(name))
  // From a later migration of the CRL sources, as they are in the schema today.
  for (const name of ['der_header_v1', 'crl_issuer_v1']) await db.exec(new RegExp(`CREATE FUNCTION gridex_certificate_trust\\.${name}\\([\\s\\S]*?\\nEND \\$\\$;`).exec(schema)![0])
  await db.exec('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_certificate_trust FROM PUBLIC')
  for (const name of ['20261006205324_ediel_production_all_family_smime.sql', '20261208580000_ediel_ack_plaintext_tls_stage.sql',
    '20261208830000_ediel_prodat_plaintext_without_recipient_certificate_stage.sql', SUBJECT]) await db.exec(migration(name))
  const ended = migration('20270102205000_ediel_ended_route_certificate_uses_other_valid.sql')
  await db.exec(ended.slice(ended.indexOf('CREATE FUNCTION'), ended.indexOf('DO $migration$')))
}, 180_000)
afterAll(async () => { await db?.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })

beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles; DELETE FROM public.ediel_certificates; DELETE FROM public.ediel_certificate_directory_cache; DELETE FROM public.ediel_outbox;
    TRUNCATE gridex_certificate_trust.directory_searches, gridex_certificate_trust.plaintext_no_certificate_alarms, gridex_certificate_trust.recipient_revocations`)
  io.clients = 0; io.otherField = null; authority = null
  io.search.mockReset().mockResolvedValue({ searchEntries: [] })
  io.from.mockImplementation(from)
  io.rpc.mockImplementation(async (name: string, args: Row = {}) => {
    if (name === 'gridex_ediel_certificate_trust_read_v1') return { data: args.p_company_id === authority?.companyId ? authority : null, error: null }
    const keys = Object.keys(args)
    try {
      const rows = await asService<{ r: unknown }>(`SELECT public.${name}(${keys.map((key, i) => `${key}=>$${i + 1}`).join(',')}) r`, keys.map(key => Array.isArray(args[key]) ? JSON.stringify(args[key]) : args[key]))
      return { data: rows[0].r, error: null }
    } catch (error) { return { data: null, error } }
  })
})

let next = 100
async function certificate(values: Row = {}) {
  const row: Row = { id: uid(next += 1), company_id: A, scope: 'tenant_owned', certificate_fingerprint: `f${next}`, secret_reference: 'public://synthetic', usage: 'outbound_recipient',
    owner_ediel_id: RECEIVER, purpose: 'encryption', status: 'active', environment: 'production', valid_to: future, ...values }
  await q(`INSERT INTO public.ediel_certificates(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row).map(value => value !== null && typeof value === 'object' ? JSON.stringify(value) : value))
  return String(row.id)
}

describe('TR.12 production PRODAT in plaintext when every recipient certificate has ended', () => {
  async function outcome(setup: { family?: string; routeCertificate?: string | null; tls?: boolean; mode?: string; company?: string; email?: string } = {}) {
    const company = setup.company ?? A
    await q(`INSERT INTO public.ediel_messages VALUES($1,$2,'outbound','edifact',$3,'production','synthetic',$4,$5,$6)`, [message, company, setup.family ?? 'PRODAT', route, RECEIVER, setup.email ?? EMAIL])
    await q(`INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,tls_required,transport_security_mode,encryption_mode,receiver_ediel_id,receiver_certificate_id,certificate_id) VALUES($1,$2,$3,$4,'smime',$5,$6,$7)`,
      [company, route, setup.tls ?? true, setup.mode ?? 'required_encrypted', RECEIVER, setup.routeCertificate ?? null, io.otherField])
    await asService(`SELECT public.gridex_ediel_plaintext_alarm_record_v1($1,'production',$2,$3)`, [company, message, RECEIVER])
    const code = await recipientCertificatePresent({ companyId: company, receiverEdielId: RECEIVER, routeCertificateId: setup.routeCertificate ?? null })
    const stage = await q('SELECT gridex_transport_exception.stage_v1($1::jsonb,$2::jsonb)', [JSON.stringify({ action: 'prepare', companyId: company, messageId: message, actorUserId: actor, attemptId: uid(7), environment: 'production', binding: { mimeMode: 'ediel-singlepart-base64' } }), '{"proceed":true}'])
      .then(() => 'admitted', (error: Error) => error.message)
    return { code: code ? 'present' : 'absent', stage, reason: (await q('SELECT reason FROM gridex_certificate_trust.plaintext_no_certificate_alarms'))[0].reason }
  }
  const plaintext = (reason: string) => ({ code: 'absent', stage: 'admitted', reason }), held = { code: 'present', stage: refusal }

  const searched = (result: string, minutesAgo = 5, address = EMAIL) => q(`INSERT INTO gridex_certificate_trust.directory_searches(address,reason,result,requested_at,completed_at,certificates)
    VALUES($1,'missing',$2,now()-make_interval(mins=>$3),CASE WHEN $2<>'pending' THEN now() END,CASE WHEN $2='found' THEN '["AA=="]'::jsonb ELSE '[]'::jsonb END)`, [address, result, minutesAgo])
  it('no certificate at all and the directory has none: plaintext, reason missing', async () => {
    await searched('failed', 90); await searched('not_found'); await searched('pending', 1)
    expect(await outcome({ email: ` ${EMAIL.toUpperCase()} ` })).toEqual(plaintext('missing'))
  })
  it.each<[string, () => Promise<unknown>]>([
    ['no search has been made', async () => {}], ['only another address was searched', () => searched('not_found', 5, 'annan@example.invalid')],
    ['the answer is too old', () => searched('not_found', 121)], ['the directory did not answer', () => searched('failed')],
    ['the latest search failed', async () => { await searched('not_found', 70); await searched('failed') }], ['the directory has a certificate', () => searched('found')],
    ['the search is still running', () => searched('pending')],
    ['a later search was given up', async () => { await searched('not_found', 90); await searched('pending', 20) }],
  ])('no certificate at all, but %s: the database stops plaintext', async (_name, setup) => {
    await setup(); expect(await outcome()).toEqual({ code: 'absent', stage: refusal, reason: 'missing' })
  })
  it('the alarm is saved per attempt and reason, and an alarm from an earlier attempt or for another reason opens nothing', async () => {
    const alarms = () => q('SELECT reason,send_attempt_id FROM gridex_certificate_trust.plaintext_no_certificate_alarms ORDER BY created_at,id')
    const record = async () => (await asService<{ id: string }>(`SELECT public.gridex_ediel_plaintext_alarm_record_v1($1,'production',$2,$3) id`, [A, message, RECEIVER]))[0].id
    const open = async () => (await q<{ r: boolean }>('SELECT gridex_transport_exception.prodat_plaintext_without_certificate_v1($1,m) r FROM public.ediel_messages m', [A]))[0].r
    const attempt = async (n: number) => { await q('DELETE FROM public.ediel_outbox'); await q(`INSERT INTO public.ediel_outbox(company_id,ediel_message_id,status,locked_at,current_send_attempt_id) VALUES($1,$2,'sending',now(),$3)`, [A, message, uid(n)]) }
    await searched('not_found'); await attempt(70)
    expect(await outcome()).toEqual(plaintext('missing'))
    expect(await record()).toBe(await record())
    expect(await alarms()).toEqual([{ reason: 'missing', send_attempt_id: uid(70) }])
    await certificate({ valid_to: past }); expect(await open()).toBe(false)
    await record(); expect(await open()).toBe(true)
    await attempt(71); expect(await open()).toBe(false)
    await record(); expect(await open()).toBe(true)
    expect(await alarms()).toEqual([{ reason: 'missing', send_attempt_id: uid(70) }, { reason: 'expired', send_attempt_id: uid(70) }, { reason: 'expired', send_attempt_id: uid(71) }])
  })
  it('the attempt of another company never counts', async () => {
    await searched('not_found'); await q(`INSERT INTO public.ediel_outbox(company_id,ediel_message_id,status,locked_at,current_send_attempt_id) VALUES($1,$2,'sending',now(),$3)`, [B, message, uid(72)])
    expect(await outcome()).toEqual(plaintext('missing'))
    expect(await q('SELECT send_attempt_id FROM gridex_certificate_trust.plaintext_no_certificate_alarms')).toEqual([{ send_attempt_id: null }])
  })
  it('only ended certificates, also the one on the route: plaintext, reason expired', async () => {
    const own = await certificate({ valid_to: past })
    await certificate({ company_id: null, scope: 'platform_shared', valid_to: null, certificate_valid_to: past, status: 'expired' })
    expect(await outcome({ routeCertificate: own })).toEqual(plaintext('expired'))
  })
  it.each<[string, Row]>([
    ['one that is still running', {}],
    ['a running one shared by the platform', { company_id: null, scope: 'platform_shared' }],
    ['a revoked one that has not ended', { status: 'revoked' }],
    ['one without a known end date', { valid_to: null }],
    ['one marked expired without an end date', { valid_to: null, status: 'expired' }],
    ['one whose two end dates disagree', { valid_to: past, certificate_valid_to: future }],
    ['one for the test environment', { environment: 'test' }],
  ])('%s next to an ended one still stops plaintext', async (_name, values) => {
    await certificate({ valid_to: past }); await certificate(values)
    expect(await outcome()).toMatchObject(held)
  })
  it.each<[string, Row]>([...['revoked', 'suspended', 'inactive', 'invalid', 'pending_identifier'].map(status => [status, { status }] as [string, Row]),
    ['a revoked encryption status', { encryption_status: 'revoked' }], ['a revocation in the metadata', { metadata: { crlStatus: 'REVOKED' } }], ['an older revocation in the metadata', { metadata: { crl_status: 'revoked' } }]])(
    'TR.14 %s holds also after the end date', async (_name, values) => {
      const own = await certificate({ valid_to: past, ...values })
      expect(await outcome({ routeCertificate: own })).toMatchObject(held)
    })
  it('a route certificate that is not an ended certificate of this receiver stops plaintext', async () => {
    for (const values of [{ owner_ediel_id: '33333', valid_to: past }, { company_id: B, valid_to: past }, { usage: 'inbound_private', valid_to: past }]) {
      const id = await certificate(values)
      expect(await outcome({ routeCertificate: id })).toMatchObject(held)
      await db.exec('DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles')
    }
    expect(await outcome({ routeCertificate: uid(99) })).toMatchObject(held)
  })
  it('a certificate named only in the other route field also counts', async () => {
    const ours = await certificate({ usage: 'inbound_private' }); await searched('not_found')
    expect((await outcome()).stage).toBe('admitted')
    await db.exec('DELETE FROM public.ediel_messages; TRUNCATE gridex_certificate_trust.plaintext_no_certificate_alarms')
    await q('DELETE FROM public.ediel_route_profiles'); io.otherField = ours
    expect((await outcome()).stage).toBe(refusal)
  })
  it('without a verified TLS route nothing goes, and UTILTS never goes in plaintext', async () => {
    await certificate({ valid_to: past })
    for (const setup of [{ tls: false }, { mode: 'needs_verification' }, { family: 'UTILTS' }]) {
      expect((await outcome(setup)).stage).toBe(refusal)
      await db.exec('DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles')
    }
  })
  it('company A only sees its own ended certificate, never the running one of company B', async () => {
    await certificate({ valid_to: past }); await certificate({ company_id: B })
    expect(await outcome()).toEqual(plaintext('expired'))
    await db.exec('DELETE FROM public.ediel_messages; DELETE FROM public.ediel_route_profiles; TRUNCATE gridex_certificate_trust.plaintext_no_certificate_alarms')
    expect(await outcome({ company: B })).toMatchObject(held)
  })
  it('the reason is shown to an authorized administrator of the company only', async () => {
    await certificate({ valid_to: past }); await outcome()
    const read = (user: string, company: string) => asService<{ o: { plaintextAlarms: Row[] } }>('SELECT public.gridex_ediel_certificate_trust_admin_overview_v1($1,$2) o', [user, company])
    expect((await read(actor, A))[0].o.plaintextAlarms).toEqual([expect.objectContaining({ messageId: message, reason: 'expired' })])
    await expect(read(outsider, A)).rejects.toThrow(/not_authorized/)
    await expect(read(actor, B)).rejects.toThrow(/not_authorized/)
  })
  it('no role can call the selection or the predicate directly', async () => {
    expect(await q(`SELECT f FROM unnest(ARRAY['gridex_certificate_trust.recipient_certificates_v1(uuid,text)','gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)']) f,
      unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,f,'EXECUTE')`)).toEqual([])
  })
  it('the migration refuses to run on another body', async () => {
    await expect(db.exec(migration(SUBJECT))).rejects.toThrow(/ediel_recipient_certificate_expired_prerequisite_changed/)
    await db.exec('ROLLBACK')
  })
})

describe('TR.12 the outbox check before the transport', () => {
  const outbound = { id: message, company_id: A, direction: 'outbound', environment: 'production', communication_route_id: route, message_family: 'PRODAT', message_code: 'Z03',
    receiver_ediel_id: RECEIVER, receiver_email: EMAIL } as unknown as EdielMessageRow
  let readiness: Row[] = []
  beforeEach(() => { readiness = [] })
  async function contract(certificateId: string | null, changes: Row = {}, override: Row = {}, decide: (message: EdielMessageRow) => Promise<unknown> = evaluateEdielRouteContract) {
    const profile = { id: uid(8), company_id: A, communication_route_id: route, environment: 'production', is_active: true, is_enabled: true, message_family: null, business_code: null }
    const runtime = { ...profile, route_profile_id: profile.id, communication_route_active: true, receiver_ediel_id: RECEIVER, target_email: EMAIL, encryption_mode: 'smime', transport_security_mode: 'required_encrypted',
      certificate_required: true, tls_required: true, receiver_certificate_id: certificateId, certificate_id: certificateId, ...changes }
    io.from.mockImplementation((name: string) => {
      if (['ediel_certificates', 'ediel_certificate_directory_cache', 'platform_actor_certificates', 'platform_actor_identifiers'].includes(name)) return from(name)
      const rows = name === 'ediel_route_profiles' ? [profile] : name === 'ediel_route_runtime_v' ? [runtime] : name === 'actor_readiness_status' ? readiness : []
      const query: Row = { maybeSingle: async () => ({ data: rows[0] ?? null, error: null }), then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve) }
      for (const method of ['select', 'eq', 'is', 'in', 'or', 'order', 'limit', 'not']) query[method] = () => query
      return query
    })
    return decide({ ...outbound, ...override } as EdielMessageRow)
  }
  const searches = () => q('SELECT reason,company_id,result FROM gridex_certificate_trust.directory_searches')
  it('without any certificate the directory is asked first, once an hour, and "none" lets PRODAT continue in plaintext', async () => {
    expect(await contract(null)).toMatchObject({ ok: true, certificateId: null, certificateFingerprint: null, certificatePlaintext: true })
    expect(await contract(null)).toMatchObject({ ok: true, certificatePlaintext: true })
    expect(io.search).toHaveBeenCalledTimes(1)
    expect((await searches())[0]).toEqual({ reason: 'missing', company_id: A, result: 'not_found' })
  })
  it('a directory that does not answer is its own reason, never a missing certificate', async () => {
    io.search.mockRejectedValue(Error('synthetic outage'))
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'receiver_certificate_directory_unavailable' })
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'receiver_certificate_directory_unavailable' })
    expect(io.search).toHaveBeenCalledTimes(1)
  })
  it('another fault in the transport of the route is the reason given, and no search is made', async () => {
    const answer = await contract(null, { transport_security_mode: 'unencrypted', encryption_mode: 'none', certificate_required: true })
    expect(answer).toMatchObject({ ok: false, blocker: expect.not.stringMatching(/certificate/) })
    expect(io.search).not.toHaveBeenCalled()
  })
  it('a certificate found in the directory holds the message until it is used', async () => {
    io.search.mockResolvedValue({ searchEntries: [{ mail: EMAIL, userCertificate: [certs.long.der] }] })
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'certificate_missing' })
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'certificate_missing' })
    expect(io.search).toHaveBeenCalledTimes(1)
  })
  it('a revoked, running or other company state never gives plaintext on a route without a certificate', async () => {
    await certificate({ status: 'revoked', valid_to: past })
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'receiver_certificate_status_revoked' })
    await db.exec('DELETE FROM public.ediel_certificates'); await certificate({ company_id: null, scope: 'platform_shared' })
    expect(await contract(null)).toMatchObject({ ok: false, blocker: 'certificate_missing' })
    expect(io.search).not.toHaveBeenCalled()
    // Another company's certificate says nothing about this company's receiver.
    await db.exec('DELETE FROM public.ediel_certificates'); await certificate({ company_id: B })
    expect(await contract(null)).toMatchObject({ ok: true, certificatePlaintext: true })
  })
  it('UTILTS, the test environment and a route without verified TLS are held without a search', async () => {
    for (const [changes, override] of [[{}, { message_family: 'UTILTS', message_code: 'E73' }], [{ environment: 'test' }, { environment: 'test' }], [{ tls_required: false }, {}], [{ transport_security_mode: 'needs_verification' }, {}]] as Row[][])
      expect(await contract(null, changes, override)).toMatchObject({ ok: false })
    expect(io.search).not.toHaveBeenCalled()
  })
  it('the actor check gives way only to the missing certificate that is already decided', async () => {
    const guard = (reasons: string[], certificateId: string | null = null) => { readiness = [{ can_use_for_prodat: false, blocking_reasons: reasons }]; return contract(certificateId, {}, {}, getEdielOutboundReadinessBlocker) }
    expect(await guard(['missing_or_invalid_certificate'])).toBeNull()
    expect(await guard(['missing_or_invalid_certificate', 'open_blocking_conflicts'])).toMatch(/^prodat_receiver_not_ready/)
    expect(await guard([])).toMatch(/^prodat_receiver_not_ready/)
    expect(await guard(['missing_or_invalid_certificate'], await certificate())).toMatch(/^prodat_receiver_not_ready/)
  })
  it('lets PRODAT continue to the plaintext rule only when every certificate has ended', async () => {
    const own = await certificate({ valid_to: past })
    expect(await contract(own)).toMatchObject({ ok: true, blocker: null, certificateId: own })
    const revoked = await certificate({ status: 'revoked' })
    expect(await contract(own)).toMatchObject({ ok: false, blocker: 'receiver_certificate_expired' })
    expect(await contract(revoked)).toMatchObject({ ok: false, blocker: 'receiver_certificate_status_revoked' })
  })
  it('holds UTILTS, the test environment and a route without required TLS', async () => {
    const own = await certificate({ valid_to: past })
    expect(await contract(own, {}, { message_family: 'UTILTS', message_code: 'E66' })).toMatchObject({ ok: false, blocker: 'receiver_certificate_expired' })
    expect(await contract(own, { tls_required: false })).toMatchObject({ ok: false, blocker: 'receiver_certificate_expired' })
    expect(await contract(own, { transport_security_mode: 'needs_verification' })).toMatchObject({ ok: false })
  })
})

describe('TR.15 one directory search per address and hour', () => {
  const lookup = (changes: Row = {}) => fetchReceiverCertificatesFromExpisoft({ smtpEmail: EMAIL, edielId: RECEIVER, subaddress: 'PRODAT', companyId: A, ...changes })
  const log = () => q('SELECT address,reason,company_id,result,answered_by IS NOT NULL AS reused FROM gridex_certificate_trust.directory_searches ORDER BY requested_at')
  const hit = (...found: Array<{ der: Buffer }>) => io.search.mockResolvedValue({ searchEntries: [{ mail: EMAIL, userCertificate: found.map(item => item.der) }] })
  const registered = (name: keyof typeof certs, values: Row = {}) => certificate({ owner_subaddress: 'PRODAT', message_family: 'PRODAT', public_certificate_pem: certs[name].pem, encryption_status: 'valid', ...values })

  it('asks only for the attribute mail and only for the receiver address', async () => {
    await lookup({ smtpEmail: 'A*(b)@Example.invalid' })
    expect(io.search.mock.calls.map(call => call[1].filter)).toEqual(['(mail=a\\2a\\28b\\29@example.invalid)'])
  })
  it('two requests within the hour, the first without a hit: one search and two log rows with a reason, also for a manual one', async () => {
    expect(await lookup()).toMatchObject({ fetchedFromLdap: true, certificatesFound: 0 })
    expect(await lookup({ smtpEmail: ` ${EMAIL.toUpperCase()} `, forceRefresh: true })).toMatchObject({ fetchedFromLdap: false, throttled: true, certificatesFound: 0 })
    expect(io.search).toHaveBeenCalledTimes(1)
    expect(await log()).toEqual([{ address: EMAIL, reason: 'missing', company_id: A, result: 'not_found', reused: false }, { address: EMAIL, reason: 'manual', company_id: A, result: 'reused', reused: true }])
  })
  it('after an hour the address is searched again, but not after 59 minutes', async () => {
    const age = (minutes: number) => db.exec(`ALTER TABLE gridex_certificate_trust.directory_searches DISABLE TRIGGER USER; UPDATE gridex_certificate_trust.directory_searches SET requested_at=requested_at-interval '${minutes} minutes'; ALTER TABLE gridex_certificate_trust.directory_searches ENABLE TRIGGER USER`)
    await lookup(); await age(59); await lookup()
    expect(io.search).toHaveBeenCalledTimes(1)
    await db.exec("ALTER TABLE gridex_certificate_trust.directory_searches DISABLE TRIGGER USER; DELETE FROM gridex_certificate_trust.directory_searches WHERE answered_by IS NOT NULL; ALTER TABLE gridex_certificate_trust.directory_searches ENABLE TRIGGER USER")
    await age(2); await lookup()
    expect(io.search).toHaveBeenCalledTimes(2)
  })
  it('a search that is still running is never shown as an empty answer', async () => {
    vi.stubEnv('EDIEL_EXPISOFT_LDAP_TIMEOUT_MS', '1')
    try {
      await q(`INSERT INTO gridex_certificate_trust.directory_searches(address,reason,result) VALUES($1,'missing','pending')`, [EMAIL])
      await expect(lookup()).rejects.toThrow(/pågår redan/); expect(io.search).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  }, 20_000) // The code waits just over five seconds for the running search.
  const savedCertificates = async () => (await q('SELECT certificates FROM gridex_certificate_trust.directory_searches')).map(row => row.certificates)
  it('an ended certificate next to the new one is left out', async () => {
    hit(certs.old, certs.long)
    expect((await lookup()).certificates).toEqual([expect.objectContaining({ status: 'valid', certificateId: expect.any(String) })])
    expect(await savedCertificates()).toEqual([[certs.long.der.toString('base64')]])
  })
  it('an ended certificate is kept when it is the only one', async () => {
    hit(certs.old)
    expect((await lookup()).certificates).toEqual([expect.objectContaining({ status: 'expired', certificateId: null })])
    expect(await savedCertificates()).toEqual([[certs.old.der.toString('base64')]])
  })
  it('the answer survives one failed save, and an unreadable certificate does not hide the others', async () => {
    const rpc = io.rpc.getMockImplementation()!; let failures = 0
    io.rpc.mockImplementation(async (name: string, args: Row) => name === 'gridex_ediel_directory_search_complete_v1' && failures++ === 0 ? { data: null, error: Error('connection lost') } : rpc(name, args))
    hit({ der: Buffer.from('broken') }, certs.long)
    const answer = await lookup()
    expect(answer.certificates).toEqual([expect.objectContaining({ status: 'valid', certificateId: expect.any(String) })])
    expect(await log()).toEqual([expect.objectContaining({ result: 'found' })])
  })
  it('a lost reply to a finished save is not a failure, and only an unreadable certificate is not "none"', async () => {
    const rpc = io.rpc.getMockImplementation()!; let calls = 0
    io.rpc.mockImplementation(async (name: string, args: Row) => { const answer = await rpc(name, args); return name === 'gridex_ediel_directory_search_complete_v1' && calls++ === 0 ? { data: null, error: Error('connection lost') } : answer })
    hit({ der: Buffer.from('broken') })
    await expect(lookup()).rejects.toThrow(/gick inte att läsa/); expect(calls).toBe(2)
    expect(await log()).toEqual([expect.objectContaining({ result: 'found' })])
  })
  it('the outage is reported even when it cannot be saved', async () => {
    const rpc = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation(async (name: string, args: Row) => name === 'gridex_ediel_directory_search_complete_v1' ? { data: null, error: Error('connection lost') } : rpc(name, args))
    io.search.mockRejectedValue(Error('synthetic outage'))
    await expect(lookup()).rejects.toThrow('synthetic outage')
  })
  it('a second company gets the public answer from the log and registers its own row', async () => {
    hit(certs.long)
    const first = await lookup(), second = await lookup({ companyId: B })
    expect(io.search).toHaveBeenCalledTimes(1)
    expect(second).toMatchObject({ answeredFromLog: true, certificatesFound: 1, certificates: [{ status: 'valid', fingerprintSha256: first.certificates[0].fingerprintSha256 }] })
    expect(checkedLookup(second)).toBe(true)
    expect(second.certificates[0].certificateId).not.toBe(first.certificates[0].certificateId)
    expect((await q('SELECT company_id FROM public.ediel_certificates ORDER BY company_id')).map(row => row.company_id)).toEqual([A, B])
    expect(JSON.stringify(second)).not.toContain(A)
  })
  it('two companies at the same time: one search, both get the answer', async () => {
    let answer: (value: unknown) => void = () => {}
    io.search.mockReturnValue(new Promise(resolve => { answer = resolve }))
    const both = Promise.all([lookup(), lookup({ companyId: B })])
    await vi.waitFor(async () => { expect(await log()).toHaveLength(2) }, { timeout: 10_000 })
    answer({ searchEntries: [{ mail: EMAIL, userCertificate: [certs.long.der] }] })
    expect((await both).map(result => result.certificatesFound)).toEqual([1, 1])
    expect(io.clients).toBe(1)
  })
  it('a failed search is logged, uses the hour and is never shown as no hit', async () => {
    io.search.mockRejectedValue(Error('synthetic outage'))
    await expect(lookup()).rejects.toThrow('synthetic outage')
    await expect(lookup({ companyId: B })).rejects.toThrow('misslyckades')
    expect(io.search).toHaveBeenCalledTimes(1)
    expect((await log()).map(row => row.result)).toEqual(['failed', 'reused'])
  })
  it('no search and no log row when a valid certificate for the address is registered, own or shared', async () => {
    for (const owner of [{}, { company_id: null, scope: 'platform_shared' }]) {
      const id = await registered('long', owner), result = await lookup({ forceRefresh: true })
      expect(result).toMatchObject({ fetchedFromLdap: false, certificates: [{ certificateId: id }] }); expect(checkedLookup(result)).toBe(true)
      await db.exec('DELETE FROM public.ediel_certificates')
    }
    expect(io.search).not.toHaveBeenCalled(); expect(await log()).toEqual([])
  })
  it.each<[string, keyof typeof certs, Row, string]>([
    ['ends within 30 days', 'short', {}, 'expires_soon'],
    ['has ended', 'old', { valid_to: past }, 'expired'],
    ['is issued to another address', 'other', {}, 'missing'],
    ['is revoked', 'long', { status: 'revoked' }, 'revoked'],
    ['is revoked and has ended', 'old', { status: 'revoked', valid_to: past }, 'expired'],
    ['belongs to another company', 'long', { company_id: B }, 'missing'],
    ['belongs to another receiver', 'long', { owner_ediel_id: '33333' }, 'missing'],
  ])('searches when the registered certificate %s', async (_name, name, values, reason) => {
    await registered(name, values); await lookup()
    expect(await log()).toEqual([expect.objectContaining({ reason, result: 'not_found' })])
  })
  it('searches when the current CRL revokes a certificate whose row still says active, for the company it concerns', async () => {
    const edition = (...names: Array<keyof typeof certs>) => ({ companyId: A, environment: 'production', receiverEdielId: RECEIVER, registrationId: uid(70), registerVersion: '1', originalReference: 'synthetic', originalSha256: 'a'.repeat(64),
      authorizationReference: 'synthetic', validFrom: past, validTo: future, intermediates: [], ...trust, recipientFingerprints: names.map(name => createHash('sha256').update(certs[name].der).digest('hex')) })
    await registered('withdrawn'); authority = edition('withdrawn')
    await lookup({ forceRefresh: true }); expect(io.search).toHaveBeenCalledTimes(1)
    await registered('withdrawn', { company_id: B })
    expect(await lookup({ companyId: B })).toMatchObject({ fetchedFromLdap: false, certificatesFound: 1 })
    await db.exec('TRUNCATE gridex_certificate_trust.directory_searches'); await lookup()
    expect(await log()).toEqual([expect.objectContaining({ reason: 'revoked', company_id: A })])
    // Another certificate that is not in the list makes the search unnecessary again.
    await registered('long'); authority = edition('withdrawn', 'long')
    expect(await lookup()).toMatchObject({ fetchedFromLdap: false, certificatesFound: 1 }); expect(io.search).toHaveBeenCalledTimes(2)
  })
  it('a held certificate in the answer does not keep its replacement out, but is never used itself', async () => {
    const der = (name: keyof typeof certs) => createHash('sha256').update(certs[name].der).digest('hex').toUpperCase()
    const revoked = (name: keyof typeof certs) => ({ fingerprint_sha256: der(name), certificate_fingerprint: der(name), source: 'expisoft_ldap', message_type: 'PRODAT', status: 'revoked', metadata: { lookupMail: EMAIL } })
    await registered('withdrawn', revoked('withdrawn')); hit(certs.withdrawn, certs.long)
    const answer = await lookup()
    expect(answer.certificates.map(item => item.fingerprintSha256)).toEqual([der('long')]); expect(answer.certificates[0].certificateId).toBeTruthy()
    expect(await q("SELECT status FROM public.ediel_certificates WHERE fingerprint_sha256=$1", [der('withdrawn')])).toEqual([{ status: 'revoked' }])
    await db.exec('DELETE FROM public.ediel_certificates; DELETE FROM public.ediel_certificate_directory_cache; TRUNCATE gridex_certificate_trust.directory_searches')
    await registered('withdrawn', revoked('withdrawn')); hit(certs.withdrawn)
    await expect(lookup()).rejects.toThrow(/granskas/)
  })
  it('receivers marked revoked come before every other receiver', () => {
    const now = new Date(), at = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString()
    const row = (owner: string, days: number, status = 'active') => ({ company_id: A, owner_ediel_id: owner, environment: 'production', valid_to: at(days), status }) as Parameters<typeof selectExpiringRecipients>[0][number]
    expect(selectExpiringRecipients([row('ended', -5), row('soon', 5), row('held', 200, 'revoked')], now, 30).map(item => item.edielId)).toEqual(['held', 'soon', 'ended'])
  })
  it('the daily job also takes a receiver whose certificates are all revoked, in the row or in the current CRL', async () => {
    authority = { companyId: A, environment: 'production', receiverEdielId: RECEIVER, registrationId: uid(70), registerVersion: '1', originalReference: 'synthetic', originalSha256: 'a'.repeat(64), authorizationReference: 'synthetic',
      validFrom: past, validTo: future, intermediates: [], ...trust, recipientFingerprints: [createHash('sha256').update(certs.withdrawn.der).digest('hex')] }
    await registered('withdrawn'); await registered('withdrawn', { company_id: B }); await registered('long', { owner_ediel_id: '33333' });
    // Another company's usable certificate for the same receiver changes nothing for this one.
    await registered('long', { company_id: B }); await registered('long', { owner_ediel_id: '44444', status: 'revoked' })
    const asked: string[] = []
    const result = await refreshExpiringRecipientCertificates({ ports: { ...supabaseProactiveRefreshPorts(), findGridOwnerId: async (company, edielId) => { asked.push(`${company === A ? 'A' : 'B'}:${edielId}`); return null } } })
    expect(asked).toEqual([`A:${RECEIVER}`, 'A:44444']); expect(result.errors).toEqual([])
    await registered('long'); asked.length = 0
    await refreshExpiringRecipientCertificates({ ports: { ...supabaseProactiveRefreshPorts(), findGridOwnerId: async (_company, edielId) => { asked.push(edielId); return null } } })
    expect(asked).toEqual(['44444'])
  })
  it('the daily job remembers a revoked certificate shared by the platform for each company with a route to the receiver', async () => {
    authority = { companyId: A, environment: 'production', receiverEdielId: RECEIVER, registrationId: uid(70), registerVersion: '1', originalReference: 'synthetic', originalSha256: 'a'.repeat(64), authorizationReference: 'synthetic',
      validFrom: past, validTo: future, intermediates: [], ...trust, recipientFingerprints: [createHash('sha256').update(certs.withdrawn.der).digest('hex')] }
    for (const owner of ['33333', '44444', '55555']) await registered('long', { owner_ediel_id: owner })
    await registered('withdrawn', { company_id: null, scope: 'platform_shared' })
    const ports = { ...supabaseProactiveRefreshPorts(), findGridOwnerId: async () => null }
    const remembered = () => q('SELECT company_id FROM gridex_certificate_trust.recipient_revocations')
    try {
      await refreshExpiringRecipientCertificates({ ports }); expect(await remembered()).toEqual([])
      await q(`INSERT INTO public.ediel_route_profiles(company_id,receiver_ediel_id,environment) VALUES($1,$2,'production'),($1,$2,'production'),($1,'33333','production'),($3,$2,'test')`, [A, RECEIVER, B])
      expect((await refreshExpiringRecipientCertificates({ ports })).errors).toEqual([]); expect(await remembered()).toEqual([{ company_id: A }])
      await q("UPDATE public.ediel_certificates SET valid_to=$1,certificate_valid_to=$1 WHERE company_id IS NULL", [past])
      const decision = (companyId: string) => recipientPlaintextDecision({ companyId, receiverEdielId: RECEIVER, routeCertificateId: null, receiverSubaddress: null, smtpEmail: EMAIL })
      expect(await decision(A)).toBe('revoked')
      // The list has gone, or has been replaced: what was seen still holds.
      authority = null; expect(await decision(A)).toBe('revoked'); expect(await decision(B)).toBe('plaintext')
    } finally { await db.exec('DELETE FROM public.ediel_route_profiles') }
  })
  it('a certificate shared by the platform never takes a place among the searches of the day', async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString(), row = { environment: 'production', status: 'active' }
    const shared = Array.from({ length: 30 }, (_, i) => ({ ...row, company_id: uid(500 + i), owner_ediel_id: RECEIVER, valid_to: at(1) }))
    const asked: string[] = [], judged: string[] = []
    const result = await refreshExpiringRecipientCertificates({ ports: { listRecipientCertificates: async () => [{ ...row, company_id: A, owner_ediel_id: '33333', valid_to: at(3) }], listSharedRecipientCertificates: async () => shared,
      onlyRevoked: async ({ companyId, edielId }) => { judged.push(companyId); return edielId === RECEIVER }, findGridOwnerId: async (_company, edielId) => { asked.push(edielId); return edielId }, refreshGridOwner: async () => undefined } })
    expect(asked).toEqual(['33333']); expect(result).toMatchObject({ due: 1, refreshed: 1 }); expect(judged).toHaveLength(31)
  })
  it('the database lists shared certificates only, by receiver and environment', async () => {
    try {
      await registered('long'); await registered('long', { company_id: null, scope: 'platform_shared', owner_ediel_id: '33333' }); await registered('long', { company_id: null, scope: 'platform_shared', owner_ediel_id: '44444' })
      await q(`INSERT INTO public.ediel_route_profiles(company_id,receiver_ediel_id,environment) VALUES($1,$2,'production'),($1,'33333','production'),($3,'33333','test')`, [A, RECEIVER, B])
      const list = async () => (await asService<{ r: Row[] }>('SELECT public.gridex_ediel_shared_recipient_certificates_v1() r'))[0].r.map(item => [item.company_id, item.owner_ediel_id])
      expect(await list()).toEqual([[A, '33333']])
    } finally { await db.exec('DELETE FROM public.ediel_route_profiles') }
  })
  it('without an answer about remembered revocations nothing is decided', async () => {
    await registered('long'); await q('UPDATE public.ediel_certificates SET valid_to=$1,certificate_valid_to=$1', [past])
    const input = { companyId: A, receiverEdielId: RECEIVER, routeCertificateId: null, receiverSubaddress: null, smtpEmail: EMAIL }
    expect(await recipientPlaintextDecision(input)).toBe('plaintext')
    for (const answer of [{ data: null, error: { message: 'synthetic outage' } }, { data: null, error: null }]) {
      io.rpc.mockImplementationOnce(async () => answer); await expect(recipientPlaintextDecision(input)).rejects.toBeDefined()
    }
  })
  it('the lead time is a setting with 30 days as default, the same in the daily job', async () => {
    const rows = [{ company_id: A, owner_ediel_id: RECEIVER, valid_to: new Date(Date.now() + 20 * 86_400_000).toISOString(), environment: 'production', status: 'active' }]
    expect(selectExpiringRecipients(rows, new Date())).toHaveLength(1)
    vi.stubEnv('EDIEL_CERTIFICATE_SEARCH_LEAD_DAYS', '10')
    try {
      expect(selectExpiringRecipients(rows, new Date())).toEqual([])
      await registered('short'); await lookup(); expect(io.search).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })
  it('the log cannot be read, changed or claimed by a client, and an answer is written once', async () => {
    await lookup()
    const id = (await q('SELECT id FROM gridex_certificate_trust.directory_searches'))[0].id
    await expect(asService('SELECT * FROM gridex_certificate_trust.directory_searches')).rejects.toThrow(/permission denied/)
    await expect(asService(`SELECT public.gridex_ediel_directory_search_complete_v1($1,'not_found','[]')`, [id])).rejects.toThrow(/not_pending/)
    await expect(q(`UPDATE gridex_certificate_trust.directory_searches SET reason='manual'`)).rejects.toThrow(/immutable/)
    await expect(q('DELETE FROM gridex_certificate_trust.directory_searches')).rejects.toThrow(/immutable/)
    expect(await q(`SELECT p.proname FROM pg_proc p, unnest(ARRAY['anon','authenticated']) r WHERE p.proname LIKE '%directory_search%' AND has_function_privilege(r,p.oid,'EXECUTE')`)).toEqual([])
  })
  it('a search that never answered is reported as failed after five minutes', async () => {
    const claim = (await asService<{ c: Row }>(`SELECT public.gridex_ediel_directory_search_claim_v1($1,'missing',$2) c`, [EMAIL, A]))[0].c
    await db.exec(`ALTER TABLE gridex_certificate_trust.directory_searches DISABLE TRIGGER USER; UPDATE gridex_certificate_trust.directory_searches SET requested_at=requested_at-interval '6 minutes'; ALTER TABLE gridex_certificate_trust.directory_searches ENABLE TRIGGER USER`)
    expect(claim.search).toBe(true)
    await expect(lookup()).rejects.toThrow('misslyckades'); expect(io.search).not.toHaveBeenCalled()
  })
})

describe('TR.14 the database and the code agree when the certificate on the route has ended', () => {
  const print = (name: keyof typeof certs) => createHash('sha256').update(certs[name].der).digest('hex')
  async function stored(name: keyof typeof certs, change: Row = {}) {
    const x509 = new X509Certificate(certs[name].pem), from = new Date(x509.validFrom).toISOString(), to = new Date(x509.validTo).toISOString()
    return certificate({ public_certificate_pem: certs[name].pem, valid_from: from, certificate_valid_from: from, valid_to: to, certificate_valid_to: to, ...change })
  }
  async function both(routeCertificate: string, names: Array<keyof typeof certs>, crl: string) {
    authority = { registrationId: 'synthetic', companyId: A, environment: 'production', receiverEdielId: RECEIVER, registerVersion: 'v1', originalReference: 'synthetic://o', originalSha256: 'a'.repeat(64),
      authorizationReference: 'synthetic://a', validFrom: past, validTo: future, recipientFingerprints: names.map(print), anchors: trust.anchors, intermediates: [], crls: [crl] }
    const code = await resolveOutboundRecipientCertificate({ companyId: A, environment: 'production', certificateId: routeCertificate, receiverEdielId: RECEIVER, messageFamily: 'UTILTS', businessCode: 'E66', smtpTo: EMAIL })
      .then(result => result.recipientCertificates.map(leaf => leaf.id), () => 'held' as const)
    const database = (await q<{ pass: boolean }>('SELECT gridex_certificate_trust.ended_route_certificate_may_pass_v1($1,$2,$3,$4) pass', [A, routeCertificate, 'UTILTS', RECEIVER]))[0].pass
      ? (await q<{ id: string }>('SELECT gridex_certificate_trust.valid_recipient_certificates_v1($1,$2,$3) id', [A, 'production', RECEIVER])).map(row => row.id) : 'held' as const
    return { code, database }
  }
  /** The edition and its lists as the database keeps them. */
  async function publish(company: string, name: keyof typeof certs, start: string, snapshot: string | null) {
    const tables = ['crl_snapshots', 'crl_sources', 'authority_versions'].map(table => `gridex_certificate_trust.${table}`)
    for (const table of tables) await db.exec(`ALTER TABLE ${table} DISABLE TRIGGER USER; DELETE FROM ${table}; ALTER TABLE ${table} ENABLE TRIGGER USER`)
    const version = (await q<{ id: string }>(`INSERT INTO gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,register_version,original_reference,original_sha256,legal_authority_reference,process_authority_reference,
      owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role) VALUES($1,'production',$2,'v1','synthetic://o',$3,'l','p','r',$4,$5,$6,$7,'[]',$8,'synthetic') RETURNING id`,
      [company, RECEIVER, 'a'.repeat(64), past, future, JSON.stringify([print(name), print('old')]), JSON.stringify(trust.anchors), JSON.stringify([start])]))[0].id
    if (!snapshot) return
    const source = (await q<{ id: string }>("INSERT INTO gridex_certificate_trust.crl_sources(authority_version_id,company_id,url) VALUES($1,$2,'https://crl.example.invalid/ca.crl') RETURNING id", [version, company]))[0].id
    await q(`INSERT INTO gridex_certificate_trust.crl_snapshots(source_id,company_id,crl_pem,crl_sha256,this_update,next_update,fetched_at) VALUES($1,$2,$3,$4,now()-interval '1 hour',now()+interval '1 day',now())`,
      [source, company, snapshot, createHash('sha256').update(snapshot).digest('hex')])
  }
  describe.each([['a fresh list', () => trust.crls[0]], ['the previous list', () => staleCrl]] as const)('with %s', (_name, crl) => {
    it('ended and valid: both choose the valid one', async () => {
      const ended = await stored('old'), valid = await stored('long')
      expect(await both(ended, ['old', 'long'], crl())).toEqual({ code: [valid], database: [valid] })
    })
    it('ended and revoked: both hold', async () => {
      const ended = await stored('old'); await stored('withdrawn', { status: 'revoked' })
      expect(await both(ended, ['old', 'withdrawn'], crl())).toEqual({ code: 'held', database: 'held' })
    })
    it('ended, valid and one revoked only in the list: both leave the revoked one out once the code has read the list', async () => {
      const ended = await stored('old'), valid = await stored('long'); await stored('withdrawn')
      expect(await both(ended, ['old', 'long', 'withdrawn'], crl())).toEqual({ code: [valid], database: [valid] })
      expect(await q('SELECT company_id,fingerprint_sha256 FROM gridex_certificate_trust.recipient_revocations')).toEqual([{ company_id: A, fingerprint_sha256: print('withdrawn') }])
    })
    it('a certificate revoked only in the list never opens for plaintext after its end date, and only for the company that saw it', async () => {
      const only = await stored('withdrawn'); await both(only, ['withdrawn'], crl())
      await q('UPDATE public.ediel_certificates SET valid_to=$1,certificate_valid_to=$1', [past])
      const receiver = { receiverEdielId: RECEIVER, routeCertificateId: null }
      expect(await recipientPlaintextDecision({ ...receiver, companyId: A, receiverSubaddress: null, smtpEmail: EMAIL })).toBe('revoked')
      expect(await q('SELECT ended FROM gridex_certificate_trust.recipient_certificates_v1($1,$2)', [A, RECEIVER])).toEqual([{ ended: false }])
      await q("UPDATE public.ediel_certificates SET company_id=NULL,scope='platform_shared'")
      expect(await recipientPlaintextDecision({ ...receiver, companyId: B, receiverSubaddress: null, smtpEmail: EMAIL })).toBe('plaintext')
      expect(await recipientPlaintextDecision({ ...receiver, companyId: A, receiverSubaddress: null, smtpEmail: EMAIL })).toBe('revoked')
    })
    it.each([['in the list of the edition', () => [crl(), null]], ['in a fetched list', () => [trust.empty, crl()]],
      ['in the list of the edition, when the first fetched list came after the end date without it', () => [crl(), trust.empty]]] as [string, () => [string, string | null]][])('a revocation that could not be saved never opens for plaintext after the end date: %s', async (_where, lists) => {
      const only = await stored('withdrawn'), save = io.rpc.getMockImplementation()!
      await publish(A, 'withdrawn', ...lists())
      let attempts = 0
      io.rpc.mockImplementation(async (name: string, args: Row) => name === 'gridex_ediel_recipient_revocations_record_v1' ? (attempts += 1, { data: null, error: { code: 'XX000' } }) : save(name, args))
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      await both(only, ['withdrawn'], crl()); expect(attempts).toBe(2); error.mockRestore()
      expect(await q('SELECT * FROM gridex_certificate_trust.recipient_revocations')).toEqual([])
      await q('UPDATE public.ediel_certificates SET valid_to=$1,certificate_valid_to=$1', [past])
      const decide = (companyId: string) => recipientPlaintextDecision({ companyId, receiverEdielId: RECEIVER, routeCertificateId: null, receiverSubaddress: null, smtpEmail: EMAIL })
      expect(await decide(A)).toBe('revoked')
      expect(await q('SELECT ended FROM gridex_certificate_trust.recipient_certificates_v1($1,$2)', [A, RECEIVER])).toEqual([{ ended: false }])
      // The same check with a certificate that no list names: only ended.
      await q('DELETE FROM public.ediel_certificates'); await stored('old')
      expect(await decide(A)).toBe('plaintext')
    })
    it.each([['cut off', (pem: string) => pem.replace(/\n[^\n]+\n[^\n]*(?=\n-----END)/, '')], ['empty', () => '-----BEGIN X509 CRL-----\n-----END X509 CRL-----\n'], ['not a list', () => 'x']])('a stored list that is %s is never read as free of revocations', async (_what, change) => {
      await stored('old'); await publish(A, 'withdrawn', change(trust.empty), null)
      expect(await q('SELECT ended FROM gridex_certificate_trust.recipient_certificates_v1($1,$2)', [A, RECEIVER])).toEqual([{ ended: false }])
    })
    it('the lists of another company do not decide', async () => {
      await stored('withdrawn'); await q('UPDATE public.ediel_certificates SET valid_to=$1,certificate_valid_to=$1', [past]); await publish(B, 'withdrawn', crl(), null)
      expect(await q('SELECT ended FROM gridex_certificate_trust.recipient_certificates_v1($1,$2)', [A, RECEIVER])).toEqual([{ ended: true }])
    })
    it('a certificate in the edition whose text cannot be read is never seen as only ended', async () => {
      await stored('old'); await publish(A, 'withdrawn', trust.empty, null)
      await q('UPDATE public.ediel_certificates SET public_certificate_pem=NULL,fingerprint_sha256=$1', [print('old')])
      expect(await q('SELECT ended FROM gridex_certificate_trust.recipient_certificates_v1($1,$2)', [A, RECEIVER])).toEqual([{ ended: false }])
    })
    it('only ended, or only company B has a valid one: both hold', async () => {
      const ended = await stored('old')
      expect(await both(ended, ['old'], crl())).toEqual({ code: 'held', database: 'held' })
      await stored('long', { company_id: B })
      expect(await both(ended, ['old', 'long'], crl())).toEqual({ code: 'held', database: 'held' })
    })
  })
})
