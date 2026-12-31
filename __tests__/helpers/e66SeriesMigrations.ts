import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'

/** Migreringarna för mottagning av E66 serie för serie, i den ordning de körs i drift. */
export const E66_SERIES = [
  '20270120588001_inbound_claim_order', '20270120596000_planned_move_out_history_need', '20270120600000_former_customer_billing_period',
  '20270120600001_e66_supply_observation', '20270120600002_e66_ownership_review', '20270120601000_e66_unknown_point', '20270120646001_e66_point_delivery',
  '20270120652001_e66_request_point_delivery', '20270120653001_e66_stuck_delivery_decisions', '20270120653101_e66_newer_file_other_period',
  '20270120653201_e66_reply_after_unrequested_file', '20270120654001_e66_series_outcomes', '20270120654101_e66_reply_before_use',
  '20270120656001_ediel_unsent_outbox_retry',
  '20270120656101_ediel_smtp_mailbox_hold',
  '20270120659201_sharing_metering_values',
  '20270120663001_ediel_outbox_turns',
  '20270120663101_e66_large_files',
  '20270120672001_e66_service_company_series',
  '20270120672101_e66_older_file_after_decisions',
  '20270120673101_e66_checks_before_lock',
  '20270120676401_e66_product_not_assigned',
  '20270120678001_e66_answers_per_series',
  '20270120679300_e66_single_series_rejection',
  '20270120679301_e66_sender_and_supply_time',
  '20270120679320_e66_review_saved_with_decision',
  '20270120679321_e66_mail_closed_when_finished',
  '20270120679322_e66_changed_quality_is_a_correction',
  '20270120679323_e66_correction_after_customer_change',
  '20270120679324_e66_receipts_after_period_known',
  '20270120679325_e66_mail_closed_when_rejected',
  '20270120679326_e66_rejected_reply_to_own_request',
  '20270120679327_e66_one_case_for_rejected_reply',
  '20270120679384_e66_newer_period_plan',
  '20270120680260_ediel_e66_readiness_batches',
  '20270120680261_ediel_e66_point_gate_batches',
  '20270120680262_ediel_e66_reply_between_turns',
  '20270120680263_e66_value_lookup_by_key',
]

export async function applyE66Series(db: PGlite): Promise<void> {
  for (const name of E66_SERIES) await applyForwardMigration(db, name)
}
