import { AsyncLocalStorage } from 'node:async_hooks'
import { cache } from 'react'
import { getSupabaseServiceEnv } from '@/lib/env/supabaseServer'
import { CUSTOMER_OWNED_TABLES, MANUAL_MAIL_VIEWS } from '@/lib/customers/protectedCustomerTables'
import { fetchWithDeadline } from '@/lib/supabase/requestDeadline'

// R19 / G2-SKYDDAD-ID. The one place that hides a protected customer from people who read.
// Both database clients send every request through protectedCustomerFetch. While a page is
// rendered, or inside withProtectedCustomerMask, names, numbers, contacts, addresses and
// free text on rows that belong to a protected customer are replaced before any code sees
// them. Jobs, webhooks and server actions work with the real values: they have to, to send
// and to save. A person with the permission sees the values only after opening that customer
// through protectedCustomerAccess, which writes the audit log.

/** Neutral on purpose: ordinary staff see that a handler is needed, not why. */
export const RESTRICTED_CUSTOMER_LABEL = 'Begränsade uppgifter'

/** Every id that points at a protected customer (the customer itself, sites, points, requests) and whose it is. */
type ProtectedLinks = ReadonlyMap<string, string>
type MaskScope = { restricted?: Promise<ProtectedLinks>; opened: Set<string>; ownData: boolean; page: boolean }
const newScope = (page = true): MaskScope => ({ opened: new Set(), ownData: false, page })
const explicitScope = new AsyncLocalStorage<MaskScope>()
// React keeps one value per rendered request. Outside a render the function runs anew every
// time, which is how a job or server action is told apart from a page.
const renderScope = cache(() => newScope())

function currentScope(): MaskScope | null {
  const explicit = explicitScope.getStore()
  if (explicit) return explicit
  const scope = renderScope()
  return scope === renderScope() ? scope : null
}

/**
 * For route handlers and actions that return customer data to a person or another system.
 * E-mail, phone, numbers and addresses become null there, so no reader takes a label for a value.
 */
export function withProtectedCustomerMask<Args extends unknown[], Result>(handler: (...args: Args) => Result): (...args: Args) => Result {
  return (...args) => explicitScope.run(newScope(false), () => handler(...args))
}

/** A signed-in customer, or the holder of a personal signing link, reads their own data. */
export function showsCustomersOwnData(): void {
  const scope = currentScope()
  if (scope) scope.ownData = true
}

/** Called only by protectedCustomerAccess, after the database granted and logged the access. */
export function openProtectedCustomerInView(customerId: string): void {
  currentScope()?.opened.add(customerId.toLowerCase())
}

