// r4456: 22.6
import type { PGlite } from '@electric-sql/pglite'
import { readdirSync } from 'node:fs'
import { applyForwardMigration } from './forwardMigration'

export async function installJourneyMigrations(db: PGlite) {
  // agentSupplyChain installs pending migrations below 580000 and replays
  // 602000 and the guide data (625001) and estimated billing (679285, 679400, 680000, 680001). Include the rest of collection 13 here.
  for (const file of readdirSync('supabase/migrations').sort()) {
    if (!/^20270120\d{6}_.*\.sql$/.test(file) || file < '20270120580000') continue
    // En fångst har inga rader. Rader som en migrering lägger in, som starttiden för svar på E66, läggs därför in även då.
    if (!/^20270120(602000|625001|657001|658001|658101|664101|679285|679400|680000|680001)_/.test(file)) await applyForwardMigration(db, file)
  }
}
