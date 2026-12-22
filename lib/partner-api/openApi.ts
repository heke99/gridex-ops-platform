import { API_ORDER_SOURCES, OFFER_SENT_METHODS } from '@/lib/customer-contracts/salesChannel'
import { withPartnerRateLimitResponses } from './rateLimitContract'
import { POA_PURPOSE_LABELS, POA_PURPOSE_ORDER } from '@/lib/customers/poaPurposes'
export const PARTNER_API_VERSION = '2026-08-17.1'
export const PARTNER_API_BASE_URL = 'https://app.gridex.se/api/partner/v1'

const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  },
}

const idempotencyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  schema: { type: 'string', minLength: 8, maxLength: 200 },
  description: 'Unique key for the business write. Reuse the same key only when retrying the same request. A completed write replays its stored result. `503 idempotency_completion_uncertain` means the write may already be saved: retry with the same key and payload, never with a new key.',
}

/**
 * What a power of attorney uploaded through this API covers (owner decision 2026-12-19):
 * the same rights as every other Gridex fullmakt, named with the shared customer wording.
 */
export const PARTNER_POA_COVERAGE_DESCRIPTION = 'A power of attorney with transaction_type SWITCH covers the same as every other Gridex fullmakt: '
  + 'the supplier switch, customer and facility data from the grid owner (including requesting the facility id, anläggnings-id), and the '
  + 'customer\'s current contract from the current supplier (including when binding and notice end and when the customer can switch). '
  + 'A power of attorney with transaction_type MOVE_OUT covers the move-out and the same information: customer and facility data from the grid owner '
  + '(including the anläggnings-id) and the customer\'s current contract from the current supplier (including when binding and notice end and '
  + 'when the customer can move). MOVE_OUT never covers the supplier switch. '
  + 'Send facility_information_lookup=true only when the customer\'s document also allows facility lookup; metering data from the grid owner is then '
  + 'included, with either transaction type. Gridex stores this list as declared by you for the uploaded document; it is not Gridex\'s signed text, '
  + 'and the uploaded document must give the customer\'s consent to each listed purpose. `purposes` in the response states what the stored power of attorney covers.'

const customerId = { $ref: '#/components/parameters/CustomerId' }
const siteId = { $ref: '#/components/parameters/SiteId' }

