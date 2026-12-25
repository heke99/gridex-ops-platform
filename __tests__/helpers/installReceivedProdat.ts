import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { isCaptured, applyForwardMigration } from './forwardMigration'
import { ruleEditionBlock } from './smodeDb'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { applyPendingMigrations } from './pendingMigrations'

// Samma föregångare som i samling 12b. Schemafilen saknar registerrader.
export async function installReceivedProdat(db: PGlite) {
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
  await applyPendingMigrations(db,'20270120602000')
  await applyForwardMigration(db,'20270120602000_ediel_prodat_receive_every_subtype')
}
