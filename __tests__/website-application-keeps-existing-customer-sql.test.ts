// A website application is filled in by an applicant whose identity is not proven.
// It may be linked to the customer with the same personnummer, but it must never
// change what is stored about that customer. The real onboarding SQL runs in
// PGlite (20261222830000). Two companies; synthetic identities.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { syntheticFacilityId, syntheticPersonnummer } from './helpers/customerMatchReviewDatabase'
import { createWebsiteOnboardingDatabase, KEEP_CUSTOMER_MIGRATION, onboard, publishWebsiteOffer, reserveWebsiteApplication } from './helpers/websiteOnboardingDatabase'

type Row = Record<string, unknown>
const COMPANY = '00000000-0000-4000-8000-0000000083a0'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000083b0'

let db: PGlite
let serial = 100
const one = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows[0]
const row = async (table: string, id: unknown) => (await one(`SELECT to_jsonb(t) AS row FROM public.${table} t WHERE id = $1`, [id])).row as Row
const tasksFor = async (customerId: unknown) => (await db.query<Row>(
  `SELECT company_id, title, description, status, metadata FROM public.customer_operation_tasks WHERE customer_id = $1 AND task_type = 'application_data_difference'`, [customerId])).rows

async function storedCustomer(company = COMPANY, overrides: Row = {}) {
  serial += 1
  const personalNumber = syntheticPersonnummer('19800101', String(serial))
  const fields: Row = {
    company_id: company, status: 'active', customer_type: 'private', first_name: 'Sparad', last_name: 'Kund', full_name: 'Sparad Kund', email: `sparad-${serial}@example.invalid`,
    phone: '070-123 45 67', invoice_email: `faktura-${serial}@example.invalid`, billing_street: 'Sparade gatan 1', billing_postal_code: '111 11', billing_city: 'Stad',
    personal_number: personalNumber, customer_number: `S-${serial}`, ...overrides,
  }
  const keys = Object.keys(fields)
  const id = String((await one(`INSERT INTO public.customers(${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(fields))).id)
  await db.query(`INSERT INTO public.customer_contacts(company_id, customer_id, type, email, is_primary) VALUES ($1, $2, 'primary', $3, true)`, [company, id, fields.email])
  return { id, personalNumber, fields }
}

const stranger = (personalNumber: string): Row => ({
  personal_number: personalNumber, first_name: 'Annan', last_name: 'Person', email: 'annan@example.invalid', phone: null, billing_street: 'Nya gatan 9', billing_postal_code: '99999', billing_city: 'Annanstans',
})

beforeAll(async () => {
  db = await createWebsiteOnboardingDatabase([KEEP_CUSTOMER_MIGRATION])
  await db.query(`INSERT INTO public.companies(id, name, slug, status) VALUES ($1, 'Synthetic A', 'web-a', 'active'), ($2, 'Synthetic B', 'web-b', 'active')`, [COMPANY, OTHER_COMPANY])
  await publishWebsiteOffer(db, COMPANY)
  await publishWebsiteOffer(db, OTHER_COMPANY)
}, 60000)
afterAll(async () => { await db?.close() })

describe('an application with an existing customer\'s personnummer', () => {
  it('is linked but changes nothing on the customer, also when the command asks for an update', async () => {
    const stored = await storedCustomer()
    const before = await row('customers', stored.id)
    const { command, applicationId } = await reserveWebsiteApplication(db, COMPANY, { customer: stranger(stored.personalNumber) })

    const result = await onboard(db, command)

    expect(result).toMatchObject({ ok: true, customer_id: stored.id, created_new_customer: false, existing_customer_kept: true, existing_site_kept: false, contact_id: null, address_id: null })
    expect(await row('customers', stored.id)).toEqual(before)
    expect(await row('website_customer_applications', applicationId)).toMatchObject({ customer_id: stored.id, contract_id: result.contract_id })
    // The new site and the contract are added.
    expect(await row('customer_sites', result.site_id)).toMatchObject({ customer_id: stored.id, street: 'Ansökansgatan 1' })
  })

  it('adds no primary contact and no billing address that would redirect the customer\'s other mail', async () => {
    const stored = await storedCustomer()
    const { command } = await reserveWebsiteApplication(db, COMPANY, { customer: stranger(stored.personalNumber) })

    await onboard(db, command)

    expect((await db.query('SELECT email, is_primary FROM public.customer_contacts WHERE customer_id = $1', [stored.id])).rows).toEqual([{ email: stored.fields.email, is_primary: true }])
    expect(await one('SELECT count(*)::int n FROM public.customer_addresses WHERE customer_id = $1', [stored.id])).toEqual({ n: 0 })
  })

  it('keeps an existing site and metering point unchanged', async () => {
    const stored = await storedCustomer()
    const facility = syntheticFacilityId(8001)
    const site = String((await one(`INSERT INTO public.customer_sites(company_id, customer_id, site_name, facility_id, status, street, postal_code, city)
      VALUES ($1, $2, 'Hemma', $3, 'active', 'Sparade gatan 1', '11111', 'Stad') RETURNING id`, [COMPANY, stored.id, facility])).id)
    const meter = String((await one(`INSERT INTO public.metering_points(company_id, customer_id, site_id, customer_site_id, meter_point_id, metering_point_id, status, price_area_code)
      VALUES ($1, $2, $3, $3, $4, $4, 'active', 'SE3') RETURNING id`, [COMPANY, stored.id, site, facility])).id)
    const before = [await row('customer_sites', site), await row('metering_points', meter)]
    const { command } = await reserveWebsiteApplication(db, COMPANY, {
      customer: stranger(stored.personalNumber), site: { facility_id: facility, street: 'Påhittad gata 3' }, metering_point: { meter_point_id: facility, metering_point_id: facility, status: 'active', price_area_code: 'SE1' },
    })

    const result = await onboard(db, command)

    expect(result).toMatchObject({ site_id: site, metering_point_id: meter, existing_site_kept: true, existing_metering_point_kept: true })
    expect([await row('customer_sites', site), await row('metering_points', meter)]).toEqual(before)
    expect(result.differing_fields).toContain('site_address')
  })

  it('does not overwrite a customer the portal identity points at either', async () => {
    const stored = await storedCustomer()
    const before = await row('customers', stored.id)
    const { command } = await reserveWebsiteApplication(db, COMPANY, {
      customer: stranger(stored.personalNumber), command: { matching_policy: 'link_selected', existing_customer_id: stored.id },
    })
    await onboard(db, command)
    expect(await row('customers', stored.id)).toEqual(before)
  })
})

describe('staff see what differs', () => {
  it('opens one task that names the fields but holds no personal data', async () => {
    const stored = await storedCustomer()
    const { command, applicationId } = await reserveWebsiteApplication(db, COMPANY, { customer: { ...stranger(stored.personalNumber), phone: '0709999999' } })

    const result = await onboard(db, command)

    expect(result.differing_fields).toEqual(['name', 'email', 'phone', 'billing_address'])
    const tasks = await tasksFor(stored.id)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ company_id: COMPANY, status: 'open', metadata: { source_record_id: applicationId } })
    expect(tasks[0].description).toContain('namn, e-post, telefon, fakturaadress')
    expect(JSON.stringify(tasks[0])).not.toMatch(/annan|0709999999|Nya gatan|sparad-/i)
  })

  it('opens no task when the applicant wrote the same details in another format or left them out', async () => {
    const stored = await storedCustomer()
    const { command } = await reserveWebsiteApplication(db, COMPANY, {
      customer: { personal_number: stored.personalNumber, first_name: 'SPARAD ', last_name: 'kund', email: String(stored.fields.email).toUpperCase(), phone: '+46 70 123 45 67', billing_street: 'sparade  gatan 1', billing_postal_code: '11111', billing_city: 'STAD' },
    })
    expect((await onboard(db, command)).differing_fields).toEqual([])
    expect(await tasksFor(stored.id)).toEqual([])
  })

  it('tells staff when the linked customer is no longer active instead of reactivating the customer', async () => {
    const stored = await storedCustomer(COMPANY, { status: 'terminated' })
    const { command } = await reserveWebsiteApplication(db, COMPANY, { customer: { personal_number: stored.personalNumber, first_name: 'Sparad', last_name: 'Kund', email: stored.fields.email } })
    await onboard(db, command)
    expect((await row('customers', stored.id)).status).toBe('terminated')
    expect((await tasksFor(stored.id))[0].description).toContain('kunden är inte aktiv')
  })
})

describe('unchanged behaviour', () => {
  it('a genuinely new customer gets all submitted data, a primary contact and an address', async () => {
    serial += 1
    const { command } = await reserveWebsiteApplication(db, COMPANY, { customer: stranger(syntheticPersonnummer('19900101', String(serial))) })

    const result = await onboard(db, command)

    expect(result).toMatchObject({ created_new_customer: true, existing_customer_kept: false, differing_fields: [] })
    expect(await row('customers', result.customer_id)).toMatchObject({ full_name: 'Annan Person', email: 'annan@example.invalid', billing_street: 'Nya gatan 9', status: 'active' })
    expect(await row('customer_contacts', result.contact_id)).toMatchObject({ is_primary: true, email: 'annan@example.invalid' })
    expect(result.address_id).toBeTruthy()
    expect(await tasksFor(result.customer_id)).toEqual([])
  })

  it('a replay returns the stored result and adds nothing', async () => {
    const stored = await storedCustomer()
    const { command } = await reserveWebsiteApplication(db, COMPANY, { customer: stranger(stored.personalNumber) })
    const first = await onboard(db, command)
    const second = await onboard(db, command)
    expect(second).toMatchObject({ ...first, quote_existing: true })
    expect(await tasksFor(stored.id)).toHaveLength(1)
  })

  it('another company\'s customer with the same personnummer is neither linked nor touched', async () => {
    const foreign = await storedCustomer(OTHER_COMPANY)
    const before = await row('customers', foreign.id)
    const { command } = await reserveWebsiteApplication(db, COMPANY, { customer: stranger(foreign.personalNumber) })
    const result = await onboard(db, command)
    expect(result).toMatchObject({ created_new_customer: true })
    expect(await row('customers', result.customer_id)).toMatchObject({ company_id: COMPANY })
    expect(await row('customers', foreign.id)).toEqual(before)
    expect(await tasksFor(foreign.id)).toEqual([])
  })

  it('staff channels still update the customer when they ask for it', async () => {
    const stored = await storedCustomer()
    await onboard(db, {
      company_id: COMPANY, channel: 'admin', idempotency_key: `admin:${stored.id}`, matching_policy: 'link_unique', update_existing: true,
      customer: { customer_type: 'private', personal_number: stored.personalNumber, phone: '0701112233' },
    })
    expect(await row('customers', stored.id)).toMatchObject({ phone: '0701112233' })
  })
})
