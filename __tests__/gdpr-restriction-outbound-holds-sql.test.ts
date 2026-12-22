// finding: GDPR-RESTRICT-06 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Begränsning av behandling (art. 18) på återstående utgående kanaler:
// partnerexport, Ediel-utkorg, e-post till nätägare och utgående webhooks.
// Den begränsade kundens poster hålls (inte tappas, inte hela batchen fälls),
// kontrolleras igen vid sändning och släpps när begränsningen hävs eller ett
// art. 18.2-undantag dokumenteras. Uppslaget är bundet till company_id.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { WEBHOOK_EVENT_CLASSIFICATIONS } from '@/lib/integrations/webhookEventClassification'
import { WEBHOOK_EVENT_REGISTRY } from '@/lib/integrations/webhooks'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_COMMANDS_PERMISSION, RESTRICTION_ENFORCEMENT,
  RESTRICTION_PERMISSION, asServiceRole, createGdprDatabase, migration, schemaFunction,
} from './helpers/gdprErasureDatabase'

const OUTBOUND_HOLDS = '20261203020080_customer_restriction_outbound_holds.sql'
const WEBHOOK_CLASSIFICATION = '20261203020085_webhook_event_processing_classification.sql'
const WEBHOOK_RECIPIENT_CLASSIFICATION = '20261203020087_webhook_event_recipient_field_allowlist.sql'
const id = (n: number) => `37000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2)
const gdprHandler = id(3)
const eva = id(10), bo = id(11), foreignCustomer = id(13)
const run = id(20)

let db: PGlite

async function step<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

async function call<T = Record<string, unknown>>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, index) => `$${index + 1}`).join(', ')
  const { rows } = await step<{ result: T }>(`select public.${fn}(${params}) as result`, args)
  return rows[0].result
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

async function restrict(customerId: string, operations: string[], companyId = company) {
  const applied = await call<{ restrictionId: string }>('gridex_apply_customer_processing_restriction_v1', companyId, customerId, gdprHandler, {
    gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'accuracy_contested',
    reason: 'Kunden bestrider att förbrukningen och adressen är korrekta.', categories: ['identity_master'],
    operations, reassessmentResponsible: gdprHandler, reassessmentDue: inDays(30),
  })
  return applied.restrictionId
}

async function liftRestriction(restrictionId: string) {
  await call('gridex_decide_customer_restriction_lift_v1', company, restrictionId, gdprHandler,
    { rationale: 'Uppgifterna är kontrollerade och korrekta.', liftGround: 'accuracy_verified' })
  await call('gridex_record_customer_restriction_lift_notice_v1', company, restrictionId, gdprHandler,
    { notifiedAt: new Date().toISOString(), channel: 'letter' })
  await call('gridex_lift_customer_processing_restriction_v1', company, restrictionId, gdprHandler)
}

const restricted = (channel: string, itemId: string, companyId = company) =>
  call<boolean>('gridex_outbound_item_processing_restricted_v1', companyId, channel, itemId)

// Simulates the application send path: re-check, then hold with the shared marker.
async function holdIfRestricted(table: string, itemId: string) {
  if (!(await restricted(table, itemId))) return false
  await step(`update public.${table} set status = 'blocked_tenant_state', blocked_reason = 'customer_processing_restricted',
    blocked_at = now() where id = $1 and company_id = $2`, [itemId, company])
  return true
}

const statusOf = async (table: string, itemId: string) =>
  (await db.query<{ status: string; blocked_reason: string | null }>(`select status, blocked_reason from public.${table} where id = $1`, [itemId])).rows[0]

let seq = 100
async function edielRow(customerId: string, companyId = company) {
  const messageId = id(seq++), outboxId = id(seq++)
  await db.query(`insert into public.ediel_messages(id, company_id, customer_id, direction, message_family, message_code) values($1, $2, $3, 'outbound', 'PRODAT', 'Z13')`, [messageId, companyId, customerId])
  await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key) values($1, $2, $3, 'queued', $4)`, [outboxId, companyId, messageId, `lk-${outboxId}`])
  return outboxId
}
async function manualRow(customerId: string, companyId = company) {
  const requestId = id(seq++), outboxId = id(seq++)
  await db.query(`insert into public.grid_owner_information_requests(id, company_id, customer_id) values($1, $2, $3)`, [requestId, companyId, customerId])
  await db.query(`insert into public.manual_email_outbox(id, company_id, request_id, to_email, subject, idempotency_key)
    values($1, $2, $3, 'natagare@example.test', 'Fråga', $4)`, [outboxId, companyId, requestId, `idem-${outboxId}`])
  return outboxId
}
async function webhookRow(customerId: string, source: 'partner_api' | 'website', companyId = company, eventType = 'customer.updated') {
  const subscriptionId = id(seq++), eventId = id(seq++), deliveryId = id(seq++)
  await db.query(`insert into public.webhook_subscriptions(id, company_id, name, endpoint_url, metadata)
    values($1, $2, 'Mottagare', 'https://mottagare.example.test/hook', $3)`, [subscriptionId, companyId, JSON.stringify({ source })])
  await db.query(`insert into public.domain_events(id, company_id, event_type, aggregate_type, aggregate_id, subject_customer_id)
    values($1, $2, $5, 'customer', $3, $4)`, [eventId, companyId, customerId, customerId, eventType])
  await db.query(`insert into public.webhook_deliveries(id, company_id, webhook_subscription_id, domain_event_id, event_type, idempotency_key)
    values($1, $2, $3, $4, $6, $5)`, [deliveryId, companyId, subscriptionId, eventId, `idem-${deliveryId}`, eventType])
  return deliveryId
}

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, RESTRICTION_PERMISSION,
      RESTRICTION_COMMANDS_PERMISSION],
    beforeTables: `create schema if not exists extensions;
      create function extensions.gen_random_bytes(integer) returns bytea language sql as $$ select decode(md5(random()::text), 'hex') $$;`,
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs',
      'webhook_subscriptions', 'webhook_deliveries', 'domain_events', 'billing_export_runs', 'billing_export_run_items'],
    afterTables: `create table public.billing_export_readiness_v(company_id uuid, billing_underlay_id uuid, is_exportable boolean);`,
  })
  await db.exec(schemaFunction('gridex_refresh_billing_export_run'))
  await db.exec(migration(OUTBOUND_HOLDS))
  await db.exec(migration(WEBHOOK_CLASSIFICATION))
  await db.exec(migration(WEBHOOK_RECIPIENT_CLASSIFICATION))
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.permissions(key, is_active) values ('customers.restriction.execute', true) on conflict (key) do nothing`)
  await db.query(`insert into public.test_actor_grants values ($1, $2, 'customers.restriction.execute'), ($1, $3, 'customers.restriction.execute')`,
    [gdprHandler, company, otherCompany])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[eva, company, 'F-1'], [bo, company, 'F-2'], [foreignCustomer, otherCompany, 'F-3']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
      values($1, $2, $3, 'Kund', 'Kund', 'private', 'active')`, [customerId, companyId, number])
  }
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-06: partnerexport', () => {
  async function seedRun(customers: string[]) {
    await db.query(`insert into public.billing_export_runs(id, company_id, period_month) values($1, $2, '2026-11')`, [run, company])
    const items: string[] = []
    for (const customerId of customers) {
      const itemId = id(seq++), underlay = id(seq++)
      await db.query(`insert into public.billing_export_readiness_v values($1, $2, true)`, [company, underlay])
      await db.query(`insert into public.billing_export_run_items(id, company_id, billing_export_run_id, customer_id, billing_underlay_id, status)
        values($1, $2, $3, $4, $5, 'ready')`, [itemId, company, run, customerId, underlay])
      items.push(itemId)
    }
    return items
  }
  const exportState = async (itemId: string) => (await db.query<{ export_status: string; partner_status: string | null }>(
    `select i.export_status, p.status as partner_status from public.billing_export_run_items i
     left join public.partner_exports p on p.id = i.partner_export_id where i.id = $1`, [itemId])).rows[0]
  const queue = () => call<Record<string, number>>('gridex_queue_billing_export_run', company, run, null)

  it('håller den begränsade kundens rad, köar resten och släpper den efter hävning', async () => {
    const restrictionId = await restrict(eva, ['partner_export'])
    const [evaItem, boItem] = await seedRun([eva, bo])
    expect(await queue()).toMatchObject({ queued: 1, restrictionHeld: 1 })
    expect(await exportState(evaItem)).toEqual({ export_status: 'restricted_review', partner_status: null })
    expect(await exportState(boItem)).toEqual({ export_status: 'queued', partner_status: 'queued' })
    expect((await db.query(`select 1 from public.partner_exports where customer_id = $1`, [eva])).rows).toHaveLength(0)

    await liftRestriction(restrictionId)
    expect(await queue()).toMatchObject({ queued: 1, restrictionHeld: 0 })
    expect(await exportState(evaItem)).toEqual({ export_status: 'queued', partner_status: 'queued' })
  })

  it('en rad som köades före begränsningen hålls i kösteget direkt före partneranropet', async () => {
    const [evaItem] = await seedRun([eva])
    await queue()
    expect(await exportState(evaItem)).toEqual({ export_status: 'queued', partner_status: 'queued' })
    await restrict(eva, ['partner_export'])
    expect(await queue()).toMatchObject({ restrictionHeld: 1 })
    expect(await exportState(evaItem)).toEqual({ export_status: 'restricted_review', partner_status: 'restricted_review' })
  })

  it('en begränsning i ett annat bolag eller för en annan behandling påverkar inte exporten', async () => {
    await restrict(foreignCustomer, ['partner_export'], otherCompany)
    await restrict(eva, ['communications'])
    const [evaItem] = await seedRun([eva])
    expect(await queue()).toMatchObject({ queued: 1, restrictionHeld: 0 })
    expect(await exportState(evaItem)).toMatchObject({ export_status: 'queued' })
  })
})

