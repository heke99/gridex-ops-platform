// Fakturaberedningen frågar alltid databasen om avdrag för elproduktion. Migreringarna körs därför före koden, även i proven.
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'

export async function applyProductionOffset(db: PGlite) {
  await applyForwardMigration(db, '20270120657001_production_invoice_offset')
  await applyForwardMigration(db, '20270120658001_production_offset_settlement')
  await applyForwardMigration(db, '20270120658101_production_offset_after_partner_credit')
  await applyForwardMigration(db, '20270120664101_production_credit_question_closed')
}