export const partnerOpenApi = withPartnerRateLimitResponses({
  openapi: '3.1.0',
  info: {
    title: 'Gridex Partner API',
    version: PARTNER_API_VERSION,
    description:
      'Small backend-to-backend API for contract registration, customer/site data, invoices, measurements and change notifications. Gridex configures the company, API credential, permissions and default published offer outside the API.',
  },
  servers: [{ url: PARTNER_API_BASE_URL }],
  security: [{ BearerAuth: [] }],
  paths: {
    '/contract': {
      post: {
        summary: 'Create contract',
        description: 'Combined registration. Creates the customer, site and contract in one transaction. A power of attorney may be included; it covers the same as an uploaded power of attorney (see power_of_attorney.purposes in the response). The site electricity type must match the selected published offer; a mismatch returns 422 site_offer_direction_mismatch before registration or document upload. An unavailable canonical offer direction returns 503 offer_direction_unavailable. '
          + 'The contract is created unsigned and binds nobody until the customer signs it. Send send_signing_link=true to e-mail the customer a link where the customer sees the agreement and signs it; sales_channel is then required (422 sales_channel_required), because the law asks for more when you called the customer or sold at the customer\'s home. When the offer\'s price or settlement uses quarter-hour (or hourly) values, whatever its contract type, the customer gives the separate consent to quarter-hour pricing after the risk information when signing; a signed contract without it is refused (422 dynamic_price_consent_required). The signed contract and its confirmation show the consent with the risk information version and the time it was given.',
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateContractRequest' },
            },
          },
        },
        responses: {
          '201': {
            description: 'Contract created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateContractResponse' } } },
          },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '409': errorResponse,
          '413': errorResponse,
          '422': errorResponse,
          '503': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/customer': {
      post: {
        summary: 'Create customer',
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CustomerInput' } } },
        },
        responses: {
          '201': { description: 'Customer created', content: { 'application/json': { schema: { $ref: '#/components/schemas/EntityResponse' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '409': errorResponse,
          '422': errorResponse,
        },
      },
    },
    '/customer/{customer_id}/site': {
      post: {
        summary: 'Create site',
        parameters: [customerId, idempotencyHeader],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SiteInput' } } },
        },
        responses: {
          '201': { description: 'Site created', content: { 'application/json': { schema: { $ref: '#/components/schemas/EntityResponse' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '409': errorResponse,
          '422': errorResponse,
        },
      },
    },
    '/customer/{customer_id}/site/{site_id}/powerofattorney': {
      post: {
        summary: 'Upload power of attorney',
        description: PARTNER_POA_COVERAGE_DESCRIPTION,
        parameters: [customerId, siteId, idempotencyHeader],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PowerOfAttorneyInput' } } },
        },
        responses: {
          '201': { description: 'Power of attorney created, with its first and last valid day', content: { 'application/json': { schema: { $ref: '#/components/schemas/PowerOfAttorneyCreated' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '409': errorResponse,
          '413': errorResponse,
          '422': errorResponse,
        },
      },
      get: {
        summary: 'Get power of attorney',
        description: 'Returns the latest power of attorney for the site. By default the stored PDF is returned as base64. Send `include_document=false` to check status and validity only: the file is then not read, `file_base64`/`file_extension` are null and `document_available` states whether a document is stored.',
        parameters: [
          customerId,
          siteId,
          { name: 'include_document', in: 'query', required: false, schema: { type: 'boolean', default: true }, description: 'false omits the file content and adds document_available. Any value other than true/false returns 422 include_document_invalid.' },
        ],
        responses: {
          '200': { description: 'Power of attorney', content: { 'application/json': { schema: { $ref: '#/components/schemas/PowerOfAttorney' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '422': errorResponse,
        },
      },
    },
    '/contract/{contract_id}/state': {
      get: {
        summary: 'Get contract state',
        parameters: [{ $ref: '#/components/parameters/ContractId' }],
        responses: {
          '200': { description: 'Contract state', content: { 'application/json': { schema: { $ref: '#/components/schemas/ContractState' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/customer/{customer_id}': {
      get: {
        summary: 'Get customer',
        parameters: [customerId],
        responses: {
          '200': { description: 'Customer', content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/customer/{customer_id}/site/{site_id}': {
      get: {
        summary: 'Get site',
        parameters: [customerId, siteId],
        responses: {
          '200': { description: 'Site', content: { 'application/json': { schema: { $ref: '#/components/schemas/Site' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/customer/{customer_id}/site/{site_id}/invoice': {
      get: {
        summary: 'List invoices for site',
        description:
          'Returns invoices of contracts belonging to the requested site, newest first (issued_at descending, invoices without issued_at last), at most 100 per page. The site filter is applied before the page limit. Without `cursor` the response is the first page, identical to earlier V1 behaviour. When more invoices exist the response carries `X-Gridex-Next-Cursor`; send it unchanged as `cursor` with the same from_date/to_date to continue. The cursor is opaque and bound to the API company, customer, site and date filter; a modified or foreign cursor returns 400 invalid_cursor. Only invoices with status issued, sent, paid, overdue, cancelled or credited are returned (drafts and failed invoices never are; the same applies to invoice detail and PDF). from_date/to_date and invoice_date are Europe/Stockholm calendar dates. If both filters are present, from_date must be on or before to_date.',
        parameters: [
          customerId,
          siteId,
          { name: 'from_date', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to_date', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'cursor', in: 'query', required: false, schema: { type: 'string' }, description: 'Opaque continuation value from X-Gridex-Next-Cursor of the previous page.' },
        ],
        responses: {
          '200': {
            description: 'Invoices',
            headers: { 'X-Gridex-Next-Cursor': { description: 'Present only when another page exists.', schema: { type: 'string' } } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceList' } } },
          },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '422': { ...errorResponse, description: 'Invalid date filter. A reversed range returns invoice_date_range_invalid.' },
        },
      },
    },
    '/invoice/{invoice_id}': {
      get: {
        summary: 'Get invoice',
        parameters: [{ $ref: '#/components/parameters/InvoiceId' }],
        responses: {
          '200': { description: 'Invoice', content: { 'application/json': { schema: { $ref: '#/components/schemas/Invoice' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
        },
      },
    },
    '/invoice/{invoice_id}/pdf': {
      get: {
        summary: 'Get invoice PDF',
        parameters: [{ $ref: '#/components/parameters/InvoiceId' }],
        responses: {
          '200': { description: 'Invoice PDF', content: { 'application/json': { schema: { $ref: '#/components/schemas/PdfDocument' } } } },
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '413': errorResponse,
          '502': { ...errorResponse, description: 'The stored invoice document failed PDF validation (`invoice_pdf_invalid_document`).' },
          '503': { ...errorResponse, description: 'Invoice PDF Storage could not be verified (`invoice_pdf_storage_unavailable`). Retry the same request later.' },
        },
      },
    },
    '/customer/{customer_id}/site/{site_id}/measurement': {
      get: {
        summary: 'Get measurements',
        description:
          'Returns only values inside the customer\'s confirmed supply periods: values outside them, for example a previous customer\'s consumption on the same metering point or values before the customer\'s supply started, are not returned. Returns only the current revision of each interval (replaced, superseded and void corrections are excluded before the row limit), so a corrected interval appears once. `value` is always the canonical kWh quantity normalized at ingest (Wh/MWh sources are converted once at ingest and never again) and `unit` is always kWh. `type` is the gross direction CONSUMPTION or PRODUCTION; net series (net_consumption/net_production) are not part of this response, so they are never mislabelled as or added to gross values. from_date/to_date are Europe/Stockholm calendar days: intervals with period_start from 00:00 local on from_date up to (excluding) 00:00 local on the day after to_date, so the last interval of the day is included and DST days have 23 or 25 hourly values. Optional pagination: without `page_size` and `cursor` the complete range is returned in one response, unchanged from earlier V1 behaviour; clients that do not paginate should keep requests to at most 31 days at 15m resolution to bound the response size. Send `page_size` (1-1000) to receive at most that many values, ordered by timestamp, plus `next_cursor` (also in `X-Gridex-Next-Cursor`). Send `next_cursor` unchanged as `cursor` with the same from_date, to_date and resolution to continue; the walk is complete when `next_cursor` is null. A page may contain fewer than `page_size` values, or none, and still carry `next_cursor`: values outside the customer\'s supply periods are removed from a page after it is read, so always follow `next_cursor` until it is null. The cursor is opaque and bound to the API company, customer, site, date range and resolution; a modified or foreign cursor returns 400 invalid_cursor. Pages continue strictly after the last scanned value, so a value is neither repeated nor skipped when earlier values change between pages; pages are not an atomic snapshot.',
        parameters: [
          customerId,
          siteId,
          { name: 'from_date', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'to_date', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'resolution', in: 'query', schema: { type: 'string', enum: ['15m', '1h'], default: '1h' } },
          { name: 'page_size', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 1000 }, description: 'Enables pagination. Invalid values return 422 page_size_invalid.' },
          { name: 'cursor', in: 'query', required: false, schema: { type: 'string' }, description: 'Opaque next_cursor of the previous page. Enables pagination (page_size defaults to 1000).' },
        ],
        responses: {
          '200': { description: 'Complete measurements for the requested supported interval within the customer\'s confirmed supply periods. Backend pagination is drained; results are never silently truncated. A failed or bounded-out read returns 503 measurement_read_incomplete. Concurrent writes are not represented by an atomic snapshot. In paginated mode the response holds one page and next_cursor; a page can be empty and still have next_cursor.', headers: { 'X-Gridex-Next-Cursor': { description: 'Paginated mode only: present when next_cursor is not null.', schema: { type: 'string' } } }, content: { 'application/json': { schema: { $ref: '#/components/schemas/MeasurementResponse' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '404': errorResponse,
          '422': errorResponse,
          '503': errorResponse,
        },
      },
    },
    '/webhook/subscription': {
      post: {
        summary: 'Create webhook subscription',
        description: 'Registers one event subscription. target_url must be a public HTTPS endpoint. The signing secret is supplied by the partner and stored in Gridex Vault.',
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/WebhookSubscriptionInput' } } },
        },
        responses: {
          '201': { description: 'Webhook subscription created', content: { 'application/json': { schema: { $ref: '#/components/schemas/EntityResponse' } } } },
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '409': errorResponse,
          '422': errorResponse,
        },
      },
    },
  },
  webhooks: {
    resourceChanged: {
      post: {
        summary: 'Signed change notification',
        description: 'Treat the webhook as a signal. Verify the HMAC-SHA256 signature, then call the relevant GET endpoint for current state.',
        security: [],
        parameters: [
          { name: 'x-gridex-timestamp', in: 'header', required: true, schema: { type: 'string' } },
          { name: 'x-gridex-signature', in: 'header', required: true, schema: { type: 'string', pattern: '^sha256=' } },
          { name: 'x-gridex-event-id', in: 'header', required: true, schema: { type: 'string' } },
          { name: 'x-gridex-delivery-id', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/WebhookNotification' } } },
        },
        responses: { '200': { description: 'Receiver accepted the notification' } },
      },
    },
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'Server-side Gridex API key. Never expose it in a browser or mobile application.',
      },
    },
    parameters: {
      CustomerId: { name: 'customer_id', in: 'path', required: true, schema: { type: 'string' }, description: 'Opaque entity_id returned by the Partner API.' },
      SiteId: { name: 'site_id', in: 'path', required: true, schema: { type: 'string' }, description: 'Opaque entity_id returned by the Partner API.' },
      ContractId: { name: 'contract_id', in: 'path', required: true, schema: { type: 'string' }, description: 'Opaque entity_id returned by the Partner API.' },
      InvoiceId: { name: 'invoice_id', in: 'path', required: true, schema: { type: 'string' }, description: 'Opaque entity_id returned by the Partner API.' },
    },
    schemas: {
      EntityResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id'],
        properties: { entity_id: { type: 'string' } },
      },
      CustomerInput: {
        type: 'object',
        additionalProperties: false,
        required: ['soc_id', 'customer_type', 'email'],
        properties: {
          first_name: { type: 'string' },
          last_name: { type: 'string' },
          soc_id: { type: 'string', description: 'Personal identity number for PRIVATE or organisation number for COMPANY.' },
          customer_type: { type: 'string', enum: ['PRIVATE', 'COMPANY'] },
          company_name: { type: 'string' },
          invoice_address: { type: 'string' },
          zip_code: { type: 'string' },
          city: { type: 'string' },
          country: { type: 'string', default: 'SE' },
          email: { type: 'string', format: 'email' },
          cell_phone: { type: 'string' },
        },
      },
      Customer: {
        type: 'object',
        additionalProperties: false,
        description: 'Customer as returned by GET. A closed response object: every field is always present; fields not stored for the customer are null.',
        required: [
          'entity_id', 'first_name', 'last_name', 'soc_id', 'customer_type', 'company_name',
          'invoice_address', 'zip_code', 'city', 'country', 'email', 'cell_phone',
        ],
        properties: {
          entity_id: { type: 'string' },
          first_name: { type: ['string', 'null'] },
          last_name: { type: ['string', 'null'] },
          soc_id: { type: ['string', 'null'], description: 'Personal identity number for PRIVATE or organisation number for COMPANY.' },
          customer_type: { type: 'string', enum: ['PRIVATE', 'COMPANY'] },
          company_name: { type: ['string', 'null'] },
          invoice_address: { type: ['string', 'null'] },
          zip_code: { type: ['string', 'null'] },
          city: { type: ['string', 'null'] },
          country: { type: ['string', 'null'] },
          email: { type: ['string', 'null'] },
          cell_phone: { type: ['string', 'null'] },
        },
      },
      SiteInput: {
        type: 'object',
        additionalProperties: false,
        required: ['address', 'zip_code', 'city', 'site_electricity_type'],
        properties: {
          address: { type: 'string' },
          zip_code: { type: 'string' },
          city: { type: 'string' },
          country: { type: 'string', default: 'SE' },
          site_electricity_type: { type: 'string', enum: ['CONSUMPTION', 'PRODUCTION'] },
        },
      },
      Site: {
        type: 'object',
        additionalProperties: false,
        description: 'Site as returned by GET. A closed response object: every field is always present; address fields not stored for the site are null.',
        required: ['entity_id', 'address', 'zip_code', 'city', 'country', 'site_electricity_type'],
        properties: {
          entity_id: { type: 'string' },
          address: { type: ['string', 'null'] },
          zip_code: { type: ['string', 'null'] },
          city: { type: ['string', 'null'] },
          country: { type: ['string', 'null'] },
          site_electricity_type: { type: 'string', enum: ['CONSUMPTION', 'PRODUCTION'] },
        },
      },
      PowerOfAttorneyInput: {
        type: 'object',
        additionalProperties: false,
        required: ['poa_type', 'transaction_type', 'file_base64', 'file_extension'],
        properties: {
          poa_type: { type: 'string', enum: ['WEB', 'PAPER', 'AUDIO'] },
          transaction_type: { type: 'string', enum: ['SWITCH', 'MOVE_OUT'] },
          file_base64: { type: 'string', description: 'Signed PDF encoded as base64. Maximum decoded size 5 MB. The file must be a readable PDF document (header, cross-reference, catalog and at least one page); otherwise 422 poa_file_signature_invalid and nothing is stored. Structural validation does not verify a digital signature.' },
          file_extension: { type: 'string', enum: ['pdf'] },
          validity: { $ref: '#/components/schemas/PowerOfAttorneyValidityInput' },
          facility_information_lookup: { type: 'boolean', default: false,
            description: 'Optional. true when the uploaded document also allows facility lookup: metering data from the grid owner is added to what the '
              + 'power of attorney covers, with transaction_type SWITCH or MOVE_OUT. '
              + 'A value that is not a boolean returns 422 poa_facility_lookup_invalid.' },
        },
      },
      PowerOfAttorneyPurpose: {
        type: 'object',
        additionalProperties: false,
        required: ['code', 'text'],
        description: 'One purpose the stored power of attorney covers, with the wording Gridex uses towards the customer (Swedish).',
        properties: {
          code: { type: 'string', enum: [...POA_PURPOSE_ORDER] },
          text: { type: 'string', examples: [POA_PURPOSE_LABELS.grid_owner_data] },
        },
      },
      PowerOfAttorneyPurposes: {
        type: 'array',
        description: PARTNER_POA_COVERAGE_DESCRIPTION,
        items: { $ref: '#/components/schemas/PowerOfAttorneyPurpose' },
      },
      PowerOfAttorneyValidityInput: {
        type: 'object',
        additionalProperties: false,
        description: 'Optional. How long the power of attorney is valid. Omitted: from the acceptance day for 12 months, through the day before the same date 12 months later. '
          + 'Validated on the server; an invalid choice returns 422 power_of_attorney_validity_invalid, a period that has already ended (its last valid day is before today, Europe/Stockholm; a period ending today is accepted) 422 power_of_attorney_validity_elapsed, and nothing is stored. '
          + 'The default period is refused the same way when it has already ended (field accepted_at). A retry with the same Idempotency-Key replays its original answer.',
        properties: {
          starts: { type: 'string', enum: ['on_signing', 'fixed_date'], default: 'on_signing', description: 'on_signing: the acceptance day. fixed_date: start_date.' },
          start_date: { type: 'string', format: 'date', description: 'Required with starts=fixed_date. Not before the acceptance day (Europe/Stockholm).' },
          ends: { type: 'string', enum: ['months', 'end_date'], default: 'months' },
          months: { type: 'integer', minimum: 1, maximum: 36, default: 12, description: 'With ends=months: valid through the day before the same date this many months after the start.' },
          end_date: { type: 'string', format: 'date', description: 'Required with ends=end_date: the last valid day (inclusive), within 36 months of the start.' },
        },
      },
      PowerOfAttorneyCreated: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'valid_from', 'valid_until', 'purposes'],
        properties: {
          entity_id: { type: 'string' },
          valid_from: { type: ['string', 'null'], format: 'date', description: 'First valid day (Europe/Stockholm).' },
          valid_until: { type: ['string', 'null'], format: 'date', description: 'Last valid day, inclusive (Europe/Stockholm).' },
          purposes: { $ref: '#/components/schemas/PowerOfAttorneyPurposes' },
        },
      },
      PowerOfAttorney: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'poa_type', 'transaction_type', 'file_base64', 'file_extension'],
        properties: {
          entity_id: { type: 'string' },
          poa_type: { type: 'string', enum: ['WEB', 'PAPER', 'AUDIO'] },
          transaction_type: { type: 'string', enum: ['SWITCH', 'MOVE_OUT'] },
          file_base64: { type: ['string', 'null'] },
          file_extension: { type: ['string', 'null'] },
          document_available: { type: 'boolean', description: 'Present only when include_document=false: whether a document is stored.' },
          status: { type: 'string', description: 'Effective status: expired from the validity boundary, revoked when revoked.' },
          valid_from: { type: ['string', 'null'] },
          valid_to: { type: ['string', 'null'] },
          revoked_at: { type: ['string', 'null'] },
          purposes: { $ref: '#/components/schemas/PowerOfAttorneyPurposes' },
        },
      },
      CreateContractRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['customer', 'site'],
        properties: {
          customer: { $ref: '#/components/schemas/CustomerInput' },
          site: { $ref: '#/components/schemas/SiteInput' },
          power_of_attorney: { $ref: '#/components/schemas/PowerOfAttorneyInput' },
          sales_channel: { $ref: '#/components/schemas/SalesChannelInput' },
          send_signing_link: { type: 'boolean', default: false, description: 'Optional. true e-mails the customer a signing link for the new contract. A value that is not a boolean returns 422 send_signing_link_invalid.' },
        },
      },
      SalesChannelInput: {
        type: 'object',
        additionalProperties: false,
        required: ['channel'],
        description: 'How the contract was sold. Never assumed: a missing or unknown channel returns 422 sales_channel_required when it is needed (send_signing_link=true, or a contract registered as accepted). Evidence for another channel than the stated one returns 422 sales_channel_invalid.',
        properties: {
          channel: { type: 'string', enum: Object.keys(API_ORDER_SOURCES), description: 'web: the customer ordered on a website. telephone_company_initiative: you or the electricity supplier called the customer. telephone_customer_initiative: the customer called. off_premises: at the customer\'s home or another place outside your business premises, a meeting elsewhere included. business_premises: in your shop or office.' },
          call_at: { type: 'string', format: 'date-time', description: 'telephone_company_initiative: when the customer was called. Required for a private customer (422 sales_channel_call_time_required).' },
          offer_sent_at: { type: 'string', format: 'date-time', description: 'telephone_company_initiative, for a contract registered as accepted: when the offer was sent in writing after the call. Before the call: 422 sales_channel_offer_before_call.' },
          offer_sent_method: { type: 'string', enum: [...OFFER_SENT_METHODS] },
          invalidity_notice_confirmed: { type: 'boolean', description: 'true: the written offer said that the contract is void unless the customer accepts it in writing after the call.' },
          information_form: { type: 'string', enum: ['paper', 'digital_consent'], description: 'off_premises, for a contract registered as accepted: the customer got the information and the contract copy on paper, or agreed to a digital form.' },
        },
      },
      CreateContractResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'customer', 'site', 'power_of_attorney'],
        properties: {
          entity_id: { type: 'string' },
          customer: { $ref: '#/components/schemas/EntityResponse' },
          site: { $ref: '#/components/schemas/EntityResponse' },
          power_of_attorney: {
            anyOf: [{
              type: 'object',
              additionalProperties: false,
              required: ['entity_id'],
              properties: {
                entity_id: { type: 'string' },
                valid_from: { type: ['string', 'null'], format: 'date', description: 'Present when power_of_attorney.validity was sent.' },
                valid_until: { type: ['string', 'null'], format: 'date', description: 'Present when power_of_attorney.validity was sent.' },
                purposes: { $ref: '#/components/schemas/PowerOfAttorneyPurposes' },
              },
            }, { type: 'null' }],
          },
          signing_link: {
            type: 'object',
            additionalProperties: false,
            required: ['status', 'expires_at'],
            description: 'Present when send_signing_link=true was sent. held: the e-mail waits until the electricity supplier\'s sender domain is verified. not_sent: the contract is created, but the electricity supplier must send the link.',
            properties: {
              status: { type: 'string', enum: ['sent', 'held', 'not_sent'] },
              expires_at: { type: ['string', 'null'], format: 'date-time' },
            },
          },
        },
      },
      ContractState: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'state'],
        properties: { entity_id: { type: 'string' }, state: { type: 'string' } },
      },
      Invoice: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'invoice_number', 'invoice_date', 'due_date', 'amount', 'currency', 'status'],
        properties: {
          entity_id: { type: 'string' },
          invoice_number: { type: ['string', 'null'] },
          invoice_date: { type: ['string', 'null'], format: 'date' },
          due_date: { type: ['string', 'null'], format: 'date' },
          amount: { type: ['number', 'null'] },
          currency: { type: ['string', 'null'], default: 'SEK' },
          status: { type: ['string', 'null'] },
        },
      },
      InvoiceList: {
        type: 'object',
        additionalProperties: false,
        required: ['invoices'],
        properties: { invoices: { type: 'array', items: { $ref: '#/components/schemas/Invoice' } } },
      },
      PdfDocument: {
        type: 'object',
        additionalProperties: false,
        required: ['entity_id', 'file_base64', 'file_extension'],
        properties: {
          entity_id: { type: 'string' },
          file_base64: { type: 'string' },
          file_extension: { type: 'string', const: 'pdf' },
        },
      },
      Measurement: {
        type: 'object',
        additionalProperties: false,
        required: ['timestamp', 'value', 'unit', 'type'],
        properties: {
          timestamp: { type: 'string', format: 'date-time' },
          value: { type: ['number', 'null'] },
          unit: { type: 'string', const: 'kWh' },
          type: { type: 'string', enum: ['CONSUMPTION', 'PRODUCTION'] },
          series_id: { type: ['string', 'null'], description: 'Opaque, stable reference of the metering point series the value belongs to. Values are per series, not a site aggregate: a site with several metering points can return several values with the same timestamp and type, distinguished by series_id.' },
        },
      },
      MeasurementResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['site_id', 'measurements'],
        properties: {
          site_id: { type: 'string' },
          measurements: { type: 'array', items: { $ref: '#/components/schemas/Measurement' } },
          next_cursor: { type: ['string', 'null'], description: 'Paginated mode only (page_size or cursor sent): continuation for the next page; null when the walk is complete.' },
        },
      },
      WebhookSubscriptionInput: {
        type: 'object',
        additionalProperties: false,
        required: ['webhook_event', 'target_url', 'signing_secret'],
        properties: {
          webhook_event: {
            type: 'string',
            enum: [
              'CUSTOMER_CREATED',
              'CUSTOMER_UPDATED',
              'SITE_CREATED',
              'SITE_UPDATED',
              'POWER_OF_ATTORNEY_CREATED',
              'CONTRACT_CREATED',
              'CONTRACT_STATUS_CHANGE',
              'INVOICE_CREATED',
              'INVOICE_UPDATED',
            ],
          },
          target_url: { type: 'string', format: 'uri', pattern: '^https://' },
          notification_email: { type: 'string', format: 'email' },
          signing_secret: { type: 'string', minLength: 32, writeOnly: true },
        },
      },
      WebhookNotification: {
        type: 'object',
        required: ['event_id', 'event_type', 'created_at', 'resource', 'data', 'api_version', 'delivery_id'],
        properties: {
          event_id: { type: 'string' },
          event_type: { type: 'string' },
          created_at: { type: 'string', format: 'date-time' },
          resource: {
            type: 'object',
            required: ['type', 'reference'],
            properties: { type: { type: 'string' }, reference: { type: 'string' } },
          },
          data: { type: 'object', additionalProperties: true },
          api_version: { type: 'string' },
          delivery_id: { type: 'string' },
        },
        additionalProperties: true,
      },
      ErrorResponse: {
        type: 'object',
        required: ['error', 'request_id'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              field: { type: 'string' },
            },
          },
          request_id: { type: 'string' },
        },
      },
    },
  },
} as const)
