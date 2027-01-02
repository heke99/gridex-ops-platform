import type { PGlite } from '@electric-sql/pglite'
import { APPROVER, uid } from './newBusinessGateDatabase'

const customer = uid(9701), contract = uid(9702)

// Endast i resans isolerade provdatabas. Tilldela ett uppdrag i det nystartade
// provbolaget och förbered ett osignerat utkast. Beslutet tas i det vanliga formuläret.
// Har bolaget redan en ansvarig från registreringen byts personen med assign,
// den vanliga åtgärden för en superadmin. Databasen ändras då aldrig direkt.
export async function prepareFirstZ03Principal(db: PGlite, company: string, assign?: (membership: string) => Promise<void>) {
  const member = await db.query<{ id: string }>(`insert into public.company_memberships(company_id,user_id,membership_role,accepted_at)
    values ($1,$2,'owner',clock_timestamp()) returning id`, [company, APPROVER])
  if (assign) await assign(member.rows[0].id)
  // Den enda ägaren utses av sig själv. Provet lägger bara till godkännandet av driften.
  else await db.query(`insert into gridex_first_z03.owner_bindings(company_id,membership_id,owner_user_id,
      membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
    select m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
    from public.company_memberships m join public.ediel_production_state s on s.company_id=m.company_id
    where m.company_id=$1 and m.user_id=$2 and s.state='live'
    on conflict (company_id) where revoked_at is null do update set live_approved_at=excluded.live_approved_at,
      snapshot_id=excluded.snapshot_id,readiness_id=excluded.readiness_id`, [company, APPROVER])
  await db.query(`insert into public.customers(id,company_id,first_name,identity_number)
    values ($1,$2,'Tidigare provkund','SYNTHETIC-EARLIER')`, [customer, company])
  await db.query(`insert into public.customer_contracts(id,company_id,customer_id)
    values ($1,$2,$3)`, [contract, company, customer])
  return { customer_id: customer, contract_id: contract }
}

// Syntetisk tidigare transport för just det fattade beslutet. Inga verkliga
// meddelanden. Själva transportövergången provas i first-z03-owner-consent.test.ts.
export async function recordEarlierTransport(db: PGlite, company: string, binding: string) {
  await db.query(`with claimed as (
    insert into gridex_first_z03.first_messages(binding_id,message_id)
      select binding_id,gen_random_uuid() from gridex_first_z03.decisions
      where company_id=$1 and binding_id=$2 and customer_id=$3 and contract_id=$4 and actor_user_id=$5
    returning binding_id
  ) insert into gridex_first_z03.receipts(binding_id,attempt_id,accepted_at)
    select binding_id,gen_random_uuid(),clock_timestamp() from claimed`,
    [company, binding, customer, contract, APPROVER])
}

// Avläsning efter underskrift och efter körning av de övriga jobben.
// Räkna även den direkta körningen så att samma arbete inte kan göras två gånger.
export async function signedSwitchJobs(db: PGlite, company: string, digitalCustomer: string) {
  const { rows } = await db.query(
    `select status, customer_id=$2 as digital, attempts,
            payload->>'trigger' as trigger
       from public.customer_operation_jobs where company_id=$1 and job_type='start_supplier_switch'
      order by digital, trigger nulls last`, [company, digitalCustomer])
  return rows
}
