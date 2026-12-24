// Gemensam PGlite-rigg för S-läget (R44.3 rad 128, 145–150, 298). Laddar
// energidelningsregistret och platform_table_classification ur supabase/schema.sql
// och S-lägets framåtmigreringar. Bara plattformens behörighetsfunktioner, auth.uid()
// och databasklockan är ersatta av testtabeller/inställningar.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export type Row = Record<string, unknown>
// Regelregistrets SQL-utgåva (gridex_ediel_rules.param), som S-läget läser PRODAT-versionen ur.
export const RULE_EDITION_MIGRATIONS = [
  '20261208610000_ediel_rule_editions.sql', '20261208610100_ediel_rule_edition_publish.sql',
  '20261208710100_ediel_rule_edition_brp_bortfall.sql', '20261208729000_ediel_rule_edition_s3_kundinfo.sql',
  '20261210610000_ediel_rule_edition_s6_regelregister.sql', '20261212590000_ediel_rule_edition_s7_s13_faltkatalog.sql',
  '20261213290000_ediel_rule_edition_s8_s10_rest.sql', '20261213700000_ediel_rule_edition_regelmatris_v57.sql',
  '20261216000710_ediel_aggregate_sign.sql', '20261221200001_ediel_rule_edition_t26_anchor.sql',
  '20261223700300_ediel_rule_edition_z13s_repeat.sql', '20261226410000_ediel_rule_edition_agt_retest_window.sql',
].map(name => `supabase/migrations/${name}`)
/** Bara regelutgåvan ur en migrering som också innehåller annat. */
export function ruleEditionBlock(sql: string) {
  const block = /^-- BEGIN EDIEL RULE EDITION [\s\S]*?^-- END EDIEL RULE EDITION$/m.exec(sql)
  if (!block) throw Error('rule edition block')
  return block[0]
}
export const SMODE_MIGRATIONS = [
  'supabase/migrations/20261222100000_ediel_smode_request_ledger.sql',
  'supabase/migrations/20261222100100_ediel_smode_responses.sql',
  'supabase/migrations/20261222100200_ediel_smode_outbox_handoff.sql',
  'supabase/migrations/20261222100300_ediel_smode_z18s_outbox_handoff.sql',
  'supabase/migrations/20261222100400_ediel_smode_retroactive_decision.sql',
  'supabase/migrations/20261222100500_ediel_smode_inbound_review.sql',
  'supabase/migrations/20261223700000_ediel_smode_claim_binding.sql',
  'supabase/migrations/20261223700100_ediel_smode_retention.sql',
  'supabase/migrations/20261223700200_ediel_smode_repeat_scope.sql',
  'supabase/migrations/20261223700400_ediel_smode_s07_single_decision.sql',
] as const

const schema = readFileSync('supabase/schema.sql', 'utf8')
function slice(start: string, end: string) {
  const from = schema.indexOf(start)
  const to = schema.indexOf(end, from)
  if (from < 0 || to < 0) throw Error(start)
  return schema.slice(from, to + end.length)
}

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const companyA = uid(1), companyB = uid(2)
export const operatorA = uid(11), operatorB = uid(12), outsider = uid(13), platformAdmin = uid(14)
export const customerA = uid(21), customerB = uid(22)
export const caseA = uid(31), caseB = uid(32)
export const pointA = '735999999999999001', pointA2 = '735999999999999002', pointB = '735999999999999003'