const normal = (key: string) => key.toLowerCase().replace(/[^a-z0-9åäö]/g, '')
const OTHER_PARTY = /^(currentsupplier|incomingsupplier|movedfromsupplier|supplier|gridowner|networkowner|brp|tenant|sender|receiver|product|template|companyemail|companyphone|companyaddress)/
const FREE_TEXT = /^(title|description|notes?|body|bodytext|bodyhtml|htmlbody|textbody|text|message|messagetext|subject|comments?|(original)?filename|internalnotes|reviewnotes|handlednote|evidencenote|adminnote|resolutionnote|dataretentionnote|(last)?errormessage|snippet|preview|raw|rawpayload|rawtext|rawmessage|edifact|renderedsubject|renderedbody|summary|processsummary|filepath|storagepath|documentpath|payload|label)$/
const EXACT = /^(recipients?|invoicerecipient|to|cc|signer|sitename|invoicereference|identity|legalidentitykey|co|ort|tel|zip|gata|namn|kund|phone|email)$/
const NOT_A_VALUE = /(status|hash|source|method|sha256|version|confidence|warnings|matched|verified|required)$/
const PERSONAL = new RegExp(`(${[
  'firstname', 'lastname', 'fullname', 'givenname', 'familyname', 'surname', 'customername', 'customerlabel', 'contactname', 'signername',
  'recipientname', 'holdername', 'personname', 'accountname', 'displayname', 'fromname', 'toname', 'companyname', 'efternamn', 'förnamn', 'fornamn',
  'email', 'epost', 'mailaddress', 'phonenumber', 'phone', 'mobile', 'mobilenumber', 'telefon', 'mobil', 'telefonnummer',
  'personalnumber', 'personnummer', 'identitynumber', 'ssn', 'orgnumber', 'orgnr', 'orgnummer', 'organizationnumber', 'organisationnumber',
  'organisationsnummer', 'customeridentity', 'last4', 'birthdate', 'dateofbirth',
  'street', 'street1', 'street2', 'streetname', 'address', 'addressline1', 'addressline2', 'addressnormalized', 'adress', 'careof',
  'apartmentnumber', 'postalcode', 'zipcode', 'postnummer', 'postnr', 'postort', 'city', 'municipality',
].join('|')})$`)
const POSITION = /^(latitude|longitude|sweref99x|sweref99y|coordinates|geometry)$/
/** Under these keys a plain name belongs to somebody else than the customer. companySigner is the person who signed for the customer. */
const NAMED_THING = /(compan|tenant|grid|supplier|network|product|plan|legal|scope|campaign|client|template|role|document|module|area|brp|actor|price|owner)/
const EDIFACT_PARTY = /(^|['\n])\s*(NAD|RFF|CTA|COM)\+/
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const NAME_KEYS = ['full_name', 'company_name', 'name', 'first_name', 'last_name'] as const

const isPersonal = (key: string) => {
  const name = normal(key)
  return EXACT.test(name) || FREE_TEXT.test(name) || (!OTHER_PARTY.test(name) && !NOT_A_VALUE.test(name) && PERSONAL.test(name))
}
const isNameOrText = (key: string) => FREE_TEXT.test(normal(key)) || /(name|label|namn|recipients?|kund|signer)$/.test(normal(key))

/** On a page every hidden value carries the label: an empty field would invite somebody to fill it in. */
type Hiding = { companySigner?: boolean; nameIsPersonal: boolean; page: boolean }

function maskValue(value: unknown, key: string, hiding: Hiding): unknown {
  if (value === null || value === undefined || value === '') return value
  if (hiding.companySigner && ['name', 'role'].includes(normal(key))) return RESTRICTED_CUSTOMER_LABEL
  if (Array.isArray(value)) return value.map(item => maskValue(item, key, hiding))
  if (typeof value === 'object') return maskRow(value as Record<string, unknown>, { ...hiding, companySigner: normal(key) === 'companysigner', nameIsPersonal: normal(key) === 'companysigner' || !NAMED_THING.test(normal(key)) })
  if (normal(key) === 'protectedidentity' || POSITION.test(normal(key))) return null
  const personal = isPersonal(key) || (hiding.nameIsPersonal && normal(key) === 'name')
  if (typeof value !== 'string') return personal && typeof value === 'number' ? null : value
  if (UUID.test(value) || (!personal && !EDIFACT_PARTY.test(value))) return value
  return hiding.page || isNameOrText(key) || !personal ? RESTRICTED_CUSTOMER_LABEL : null
}

/** Hides everything personal on one row, nested objects included. Ids, dates, status and customer number stay. */
function maskRow(row: Record<string, unknown>, hiding: Hiding): Record<string, unknown> {
  const masked = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, maskValue(value, key, hiding)]))
  // One name field carries the label, so joined first and last names do not repeat it.
  const names = NAME_KEYS.filter(key => key in row && (row[key] === null || typeof row[key] === 'string') && (key !== 'name' || hiding.nameIsPersonal))
  if (names.some(key => row[key])) names.forEach((key, index) => { masked[key] = index === 0 ? RESTRICTED_CUSTOMER_LABEL : null })
  return masked
}

function mentions(value: unknown, restricted: ReadonlySet<string>, intoArrays: boolean): boolean {
  if (typeof value === 'string') return restricted.has(value.toLowerCase())
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return intoArrays && value.some(item => mentions(item, restricted, true))
  return Object.values(value).some(item => mentions(item, restricted, intoArrays))
}

function namesNoCustomer(row: object): boolean {
  const { customer_id: snake, customerId: camel, [OWNER]: owner } = row as Record<string, unknown>
  return !snake && !camel && !owner
}

/**
 * The shared masking function. A row belongs to a protected customer when it carries that
 * customer's id in any field, or names no customer but points at that customer's site,
 * metering point or request (options.links). For function results, only the object that carries the id is
 * masked, not the whole answer around it.
 */
export function maskProtectedCustomers<T>(value: T, restricted: ReadonlySet<string>, options: { table?: string; page?: boolean; links?: ReadonlySet<string> } = {}): T {
  if (restricted.size === 0) return value
  const { links } = options, deep = options.table !== undefined
  const isHidden = (row: object) => mentions(row, restricted, deep) || (links !== undefined && namesNoCustomer(row) && mentions(row, links, deep))
  const hiding = { page: options.page === true,
    nameIsPersonal: options.table === undefined || options.table === 'customers' || options.table === 'customer_contacts' }
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    if (isHidden(node)) return maskRow(node as Record<string, unknown>, hiding)
    return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]))
  }
  return walk(value) as T
}

