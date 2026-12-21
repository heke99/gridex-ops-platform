import { AsyncLocalStorage } from 'node:async_hooks'
import { cache } from 'react'
import { getSupabaseServiceEnv } from '@/lib/env/supabaseServer'
import { CUSTOMER_OWNED_TABLES } from '@/lib/customers/protectedCustomerTables'

// R19 / G2-SKYDDAD-ID. The one place that hides a protected customer from people who read.
// Both database clients send every request through protectedCustomerFetch. While a page is
// rendered, or inside withProtectedCustomerMask, names, numbers, contacts, addresses and
// free text on rows that belong to a protected customer are replaced before any code sees
// them. Jobs, webhooks and server actions work with the real values: they have to, to send
// and to save. A person with the permission sees the values only after opening that customer
// through protectedCustomerAccess, which writes the audit log.

/** Neutral on purpose: ordinary staff see that a handler is needed, not why. */
export const RESTRICTED_CUSTOMER_LABEL = 'Begränsade uppgifter'

type MaskScope = { restricted?: Promise<ReadonlySet<string>>; opened: Set<string>; ownData: boolean; page: boolean }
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
/** Under these keys a plain name belongs to somebody else than the customer. */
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
type Hiding = { nameIsPersonal: boolean; page: boolean }

function maskValue(value: unknown, key: string, hiding: Hiding): unknown {
  if (value === null || value === undefined || value === '') return value
  if (Array.isArray(value)) return value.map(item => maskValue(item, key, hiding))
  if (typeof value === 'object') return maskRow(value as Record<string, unknown>, { ...hiding, nameIsPersonal: !NAMED_THING.test(normal(key)) })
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

/**
 * The shared masking function. A row belongs to a protected customer when it carries that
 * customer's id in any field. For function results, only the object that carries the id is
 * masked, not the whole answer around it.
 */
export function maskProtectedCustomers<T>(value: T, restricted: ReadonlySet<string>, options: { table?: string; page?: boolean } = {}): T {
  if (restricted.size === 0) return value
  const hiding = { page: options.page === true,
    nameIsPersonal: options.table === undefined || options.table === 'customers' || options.table === 'customer_contacts' }
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    if (mentions(node, restricted, options.table !== undefined)) return maskRow(node as Record<string, unknown>, hiding)
    return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]))
  }
  return walk(value) as T
}

/** The register, read past the mask. Every page is read: a list that may miss someone is not used. */
async function readRestrictedCustomers(): Promise<ReadonlySet<string>> {
  const { url, serviceRoleKey } = getSupabaseServiceEnv()
  const found = new Set<string>()
  const pageSize = 1000
  // query-loop-budget: keyset pages of the protected register, max=ceil(active rows/1000)+1
  for (let after = ''; ;) {
    const target = new URL('/rest/v1/customer_protected_identities', url)
    target.search = new URLSearchParams({ select: 'id,customer_id', revoked_at: 'is.null', order: 'id.asc', limit: String(pageSize),
      ...(after ? { id: `gt.${after}` } : {}) }).toString()
    const response = await fetch(target, { headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}` } })
    if (!response.ok) throw new Error('protected_customer_scope_unavailable')
    const rows = await response.json() as { id: string; customer_id: string }[]
    if (!Array.isArray(rows)) throw new Error('protected_customer_scope_unavailable')
    for (const row of rows) found.add(row.customer_id.toLowerCase())
    if (rows.length < pageSize) return found
    after = rows[rows.length - 1].id
  }
}

const MASKED_VALUE = JSON.stringify(RESTRICTED_CUSTOMER_LABEL)
const OWNER = 'gx_protected_owner'
const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'])
const COMPARES = /^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|match|imatch|in|fts|plfts|phfts|wfts)[.(]/
/** Published texts and the companies themselves hold no customers. Public pages that read them stay cacheable. */
const NEVER_CUSTOMERS = /^(companies|legal_[a-z0-9_]+|tenant_legal_[a-z0-9_]+)$/
/** Handler-only functions of the register itself. They check the permission and log on their own. */
const REGISTER_FUNCTION = /protected_(identit|customer|file)/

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
  const url = scope && !scope.ownData ? new URL(input instanceof Request ? input.url : String(input)) : null
  const resource = url ? /\/rest\/v1\/(rpc\/)?([a-z0-9_]+)$/i.exec(url.pathname) : null
  if (!scope || !url || !resource) return fetch(input, init)
  const isFunction = Boolean(resource[1]), table = resource[2]
  if (table === 'customer_protected_identities' || (isFunction ? REGISTER_FUNCTION : NEVER_CUSTOMERS).test(table)) return fetch(input, init)

  const all = await (scope.restricted ??= readRestrictedCustomers())
  const restricted = scope.opened.size ? new Set([...all].filter(id => !scope.opened.has(id))) : all
  if (restricted.size === 0) return fetch(input, init)

  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  let added = false
  if (!isFunction && (table === 'customers' || CUSTOMER_OWNED_TABLES.has(table))) {
    const column = table === 'customers' ? 'id' : 'customer_id'
    const select = url.searchParams.get('select')
    if (select && !/(^|,)\*(,|$)/.test(select) && !/\.(sum|avg|min|max|count)\(\)|(^|,)count\(\)/.test(select)) {
      url.searchParams.set('select', `${select},${OWNER}:${column}`)
      added = true
    }
    // A name, number or address never finds the row, and the row does not count.
    if ((method === 'GET' || method === 'HEAD') && filtersOnPersonalData(url.searchParams)) {
      const others = `not.in.(${[...restricted].join(',')})`
      if (table === 'customers') url.searchParams.append('id', others)
      else url.searchParams.append('or', `(customer_id.is.null,customer_id.${others})`)
    }
  }
  const response = await fetch(input instanceof Request ? new Request(url, input) : url, init)
  if (!response.ok || method === 'HEAD' || !/json/.test(response.headers.get('content-type') ?? '')) return response
  const text = await response.text()
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const reply = (body: string) => new Response(body || null, { status: response.status, statusText: response.statusText, headers })
  if (!text) return reply(text)
  const masked = maskProtectedCustomers(JSON.parse(text) as unknown, restricted, { page: scope.page, ...(isFunction ? {} : { table }) })
  if (added) for (const row of Array.isArray(masked) ? masked : [masked]) if (row && typeof row === 'object') delete (row as Record<string, unknown>)[OWNER]
  return reply(JSON.stringify(masked))
}
