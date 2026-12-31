// ediel-rule: BRP-BORTFALL-FRIST
// ediel-defect: G2-BRP-BORTFALL
// ediel-defect: C2-Z09B
// BRP-bortfall: fristen kommer från regelregistret (tio vardagar, dock högst
// femton kalenderdagar, helgflytt enligt lag 1930:173), registreringen skapar
// en uppgift och bevakningen stänger eller larmar. Månadsspärren för Z09B får
// undantag för återställning och för Z09B efter mottagen Z04. Kör de riktiga
// SQL-funktionerna i PGlite; bara Supabase-transporten är ersatt.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as PGlite | null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args) } }))
vi.spyOn(console, 'warn').mockImplementation(() => undefined)

import { brpLossRestoreDeadline, registerBrpLoss, watchBrpLossDeadlines } from '@/lib/ediel/brpLoss'
import { evaluateRule, param, periodAt } from '@/lib/ediel/rules/registry'

const MIGRATION = '20261208710000_ediel_brp_loss_restoration_and_z09b_notice_exemptions.sql'
const db = () => { if (!port.db) throw Error('PGlite not initialized'); return port.db }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), actor = uid(10), outsider = uid(11)
const mpA = uid(21), mpB = uid(22)
const sha = 'c'.repeat(64)

async function rpc(name: string, args: Row) {
  const keys = Object.keys(args)
  if (!/^[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z0-9_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  await db().exec('SAVEPOINT port_rpc;SET ROLE service_role')
  try {
    const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')})`
    const values = keys.map((key) => args[key])
    if (name === 'gridex_brp_loss_watch_candidates_v1') {
      return { data: JSON.parse(JSON.stringify((await db().query<Row>(`SELECT * FROM ${call}`, values)).rows)) as Row[], error: null }
    }
    const result = await db().query<{ result: unknown }>(`SELECT ${call} result`, values)
    return { data: result.rows[0].result, error: null }
  } catch (error) {
    await db().exec('ROLLBACK TO SAVEPOINT port_rpc')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  } finally { await db().exec('RESET ROLE;RELEASE SAVEPOINT port_rpc') }
}


// Samma prövning som scripts/sql/tenant-isolation-invariants.sql (F-6 och F-8/F-10).
const F6_F8 = `
  SELECT c.relname || ':' || cmd AS breach FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  CROSS JOIN unnest(array['r','a','w','d']) AS cmd
  WHERE c.relname = ANY($1) AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive
    AND p.polcmd IN (cmd, '*') AND coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') LIKE '%company_id%')
  UNION ALL
  SELECT c.relname || ':' || i.relname FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class c ON c.oid = x.indrelid
  WHERE c.relname = ANY($1) AND x.indisunique AND NOT x.indisprimary AND pg_get_indexdef(x.indexrelid) NOT LIKE '%company_id%'
  ORDER BY 1`

const rows = async (sql: string, values: unknown[] = []) => (await db().query<Row>(sql, values)).rows

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;SET check_function_bodies=off;
    CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.metering_points(id uuid PRIMARY KEY,company_id uuid,customer_id uuid,site_id uuid,ediel_metering_point_id text);
    CREATE TABLE public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz);
    CREATE TABLE public.customer_supply_periods(id uuid PRIMARY KEY,company_id uuid,metering_point_id uuid,start_date date,market_start_at timestamptz,source_message_id uuid);
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_family text,message_code text,message_received_at timestamptz);
    CREATE SCHEMA gridex_ack_authority;
    CREATE TABLE gridex_ack_authority.source_correlations(ack_message_id uuid,source_message_id uuid,company_id uuid,environment text,
      source_payload_hash text,ack_family text,ack_outcome text,correlated_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE public.customer_operation_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL,customer_id uuid,site_id uuid,
      metering_point_id uuid,task_type text,status text,priority text,title text,description text,due_at timestamptz,resolved_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}',created_by uuid,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_user_id uuid,actor_type text NOT NULL,system_actor text,company_id uuid,
      entity_type text NOT NULL,entity_id text NOT NULL,action text NOT NULL,previous_status text,new_status text,metadata jsonb,
      CHECK (actor_user_id IS NOT NULL OR nullif(system_actor,'') IS NOT NULL));
    CREATE SCHEMA gridex_brp_changes;
    CREATE TABLE gridex_brp_changes.events(id uuid PRIMARY KEY,company_id uuid,environment text,metering_point_id uuid,effective_at timestamptz);
    CREATE TABLE gridex_brp_changes.origins(event_id uuid PRIMARY KEY,company_id uuid,message_id uuid,payload_hash text,reserved_at timestamptz);
    CREATE FUNCTION public.gridex_actor_has_company_permission(a uuid,c uuid,p text) RETURNS boolean LANGUAGE sql AS $$SELECT a='${actor}'::uuid$$;
    CREATE FUNCTION public.gridex_is_current_session_allowed() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
    CREATE FUNCTION public.gridex_user_is_platform_admin() RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
    CREATE FUNCTION public.gridex_user_company_ids() RETURNS SETOF uuid LANGUAGE sql AS $$SELECT current_setting('test.company')::uuid$$;
    INSERT INTO auth.users VALUES('${actor}'),('${outsider}');
    INSERT INTO public.companies VALUES('${companyA}'),('${companyB}');
    INSERT INTO public.metering_points VALUES('${mpA}','${companyA}',null,null,'735999999999999991'),('${mpB}','${companyB}',null,null,'735999999999999992');
    INSERT INTO public.company_memberships VALUES('${companyA}','${actor}','active',true,now()),('${companyA}','${outsider}','active',true,now());
    GRANT USAGE ON SCHEMA gridex_brp_changes TO service_role;`)
  // Den gamla funktionen som ersätts (namn efter 20260930211156).
  await db().exec(`CREATE FUNCTION gridex_brp_changes.context_before_supply_physical_scope_v1(c uuid,event uuid,actor uuid,notice boolean DEFAULT true) RETURNS jsonb LANGUAGE sql AS $$SELECT null::jsonb$$`)
  await db().exec(migration(MIGRATION))
  await db().exec(migration('20270120679363_brp_loss_restored_receipt_journaled_late.sql').replace(/^(BEGIN|COMMIT);$/gm, ''))
  await db().exec('SET check_function_bodies=on')
}, 30_000)
beforeEach(async () => { await db().exec('BEGIN') })
afterEach(async () => { await db().exec('ROLLBACK;RESET ROLE') })
afterAll(async () => { await port.db?.close(); port.db = null })

const registration = (over: Partial<Parameters<typeof registerBrpLoss>[0]> = {}) => ({
  companyId: companyA, actorUserId: actor, environment: 'test' as const, meteringPointId: mpA,
  notifiedAt: '2027-01-11T09:00:00+01:00', sourceReference: 'SYNTHETIC-NOTICE', sourceSha256: sha, ...over,
})

describe('BRP-BORTFALL-FRIST i regelregistret', () => {
  it('uttrycker fristen som parametrar med helgflytt, inte som literaler i koden', () => {
    expect(param('BRP-BORTFALL-FRIST', 'langd', '2027-01-11T09:00:00+01:00')).toBe(10)
    expect(param('BRP-BORTFALL-FRIST', 'enhet', '2027-01-11T09:00:00+01:00')).toBe('arbetsdagar')
    expect(param('BRP-BORTFALL-FRIST', 'takLangd', '2027-01-11T09:00:00+01:00')).toBe(15)
    expect(periodAt('BRP-BORTFALL-FRIST', '2027-01-11T09:00:00+01:00').lage).toBe('aktiv')
  })

  it('tio vardagar från dagen efter underrättelsen när taket inte slår till', () => {
    // Måndag 2027-01-11: tionde vardagen efter är måndag 2027-01-25, taket 2027-01-26.
    expect(brpLossRestoreDeadline('2027-01-11T09:00:00+01:00').dueAt).toBe('2027-01-25T22:59:59.999Z')
  })

  it('taket på femton kalenderdagar slår till över trettondedagen och flyttas inte vid helg', () => {
    // Fredag 2027-01-01: tio vardagar ger 2027-01-18; femton dagar ger lördag 2027-01-16.
    expect(brpLossRestoreDeadline('2027-01-01T08:00:00+01:00').dueAt).toBe('2027-01-16T22:59:59.999Z')
  })

  it('tidsresa 2026-12-31/2027-01-01: ingen frist före lagens ikraftträdande, frist från 2027-01-01', async () => {
    expect(() => brpLossRestoreDeadline('2026-12-31T23:59:00+01:00')).toThrow('ediel_rule_not_valid:BRP-BORTFALL-FRIST:2026-12-31')
    expect(brpLossRestoreDeadline('2027-01-01T00:00:00+01:00').dueAt).toBe('2027-01-16T22:59:59.999Z')
    await expect(registerBrpLoss(registration({ notifiedAt: '2026-12-31T12:00:00+01:00' }))).rejects.toThrow('ediel_rule_not_valid')
    expect(await rows('SELECT * FROM public.ediel_brp_loss_notices')).toEqual([])
  })

  it('pass om återställt i tid, fail efter fristen, annars pending', () => {
    const at = '2027-01-11T09:00:00+01:00'
    expect(evaluateRule('BRP-BORTFALL-FRIST', { aterstalldAt: '2027-01-25T20:00:00+01:00', kontrolleradAt: null }, at).utfall.status).toBe('pass')
    expect(evaluateRule('BRP-BORTFALL-FRIST', { aterstalldAt: '2027-01-26T00:00:00+01:00', kontrolleradAt: null }, at).utfall.status).toBe('fail')
    expect(evaluateRule('BRP-BORTFALL-FRIST', { aterstalldAt: null, kontrolleradAt: '2027-01-20T00:00:00+01:00' }, at).utfall.status).toBe('pending')
    expect(evaluateRule('BRP-BORTFALL-FRIST', { aterstalldAt: null, kontrolleradAt: '2027-01-26T00:00:00+01:00' }, at).utfall.status).toBe('fail')
  })
})

describe('registrering och bevakning', () => {
  it('har restriktivt bolagsskydd för alla kommandon och bolagsscopade unika nycklar (F-6, F-8/F-10)', async () => {
    expect(await rows(F6_F8, [['ediel_brp_loss_notices']])).toEqual([])
  })

  it('klassar bortfallstabellen som tenant (F-6)', async () => {
    expect(await rows('SELECT table_name, kind FROM public.platform_table_classification')).toEqual([{ table_name: 'ediel_brp_loss_notices', kind: 'tenant' }])
  })

  it('registrerar bortfallet med regelns frist och skapar en uppgift med fristen, idempotent', async () => {
    const first = await registerBrpLoss(registration())
    expect(first.status).toBe('registered')
    const again = await registerBrpLoss(registration())
    expect(again).toMatchObject({ status: 'existing', lossId: first.lossId })
    const [loss] = await rows('SELECT status,restore_due_at,rule_id,period_mode FROM public.ediel_brp_loss_notices')
    expect(loss).toMatchObject({ status: 'open', rule_id: 'BRP-BORTFALL-FRIST', period_mode: 'aktiv' })
    expect((loss.restore_due_at as Date).toISOString()).toBe('2027-01-25T22:59:59.999Z')
    const tasks = await rows(`SELECT task_type,status,due_at,metering_point_id,metadata FROM public.customer_operation_tasks`)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ task_type: 'ediel_brp_loss_restore', status: 'open', metering_point_id: mpA })
    expect((tasks[0].due_at as Date).toISOString()).toBe('2027-01-25T22:59:59.999Z')
    expect((tasks[0].metadata as Row).sourceId).toBe(first.lossId)
  })

  it('nekar aktör utan behörighet och anläggning i ett annat bolag', async () => {
    await expect(registerBrpLoss(registration({ actorUserId: outsider }))).rejects.toThrow('brp_loss_actor_forbidden')
    await expect(registerBrpLoss(registration({ meteringPointId: mpB }))).rejects.toThrow('brp_loss_metering_point_not_in_company')
    await expect(registerBrpLoss(registration({ companyId: companyB, meteringPointId: mpB }))).rejects.toThrow('brp_loss_actor_forbidden')
  })

  it('RLS: bolaget läser bara sina egna bortfall', async () => {
    await registerBrpLoss(registration())
    await db().exec(`SET test.company='${companyA}';SET ROLE authenticated`)
    expect(await rows('SELECT id FROM public.ediel_brp_loss_notices')).toHaveLength(1)
    await db().exec(`RESET ROLE;SET test.company='${companyB}';SET ROLE authenticated`)
    expect(await rows('SELECT id FROM public.ediel_brp_loss_notices')).toHaveLength(0)
    await db().exec('RESET ROLE')
  })

  // Återställande Z09B för anläggningen: händelse, reservation och utgående meddelande.
  const restoringZ09b = async (n: number, reservedAt: string) => {
    await db().exec(`INSERT INTO gridex_brp_changes.events VALUES('${uid(n)}','${companyA}','test','${mpA}','2027-01-20T00:00:00+01:00');
      INSERT INTO public.ediel_messages VALUES('${uid(n + 1)}','${companyA}','test','outbound','PRODAT','Z09',null);
      INSERT INTO gridex_brp_changes.origins VALUES('${uid(n)}','${companyA}','${uid(n + 1)}','${'d'.repeat(64)}','${reservedAt}')`)
    return { eventId: uid(n), messageId: uid(n + 1) }
  }
  // Kvittens från nätägaren (CONTRL/APERAK) korrelerad till exakt det utgående meddelandet.
  const ack = async (n: number, source: string, family: 'CONTRL' | 'APERAK', outcome: 'positive' | 'negative', receivedAt: string) => {
    await db().exec(`INSERT INTO public.ediel_messages VALUES('${uid(n)}','${companyA}','test','inbound','${family}','${family}','${receivedAt}');
      INSERT INTO gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,source_payload_hash,ack_family,ack_outcome)
        VALUES('${uid(n)}','${source}','${companyA}','test','${'d'.repeat(64)}','${family}','${outcome}')`)
  }

  it('endast reserverad Z09B utan mottagningsbevis förblir öppen', async () => {
    const { lossId } = await registerBrpLoss(registration())
    await restoringZ09b(30, '2027-01-19T10:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-19T12:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
    expect((await rows('SELECT status FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0].status).toBe('open')
    expect((await rows(`SELECT status FROM public.customer_operation_tasks WHERE task_type='ediel_brp_loss_restore'`))[0].status).toBe('open')
  })

  it('levererad men negativ kvittens räknas inte som mottagen och förblir öppen', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { messageId } = await restoringZ09b(30, '2027-01-19T10:00:00+01:00')
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-19T10:05:00+01:00')
    await ack(41, messageId, 'APERAK', 'negative', '2027-01-19T11:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-19T12:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
    expect((await rows('SELECT status FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0].status).toBe('open')
  })

  it('mottagen i tid: återställd från dagen efter mottagandet (svensk tid) och uppgiften stängs', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { eventId, messageId } = await restoringZ09b(30, '2027-01-18T23:00:00+01:00')
    // 00:30 svensk tid den 19:e är fortfarande den 18:e i UTC; återställt gäller från den 20:e.
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-19T00:30:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-19T12:00:00+01:00' })).toEqual({ restored: 1, overdue: 0, failed: 0 })
    const [loss] = await rows('SELECT status,restored_event_id,restored_at,restored_effective_from::text eff FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId])
    expect(loss).toMatchObject({ status: 'restored', restored_event_id: eventId, eff: '2027-01-20' })
    expect((loss.restored_at as Date).toISOString()).toBe('2027-01-18T23:30:00.000Z')
    expect(await rows('SELECT company_id,action,new_status,system_actor FROM public.audit_logs WHERE entity_id=$1', [lossId]))
      .toEqual([{ company_id: companyA, action: 'ediel_brp_loss_restored', new_status: 'restored', system_actor: 'ediel_brp_loss_watch' }])
    expect((await rows(`SELECT status FROM public.customer_operation_tasks WHERE task_type='ediel_brp_loss_restore'`))[0].status).toBe('done')
  })

  it('mottagen efter fristen: överskriden, inte återställd', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { messageId } = await restoringZ09b(30, '2027-01-25T20:00:00+01:00')
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-26T08:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T09:00:00+01:00' })).toEqual({ restored: 0, overdue: 1, failed: 0 })
    expect((await rows('SELECT status,restored_effective_from FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0])
      .toEqual({ status: 'overdue', restored_effective_from: null })
  })

  it('databasen nekar återställning utan mottagningsbevis eller med annan tid än beviset', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { eventId, messageId } = await restoringZ09b(30, '2027-01-19T10:00:00+01:00')
    const record = (restoredAt: string) => rows(`SELECT public.gridex_record_brp_loss_outcome_v1($1,$2,'restored','2027-01-19T12:00:00+01:00',$3,$4,$5) r`,
      [companyA, lossId, restoredAt, eventId, 'e'.repeat(64)])
    await db().exec('SAVEPOINT s')
    await expect(record('2027-01-19T10:00:00+01:00')).rejects.toThrow('brp_loss_restoration_receipt_required')
    await db().exec('ROLLBACK TO SAVEPOINT s')
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-19T10:05:00+01:00')
    await db().exec('SAVEPOINT s')
    await expect(record('2027-01-19T10:00:00+01:00')).rejects.toThrow('brp_loss_restoration_receipt_required')
    await db().exec('ROLLBACK TO SAVEPOINT s')
    expect((await record('2027-01-19T10:05:00+01:00'))[0].r).toBe('updated')
  })

  it('PROD-113: kvittens mottagen i tid men sparad efter fristen rättar ett försenat bortfall en gång', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { messageId } = await restoringZ09b(30, '2027-01-25T20:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T09:00:00+01:00' })).toEqual({ restored: 0, overdue: 1, failed: 0 })
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-25T21:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T10:00:00+01:00' })).toEqual({ restored: 1, overdue: 0, failed: 0 })
    expect((await rows('SELECT status,restored_effective_from::text eff FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0]).toEqual({ status: 'restored', eff: '2027-01-26' })
    expect(await rows(`SELECT DISTINCT status FROM public.customer_operation_tasks`)).toEqual([{ status: 'done' }])
    expect((await rows(`SELECT previous_status FROM public.audit_logs WHERE entity_id=$1 AND new_status='restored'`, [lossId]))[0].previous_status).toBe('overdue')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T11:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
  })
  it('PROD-113: en kvittens mottagen efter fristen ändrar inte ett försenat bortfall', async () => {
    const { lossId } = await registerBrpLoss(registration())
    const { messageId } = await restoringZ09b(30, '2027-01-25T20:00:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T09:00:00+01:00' })).toEqual({ restored: 0, overdue: 1, failed: 0 })
    await ack(40, messageId, 'CONTRL', 'positive', '2027-01-26T09:30:00+01:00')
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T10:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
    expect((await rows('SELECT status FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0].status).toBe('overdue')
  })

  it('väntar inom fristen och larmar efter fristen utan återställning', async () => {
    const { lossId } = await registerBrpLoss(registration())
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-25T23:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-26T00:00:01+01:00' })).toEqual({ restored: 0, overdue: 1, failed: 0 })
    expect((await rows('SELECT status FROM public.ediel_brp_loss_notices WHERE id=$1', [lossId]))[0].status).toBe('overdue')
    expect(await rows('SELECT company_id,action,new_status FROM public.audit_logs WHERE entity_id=$1', [lossId]))
      .toEqual([{ company_id: companyA, action: 'ediel_brp_loss_overdue', new_status: 'overdue' }])
    expect(await rows(`SELECT task_type FROM public.customer_operation_tasks ORDER BY task_type`)).toEqual([
      { task_type: 'ediel_brp_loss_overdue' }, { task_type: 'ediel_brp_loss_restore' }])
    expect(await watchBrpLossDeadlines({ checkedAt: '2027-01-27T00:00:00+01:00' })).toEqual({ restored: 0, overdue: 0, failed: 0 })
  })
})

describe('C2-Z09B: undantag från månadsspärren', () => {
  const exemption = async (over: { company?: string; mp?: string; period?: string | null; source?: string | null; effective: string; at?: string }) =>
    (await rows(`SELECT gridex_brp_changes.notice_exemption_v1($1,'test',$2,$3,$4,$5,$6) r`,
      [over.company ?? companyA, over.mp ?? mpA, over.period ?? null, over.source ?? null, over.effective, over.at ?? '2027-01-15T12:00:00+01:00']))[0].r

  it('återställning efter registrerat bortfall är undantagen bara inom fristen och i samma bolag', async () => {
    await registerBrpLoss(registration())
    expect(await exemption({ effective: '2027-01-16T00:00:00+01:00' })).toBe('brp_loss_restoration')
    expect(await exemption({ company: companyB, effective: '2027-01-16T00:00:00+01:00' })).toBeNull()
    expect(await exemption({ effective: '2027-01-01T00:00:00+01:00' })).toBeNull()
    expect(await exemption({ effective: '2027-01-27T00:00:00+01:00', at: '2027-01-25T23:59:00+01:00' })).toBe('brp_loss_restoration')
    expect(await exemption({ effective: '2027-01-27T00:00:00+01:00', at: '2027-01-26T00:00:01+01:00' })).toBeNull()
  })

  it('Z09B efter mottagen Z04 med samma startdatum är undantagen; annan källa eller annat datum är det inte', async () => {
    await db().exec(`INSERT INTO public.ediel_messages VALUES('${uid(40)}','${companyA}','test','inbound','PRODAT','Z04','2027-01-20T08:00:00+01:00'),
        ('${uid(41)}','${companyA}','test','outbound','PRODAT','Z03','2027-01-20T08:00:00+01:00'),('${uid(42)}','${companyB}','test','inbound','PRODAT','Z04','2027-01-20T08:00:00+01:00');
      INSERT INTO public.customer_supply_periods VALUES('${uid(50)}','${companyA}','${mpA}','2027-02-15',null,'${uid(40)}')`)
    expect(await exemption({ period: uid(50), source: uid(40), effective: '2027-02-15T00:00:00+01:00' })).toBe('late_z04_same_start')
    expect(await exemption({ period: uid(50), source: uid(40), effective: '2027-03-01T00:00:00+01:00' })).toBeNull()
    expect(await exemption({ period: uid(50), source: uid(41), effective: '2027-02-15T00:00:00+01:00' })).toBeNull()
    expect(await exemption({ period: uid(50), source: uid(42), effective: '2027-02-15T00:00:00+01:00' })).toBeNull()
  })

  it('Z04 som kom i tid (före månadsgränsen) eller prövning före 2027-01-01 hålls av månadsspärren', async () => {
    await db().exec(`INSERT INTO public.ediel_messages VALUES('${uid(43)}','${companyA}','test','inbound','PRODAT','Z04','2027-01-10T08:00:00+01:00'),
        ('${uid(44)}','${companyA}','test','inbound','PRODAT','Z04',null),('${uid(45)}','${companyA}','test','inbound','PRODAT','Z04','2026-12-20T08:00:00+01:00');
      INSERT INTO public.customer_supply_periods VALUES('${uid(51)}','${companyA}','${mpA}','2027-02-15',null,'${uid(43)}'),
        ('${uid(52)}','${companyA}','${mpA}','2027-02-15',null,'${uid(44)}'),('${uid(53)}','${companyA}','${mpA}','2027-01-15',null,'${uid(45)}')`)
    // Z04 mottagen 2027-01-10, gränsen är 2027-01-15 00:00: i tid, inget undantag.
    expect(await exemption({ period: uid(51), source: uid(43), effective: '2027-02-15T00:00:00+01:00' })).toBeNull()
    // Saknad mottagningstid: inget undantag.
    expect(await exemption({ period: uid(52), source: uid(44), effective: '2027-02-15T00:00:00+01:00' })).toBeNull()
    // Sen Z04 men prövning före 2027-01-01: inget undantag.
    expect(await exemption({ period: uid(53), source: uid(45), effective: '2027-01-15T00:00:00+01:00', at: '2026-12-28T12:00:00+01:00' })).toBeNull()
    expect(await exemption({ period: uid(53), source: uid(45), effective: '2027-01-15T00:00:00+01:00', at: '2027-01-02T12:00:00+01:00' })).toBe('late_z04_same_start')
  })

  it('ersätter månadsspärren med samma kropp som 20260930200545, utökad bara med undantaget', () => {
    const original = migration('20260930200545_ediel_brp_change_source_origination.sql')
    const ersatt = migration(MIGRATION)
    const kropp = (sql: string, start: string) => { const i = sql.indexOf(start); return sql.slice(i, sql.indexOf('END$$;', i) + 6) }
    const gammal = kropp(original, 'CREATE FUNCTION gridex_brp_changes.context_v1(')
    const ny = kropp(ersatt, 'CREATE OR REPLACE FUNCTION gridex_brp_changes.context_before_supply_physical_scope_v1(')
    const undantag = "\n  AND gridex_brp_changes.notice_exemption_v1(c,e.environment,e.metering_point_id,e.supply_period_id,e.supply_source_message_id,e.effective_at,now()) IS NULL THEN"
    expect(ny.replace(undantag, ' THEN').replace('CREATE OR REPLACE FUNCTION gridex_brp_changes.context_before_supply_physical_scope_v1(', 'CREATE FUNCTION gridex_brp_changes.context_v1(')).toBe(gammal)
    expect(ersatt).not.toMatch(/ALTER FUNCTION|DROP FUNCTION/)
  })
})
