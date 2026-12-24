// r4456: NY.42, R5.15
import { randomUUID } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import {
  A, B, DSO, ESCO, PRODUCT, READER, READER_COMPANY,
  consent, db, ends, openPermission, query, revoke, seed, setupHistory, state,
} from './helpers/vhHistory'

setupHistory(['20270120180001_metering_vh_history_reads', '20270120180002_vh_history_publish_grant'])

// Fixture ports for contract reviews and accepted E66 evidence. The beneficiary
// API, source/permission match, scope checks and receipt writer run unchanged.
beforeAll(async () => {
  await db.exec(`
    create or replace function public.ediel_service_assignment_assessment_v1(p_provider_company_id uuid,p_assignment_id uuid)
    returns jsonb language sql as $$
      select jsonb_build_object('status',case when status='active' then 'authorized' else 'blocked' end)
        from public.ediel_service_assignments where company_id=$1 and id=$2 $$;
    create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid,env text,source_id uuid)
    returns jsonb language sql as $$
      select jsonb_build_object('legalActorId',a.provider_actor_id,'actorRole','energy_service_company',
        'environment',m.environment,'direction',m.direction,'family',m.message_family,'code',m.message_code,
        'applicationReference',m.application_reference)
      from public.ediel_messages m join public.ediel_service_assignments a on a.company_id=m.company_id
      where m.company_id=$1 and m.environment=$2 and m.id=$3 $$;
    create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid,p_source uuid,p_transaction text)
    returns jsonb language sql as $$
      select contract from gridex_utilts_binding.contracts where company_id=$1 and source_message_id=$2 and transaction_id=$3 $$;
  `)
})
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

