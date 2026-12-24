// Kör varje migrering som ligger efter schemafångsten och före den som provas, i ordning som i drift.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, isCaptured } from './forwardMigration'

export async function applyPendingMigrations(db: PGlite, before: string): Promise<void> {
  // Schemat private saknas i fångsten. Sändlåsets riktiga funktioner behövs av migreringarna.
  for (const [file, name] of [['20260903160000_ediel_send_lock_state_convergence', 'ediel_send_lock_state_convergence_trigger'], ['20260903161000_ediel_send_lock_release_requeues_outbox', 'ediel_requeue_outbox_after_send_lock_release_trigger']])
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(new RegExp(`^create or replace function private\\.${name}[\\s\\S]*?^\\$\\$;`, 'm'))![0])
  // schema.sql stänger av kontrollen av funktionernas innehåll. I drift är den på när migreringarna körs.
  await db.exec('set check_function_bodies = on')
  for (const file of readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && !isCaptured(name) && name < before).sort()) await applyForwardMigration(db, file)
}
