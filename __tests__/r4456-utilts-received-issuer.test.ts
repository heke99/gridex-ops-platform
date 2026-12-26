import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { isCaptured } from './helpers/forwardMigration'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import {
  readUtiltsIssuerIdentityAuthority,
  utiltsIssuerIdentityFacts,
} from '@/lib/ediel/utilts/issuerIdentityAuthority'
import type { PGlite } from '@electric-sql/pglite'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
let db: PGlite
const file = (name: string) => readFileSync(name, 'utf8')
const rows = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows
const receive = async (
  n: number,
  tenant: number,
  doc: string,
  txn: string,
  env = 'production',
  address = 'nat@prov.invalid',
  verified = false,
  issuer = '54321',
) =>
  (
    await rows('select probe_issuer_receive($1,$2,$3,$4,$5,$6,$7,$8) as facts', [
      n,
      tenant,
      doc,
      txn,
      env,
      address,
      verified,
      issuer,
    ])
  )[0].facts
const load = (tenant: number, n: number) =>
  rows('select gridex_utilts_issuer.read_v1(probe_issuer_uid($1),probe_issuer_uid($2)) as facts', [tenant, n])
const clear = {
  status: 'qualified',
  holdReason: null,
  messageReferenceCollision: false,
  transactionReferenceCollisions: [],
}
const hit = (transactionId: string) => [{ transactionIndex: 0, transactionId }]

beforeAll(async () => {
  const migration = '20270120638001_utilts_received_sender_history.sql'
  // Provet börjar i databasen före migreringen, även när bilden redan innehåller den.
  db = await createFullCanonicalDatabase(isCaptured(migration) ? '1a85496961ed452d0c0a0f017aa02029b8a6d62a' : undefined)
  const rules = file('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql')
  await db.exec(rules.match(/DO \$register_swedish_utilts25a5\$[\s\S]*?END \$register_swedish_utilts25a5\$;/)![0])
  await db.exec(file('supabase/migrations/20261022100000_ediel_swedish_utilts25a5_inbound_state_capability.sql'))
  await db.exec(file('__tests__/helpers/utiltsReceivedIssuer.sql'))
  expect(await receive(99, 1, 'OLD', 'PREVIOUS')).toMatchObject({ status: 'held' })
  await db.exec(file('supabase/migrations/' + migration))
}, 300000)
afterAll(async () => {
  await db?.close()
})

it.each([
  [{ spf: 'pass', dkim: 'pass', dmarc: 'pass' }, true],
  [{ spf: 'fail' }, false],
  [{ dkim: 'fail' }, false],
  [{ dmarc: 'fail' }, false],
  [{ smime: 'failed' }, false],
  [{ smime: 'verified', signer: 'd'.repeat(64) }, false],
  [{ smime: 'verified', signer: 'c'.repeat(64) }, true],
] as const)('sparar mejlkontrollerna och håller vid avvikelse %j', async (checks, approved) => {
  await db.exec('begin')
  try {
    const [row] = await rows(
      "select probe_issuer_receive(160,1,'DOC160','TX160','production','nat@prov.invalid',false,'54321',null,$1) as facts",
      [JSON.stringify(checks)],
    )
    expect(row.facts).toMatchObject({
      status: approved ? 'qualified' : 'held',
      mailChecks: { ...Object.fromEntries(Object.entries(checks).filter(([key]) => key !== 'signer')), ...(!approved && 'smime' in checks ? { smime: 'failed' } : {}) },
    })
    expect(await rows("select 1 from ediel_manual_review_items where ediel_message_id=probe_issuer_uid(160) and status='open'"))
      .toHaveLength(approved ? 0 : 1)
  } finally {
    await db.exec('rollback')
  }
})

