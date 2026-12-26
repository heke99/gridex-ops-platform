// r4456: 21.6, NY.35, NY.48, NY.49, NY.52, KQ7, J04, SV.08
import type { PGlite } from '@electric-sql/pglite'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, approvedBrp, call, must, sha256 } from './helpers/registeredSupplyBasisFixture'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { seed } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import {
  NETWORK,
  clientA,
  clientB,
  gridex,
  companies,
  noticeWire,
  receive,
  smtpEnvironment,
  startSupplyReceptionStack,
  type Company,
} from './helpers/supplyReceptionStack'
import { prodatCatalogEdition } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { sweepHeldAreaReplies } from '@/lib/ediel/lastResort/areaRetry'
import { applyForwardMigration } from './helpers/forwardMigration'
import { ruleEditionBlock } from './helpers/smodeDb'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('external_delivery_forbidden')
  }),
)
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return {
    supabaseService: {
      from: client.from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        const reply = client.rpc(name, args)
        return Object.assign(reply, { abortSignal: () => reply })
      },
    },
  }
})

const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
const rows = async <R>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows

async function at(iso: string) {
  vi.setSystemTime(new Date(iso))
  expect(await rows('select clock_timestamp() as at')).toEqual([{ at: new Date(iso) }])
}

const JULY = '2027-07-01'
const reviewers = new Map<Company, string>()

