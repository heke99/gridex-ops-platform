// r4456: NY.46
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  A, ACTOR_A, DSO, ESCO, PRODUCT, asService, db, ends, hash, openPermission, publish, query, receive, revoke, seed, setupApproval, setupLateValueScope,
} from './helpers/lateValueScope'

setupLateValueScope(['20270120190001_late_grant_set', '20270120190002_late_periodic_reason', '20270120190003_renewed_periodic_reason', '20270120190004_periodic_customer_change',
  '20270120646001_e66_point_delivery', '20270120652001_e66_request_point_delivery', '20270120653001_e66_stuck_delivery_decisions', '20270120653101_e66_newer_file_other_period',
  '20270120653201_e66_reply_after_unrequested_file', '20270120654001_e66_series_outcomes', '20270120654101_e66_reply_before_use', '20270120659201_sharing_metering_values',
  '20270120672001_e66_service_company_series', '20270120672101_e66_older_file_after_decisions', '20270120676401_e66_product_not_assigned'])
setupApproval()

// One Stockholm winter day. Give each quarter a distinct quantity, so the
// stored sequence can be checked for missing, repeated and reordered values.
function day(point: string) {
  const instant = (index: number) => new Date(Date.parse('2026-12-08T23:00Z') + index * 900000).toISOString()
  const observations = Array.from({ length: 96 }, (_, ordinal) => ({
    ordinal, sourceOrdinal: ordinal, quantity: String(ordinal + 1), periodStart: instant(ordinal), periodEnd: instant(ordinal + 1),
    readAt: instant(ordinal), resolution: '15', unit: 'kWh', quality: null, readingType: 'consumption', direction: 'consumption',
    registerCode: null, productCode: PRODUCT, sourceLineReference: null, externalPoint: point, gridArea: null,
  }))
  const segments = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E66::260+DAY+9+AB', 'DTM+137:202612101200:203',
    'DTM+735:?+0100:406', 'MKS+23+E02::260', `NAD+MS+${DSO}:SVK:260`, `NAD+MR+${ESCO[A]}:SVK:260`, 'NAD+DGI',
    'IDE+24+TX', `LOC+172+${point}::9`, `LIN+++${PRODUCT}:::9`, 'DTM+324:202612090000202612100000:719',
    'DTM+354:15:806', 'STS+7++E23::260', 'MEA+AAZ++KWH', 'SEQ++1', ...observations.map(o => 'QTY+136:' + o.quantity)]
  const raw = `UNB+UNOC:3+${DSO}:ZZ+${ESCO[A]}:ZZ+261210:1200+I++23-DGI-E66-T++++1'${segments.join("'")}'UNT+${segments.length + 1}+1'UNZ+1+I'`
  const skip = { capability: 'skip', reason: 'series only', customerId: null, siteId: null, customerSiteId: null,
    meteringPointId: null, gridOwnerId: null, sourceRequestId: null }
  const item = {
    transactionId: 'TX', disposition: 'accepted', responseType: 'positive_aperak', issueCodes: [], seriesKind: 'actual',
    externalMeteringPointId: point, productId: PRODUCT, periodStart: instant(0), periodEnd: instant(96), resolution: '15', unit: 'KWH',
    quantities: observations.map(o => ({ value: o.quantity, qualifier: '136', raw: o.quantity, readingAt: o.periodStart })),
    consumptionContract: {
      version: 2, projectionVersion: 'utilts-consumption-v2', attributionVersion: 'tenant-match-v1', companyId: A,
      environment: 'test', messageCode: 'E66', transactionId: 'TX', seriesKind: 'actual', profileKey: null, profileVersion: null,
      rulePackHash: null, guideRevision: 'test', interpretation: { localPeriodStart: '2026-12-09T00:00:00',
        localPeriodEnd: '2026-12-10T00:00:00', localRegistration: null, resolutionValue: '15', resolutionFormat: '806',
        timezoneRaw: '+0100', timezoneFormat: '406', offsetMinutes: 60, timestampPolicy: 'explicit-offset-v1' },
      observations, metering: skip, billing: { ...skip, requestScope: null, periodStart: null, periodEnd: null,
        month: null, year: null, status: 'received', sourceSystem: 'ediel_utilts', currency: 'SEK' },
      billingContributionOrdinals: [], sourceType: 'ediel_utilts',
    },
  }
  return { raw, item }
}