export async function createSmodeDb(migrations: readonly string[] = SMODE_MIGRATIONS) {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO service_role, authenticated;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE public.test_permissions (user_id uuid, company_id uuid, permission text);
    CREATE TABLE public.test_platform_admins (user_id uuid PRIMARY KEY);
    GRANT SELECT ON public.test_permissions, public.test_platform_admins TO authenticated;
    CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = p_actor_user_id AND t.company_id = p_company_id AND t.permission = p_permission) $$;
    CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = auth.uid() AND t.company_id = p_company_id) $$;
    CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_platform_admins WHERE user_id = p_user_id) $$;
  `)
  await db.exec(slice('CREATE TABLE public.platform_table_classification (', '\n);'))
  if (!schema.includes('ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY (table_name);')) throw Error('classification pkey')
  await db.exec('ALTER TABLE public.platform_table_classification ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY (table_name)')
  await db.exec(slice('CREATE TABLE public.energy_sharing_cases (', '\n);'))
  await db.exec(slice('CREATE TABLE public.energy_sharing_case_points (', '\n);'))
  for (const constraint of ['energy_sharing_cases_company_id_key UNIQUE (company_id, id);',
    'energy_sharing_case_points_case_fkey FOREIGN KEY (company_id, case_id) REFERENCES public.energy_sharing_cases(company_id, id) ON DELETE CASCADE;']) {
    if (!schema.includes('ADD CONSTRAINT ' + constraint)) throw Error(constraint)
    await db.exec(`ALTER TABLE public.${constraint.startsWith('energy_sharing_cases') ? 'energy_sharing_cases' : 'energy_sharing_case_points'} ADD CONSTRAINT ${constraint}`)
  }
  await db.exec(slice('CREATE TABLE public.ediel_messages (', '\n);'))
  await db.exec(slice('CREATE TABLE public.ediel_outbox (', '\n);'))
  for (const [table, key] of [['ediel_messages', 'ediel_messages_pkey'], ['ediel_outbox', 'ediel_outbox_pkey']]) {
    if (!schema.includes(`ADD CONSTRAINT ${key} PRIMARY KEY (id);`)) throw Error(key)
    await db.exec(`ALTER TABLE public.${table} ADD CONSTRAINT ${key} PRIMARY KEY (id)`)
  }
  // V-flödets tillstånd och mätpunkter (21-dagarsregeln räknar alla utgående Z13).
  await db.exec(slice('CREATE FUNCTION public.gridex_normalize_metering_point_id(p_value text)', '\n$$;'))
  await db.exec(slice('CREATE TABLE public.metering_points (', '\n);'))
  await db.exec(slice('CREATE TABLE public.metering_permissions (', '\n);'))
  const pointKey = 'CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points USING btree (company_id, id);'
  if (!schema.includes(pointKey)) throw Error('metering_points_company_id_id_uidx')
  await db.exec(pointKey)
  // Gallringens mål: lagringsbeslutens gravstenar (ur schema.sql) och revisionsloggen. Den riktiga
  // audit_logs fyller aktörs-/korrelationsfälten i en trigger; här bara kolumnerna gallringen skriver.
  await db.exec('CREATE SCHEMA gridex_ediel_retention')
  await db.exec(slice('CREATE TABLE gridex_ediel_retention.blob_tombstones (', '\n);'))
  // Tabellen ägs av retentionsrollen, som i databasen; 20261223700100 skapar triggern som den.
  await db.exec(`DO $r$ BEGIN CREATE ROLE gridex_ediel_retention_owner; EXCEPTION WHEN duplicate_object THEN NULL; END $r$;
    GRANT USAGE ON SCHEMA gridex_ediel_retention, public TO gridex_ediel_retention_owner;
    ALTER TABLE gridex_ediel_retention.blob_tombstones OWNER TO gridex_ediel_retention_owner`)
  await db.exec(`CREATE TABLE public.audit_logs (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid, actor_user_id uuid,
    entity_type text NOT NULL, entity_id text NOT NULL, action text NOT NULL, new_values jsonb, metadata jsonb, created_at timestamptz DEFAULT now() NOT NULL)`)
  const lockIndex = 'CREATE UNIQUE INDEX ediel_outbox_lock_key_uidx ON public.ediel_outbox USING btree (lock_key);'
  if (!schema.includes(lockIndex)) throw Error('ediel_outbox_lock_key_uidx')
  await db.exec(lockIndex)
  // Sak.S07-prövningarna (regelprövningar) som S-beslutet avgör (20261223700400).
  for (const path of [...RULE_EDITION_MIGRATIONS, 'supabase/migrations/20261223200100_ediel_rule_reviews.sql', ...migrations]) {
    await db.exec(readFileSync(path, 'utf8'))
  }
  // Endast klockan byts: testerna styr serverns tid via en inställning.
  await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_now_v1() RETURNS timestamptz
    LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT pg_catalog.current_setting('test.now')::timestamptz $$`)
  await db.query(`INSERT INTO public.companies VALUES ($1),($2)`, [companyA, companyB])
  await db.query(`INSERT INTO public.customers VALUES ($1,$2),($3,$4)`, [customerA, companyA, customerB, companyB])
  await db.query(`INSERT INTO public.test_permissions VALUES ($1,$2,'ediel.energy_sharing.manage'),($3,$4,'ediel.energy_sharing.manage')`,
    [operatorA, companyA, operatorB, companyB])
  await db.query(`INSERT INTO public.test_platform_admins VALUES ($1)`, [platformAdmin])
  return db
}

