import type { PGlite } from '@electric-sql/pglite'

const CONTRACT = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
export type AuditConsumer = { name: string; signature: string; hash: string; approved: string | null; names: number }

/**
 * Funktioner som använder audit_logs men som kontrollen inför gallring av kontrollrader inte godkänner.
 * Kontrollens egen fråga och egna undantag läses ur den installerade funktionen, så urvalet kan inte skilja sig.
 * Den säger nej till allt så länge en enda finns kvar.
 */
export async function unapprovedAuditConsumers(db: PGlite): Promise<AuditConsumer[]> {
  const { rows: [{ body }] } = await db.query<{ body: string }>(`select prosrc body from pg_proc where oid='${CONTRACT}'::regprocedure`)
  const owned = /owned_oids oid\[\]:=(ARRAY\[[\s\S]*?\]);BEGIN/.exec(body)?.[1]
  const query = /FOR f IN (SELECT [\s\S]*?) LOOP\n/.exec(body)?.[1]
  const [contracts, signatures] = ['$contracts$', '$signatures$'].map(tag => body.split(tag)[1])
  if (!owned || !query || !contracts || !signatures) throw new Error('audit19_source_contract_v1 har en annan form än väntat')
  return (await db.query<AuditConsumer>(`select f.name, f.oid::regprocedure::text signature, encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') hash, $1::jsonb->>f.name approved,
      (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname||'.'||p.proname=f.name) names
    from (${query}) f where not f.oid=any(${owned})
      and (f.oid is distinct from to_regprocedure($2::jsonb->>f.name)::oid or $1::jsonb->>f.name is distinct from encode(sha256(convert_to(f.prosrc,'UTF8')),'hex'))
    order by f.name collate "C", 2`, [contracts, signatures])).rows
}
