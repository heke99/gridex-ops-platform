// Gemensam PGlite-rigg för regelprövningarna (R44.3). Tabeller och funktioner läses ur
// supabase/schema.sql respektive framåtmigreringarna. Bara plattformens behörighet, auth.uid()
// och Supabase-transporten är ersatta. Alla data är syntetiska.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export type Row = Record<string, unknown>
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const companyA = uid(1), companyB = uid(2)
export const operatorA = uid(11), operatorB = uid(12), colleagueA = uid(13), outsider = uid(14)

const schema = readFileSync('supabase/schema.sql', 'utf8')
/** En hel sats ur schema.sql, t.ex. en tabell eller en funktion. */
export function fromSchema(start: string, end: string) {
  const from = schema.indexOf(start)
  const to = schema.indexOf(end, from)
  if (from < 0 || to < 0) throw Error(`schema.sql: ${start}`)
  return schema.slice(from, to + end.length)
}
export const tableFromSchema = (name: string) => fromSchema(`CREATE TABLE public.${name} (`, '\n);')
export function functionFromSchema(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  if (start < 0) throw Error(`schema.sql: ${name}`)
  const quote = /AS (\$[A-Za-z_]*\$)/.exec(schema.slice(start))
  if (!quote) throw Error(`schema.sql: ${name} body`)
  const body = start + quote.index + quote[0].length
  return schema.slice(start, schema.indexOf(quote[1] + ';', body) + quote[1].length + 1)
}
export const migration = (name: string) => readFileSync(name.startsWith('20261226900000') ? '__tests__/helpers/r4456mut_mut_utfall.sql' : `supabase/migrations/${name}`, 'utf8')

/** Bolag, behörigheter, mätpunkter och regelprövningarnas lagring. */
export async function createRuleReviewDb() {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO service_role, authenticated;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.test_permissions (user_id uuid, company_id uuid, permission text);
    GRANT SELECT ON public.test_permissions TO authenticated, service_role;
    CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = p_actor_user_id AND t.company_id = p_company_id AND t.permission = p_permission) $$;
    CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = auth.uid() AND t.company_id = p_company_id) $$;
    CREATE FUNCTION public.gridex_normalize_metering_point_id(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT p $$;
  `)
  for (const table of ['platform_table_classification', 'metering_points']) await db.exec(tableFromSchema(table))
  await db.exec(`ALTER TABLE public.platform_table_classification ADD PRIMARY KEY (table_name);
    ALTER TABLE public.metering_points ADD PRIMARY KEY (id);
    CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);`)
  await db.exec(migration('20261223200100_ediel_rule_reviews.sql'))
  await db.exec(migration('20261226900000_ediel_rule_review_edition_kept.sql'))
  await db.query('INSERT INTO public.companies VALUES ($1), ($2)', [companyA, companyB])
  await db.query(`INSERT INTO public.test_permissions VALUES ($1, $2, 'metering.write'), ($3, $4, 'metering.write'), ($5, $2, 'metering.write')`,
    [operatorA, companyA, operatorB, companyB, colleagueA])
  return db
}

/** Supabase-transporten: anropar funktionen som service_role och ger PostgREST-lika svar. */
export async function callRpc(db: PGlite, name: string, args: Row, sets: readonly string[] = []) {
  const keys = Object.keys(args)
  if (!/^[a-z0-9_]+$/.test(name) || keys.some(key => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')})`
  // Listor går som PostgreSQL-matriser och objekt som JSON, som i PostgREST.
  const values = keys.map(key => Array.isArray(args[key]) || args[key] === null || typeof args[key] !== 'object' ? args[key] : JSON.stringify(args[key]))
  await db.exec('SAVEPOINT port_rpc; SET LOCAL ROLE service_role')
  try {
    const result = sets.includes(name)
      ? (await db.query<Row>(`SELECT * FROM ${call}`, values)).rows
      : (await db.query<{ result: unknown }>(`SELECT ${call} AS result`, values)).rows[0].result
    await db.exec('RESET ROLE; RELEASE SAVEPOINT port_rpc')
    return { data: JSON.parse(JSON.stringify(result ?? null)) as unknown, error: null }
  } catch (error) {
    await db.exec('ROLLBACK TO SAVEPOINT port_rpc; RESET ROLE; RELEASE SAVEPOINT port_rpc')
    return { data: null, error: { code: (error as { code?: string }).code, message: error instanceof Error ? error.message : String(error) } }
  }
}

export async function asUser<T>(db: PGlite, user: string, run: () => Promise<T>): Promise<T> {
  await db.exec(`SAVEPOINT as_user; SET LOCAL ROLE authenticated; SELECT set_config('test.uid', '${user}', true)`)
  try { return await run() } finally { await db.exec('ROLLBACK TO SAVEPOINT as_user; RELEASE SAVEPOINT as_user') }
}

/** Läsning av en tabell som service_role genom tenantSelect: select, eq och maybeSingle. */
export function tableReader(db: () => PGlite, allowed: readonly string[]) {
  return (table: string) => {
    if (!allowed.includes(table)) throw Error(`oväntad tabelläsning: ${table}`)
    const where: [string, unknown][] = []
    let columns = ''
    const query = {
      select: (list: string) => { columns = list; return query },
      eq: (column: string, value: unknown) => { where.push([column, value]); return query },
      maybeSingle: async () => {
        const { rows } = await db().query(`SELECT ${columns} FROM ${table} WHERE ${where.map(([column], i) => `${column} = $${i + 1}`).join(' AND ')}`, where.map(([, value]) => value))
        return { data: JSON.parse(JSON.stringify(rows[0] ?? null)) as unknown, error: null }
      },
    }
    return query
  }
}