export async function seedCases(db: PGlite) {
  await db.query(`INSERT INTO public.energy_sharing_cases (id, company_id, customer_id, metering_point_id, status, notified_at, confirmed_at, created_by)
    VALUES ($1,$2,$3,$4,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$5),
           ($6,$7,$8,$9,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$10)`,
  [caseA, companyA, customerA, pointA, operatorA, caseB, companyB, customerB, pointB, operatorB])
  await db.query(`INSERT INTO public.energy_sharing_case_points (company_id, case_id, metering_point_id, point_type, share, valid_from, created_by)
    VALUES ($1,$2,$3,'inmatning',1,'2027-01-20',$4)`, [companyA, caseA, pointA2, operatorA])
}

// PGlite har en enda anslutning. Samtidiga anrop (Promise.all) körs därför som
// serialiserade transaktioner, som i en databas där låset gör att den ena väntar in den andra.
let queue: Promise<unknown> = Promise.resolve()
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

/** Kör som service_role vid en given servertid (UTC-instant). */
export function at<T = Row>(db: PGlite, now: string, sql: string, params: unknown[] = []): Promise<T> {
  return serial(async () => {
    await db.exec(`BEGIN; SET LOCAL ROLE service_role; SELECT set_config('test.now', '${new Date(now).toISOString()}', true)`)
    try {
      const { rows } = await db.query<{ result: T }>(sql, params)
      await db.exec('COMMIT')
      return rows[0]?.result as T
    } catch (error) {
      await db.exec('ROLLBACK')
      throw error
    }
  })
}

export const evidence = (dgi: string, effectiveFrom = '2027-04-01', edition: 'P26' | 'P27' = 'P27') => ({
  dgiEdielId: dgi, dgiRoleVerificationRef: 'syntetisk-dgi-verifiering', legalAuthorityDecisionRef: 'syntetiskt-rattsligt-beslut',
  processAuthorityDecisionRef: 'syntetiskt-processbeslut', capabilityOwnerRegisterRef: 'syntetiskt-formageregister-v1',
  individualTestResultRef: 'syntetiskt-individuellt-prov', effectiveFrom, role: 'DGI', purpose: 'energy_sharing',
  quarterMeteringRef: 'syntetisk-kvartsmatning', testedFamilies: ['PRODAT', 'APERAK'], testedMessages: ['Z13', 'Z14', 'Z15', 'Z18'], edition,
  testedAssociationCode: edition === 'P27' ? 'E2SE7A' : 'E2SE6A',
}) as Record<string, unknown>

export const activate = (db: PGlite, company: string, dgi: string, now = '2027-03-01T10:00:00Z', body = evidence(dgi)) =>
  at(db, now, `SELECT to_jsonb(public.gridex_ediel_smode_record_activation_v1($1,$2,'test',$3)) result`,
    [company, platformAdmin, JSON.stringify(body)])

export const prepare = (db: PGlite, now: string, fields: Record<string, string>, company = companyA, actor = operatorA, caseId = caseA) =>
  at(db, now, `SELECT public.gridex_ediel_smode_prepare_z13s_v1($1,$2,'test',$3,$4) result`, [company, actor, caseId, JSON.stringify(fields)])

/** Syntetisk tråd för en Z13S-post (samma fält som posten; reservationen jämför dem i SQL). */
export function z13sWire(r: Row, patch: Partial<Record<'principal' | 'counterpart' | 'reference' | 'start' | 'reason', string>> = {}) {
  return [`UNA:+.? 'UNB+UNOC:3+${r.principal}:ZZ+${r.counterpart}:ZZ+270402:1000+UNB1++23-DGI-PRODAT++1++1'UNH+1+PRODAT:D:97A:UN:E2SE7A'BGM+Z13+DOC+9+AB`,
    `NAD+FR+${patch.principal ?? r.principal}:160:SVK+++++++SE`, `NAD+DO+${patch.counterpart ?? r.counterpart}:160:SVK+++++++SE`, 'LIN+1',
    `DTM+90:${patch.start ?? r.requested_start}:203`, 'CCI++Z13', `CAV+${patch.reason ?? 'S19'}`, `RFF+LI:${patch.reference ?? r.reference}`,
    'NAD+UD+5560360793:SE1:260++Kund AB+++++SE', 'UNT+10+1', 'UNZ+1+UNB1'].join("'") + "'"
}