describe('GDPR-RESTRICT-06: Ediel-utkorg, e-post till nätägare och webhooks', () => {
  it('håller den begränsade kundens Ediel-meddelande vid sändning och släpper det efter hävning', async () => {
    const evaRow = await edielRow(eva), boRow = await edielRow(bo)
    const restrictionId = await restrict(eva, ['ediel_outbound'])
    expect(await holdIfRestricted('ediel_outbox', evaRow)).toBe(true)
    expect(await holdIfRestricted('ediel_outbox', boRow)).toBe(false)
    expect(await statusOf('ediel_outbox', evaRow)).toEqual({ status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted' })
    expect(await statusOf('ediel_outbox', boRow)).toEqual({ status: 'queued', blocked_reason: null })
    await liftRestriction(restrictionId)
    expect(await statusOf('ediel_outbox', evaRow)).toEqual({ status: 'queued', blocked_reason: null })
    expect(await audit('outbound.restriction_released')).toHaveLength(1)
  })

  it('håller e-post till nätägare om den begränsade kunden och släpper den när ett art. 18.2-undantag dokumenteras', async () => {
    const evaRow = await manualRow(eva)
    const restrictionId = await restrict(eva, ['communications'])
    expect(await holdIfRestricted('manual_email_outbox', evaRow)).toBe(true)
    await call('gridex_record_customer_restriction_exception_v1', company, restrictionId, gdprHandler,
      { operation: 'communications', ground: 'legal_claims', documentation: 'Underlaget behövs för kundens rättsliga anspråk.', evidenceReference: 'F-78' })
    expect(await statusOf('manual_email_outbox', evaRow)).toEqual({ status: 'queued', blocked_reason: null })
  })

  it('webhooks: behandlingstypen följer händelsetypen och mottagarslaget', async () => {
    const partnerData = await webhookRow(eva, 'partner_api'), websiteData = await webhookRow(eva, 'website')
    const partnerQuote = await webhookRow(eva, 'partner_api', company, 'quote.created')
    const websiteQuote = await webhookRow(eva, 'website', company, 'quote.created')
    const partnerApplication = await webhookRow(eva, 'partner_api', company, 'customer_application.status_changed')
    const websiteApplication = await webhookRow(eva, 'website', company, 'customer_application.status_changed')
    const partnerRestriction = await restrict(eva, ['partner_export'])
    expect(await restricted('webhook_deliveries', partnerData)).toBe(true)
    expect(await restricted('webhook_deliveries', websiteData)).toBe(true)
    expect(await restricted('webhook_deliveries', partnerQuote)).toBe(true)
    expect(await restricted('webhook_deliveries', partnerApplication)).toBe(true)
    expect(await restricted('webhook_deliveries', websiteQuote)).toBe(false)
    expect(await restricted('webhook_deliveries', websiteApplication)).toBe(false)
    await liftRestriction(partnerRestriction)
    await restrict(eva, ['communications'])
    expect(await restricted('webhook_deliveries', partnerData)).toBe(false)
    expect(await restricted('webhook_deliveries', partnerQuote)).toBe(false)
    expect(await restricted('webhook_deliveries', partnerApplication)).toBe(false)
    expect(await restricted('webhook_deliveries', websiteQuote)).toBe(true)
    expect(await restricted('webhook_deliveries', websiteApplication)).toBe(true)
  })

  it('webhooks: en oklassad händelsetyp ger fel (fail closed), även utan begränsning', async () => {
    const unknown = await webhookRow(bo, 'website', company, 'customer.secret_internal')
    await expect(restricted('webhook_deliveries', unknown)).rejects.toThrow('webhook_event_type_unclassified')
    await expect(restricted('webhook_deliveries', unknown, otherCompany)).rejects.toThrow('outbound_restriction_item_not_found')
  })

  it('webhooks: en händelsetyp utan rad för mottagarslaget ger fel (fail closed)', async () => {
    const partnerQuote = await webhookRow(bo, 'partner_api', company, 'quote.created')
    const websiteQuote = await webhookRow(bo, 'website', company, 'quote.created')
    await db.query(`delete from public.webhook_event_processing_classifications where event_type = 'quote.created' and recipient_kind = 'partner'`)
    await expect(restricted('webhook_deliveries', partnerQuote)).rejects.toThrow('webhook_event_recipient_unclassified')
    expect(await restricted('webhook_deliveries', websiteQuote)).toBe(false)
    await expect(restricted('webhook_deliveries', partnerQuote, otherCompany)).rejects.toThrow('outbound_restriction_item_not_found')
  })

  it('webhooks: en prenumeration i ett annat bolag avgör inte mottagarslaget', async () => {
    // A delivery pointing at a foreign subscription is not treated as partner.
    const delivery = await webhookRow(eva, 'website', company, 'quote.created')
    const foreignSubscription = id(seq++)
    await db.query(`insert into public.webhook_subscriptions(id, company_id, name, endpoint_url, metadata)
      values($1, $2, 'Främmande', 'https://annan.example.test/hook', '{"source":"partner_api"}')`, [foreignSubscription, otherCompany])
    await db.query('update public.webhook_deliveries set webhook_subscription_id = $1 where id = $2', [foreignSubscription, delivery])
    await restrict(eva, ['partner_export'])
    expect(await restricted('webhook_deliveries', delivery)).toBe(false)
  })

  it('webhooks: databasens klassificering och fältlistor är identiska med applikationens och täcker varje utsänd typ', async () => {
    const { rows } = await db.query<{ event_type: string; recipient_kind: string; operation: string; purpose: string; allowed_fields: string[] }>(
      'select event_type, recipient_kind, operation, purpose, allowed_fields from public.webhook_event_processing_classifications order by event_type, recipient_kind')
    const expected = Object.fromEntries(Object.entries(WEBHOOK_EVENT_CLASSIFICATIONS).flatMap(([eventType, byKind]) =>
      Object.entries(byKind).map(([kind, c]) => [`${eventType}|${kind}`,
        { operation: c!.operation, purpose: c!.purpose, allowed_fields: [...c!.allowedFields] }])))
    expect(Object.fromEntries(rows.map(({ event_type, recipient_kind, ...rest }) => [`${event_type}|${recipient_kind}`, rest]))).toEqual(expected)
    for (const eventType of [...Object.keys(WEBHOOK_EVENT_REGISTRY), 'supply.started']) {
      expect(WEBHOOK_EVENT_CLASSIFICATIONS[eventType], eventType).toBeDefined()
    }
    for (const eventType of ['customer_application.accepted', 'customer_application.needs_information', 'customer_application.status_changed', 'quote.created', 'quote.validated']) {
      expect(WEBHOOK_EVENT_CLASSIFICATIONS[eventType].website?.operation, eventType).toBe('communications')
      expect(WEBHOOK_EVENT_CLASSIFICATIONS[eventType].partner?.operation, eventType).toBe('partner_export')
    }
    await expect(step(`insert into public.webhook_event_processing_classifications values ('quote.created', 'partner_export', 'x', 'email', array['event_id','event_type'])`))
      .rejects.toThrow()
    await expect(step(`insert into public.webhook_event_processing_classifications values ('quote.other', 'partner_export', 'x', 'partner', array['data'])`))
      .rejects.toThrow()
  })

  it('en webhook som hålls släpps först när begränsningen inte längre gäller', async () => {
    const delivery = await webhookRow(eva, 'website', company, 'customer_application.status_changed')
    const restrictionId = await restrict(eva, ['communications'])
    expect(await holdIfRestricted('webhook_deliveries', delivery)).toBe(true)
    expect(await call('gridex_release_customer_restriction_outbound_holds_v1', company, eva)).toEqual({ released: 0, kept: 1 })
    expect(await statusOf('webhook_deliveries', delivery)).toMatchObject({ status: 'blocked_tenant_state' })
    await liftRestriction(restrictionId)
    expect(await statusOf('webhook_deliveries', delivery)).toEqual({ status: 'queued', blocked_reason: null })
  })

  it('kontrollen är bunden till bolaget: en annan tenants rad eller okänd kanal ger fel, inte ett svar', async () => {
    const foreignRow = await edielRow(foreignCustomer, otherCompany)
    await expect(restricted('ediel_outbox', foreignRow, company)).rejects.toThrow('outbound_restriction_item_not_found')
    await expect(restricted('tenant_email_outbox', foreignRow, otherCompany)).rejects.toThrow('outbound_restriction_channel_unknown')
    await restrict(eva, ['ediel_outbound'])
    expect(await restricted('ediel_outbox', foreignRow, otherCompany)).toBe(false)
  })

  it('en hävning i ett annat bolag släpper inga rader i detta bolag', async () => {
    const evaRow = await edielRow(eva)
    await restrict(eva, ['ediel_outbound'])
    await holdIfRestricted('ediel_outbox', evaRow)
    expect(await call('gridex_release_customer_restriction_outbound_holds_v1', otherCompany, eva)).toEqual({ released: 0, kept: 0 })
    expect(await statusOf('ediel_outbox', evaRow)).toMatchObject({ status: 'blocked_tenant_state' })
  })
})

const audit = async (action: string) => (await db.query<{ entity_id: string }>(
  'select entity_id from public.audit_logs where action = $1', [action])).rows
