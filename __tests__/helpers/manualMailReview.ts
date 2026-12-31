import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

/** Kolumnen för granskaren (AVT-084) ur den riktiga migreringen, tills schemafångsten har den, och plattformens godkända brevlåda. */
export async function prepareManualMailReview(db: PGlite, fromEmail = 'sender@example.invalid') {
  const migration = readFileSync('supabase/migrations/20270120679704_retry_and_review_evidence.sql', 'utf8')
  const column = migration.match(/^ALTER TABLE public\.manual_email_outbox ADD COLUMN delivery_reviewed_by uuid;$/m)![0]
  await db.exec(column.replace('ADD COLUMN', 'ADD COLUMN IF NOT EXISTS'))
  await db.query(`insert into public.manual_communication_mailboxes(mailbox_name,environment,from_email,is_active,is_verified)
    select 'Prov',e,$1,true,true from unnest(array['test','production']) e`, [fromEmail])
}
