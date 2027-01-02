import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { internalApiError, traceApiError } from '@/lib/http/apiError'
import { importSpotPricesForDay, rebuildSpotPreviews } from '@/lib/pricing/spot/spotPriceImporter'
import { claimSpotImportAlarm } from '@/lib/pricing/spot/spotImportAlarm'
import { normalizeSpotAutoImportAreas } from '@/lib/pricing/spot/spotImportScheduler'
import {
  currentStockholmCalendarDate,
  nextStockholmCalendarDate,
  previousStockholmCalendarDate,
  stockholmHourForInstant,
  strictIsoDate,
} from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function isAuthorized(request: NextRequest): boolean {
  const expected = [process.env.PRICING_CRON_SECRET, process.env.CRON_SECRET]
    .map((value) => (typeof value === 'string' && value.trim() ? value.trim() : null))
    .filter((value): value is string => Boolean(value))
  if (expected.length === 0) return false

  const authorization = request.headers.get('authorization') ?? ''
  const token = authorization.toLowerCase().startsWith('bearer ')
    ? authorization.slice('bearer '.length).trim()
    : (request.headers.get('x-cron-secret') ?? '').trim()
  if (!token) return false

  return expected.some((secret) => {
    const left = Buffer.from(token)
    const right = Buffer.from(secret)
    return left.length === right.length && timingSafeEqual(left, right)
  })
}

function parseForce(request: NextRequest): boolean {
  const debugAllowed = request.headers.get('x-gridex-internal-debug') === 'true'
  if (!debugAllowed) return false
  return ['1', 'true', 'yes'].includes((request.nextUrl.searchParams.get('force') ?? '').toLowerCase())
}

function shouldIncludeNextDay(request: NextRequest, now: Date): boolean {
  const explicit = request.nextUrl.searchParams.get('include_next') ?? request.nextUrl.searchParams.get('includeNext')
  if (explicit !== null) return ['1', 'true', 'yes'].includes(explicit.toLowerCase())
  return stockholmHourForInstant(now) >= 13
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  if (request.nextUrl.searchParams.get('company_id') || request.nextUrl.searchParams.get('companyId')) {
    return NextResponse.json({ ok: false, error: 'company_id får inte skickas till spotpris-cron. Spotpris är global marknadsdata per elområde.' }, { status: 400 })
  }

  // Explicit parameters are validated at the route boundary so an invalid
  // operator request is a 4xx, distinct from a provider/import failure (5xx).
  const requestedDate = request.nextUrl.searchParams.get('calendar_date') ?? request.nextUrl.searchParams.get('calendarDate')
  let priceAreas: ReturnType<typeof normalizeSpotAutoImportAreas>
  let explicitDate: string | null = null
  let invalidParameter: 'price_areas' | 'calendar_date' = 'price_areas'
  try {
    priceAreas = normalizeSpotAutoImportAreas(request.nextUrl.searchParams.get('price_areas') ?? request.nextUrl.searchParams.get('priceAreas'))
    invalidParameter = 'calendar_date'
    if (requestedDate) explicitDate = strictIsoDate(requestedDate, 'calendar_date')
  } catch {
    // Fixed client-facing text: internal error messages never leave the API boundary.
    return NextResponse.json({
      ok: false,
      code: 'invalid_spot_price_cron_parameters',
      error: invalidParameter === 'calendar_date'
        ? 'calendar_date måste anges som YYYY-MM-DD.'
        : 'price_areas får endast innehålla SE1, SE2, SE3 eller SE4.',
      field: invalidParameter,
    }, { status: 400 })
  }

  try {
    const force = parseForce(request)
    const now = new Date()
    const dates = explicitDate
      ? [explicitDate]
      : [
          previousStockholmCalendarDate(now),
          currentStockholmCalendarDate(now),
          ...(shouldIncludeNextDay(request, now) ? [nextStockholmCalendarDate(now)] : []),
        ]

    const aborted: string[] = []
    const results: Awaited<ReturnType<typeof importSpotPricesForDay>>[] = []
    for (const calendarDate of dates) {
      const previousDay = calendarDate === previousStockholmCalendarDate(now)
      const currentDay = calendarDate === currentStockholmCalendarDate(now)
      const nextDay = calendarDate === nextStockholmCalendarDate(now)
      try { results.push(await importSpotPricesForDay({
        calendarDate,
        priceAreas,
        // Current and next day are refreshed so source_as_of represents real
        // provider evidence rather than a preview recalculation timestamp.
        // Yesterday (D-1) is re-verified once per run so late provider
        // corrections are picked up; an incomplete refresh never downgrades
        // an already verified day (see importSpotPricesForDayArea).
        force: force || (!explicitDate && previousDay) || currentDay || nextDay,
        deferPreviews: true,
      })) } catch (error) {
        // Ett dygn som avbryts får inte stoppa prisvyerna för dygnen som redan är sparade.
        aborted.push(calendarDate)
        traceApiError('spot_price_import_day_failed', error, { calendarDate })
      }
    }

    const days = results.flatMap(({ calendarDate, result }) => Object.entries(result)
      .map(([priceArea, day]) => ({ calendarDate, priceArea: priceArea as (typeof priceAreas)[number], day })))
    const previewErrors = await rebuildSpotPreviews(days
      .filter(({ day }) => day.status === 'verified' || day.status === 'completed').map(({ priceArea }) => priceArea))
    // Morgondagens priser publiceras under eftermiddagen. Att de ännu saknas är inget fel.
    const tomorrow = nextStockholmCalendarDate(now)
    const failed = [
      ...days.filter(({ calendarDate, day }) => calendarDate >= tomorrow
        ? day.error && !day.notPublished
        // Ett jobb som väntar på nästa försök har inte läst något den här gången. Det förra felet är kvar.
        : day.error || day.status === 'retry_wait' || day.status === 'failed')
        .map(({ calendarDate, priceArea, day }) => ({ calendar_date: calendarDate, price_area: priceArea as string, status: day.status })),
      ...aborted.map((calendarDate) => ({ calendar_date: calendarDate, price_area: priceAreas.join(','), status: 'import_aborted' })),
      ...previewErrors.map((error) => ({ calendar_date: null, price_area: error.slice(0, 3), status: 'preview_failed' })),
    ]
    // Felet syns i varje svar. Ett misslyckat svar, som larmar, ges en gång per fel och dygn.
    const alarm = failed.length > 0 && await claimSpotImportAlarm(failed)

    return NextResponse.json({
      ok: failed.length === 0,
      ...(failed.length ? { code: 'spot_price_import_incomplete', failed, already_alarmed: !alarm } : {}),
      mode: 'preview',
      calendar_dates: dates,
      result: results,
    }, { status: alarm ? 500 : 200 })
  } catch (error) {
    return internalApiError({ context: 'spot_price_preview_cron_failed', error, code: 'spot_price_preview_cron_failed', message: 'Previewimporten av spotpris kunde inte slutföras.' })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