it.each([
  ['From: Nätbolaget AB <Nat@prov.invalid>', true],
  ['fRoM: "Prov, Nät" <nat@prov.invalid>', true],
  ['From: Nätbolaget\r\n\t<nat@prov.invalid>', true],
  ['From: nat@prov.invalid\r\n\r\nFrom: annan@prov.invalid', true],
  ['Subject: Prov\r\n\r\nFrom: nat@prov.invalid', false],
  ['From:', false],
  ['From: =?UTF-8?Q?N=C3=A4t?= <nat@prov.invalid>', false],
  ['From: <nat@prov.invalid> <nat@prov.invalid>', false],
  ['From: annan@prov.invalid <nat@prov.invalid>', false],
  ['From: "annan@prov.invalid" <nat@prov.invalid>', false],
  ['From: nat@prov.invalid, annan@prov.invalid', false],
  ['From: nat@prov.invalid,\r\n annan@prov.invalid', false],
  ['From: nat@prov.invalid\r\nFROM: nat@prov.invalid', false],
  ['From: nat@prov.invalid\r\nFrom: annan@prov.invalid', false],
  ['From: Nätbolaget <annan@prov.invalid>', false],
] as const)('prövar endast ett entydigt From i brevhuvudet %j', async (headers, allowed) => {
  await db.exec('begin')
  try {
    const result = await rows(
      "select probe_issuer_receive(150,1,'DOC150','TX150','production',$2,false,'54321',$1) as facts",
      [headers, headers.match(/^from:\s*(.+)$/im)?.[1] ?? 'nat@prov.invalid'],
    )
    expect(result[0].facts).toMatchObject(allowed ? clear : { status: 'held' })
    const authority = await rows(`select authenticated, certificate_id is not null as certified
      from gridex_utilts_issuer.receipt_authority where source_id=probe_issuer_uid(150)`)
    expect(authority).toEqual(allowed ? [{ authenticated: false, certified: true }] : [])
    expect(await rows(`select 1 from ediel_manual_review_items where ediel_message_id=probe_issuer_uid(150)
      and issue_type='UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE' and status='open'`)).toHaveLength(allowed ? 0 : 1)
  } finally {
    await db.exec('rollback')
  }
})

it('räknar även tidigare mottagningar och lämnar bara den egna radens nummer till tre bolag', async () => {
  expect((await load(1, 99))[0].facts).toMatchObject(clear)
  const header = await receive(100, 2, 'OLD', 'NEW')
  expect(header).toMatchObject({ ...clear, messageReferenceCollision: true })
  const line = await receive(101, 3, 'UNSEEN', 'PREVIOUS')
  expect(line).toMatchObject({ ...clear, transactionReferenceCollisions: hit('PREVIOUS') })
  expect(JSON.stringify([header, line])).not.toContain('24100000-0000-4000-8000-000000000001')
  expect((await load(1, 99))[0].facts).toMatchObject(clear)
  await expect(load(2, 99)).rejects.toThrow('utilts_issuer_source_scope_required')
  expect(await receive(102, 1, 'OLD', 'PREVIOUS', 'test')).toMatchObject(clear)
  await expect(
    rows(
      "select gridex_utilts_issuer.require_first_effect_v1(probe_issuer_uid(3),probe_issuer_uid(101),'PREVIOUS','accepted','[]')",
    ),
  ).rejects.toThrow('utilts_issuer_identity_first_effect_held')
})

it('lämnar okänd part eller avvikande adress för granskning utan att förbruka numren', async () => {
  expect(await receive(110, 1, 'UNKNOWN', 'UNKNOWN', 'production', 'nat@prov.invalid', false, '55123')).toMatchObject({
    status: 'held',
  })
  expect(await receive(111, 1, 'UNKNOWN', 'UNKNOWN', 'production', 'annan@prov.invalid')).toMatchObject({
    status: 'held',
  })
  expect(
    await rows(
      'select 1 from ediel_manual_review_items where company_id=probe_issuer_uid(1) and ediel_message_id in (probe_issuer_uid(110),probe_issuer_uid(111))',
    ),
  ).toHaveLength(2)
  expect(await receive(112, 3, 'UNKNOWN', 'UNKNOWN')).toMatchObject(clear)
})

it('nekar mätvärden från en avsändare som inte är styrkt, även när numren är nya', async () => {
  const accept = (n: number, transaction: string) => rows(
    "select gridex_utilts_issuer.require_first_effect_v1(probe_issuer_uid(1),probe_issuer_uid($1),$2,'accepted','[]')", [n, transaction])
  await db.exec('begin')
  try {
    // Inget nummer är använt förut. Bara avsändaren skiljer det hållna brevet från det godkända.
    expect(await receive(170, 1, 'DOC170', 'TX170', 'production', 'annan@okand.invalid')).toMatchObject({
      status: 'held', messageReferenceCollision: false, transactionReferenceCollisions: [],
    })
    expect(await receive(171, 1, 'DOC171', 'TX171')).toMatchObject(clear)
    await expect(accept(171, 'TX171')).resolves.toHaveLength(1)
    await expect(accept(170, 'TX170')).rejects.toThrow('utilts_issuer_identity_first_effect_held')
  } finally {
    await db.exec('rollback')
  }
})

