// r4456: NY.54, SC-014
// Verklig SQL för CONTRL, underlag, motpart, fil och tolkning. Syntetiska mottagningskvitton, ingen sändning.
import { PGlite } from '@electric-sql/pglite'
import { auto_explain } from '@electric-sql/pglite/contrib/auto_explain'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { functionDdl, nestedPlans, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { isCaptured } from './helpers/forwardMigration'
import { canonicalSchemaForPglite } from './helpers/fullCanonicalSchemaDatabase'

const migration = '20270120540500_ediel_contrl_original_lookup.sql'
const index = 'ediel_messages_inbound_contrl_lookup_idx'
const schema = 'gridex_ediel_technical_ack'
const check = `select ${schema}.require_contrl_v1(jsonb_populate_record(null::public.ediel_messages, $1)) as evidence`
const id = (n: number) => `43100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [a, b, gridex, actor, original, mail] = [1, 2, 3, 10, 11, 12].map(id)
const prefix = 'ABCDEFGHIJKLMN'
const wire = (ref: string, test = false) => `UNA:+.? 'UNB+UNOC:3+11111:ZZ+21660:ZZ+261224:1200+${ref}++23-DDQ-PRODAT++++${test ? '1' : ''}'UNH+1+PRODAT:D:97A:UN:E2SE6A'UNT+2+1'UNZ+1+${ref}'`
const ack = (ref = prefix) => ({
  company_id: a, environment: 'production', direction: 'outbound', message_family: 'CONTRL', related_message_id: original,
  raw_payload: `UNB+UNOC:3+21660:ZZ+11111:ZZ+261224:1200+ACK++23-DDQ-PRODAT'UNH+A+CONTRL:2:2:UN'UCI+${ref}+11111:ZZ+21660:ZZ+1'UNT+3+A'UNZ+1+ACK'`,
})
const db = new PGlite({ extensions: { auto_explain } })

async function basis(ref: string, company: string | null) {
  await db.query(`insert into ediel_messages(id,company_id,direction,environment,message_family,message_code,inbound_email_message_id,raw_payload)
    values ($1,$2,'inbound','production','PRODAT','Z04',$3,$4)`, [original, company, mail, wire(ref)])
  await db.exec(`insert into ${schema}.sources(source_message_id,source_company_id,company_id,environment,payload_sha256,observed_at,status,evidence)
    select id,company_id,'${a}',environment,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),now(),'ready',
      jsonb_build_object('originalUNB',${schema}.envelope(raw_payload),'companyId','${a}','environment',environment,
        'transportActorId','${actor}','transportEdielId','21660','syntaxDecision','accepted') from ediel_messages where id='${original}';
    insert into ${schema}.replies select source_message_id,company_id,environment,payload_sha256,gen_random_uuid(),evidence from ${schema}.sources`)
}

async function extra(raw: string, company: string | null, env = 'production', part: string | null = null) {
  await db.query(`insert into ediel_messages(company_id,direction,environment,message_family,message_code,raw_payload,inbound_email_message_id)
    values ($1,'inbound',$2,'PRODAT','Z04',$3,$4)`, [company, env, raw, part])
}

beforeAll(async () => {
  await db.exec(`create schema ${schema}; create schema gridex_utilts_binding; create schema gridex_ediel_responses;
    create role service_role; grant usage on schema public to service_role;`)
  for (const table of ['public.ediel_messages', 'public.inbound_email_messages', 'public.tenant_actor_identifiers',
    'public.tenant_counterparty_relations', 'public.platform_actor_identifiers', `${schema}.sources`, `${schema}.replies`]) {
    await db.exec(tableDdl(table))
  }
  for (const ddl of tableIndexes('public.ediel_messages', [index])) await db.exec(ddl)
  for (const fn of ['gridex_utilts_binding.wire_tokens_v1', 'gridex_ediel_responses.agent_at_receipt_v1',
    ...['envelope', 'file_mail_v1', 'require_source_v1', 'require_current_endpoint_v1'].map(name => schema + '.' + name)]) {
    await db.exec(functionDdl(fn))
  }
  const before = isCaptured(migration) ? canonicalSchemaForPglite('f20f67b10') : undefined
  // Föregångaren är funktionen efter 20270103150000 (en fil som kom igen är inget konkurrerande original).
  const repeated = readMigration('20270103150000_ediel_file_contrl_every_family.sql')
  await db.exec(`create schema gridex_unattributed_intake;
    ${/^CREATE TABLE gridex_unattributed_intake\.repeated_files[\s\S]*?^\);$/m.exec(repeated)![0]}
    ${/^CREATE FUNCTION gridex_unattributed_intake\.is_repeated_v1[\s\S]*?^\$\$;$/m.exec(repeated)![0]}`)
  let predecessor = functionDdl(schema + '.require_contrl_v1', before)
  if (!predecessor.includes('is_repeated_v1')) {
    const [, from, to] = /replace_in_function\('gridex_ediel_technical_ack\.require_contrl_v1\(public\.ediel_messages\)',\s*\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/.exec(repeated)!
    predecessor = predecessor.replace(from, () => to)
  }
  await db.exec(predecessor)
  await db.exec(`revoke all on all functions in schema ${schema} from public;
    grant insert on public.ediel_messages to service_role;
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value)
      values ('${gridex}','production','${id(13)}','EdielId','21660');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value) values ('${actor}','EdielId','21660');
    insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled)
      values ('${a}','production','${actor}','ediel_transport_agent',true),('${b}','production','${actor}','ediel_transport_agent',true);
    insert into inbound_email_messages(id) values ('${mail}');`)
  await basis(prefix + '111', a)
  await benchmark()
}, 180_000)
afterAll(async () => { await db.close() })

async function measure() {
  const { rows, plans } = await nestedPlans(db, check, [ack()])
  const plan = plans.find(p => /Scan on ediel_messages o\b|Scan using \w+ on ediel_messages o\b/.test(p))
  expect(plan).toBeDefined()
  const times = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    await db.query(check, [ack()])
    times.push(performance.now() - start)
  }
  return { rows, plan: plan!, median: times.sort((x, y) => x - y)[2] }
}

let baseline: Awaited<ReturnType<typeof measure>>
let build: number
async function benchmark() {
  await db.exec(`insert into ediel_messages(company_id,environment,direction,message_family,message_code,interchange_reference,raw_payload)
    select (array['${a}','${b}','${gridex}']::uuid[])[1+n%3],case when n%2=0 then 'production' else 'test' end,
      'inbound',case when n%100=0 then 'NBS_XML' else 'PRODAT' end,'Z04','R'||n,
      case when n%100=0 then '<data>'||repeat('X',512)||'</data>'
      else case when n%3=0 then E'UNA:+.? ''\\r\\n' else '' end ||
        'UNB+UNOC:3+11111:ZZ+21660:ZZ+261224:1200+R'||n||'++23-DDQ-PRODAT++++'||case when n%2=0 then '' else '1' end||'''UNH+1+PRODAT:D:97A:UN'''||repeat('X',512)
      end
    from generate_series(1,12000) n; analyze ediel_messages`)
  baseline = await measure()
  const start = performance.now()
  await db.exec(readMigration(migration))
  build = performance.now() - start
  await db.exec('analyze ediel_messages')
}

it('samma svar utan att läsa hela historiken för de tre bolagen', async () => {
  const after = await measure()
  console.info('CONTRL 12 000 rader, median 5 anrop i ms', { before: baseline.median, after: after.median, build })
  expect(after.rows).toEqual(baseline.rows)
  expect(baseline.plan).toMatch(/Rows Removed by Filter: 12000/)
  expect(after.plan).toContain(index)
  expect(after.plan).not.toContain('Seq Scan on ediel_messages o')
  expect(after.plan).not.toContain('Rows Removed by Filter: 12000')
  expect(after.median).toBeLessThan(baseline.median)
}, 180_000)

it('håller isär bolag, miljö och referens och tillåter skrivning som tjänsterollen', async () => {
  await db.exec('begin')
  try {
    await db.exec('set local role service_role')
    await extra(wire(prefix, true), a, 'test')
    await extra(wire('OTHER'), b)
    await extra(wire(prefix).replace('11111:ZZ', '11112:ZZ'), gridex)
    await db.exec('reset role')
    expect((await db.query(check, [ack()])).rows).toMatchObject([{ evidence: { companyId: a } }])
    await expect(db.query(check, [{ ...ack(), company_id: b }])).rejects.toThrow('ediel_historical_technical_ack_basis_unavailable')
  } finally { await db.exec('rollback') }
})

it.each<[string | null, string]>([
  [a, wire(prefix)], [b, wire(prefix + '999')], [gridex, wire(prefix + '888').slice(9)],
  [null, wire(prefix + '777')], [null, wire('?' + prefix + '99')],
  [null, wire(prefix).replace('++++', '')],
  [null, wire(prefix.slice(0, 7) + '\r\n' + prefix.slice(7))],
  [null, wire(prefix + '99').replaceAll('+', '*').replaceAll("'", '~')],
])('nekar även en äldre kollision med samma UNB-prefix, fall %#', async (company, raw) => {
  await db.exec('begin')
  try {
    await extra(raw, company)
    await expect(db.query(check, [ack()])).rejects.toThrow('ediel_technical_ack_original_ambiguous')
  } finally { await db.exec('rollback') }
})

it.each(['I', 'AB?+CD'])('godtar ett obundet original med eget mottagningskvitto, kort referens %s', async ref => {
  await db.exec('begin')
  try {
    await db.exec(`delete from ${schema}.replies; delete from ${schema}.sources; delete from ediel_messages where id='${original}'`)
    await basis(ref, null)
    await extra(wire(ref + '2'), b)
    expect((await db.query(check, [ack(ref)])).rows).toMatchObject([{ evidence: { companyId: a } }])
    await extra(wire(ref), gridex)
    await expect(db.query(check, [ack(ref)])).rejects.toThrow('ediel_technical_ack_original_ambiguous')
  } finally { await db.exec('rollback') }
})

it('räknar inte en fil som kom igen, men en ny fil med samma referens räknas', async () => {
  await db.exec('begin')
  try {
    await extra(wire(prefix), b)
    await db.exec(`insert into gridex_unattributed_intake.repeated_files(source_message_id,inbound_email_message_id)
      select id,'${id(30)}' from ediel_messages where company_id='${b}' and raw_payload like '%+${prefix}++%'`)
    expect((await db.query(check, [ack()])).rows).toMatchObject([{ evidence: { companyId: a } }])
    await extra(wire(prefix), gridex)
    await expect(db.query(check, [ack()])).rejects.toThrow('ediel_technical_ack_original_ambiguous')
  } finally { await db.exec('rollback') }
})

it('räknar inte filens egna delar, men en annan fil räknas', async () => {
  await db.exec('begin')
  try {
    await db.exec(`insert into inbound_email_messages(id,company_id,split_parent_id,split_unh_sha256)
      values ('${id(20)}','${b}','${mail}',repeat('a',64)),('${id(21)}','${gridex}','${id(22)}',repeat('b',64))`)
    await extra(wire(prefix), b, 'production', id(20))
    expect((await db.query(check, [ack()])).rows).toMatchObject([{ evidence: { companyId: a } }])
    await extra(wire(prefix), gridex, 'production', id(21))
    await expect(db.query(check, [ack()])).rejects.toThrow('ediel_technical_ack_original_ambiguous')
  } finally { await db.exec('rollback') }
})