// Synthetic inbound identity, validated E66 facet and agreement evidence.
// The real permission, periodic reason, grant, source and decimal checks run
// inside the storage RPC.
async function acceptedSource(raw: string, assignment: string) {
  const source = randomUUID()
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status,raw_payload)
    values($1,$2,'test','inbound','UTILTS','E66','23-DGI-E66-T','received',$3)`, [source, A, raw])
  await seed(`insert into gridex_ediel_inbound_context.receipts(source_message_id,company_id,environment,direction,payload_sha256,observed_at,status,context)
    select $1,company_id,environment,'inbound',$2,now(),'ready',jsonb_build_object('companyId',company_id,
      'environment',environment,'actorRole','energy_service_company','legalActorId',provider_actor_id,'legalEdielId',$3::text,
      'facts',jsonb_build_object('profile',jsonb_build_object('id',actor_profile_id)),
      'family','UTILTS','code','E66','applicationReference','23-DGI-E66-T') from ediel_service_assignments where id=$4`,
    [source, hash(raw), ESCO[A], assignment])
  await db.exec(`
    create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid,env text,source_id uuid)
    returns jsonb language sql as $$select context from gridex_ediel_inbound_context.receipts
      where company_id=$1 and environment=$2 and source_message_id=$3 and status='ready'$$;
    create or replace function gridex_ediel_services.current_periodic_reason_agreement_v1(a public.ediel_service_assignments,app text,sender text,receiver text)
    returns jsonb language sql as $$select '[{"reasonCode":"E23"}]'::jsonb$$;
    create or replace function gridex_ediel_source_rules.require_v1(p_company_id uuid,p_message_id uuid)
    returns jsonb language sql as $$select '{}'::jsonb$$;
    create or replace function gridex_received_sources.require_utilts_transaction_v1(
      p_company uuid,p_source uuid,p_transaction text,p_disposition text,p_response text,p_issue_codes jsonb)
    returns void language plpgsql as $$begin
      if p_transaction<>'TX' or p_disposition<>'accepted' or p_response<>'positive_aperak' then raise exception 'unexpected facet'; end if;
    end$$;
  `)
  return source
}

async function monthly(stop?: string, revokedAt?: string) {
  const p = await openPermission({ answered: false })
  const point = p.points[0]
  const { message, result } = await receive('Z14', p, [{ point, status: 'A74', reason: p.mode, end: p.end, frequency: 'M' }])
  expect(result).toMatchObject({ applied: true, status: 'active' })
  const grant = await publish(p)
  if (revokedAt) await revoke(p, grant, revokedAt)
  if (stop) expect((await ends(p, p.points, stop, 'B79')).result.applied).toBe(true)
  const { raw, item } = day(point)
  const source = await acceptedSource(raw, grant.assignment)
  const permission = () => query(`select status,report_frequency,inbound_z14_message_id,
    (select count(*)::int from ediel_messages where company_id=$1 and message_code='Z14' and raw_payload like '%'||$3||'%') as answers
    from metering_permissions where company_id=$1 and id=$2`, [A, p.id, point])
  const project = async () => (await asService<{ result: unknown }>(
    'select public.gridex_read_periodic_dgi_e66_reason_v1($1,$2) result', [A, source]))[0].result
  const persist = async () => {
    await db.exec('begin; set local role service_role')
    try {
      await query('select public.gridex_persist_utilts_consumption_v1($1,$2,$3,$4,$5,$6,$7)',
        [A, 'test', source, 'E66', raw, [item], ACTOR_A])
      await db.exec('commit')
    } catch (error) {
      await db.exec('rollback')
      throw error
    }
  }
  const stored = () => query(`select v.quantity::text as value,v.reading_at as instant from meter_reading_values v
    join meter_reading_series s on s.company_id=v.company_id and s.id=v.series_id
    where s.company_id=$1 and s.source_ediel_message_id=$2 and s.external_metering_point_id=$3 and s.resolution='15'
    order by v.source_order`, [A, source, point])
  const expected = item.quantities.map(q => ({ value: q.value, instant: new Date(q.readingAt) }))
  return { p, message, source, project, permission, persist, stored, expected }
}

it('persists 96 quarters on the original active monthly Z14', async () => {
  const { message, project, permission, persist, stored, expected } = await monthly()
  const active = [{ status: 'active', report_frequency: 'M', inbound_z14_message_id: message, answers: 1 }]
  expect(await permission()).toEqual(active)
  expect(await project()).toMatchObject({ status: 'qualified' })
  await persist()
  expect(await stored()).toEqual(expected)
  expect(await permission()).toEqual(active)
})

it.each([
  { stop: '202612100000', revokedAt: undefined },
  { stop: undefined, revokedAt: '2026-12-09T23:00:00Z' },
])('stores the last eligible day once, locked on replay (network $stop, local $revokedAt)', async ({ stop, revokedAt }) => {
  const { p, source, project, persist, stored, expected } = await monthly(stop, revokedAt)
  expect(await project()).toMatchObject({ status: 'qualified' })
  for (let attempt = 0; attempt < 2; attempt++) {
    await persist()
    expect(await stored()).toEqual(expected)
    expect(await query(`select planned_response_type,persistence_status from ediel_ack_transaction_results
      where company_id=$1 and source_message_id=$2`, [A, source]))
      .toEqual([{ planned_response_type: 'positive_aperak', persistence_status: 'persisted' }])
    expect(await query(`select gridex_ediel_ack_replay.permission_site_locked_v1(company_id,id) locked
      from metering_permission_sites where company_id=$1 and metering_permission_id=$2`, [A, p.id])).toEqual([{ locked: true }])
    expect(await query(`select v.id from public.meter_reading_values_readable_v1 v
      join public.meter_reading_series s on s.company_id=v.company_id and s.id=v.series_id
      where s.company_id=$1 and s.source_ediel_message_id=$2`, [A, source])).toEqual([])
  }
})

it.each(['202612090000', '202612080000'])('refuses storage on or after the market end %s', async stop => {
  const { project, persist, stored } = await monthly(stop)
  expect(await project()).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_object_period_not_assigned' })
  // Even a direct attempt to submit the transaction as accepted must fail.
  await expect(persist()).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  expect(await stored()).toEqual([])
})

it.each(['2026-12-08T23:00:00Z', '2026-12-09T11:00:00Z'])('keeps a full or partial day after withdrawal at %s out of storage', async revokedAt => {
  const { project, persist, stored, source } = await monthly('202612100000', revokedAt)
  expect(await project()).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_permission_review' })
  await expect(persist()).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  expect(await stored()).toEqual([])
  expect(await query(`select status from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'
    and input_refs->>'edielMessageId'=$2`, [A, source])).toEqual([{ status: 'action_required' }])
})