it('kräver certifikat eller verifierad transport knuten till just denna mottagning', async () => {
  await db.exec('begin')
  try {
    await db.exec("update platform_actor_certificates set status='expired' where actor_id=probe_issuer_uid(5)")
    expect(await receive(120, 1, 'AUTH', 'T1')).toMatchObject({ status: 'held' })
    expect(await receive(121, 1, 'AUTH', 'T1', 'production', 'nat@prov.invalid', true)).toMatchObject(clear)
    expect(await receive(122, 2, 'AUTH2', 'T2')).toMatchObject({ status: 'held' })
  } finally {
    await db.exec('rollback')
  }
})

it('bevarar numren även när provets ursprungliga meddelandetext är gallrad', async () => {
  const old = (await receive(130, 1, 'RET', 'FORGOTTEN')) as Record<string, string>
  expect(old).toMatchObject(clear)
  // Model the state after retention in this isolated clone. No approval or
  // execution of an actual retention policy is claimed by this test.
  await db.exec(`begin;set local session_replication_role=replica;
 update public.ediel_messages set raw_payload=null where id=probe_issuer_uid(130);
 update gridex_received_sources.sources set raw_payload=null,payload_hash=null,retention_purged_at=now(),
    retention_byte_length=octet_length(raw_payload) where source_message_id=probe_issuer_uid(130);commit`)
  expect((await load(1, 130))[0].facts).toMatchObject({ status: 'held', sourcePayloadHash: null })
  const current = await receive(131, 2, 'RET', 'FORGOTTEN')
  expect(current).toMatchObject({
    ...clear,
    messageReferenceCollision: true,
    transactionReferenceCollisions: hit('FORGOTTEN'),
  })
  // Only service_role can read through the existing public RPC. No foreign
  // tenant, original, evidence version or content hash may cross that API.
  const exposed = await db.transaction(async (tx) => {
    await tx.exec('set local role service_role')
    return (
      await tx.query('select public.gridex_read_utilts_issuer_identity_authority_v1($1,$2) facts', [
        '24100000-0000-4000-8000-000000000002',
        '24100000-0000-4000-8000-000000000131',
      ])
    ).rows
  })
  expect(exposed).toEqual([{ facts: current }])
  for (const key of ['companyId', 'sourceMessageId', 'authorityVersionId', 'sourcePayloadHash']) {
    expect(JSON.stringify(exposed)).not.toContain(old[key])
  }
  await expect(load(2, 130)).rejects.toThrow('utilts_issuer_source_scope_required')
  await expect(db.exec('delete from gridex_utilts_issuer.first_number')).rejects.toThrow()
  await expect(db.exec('truncate gridex_utilts_issuer.receipt_authority')).rejects.toThrow()
  expect(
    await rows(`select rolname from pg_roles where rolname in ('anon','authenticated')
    and has_function_privilege(oid,'public.gridex_read_utilts_issuer_identity_authority_v1(uuid,uuid)','EXECUTE')`),
  ).toEqual([])
  expect(
    await rows(`select rolname from pg_roles where rolname in ('service_role','anon','authenticated')
  and (has_table_privilege(oid,'gridex_utilts_issuer.first_number','SELECT') or has_table_privilege(oid,'gridex_utilts_issuer.receipt_authority','SELECT')
   or has_function_privilege(oid,'gridex_utilts_issuer.read_before_registry_v1(uuid,uuid)','EXECUTE')
   or has_function_privilege(oid,'gridex_utilts_issuer.read_v1(uuid,uuid)','EXECUTE'))`),
  ).toEqual([])
})

