import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { reviewCase, type LastResortStateInput } from '@/lib/ediel/lastResort/caseModel'
import type { ErasurePlan } from '@/lib/gdpr/erasure'

// Test 119 only. Prepare detail records before the timer starts, in the same
// disposable PGlite transaction model as load_rows. No application commands,
// outgoing deliveries or production connections. Reads use the regular guards.
export async function adminRouteSamples(
  db: PGlite, company: string, customer: string, actor: string,
): Promise<Record<string, Record<string, string>>> {
  const support = randomUUID(), resort = randomUUID(), erasure = randomUUID(), restriction = randomUUID()
  const request = randomUUID(), change = randomUUID(), application = randomUUID()
  const inbound = randomUUID(), manual = randomUUID(), outbox = randomUUID(), attempt = randomUUID()

  await db.transaction(async tx => {
    const { rows } = await tx.query<{
      site: string; point: string; contract: string; grid: string; message: string; environment: string
      customer_number: string; metering_point_id: string; name: string
    }>(`select f.site,f.point,f.contract,s.grid_owner_id grid,m.id message,coalesce(m.environment,'test') environment,
        c.customer_number,p.metering_point_id,b.name
      from load_rows f join customers c on (c.company_id,c.id)=(f.company,f.customer)
      join companies b on b.id=f.company
      join customer_sites s on (s.company_id,s.id)=(f.company,f.site)
      join metering_points p on (p.company_id,p.id)=(f.company,f.point)
      join ediel_messages m on (m.company_id,m.customer_id)=(f.company,f.customer)
      where f.company=$1 and f.customer=$2 and m.direction='outbound' and m.message_code='Z03'`, [company, customer])
    if (rows.length !== 1 || !rows[0].grid) throw Error('admin_sample_customer_basis_missing')
    const sample = rows[0]

    const state: LastResortStateInput = {
      kind: 'request', environment: 'test', section: null, direction: 'withdrawal', day: '2027-11-01',
      basis: { source: 'letter', reference: 'Provbrev 119' }, gridAreaCode: null, forecast: null,
      compensationReference: null, notifyingGridOwnerId: null, choice: null, responsibleUserId: actor,
      dueOn: '2027-11-02', steps: {}, close: null,
    }
    const review = reviewCase(resort, state, {
      company: { id: company, name: sample.name, orgNumber: null, environment: 'test', productionEdielId: null, testEdielId: null },
      point: { id: sample.point, customerId: customer, siteId: sample.site, reference: sample.metering_point_id,
        direction: 'withdrawal', gridAreaCode: null, gridOwnerId: sample.grid },
      links: [], publications: [], offers: [],
    }, state.day)
    const inventory: ErasurePlan = {
      customerId: customer, customerNumber: sample.customer_number, customerStatus: 'active', legalHold: false,
      anonymizedAt: null, blockedReason: 'ongoing_relationship', retentionUntil: null, retentionEnded: false,
      categories: [{ key: 'identity_master', count: 1, action: 'retain', reason: 'ongoing_relationship' }], erasable: [],
    }

    await tx.exec('set local session_replication_role=replica')
    // The local platform actor also has the company role checked by the
    // last-resort read function. Do not broaden the separate staff role.
    await tx.exec(`insert into permissions(key,name,is_active) values ('switching.read','Läsa byten',true) on conflict do nothing`)
    await tx.query(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,id,key,'allow','active',true from permissions where key='switching.read' on conflict do nothing`,
      [actor, company])
    await tx.query(`insert into customer_cases(id,company_id,customer_id,site_id,metering_point_id,case_type,title,
      status,priority,source,source_business_process,created_by,updated_by,metadata)
      values ($1,$3,$4,$5,$6,'other','Kundfråga 119','open','normal','tenant_support_admin',null,$7,$7,'{"support_case":true}'),
        ($2,$3,$4,$5,$6,'other','Sistahandsleverans 119','action_required','urgent','last_resort_supply',
          'last_resort_supply',$7,$7,$8)`,
      [support, resort, company, customer, sample.site, sample.point, actor,
        JSON.stringify({ lastResort: { ...state, review, revision: 1, eventKey: resort } })])

    await tx.query(`insert into customer_erasure_cases(id,company_id,customer_id,case_reference,request_channel,
      gridex_role,received_at,inventory,created_by) values ($1,$2,$3,'GDPR-20261101-00000119','customer',
      'controller','2026-11-01',$4,$5)`, [erasure, company, customer, JSON.stringify(inventory), actor])
    await tx.query(`insert into customer_processing_restrictions(id,company_id,customer_id,reference,gridex_role,
      request_channel,reason_code,reason,categories,operations,effective_from,reassessment_responsible,reassessment_due,applied_by)
      values ($1,$2,$3,'GDPR18-20261101-00000119','controller','customer','accuracy_contested','Kontroll av namn i provet',
        array['identity_master'],array['customer_export'],now(),$4,current_date+7,$4)`, [restriction, company, customer, actor])

    await tx.query(`insert into inbound_email_messages(id,company_id,environment,subject,from_address,received_at)
      values ($1,$2,'test','Provmeddelande 119','prov@example.invalid',now())`, [inbound, company])
    await tx.query(`insert into manual_inbound_messages(id,company_id,customer_id,mailbox,from_email,subject,provider_message_id,
      resolution_status,processing_state,attachments)
      values ($1,$2,$3,'gemensam','prov@example.invalid','Fråga 119','prov-119','ambiguous','needs_review','[]')`,
      [manual, company, customer])
    await tx.query(`insert into grid_owner_data_requests(id,company_id,customer_id,site_id,request_scope,notes)
      values ($1,$2,$3,$4,'meter_values','Provbegäran 119')`, [request, company, customer, sample.site])
    await tx.query(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,
      customer_contract_id,contract_id,grid_owner_id,request_type,incoming_supplier_name,status,outbound_z03_message_id,
      rff_li_reference,requested_start_date,prodat_variant,prodat_reason)
      values ($1,$2,$3,$4,$5,$6,$6,$7,'switch','Provbolag 119','submitted',$8,'PROV119','2026-12-01','L','Z22')`,
      [change, company, customer, sample.site, sample.point, sample.contract, sample.grid, sample.message])
    await tx.query(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,current_send_attempt_id)
      values ($1,$2,$3,'delivery_uncertain','prov-119',$4,$5)`, [outbox, company, sample.message, sample.environment, attempt])
    await tx.query(`insert into website_customer_applications(id,company_id,external_customer_id,status,payload,application_number)
      values ($1,$2,$3,'processing',$4,$5)`, [application, company, sample.metering_point_id,
      JSON.stringify({ customer: { first_name: 'Åsa', last_name: 'Prov', customer_type: 'private' } }), 'WEB-' + sample.metering_point_id])
  })

  return {
    'customer-cases/[caseId]': { caseId: support },
    'ediel/last-resort/[caseId]': { caseId: resort },
    'ediel/outbox/[id]/attempt/[attemptId]': { id: outbox, attemptId: attempt },
    'gdpr/[caseId]': { caseId: erasure },
    'gdpr/restrictions/[restrictionId]': { restrictionId: restriction },
    'inbound-mail/[id]': { id: inbound },
    'mail-reply/[id]': { id: manual },
    'mail-review/[id]': { id: manual },
    'operations/grid-owner-requests/[id]': { id: request },
    'operations/switches/[id]': { id: change },
    'website-applications/[id]': { id: application },
  }
}