/** Syntetisk tråd för ett Z18S-avslut (relationens fält). */
export function z18sWire(rel: Row, request: Row, patch: Partial<Record<'point' | 'reference' | 'end', string>> = {}) {
  return [`UNA:+.? 'UNH+1+PRODAT:D:97A:UN:E2SE7A'BGM+Z18+DOC+9+AB`, `NAD+FR+${request.principal}:160:SVK+++++++SE`,
    `NAD+DO+${request.counterpart}:160:SVK+++++++SE`, `LIN+1++${patch.point ?? rel.metering_point_id}:::9`, `DTM+164:${patch.end ?? rel.end_time}:203`,
    'CCI++Z13', 'CAV+S19', 'CCI++Z25', `CAV+${rel.end_reason}`, `RFF+LI:${patch.reference ?? rel.end_reference}`, `RFF+Z05:${rel.grid_area}`,
    `RFF+Z09:${rel.permission_ref}`, 'UNT+14+1'].join("'") + "'"
}

/** Förberett utgående PRODAT-meddelande. Med requestId/relationId bär det postens egen tråd och kund. */
export async function preparedMessage(db: PGlite, company = companyA, patch: Partial<Record<'direction' | 'message_code' | 'environment' | 'status' | 'raw_payload' | 'customer_id', string>> = {},
  bind?: { requestId?: string, relationId?: string }) {
  let raw: string | null = patch.raw_payload ?? null, customer: string | null = patch.customer_id ?? null
  if (bind?.requestId || bind?.relationId) {
    const rel = bind.relationId ? (await db.query<Row>(`SELECT * FROM public.ediel_energy_sharing_s_relations WHERE id = $1`, [bind.relationId])).rows[0] : null
    const request = (await db.query<Row>(`SELECT * FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [bind.requestId ?? rel?.request_id])).rows[0]
    raw ??= rel ? z18sWire(rel, request) : z13sWire(request)
    customer ??= String(request.customer_id)
  }
  const { rows } = await serial(() => db.query<{ id: string }>(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code, environment, status, raw_payload, customer_id)
    VALUES ($1,$2,'PRODAT',$3,$4,$5,$6,$7) RETURNING id`,
  [company, patch.direction ?? 'outbound', patch.message_code ?? (bind?.relationId ? 'Z18' : 'Z13'), patch.environment ?? 'test', patch.status ?? 'prepared', raw, customer]))
  return rows[0].id
}

export const claim = (db: PGlite, now: string, requestId: string, messageId: string, company = companyA, actor = operatorA) =>
  at<Row>(db, now, `SELECT public.gridex_ediel_smode_outbox_claim_v1($1,$2,'test',$3,$4) result`, [company, actor, requestId, messageId])
export const confirm = (db: PGlite, now: string, requestId: string, outboxId: string, company = companyA, actor = operatorA) =>
  at<Row>(db, now, `SELECT public.gridex_ediel_smode_outbox_confirm_v1($1,$2,'test',$3,$4) result`, [company, actor, requestId, outboxId])

/** Utkorgsrad som befintlig createOutboxItem skriver den (lock_key = köpostens könyckel). */
export async function outboxRow(db: PGlite, company: string, messageId: string, lockKey: string, status = 'queued') {
  const { rows } = await serial(() => db.query<{ id: string }>(`INSERT INTO public.ediel_outbox (company_id, ediel_message_id, status, lock_key, message_family, message_code, environment)
    VALUES ($1,$2,$3,$4,'PRODAT','Z13','test') RETURNING id`, [company, messageId, status, lockKey]))
  return rows[0].id
}

/** Databasens del av överlämningen (claim → utkorg → confirm). Förmågespärren prövas i sMode.ts. */
export async function markSent(db: PGlite, now: string, requestId: string, company = companyA, actor = operatorA) {
  const claimed = await claim(db, now, requestId, await preparedMessage(db, company, {}, { requestId }), company, actor)
  if (claimed.result !== 'claimed') return claimed
  const request = claimed.request as Row
  return confirm(db, now, requestId, await outboxRow(db, company, String(request.outbox_message_id), String(request.queue_key)), company, actor)
}

export const releaseHolds = (db: PGlite, now: string, company = companyA, actor = operatorA) =>
  at<number>(db, now, `SELECT public.gridex_ediel_smode_release_holds_v1($1,$2,'test') result`, [company, actor])

export const z13s = (reference: string, start = '202704010000', patch: Record<string, string> = {}) => ({
  207: '11111', 208: '22222', 217: 'Z04', 222: 'W', 223: 'S19', 226: reference, 261: 'avtal-' + reference,
  302: start, 323: 'B71', 506: '8716867000030', 513: 'E17', ...patch,
}) as Record<string, string>

export async function rows(db: PGlite, table: string, company?: string) {
  const { rows } = await db.query<Row>(`SELECT * FROM public.${table}${company ? ' WHERE company_id = $1' : ''} ORDER BY 1`, company ? [company] : [])
  return rows
}