it('läser om samma meddelande vid fel och tolkar aldrig ett läsfel som tom historik', async () => {
  const message = energyHandoffMessage('2026-10-01', '24100000-0000-4000-8000-000000000001')
  const policy = resolveCanonicalMessagePolicy(message)!
  const read = async () =>
    utiltsIssuerIdentityFacts({
      message,
      policy,
      authority: await readUtiltsIssuerIdentityAuthority({ message, policy }),
    })
  const data = {
    ...clear,
    version: 1,
    companyId: message.company_id,
    environment: message.environment,
    sourceMessageId: message.id,
    sourcePayloadHash: createHash('sha256').update(message.raw_payload!).digest('hex'),
    authorityVersionId: '24100000-0000-4000-8000-000000000004',
    namespaceEpoch: '1',
  }
  rpc.mockRejectedValueOnce(Error('read')).mockResolvedValueOnce({ data })
  expect(await read()).toMatchObject(clear)
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1])
  rpc.mockResolvedValue({ data, error: { message: 'unavailable' } })
  expect(await read()).toMatchObject({ status: 'held', holdReason: 'ediel_utilts_issuer_identity_read_failed' })
  expect(rpc).toHaveBeenCalledTimes(4)
})

it('behåller tidigare mandat, stoppar återkallelse och tar inte en ny mottagning för en ny originalkälla', async () => {
  const { registerUtiltsIssuer } = await import('@/scripts/helpers/utiltsConsumptionParties')
  const statements: string[] = []
  registerUtiltsIssuer(
    <T>(sql: string) => {
      statements.push(sql)
      return undefined as T
    },
    (v) => "'" + String(v).replaceAll("'", "''") + "'",
    '54321',
    '24100000-0000-4000-8000-000000000004',
  )
  for (const statement of statements) await db.exec(statement)
  const own = await receive(140, 2, 'SELF', 'SELF')
  expect(own).toMatchObject(clear)
  await db.exec(`begin;set local session_replication_role=replica;
 insert into inbound_email_messages(id,company_id,mailbox_id,environment,received_at,from_address,raw_edifact_payload)
 select probe_issuer_uid(141),e.company_id,e.mailbox_id,e.environment,now(),e.from_address,e.raw_edifact_payload
 from inbound_email_messages e join gridex_ediel_inbound_receptions.receptions r on r.inbound_email_message_id=e.id
 where r.source_message_id=probe_issuer_uid(140);
 insert into inbound_ediel_parse_results(id,inbound_email_message_id,company_id,raw_payload,sender_ediel_id,
  receiver_ediel_id,application_reference,interchange_reference,message_family,message_code)
 select probe_issuer_uid(144),probe_issuer_uid(141),company_id,raw_payload,sender_ediel_id,
  receiver_ediel_id,application_reference,interchange_reference,message_family,message_code
 from ediel_messages where id=probe_issuer_uid(140);commit`)
  const replay = await rows(`select public.ediel_record_inbound_reception_v1(probe_issuer_uid(2),probe_issuer_uid(140),
    probe_issuer_uid(4),probe_issuer_uid(141),probe_issuer_uid(144)) as result`)
  expect(replay[0].result).toMatchObject({ classification: 'protocol_duplicate' })
  // A second source row with the same canonical selector cannot be created.
  await expect(
    rows(`insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,
    message_code,raw_payload,sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,status,
    message_received_at,mailbox_message_id)
    select probe_issuer_uid(145),company_id,environment,direction,message_standard,message_family,
      message_code,raw_payload,sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,status,
      now(),probe_issuer_uid(141)::text from public.ediel_messages where id=probe_issuer_uid(140)`),
  ).rejects.toThrow('ux_ediel_inbound_interchange_message')
  expect((await load(2, 140))[0].facts).toEqual(own)
  expect(await receive(142, 3, 'SELF', 'OTHER')).toMatchObject({ ...clear, messageReferenceCollision: true })
  await db.exec(`insert into gridex_utilts_issuer.revocations(namespace_id,issuer_version_id,effective_at,decision_ref,
   decision_version,decision_bytes,decision_sha256,approved_at,approved_by)
 select namespace_id,issuer_version_id,clock_timestamp(),'synthetic','v1','decision'::bytea,
   encode(sha256('decision'::bytea),'hex'),clock_timestamp(),probe_issuer_uid(4)
 from gridex_utilts_issuer.source_admissions where source_message_id=probe_issuer_uid(140)`)
  expect((await load(2, 140))[0].facts).toMatchObject({
    status: 'held',
    holdReason: 'ediel_utilts_foreign_issuer_basis_revoked',
  })
  expect(await receive(143, 1, 'REVOKED', 'NEWER')).toMatchObject({ status: 'held' })
})
