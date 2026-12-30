import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, topLevelStatements } from './forwardMigration'

const name = '20270120679095_utilts_release_tls'
const sql = (file: string) => readFileSync(`supabase/migrations/${file}.sql`, 'utf8')
export const materializer = 'public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'

/** Kör om de historiska proven mot exakt den funktionskropp de migrerade. */
export function beforeNetworkTransport(input: string): string {
  let definition = input
  // 79195 binder rollen för PRODAT, efter 79095. Återskapa exakt den
  // tidigare versionen innan den ordinarie kontrollen av UTILTS tar vid.
  if (definition.includes('production_route_binding_changed')) {
    const hash = () => {
      const body = /\bAS (\$\w*\$)([\s\S]*?)\1/.exec(definition)?.[2]
      return body && createHash('sha256').update(body).digest('hex')
    }
    if (hash() !== 'fd9cd43551377ae9f857f51055ed573356fca2d332d5972595bec19f9e0c4715') throw Error('Ändrad rollbindning för PRODAT')
    const changes = sql('20270120679195_production_route_role_binding')
    const pairs = [...changes.matchAll(/\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/g)]
    if (pairs.length !== 4) throw Error('Ändrad migrering för PRODAT')
    for (const [, oldText, newText] of pairs.reverse()) {
      if (definition.split(newText).length !== 2) throw Error('Okänd ändring av materialiseraren')
      definition = definition.replace(newText, () => oldText)
    }
    if (hash() !== 'e155d56216226b3a44f3f74a88ea193bdac3d2bd51f989ea83480ea162851ba4') throw Error('Fel föregångare till rollbindningen')
  }
  if (definition.includes('legacy_grid_owner_utilts_source_v1')) {
    const changes = sql(name).split(`target constant regprocedure:='${materializer}'`)[1]
    const pairs = [...changes.matchAll(/\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/g)]
    for (const [, oldText, newText] of pairs.reverse()) {
      if (definition.split(newText).length !== 2) throw Error('Ändrad materialisering av UTILTS')
      definition = definition.replace(newText, () => oldText)
    }
  }
  const body = /\bAS (\$\w*\$)([\s\S]*?)\1/.exec(definition)?.[2]
  if (!body || createHash('sha256').update(body).digest('hex') !== 'a153eda4121efb800f3d31749efd8eb1f27d057d9d5e13df1ce6ba5b79d96270') {
    throw Error('Fel historisk funktionskropp för materialisering av UTILTS')
  }
  return definition
}

/** Före nästa schemafångst läses de riktiga kontrollerna ur respektive migrering. */
export async function prepareNetworkTransport(db: PGlite) {
  const sources: [string, string[]][] = [
    ['20270120679084_verified_grid_owner_routes', [
      'gridex_registry_import.grid_owner_utilts_tls_v1',
      'gridex_registry_import.verified_grid_owner_group_v1',
      'gridex_registry_import.distinct_grid_owner_identities_v1',
      'gridex_ediel_readiness.verified_grid_owner_binding_v1',
      'gridex_ediel_readiness.verified_grid_owner_family_v1',
      'gridex_ediel_readiness.verified_grid_owner_sender_v1',
    ]],
    ['20270120679094_grid_owner_transport', ['gridex_ediel_readiness.grid_owner_utilts_tls_v1']],
  ]
  for (const [file, names] of sources) {
    const statements = topLevelStatements(sql(file))
    for (const routine of names) {
      const existing = await db.query(`select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and p.proname=$2`, routine.split('.'))
      if (existing.rows.length) continue
      const create = statements.find(s => s.replace(/^CREATE OR REPLACE /i, 'CREATE ').startsWith(`CREATE FUNCTION ${routine}(`))
      if (!create) throw Error(`Saknar ${routine} i ${file}`)
      await db.exec(create)
      const created = await db.query<{ name: string }>(`select p.oid::regprocedure::text as name from pg_proc p
        join pg_namespace n on n.oid=p.pronamespace where n.nspname=$1 and p.proname=$2`, routine.split('.'))
      if (created.rows.length !== 1) throw Error(`Oklar signatur för ${routine}`)
      await db.exec(`REVOKE ALL ON FUNCTION ${created.rows[0].name} FROM PUBLIC, anon, authenticated, service_role`)
    }
  }
  await applyForwardMigration(db, name)
  const rows = await db.query(`select from pg_proc where oid in ($1::regprocedure,$2::regprocedure)
    and prosrc like '%legacy_grid_owner_utilts_source_v1%'`, [materializer,'public.ediel_release_utilts_route_v1(uuid,uuid,uuid,integer,uuid,text)'])
  if (rows.rows.length !== 2) throw Error('Båda UTILTS-funktionerna behövs för provet')
}
