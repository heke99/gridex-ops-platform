// Kör varje migrering som ligger efter schemafångsten och före den som provas, i ordning som i drift.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, isCaptured } from './forwardMigration'

/** Schemat private saknas i fångsten. Lägger in sändlåsets riktiga funktioner i den version som fångsten hör till. */
export async function installSendLockFunctions(db: PGlite): Promise<void> {
  for (const [file, name] of [['20260903160000_ediel_send_lock_state_convergence', 'ediel_send_lock_state_convergence_trigger'],
    ['20260903161000_ediel_send_lock_release_requeues_outbox', 'ediel_requeue_outbox_after_send_lock_release_trigger'],
    ['20261231883000_ediel_production_one_way_live', 'ediel_requeue_outbox_after_send_lock_release_trigger']]) {
    if (!isCaptured(`${file}.sql`)) continue
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(new RegExp(`^create or replace function private\\.${name}[\\s\\S]*?^(end )?\\$\\w*\\$;`, 'mi'))![0])
  }
}

export async function applyPendingMigrations(db: PGlite, before: string): Promise<void> {
  await installSendLockFunctions(db)
  // schema.sql stänger av kontrollen av funktionernas innehåll. I drift är den på när migreringarna körs.
  await db.exec('set check_function_bodies = on')
  for (const file of readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && !isCaptured(name) && name < before).sort()) await applyForwardMigration(db, file)
}

/** Aktörstestets lås, testinställningar, rutter och bolagskontroll. Sidorna använder dessa funktioner. */
export async function applyActorTestMigrations(db: PGlite): Promise<void> {
  for (const file of readdirSync('supabase/migrations').filter(name => /^202701206795\d{2}_.*\.sql$/.test(name)).sort()) await applyForwardMigration(db, file)
}