let BRP: string
async function prepareRoles() {
  const brps = await rows<{ brp_ediel_id: string }>(
    "select distinct brp_ediel_id from ediel_brp_settings where environment='test' and company_id=any($1::uuid[])",
    [companies.map(c => c.id)],
  )
  expect(brps).toHaveLength(1)
  BRP = brps[0].brp_ediel_id
  for (const [ediel, kind] of [
    [NETWORK, 'grid_owner'],
    [BRP, 'balance_responsible'],
  ]) {
    const actor = randomUUID()
    await seed(
      io.db,
      `insert into platform_market_actors(id, name, status, match_status) values ('${actor}','Prov ${ediel}','active','verified');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','${ediel}',true);
      insert into platform_actor_roles(actor_id, actor_role, is_active) values ('${actor}','${kind}',true)`,
    )
  }
  for (const c of companies) {
    const reviewer = randomUUID()
    reviewers.set(c, reviewer)
    await seed(
      io.db,
      `
      update companies set test_ediel_id='${c.ediel}', organization_number='55600${c.ediel}' where id='${c.id}';
      insert into auth.users(id,email_confirmed_at) values ('${reviewer}',now());
      insert into user_profiles(id,user_status) values ('${reviewer}','active');
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${c.id}','${reviewer}','admin','active',true,now())`,
    )
  }
  await seed(
    io.db,
    `insert into permissions(key,name,is_active) select key,key,true from unnest(array['switching.read','switching.write','ediel.source.review','contracts.write','contracts.read','ediel.supply_rescission.review','customers.read','customers.write']) key on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m cross join permissions p
       where not exists(select from user_permissions u where u.company_id=m.company_id and u.user_id=m.user_id and u.permission_id=p.id)`,
  )
  await role(gridex, 'TES', 'enabled', JULY, '2027-07-02')
  await role(gridex, 'TES', 'never', '2027-07-02')
  await role(clientA, 'A01', 'enabled')
  await role(clientA, 'TES', 'never')
}
async function role(
  c: Company,
  area: string,
  mode: 'never' | 'enabled',
  validFrom = JULY,
  validUntil: string | null = null,
) {
  const publicationId = mode === 'enabled' ? randomUUID() : null
  const reviewer = reviewers.get(c)!
  await io.db.exec('begin')
  if (publicationId) {
    await seed(
      io.db,
      `insert into last_resort_area_sources(id, company_id, environment, kind,area_code,area_version,grid_owner_id,
    valid_from,source_reference,publisher,published_on,retrieved_on,supplier_name,supplier_org_number,supplier_ediel_id,
    registered_by,reviewed_by,reviewed_at,review_note)
    values ('${publicationId}','${c.id}','test','publication','Nät ${area}','v1','${c.grid}','${validFrom}','Prov','Testnät',
    '2027-06-01','2027-06-02','Prov','55600${c.ediel}','${c.ediel}','${c.actor}','${reviewer}',now(),'Kontrollerad')`,
    )
    await approvedBrp(
      io.db,
      { ...A, company: c.id, registrar: c.actor, reviewer, supplier: c.ediel },
      { gridAreaCode: area, dsoEdielId: NETWORK, brpEdielId: BRP, validFrom },
    )
  }
  await must(
    call(io.db, 'service_role', 'gridex_last_resort_set_role_v1', {
      p_company_id: c.id,
      p_actor_user_id: c.actor,
      p_environment: 'test',
      p_role: {
        gridOwnerId: c.grid,
        publicationId,
        gridAreas: [area],
        validFrom,
        validUntil,
        sourceReference: 'Syntetiskt beslut ' + area,
        mode,
        channel: publicationId ? 'z26' : null,
      },
    }),
  )
  await io.db.exec('commit')
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  // Databasens startdata får ordnade tidsstämplar före provets första dygn.
  let installed = Date.parse('2027-06-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    io.db = await startSupplyReceptionStack(async () => {})
    // Registrens rader saknas i schemaexporten. Återskapa 27.A ur de verkliga migreringarna.
    const base = sql('20260713100000_ediel_completion_and_platform_contract')
    await io.db.exec(
      base.slice(base.indexOf('with packs as (\n  select id,family'), base.indexOf('-- Canonical message profiles')),
    )
    await io.db.exec(ruleEditionBlock(sql('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient')))
    const registry = sql('20270120510000_prodat_27a_registry')
    await io.db.exec(
      registry.slice(registry.indexOf('DO $register$'), registry.indexOf('END $register$;') + 'END $register$;'.length),
    )
    await io.db.exec(sql('20270120574201_prodat_profile_coverage'))
    const subtypes = '20270120602000_ediel_prodat_receive_every_subtype.sql'
    if (existsSync('supabase/migrations/' + subtypes)) await applyForwardMigration(io.db, subtypes)
    await applyForwardMigration(io.db, '20270120625002_prodat_reply_profile')
    await prepareRoles()
    await io.db.exec(addProductionConstraints(false))
  } finally {
    clock.mockRestore()
  }
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  await io.db?.close()
})
async function inbound(c: Company, document: string, start: string, area = 'TES') {
  const edition = prodatCatalogEdition()
  expect(edition).toMatchObject({ guideVersion: '27.A', guideRevision: '1', associationAssignedCode: 'E2SE7A' })
  const wire = noticeWire(c, { document, start, subtype: 'A' })
    .replace(/PRODAT:D:97A:UN:[^']+/, 'PRODAT:D:97A:UN:' + edition.associationAssignedCode)
    .replace('RFF+Z05:TES', 'RFF+Z05:' + area)
  return receive(io.db, c, wire, new Date().toISOString(), 'A', '27.A:r1')
}
const run = (c: Company, id: string) => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
type Answer = { company_id: string; id: string; family: string; outcome: string; wire: string; status: string }
const answers = (id: string) =>
  rows<Answer>(
    `select m.message_family family,m.id,m.ack_outcome outcome,m.company_id,m.raw_payload wire,o.status from ediel_messages m left join ediel_outbox o on o.ediel_message_id=m.id
where m.related_message_id=$1 and m.direction='outbound' order by 1`,
    [id],
  )
const task = (id: string) =>
  rows<{ description: string }>(
    `select company_id,task_type,description,status,metadata->'receptionPeriods' periods,due_at from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`,
    [id],
  )
const alarm = (id: string) =>
  rows(`select company_id,due_at,status from ediel_rule_reviews where subject_key=$1`, [id + ':area'])
const receipts = (id: string) =>
  rows(
    `select company_id, reception_text::jsonb->>'period' period from gridex_received_sources.supply_reception_receipts where source_message_id=$1`,
    [id],
  )
const lookup = async (c: Company, area: string, day = JULY) =>
  (
    await rows<{ result: unknown }>(`select gridex_last_resort_lookup_v1($1,'test',$2,$3,$4,$5) result`, [
      c.id,
      area,
      day,
      NETWORK,
      c.ediel,
    ])
  )[0].result
type Period = 'transition' | 'crosses_2027_07_01' | 'last_resort'
async function check(
  c: Company,
  id: string,
  period: Period,
  outcome: 'positive' | 'negative' | 'held',
  resolved = false,
) {
  const replies = await answers(id)
  const tasks = await task(id)
  if (outcome === 'negative') {
    if (resolved) expect(tasks).toMatchObject([{ company_id: c.id, status: 'done', periods: [period] }])
    else expect(tasks).toEqual([])
  } else
    expect(tasks).toMatchObject([
      {
        company_id: c.id,
        status: 'open',
        task_type: period === 'last_resort' ? 'last_resort_notice' : 'ediel_supply_reception',
        periods: [period],
      },
    ])
  if (outcome !== 'held' && !resolved) expect(await alarm(id)).toEqual([])
  const tech = { company_id: c.id, family: 'CONTRL', outcome: 'positive', status: 'queued' }
  if (outcome === 'held') {
    expect(replies).toMatchObject([tech])
    expect(await alarm(id)).toMatchObject([{ company_id: c.id, status: 'action_required' }])
  } else {
    expect(replies).toMatchObject([{ company_id: c.id, family: 'APERAK', outcome, status: 'queued' }, tech])
    expect(replies[0].wire).toContain('APERAK:D:96A:UN:E2SE7A')
    expect(replies[0].wire).toContain(outcome === 'positive' ? 'ERC+100' : 'ERC+42')
    if (outcome === 'negative') expect(replies[0].wire).toContain('FTX+AAO++260')
    await io.db.query('select public.ediel_require_current_prodat_bilateral_ack_source_v1($1,$2)', [
      c.id,
      replies[0].id,
    ])
  }
  expect(await receipts(id)).toEqual(outcome === 'positive' ? [{ company_id: c.id, period }] : [])
  return replies
}

// Läs det svar som omsändning av samma original skulle använda, utan att skicka.
async function replay(c: Company, id: string, reply: Answer) {
  const [original] = await rows<{ wire: string }>(
    'select raw_payload wire from ediel_messages where id=$1 and company_id=$2',
    [id, c.id],
  )
  await io.db.exec('begin')
  try {
    const found = await must(
      call(io.db, 'service_role', 'ediel_read_outbound_ack_scope_replay_v2', {
        p_company_id: c.id,
        p_environment: 'test',
        p_source_message_id: id,
        p_source_payload_hash: sha256(original.wire),
        p_actor_user_id: c.actor,
        p_ack_family: 'APERAK',
        p_ack_raw_payload: reply.wire,
      }),
    )
    expect(found).toMatchObject({
      ackMessage: { id: reply.id, company_id: c.id, raw_payload: reply.wire },
      sourceMessage: { id },
    })
  } finally {
    await io.db.exec('rollback')
  }
}

const T = 120000
it(
  'läser den tidsbundna rollen för rätt bolag och område',
  async () => {
    await at('2027-06-29T11:00:00Z')
    const id = await inbound(clientB, '202706291200', '202706300000')
    await run(clientB, id)
    await check(clientB, id, 'transition', 'positive')
    for (const c of companies)
      expect(await lookup(c, 'TES', '2027-06-30')).toMatchObject({ decision: 'unknown', enabled: false })
    expect(await lookup(gridex, 'TES')).toMatchObject({ decision: 'own', enabled: true })
    expect(await lookup(gridex, 'TES', '2027-07-02')).toMatchObject({ decision: 'never', enabled: false })
    expect(await lookup(clientA, 'A01')).toMatchObject({ decision: 'own', enabled: true })
    expect(await lookup(clientA, 'TES')).toMatchObject({ decision: 'never', enabled: false })
    for (const area of ['TES', 'A01'])
      expect(await lookup(clientB, area)).toMatchObject({ decision: 'unknown', enabled: false })
  },
  T,
)
it(
  'junikön passerar midnatt. Ett sent svar och omkörning bevarar junigrunden',
  async () => {
    await at('2027-06-30T21:59:00Z')
    const id = await inbound(clientA, '202706302259', '202706300000')
    const waiting = await inbound(gridex, '202706302259', '202706300000')
    await run(clientA, id)
    const before = await check(clientA, id, 'transition', 'positive')
    await at('2027-06-30T22:00:00Z')
    await replay(clientA, id, before[0])
    await run(gridex, waiting)
    await check(gridex, waiting, 'transition', 'positive')
    await run(clientA, id)
    expect(await check(clientA, id, 'transition', 'positive')).toEqual(before)
    // Återställ hämtningen utan att kontakta någon transport.
    const rounds = await io.db.transaction(async (tx) => {
      const claim = async () => {
        await tx.exec('set local role service_role')
        const found = await tx.query<{ id: string; source: string; family: string }>(
          `select id, source_message_id source, message_family family from public.claim_ediel_outbox_items('test',$1,10,'prov','10 minutes')`,
          [clientA.id],
        )
        await tx.exec('reset role')
        return found.rows.filter((row) => row.source === id)
      }
      const contrl = await claim()
      const waiting = await claim()
      await tx.exec('set local session_replication_role = replica')
      await tx.query(
        `update ediel_outbox set status='sent', locked_at=null, locked_by=null where id=any($1::uuid[])`,
        [contrl.map((row) => row.id)],
      )
      await tx.exec('set local session_replication_role = origin')
      const aperak = await claim()
      await tx.rollback()
      return [contrl, waiting, aperak].map((round) => round.map((row) => row.family))
    })
    // CONTRL går först. APERAK för samma fil väntar tills den är sänd.
    expect(rounds).toEqual([['CONTRL'], [], ['APERAK']])
  },
  T,
)
it.each([
  { c: gridex, outcome: 'positive' },
  { c: clientA, outcome: 'negative' },
  { c: clientB, outcome: 'positive' },
] as const)(
  '1 juli 00.00 i Stockholm, samma TES till $c.key',
  async ({ c, outcome }) => {
    await at('2027-06-30T22:01:00Z')
    const id = await inbound(c, '202706302300', '202707010000')
    await run(c, id)
    const fixed = await check(c, id, 'last_resort', outcome)
    await replay(c, id, fixed[0])
    await run(c, id)
    expect(await check(c, id, 'last_resort', outcome)).toEqual(fixed)
    if (c === clientB) expect((await task(id))[0].description).toContain('Kontrollera offentliggörandet')
  },
  T,
)
it(
  'olika sidor om gränsen ger uppgift, bevakning och inget gissat svar trots ett område med fastställt nej',
  async () => {
    await at('2027-06-30T22:02:00Z')
    const id = await inbound(clientA, '202706302259', '202707010000')
    await run(clientA, id)
    const initial = await check(clientA, id, 'crosses_2027_07_01', 'held')
    expect(await alarm(id)).toMatchObject([{ due_at: new Date('2027-06-30T22:32:00Z') }])
    const risk = () =>
      rows(
        `select company_id,due_at,status from customer_operation_tasks where task_type='ediel_response_risk'
    and metadata->>'eventKey'=$1`,
        [id + ':APERAK'],
      )
    for (const [now, expected] of [
      ['2027-06-30T22:26:59Z', false],
      ['2027-06-30T22:27:00Z', true],
      ['2027-06-30T22:33:00Z', true],
    ] as const) {
      await at(now)
      await checkAckDeadlines({ actorUserId: clientA.actor, companyId: clientA.id, now })
      if (!expected) expect(await risk()).toEqual([])
      else
        expect(await risk()).toMatchObject([
          { company_id: clientA.id, due_at: new Date('2027-06-30T22:32:00Z'), status: 'open' },
        ])
    }
    await sweepHeldAreaReplies(clientA.actor)
    expect(await check(clientA, id, 'crosses_2027_07_01', 'held')).toEqual(initial)
    expect((await task(id))[0].description).toContain('Fråga nätföretaget')
  },
  T,
)
it(
  'enbart eget bolags besked kan lösa ett väntande svar',
  async () => {
    await at('2027-07-01T10:00:00Z')
    const id = await inbound(gridex, '202707011100', '202707020000', 'A01')
    await run(gridex, id)
    await check(gridex, id, 'last_resort', 'held')
    expect(await alarm(id)).toMatchObject([{ due_at: new Date('2027-07-01T10:30:00Z') }])
    await sweepHeldAreaReplies(clientA.actor)
    await check(gridex, id, 'last_resort', 'held')
    await at('2027-07-01T10:02:00Z')
    await role(gridex, 'A01', 'never')
    expect(await sweepHeldAreaReplies(gridex.actor)).toMatchObject({ closed: 1, failed: 0 })
    const fixed = await check(gridex, id, 'last_resort', 'negative', true)
    await replay(gridex, id, fixed[0])
    expect(await alarm(id)).toMatchObject([{ company_id: gridex.id, status: 'resolved' }])
    await sweepHeldAreaReplies(gridex.actor)
    expect(await answers(id)).toEqual(fixed)
  },
  T,
)
it(
  '2 och 3 juli gäller rollen på meddelandedagen, även för en senare start och sen ankomst',
  async () => {
    await at('2027-07-02T10:00:00Z')
    const current = await inbound(gridex, '202707021100', '202707030000')
    await run(gridex, current)
    await check(gridex, current, 'last_resort', 'negative')
    await at('2027-07-03T10:00:00Z')
    const delayed = await inbound(gridex, '202707011100', '202707030000')
    await run(gridex, delayed)
    const answer = await check(gridex, delayed, 'last_resort', 'positive')
    await replay(gridex, delayed, answer[0])
  },
  T,
)
