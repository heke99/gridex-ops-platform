// Synthetic reference integration for an organization's own support page ("Mina sidor").
// Server-side only: GRIDEX_API_KEY must never reach the browser. Contract 2026-10-02.4.
//
// Flow: the organization's backend authenticates its end customer itself, then calls Gridex on
// that customer's behalf with the linked portal user id. Gridex only returns content that staff
// explicitly made customer-visible; internal notes and call logs are never returned.
import { randomUUID } from 'node:crypto'

function retryAfterSeconds(value) {
  if (value === null) return null
  const seconds = Number(value)
  return Number.isInteger(seconds) && seconds >= 0 ? seconds : null
}

/**
 * @param {{
 *   baseUrl: string,
 *   apiKey: string,
 *   portalUserId: string,
 *   customerAssertion?: () => string | Promise<string>,
 *   fetchImpl?: typeof fetch,
 * }} options
 * `baseUrl` is required: pass your test environment explicitly. There is no production default.
 * `customerAssertion` is required when the organization enforces signed customer assertions. It is
 * called for every request (including retries) and must return a new assertion with a new `jti`
 * for the verified end customer.
 */
export function createSupportClient({ baseUrl, apiKey, portalUserId, customerAssertion, fetchImpl = fetch }) {
  if (!baseUrl) throw new Error('GRIDEX_API_BASE_URL is required; there is no production default')
  if (!apiKey) throw new Error('GRIDEX_API_KEY is required (server-side only)')
  if (!portalUserId) throw new Error('An actively linked portal user id is required')

  async function request(method, path, body, idempotencyKey) {
    const headers = {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      'x-gridex-customer-portal-user-id': portalUserId,
      'x-gridex-auth-user-id': portalUserId,
    }
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey
    if (customerAssertion) headers['x-gridex-customer-assertion'] = await customerAssertion()
    const response = await fetchImpl(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    // Keep transport facts before reading the body: a proxy or platform error may not be JSON.
    const status = response.status
    const requestId = response.headers.get('x-request-id')
    const retryAfter = retryAfterSeconds(response.headers.get('retry-after'))
    const text = await response.text()
    let payload = null
    try { payload = text ? JSON.parse(text) : null } catch { payload = null }
    if (!response.ok) {
      const structured = payload !== null && typeof payload?.error === 'object'
      const error = new Error(structured ? payload.error.message : `HTTP ${status}`)
      error.status = status
      error.code = structured ? payload.error.code ?? null : null
      error.retryable = structured ? payload.error.retryable === true : status === 429 || status >= 500
      error.requestId = (structured ? payload.request_id : null) ?? requestId
      error.retryAfterSeconds = retryAfter
      // transport: true means no structured API error was returned (for example a gateway 503).
      error.transport = !structured
      throw error
    }
    if (payload === null) {
      const error = new Error(`HTTP ${status} without a JSON body`)
      Object.assign(error, { status, code: null, requestId, retryAfterSeconds: retryAfter, transport: true })
      throw error
    }
    return { payload, response }
  }

  async function call(method, path, body, idempotencyKey) {
    return (await request(method, path, body, idempotencyKey)).payload
  }

  async function readPage(path) {
    const { payload, response } = await request('GET', path)
    return { body: payload, nextCursor: response.headers.get('X-Gridex-Next-Cursor') }
  }

  const casePath = (caseReference) => `/api/v1/customer/support/cases/${encodeURIComponent(caseReference)}`

  return {
    /** Lists the customer's support cases (newest first). Pass page.next_cursor to continue. */
    listCases: (cursor) => call('GET', `/api/v1/customer/support/cases${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
    /**
     * Opens a case. Create the idempotency key once, before the first attempt, and pass the same
     * key and unchanged input on every retry of this submit (see openCaseWithRetry).
     * @param {{ title: string, message: string, category?: string }} input
     * @param {string} idempotencyKey
     */
    openCase: ({ title, message, category }, idempotencyKey) => {
      if (!idempotencyKey) throw new Error('Pass an idempotency key created before the first attempt')
      return call('POST', '/api/v1/customer/support/cases', { title, message, category }, idempotencyKey)
    },
    /** Case with its customer-visible messages. */
    getCase: (caseReference) => call('GET', casePath(caseReference)),
    /** Case detail and the cursor for continuing its message history. */
    getCasePage: (caseReference) => readPage(casePath(caseReference)),
    /**
     * Reads a message page. Pass nextCursor from getCasePage or listMessages to continue until it is null.
     * @param {string} caseReference
     * @param {string | null} [cursor]
     */
    listMessages: (caseReference, cursor = null) => {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
      return readPage(`${casePath(caseReference)}/messages${query}`)
    },
    /**
     * Adds a message to an open case (closed cases return 409 support_case_closed).
     * Reuse the same key and message when retrying the same reply.
     * @param {string} caseReference
     * @param {string} message
     * @param {string} idempotencyKey
     */
    reply: (caseReference, message, idempotencyKey) => {
      if (!idempotencyKey) throw new Error('Pass an idempotency key created before the first attempt')
      return call('POST', `${casePath(caseReference)}/messages`, { message }, idempotencyKey)
    },
  }
}

/**
 * Opens a case and retries a lost or temporarily failed attempt with the same key and input.
 * A configured customerAssertion supplies a fresh assertion for every attempt.
 */
export async function openCaseWithRetry(client, input, { attempts = 3, delayMs = 1000 } = {}) {
  const idempotencyKey = randomUUID() // created once, before the first attempt
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await client.openCase(input, idempotencyKey)
    } catch (error) {
      const lost = error instanceof TypeError // network failure: the write may have been applied
      if (attempt >= attempts || !(lost || error.retryable === true)) throw error
      const waitSeconds = typeof error.retryAfterSeconds === 'number' ? error.retryAfterSeconds : null
      await new Promise((resolve) => setTimeout(resolve, waitSeconds === null ? delayMs : waitSeconds * 1000))
    }
  }
}

// Example run against a synthetic test environment (never production):
//   GRIDEX_API_BASE_URL=https://<your-test-environment> GRIDEX_API_KEY=... GRIDEX_PORTAL_USER_ID=... \
//     node docs/examples/tenant-support-reference-client.mjs           # read-only check
//   ... add --open-synthetic-case to also open a synthetic support case
if (import.meta.url === `file://${process.argv[1]}`) {
  const client = createSupportClient({
    baseUrl: process.env.GRIDEX_API_BASE_URL,
    apiKey: process.env.GRIDEX_API_KEY,
    portalUserId: process.env.GRIDEX_PORTAL_USER_ID,
    // customerAssertion: () => signCustomerAssertionForVerifiedCustomer(), // when your organization requires it
  })
  const cases = await client.listCases()
  console.log('read check ok', cases.data.length, 'case(s)')
  if (process.argv.includes('--open-synthetic-case')) {
    const opened = await openCaseWithRetry(client, { title: 'Fråga om faktura', message: 'Syntetiskt testärende.' })
    console.log('opened', opened.data.case_reference, opened.data.status)
    const detail = await client.getCase(opened.data.case_reference)
    console.log('messages', detail.data.messages.map((message) => `${message.author_type}: ${message.body}`))
  }
}
