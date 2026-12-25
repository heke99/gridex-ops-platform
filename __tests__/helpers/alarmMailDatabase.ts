// Den riktiga larmcronen och utkorgen mot hela schemat, med bytets och uppsägningens larmkö (T24, T26) under certifikatlarmen.
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './pgliteServiceClient'

export const OLDER_ALARMS = ['20261223310000_ediel_response_risk_notice', '20261223330000_ediel_certificate_renewal_cases', '20261223600000_ops_alarm_mail',
  '20261226800000_switch_t24_from_messages', '20261227100000_supplier_termination_same_day']
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const A = id(1), B = id(2), C = id(3), PLATFORM = id(4), PERSON = id(11), ADMIN = id(13), DRIFT = 'larm@example.invalid', DRIFT_A = 'drift-a@example.invalid'

export const seed = (db: PGlite, sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

export async function createAlarmMailDatabase(migrations: readonly string[]): Promise<PGlite> {
  const db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const file of [...OLDER_ALARMS, ...migrations]) await applyForwardMigration(db, file)
  // Referensdata som migreringar lägger in och schemafångsten saknar.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) values('customer_operation_tasks');
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture')`)
  await seed(db, `insert into auth.users(id,email) values('${PERSON}','${DRIFT_A}'),('${ADMIN}','admin@example.invalid');
    insert into user_profiles(id,email,full_name,user_status) values('${PERSON}','${DRIFT_A}','Drift Ansvarig','active'),('${ADMIN}','admin@example.invalid','Admin','active');
    insert into companies(id,name,status,operations_contact) values('${A}','Bolag A','active','{"email":"${DRIFT_A}"}'),('${B}','Bolag B','active','{}'),('${C}','Bolag C','active','{}'),('${PLATFORM}','Plattformsbolaget','active','{}');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values('${A}','${PERSON}','active',true,now(),'operations');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) select c,'email_outbound',true,'ready' from unnest(array['${A}','${B}','${C}','${PLATFORM}']::uuid[]) c;
    insert into admin_users(user_id,role,is_active) values('${ADMIN}','super_admin',true);
    insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values('${DRIFT}','${PLATFORM}','${ADMIN}')`)
  return db
}
