// r4456: 4.2. Pre-fix diagnostics, isolated PGlite only. No transport.
// Canonical functions, dispatch tables and parser. Public rows and permission,
// tenant and mailbox lookups are fixtures. Both packs are current by construction
// to isolate the profile gates from the calendar and pack activation.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { functionDdl, tableDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const companyId = '46000000-0000-4000-8000-000000000001'
const actorUserId = '46000000-0000-4000-8000-000000000002'
const messageId = '46000000-0000-4000-8000-000000000003'
const attemptId = '46000000-0000-4000-8000-000000000004'
const routeId = '46000000-0000-4000-8000-000000000005'
const versions = [
  { guide: '26.A', revision: '3', wire: 'E2SE6A' },
  { guide: '27.A', revision: '1', wire: 'E2SE7A' },
]

beforeAll(async () => {
  const functions = [
    'gridex_utilts_binding.wire_tokens_v1',
    'gridex_received_sources.wire_tokens_bounded_v1',
    'gridex_received_sources.closure_wire_tokens_v1',
    'gridex_outbound_dispatch.scope_v1',
    'gridex_outbound_dispatch.readset_v1',
    'gridex_outbound_dispatch.mutate_before_observed_clock_v1',
  ]
  await db.exec(`
    -- PGlite lacks the LATIN1 converter. This overload accepts ASCII fixtures only.
    create function pg_catalog.convert_to(payload text, encoding text) returns bytea language plpgsql strict immutable as $$
    begin
      if length(payload) <> octet_length(payload) or encoding not in ('UTF8','LATIN1') then
        raise exception 'probe_requires_ascii';
      end if;
      return pg_catalog.convert_to(payload,'UTF8'::name);
    end $$;
    create schema gridex_received_sources;
    create schema gridex_utilts_binding;
    create schema gridex_outbound_dispatch;
    create schema gridex_ediel_transport;
    ${['attempts','events','reservations','originals','witnesses','epoch']
      .map(name => tableDdl('gridex_outbound_dispatch.' + name)).join('\n')}
    create function gridex_ediel_transport.dsn_sending_mailbox_v1(uuid,text,text) returns uuid language sql as $$ select null::uuid $$;
    create function public.gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$ select true $$;
    create function public.canonical_tenant_operation_decision(uuid,text) returns table(allowed boolean) language sql as $$ select true $$;
    create table public.user_profiles as select '${actorUserId}'::uuid id, 'active'::text user_status;
    create table public.company_memberships as select '${companyId}'::uuid company_id, '${actorUserId}'::uuid user_id,
      'active'::text status, true is_active, now() accepted_at;
    create table public.ediel_rule_packs(id int,status text,valid_from date,valid_to date,family text,guide_version text,guide_revision text,source_hash text);
    create table public.ediel_message_profiles(id int,profile_key text,is_enabled boolean,rule_pack_id int);
    create table public.ediel_messages(id uuid,company_id uuid,environment text,direction text,message_standard text,
      message_family text,message_code text,raw_payload text,immutable_payload_hash text,immutable_rendered_at timestamptz,
      rule_profile_key text,rule_profile_version_id int,canonical_rule_pack_id int,rule_profile_version text,rule_pack_checksum text,
      communication_route_id uuid,receiver_email text,sender_ediel_id text,receiver_ediel_id text,metering_point_id uuid,site_id uuid);
    ${functions.map(name => functionDdl(name)).join('\n')}
  `)
}, 30_000)
afterAll(async () => { await db.close() })

async function seed(version: typeof versions[number], subtype: 'H' | 'LK', profileOnly = false) {
  const { guide, revision, wire } = version
  const key = `PRODAT:Z08:${subtype}:${guide}:r${revision}`
  const parts = [
    'UNB+UNOC:3+99033:ZZ+99044:ZZ+270410:1200+PROBE++23-DDQ-PRODAT++++1',
    `UNH+P1+PRODAT:D:97A:UN:${wire}`, 'BGM+Z08+PROBE+9+AB',
    'NAD+FR+99033:160:SVK', 'NAD+DO+99044:160:SVK', 'LIN+1++735999000000000071:::9',
    'CCI++Z13', subtype === 'H' ? 'CAV+Z25' : 'CAV+Z23', 'UNT+8+P1', 'UNZ+1+PROBE', '',
  ]
  // A missing BGM leaves only the profile as evidence for conservative inclusion.
  if (profileOnly) parts.splice(2, 1)
  const raw = parts.join("'")
  const hash = createHash('sha256').update(raw).digest('hex')
  await db.exec(`truncate public.ediel_messages, public.ediel_rule_packs, public.ediel_message_profiles,
    gridex_outbound_dispatch.originals, gridex_outbound_dispatch.attempts,
    gridex_outbound_dispatch.reservations, gridex_outbound_dispatch.events;`)
  await db.query("insert into public.ediel_rule_packs values(1,'active',current_date-2,null,'PRODAT',$1,$2,'test')", [guide, revision])
  await db.query('insert into public.ediel_message_profiles values(1,$1,true,1)', [key])
  await db.query(`insert into public.ediel_messages values($1,$2,'test','outbound','edifact','PRODAT',$3,$4,$5,now(),
    $6,1,1,$7,'test',$8,'to@example.invalid','99033','99044',null,null)`,
  [messageId, companyId, profileOnly ? null : 'Z08', raw, hash, key, `${guide}:r${revision}`, routeId])
  return {
    companyId, actorUserId, messageId, attemptId, action: 'prepare', environment: 'test', owner: { kind: 'direct' },
    binding: { originalHash: hash, routeId, to: 'to@example.invalid', from: 'from@example.invalid', encoding: 'latin1',
      mimeMode: 'test', payloadBase64: Buffer.from(raw, 'latin1').toString('base64'), payloadHash: hash, payloadLength: raw.length },
  }
}

// A green probe records the observed discrepancy. After the fix both versions
// should return the same expected result and the negative branches can go.
for (const subtype of ['H', 'LK'] as const) {
  const expected = subtype === 'H'
    ? { scoped: true, proceed: true, kind: 'prepared' }
    : { scoped: false, unscopedReason: 'canonical_lk_exemption' }
  it.each(versions)(`$guide Z08${subtype} should ${subtype === 'H' ? 'prepare' : 'remain exempt'}`, async version => {
    const input = await seed(version, subtype)
    const result = db.query<{ receipt: unknown }>('select gridex_outbound_dispatch.mutate_before_observed_clock_v1($1) as receipt', [JSON.stringify(input)])
    if (version.guide === '27.A') {
      await expect(result).rejects.toMatchObject({ code: '23514', message: 'outbound_dispatch_sealed_original_unavailable' })
    } else {
      expect((await result).rows[0].receipt).toMatchObject(expected)
    }
  })
}

for (const profileOnly of [false, true]) {
  const expected = { complete: false, originalCount: 1, gaps: [{ messageId, reason: 'uninstrumented_original' }] }
  it.each(versions)(`$guide readset should include one Z08H via ${profileOnly ? 'profile alone' : 'code and BGM'}`, async version => {
    await seed(version, 'H', profileOnly)
    const result = await db.query<{ receipt: unknown }>(`select gridex_outbound_dispatch.readset_v1($1,'test',$2,'{}') as receipt`, [companyId, actorUserId])
    const observed = profileOnly && version.guide === '27.A'
      ? { complete: false, originalCount: 0, originals: [], gaps: [] }
      : expected
    expect(result.rows[0].receipt).toMatchObject(observed)
  })
}
