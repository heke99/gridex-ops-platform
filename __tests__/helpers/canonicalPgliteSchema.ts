// Canonical DDL extraction from supabase/schema.sql for PGlite plan and behaviour tests.
// Statements are copied verbatim; only what PGlite cannot host is left out by the caller.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

export const canonicalSchema = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8')

export function readMigration(file: string) {
  return readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8')
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** CREATE TABLE plus its primary-key and unique constraints. */
export function tableDdl(qualified: string) {
  const create = canonicalSchema.match(new RegExp(`^CREATE TABLE ${escape(qualified)} \\([\\s\\S]*?^\\);$`, 'm'))?.[0]
  if (!create) throw new Error(`Canonical table ${qualified} missing`)
  const keys = [...canonicalSchema.matchAll(
    new RegExp(`^ALTER TABLE ONLY ${escape(qualified)}\\n    ADD CONSTRAINT \\S+ (?:PRIMARY KEY|UNIQUE) \\([^;]*\\);$`, 'gm'),
  )].map((match) => match[0])
  return [create, ...keys].join('\n')
}

/** Every canonical index on the table except the named ones (the indexes under test). */
export function tableIndexes(qualified: string, exclude: string[] = []) {
  return [...canonicalSchema.matchAll(
    new RegExp(`^CREATE (?:UNIQUE )?INDEX (\\S+) ON ${escape(qualified)} USING .*;$`, 'gm'),
  )].filter((match) => !exclude.includes(match[1])).map((match) => match[0])
}

export function hasCanonicalIndex(qualified: string, name: string) {
  return tableIndexes(qualified).some((ddl) => ddl.startsWith(`CREATE INDEX ${name} `) || ddl.startsWith(`CREATE UNIQUE INDEX ${name} `))
}

/** First CREATE [OR REPLACE] FUNCTION statement (any dollar-quote tag) for the qualified name. */
export function functionDdl(qualified: string, source = canonicalSchema) {
  const match = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${escape(qualified)}\\(`).exec(source)
  if (!match) throw new Error(`Function ${qualified} missing`)
  const start = match.index
  const tag = /AS (\$[A-Za-z0-9_]*\$)/.exec(source.slice(start))?.[1]
  if (!tag) throw new Error(`Function ${qualified} has no dollar-quoted body`)
  const bodyStart = source.indexOf(`AS ${tag}`, start) + `AS ${tag}`.length
  const end = source.indexOf(`${tag};`, bodyStart)
  return source.slice(start, end + tag.length + 1)
}

/** Source text between the dollar quotes, i.e. pg_proc.prosrc. */
export function functionBody(qualified: string, source = canonicalSchema) {
  const ddl = functionDdl(qualified, source)
  const tag = /AS (\$[A-Za-z0-9_]*\$)/.exec(ddl)![1]
  return ddl.slice(ddl.indexOf(`AS ${tag}`) + `AS ${tag}`.length, ddl.length - tag.length - 1)
}

export async function explain(db: PGlite, sql: string, params: unknown[] = [], options = 'analyze, costs off, timing off, summary off') {
  const result = await db.query<{ 'QUERY PLAN': string }>(`explain (${options}) ${sql}`, params)
  return result.rows.map((row) => row['QUERY PLAN']).join('\n')
}

/** Plans of statements executed inside functions, reported by auto_explain as NOTICEs. */
export async function nestedPlans(db: PGlite, sql: string, params: unknown[] = []) {
  const notices: string[] = []
  await db.exec(`load 'auto_explain'; set auto_explain.log_min_duration = 0;
    set auto_explain.log_nested_statements = on; set auto_explain.log_level = notice;
    set auto_explain.log_analyze = on; set auto_explain.log_timing = off`)
  try {
    const result = await db.query(sql, params, { onNotice: (notice) => { notices.push(notice.message ?? '') } })
    return { rows: result.rows, plans: notices.filter((message) => message.includes('plan:')) }
  } finally {
    await db.exec('set auto_explain.log_min_duration = -1')
  }
}
