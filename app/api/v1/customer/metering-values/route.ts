import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import { ApiInputError } from '@/lib/api/strictRequest'
import { supabaseService } from '@/lib/supabase/service'
import {
  customerPortalJson,
  handleCustomerPortalRouteError,
  logCustomerPortalSuccess,
  normalizeFacility,
  requireCustomerPortalApiContext,
} from '@/lib/customer-portal/externalApi'
import { isMissingSchemaError, portalQueryErrorMetadata } from '@/lib/customer-portal/apiData'
import { meterValueWithinSupply, readCustomerSupplyWindows, supplyWindowBounds } from '@/lib/customer-portal/consumptionAccess'
import {
  publicPageInput,
  publicPortalMeteringValue,
} from '@/lib/customer-portal/publicDto'
import {
  buildPortalDatabasePage,
  decodePortalCursor,
  PortalCursorError,
  portalPageLimit,
} from '@/lib/customer-portal/keysetPagination'
import { PlatformSchemaNotReadyError } from '@/lib/platform/schemaReadiness'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const METERING_DATE_BOUND = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-4]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?(Z|[+-](?:0\d|1[0-5])(?::?[0-5]\d)?)?)?$/i

function meteringDateBound(params: URLSearchParams, field: 'from' | 'to') {
  const value = params.get(field)?.trim()
  if (!value) return null

  const invalid = () => new ApiInputError('Ange ett giltigt ISO-datum eller en ISO-tidsstämpel.', 'invalid_date', 422, field)
  const match = METERING_DATE_BOUND.exec(value)
  if (!match) throw invalid()
  const [, date, hours, minutes, seconds = '00', fraction = '', offset] = match
  const midnight = new Date(`${date}T00:00:00Z`)
  if (date.startsWith('0000') || !Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(date + 'T')) {
    throw invalid()
  }
  if (hours === '24' && (minutes !== '00' || seconds !== '00' || /[1-9]/.test(fraction))) throw invalid()

  // PostgreSQL interprets offset-free values in its session time zone, including DST.
  // Only the calendar day (24:00 as the next day) is comparable without that zone.
  if (!offset) {
    const localDate = hours === '24'
      ? new Date(midnight.getTime() + 86_400_000).toISOString().slice(0, 10)
      : date
    return { value, microseconds: null, localDate }
  }

  const isoOffset = offset.length === 3 ? `${offset}:00` : offset
  const wholeSecond = Date.parse(`${date}T${hours}:${minutes}:${seconds}${isoOffset}`)
  // Compare at database precision while keeping the original cursor scope.
  const microseconds = BigInt(wholeSecond) * BigInt(1000) + BigInt(fraction.padEnd(6, '0'))
  return { value, microseconds, localDate: null }
}

// Upper bound of pages read in one request while every row is outside the customer's deliveries.
const EMPTY_PAGE_SCAN_LIMIT = 20

// API-172: the stored series direction (normalized_metering_values_direction_check).
const METERING_DIRECTIONS = ['consumption', 'production', 'net_consumption', 'net_production'] as const

function meteringDirection(params: URLSearchParams): string | null {
  const value = params.get('direction')
  if (value === null) return null
  const direction = value.trim()
  if (!(METERING_DIRECTIONS as readonly string[]).includes(direction)) {
    throw new ApiInputError(`Riktningen måste vara en av ${METERING_DIRECTIONS.join(', ')}.`, 'invalid_direction', 422, 'direction')
  }
  return direction
}

function meteringFacility(params: URLSearchParams): string | null {
  const value = params.get('facility_id')?.trim()
  if (value === undefined) return null
  const facility = normalizeFacility(value)
  if (!/^[0-9][0-9 -]*[0-9]$/.test(value) || facility.length !== 18) {
    throw new ApiInputError('Anläggnings-ID måste bestå av 18 siffror.', 'invalid_facility_id', 422, 'facility_id')
  }
  return facility
}