/** The register and its links, read past the mask. One answer, so no page of rows can be missed. */
async function readRestrictedCustomers(): Promise<ProtectedLinks> {
  const { url, serviceRoleKey } = getSupabaseServiceEnv()
  const response = await fetchWithDeadline(new URL('/rest/v1/rpc/gridex_protected_customer_links_v1', url), { method: 'POST', body: '{}',
    headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, 'content-type': 'application/json' } })
  if (!response.ok) throw new Error('protected_customer_scope_unavailable')
  const answer = await response.json() as Record<string, string[]> | null
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('protected_customer_scope_unavailable')
  return new Map(Object.entries(answer).flatMap(([customer, ids]) => [customer, ...ids].map(id => [id.toLowerCase(), customer.toLowerCase()])))
}

const MASKED_VALUE = JSON.stringify(RESTRICTED_CUSTOMER_LABEL)
const OWNER = 'gx_protected_owner'
/** What a row without a customer can point at. The row policies of 20261223530000 use the same columns. */
const LINKS: Record<string, readonly string[]> = {
  ediel_messages: ['site_id', 'metering_point_id', 'switch_request_id', 'grid_owner_data_request_id', 'grid_owner_information_request_id', 'outbound_request_id'],
  outbound_requests: ['site_id', 'customer_site_id', 'metering_point_id', 'customer_case_id', 'grid_owner_information_request_id', 'source_id'],
  manual_inbound_messages: ['request_id'],
}
/**
 * A message or mail nobody has linked to a customer may concern a protected one. In a company with a
 * registered protected customer it is hidden until it is linked, unless the reader has the permission.
 * The database decides (20261223580000); a row that names its customer is never asked about.
 */
const UNDECIDED = new Set(['ediel_messages', 'manual_inbound_messages', 'ediel_unresolved_items', 'inbound_email_messages'])
const ROW_ID = `${OWNER}_row`

async function undecidedRows(table: string, ids: string[]): Promise<ReadonlySet<string>> {
  const { url, serviceRoleKey } = getSupabaseServiceEnv()
  const args = { p_table: table, p_ids: ids }
  try {
    // The reader's own session, so the database sees whose permission it is.
    const { createSupabaseServerClient } = await import('@/lib/supabase/server')
    const { data, error } = await (await createSupabaseServerClient() as unknown as { rpc: (name: string, args: object) => PromiseLike<{ data: unknown; error: unknown }> })
      .rpc('gridex_protected_customer_hidden_rows_v1', args)
    if (!error && Array.isArray(data)) return new Set(data.map(String))
  } catch { /* No signed-in reader: asked below as nobody, who has no permission. */ }
  const response = await fetchWithDeadline(new URL('/rest/v1/rpc/gridex_protected_customer_hidden_rows_v1', url), { method: 'POST', body: JSON.stringify(args),
    headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, 'content-type': 'application/json' } })
  const hidden = response.ok ? await response.json() as unknown : null
  if (!Array.isArray(hidden)) throw new Error('protected_customer_scope_unavailable')
  return new Set(hidden.map(String))
}

