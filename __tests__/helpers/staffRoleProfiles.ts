import { readFileSync } from 'node:fs'

/** Rolltakets två senaste tillägg (ägarbeslut 2026-12-22), utan resten av migreringarna som kräver hela schemat. */
export async function applyOwnerDecisionRoleProfiles(db: { exec: (sql: string) => Promise<unknown> }) {
  for (const file of ['20261231986000_customer_contract_registration_roles', '20261231986100_owner_and_company_admin_credit_rights']) {
    const block = /do \$staff_profile\$[\s\S]*?\$staff_profile\$;/.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))?.[0]
    if (!block) throw new Error(`rolltaket saknas i ${file}`)
    await db.exec(block)
  }
}