async function profiledGET(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request, ['customer_metering.read'])
  if (!context.ok) return context.response

  try {
    const params = request.nextUrl.searchParams
    const from = meteringDateBound(params, 'from')
    const to = meteringDateBound(params, 'to')
    const normalizedFacilityId = meteringFacility(params)
    if (from?.microseconds != null && to?.microseconds != null && from.microseconds > to.microseconds) {
      throw new ApiInputError('Sluttiden måste vara samma som eller senare än starttiden.', 'invalid_date_range', 422, 'to')
    }
    // API-171: a later calendar day is reversed in every session time zone.
    if (from?.localDate && to?.localDate && from.localDate > to.localDate) {
      throw new ApiInputError('Sluttiden måste vara samma som eller senare än starttiden.', 'invalid_date_range', 422, 'to')
    }
    const pageInput = publicPageInput(params)
    const limit = portalPageLimit(pageInput.limit)
    const direction = meteringDirection(params)
    // Cursors issued without a direction keep their original scope; a direction is part of the scope.
    const resource = `metering-values:${from?.value ?? ''}:${to?.value ?? ''}:${normalizedFacilityId ?? ''}${direction ? `:${direction}` : ''}`
    const cursor = decodePortalCursor({
      cursor: pageInput.cursor,
      companyId: context.client.company_id,
      customerId: context.identity.customer_id,
      resource,
    })

    // Values are stored under the point's owner; the customer sees only its own deliveries.
    // The windows bound the query first, so the page is spent on the customer's own candidates.
    const scope = { companyId: context.client.company_id, customerId: context.identity.customer_id }
    const windows = await readCustomerSupplyWindows(scope)
    const bounds = supplyWindowBounds(windows)
    const readPage = async (after: { orderValue: string; id: string } | null) => {
      if (!bounds) return []
      let query = supabaseService
        .from('normalized_metering_values')
        .select('id,company_id,customer_id,customer_site_id,site_id,metering_point_id,facility_id,price_area,period_start,period_end,resolution,quantity_kwh,quality_status,source_type,status,direction,created_at')
        .eq('company_id', context.client.company_id)
        .eq('customer_id', context.identity.customer_id)
        .eq('revision_status', 'current')
        // period_start is NOT NULL: the default DESC order matches the keyset indexes.
        .order('period_start', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit + 1)

      if (from) query = query.gte('period_start', from.value)
      if (to) query = query.lte('period_end', to.value)
      if (normalizedFacilityId) query = query.eq('facility_id', normalizedFacilityId)
      if (direction) query = query.eq('direction', direction)
      query = query.gte('period_start', bounds.from)
      if (bounds.to) query = query.lt('period_start', bounds.to)
      if (after) {
        // The redundant upper bound lets Postgres start the index range at the cursor.
        query = query.lte('period_start', after.orderValue).or(`period_start.lt.${after.orderValue},and(period_start.eq.${after.orderValue},id.lt.${after.id})`)
      }
      const { data, error } = await query
      if (error) {
        if (isMissingSchemaError(error)) {
          throw new PlatformSchemaNotReadyError('Canonical metering pagination is unavailable.', portalQueryErrorMetadata(error))
        }
        throw error
      }
      return (data ?? []) as unknown as Array<Record<string, unknown>>
    }

    let after: { orderValue: string; id: string } | null = cursor
    let fetchedCount = 0
    // OPS-113: a page without any value of the customer's own is not returned while more rows
    // remain. The scan is bounded; the cursor always stays on the last scanned page.
    for (let scanned = 1; ; scanned += 1) {
      const rows = await readPage(after)
      fetchedCount += rows.length
      const page = buildPortalDatabasePage(rows, {
        limit,
        companyId: context.client.company_id,
        customerId: context.identity.customer_id,
        resource,
        orderColumn: 'period_start',
      })
      const items = page.items.filter(row => meterValueWithinSupply(scope, row, windows))
      const last = page.items.at(-1)
      if (!items.length && page.page.has_more && last && scanned < EMPTY_PAGE_SCAN_LIMIT) {
        after = { orderValue: String(last.period_start), id: String(last.id) }
        continue
      }
      await logCustomerPortalSuccess({
        request,
        client: context.client,
        startedAt: context.startedAt,
        resultCount: items.length,
        metadata: {
          source_table: 'normalized_metering_values',
          fetched_count: fetchedCount,
          external_customer_id: context.identity.external_customer_id,
          customer_id: context.identity.customer_id,
          from: from?.value ?? null,
          to: to?.value ?? null,
          facility_id: normalizedFacilityId,
          direction,
        },
      })

      return customerPortalJson({
        data: items.map((row) => publicPortalMeteringValue(context.client.company_id, row)),
        page: { ...page.page, returned: items.length },
      })
    }
  } catch (error) {
    // A foreign or re-scoped cursor is a client error, as on the documents and events lists.
    const mapped = error instanceof PortalCursorError
      ? new ApiInputError('Ogiltig sidmarkör.', error.code, error.status, error.field)
      : error
    return handleCustomerPortalRouteError({ request, client: context.client, startedAt: context.startedAt, error: mapped })
  }
}

export const GET = withApiContractRepresentation('customer', profiledGET)
