// r4456: NY.42, R5.15
import { randomUUID } from 'node:crypto'
import { beforeAll, expect, it } from 'vitest'
import {
  A, ACTOR, B, DSO, ESCO, PRODUCT, asService, consent, db, ends,
  id, openPermission, query, revoke, seed, setupHistory, state, type Permission,
} from './helpers/vhHistory'

setupHistory(['20270120180002_vh_history_publish_grant'])

const provider = id(201), network = id(202)
const end = '202601020000'
const approvedEnd = '2026-01-01T23:00:00Z'

beforeAll(async () => {
  // The contract reviews are a fixture. Actor matching, source receipts,
  // object and time checks and the administration commands run in PostgreSQL.
  await db.exec(`create or replace function public.ediel_service_assignment_assessment_v1(
    p_provider_company_id uuid, p_assignment_id uuid) returns jsonb language sql as $$
    select case when exists(select from public.ediel_service_assignments where company_id=p_provider_company_id
      and id=p_assignment_id and status='active' and valid_from <= now() and (valid_to is null or valid_to > now()))
      then '{"status":"authorized"}'::jsonb else '{"status":"held"}'::jsonb end $$`)
  await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value)
    values ($1,'test',$2,'EdielId',$3)`, [A, provider, ESCO[A]])
  await seed(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
    values ($1,'EdielId',$2,true)`, [network, DSO])
})

type Receipt = { status: string, assignmentVersion: number, grantVersion: number, grantId: string }
async function command(input: object, company = A) {
  const [{ r }] = await asService<{ r: Receipt }>('select public.ediel_service_administration_command_v1($1,$2,$3) r',
    [company, ACTOR[company], input])
  return r
}

async function prepare(mode = 'S18', reason = 'B77', points = 1) {
  const p = await openPermission({ mode, end, points })
  const g = await consent(p, p.points, { grant: null })
  await seed('update ediel_service_assignments set provider_actor_id=$1,dso_actor_id=$2 where id=$3',
    [provider, network, g.assignment])
  if (reason) expect((await ends(p, p.points, end, reason)).result.applied).toBe(true)
  return { p, ...g }
}

async function pending({ p, assignment, link }: { p: Permission, assignment: string, link: string }, dataEnd: string | null = approvedEnd) {
  const receipt = await command({ action: 'create_grant', commandId: randomUUID(), assignmentId: assignment, expectedVersion: 1,
    fields: { permission_link_id: link, object_ids: p.points, product_ids: [PRODUCT], fields: ['quantity'],
      data_start: '2026-01-01T00:00:00Z', data_end: dataEnd, valid_from: '2026-01-01T00:00:00Z' } })
  expect(receipt).toMatchObject({ status: 'held', accessGranted: false })
  return { action: 'publish_grant', commandId: randomUUID(), assignmentId: assignment, expectedVersion: receipt.assignmentVersion,
    grantId: receipt.grantId, expectedGrantVersion: receipt.grantVersion, fields: {} }
}

it('publishes the delivered VH period once and leaves the market permission ended', async () => {
  const given = await prepare()
  const previous = await state(given.p)
  expect(previous.status).toBe('ended')
  const locked = () => query(`select gridex_ediel_ack_replay.permission_site_locked_v1(company_id,id) locked
    from metering_permission_sites where metering_permission_id=$1`, [given.p.id])
  const input = await pending(given)
  expect(await locked()).toEqual([{ locked: true }])
  await expect(command(input, B)).rejects.toThrow()
  const published = await command(input)
  expect(published).toMatchObject({ status: 'active', accessGranted: true, grantId: input.grantId })
  expect(await command(input)).toEqual(published)
  expect(await state(given.p)).toEqual(previous)
  expect(await locked()).toEqual([{ locked: false }])
  await revoke(given.p, { assignment: given.assignment, grant: input.grantId })
  expect(await locked()).toEqual([{ locked: true }])
  expect(await command(await pending(given))).toMatchObject({ status: 'held' })
})

it.each([null, '2026-01-01T23:00:01Z'])('holds an unbounded or excessive grant ending %s', async dataEnd => {
  const input = await pending(await prepare(), dataEnd)
  expect(await command(input)).toMatchObject({ status: 'held' })
  expect(await query('select status from ediel_data_access_grants where id=$1', [input.grantId])).toEqual([{ status: 'held' }])
})

it.each([['S17', 'B77'], ['S18', 'B79']])('holds %s ended with %s', async (mode, reason) => {
  const input = await pending(await prepare(mode, reason))
  expect(await command(input)).toMatchObject({ status: 'held' })
})

it('preserves ordinary approved V publication', async () => {
  expect(await command(await pending(await prepare('S17', '')))).toMatchObject({ status: 'active', accessGranted: true })
})

it('requires approval for every site in the grant, including a sibling ended with B79', async () => {
  const given = await prepare('S18', '', 2)
  const { p } = given
  expect((await ends(p, [p.points[0]], end, 'B77')).result.applied).toBe(true)
  expect((await ends(p, [p.points[1]], end, 'B79')).result.applied).toBe(true)
  expect(await command(await pending(given))).toMatchObject({ status: 'held' })
  const onlyFirst = { ...given, p: { ...p, points: [p.points[0]] } }
  expect(await command(await pending(onlyFirst))).toMatchObject({ status: 'active' })
})

it('rechecks the deadline at publication', async () => {
  const given = await prepare()
  const input = await pending(given)
  await seed("update metering_permissions set data_erase_at=statement_timestamp()-interval '1 minute' where id=$1", [given.p.id])
  expect(await command(input)).toMatchObject({ status: 'held' })
})