const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'])
const COMPARES = /^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|match|imatch|in|fts|plfts|phfts|wfts)[.(]/
/** Published texts and the companies themselves hold no customers. Public pages that read them stay cacheable. */
const NEVER_CUSTOMERS = /^(companies|legal_[a-z0-9_]+|tenant_legal_[a-z0-9_]+)$/
/** Handler-only functions of the register itself. They check the permission and log on their own. */
const REGISTER_FUNCTION = /protected_(identit|customer|file|export)/

function filtersOnPersonalData(params: URLSearchParams): boolean {
  for (const [key, value] of params) {
    if (CONTROL.has(key)) continue
    if (/(^|\.)(or|and)$/.test(key)) {
      if ([...value.matchAll(/([a-z0-9_]+)(?:->>?[a-z0-9_]+)*\.((?:not\.)?[a-z]+[.(])/gi)].some(([, column, operator]) => isPersonal(column) && COMPARES.test(operator))) return true
    } else if (isPersonal(key.split('->')[0]) && COMPARES.test(value)) return true
  }
  return false
}

/** The fetch of both database clients. */
export async function protectedCustomerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // A masked value that comes back in a form is refused everywhere, so it never replaces the real one.
  if (typeof init?.body === 'string' && init.body.includes(MASKED_VALUE)) throw new Error('protected_customer_masked_value_not_saved')
  const scope = currentScope()
  const send = (target: RequestInfo | URL) => fetchWithDeadline(target, init, { keepShared: scope?.page === true })
  const url = scope && !scope.ownData ? new URL(input instanceof Request ? input.url : String(input)) : null
  const resource = url ? /\/rest\/v1\/(rpc\/)?([a-z0-9_]+)$/i.exec(url.pathname) : null
  if (!scope || !url || !resource) return send(input)
  const isFunction = Boolean(resource[1])
  // Båda mejlvyerna behåller originalets id och request_id. Fråga om skyddet på
  // originalet även för okopplade mejl, men hämta alltid raderna från den valda vyn.
  const table = !isFunction && MANUAL_MAIL_VIEWS.has(resource[2]) ? 'manual_inbound_messages' : resource[2]
  if (table === 'customer_protected_identities' || (isFunction ? REGISTER_FUNCTION : NEVER_CUSTOMERS).test(table)) return send(input)

  const all = await (scope.restricted ??= readRestrictedCustomers())
  const links = new Set<string>(), restricted = new Set<string>()
  for (const [id, customer] of all) if (!scope.opened.has(customer)) { links.add(id); restricted.add(customer) }
  if (restricted.size === 0) return send(input)

  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const undecided = !isFunction && UNDECIDED.has(table)
  let added = false
  if (undecided && !CUSTOMER_OWNED_TABLES.has(table)) {
    const select = url.searchParams.get('select')
    if (select && !/(^|,)\*(,|$)/.test(select) && !/\.(sum|avg|min|max|count)\(\)|(^|,)count\(\)/.test(select)) { url.searchParams.set('select', `${select},${ROW_ID}:id`); added = true }
  }
  if (!isFunction && (table === 'customers' || CUSTOMER_OWNED_TABLES.has(table))) {
    const column = table === 'customers' ? 'id' : 'customer_id'
    const select = url.searchParams.get('select')
    if (select && !/(^|,)\*(,|$)/.test(select) && !/\.(sum|avg|min|max|count)\(\)|(^|,)count\(\)/.test(select)) {
      url.searchParams.set('select', [select, `${OWNER}:${column}`, ...(LINKS[table] ?? []).map((link, index) => `${OWNER}_${index}:${link}`), ...(undecided ? [`${ROW_ID}:id`] : [])].join(','))
      added = true
    }
    // A name, number or address never finds the row, and the row does not count.
    if ((method === 'GET' || method === 'HEAD') && filtersOnPersonalData(url.searchParams)) {
      const others = `not.in.(${[...restricted].join(',')})`
      if (table === 'customers') url.searchParams.append('id', others)
      else url.searchParams.append('or', `(customer_id.is.null,customer_id.${others})`)
    }
  }
  const response = await send(input instanceof Request ? new Request(url, input) : url)
  if (!response.ok || method === 'HEAD' || !/json/.test(response.headers.get('content-type') ?? '')) return response
  const text = await response.text()
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const reply = (body: string) => new Response(body || null, { status: response.status, statusText: response.statusText, headers })
  if (!text) return reply(text)
  let answer = JSON.parse(text) as unknown
  if (undecided) {
    const rows = (Array.isArray(answer) ? answer : [answer]).filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
    const idOf = (row: Record<string, unknown>) => String(row[ROW_ID] ?? row.id ?? '')
    const linked = (row: Record<string, unknown>) => Boolean(row.customer_id ?? row[OWNER]) || (LINKS[table] ?? []).some((link, index) => row[`${OWNER}_${index}`] ?? row[link])
    const ids = [...new Set(rows.filter(row => !linked(row)).map(idOf).filter(id => UUID.test(id)))]
    const hidden = ids.length ? await undecidedRows(table, ids) : new Set<string>()
    if (hidden.size) {
      const hide = (row: unknown) => row && typeof row === 'object' && hidden.has(idOf(row as Record<string, unknown>)) ? maskRow(row as Record<string, unknown>, { page: scope.page, nameIsPersonal: true }) : row
      answer = Array.isArray(answer) ? answer.map(hide) : hide(answer)
    }
  }
  const masked = maskProtectedCustomers(answer, restricted, { page: scope.page, links, ...(isFunction ? {} : { table }) })
  if (added) for (const row of Array.isArray(masked) ? masked : [masked]) if (row && typeof row === 'object') {
    for (const key of Object.keys(row)) if (key.startsWith(OWNER)) delete (row as Record<string, unknown>)[key]
  }
  return reply(JSON.stringify(masked))
}
