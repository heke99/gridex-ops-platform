import type { PGlite } from '@electric-sql/pglite'
import type { Company } from './supplyReceptionStack'

// PM.13. En öppen ansökan gör referensen känd utan att ge en leverans,
// en kund eller någon annan grund för att registrera produktionen.
export async function pendingConsumption(db: PGlite, company: Company, id: string) {
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into website_customer_applications(company_id, external_customer_id, status, payload)
      values ($1,$2,'ready_for_switch',jsonb_build_object('site',jsonb_build_object('facility_id',$2::text)))`,[company.id,id])
  })
}
