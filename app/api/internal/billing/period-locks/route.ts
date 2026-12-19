import { billingMonthAliasConflictMessage, hasConflictingBillingMonthAliases } from '@/lib/billing/billingMonthInput'
import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { parseBillingMonth } from '@/lib/time/stockholm'
import { requireAdminApiAccess, requireAdminOperationalCompany, requireAdminReadableCompany } from '@/lib/admin/apiGuards'
import type { GuardResult } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isCompanyWritableInTenantWorkspace } from '@/lib/tenant/lifecycle'
import { getBillingPeriodLock, lockBillingPeriod, unlockBillingPeriod } from '@/lib/billing/invoiceReadiness'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function readBillingMonth(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    return parseBillingMonth(value.trim()).value
  } catch {
    return null
  }
}

async function requireBillingPeriodReadCompany(guard: GuardResult): Promise<string> {
  if (!guard.isPlatformAdmin || !guard.companyId) return requireAdminOperationalCompany(guard)

  const companyId = await requireAdminReadableCompany(guard)
  const { data, error } = await supabaseService.from('companies').select('id,status').eq('id', companyId).maybeSingle()
  if (error) throw error
  if (data?.id !== companyId) throw new Error('Det valda elhandelsbolaget finns inte.')
  if (!isCompanyWritableInTenantWorkspace(data.status)) throw new Error('Bolaget är pausat eller inte operativt.')
  return companyId
}

export async function GET(request: Request) {
  const access = await requireAdminApiAccess(['billing_underlay.read'])
  if (access.response) return access.response

  try {
    const companyId = await requireBillingPeriodReadCompany(access.guard)
    const url = new URL(request.url)
    const billingMonth = readBillingMonth(url.searchParams.get('billing_month') ?? url.searchParams.get('billingMonth'))
    if (!billingMonth) return NextResponse.json({ error: 'billing_month måste anges som YYYY-MM.' }, { status: 400 })

    const lock = await getBillingPeriodLock({ companyId, billingMonth })
    return NextResponse.json({ data: { billingMonth, lock, isLocked: ['locked', 'exported', 'closed'].includes(String(lock?.status ?? '')) } })
  } catch (error) {
    return internalApiError({ context: 'billing-period-lock-read', error, code: 'billing_period_lock_read_failed', message: 'Fakturaperiodens lås kunde inte hämtas.' })
  }
}

const PERIOD_REOPEN_PERMISSIONS = ['billing_underlay.export', 'billing.settings.manage'] as const

export async function POST(request: Request) {
  const access = await requireAdminApiAccess(['billing_underlay.export'])
  if (access.response) return access.response

  try {
    const companyId = await requireAdminOperationalCompany(access.guard)
    const payload: unknown = await request.json().catch(() => null)
    const body = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : {}
    if (hasConflictingBillingMonthAliases(body)) {
      return NextResponse.json({ error: billingMonthAliasConflictMessage }, { status: 400 })
    }
    const billingMonth = readBillingMonth(body.billing_month ?? body.billingMonth)
    if (!billingMonth) return NextResponse.json({ error: 'billing_month måste anges som YYYY-MM.' }, { status: 400 })
    const action = body.action === undefined ? 'lock' : typeof body.action === 'string' ? body.action.trim() : null
    if (action !== 'lock' && action !== 'unlock' && action !== 'reopen') {
      return NextResponse.json({ error: 'action måste vara lock, unlock eller reopen.' }, { status: 400 })
    }

    if (action === 'unlock' || action === 'reopen') {
      // F014: reopening also unlocks the month's price lock and pricing runs. Locking needs
      // billing_underlay.export; reopening needs the billing administration right as well.
      if (!access.guard.isPlatformAdmin && !PERIOD_REOPEN_PERMISSIONS.every((permission) => access.guard.permissions.includes(permission))) {
        return NextResponse.json(
          { error: 'Du saknar behörighet att öppna en låst fakturaperiod. Be en bolagsadministratör om hjälp.' },
          { status: 403 },
        )
      }
      const lock = await unlockBillingPeriod({
        companyId,
        billingMonth,
        actorUserId: access.guard.userId,
        reason: typeof body.reason === 'string' ? body.reason : 'Perioden öppnades manuellt.',
      })
      return NextResponse.json({ data: { billingMonth, lock } })
    }

    const status = body.status === undefined ? 'locked' : body.status
    if (status !== 'locked' && status !== 'exported' && status !== 'closed') {
      return NextResponse.json({ error: 'status måste vara locked, exported eller closed.' }, { status: 400 })
    }
    const lock = await lockBillingPeriod({
      companyId,
      billingMonth,
      status,
      actorUserId: access.guard.userId,
      reason: typeof body.reason === 'string' ? body.reason : 'Perioden låstes manuellt.',
      metadata: { source: 'internal_api' },
    })
    return NextResponse.json({ data: { billingMonth, lock } })
  } catch (error) {
    return internalApiError({ context: 'billing-period-lock-write', error, code: 'billing_period_lock_write_failed', message: 'Fakturaperiodens lås kunde inte uppdateras.' })
  }
}