const end = '202601030000'
async function projection(mode = 'S18', deadline = false, points = 1) {
  const p = await openPermission({ mode, end, points })
  if (deadline) await seed("update metering_permissions set data_erase_at=statement_timestamp()-interval '1 minute' where id=$1", [p.id])
  const g = await consent(p)
  const source = randomUUID(), series = randomUUID(), point = p.points[0]
  await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
    select company_id,environment,provider_actor_id,'EdielId',$2,'2025-01-01' from ediel_service_assignments where id=$1`,
    [g.assignment, ESCO[A]])
  await seed(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
    select dso_actor_id,'ediel_id',$2,true from ediel_service_assignments where id=$1`, [g.assignment, DSO])
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status,raw_payload)
    values($1,$2,'test','inbound','UTILTS','E66','23-DGI-E66-T','received',$3)`,
    [source, A, `UNB+UNOC:3+${DSO}:14+${ESCO[A]}:14+260930:1200+I++23-DGI-E66-T'NAD+MS+${DSO}:160:SVK'`])
  await seed(`insert into meter_reading_series(id,company_id,source_ediel_message_id,dedupe_key,external_metering_point_id,
    message_code,series_kind,product_id,period_start,period_end)
    values($1,$2,$3,$4,$5,'E66','actual',$6,'2026-01-01Z','2026-02-01Z')`, [series, A, source, randomUUID(), point, PRODUCT])
  await seed(`insert into meter_reading_values(company_id,series_id,reading_at,quantity)
    values($1,$2,'2026-01-01T10:00:00Z',17.25)`, [A, series])
  await seed(`insert into gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,
    contract_version,contract,contract_hash)
    values($1,$2,'test',$3,'T',1,$4::jsonb,encode(sha256(convert_to(($4::jsonb)::text,'UTF8')),'hex'))`,
    [series, A, source, { version: 1, seriesKind: 'actual', messageCode: 'E66', observations: [{ externalPoint: point, productCode: PRODUCT }] }])
  await query('select public.gridex_refresh_metering_permission_locks_v1($1)', [A])

  async function read(purpose = 'analys', company = READER_COMPANY, until = '2026-01-01T23:00Z', grant = g.grant) {
    await db.exec('savepoint read_page; set local role service_role')
    try {
      const [{ page }] = await query<{ page: { rows: unknown[], consumerReceiptId: string } }>(
        `select public.ediel_beneficiary_series_page_v1($1,$2,$3,(select version from ediel_data_access_grants where id=$3),
          $4,$5,array['quantity'],'2026-01-01T00:00Z',$6) page`, [company, READER, grant, purpose, series, until])
      await db.exec('reset role; release savepoint read_page')
      return page
    } catch (error) {
      await db.exec('rollback to savepoint read_page; release savepoint read_page')
      throw error
    }
  }
  return { p, g, read, series }
}

it('reads the approved history after S18 B77 only for the existing purpose, period and recipient', async () => {
  const { p, g, read } = await projection()
  expect((await read()).rows).toEqual([{ quantity: '17.25' }])
  expect((await ends(p, p.points, end, 'B77')).result.applied).toBe(true)
  expect((await state(p)).status).toBe('ended')
  const page = await read()
  expect(page.rows).toEqual([{ quantity: '17.25' }])
  expect(page.consumerReceiptId).toBeTruthy()
  await expect(read('annat')).rejects.toThrow('ediel_projection_outside_grant')
  await expect(read('analys', B)).rejects.toThrow('ediel_beneficiary_forbidden')
  await expect(read('analys', READER_COMPANY, '2026-01-04Z')).rejects.toThrow('ediel_permission_object_not_approved')
  await revoke(p, g)
  await expect(read()).rejects.toThrow('ediel_grant_not_current')
})

it.each([['S17', 'B77'], ['S18', 'B79']])('denies %s after %s', async (mode, reason) => {
  const { p, read } = await projection(mode)
  expect((await ends(p, p.points, end, reason)).result.applied).toBe(true)
  await expect(read()).rejects.toThrow(/ediel_(market_permission|permission_object)_not_approved/)
})

it('keeps the series bound to its provider when the recipient has a second grant for the same point', async () => {
  const { p, read } = await projection()
  const other = await openPermission({ company: B, facilities: p.points, mode: 'S18', end })
  const g = await consent(other)
  for (const permission of [p, other]) {
    expect((await ends(permission, permission.points, end, 'B77')).result.applied).toBe(true)
  }
  await expect(read('analys', READER_COMPANY, undefined, g.grant)).rejects.toThrow('query returned no rows')
  await revoke(other, g)
  expect((await read()).rows).toEqual([{ quantity: '17.25' }])
})

it('rejects a grant past its valid_to even when delivery has been confirmed', async () => {
  const { p, g, read } = await projection()
  expect((await ends(p, p.points, end, 'B77')).result.applied).toBe(true)
  await seed("update ediel_data_access_grants set valid_to=now()-interval '1 second' where id=$1", [g.grant])
  await expect(read()).rejects.toThrow('ediel_grant_not_current')
})

it('denies access after the agreed deadline while retaining the stored quantity', async () => {
  const { p, read, series } = await projection('S18', true)
  expect((await ends(p, p.points, end, 'B77')).result.applied).toBe(true)
  await expect(read()).rejects.toThrow('ediel_permission_object_not_approved')
  expect(await query('select quantity::text from meter_reading_values where series_id=$1', [series])).toEqual([{ quantity: '17.25' }])
})

it.each([['B77', 'B79'], ['B79', 'B77']])('qualifies the series by its own site (%s) independently of a later sibling event (%s)', async (reason, sibling) => {
  const { p, read } = await projection('S18', false, 2)
  expect((await ends(p, [p.points[0]], end, reason)).result.applied).toBe(true)
  expect((await ends(p, [p.points[1]], end, sibling)).result.applied).toBe(true)
  if (reason === 'B77') expect((await read()).rows).toEqual([{ quantity: '17.25' }])
  else await expect(read()).rejects.toThrow('ediel_permission_object_not_approved')
})
